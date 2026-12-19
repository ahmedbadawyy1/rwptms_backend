# Meeting transcription, live captions, and minutes

Base URL: `/v1`. Start/stop require host or co-host. Worker ingest is service-key only.

Related: [30-meetings.md](./30-meetings.md), [36-meeting-collab-features.md](./36-meeting-collab-features.md)

---

## Configuration

| Variable | Role |
|---|---|
| `MEET_STT_PROVIDER` | Empty / `none` / `off` / `disabled` → captions unavailable. `livekit` dispatches a LiveKit agent. Any other value records Redis intent for an external STT worker. |
| `MEET_STT_AGENT_NAME` | LiveKit agent name. Default `taskio-transcriber`. |
| `MEET_TRANSCRIPTION_SERVICE_KEY` | Shared secret for worker ingest. Unset rejects every ingest request. |

If no STT provider is configured, start/stop return `TRANSCRIPTION_UNAVAILABLE` (HTTP 503). Join, media, chat, and end continue to work.

Optional compose profile: `docker compose --profile transcription ...`. Set `MEET_STT_AGENT_IMAGE` to the operator-supplied worker image. This repo does not include an STT model.

---

## Control plane

Host / co-host:

- `POST /v1/meetings/:id/transcription/start`
- `POST /v1/meetings/:id/transcription/stop`
- `POST /v1/meet/meetings/:meetingId/transcription/start|stop` (Meet JWT)
- `POST /v1/public/meetings/host/:meetingId/transcription/start|stop` (`hostSecret`)

Start with `MEET_STT_PROVIDER=livekit` calls LiveKit Agent dispatch. Other configured providers write `meeting:transcription:intent:<meetingId>` for the worker.

Live clients receive RELIABLE `meeting.transcription_state` on `meeting.control`.

---

## Worker ingest

```
POST /v1/internal/meetings/:id/transcript-segments
x-meet-transcription-key: <MEET_TRANSCRIPTION_SERVICE_KEY>
```

`Authorization: Bearer <key>` is also accepted.

Body:

```json
{
  "speakerIdentity": "u:…",
  "speakerName": "Ada",
  "participantId": null,
  "startMs": 1200,
  "endMs": 2400,
  "language": "en",
  "text": "We agreed to ship on Friday.",
  "isFinal": true
}
```

- Missing or wrong service key → `UNAUTHORIZED`
- `isFinal: true` (default) persists the segment and broadcasts
- `isFinal: false` broadcasts only

Broadcast: RELIABLE `meeting.caption` on topic `meeting.captions`:

```json
{
  "type": "meeting.caption",
  "participantIdentity": "u:…",
  "speakerName": "Ada",
  "text": "We agreed to ship on Friday.",
  "isFinal": true,
  "language": "en",
  "startMs": 1200,
  "endMs": 2400
}
```

Client caption overlay is out of scope for this API.

---

## Transcript and minutes

- `GET /v1/meetings/:id/transcript`
- `GET /v1/meetings/:id/minutes`
- Meet JWT and public host / guest equivalents

`settings.transcriptAccess`:

| Value | Who can read |
|---|---|
| `hosts` | Host / co-host (and public `hostSecret`) |
| `org` (default) | Host / co-host plus workspace org members |
| `participants` | Host / co-host plus meeting participants |

On meeting end, if transcription ran or final segments exist, meeting-svc inserts a `meeting_minutes` row (`pending`) and queues an async MoM job. The job summarizes transcript + chat into `summary`, `decisions`, and `actionItems`, then sets `status` to `ready`.

Minutes `GET` returns the pending or ready record. No transcription → `NOT_FOUND`.
