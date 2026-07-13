# screenshot-svc — Flutter Mobile Integration

**Status:** N/A for standard mobile employee app.

---

## Why N/A

Screenshot capture and policy enforcement are designed for the **desktop agent** (Windows/macOS/Linux), not iOS/Android mobile apps. The gateway routes under `/v1/screenshots` handle:

- Desktop screenshot upload from agent
- Screenshot policy configuration (admin)
- Gallery review (manager portal)

Mobile devices do not participate in screenshot monitoring workflows.

---

## If building a tablet/desktop Flutter app

See:

- [../../api/13-screenshots-agent-and-portal.md](../../api/13-screenshots-agent-and-portal.md)
- [../../api/21-screenshot-policy-frontend.md](../../api/21-screenshot-policy-frontend.md)
- [../../frontend/apps/screenshot-svc/customer-portal.md](../../frontend/apps/screenshot-svc/customer-portal.md)

---

## Mobile app action

**Do not implement** screenshot modules in the phone app. If product requirements change, revisit entitlement `monitor.screenshots`.
