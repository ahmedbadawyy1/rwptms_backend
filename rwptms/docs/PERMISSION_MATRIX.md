# Permission matrix (JP-001 / §11)

This document maps **RWPTMS_projects.md §11** to **enforcement in code** (JP-002).

## Roles

| Layer | Values | Source |
|--------|--------|--------|
| **Org JWT** | `super_admin`, `org_admin`, `manager`, `employee`, … | Gateway / `authRole` on NATS payloads |
| **Project membership** | `admin`, `manager`, `developer`, `viewer` (+ legacy `owner`, `contributor`) | `project_members.role` |

**Resolution (project-svc `ProjectPermissionService`):**

- `super_admin` / `org_admin` → treated as **project admin** for capability checks (full §11 first column).
- Org **`manager`** JWT → **project manager** capabilities for any project in the org (can view without `project_members` row, per existing `assertViewAccess`).
- Otherwise → must be in **`project_members`**; capabilities follow that role.

## Capabilities → §11

Implemented via **`PROJECT.CHECK_CAPABILITY`** (`NATS_PATTERNS.PROJECT.CHECK_CAPABILITY`). Task mutations pass an optional **resource** (`issueAssigneeId`, `issueReporterId`, `issueCreatedBy`) for **own** vs **any** checks.

| Capability | Viewer | Developer | Proj. manager | Proj. admin | Org admin / super admin |
|------------|--------|-----------|---------------|-------------|-------------------------|
| `issue:create` | — | ✓ | ✓ | ✓ | ✓ |
| `issue:edit_own` | — | ✓ (stakeholder) | ✓ | ✓ | ✓ |
| `issue:edit_any` | — | — | ✓ | ✓ | ✓ |
| `issue:delete_own` | — | ✓ (stakeholder) | ✓ | ✓ | ✓ |
| `issue:delete_any` | — | — | ✓ | ✓ | ✓ |
| `issue:transition` | — | ✓ | ✓ | ✓ | ✓ |
| `issue:reorder` | — | ✓ | ✓ | ✓ | ✓ |
| `comment:add` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `time:log` | — | ✓ | ✓ | ✓ | ✓ |
| `sprint:manage`, `workflow:configure`, `board:configure`, `reports:export`, `automation:manage`, `members:manage` | — | — | ✓ | ✓ | ✓ |

**Stakeholder** for “own” = assignee, reporter, or creator (`created_by`).

## Gateway ↔ services (high level)

| Area | Gateway prefix | Enforcement |
|------|----------------|-------------|
| Tasks / issues | `/v1/tasks/*` | JWT + task-svc **`CHECK_CAPABILITY`** on create/update/transition/comment/worklog/archive/reorder |
| Projects | `/v1/projects/*` | project-svc **`assertViewAccess`** / **`isProjectAdminOrOrgAdmin`** (existing) |
| Workflow JSON | `PATCH` project update with `workflowConfig` | **`isProjectAdminOrOrgAdmin`** on `PROJECT.UPDATE` |

Exact HTTP routes change with versioning; the **capability** names above are the stable contract for services and automation.

## Workflow config (JP-020/021)

- **`projects.workflow_config`**: JSON `WorkflowConfigV1` (`version: 1`, `transitions: Record<status, status[]>`).
- **`PROJECT.GET_WORKFLOW`**: returns stored config or **code default** (`default-workflow.ts`), aligned with the previous hard-coded graph.
- **Transitions** are validated in **`TaskStateMachineService`** using this graph; existing **assignee / manager-only** edge rules still apply after the graph check.

### V2 architecture note

- Workflow remains the transition authority; boards are view-layer mappings.
- `board:configure` and `workflow:configure` are distinct capabilities and should remain independently enforceable.
- Completed sprint restrictions are operation-specific (board movement blocked; non-board edits may still be allowed).

## Maintenance

When adding a new **mutating** task or project RPC, either:

1. Call **`CHECK_CAPABILITY`** with the right capability, or  
2. Document an intentional exception here and in **`RWPTMS_JIRA_PARITY.md`**.
