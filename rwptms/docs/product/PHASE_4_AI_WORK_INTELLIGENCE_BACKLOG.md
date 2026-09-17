# Phase 4 — AI Work Intelligence

**Audience:** AI / Backend Engineer (implementation handoff)  
**Product:** Taskio (RWPTMS) — Accountable Work Platform  
**Depends on:** Phase 0–3 complete (clean work + time + workforce signals)  
**Strategy:** [TASKIO_GLOBAL_PRODUCT_STRATEGY.md](./TASKIO_GLOBAL_PRODUCT_STRATEGY.md)  
**Principles:** [TASKIO_PRODUCT_PRINCIPLES.md](./TASKIO_PRODUCT_PRINCIPLES.md)  
**Events:** [TASKIO_EVENT_CATALOG.md](./TASKIO_EVENT_CATALOG.md)

**Rule:** Do not ship LLM write-actions without human approval. Do not send raw screenshots to an LLM by default. All AI context is tenant-scoped (`organizationId`).

---

## 1. Purpose

Deliver **AI Work Intelligence** on top of Taskio’s closed loop:

**Plan → Execute → Verify (agent/activity) → Report**

Goal: reduce status writing, surface risk earlier, and let users ask questions / take assisted actions over real work data — without hallucinating across tenants or mutating data silently.

---

## 2. Current state (baseline)

| Capability | Location | Notes |
|------------|----------|--------|
| Standup summary (LLM + rule-based fallback) | `report-svc` | `POST /v1/insights/standup/generate`; persists `StandupSummary` (`source`: `llm` \| `rule_based`) |
| Execution / productivity insights | `report-svc` | Deterministic metrics (not LLM) |
| Project health / workload / planned vs actual | `report-svc`, `project-svc`, `time-svc` | Structured inputs for AI |

**Not present yet:** shared AI package, chatbot, suggestion store, NL analytics tools, sprint planner, approval workflow for AI writes, org AI policy.

---

## 3. Architecture (locked decisions)

### Owning services

| Layer | Owner | Notes |
|-------|--------|--------|
| AI orchestration (prompts, tools, audit) | Prefer `report-svc` + shared `libs/ai` first | Split `ai-svc` only if latency/isolation requires it |
| Gateway HTTP | `gateway` | `/v1/ai/...` and existing `/v1/insights/...` |
| Domain reads/writes | `task-svc`, `project-svc`, `time-svc`, `agent-svc`, `comm-svc`, `meeting-svc`, `notion-svc` | AI calls services via NATS/HTTP; no direct cross-DB |
| Notifications | `notif-svc` | Digests, approval requests |
| Realtime (optional) | `ws-gateway` | Streaming chat tokens |

### AI feature contract (every feature)

| Dimension | Standard |
|-----------|----------|
| **Input** | Tenant-scoped issues, sprints, worklogs, agent **aggregates**, deps, membership — never cross-tenant |
| **Processing** | Deterministic metrics first; LLM only on redacted/structured summaries; model calls logged |
| **Output** | Structured recommendations + natural language; confidence + links to source entities |
| **Privacy** | No raw screenshots to LLM by default; activity titles optional via org policy; PII scrubbing |
| **Security** | Org AI policy; secrets in env/vault; prompt-injection defenses; rate limits |
| **Human approval** | Any write-action requires explicit confirm; read-only may auto-run under policy |

### Suggested schema (additive)

| Table | Purpose |
|-------|---------|
| `ai_runs` | One model invocation: org, user, feature, model, latency, token usage, status, redacted prompt hash |
| `ai_suggestions` | Proposed write payloads pending approve/reject/apply |
| `ai_conversations` / `ai_messages` | Chatbot threads (Phase 4A+) |
| `ai_org_policies` | Enable/disable features, model provider, retention, allow activity titles |

### Provider strategy

