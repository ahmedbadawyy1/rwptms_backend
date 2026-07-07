# RWPTMS — Product Feature List

**Remote Workforce Productivity & Task Management System**

| | |
|---|---|
| **Version** | 1.0 |
| **Status** | Web portal, mobile app, and desktop agent built |
| **Audience** | Sales, product, engineering, customer success |

---

## Executive summary

RWPTMS is an all-in-one platform for organizations with **remote or hybrid teams**. It unifies project management, HR and attendance, workforce monitoring, reporting, and communication in a single product.

**Core value proposition:** **Plan work → Execute work → Verify work → Report work**

Instead of stitching together Jira, Slack, Zoom, Hubstaff, and spreadsheets, teams operate from one system with one login.

---

## End-to-end value

| Stage | What RWPTMS delivers |
|-------|----------------------|
| **Plan** | Projects, epics, sprints, tasks, assignments, deadlines |
| **Execute** | Check-in/out, task timers, Kanban boards, chat, voice, meetings |
| **Verify** | Desktop agent (app usage, active/idle time), screenshots, live dashboards |
| **Report** | Productivity scores, attendance compliance, team KPIs, exports |

---

## Platform clients

| Client | Technology | Capabilities |
|--------|------------|--------------|
| **Web portal** | React | Admin, manager, and employee portals; full feature set |
| **Mobile app** | Flutter | Check-in/out, tasks, notifications, chat |
| **Desktop agent** | Flutter | Activity monitoring, screenshots, session sync |
| **Backend** | NestJS microservices | API gateway, domain services, realtime, reports |

---

## Feature catalog

### 1. Identity & access

- Organization sign-up and first admin creation
- Login and logout with secure session handling
- Multi-factor authentication (MFA)
- Password reset and invited-user onboarding
- Role-based access control: **employee**, **manager**, **org admin**, **super admin**

### 2. Organization & people

- Employee directory per organization
- Teams and team membership
- User profiles and personal settings
- Controlled invitation flow for new members

### 3. Project management

Jira-class delivery for software and business teams.

- Create and manage projects (owners, managers, members)
- Project lifecycle: **active → completed → archived**
- Kanban boards with custom columns and drag-and-drop
- Project overview, stats, and member roles (owner / contributor / viewer)
- Team-to-project auto-sync with per-user exclusions
- **Epics** — large initiatives spanning sprints
- **Sprints** — full Scrum cycle (plan, start, complete, velocity)
- **Backlog** — work not yet assigned to a sprint
- Issue types: Epic, Story, Task, Bug, Sub-task
- Workflow statuses: Backlog → To Do → In Progress → In Review → Done, and more
- Priorities: Critical, High, Medium, Low, Trivial
- Story points and time estimates
- Real-time collaborative boards (WebSocket updates)

### 4. Task execution

- Create, assign, and prioritize tasks
- Due dates and dependencies (blocking links)
- Move tasks across workflow stages
- Reorder and rank tasks within columns
- Comments, attachments, and labels
- Task timer: start, pause, resume, stop
- Worklogs (manual time logging on issues)
- **Agent time suggestions** — desktop agent proposes work blocks to log against tasks
- **Time inbox** — bulk confirm suggested worklogs
- Advanced search (**RWQL** — query language similar to Jira JQL)
- Automation rules (triggers and actions)

### 5. Time & attendance (HR)

- Check-in to start a work session
- Check-out to end the workday
- Breaks — start and end during active sessions
- Task timer linked to work sessions
- Attendance summary and daily compliance
- Leave requests and manager approval
- Holiday calendar
- Shift assignment and org default shift
- Work mode and location policy
- **Attendance disputes** — employee submits; manager reviews and corrects

### 6. Desktop agent (activity monitoring)

- Flutter/desktop agent installation and registration
- Continuous capture during work sessions:
  - Foreground application and window title
  - Active vs idle time segments
  - Keyboard and mouse activity signals
- Heartbeat for near-real-time visibility (“who is working now”)
- Application classification (productive / neutral / distracting)
- Session sync after agent restart
- Policy-driven configuration from server (idle threshold, capture rules)

### 7. Screenshots

- Policy-based screenshot capture during work sessions
- Secure upload and storage (MinIO / S3)
- Role-controlled viewing for managers and admins
- Evidence retention for audits and compliance review

### 8. Reporting & analytics

**Employee**

- Daily timeline: work time, active time, idle time
- Productivity score with **Explain my score** breakdown
- Top applications and task delivery summary

**Manager & admin**

- Team and organization reports with filters (team, date, user)
- Attendance compliance tracked **separately** from productivity score
- Productivity targets, thresholds, and alerts
- Team benchmarks and comparisons
- Project analytics: burndown, velocity, cumulative flow
- PDF and CSV export for business review

