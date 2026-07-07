# platform-svc — Customer SaaS Portal

## Applicability

**platform-svc is not used by the customer workspace SPA.**

Customers never call `/v1/platform/*`.

---

## What customers interact with instead

| Need | Customer API |
|------|--------------|
| Login | `POST /v1/auth/login` (auth-svc) |
| Register trial | `POST /v1/auth/register` |
| Billing | `/v1/billing/*` (billing-svc) |
| Support | `/v1/support/*` (support-svc) |

---

## Indirect effects

When Taskio staff provisions a tenant via admin portal, the customer receives:
- `workspaceUrl` (e.g. `https://acme.taskio.digital`)
- Invite email or `inviteToken` link

Customer frontend handles:
- `POST /v1/auth/invite/accept`
- Or login if `linkedExistingAccount: true` (multi-org picker)

---

## Cross-reference

- [auth-svc/customer-portal.md](../auth-svc/customer-portal.md)
- [billing-svc/customer-portal.md](../billing-svc/customer-portal.md)