- Abstract behind `libs/ai` (`ChatProvider`, `EmbedProvider`).
- Support pluggable backends: OpenAI-compatible API, Gemini, local (Ollama), etc.
- Config via env (`AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`).
- Rule-based / deterministic fallbacks where quality or cost requires (pattern already used for standup).

---

## 4. Phase plan (within Phase 4)

| Sub-phase | Name | Focus | Write actions? |
|-----------|------|--------|----------------|
| **4A** | Foundation + Chatbot (read-only) | Platform, policy, audit, in-app assistant | No |
| **4B** | Summaries & Status | Project/team/sprint narratives, auto status reports | No |
| **4C** | Risk, Prioritization & Workload | Risk cards, ranking, capacity tips | Suggestions only |
| **4D** | Assisted Writes | Create/update issue, sprint plan apply, time suggestions | **Yes — approve-to-apply** |
| **4E** | NL Analytics & Collab AI | Natural-language reports, meeting/channel digests | No (tools read-only) |

Ship 4A → 4B before 4D. Do not start write-actions until suggestion + audit + approval UX is solid.

---

## 5. Tracking

| Epic | Title | Sub-phase | Owner services | Status |
|------|-------|-----------|----------------|--------|
| P4-E0 | AI platform foundation | 4A | `report-svc`, `libs/ai`, `gateway` | Not started |
| P4-E1 | In-app AI chatbot (read-only) | 4A | `report-svc`, `gateway`, portal | Not started |
| P4-E2 | Expand standup + project/team summaries | 4B | `report-svc`, `gateway` | Partial (standup only) |
| P4-E3 | Auto status / weekly reports | 4B | `report-svc`, `notif-svc`, `gateway` | Not started |
| P4-E4 | AI risk detection | 4C | `report-svc`, `project-svc`, `gateway` | Not started |
| P4-E5 | Smart prioritization | 4C | `report-svc`, `task-svc`, `gateway` | Not started |
| P4-E6 | Workload recommendations | 4C | `report-svc`, `project-svc`, `gateway` | Not started |
| P4-E7 | Issue drafting & classification | 4D | `task-svc`, `report-svc`, `gateway` | Not started |
| P4-E8 | Sprint planner (approve-to-apply) | 4D | `project-svc`, `report-svc`, `gateway` | Not started |
| P4-E9 | Time inbox AI suggestions | 4D | `time-svc`, `agent-svc`, `report-svc`, `gateway` | Not started |
| P4-E10 | NL analytics (tool-calling) | 4E | `report-svc`, `gateway` | Not started |
| P4-E11 | Meeting / channel digests | 4E | `meeting-svc`, `comm-svc`, `report-svc`, `gateway` | Not started |
| P4-E12 | Org AI policy + admin controls | 4A–4E | `admin-svc` / `report-svc`, `gateway` | Not started |

---

## 6. Epic specifications

### P4-E0 — AI platform foundation

**Goal:** Shared, safe substrate for all AI features.

#### Acceptance criteria

- [ ] `libs/ai` provider abstraction (chat + optional embeddings)
- [ ] `ai_runs` audit table (org, user, feature key, model, tokens, latency, status, error class)
- [ ] `ai_suggestions` table with states: `proposed` → `approved` \| `rejected` → `applied` \| `expired`
- [ ] Tenant isolation tests on every AI read path
- [ ] Rate limiting per org/user
- [ ] Redaction helper (emails, tokens, secrets) before LLM calls
- [ ] Feature flags / kill switch per org
- [ ] Graceful fallback when API key missing (deterministic or clear error)

#### Suggested API

- Internal only initially; no public LLM proxy from client.
- `GET /v1/ai/health` — provider configured?, degraded mode?

#### Non-goals

- Client-side API keys
- Free-form SQL generation
- Cross-tenant retrieval / training

---

### P4-E1 — In-app AI chatbot (read-only)

**Goal:** Work assistant users can ask about tasks, projects, time, and reports.

#### Primary intents (MVP)

