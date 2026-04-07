# Screen Sharing — Full Implementation Guide

> Backend + Frontend (React / TypeScript + LiveKit)

Base URL: **`/v1`** · Socket.IO: **`RWPTMS_WS_URL`** · LiveKit token: from **`POST /v1/voice/:roomId/join`**

---

## 1. Architecture overview

```
┌──────────────┐  LiveKit SDK (media only)  ┌─────────────┐
│   Browser A  │ ─────────────────────────► │  LiveKit SFU│
│  (sharer)    │ ◄───────────────────────── │             │
└──────┬───────┘                            └─────────────┘
       │                                           ▲
       │ Socket.IO (UI signal only)                │ media
       ▼                                           │
┌──────────────┐   NATS event    ┌──────────────┐  │
│  ws-gateway  │ ───────────────►│  comm-svc    │  │
│ (Socket.IO)  │                 │ (DB persist) │  │
└──────┬───────┘                 └──────────────┘  │
       │ Socket.IO broadcast                       │
       ▼                                    ┌──────┴───────┐
┌──────────────┐  LiveKit SDK (receive)     │   Browser B  │
│  Channel     │ ◄─────────────────────────│  (viewer)    │
│  participants│                            └──────────────┘
└──────────────┘
```

**Key principles:**
- **Media** (video/audio) — 100% handled by **LiveKit** (SFU).
- **Socket.IO** — Only syncs **UI state** (who is sharing, layout changes, badges).
- **comm-svc** — Persists `isScreenSharing` flag to the DB for reconnection recovery.

---

## 2. DB migration (run once)

The `voice_participants` table now has an `is_screen_sharing` column. Apply the migration:

```sql
-- rwptms/docs/migrations/ — apply manually or via TypeORM CLI
ALTER TABLE voice_participants
  ADD COLUMN IF NOT EXISTS is_screen_sharing BOOLEAN NOT NULL DEFAULT false;
```

---

## 3. Backend: new Socket.IO events

### Client → Server emits (from your frontend)

| Emit | Payload | When |
|------|---------|------|
| `screen-share:start` | `{ roomId: string; channelId: string }` | User starts screen sharing |
| `screen-share:stop` | `{ roomId: string; channelId: string }` | User stops screen sharing |

### Server → Client broadcasts (to `channel:{channelId}` room)

| Event | Payload | When |
|-------|---------|------|
| `voice:screen_share_started` | `{ userId: string; roomId: string }` | Someone started sharing |
| `voice:screen_share_stopped` | `{ userId: string; roomId: string }` | Someone stopped sharing |

---

## 4. Frontend: React + TypeScript implementation

### 4.1 Install dependencies

```bash
npm install @livekit/components-react livekit-client socket.io-client
```

### 4.2 Custom hook — `useScreenShare`

```tsx
// hooks/useScreenShare.ts
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LocalParticipant,
  Track,
  createLocalScreenTracks,
} from 'livekit-client';
import { Socket } from 'socket.io-client';

export interface UseScreenShareOptions {
  localParticipant: LocalParticipant | null;
  socket: Socket | null;
  roomId: string;
  channelId: string;
}

export interface UseScreenShareReturn {
  isSharing: boolean;
  startScreenShare: () => Promise<void>;
  stopScreenShare: () => Promise<void>;
  error: string | null;
}

export function useScreenShare({
  localParticipant,
  socket,
  roomId,
  channelId,
}: UseScreenShareOptions): UseScreenShareReturn {
  const [isSharing, setIsSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const screenTrackRef = useRef<Track | null>(null);

  // Detect when user stops sharing from the browser/OS dialog
  useEffect(() => {
    if (!localParticipant) return;
    const handler = () => {
      const screenTrack = localParticipant.getTrackPublication(Track.Source.ScreenShare);
      if (!screenTrack) {
        if (isSharing) handleStopCleanup();
      }
    };
    localParticipant.on('trackUnpublished', handler);
    return () => { localParticipant.off('trackUnpublished', handler); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localParticipant, isSharing]);

  const handleStartCleanup = useCallback(() => {
    setIsSharing(true);
    setError(null);
    socket?.emit('screen-share:start', { roomId, channelId });
  }, [socket, roomId, channelId]);

  const handleStopCleanup = useCallback(() => {
    setIsSharing(false);
    socket?.emit('screen-share:stop', { roomId, channelId });
    screenTrackRef.current = null;
  }, [socket, roomId, channelId]);

  const startScreenShare = useCallback(async () => {
    if (!localParticipant) return;
    if (isSharing) return;

    try {
      setError(null);
      await localParticipant.setScreenShareEnabled(true, {
        audio: true,         // share system audio if browser supports it
        selfBrowserSurface: 'exclude', // don't show own tab in picker
      });
      handleStartCleanup();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Screen share failed';
      if (msg.includes('Permission denied') || msg.includes('NotAllowedError')) {
        setError('Screen sharing permission denied.');
      } else if (msg.includes('NotSupportedError')) {
        setError('Screen sharing is not supported on this device.');
      } else {
        setError(msg);
      }
    }
  }, [localParticipant, isSharing, handleStartCleanup]);

  const stopScreenShare = useCallback(async () => {
    if (!localParticipant || !isSharing) return;
    try {
      await localParticipant.setScreenShareEnabled(false);
    } finally {
      handleStopCleanup();
    }
  }, [localParticipant, isSharing, handleStopCleanup]);

  return { isSharing, startScreenShare, stopScreenShare, error };
}
```

