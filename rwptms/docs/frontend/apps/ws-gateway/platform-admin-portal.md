# ws-gateway — Platform Admin Portal

## Applicability

**No WebSocket connection** required for Taskio platform admin portal.

The admin SPA is REST-only (tenant management, plan builder, support queue). Real-time updates are optional nice-to-have:

- Poll support queue every 30s, or
- Add WS later for `support.ticket.updated` if implemented

---

## If adding realtime later

Use **platform JWT** (not workspace JWT) and separate socket namespace — confirm with backend before implementing.

Currently **not required** for MVP admin portal.