| Intent | Example | Data sources |
|--------|---------|--------------|
| My work | “What are my overdue tasks?” | `task-svc` |
| Project status | “What’s blocked on Project X?” | `task-svc`, `project-svc` |
| Sprint | “How is this sprint going?” | `project-svc`, `report-svc` |
| Time | “How many hours did I log this week?” | `time-svc` |
| Explain score | “Why is my productivity score down?” | `report-svc` (aggregates only) |
| How-to | “How do I submit a timesheet?” | Curated help docs / static RAG |

#### Acceptance criteria

- [ ] Conversation create / list / continue
- [ ] Tool-calling (or structured retrieval) over **allowlisted** gateway/service APIs only
- [ ] Answers cite source entities (issue keys, project ids, links)
- [ ] No create/update/delete from chat in 4A
- [ ] Streaming optional (SSE/WebSocket)
- [ ] Portal: AI panel / page under product IA “AI (P4)”
- [ ] Audit every turn in `ai_runs`

#### Suggested API

- `POST /v1/ai/chat/conversations`
- `GET /v1/ai/chat/conversations`
- `POST /v1/ai/chat/conversations/:id/messages`
- `GET /v1/ai/chat/conversations/:id/messages`

#### Permissions

- Authenticated org member; answers filtered by existing RBAC (never leak issues outside project membership).

---

### P4-E2 — Summaries (standup + project / team)

**Goal:** Expand existing standup path into reusable summary engines.

#### Features

| Summary type | Input (structured) | Output |
|--------------|-------------------|--------|
| Standup (exists) | User activity / issues / worklogs window | Yesterday / Today / Blockers |
| Project weekly | Open issues, overdue, blockers, burndown, time burn | Narrative + top risks |
| Team pulse | Assignments, WIP, overdue, utilization | Short manager brief |

#### Acceptance criteria

- [ ] Standup remains backward-compatible
- [ ] Project summary endpoint with deterministic metrics payload + optional LLM narrative
- [ ] Persist summaries with `source`, `generatedAt`, entity refs
- [ ] Rule-based fallback when LLM unavailable

#### Suggested API

- `POST /v1/insights/standup/generate` (existing)
- `GET /v1/insights/standup-summary` (existing)
- `POST /v1/ai/summaries/project`
- `GET /v1/ai/summaries/project?projectId=&from=&to=`
- `POST /v1/ai/summaries/team`

---

### P4-E3 — Auto status / weekly reports

**Goal:** Draft status packs managers can copy or schedule.

#### Acceptance criteria

- [ ] Generate weekly status from project/team metrics
- [ ] Optional schedule → email/digest via `notif-svc`
- [ ] Editable draft stored; user owns final send
- [ ] No auto-post to external clients without explicit action

#### Suggested API

- `POST /v1/ai/status-reports/generate`
- `GET /v1/ai/status-reports/:id`
- `POST /v1/ai/status-reports/:id/schedule` (optional)

---

### P4-E4 — AI risk detection

**Goal:** Risk cards grounded in metrics (LLM optional for wording).

#### Signals (deterministic first)

- Due-date slip / overdue growth
- Blocked dependency chains
- WIP / capacity overload
- Sprint burn vs remaining
- Milestone at-risk status (Phase 2 risk register)

#### Acceptance criteria

- [ ] Risk cards with severity, evidence links, suggested focus
- [ ] LLM used only to phrase explanation (optional)
- [ ] Project hub + reports surfaces
- [ ] No false “confidence” without metric evidence

#### Suggested API

- `GET /v1/ai/risks?projectId=`
- `GET /v1/ai/risks/org` (manager+)

---

### P4-E5 — Smart prioritization

**Goal:** Rank backlog candidates using deadlines, deps, risk, and impact signals.

#### Acceptance criteria

- [ ] Ranked list with reasons + score breakdown
- [ ] Does not auto-reorder backlog without approval (see 4D if applying ranks)
- [ ] Respects project filters (sprint, epic, label)