### 4.3 Hook — `useScreenShareState` (track who is sharing)

```tsx
// hooks/useScreenShareState.ts
import { useEffect, useState } from 'react';
import { Socket } from 'socket.io-client';

export interface ScreenShareState {
  /** userId of the active sharer, or null if nobody is sharing */
  sharingUserId: string | null;
}

export function useScreenShareState(
  socket: Socket | null,
  myUserId: string,
): ScreenShareState {
  const [sharingUserId, setSharingUserId] = useState<string | null>(null);

  useEffect(() => {
    if (!socket) return;
    const onStart = ({ userId }: { userId: string }) => setSharingUserId(userId);
    const onStop = ({ userId }: { userId: string }) => {
      setSharingUserId((prev) => (prev === userId ? null : prev));
    };
    socket.on('voice:screen_share_started', onStart);
    socket.on('voice:screen_share_stopped', onStop);
    return () => {
      socket.off('voice:screen_share_started', onStart);
      socket.off('voice:screen_share_stopped', onStop);
    };
  }, [socket]);

  return { sharingUserId };
}
```

### 4.4 Call interface component

```tsx
// components/CallInterface.tsx
import React from 'react';
import {
  RoomAudioRenderer,
  VideoTrack,
  useTracks,
  useLocalParticipant,
} from '@livekit/components-react';
import { Track } from 'livekit-client';
import { useScreenShare } from '../hooks/useScreenShare';
import { useScreenShareState } from '../hooks/useScreenShareState';
import type { Socket } from 'socket.io-client';

interface Props {
  socket: Socket | null;
  roomId: string;
  channelId: string;
  currentUserId: string;
}

export default function CallInterface({ socket, roomId, channelId, currentUserId }: Props) {
  const { localParticipant } = useLocalParticipant();
  const { isSharing, startScreenShare, stopScreenShare, error } =
    useScreenShare({ localParticipant, socket, roomId, channelId });
  const { sharingUserId } = useScreenShareState(socket, currentUserId);

  // All screen share tracks across all participants
  const screenShareTracks = useTracks(
    [{ source: Track.Source.ScreenShare, withPlaceholder: false }],
    { onlySubscribed: true },
  );

  // Camera tracks (shown as small tiles)
  const cameraTracks = useTracks(
    [{ source: Track.Source.Camera, withPlaceholder: true }],
    { onlySubscribed: false },
  );

  const isSomeoneSharing = screenShareTracks.length > 0 || sharingUserId !== null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <RoomAudioRenderer />

      {/* Main screen share view */}
      {isSomeoneSharing && screenShareTracks.length > 0 && (
        <div style={{ flex: 1, background: '#000', position: 'relative' }}>
          <VideoTrack
            trackRef={screenShareTracks[0]}
            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
          />
          {sharingUserId && (
            <div
              style={{
                position: 'absolute', top: 8, left: 8,
                background: 'rgba(0,0,0,0.7)', color: '#fff',
                padding: '4px 10px', borderRadius: 4, fontSize: 12,
              }}
            >
              🖥 {sharingUserId === currentUserId ? 'You are sharing' : `User ${sharingUserId} is sharing`}
            </div>
          )}
        </div>
      )}

      {/* Camera tiles */}
      <div
        style={{
          display: 'flex', flexWrap: 'wrap', gap: 8,
          padding: 8,
          height: isSomeoneSharing ? 120 : '100%',
        }}
      >
        {cameraTracks.map((track) => (
          <VideoTrack
            key={track.publication?.trackSid}
            trackRef={track}
            style={{ width: 160, height: 90, borderRadius: 6, objectFit: 'cover' }}
          />
        ))}
      </div>

      {/* Controls */}
      <div style={{ display: 'flex', justifyContent: 'center', gap: 12, padding: 12 }}>
        <button
          onClick={isSharing ? stopScreenShare : startScreenShare}
          disabled={!localParticipant}
          style={{
            padding: '8px 20px',
            background: isSharing ? '#e53935' : '#1976d2',
            color: '#fff',
            border: 'none',
            borderRadius: 6,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          🖥 {isSharing ? 'Stop Sharing' : 'Share Screen'}
        </button>
      </div>

      {error && (
        <div style={{ color: '#e53935', textAlign: 'center', padding: 8, fontSize: 13 }}>
          {error}
        </div>
      )}
    </div>
  );
}
```

