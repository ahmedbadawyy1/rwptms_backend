# Meetings Module — Feature Expansion Plan
### Screen Recording · Whiteboard · Live Doc · In-Meeting Chat · File Sharing

**Scope note:** This plan assumes your current stack — `meeting-svc`, LiveKit for A/V, entitlement gate `collab.meetings` — stays as the backbone. Nothing below requires Zoom's SDK or cloud; every feature is built on LiveKit + new lightweight services.

---

## 1. Goals

| Goal | Success signal |
|---|---|
| Let hosts/participants record their screen locally | Recording saved as a file on the user's device, no server storage required for v1 |
| Real-time collaborative whiteboard | Multiple participants draw/see updates <150ms apart; board persists after meeting ends |
| Collaborative live doc | Google-Docs-style shared notes during the call; **not auto-saved server-side** — at meeting end, user is prompted to download to device and/or email to attendees as notes |
| In-meeting text chat | Live during the call only, via LiveKit data channel; **not written to the database after the meeting ends** (Zoom/Meet-style) — optional local download during/at end of call |
| Attachment sharing | Upload/download files during a live meeting, virus-scanned, entitlement-gated |

---

## 2. Feature 1 — Screen Recording (saved to user's device)

### 2.1 Two possible architectures

| Approach | How it works | Pros | Cons |
|---|---|---|---|
| **A. Client-side recording (recommended for "save to device")** | Browser `getDisplayMedia()` + `MediaRecorder` API captures the screen locally, encodes to WebM/MP4 in-browser, triggers a direct download | No server storage, no extra infra, matches your literal requirement | Only records what that one user's browser captures (not a mixed "everyone" view unless you composite); quality depends on client CPU |
| **B. Server-side (LiveKit Egress)** | LiveKit's Egress service composites the room and writes to a file/S3 | Server-produced, consistent single recording of the whole meeting | Requires storage infra, not "saved directly to device" — user would download after upload completes |

**Recommendation:** Ship **Approach A** first since it matches your ask exactly (record → save locally, no server storage). Keep Approach B as a fast-follow for "meeting recording archive" if you later want host-side cloud recordings.

### 2.2 Client-side implementation sketch

```js
// Start recording (host or any participant with permission)
const screenStream = await navigator.mediaDevices.getDisplayMedia({
  video: { frameRate: 30 },
  audio: true // optional: include system/tab audio
});

// Optionally mix in mic audio via Web Audio API so the recording
// includes the user's own voice, not just system audio
const recorder = new MediaRecorder(screenStream, {
  mimeType: 'video/webm;codecs=vp9,opus'
});

const chunks = [];
recorder.ondataavailable = (e) => chunks.push(e.data);
recorder.onstop = () => {
  const blob = new Blob(chunks, { type: 'video/webm' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `meeting-${meetingId}-${Date.now()}.webm`;
  a.click();
};

recorder.start();
```

### 2.3 What to add to the product

- **UI:** "Record" button in the in-call toolbar → browser's native "share your screen" picker → recording indicator (red dot + timer) visible to all participants (legal/consent requirement in many jurisdictions).
- **Consent & compliance:** Notify all participants when recording starts/stops (banner + chat system message). Some jurisdictions (two-party consent states, GDPR contexts) legally require this — don't skip it.
- **Backend touch point:** `meeting-svc` doesn't need to store the file, but should log a `recording_started` / `recording_stopped` event (who, when) for audit/compliance, gated behind a new entitlement flag, e.g. `collab.meetings.recording`.
- **Fallback for unsupported browsers:** Detect `getDisplayMedia` support; show "not supported on this browser" gracefully (Safari has partial support quirks).

---

## 3. Feature 2 — Whiteboard

### 3.1 Recommended building block

Don't build a canvas engine from scratch — integrate an existing open-source collaborative whiteboard library:

| Library | Notes |
|---|---|
| **tldraw** (recommended) | React-based, has a built-in real-time sync layer (`@tldraw/sync`), permissive license, easy to theme |
| **Excalidraw** | Also strong, has `excalidraw-collaboration` reference implementation using WebSockets |

### 3.2 Sync architecture

