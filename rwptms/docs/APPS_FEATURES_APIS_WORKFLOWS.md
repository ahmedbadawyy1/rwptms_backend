# RWPTMS Product Logic: Feature List and Workflows

This document explains the system in **business language**:

- What features exist
- What business logic/rules drive them
- What user workflows happen in real use

This is not a technical architecture document.

---

## 1) What the system does overall

RWPTMS is a workforce productivity and task management platform for organizations that need to:

- Manage teams, projects, and tasks
- Track employee work sessions and attendance
- Collect activity evidence (agent activity and screenshots)
- Communicate through chat/voice
- Enforce company policies
- Monitor performance and generate reports

The core product idea is: **plan work, execute work, verify work, and report work**.

---

## 2) Full feature list (business view)

## A) Identity and access features

- Organization sign-up and first admin creation
- User login/logout and secure session handling
- Multi-factor authentication for stronger account security
- Password reset and invited-user onboarding
- Role-based access (employee, manager, org admin, super admin)

## B) Organization and people management features

- Employee directory for each organization
- Team grouping and team membership
- User profile and personal settings
- Controlled invitation flow to add new members

## C) Project management features

- Create and maintain projects with owners and members
- Archive/completion lifecycle for projects
- Board-style project workflow (columns/stages)
- Project-level visibility for managers and contributors

## D) Task execution features

- Create tasks and assign them to people
- Set task priority and due date
- Move tasks across workflow stages (to do, in progress, done, etc.)
- Reorder/rank tasks inside columns
- Add comments, dependencies, and attachments
- Track task updates over time for accountability

## E) Time and attendance features

- Check in to start a work session
- Check out to end a work session
- Start/end breaks during the day
- Log time against tasks (timer behavior)
- Attendance summary and daily compliance checks
- Leave requests and approval process
- Holiday calendar and shift assignment logic
- Attendance disputes and correction/reconciliation process

## F) Activity monitoring features

- Desktop/agent installation and registration
- Continuous activity capture during working sessions
- Heartbeat/liveness logic to confirm active tracking
- Activity classification and validation
- Productivity view built from captured activity

## G) Screenshot monitoring features

- Policy-based screenshot capture during sessions
- Secure screenshot storage and retrieval
- Controlled viewing by authorized roles
- Screenshot evidence available for audits/review

## H) Reporting and analytics features

- Employee-level productivity reports
- Team-level and organization-level report views
- Time, task, activity, and screenshot-based analytics
- Export-friendly report outputs for business review

## I) Notification features

- In-app alerts for key business events
- Email notifications (invites, reset, alerts, updates)
- User preferences for notification behavior
- Webhook-style external notification support

## J) Communication features

- Team channels for conversation
- Message exchange in channels
- Voice room participation
- Collaboration context tied to work activities

## K) Administration and governance features

- Monitoring and productivity policy configuration
- Security and operational controls for admins
- Audit trail of sensitive actions
- Super-admin controls for cross-organization operations

---

## 3) API groups in product terms

The system APIs are organized by business area:

- Auth
- Users
- Projects
- Tasks
- Time
- Agent
- Screenshots
- Reports
- Notifications
- Admin
- Super Admin
- Communication
- Dashboard

In product terms, this means every major feature above has dedicated APIs for frontend and client apps.

---

## 4) Business logic map (how rules are applied)

## Access logic

- A user can only perform actions allowed by their role.
- Sensitive actions require higher privileges (admin/super admin).

## Work ownership logic

- Projects belong to an organization.
- Tasks belong to projects.
- People are assigned based on team/project membership.

## Workflow logic

- Tasks move through defined work stages.
- Task dependencies can block downstream work until prerequisites are done.
- Project progress is derived from task movement and completion patterns.

## Time compliance logic

- Valid workday flow is check-in -> work/break cycles -> check-out.
- Missing or invalid session actions can trigger corrections/disputes.
- Policies (shift, location, work mode) influence what is considered compliant.

## Monitoring logic

- Agent activity and screenshots are tied to active work sessions.
- Monitoring data is filtered by policy and role-based visibility.
- Monitoring signals feed dashboards and reports.

## Notification logic

- Business events (task updates, approvals, policy events) can generate notifications.
- Delivery channel depends on user preferences and event type.

## Governance logic

- Policy changes and critical operations are auditable.
- Admin and super admin views provide oversight and control.

---

## 5) End-to-end workflows (non-technical)

## Workflow 1: New organization onboarding

1. Organization admin creates account.
2. Admin invites team members.
3. Invited users activate accounts and join teams.
4. Admin configures core policies (attendance/monitoring).

## Workflow 2: Daily employee work cycle

1. Employee signs in.
2. Employee checks in to start the day.
3. Employee works on assigned tasks and updates statuses.
4. Employee takes breaks when needed.
5. Employee checks out at day end.
6. System calculates attendance and productivity indicators.

## Workflow 3: Project delivery cycle

1. Manager creates project and defines workflow stages.
2. Tasks are created, assigned, and prioritized.
3. Team executes tasks and collaborates through comments/chat.
4. Tasks move to completion; blockers handled via dependencies.
5. Manager tracks progress and delivery risk through dashboards/reports.

## Workflow 4: Attendance exception handling

1. System detects attendance mismatch or missing data.
2. Employee submits dispute/correction request.
3. Manager/admin reviews and approves/rejects correction.
4. Corrected records update attendance and reporting outcomes.

## Workflow 5: Productivity monitoring and evidence review

1. Agent captures activity and screenshots during active sessions.
2. Managers/admins review evidence according to policy permissions.
3. Insights are used for coaching, compliance, and operational planning.

## Workflow 6: Alerts and communication loop

1. Important events occur (assignments, approvals, policy actions).
2. Users receive in-app/email notifications.
3. Teams coordinate via channels and voice when immediate collaboration is needed.

---

## 6) Scope note

This document focuses on product logic and business workflows.  
It does not include model-level schema details or per-endpoint payload structures.

