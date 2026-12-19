# Taskio Meet — Standalone frontend repo (build guide)

**Product:** `meet.taskio.digital` — guest-first video meetings, separate from the workspace portal.  
**Backend:** existing `meeting-svc` via gateway (`/v1/meetings`, `/v1/public/meetings`, `/v1/admin/meet/policy`).  
**Portal meetings module:** unchanged and still valid for workspace-embedded meetings.  
**DevOps (migration + CORS + LiveKit):** [taskio-meet-devops-setup.md](../../../deployment/taskio-meet-devops-setup.md)

Related API / product docs:

- [meet-hub-frontend.md](./meet-hub-frontend.md) — hub flows (instant, code, waiting room)
- [meet-org-admin-settings.md](./meet-org-admin-settings.md) — org policy
- [meeting-room-collab-ui.md](./meeting-room-collab-ui.md) — in-room collab
- [api/30-meetings.md](../../../api/30-meetings.md) · [api/31-meetings-frontend-integration.md](../../../api/31-meetings-frontend-integration.md) · [api/36-meeting-collab-features.md](../../../api/36-meeting-collab-features.md)

---

## 1. Goal

Ship a **dedicated Meet SPA** with:

| Requirement | Approach |
|-------------|----------|
| Dedicated branding / domain | Own app + `meet.taskio.digital` |
| Guest-first UX | Public routes load first; no portal chrome / sidebar |
| Own deploy / versioning | Separate Git repo + CI/CD |
| Full meeting features | Same gateway APIs as portal Meet |

Do **not** fork backend. This repo is UI + LiveKit client only.

---

## 2. Suggested repo layout

```
taskio-meet/                 # new repo (sibling of portal)
├── public/
│   ├── favicon.svg
│   └── logo.svg             # see §4 Brand
├── src/
│   ├── assets/
│   │   └── brand/
│   │       └── taskio-meet-logo.png
│   ├── app/
│   │   ├── router.tsx
│   │   └── providers.tsx
│   ├── features/
│   │   ├── hub/             # New meeting, schedule, join code, lists
│   │   ├── join/            # Guest + member lobby
│   │   ├── room/            # LiveKit stage, toolbar, panels
│   │   ├── waiting/         # Waiting-room poll UX
│   │   ├── auth/            # Login / token bridge from portal
│   │   └── settings/        # Org Meet policy (org_admin)
│   ├── shared/
│   │   ├── api/             # gateway client
│   │   ├── livekit/
│   │   ├── ui/              # design system components
│   │   └── i18n/
│   └── styles/
│       └── tokens.css
├── .env.example
├── package.json
└── README.md
```

**Recommended stack (match portal for reuse):**

- React + TypeScript + Vite
- React Router
- `@livekit/components-react` + `livekit-client`
- Tailwind CSS
- Optional: copy room patterns from `portal/rwptms-portal/src/features/meetings/` (adapt; don’t import portal as dependency)

---

## 3. Routes (standalone)

| Path | Auth | Screen |
|------|------|--------|
| `/` | Optional | **Meet home** — brand hero + New meeting / Join / Schedule |
| `/new` | JWT | Schedule meeting form |
| `/m/:id` | JWT | Member lobby → room |
| `/j/:joinToken` | Public | Guest lobby (open link) |
| `/j` | Public | Join by code (`?code=` or form) |
| `/settings` | org_admin | Meet org policy |
| `/login` | — | Workspace login redirect / OAuth / paste-token bridge |

**Share links:** configure backend `PUBLIC_APP_URL=https://meet.taskio.digital` so emails and `joinUrl` open this app:

```
https://meet.taskio.digital/j/{joinToken}
```

Keep portal `/meet/join/:token` as a **redirect** to Meet for a transition period if needed.

---

## 4. Brand — Taskio Meet logo

Derived from the **official Taskio mark** (`icon.png`) in a **Google Meet–style** camera badge (rounded tile + video lens), keeping Taskio blues → purple arrow DNA.

### Assets

| File | Use |
|------|-----|
| [taskio-meet-icon.png](./assets/taskio-meet-icon.png) | App icon, favicon, PWA, room top-bar |
| [taskio-meet-lockup.png](./assets/taskio-meet-lockup.png) | Home hero, login, marketing |

![Taskio Meet icon](./assets/taskio-meet-icon.png)

![Taskio Meet lockup](./assets/taskio-meet-lockup.png)

**FE repo paths:**

```
src/assets/brand/taskio-meet-icon.png
src/assets/brand/taskio-meet-lockup.png
public/favicon.png   ← from icon
```

Also mirrored at repo root for design handoff: `backend/taskio-meet-icon.png`, `backend/taskio-meet-lockup.png`.