- Use a **CRDT** (Conflict-free Replicated Data Type) library like **Yjs** to handle concurrent edits without conflicts — tldraw and Excalidraw both have Yjs bindings.
- Transport: you already run LiveKit for the room. Two options:
  1. **Data channel over LiveKit** — piggyback whiteboard sync messages on LiveKit's existing WebRTC data channel (`room.localParticipant.publishData()`), avoiding a new connection entirely.
  2. **Dedicated WebSocket service** (`collab-svc`) — simpler to build/debug, decoupled from the media layer, easier to persist board state server-side.

**Recommendation:** New lightweight `collab-svc` (WebSocket + Yjs document server, e.g. using `y-websocket` or `y-redis` for horizontal scaling) — keeps whiteboard/doc logic out of your media-critical LiveKit path.

### 3.3 Data model

```
whiteboard
├── id
├── meeting_id (FK)
├── created_by
├── created_at
├── snapshot (JSON/binary Yjs doc state, periodically checkpointed)
└── last_updated_at

whiteboard_access
├── whiteboard_id
├── org_id (for boards reused outside a single meeting, optional v2)
```

### 3.4 Persistence & save

- Auto-checkpoint the Yjs doc state every N seconds and on explicit "Save."
- Store snapshot in object storage (S3/GCS) or DB blob, referenced from `meeting-svc`.
- Whiteboard should be reopenable from the meeting's post-call summary page.

---

## 4. Feature 3 — Live Doc (collaborative notes)

### 4.1 Recommended building block

- **Yjs + Tiptap** (rich-text editor) or **Yjs + ProseMirror** — this is the standard modern stack for Google-Docs-style collaborative editing (also what Notion-style tools are frequently built on).
- Same `collab-svc` WebSocket backend as the whiteboard can host both document types — just different Yjs document schemas.

### 4.2 Data model

```
live_doc  (exists only for the lifetime of the meeting, by default)
├── id
├── meeting_id (FK)
├── title
├── created_by
├── content (Yjs doc snapshot, held in collab-svc while the meeting is live)
├── created_at
└── expires_at   -- default: purge shortly after meeting ends, unless explicitly saved (see 4.4)
```

No permanent `live_doc` record is written to the core database by default — this matches how Zoom/Meet treat in-meeting shared notes: they exist for the session, and it's a deliberate user action that turns them into something durable.

### 4.3 Product behavior — during the meeting

- Doc panel opens alongside the video grid (split view) — same UX pattern as Zoom/Meet's "shared notes."
- Live-synced via `collab-svc` (Yjs) so all participants see edits in real time.
- While the meeting is live, the doc only exists in the collab session — nothing is committed to permanent storage yet.

### 4.4 Professional pattern: end-of-meeting prompt (the "make it official" moment)

This is the correct, Zoom/Meet-style behavior you're describing — the doc isn't silently archived; the user *decides* what happens to it.

**When the meeting ends** (host ends it, or last participant leaves), show a modal to the host (and optionally anyone who edited the doc):

