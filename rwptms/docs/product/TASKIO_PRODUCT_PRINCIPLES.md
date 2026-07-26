# Taskio Product Principles

**Audience:** Product, engineering, design, AI coding agents (Cursor), QA  
**Status:** Binding — apply to every epic, PR, and agent prompt  
**Related:** [TASKIO_GLOBAL_PRODUCT_STRATEGY.md](./TASKIO_GLOBAL_PRODUCT_STRATEGY.md) · [PHASE_0_IMPLEMENTATION_CHECKLIST.md](./PHASE_0_IMPLEMENTATION_CHECKLIST.md)

These rules stop Taskio from drifting into an unstructured collection of features or a Jira clone.

---

## 1. Taskio is not a Jira clone

Do not copy Jira’s information architecture, vocabulary-as-product, or feature checklist for its own sake.

Taskio is an **Accountable Work Platform**: planned work + actual time + workforce signal + work intelligence.

Before building anything “like Jira,” ask: does this strengthen the closed loop of plan → person → time → progress → outcome?

---

## 2. Every major work item connects the loop

Every major work item and feature must connect:

**project → person → time → progress → outcome**

If a feature only moves cards without touching assignment, time truth, progress evidence, or outcomes, it is incomplete or out of scope until the loop is designed.

---

## 3. AI is never the source of truth

The **Work Graph** is the source of truth:

- Organizations, projects, issues, hierarchy, dependencies  
- Assignments, workflows, sprints  
- Worklogs, timers, sessions  
- Agent activity aggregates (as recorded facts)  
- Reports derived from those facts  

AI may summarize, recommend, and draft. AI must not silently invent or overwrite authoritative state.

---

## 4. Definition of Done is full-stack

No feature is complete until **all** of the following exist and work together:

1. Backend domain logic  
2. API (gateway contract)  
3. Frontend (portal UX where user-facing)  
4. Permissions (org role + project capability as required)  
5. Events (canonical emit + documented consumers)  
6. Tests (unit / integration / contract / isolation as appropriate)

Schema-only, backend-only, or “UI mock” work is not shippable product.

---

## 5. No feature may bypass tenant isolation

Every query, list, event handler, job, cache key, websocket room, report, and AI prompt must be scoped by `organizationId` (or equivalent tenant key).

Cross-tenant access must fail closed (prefer `404` over leaking existence where that is the platform pattern). Isolation tests are mandatory for list and search paths.

---

## 6. No new microservice by default

Do not create a new microservice unless the domain **cannot** fit an existing owner:

| Domain | Owner |
|--------|--------|
| Projects, boards, sprints, automation policy, templates | `project-svc` |
| Work items, hierarchy, comments, links | `task-svc` |
| Attendance, timers, timesheets | `time-svc` |
| Agent activity | `agent-svc` |
| Aggregates, charts, health, AI metrics | `report-svc` |
| Notification fan-out | `notif-svc` |
| Realtime | `ws-gateway` |
| Auth / SSO / SCIM | `auth-svc` (+ `compliance-svc` where needed) |

Prefer a shared lib package over a new deployable until isolation, scale, or compliance forces a split.

---

## 7. One canonical contract per important event

Every important domain event has **one** canonical name, payload schema, and version.

- Emitters and consumers must share the same contract.  
- Aliases are transitional only and must be mapped in one place (e.g. `ws-gateway`).  
- Payload mismatches are P0 bugs, not “eventual consistency.”

Maintain a versioned event catalog; contract tests guard it.

---

## 8. Every user-visible metric has a traceable source

Any number shown in UI (burndown, utilization, health, productivity, AI confidence) must cite:

- Owning service  
- Source entities / query  
- Time range  
- Aggregation rule  

No orphan dashboard numbers. Portal must not invent SQL that `report-svc` should own.

---

## 9. AI recommendations must show why

Every AI recommendation must expose:

- Inputs used (issue IDs, sprint, metrics)  
- Reasoning summary (human-readable)  
- Confidence or uncertainty  
- Links back to Work Graph entities  

Opaque “because AI said so” is forbidden.

---

## 10. Every AI write action requires human approval

Read-only AI (summaries, risk cards, NL analytics answers) may run without approval subject to org AI policy.

Any AI action that **mutates** state (reassign, reprioritize, change sprint membership, create issues, apply plans) requires **explicit human confirmation** before apply. No silent autopilot writes.

---

## Quick review checklist (use on every PR / agent task)

- [ ] Strengthens Accountable Work loop (not Jira-clone chrome)  
- [ ] Connects project → person → time → progress → outcome (or explicitly justified exception)  
- [ ] Work Graph remains source of truth; AI does not overwrite silently  
- [ ] Backend + API + FE + permissions + events + tests  
- [ ] Tenant isolation verified  
- [ ] Fits existing service ownership  
- [ ] Canonical event contract updated if events change  
- [ ] Metrics are traceable  
- [ ] AI explainability + approval gates if AI is involved  

---

## Enforcement

- Product and tech leads reject epics that violate these principles.  
- Cursor / coding agents must load this file when implementing product features.  
- Phase gates in the global strategy (especially Phase 0 before expansion) override opportunistic feature work.