### Brand system (aligned with Taskio icon)

| Token | Value | Role |
|-------|-------|------|
| `--meet-blue-deep` | `#1B4FD8` | Primary blue (Taskio) |
| `--meet-blue` | `#3B6EF5` | Mid blue |
| `--meet-lavender` | `#8B9CFF` | Soft accent |
| `--meet-purple` | `#7B2FF7` | Arrow / “Meet” emphasis |
| `--meet-ink` | `#1A2332` | Text |
| `--meet-surface` | `#F7F8FA` | Page background |
| `--meet-card` | `#FFFFFF` | Interactive panels |
| `--meet-line` | `#E2E6EC` | Hairlines |
| `--meet-live` | `#0B8F5A` | LIVE badge |
| `--meet-danger` | `#C62828` | End / kick / recording |
| `--meet-room-bg` | `#0E141B` | In-call stage |

**Typography**

- Display / brand: **Plus Jakarta Sans** or **General Sans** (not Inter/Roboto)
- Wordmark: “Taskio” in ink, “Meet” in `--meet-purple`
- Meeting code: monospace tabular

**Logo usage**

- Home first viewport: **lockup** is hero-level
- Guest join: **icon** above meeting title
- In-room: **icon only** (28–36px) in top bar
- Do not recolor the icon gradients; use as provided

### Brand system (professional, not portal dashboard)

Avoid cream/terracotta “AI defaults” and dense admin chrome. Use Taskio blue/purple above.

---

## 5. Professional UI — screen specs

### 5.1 Design principles

1. **One composition per viewport** — hub is not a dashboard of widgets.
2. **Guest-first** — join path has no sidebar, billing, or project chrome.
3. **Calm density** — large type, generous whitespace; cards only when they wrap an action.
4. **Motion with purpose** — soft fade-in for home actions; pulse for LIVE/REC; waiting-room “waiting…” breathe animation.
5. **Room = cinema** — dark stage, light controls, high contrast toolbar.

### 5.2 Home (`/`) — first viewport

```
┌──────────────────────────────────────────────────────────────┐
│                                                              │
│              [ Taskio Meet logo — large ]                    │
│                                                              │
│         Video meetings for your workspace                    │
│         Join with a link or code. No app install.            │
│                                                              │
│     [ New meeting ]   [ Join with code ]   [ Schedule ]      │
│                                                              │
│                    Sign in for your meetings →               │
└──────────────────────────────────────────────────────────────┘
```

- Soft radial wash behind logo (`blue/purple` at 6% opacity from Taskio palette) — not a flat white void.
- Primary CTA: **New meeting** (filled `--meet-blue-deep`).
- Secondary: outline **Join with code**.
- Tertiary text link: Schedule / Sign in.
- Below fold (signed-in only): Upcoming / Past lists.

### 5.3 Guest join (`/j/:token`)

```
┌─────────────────────────────┐
│     [logo mark]             │
│     Meeting title           │
│     Host · time             │
│                             │
│  ┌───────────────────────┐  │
│  │  Camera preview       │  │
│  └───────────────────────┘  │
│  Your name  [____________]  │
│  Passcode   [____] (if on)  │
│  [ Join meeting ]           │
└─────────────────────────────┘
```

- If `passcodeEnabled === false`, **hide** passcode field.
- If `guestJoinAllowed === false`, show clear org-disabled state (no dead “Join”).
- On `{ status: "waiting" }` → store `waitingTicketId` and `ticketSecret`, then show the waiting screen with brand mark + “The host will let you in soon”. Poll `GET /public/meetings/:joinToken/waiting/:ticketId?ticketSecret=`.

### 5.4 Meet room

Reuse structure from [meeting-room-collab-ui.md](./meeting-room-collab-ui.md):

- Top: title · LIVE · timer · REC · Invite (host)
- Center: LiveKit stage
- Bottom toolbar: Mic · Cam · Share · React · Hand · Chat · Board · Files · Notes · Leave · End†
- Host extras: Record, Mute all, Lock, Waiting list, Kick

Toolbar buttons: 48px hit targets, icon + optional label on desktop; icon-only on mobile. Active state = Taskio blue fill, not rainbow.

### 5.5 Join-by-code modal / page

Large monospace input, auto-format `abc-defg-hij`, paste-friendly. One primary **Join**.

---

## 6. API wiring (same backend)

### Env

```bash
VITE_API_BASE_URL=https://api.taskio.digital/v1
VITE_WS_URL=https://ws.taskio.digital          # if needed for collab Socket.IO
VITE_APP_URL=https://meet.taskio.digital
VITE_PORTAL_URL=https://{slug}.taskio.digital  # “Open workspace” / login bridge
```