#### Suggested API

- `POST /v1/ai/prioritize` — body: `{ projectId, issueIds? }` → ranked suggestions

---

### P4-E6 — Workload recommendations

**Goal:** Tips when someone is overloaded or underutilized.

#### Acceptance criteria

- [ ] Compare capacity vs assignment/time
- [ ] Suggest reassignment **candidates** (not applied)
- [ ] Manager-only by default

#### Suggested API

- `GET /v1/ai/workload/recommendations?projectId=` 

---

### P4-E7 — Issue drafting & classification

**Goal:** From a short note → draft issue fields; user confirms create.

#### Acceptance criteria

- [ ] Suggest title, description, acceptance criteria, type, priority, labels
- [ ] Creates `ai_suggestions` payload; apply calls existing `task-svc` create APIs
- [ ] Duplicate / similar issue hints when available

#### Suggested API

- `POST /v1/ai/issues/draft`
- `POST /v1/ai/suggestions/:id/approve`
- `POST /v1/ai/suggestions/:id/reject`

---

### P4-E8 — Sprint planner (approve-to-apply)

**Goal:** Propose sprint scope from backlog + velocity + capacity.

#### Acceptance criteria

- [ ] Proposed issue set with total points vs capacity
- [ ] Explicit approve applies via existing sprint assignment APIs
- [ ] Reject / edit-before-apply supported
- [ ] Full audit trail

#### Suggested API

- `POST /v1/ai/sprints/plan` → suggestion id
- `POST /v1/ai/suggestions/:id/approve` → apply to sprint

---

### P4-E9 — Time inbox AI suggestions

**Goal:** Map agent activity aggregates → suggested worklog / timesheet lines.

#### Acceptance criteria

- [ ] Suggestions only; user confirms before write to `time-svc` / worklogs
- [ ] Uses aggregates / app classification — not raw screenshots
- [ ] Respects productivity privacy modes (Phase 3)

#### Suggested API

- `GET /v1/ai/time/suggestions`
- `POST /v1/ai/suggestions/:id/approve`

---

### P4-E10 — NL analytics (tool-calling)

**Goal:** “Who worked most on Project Y last month?” → chart/table + citation.

#### Acceptance criteria

- [ ] Allowlisted report tools only (no free SQL)
- [ ] Answer includes data + source endpoint/params used
- [ ] Manager/org_admin scopes enforced
- [ ] Safe refusal when question out of scope

#### Suggested API

- `POST /v1/ai/analytics/query` — `{ question }` → `{ answer, visualization?, citations[] }`

---

### P4-E11 — Meeting / channel digests

**Goal:** Summarize meetings and missed channel activity into actions.

#### Acceptance criteria

- [ ] Meeting summary + action items (optional create-as-suggestion)
- [ ] Channel digest for period (“What did I miss?”)
- [ ] Transcript/text only when org policy allows retention
- [ ] Action items become `ai_suggestions`, not silent task creates

#### Suggested API

- `POST /v1/ai/meetings/:id/summarize`
- `POST /v1/ai/channels/:id/digest`

---

### P4-E12 — Org AI policy & admin controls

**Goal:** Org admins control what AI can see and do.

#### Acceptance criteria

- [ ] Enable/disable features per org
- [ ] Toggle: allow activity titles in prompts
- [ ] Retention for conversations / runs
- [ ] Provider/model override (platform default vs org)
- [ ] Usage dashboard (runs, tokens, errors) for org_admin / platform

#### Suggested API

- `GET/PATCH /v1/ai/policies/org`
- `GET /v1/ai/usage?from=&to=`

---

## 7. Portal / clients

| Surface | Scope |
|---------|--------|
| Customer workspace portal | AI page/panel, summaries, risk cards, suggestion approve UX |
| Mobile (later) | Chat + standup + my-work Q&A |
| Desktop agent | Time suggestions inbox only (no general LLM on device required) |
| Platform admin | Kill switch, abuse/usage monitoring (optional in 4A) |