**Productivity score components**

| Component | Description |
|-----------|-------------|
| Active ratio | Share of work time that was active (not idle) |
| Focus ratio | Time in productive applications |
| Task delivery | Completed work vs expected (story points or tasks) |
| Idle penalty | Reduction for excessive idle time (fairness clamp applied) |

**Fairness rules:** productivity score is N/A on leave, holiday, and off-days; low-confidence days are flagged and excluded from punitive alerts.

### 9. Live dashboards

- **Manager:** live team dashboard — online status, current app, session state
- Real-time updates via Socket.IO and polling
- **Employee:** today summary, check-in status, quick actions

### 10. Communication

Discord / Slack-style messaging built into the platform.

**Auto-created channels**

| Channel | Scope |
|---------|--------|
| `#general` | Entire organization |
| `#announcements` | Org-wide (read-only for employees) |
| `#team-{name}` | Per team, members added automatically |

**Capabilities**

- Custom channels (admin / manager created)
- Direct messages (DM)
- Persistent text messaging
- File and image sharing
- Emoji reactions, threaded replies, pinned messages
- @mentions, notifications, and message search
- Create task from a message
- Voice rooms in any channel (LiveKit)
- Audio, video, screen share, and DM voice calls

### 11. Meetings

Zoom-style scheduled meetings native to RWPTMS.

- Scheduled video meetings with internal and external participants
- Open join link with optional passcode
- Email invitations with `.ics` calendar attachment
- 15-minute reminder emails
- Host controls: end meeting, regenerate passcode
- Guest join without login (public link)

### 12. Notion-style workspace

- Pages: folders, docs, notes, todo lists
- Rich block editor (headings, lists, code, images, tables, toggles, callouts)
- Kanban todo boards inside pages
- Collaborators, comments, and public share links
- Todo reminders

### 13. Notifications

- In-app alerts for key business events
- Email (invites, password reset, alerts, meeting reminders)
- User notification preferences
- Webhooks for external integrations

### 14. Administration & governance

- Monitoring and productivity policy configuration
- KPI thresholds and alert rules
- Shift, holiday, and work-mode policy management
- Audit trail for sensitive actions
- Super admin controls for cross-organization platform operations

---

## Role-based portals

| Capability | Employee | Manager | Org admin |
|------------|:--------:|:-------:|:---------:|
| Check-in / out and breaks | ✓ | ✓ | ✓ |
| My tasks and task timer | ✓ | ✓ | ✓ |
| My reports and score | ✓ | — | — |
| Leave requests and disputes | ✓ | Approve | Configure |
| Team chat and voice | ✓ | ✓ | ✓ |
| Live team dashboard | — | ✓ | ✓ |
| Projects, sprints, backlog | Assigned | ✓ | ✓ |
| Team and org reports / export | — | ✓ | ✓ |
| Policies, shifts, thresholds | — | Partial | ✓ |
| User and team management | — | Partial | ✓ |

---

## Technical foundation

| Layer | Technology |
|-------|------------|
| API | NestJS microservices (gateway + domain services) |
| Realtime | Socket.IO (chat, live updates) |
| Voice / video | LiveKit (self-hosted WebRTC) |
| Data | PostgreSQL (per service), Redis, NATS |
| Object storage | MinIO / S3 (screenshots, attachments) |
| Clients | React web portal · Flutter mobile · Flutter desktop agent |

---

## Competitive positioning

| Replaced category | Examples | RWPTMS module |
|-------------------|----------|---------------|
| Project management | Jira, Linear, Trello, Asana | Projects, tasks, sprints |
| Team communication | Slack, Teams, WhatsApp | Channels, DMs, voice |
| Meetings | Zoom, Google Meet | Scheduled meetings |
| Time & monitoring | Hubstaff, Time Doctor | Agent, attendance, reports |
| Documentation | Notion (partial) | Notion-style workspace |

---

## One-line summary

**RWPTMS is a unified remote-work platform that lets organizations manage projects like Jira, communicate like Slack and Zoom, track attendance and productivity like an HR system, and verify remote work with a desktop agent — all in one place.**

---

## Related documentation

- [Sales presentation](./rwptms/docs/SALES_PRESENTATION.md)
- [Product workflows](./rwptms/docs/APPS_FEATURES_APIS_WORKFLOWS.md)
- [HR & productivity guide](./rwptms/docs/FRONTEND_IMPLEMENTATION_GUIDE_HR_PRODUCTIVITY.md)
- [Communication system](./rwptms/docs/api/25-communication-system.md)
- [Agent integration](./rwptms/docs/agent/flutter-agent-integration.md)