Use `livekitWsUrl` from join response — do not hardcode LiveKit in FE env unless required for diagnostics.

### Core calls

| Action | Method | Path |
|--------|--------|------|
| Instant | POST | `/public/meetings/instant` |
| Schedule (no login) | POST | `/public/meetings/schedule` |
| Schedule (portal JWT) | POST | `/meetings` |
| List | GET | `/meetings?filter=upcoming\|past` |
| Member join | POST | `/meetings/:id/join` |
| Resolve code | GET | `/meetings/resolve-code?code=` |
| Join by code | POST | `/meetings/join-by-code` |
| Guest preview | GET | `/public/meetings/:joinToken` |
| Guest join | POST | `/public/meetings/:joinToken/join` |
| Guest by code | GET/POST | `/public/meetings/by-code/:code` … |
| Waiting poll | GET | `/public/meetings/:joinToken/waiting/:ticketId?ticketSecret=` |
| Host waiting | GET/POST | `/meetings/:id/waiting…` |
| Lock / unlock | POST | `/meetings/:id/lock` · `/unlock` |
| Kick | POST | `/meetings/:id/moderation/kick` |
| Org policy | GET/PATCH | `/admin/meet/policy` |

Collab (chat, recording, whiteboard, notes): same as [36-meeting-collab-features.md](../../../api/36-meeting-collab-features.md).

### Auth bridge

Guests: no JWT.  
Members: workspace JWT (`aud=workspace`) — options:

1. **Redirect login** to portal → return with `?access_token=` / cookie on shared parent domain, or
2. **Embedded login** page calling `auth-svc` via gateway (`/v1/auth/login`).

Prefer shared cookie domain `*.taskio.digital` when possible.

### CORS

Add `https://meet.taskio.digital` (and local Vite origin) to gateway `CORS_ORIGINS` and `WS_CORS_ORIGIONS`.

---

## 7. Implementation phases

### Phase A — Skeleton + brand (1–2 days)

- [ ] Vite React app, tokens, logo, routing
- [ ] Home composition (logo hero + 3 CTAs)
- [ ] Guest preview + join (open link, no passcode UI when off)
- [ ] LiveKit connect for guest + host

### Phase B — Hub parity (3–5 days)

- [ ] Instant meeting + copy link/code sheet
- [ ] Join by code
- [ ] Waiting room (guest poll + host admit)
- [ ] Member list upcoming/past
- [ ] Lock / kick / mute-all

### Phase C — Full room (reuse portal patterns)

- [ ] Chat, reactions, raise hand
- [ ] Cloud + local recording
- [ ] Attachments, whiteboard, live notes
- [ ] Multi-device sessions
- [ ] Recurring schedule form

### Phase D — Admin + polish

- [ ] Org Meet settings page
- [ ] i18n (EN/AR if portal supports)
- [ ] PWA icons, SEO, error states, empty states
- [ ] Redirect from portal `/meet/join/*` → Meet app

---

## 8. Deploy

| Item | Value |
|------|--------|
| Domain | `meet.taskio.digital` |
| Hosting | Cloudflare Pages / Vercel / S3+CDN |
| CI | Own GitHub Actions on this repo |
| Backend `PUBLIC_APP_URL` | `https://meet.taskio.digital` (or Meet-specific env if you split later) |

**Versioning:** semantic tags `meet-web@1.x.y` independent of portal releases.

---

## 9. Relationship to portal

| App | Role |
|-----|------|
| **Portal** | Workspace (tasks, time, chat, docs). Meetings module can remain for in-workspace deep links. |
| **Taskio Meet** | Primary video product — guests, hub, room, share links |

Do not remove portal meetings until Meet app covers production flows and redirects are live.

---

## 10. Definition of done (FE repo)

- Guest can open share link on `meet.taskio.digital`, enter name only, join (or wait) without portal UI
- Host can start instant meeting, copy link/code, run full room features gated by entitlements
- Brand logo (Taskio-derived Meet icon + lockup) + blue/purple system consistent on home, join, and room
- Own CI/CD and domain; portal still works for non-Meet work

---

## 11. Quick start checklist for the FE team

1. Create repo `taskio-meet` (React + Vite + TS + Tailwind + LiveKit)
2. Drop in logos from [./assets/taskio-meet-icon.png](./assets/taskio-meet-icon.png) and [./assets/taskio-meet-lockup.png](./assets/taskio-meet-lockup.png)
3. Implement tokens from §4 (Taskio blue/purple)
4. Wire guest join first (fastest demo)
5. Add instant + hub
6. Port room shell from portal meetings feature
7. Point DNS + `PUBLIC_APP_URL` + CORS