Every FE task must define: goal, components, queries, actions, permissions, empty/loading/error.

---

## 8. Security, privacy, compliance checklist

- [ ] `organizationId` on every query and stored AI row
- [ ] Cross-tenant tests (expect 404, not 403 data leak)
- [ ] Prompt injection suite (malicious issue descriptions / comments)
- [ ] No screenshot binary to LLM by default
- [ ] PII scrubbing before provider call
- [ ] Secrets never logged; prompts stored redacted or hashed
- [ ] Human approval mandatory for mutations
- [ ] Rate limits + cost caps per org
- [ ] GDPR: delete conversations/runs on user/org data deletion paths

---

## 9. Testing requirements

| Layer | Required |
|-------|----------|
| Unit | Prompt builders, redaction, ranking/risk scoring |
| Integration | Tool allowlist, RBAC filtering, suggestion apply |
| Contract | Gateway DTOs for `/v1/ai/*` |
| Eval (lightweight) | Golden questions for chatbot + NL analytics; regression set |
| Load | Rate limit behavior under burst chat |

---

## 10. Exit criteria (Phase 4 GA)

1. **4A** chatbot live (read-only) with audit + tenant isolation tests green  
2. **4B** project/team summaries + standup GA  
3. **4C** risk cards + prioritization visible in portal  
4. **4D** at least one write path (issue draft **or** sprint plan) with approve-to-apply  
5. Org AI policy + kill switch  
6. No P0 privacy/isolation bugs open  
7. Documented runbook: provider keys, fallbacks, cost monitoring  

NL analytics (4E) and meeting digests may ship as **beta** after GA of 4A–4D.

---

## 11. Out of scope (Phase 4)

- Training org models on customer data
- Autopilot that mutates boards without confirmation
- Screenshot vision analysis (future; policy-gated)
- Replacing deterministic reports with LLM-only numbers
- Public multi-tenant AI marketplace
- Phase 5 items (SSO/SCIM, public developer platform, etc.)

---

## 12. Implementation order (engineer checklist)

1. **P4-E0** foundation (`libs/ai`, audit, suggestions, policy stub)  
2. **P4-E12** (minimal policy) + **P4-E1** read-only chatbot  
3. **P4-E2** / **P4-E3** summaries & status  
4. **P4-E4** → **P4-E6** risk / prioritize / workload (metrics-first)  
5. **P4-E7** → **P4-E9** approve-to-apply writes  
6. **P4-E10** / **P4-E11** advanced analytics & collab AI  

---

## 13. Open decisions (resolve before build)

| Decision | Options | Recommendation |
|----------|---------|----------------|
| Dedicated `ai-svc`? | Stay in `report-svc` vs new service | Start in `report-svc` + `libs/ai`; extract if needed |
| Default provider | OpenAI / Gemini / local | Provider-agnostic; pick one for staging |
| Embeddings / RAG store | Postgres pgvector vs external | Defer until help-docs / Notion RAG needed |
| Chat streaming | SSE vs WS | SSE via gateway for MVP |
| Cost model | Included in plan vs metered entitlement | Align with `billing-svc` entitlements before GA |

---

## 14. References

- Product strategy §17 AI Work Intelligence — [TASKIO_GLOBAL_PRODUCT_STRATEGY.md](./TASKIO_GLOBAL_PRODUCT_STRATEGY.md)
- Sales positioning (Coming Soon) — `Sales-Documentation/03-Core-Features.md`
- Existing standup API — gateway `POST /v1/insights/standup/generate`
- Phase 3 gate — [PHASE_3_IMPLEMENTATION_BACKLOG.md](./PHASE_3_IMPLEMENTATION_BACKLOG.md)

---

**Document owner:** Product / Engineering  
**Primary implementer:** AI Engineer (+ Backend on owning services)  
**Last updated:** 2026-08-07