### 4.5 LiveKit room wrapper (where tokens come from)

```tsx
// pages/VoiceRoom.tsx
import React, { useEffect, useRef } from 'react';
import { LiveKitRoom } from '@livekit/components-react';
import { io, Socket } from 'socket.io-client';
import CallInterface from '../components/CallInterface';

const WS_URL = import.meta.env.VITE_WS_URL as string;    // ws-gateway Socket.IO
const API_BASE = import.meta.env.VITE_API_BASE as string;
const accessToken = localStorage.getItem('access_token') ?? '';

interface Props {
  roomId: string;     // from DB (UUID)
  channelId: string;
  currentUserId: string;
}

export default function VoiceRoom({ roomId, channelId, currentUserId }: Props) {
  const socketRef = useRef<Socket | null>(null);
  const [livekitToken, setLivekitToken] = React.useState('');
  const [livekitUrl, setLivekitUrl] = React.useState('');

  useEffect(() => {
    // 1) Connect Socket.IO
    const socket = io(WS_URL, { auth: { token: accessToken }, transports: ['websocket'] });
    socketRef.current = socket;
    // Join the channel Socket.IO room to receive screen-share events
    socket.emit('channel:join', { channelId });
    return () => {
      socket.emit('channel:leave', { channelId });
      socket.disconnect();
    };
  }, [channelId]);

  useEffect(() => {
    // 2) Get LiveKit token from backend
    fetch(`${API_BASE}/v1/voice/${roomId}/join`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    })
      .then((r) => r.json())
      .then((res) => {
        setLivekitToken(res.data.livekitToken);
        setLivekitUrl(res.data.livekitWsUrl);
      });
  }, [roomId]);

  if (!livekitToken || !livekitUrl) return <div>Connecting…</div>;

  return (
    <LiveKitRoom
      token={livekitToken}
      serverUrl={livekitUrl}
      connect={true}
      audio={true}
      video={true}
    >
      <CallInterface
        socket={socketRef.current}
        roomId={roomId}
        channelId={channelId}
        currentUserId={currentUserId}
      />
    </LiveKitRoom>
  );
}
```

---

## 5. Edge cases handled

| Case | How it's handled |
|------|-----------------|
| User denies screen permission | `useScreenShare` catches `NotAllowedError` and sets a user-readable `error` string |
| User stops from browser/OS | `trackUnpublished` event detected; `handleStopCleanup` called automatically |
| Mobile (no `getDisplayMedia`) | `setScreenShareEnabled` throws `NotSupportedError` → shown as error, button still visible |
| Multiple simultaneous sharers | `updateScreenShare(isSharing=true)` clears ALL other `isScreenSharing=true` rows in the room first |
| Reconnection (page refresh) | On reconnect, participant loads room state from DB; `listParticipants` returns `isScreenSharing` per user |
| Crash / disconnect | `handleDisconnect` in ws-gateway fires; call `updateScreenShare(false)` in a future `onDisconnect` hook, or rely on a LiveKit webhook `participant_left` to clear DB |

---

## 6. Full Socket.IO event reference (screen sharing)

| Direction | Event | Payload |
|-----------|-------|---------|
| C → S | `screen-share:start` | `{ roomId, channelId }` |
| C → S | `screen-share:stop` | `{ roomId, channelId }` |
| S → C | `voice:screen_share_started` | `{ userId, roomId }` |
| S → C | `voice:screen_share_stopped` | `{ userId, roomId }` |

---

## 7. Sidebar badge (channel list)

To show a "🖥 sharing" badge in the channel list sidebar, listen to
`voice:screen_share_started` / `voice:screen_share_stopped` on the persistent global socket connection (not only while in the call page):

```tsx
// In your global socket context / provider
socket.on('voice:screen_share_started', ({ userId, roomId }) => {
  dispatch({ type: 'SET_SCREEN_SHARE', userId, roomId, isSharing: true });
});
socket.on('voice:screen_share_stopped', ({ userId, roomId }) => {
  dispatch({ type: 'SET_SCREEN_SHARE', userId, roomId, isSharing: false });
});
```

---

## 8. Production checklist

- [ ] Apply the `ALTER TABLE voice_participants ADD COLUMN is_screen_sharing` migration.
- [ ] Rebuild and restart **comm-svc** and **ws-gateway** (`pnpm run build:shared` first).
- [ ] Ensure `LIVEKIT_WS_URL` (for browser clients) is an **external** URL — not Docker-internal.
- [ ] HTTPS is required in production for `getDisplayMedia` (screen share API).
- [ ] Set `Content-Security-Policy` to allow LiveKit `connect-src wss://your-livekit-server`.
- [ ] Test mobile browsers: show a "Screen sharing not supported on this device" UI message when `NotSupportedError` is caught.