> **"Save your meeting notes?"**
> You had a shared doc open during this meeting. Choose what to do with it:
> - 📥 **Download to my device** (.docx / .pdf / .md)
> - 📧 **Email to attendees** as meeting notes — pre-filled with everyone who was invited, **plus a "+ Add email" field** so the host can type in extra recipients (colleagues who weren't on the call, a manager who needs the summary, etc.)
> - 🗑️ **Discard** — don't keep this doc

- **Download to device:** `meeting-svc` renders the final Yjs snapshot to the chosen format server-side (or client-side if you keep it purely local) and streams it back as a direct file download — same "save to device, not to your servers" pattern as the screen recording.
- **Email to attendees:** reuses your existing notification/email pipeline (the same one that sends meeting invites with `.ics` attachments) — attach the exported doc file and send it to the pre-filled invite list **and any extra addresses the host adds manually**, with a subject like *"Notes from [Meeting Title] — [Date]"*.
  - The "+ Add email" field should accept multiple external addresses (comma or Enter-to-add, like invite composers usually work), with basic email-format validation client-side.
  - Since this is now sending meeting content to people who were never entitled to the meeting itself, run these manually-added addresses through the same domain/rate-limit checks you'd use for external meeting invites, to avoid this becoming an unmonitored data-exfil path.
- **Discard (or no action taken within a grace window, e.g. 10 minutes):** the doc is purged from `collab-svc`/temporary storage — nothing lingers server-side.

### 4.5 API additions to support this

```
POST /v1/meetings/:id/live-doc/export
  body: {
    format: "docx" | "pdf" | "md",
    delivery: "download" | "email",
    recipients?: [...],        // defaults to invite list; editable/removable in the modal
    extra_recipients?: [...]   // free-typed external emails the host adds manually
  }
  → returns a signed download URL (delivery=download)
    or triggers the email-notification pipeline (delivery=email), sending to recipients + extra_recipients

DELETE /v1/meetings/:id/live-doc
  → explicit discard / purge
```

- `recipients` defaults to the meeting's invite list (org members + external emails) but should be editable in the modal in case the host wants to trim the list before sending.
- `extra_recipients` covers people who weren't part of the meeting at all — validate email format client-side, and apply the same external-domain/rate-limit checks your invite system already uses, since this path sends meeting content to people the entitlement system never vetted.
- Entitlement: gate export/email under `collab.meetings.livedoc`.

---

## 5. Feature 4 — In-Meeting Text Chat

### 5.1 Professional pattern: ephemeral by default (Zoom / Google Meet style)

This is an important, deliberate product decision worth calling out: **most professional tools do *not* keep in-meeting chat in a permanent database after the call ends.** Zoom's in-meeting chat is only saved if the host explicitly enables "auto-save chat" or manually saves it during the call; Google Meet's in-call chat disappears once the meeting ends unless someone copies it out. This is a genuine privacy/compliance advantage (less data at rest = smaller liability surface), and it's the right default here.

| Path | Fit |
|---|---|
| **LiveKit data channel messages, kept in-memory / session-only** | Lowest latency, no new connection, and — critically — nothing lands in the permanent database by default |
| **Standalone chat-svc via WebSocket** | Only worth it if you need chat to work independently of A/V connection state; still shouldn't default to permanent storage |

**Recommendation:** Deliver chat live over the LiveKit data channel. `meeting-svc` holds messages **only in memory for the duration of the live session** (so late joiners can still load recent history from the active room) — nothing is written to a permanent table when the meeting ends. When the meeting ends, the in-memory session (and its chat log) is torn down.

### 5.2 Optional: let the user keep a copy (their choice, their device)

Same philosophy as screen recording and the live doc — if someone wants to keep the chat, that's an explicit, local action, not a silent server-side default:

- **"Save chat"** button available during the call (and once more in the end-of-meeting modal alongside the live-doc prompt) → exports the in-memory chat log to a `.txt`/`.md` file and downloads it straight to the user's device. No server storage involved.
- Could optionally be bundled into the same end-of-meeting modal as the live doc — one unified prompt: *"Save your meeting notes and chat?"* with separate download/email/discard choices for each.

### 5.3 Data model

No permanent table for chat messages. If you want a lightweight audit trail for compliance (e.g., "did someone share something inappropriate") without keeping full conversational content indefinitely, an optional short-retention log is reasonable:

```
meeting_chat_audit_log   (optional, short retention e.g. 24-72h, then purged)
├── id
├── meeting_id (FK)
├── sender_id / guest_display_name
├── body (text)
├── sent_at
└── purge_at
```

### 5.4 API additions to `meeting-svc`

```
POST   /v1/meetings/:id/chat            → send message (broadcast via LiveKit data channel; held in-memory for the live session)
GET    /v1/meetings/:id/chat            → recent in-session history only, for late joiners (served from the live session, not a DB table)
POST   /v1/meetings/:id/chat/export     → generates a downloadable file / triggers email of the chat log, same pattern as live-doc export
GET    /v1/public/meetings/:joinToken/chat  → guest-accessible variant, if guests can chat
```

- System messages (e.g., "Recording started," "Alex joined") flow through the same in-memory session log with `message_type = system` — reuse for the recording-consent notice in Feature 1.

---

## 6. Feature 5 — Share Attachments in Meeting

### 6.1 Flow

1. Participant clicks "Attach file" in chat panel.
2. Client uploads directly to object storage via a **pre-signed URL** issued by `meeting-svc` (avoids routing large files through your app server).
3. On upload completion, client sends a chat message with `message_type = attachment` referencing the file, broadcast live over the LiveKit data channel to everyone currently in the room.
4. **Any participant in the meeting — not just the uploader — sees the file appear in chat immediately and can download it right away, while the call is still live.** This is the core professional-tool behavior (Zoom/Teams both work this way): a shared file is instantly available to the whole room, not gated behind the meeting ending.
5. Attachments shared mid-call remain downloadable by any participant for as long as the meeting is live; download links for late joiners are also available since attachments (unlike chat) persist as real records — see 6.2.

### 6.1.1 Making live download fast and safe for everyone in the room

- **Instant availability:** don't wait for the (potentially slow) virus scan to complete before the uploader's own upload confirms — but *do* gate the **download** link for other participants behind `scan_status = clean`. Practically: show "Scanning…" to everyone else for a few seconds, then unlock the download button the moment the scan clears. This keeps the room safe without making people wait to see that a file was shared at all.
- **Signed, time-limited download URLs:** each participant's download request goes through `meeting-svc`, which checks they're a current, entitled participant in that live meeting before issuing a short-lived signed URL — so a file link can't be forwarded outside the meeting to someone who was never in it.
- **Live participant list check:** since guests can join via `joinToken`, the download-permission check should verify against the meeting's *current* participant roster (are they actually in the room right now, or were they at some point), not just "did they ever join."
- **UI:** inline file card in chat (icon by type, file name, size) with a visible "Download" button per participant — mirrors how Zoom/Teams render shared files inline rather than as a plain link.

### 6.2 Data model

```
meeting_attachment
├── id
├── meeting_id (FK)
├── uploaded_by
├── file_name
├── mime_type
├── size_bytes
├── storage_key (S3/GCS path)
├── scan_status (pending | clean | flagged)
└── uploaded_at
```

### 6.3 API additions

```
POST   /v1/meetings/:id/attachments/presign   → returns pre-signed upload URL + storage_key
POST   /v1/meetings/:id/attachments/:id/complete → confirms upload, triggers virus scan
GET    /v1/meetings/:id/attachments/:id        → download (signed, time-limited URL)
```

### 6.4 Security musts

- **Virus/malware scanning** before a file becomes downloadable to others (e.g., ClamAV sidecar or a cloud scanning API).
- **Live-participant check on every download request:** `meeting-svc` verifies the requester is a current participant in that specific meeting (member or validated guest) before issuing the signed download URL — this is what makes "anyone in the meeting can download it" safe rather than "anyone with the link."
- **File size/type limits** enforced both client-side (UX) and server-side (security — never trust the client).
- **Entitlement check**: gate behind `collab.meetings.attachments`, since this is a data-exfiltration surface worth controlling per-org.

---

## 6A. Feature 6 — Emoji Reactions & Raise Hand

Standard in Zoom/Meet/Teams — quick, low-friction signals that don't interrupt the speaker. Cheap to build, high perceived polish.

### 6A.1 What it covers

| Signal | Behavior |
|---|---|
| **Raise hand** | Toggle button in toolbar → participant's tile shows a hand icon + they're added to an ordered "queue" the host can see, so the host knows who asked first |
| **Emoji reactions** | Quick-tap emoji (👍 👏 ❤️ 😂 🎉 ✋ is sometimes folded in here too) → floats/animates briefly over the participant's tile, then disappears — ephemeral, not persisted in chat history |
| **Optional: yes/no or quick polls** | Some tools bundle "agree/disagree" thumbs as a lightweight reaction too — worth considering as a v2 add since the transport is identical |

### 6A.2 Architecture — reuse the LiveKit data channel

These are the lightest-weight feature in this whole plan — no new service needed. Send them as ephemeral events over the same LiveKit data channel you already use for chat/whiteboard sync:

```js
// Sending a reaction
room.localParticipant.publishData(
  new TextEncoder().encode(JSON.stringify({
    type: 'reaction',
    emoji: '👏',
    participantId: myId,
    ts: Date.now()
  })),
  { reliable: false } // fire-and-forget, no need for guaranteed delivery
);

// Raise hand (toggle, so needs reliable delivery + state)
room.localParticipant.publishData(
  new TextEncoder().encode(JSON.stringify({
    type: 'hand_raised',
    participantId: myId,
    raised: true,
    ts: Date.now()
  })),
  { reliable: true } // state changes should arrive reliably
);
```

- **Reactions:** `reliable: false` — if one drops, it doesn't matter, it's ephemeral and another will come along.
- **Raise hand:** `reliable: true` — this is a state toggle (on/off), so it must arrive; also worth having the host's client re-sync the full "who has their hand up" list on join/reconnect, since a dropped event would otherwise desync silently.

### 6A.3 Does this need backend/`meeting-svc` involvement?

Mostly no — these are transient, in-call-only signals, not data you need to persist or query later. Recommended minimal backend touch:

- **No new table needed for v1.** Keep it entirely client + LiveKit data channel.
- **Optional, if you want analytics:** log a lightweight `meeting_engagement_event` (reaction/hand-raise counts per meeting) for host-facing "engagement summary" reporting later — but this is a nice-to-have, not required to ship the feature.

### 6A.4 UI notes

- **Raise hand:** persistent icon on the toolbar (turns highlighted/active when raised); host sees a numbered queue ("3 hands raised") they can click to jump to; lowering is either manual (click again) or automatic when the host calls on them.
- **Reactions:** small emoji tray (5–7 common emoji) triggered from toolbar; reaction animates over the sender's video tile for ~2–3 seconds then auto-dismisses — don't clutter chat history with these.
- **Accessibility:** raise hand should also be reachable via keyboard shortcut (Zoom uses `Alt+Y` / Meet uses similar) — worth matching a familiar convention so users don't have to relearn one.

### 6A.5 Entitlement

- Given how lightweight this is, it likely doesn't need its own gate — but if you want tier differentiation, `collab.meetings.reactions` is the natural flag name, consistent with the others.

---

## 7. Cross-Cutting: New / Extended Services

| Service | Change |
|---|---|
| `meeting-svc` | Add attachment and recording-event endpoints/tables; add **export endpoints** for live-doc and chat (`/live-doc/export`, `/chat/export`) supporting download-to-device and email-to-attendees; extend meeting detail response to include `whiteboard_id`, `attachments_enabled` |
| `collab-svc` (new) | Yjs WebSocket server for whiteboard + live doc (session-scoped for chat/doc; whiteboard remains persistent per §3.4); horizontal scaling via `y-redis` or similar if you expect large concurrent boards |
| Notification/email pipeline | Reuse the existing invite/`.ics` email sender to also deliver exported live-doc and chat files as post-meeting "notes" emails |
| Object storage | New buckets/prefixes for attachments and whiteboard snapshots only. Live-doc/chat exports are generated on-demand and streamed/emailed, not stored long-term. Client-side screen recordings never leave the user's device |
| Entitlements | New sub-flags under `collab.meetings.*`: `.recording`, `.whiteboard`, `.livedoc`, `.chat`, `.attachments`, `.reactions` — lets you roll features out per-plan/tier independently |

---

## 8. Suggested Rollout Order

1. **Emoji reactions & raise hand** — the fastest win: no new service, no new tables, pure client + existing LiveKit data channel. Good for an early, low-risk release.
2. **Chat** — unlocks the message/attachment data model other features reuse.
3. **Screen recording (client-side)** — self-contained, no new backend service required.
4. **Attachments** — builds directly on chat's data model.
5. **Whiteboard** — introduces `collab-svc`; validate the Yjs sync pattern here first.
6. **Live doc** — reuses `collab-svc` once proven by the whiteboard.

This order minimizes new infrastructure early (reactions, chat, recording, attachments need no new service) and defers the one genuinely new piece of infrastructure (`collab-svc`) until you've validated demand.

---

## 9. Open Questions to Resolve Before Building

- Do guests (non-logged-in, joined via `joinToken`) get chat/whiteboard/doc access, or is that members-only?
- Should recordings ever be optionally uploaded to the org's storage (Approach B), or is local-only sufficient for v1?
- **Grace window before purge:** if the host closes the end-of-meeting modal without choosing download/email/discard, how long do you hold the doc/chat in memory before purging — a few minutes, or is "meeting ended" an immediate hard purge?
- **Who gets the end-of-meeting export prompt** — only the host, or every participant who typed in the doc/chat?
- **Email recipient list default:** should the exported notes email go to everyone invited, or only to those who actually joined the call?
- Retention policy for attachments and whiteboards (the two things that *do* persist by default) — how long do they live after a meeting ends?
- Does the recording consent banner need to block the recorder from starting until all participants acknowledge (stricter) or just notify (lighter-touch)?

---

*This plan is written to slot into your existing `meeting-svc` + LiveKit architecture without introducing a Zoom SDK dependency, consistent with your current "Zoom is naming only" design.*
