

## RWPTMS
## Project Management System
## Specification & Cursor Implementation Guide
Version1.0 — FINAL
Based onJira Enterprise Feature Set
BackendNestJS v10 Microservices (project-svc + task-svc)
FrontendReact 18 + Vite + TailwindCSS + dnd-kit
DateMarch 2026
StatusReady for Cursor Implementation
This document defines every project management feature for RWPTMS based on Jira
Enterprise — adapted for remote workforce management with full Cursor task prompts.

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 2RWPTMS Project Management v1.0March 2026
Table of Contents
## 1. System Architecture & Microservice Design
## 2. Issue Hierarchy — Epic → Story → Task → Sub-task
## 3. Issue Fields — System & Custom Fields
## 4. Workflow Engine — Status, Transitions, Automation
## 5. Board System — Kanban & Scrum
## 6. Backlog Management & Sprint Planning
## 7. Sprint Management — Full Scrum Cycle
## 8. Reporting & Analytics Suite
- Advanced Search & Filtering (RWQL)
## 10. Automation Engine
## 11. Permissions & Security Matrix
## 12. Notifications System
## 13. Time Tracking & Estimates
## 14. Issue Linking & Dependencies
- Database Schema — Full DDL
- HTTP API Reference
## 17. Cursor Implementation Tasks (01–12)

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 3RWPTMS Project Management v1.0March 2026
## 1. System Architecture & Microservice Design
RWPTMS  project  management  runs  across  two  existing  microservices  already  in  the  monorepo:
project-svc (port 3003) handles projects, epics, sprints, boards, and versions. task-svc (port 3004)
handles  all  issues,  sub-tasks,  comments,  attachments,  time  logs,  and  links.  Both  share  the  same
NestJS NATS transport layer and follow the same JWT + RBAC patterns as the rest of the system.
What this replaces
- Jira Software — Scrum boards, backlog, sprints, epics, stories, bugs
- Jira Work Management — Business projects, task tracking, status workflows
- Linear — Fast issue creation, keyboard shortcuts, cycle tracking
- Trello — Kanban boards with drag-and-drop
- Asana — Project timelines, workload management
## 1.1 Microservice Responsibilities
ServicePortDB PortOwns
project-svc30035435Projects, Epics, Sprints, Boards, Versions, Components
task-svc30045436Issues, Sub-tasks, Comments, Attachments, Time logs, Links, Labels
user-svc30025434Members, Teams, Roles (already built)
notif-svc30095441Notifications, Watchers, @mentions (already built)
report-svc30085440Charts, Burndowns, Velocity, CFD (extend existing)
## 1.2 Frontend Pages Structure
RouteComponentDescription
/projectsProjectsListAll projects grid — create, filter, archive
/projects/:id/boardKanbanBoardDrag-drop Kanban / Scrum board
/projects/:id/backlogBacklogBacklog list + sprint planning
/projects/:id/sprintsSprintListSprint management + velocity
/projects/:id/reportsReportsDashboardAll charts and analytics
/projects/:id/settingsProjectSettingsWorkflow, members, permissions
/issues/:idIssueDetailFull issue view — side panel or full page
/issues/createIssueCreateQuick-create modal (CMD+K trigger)
/board/:boardIdBoardBoard view accessible from any page

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 4RWPTMS Project Management v1.0March 2026
## 2. Issue Hierarchy — Epic → Story → Task →
## Sub-task
Every  piece  of  work  in  RWPTMS  follows  Jira's  proven  4-level  hierarchy.  Epics  are  large  initiatives
that  take  weeks  or  months.  Stories  and  Tasks  are  the  daily  units  of  work  that  fit  inside  a  sprint.
Sub-tasks break down individual work items into checklist-level steps.
## 2.1 Issue Types & Visual Identity
TypeIcon ColorMax LevelCan Have ChildrenCan Live In SprintTypical Size
EpicPurple (#7C3AED)Level 1Stories, Tasks, BugsNo (spans sprints)2–8 weeks
StoryGreen (#16A34A)Level 2Sub-tasksYes3–13 story points
TaskBlue (#2563EB)Level 2Sub-tasksYes1–8 hours
BugRed (#DC2626)Level 2Sub-tasksYesHours to days
Sub-taskGray (#64748B)Level 3NoneInherits parent< 4 hours
Epic LinkPurple (link)MetaN/AN/ALabel on issues
## 2.2 Issue Statuses — Default Workflow
StatusCategoryColorMeaningCan Transition To
BacklogTo DoGrayCreated, not in sprintTo Do, In Progress
To DoTo DoBlueIn sprint, not startedIn Progress, Backlog
In ProgressIn ProgressYellowActively being workedIn Review, Done, Blocked
In ReviewIn ProgressOrangePR open / under reviewIn Progress, Done
BlockedIn ProgressRedWaiting on dependencyIn Progress, To Do
DoneDoneGreenCompletedBacklog (reopen)
Won't DoDoneDark GrayClosed, not fixedBacklog (reopen)
## 2.3 Priority Levels
PriorityColorIconSLA / Expectation
CriticalRed #DC2626Fire iconFix within 4 hours — blocks release
HighOrange #EA580CUp arrowFix within 24 hours — current sprint
MediumAmber #D97706DashFix in current or next sprint (default)
LowBlue #2563EBDown arrowFix when capacity allows

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 5RWPTMS Project Management v1.0March 2026
TrivialGray #64748BDouble downNice-to-have, no deadline

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 6RWPTMS Project Management v1.0March 2026
## 3. Issue Fields — System & Custom Fields
3.1 System Fields (Built-in, always present)
FieldTypeRequiredEditable ByNotes
TitletextYesCreator + AssigneeMax 255 chars — searchable
Descriptionrich textNoCreator + AssigneeTipTap editor — markdown, mentions, attachments
StatusenumYesVia workflowCannot be set directly — only via transitions
PriorityenumYesAssignee + ManagerDefault: Medium
TypeenumYesCreatorEpic/Story/Task/Bug/Sub-task
AssigneeuserNoManager + selfSingle user — null = unassigned
ReporteruserYesAuto-setUser who created the issue
Epic LinkrelationNoManagerLinks story/task to parent epic
SprintrelationNoManagerCurrent sprint — null = backlog
Story PointsnumberNoAssignee + Manager1/2/3/5/8/13/21 — Fibonacci
LabelstagsNoAnyoneFree-form tags, comma-separated
Due DatedateNoManagerShown on board + calendar view
Original EstimatedurationNoAssigneee.g. 4h / 2d — for time tracking
Time LoggedautoAutoSystemSum of all worklogs
Created AttimestampAutoSystemImmutable
Updated AttimestampAutoSystemUpdated on any field change
3.2 Custom Fields (Admin-configurable per project)
Field TypeExample NameConfig OptionsStored As
Text (short)Customer NameMax length, requiredVARCHAR(255)
Text (long)Acceptance CriteriaRequiredTEXT
NumberEstimated RevenueMin, Max, decimal placesNUMERIC
DateTarget ReleaseMin date, max dateDATE
Date + TimeMeeting TimeTimezoneTIMESTAMPTZ
Select (single)EnvironmentOptions listVARCHAR(100)
Select (multi)Affected BrowsersOptions listTEXT[]
User pickerQA ReviewerScope: org/projectUUID

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 7RWPTMS Project Management v1.0March 2026
CheckboxNeeds DesignDefault valueBOOLEAN
URLRelated PRValidate URL formatTEXT

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 8RWPTMS Project Management v1.0March 2026
## 4. Workflow Engine — Status, Transitions,
## Automation
Every project has a configurable workflow. A workflow is a set of statuses connected by transitions.
Each  transition  can  have  conditions  (who  can  do  it),  validators  (what  must  be  true),  and
post-functions (what happens automatically after).
## 4.1 Workflow Components
ComponentWhat it isExample
StatusA named state an issue can be inTo Do, In Progress, Done
TransitionA named action that moves between statusesStart Work: To Do → In Progress
ConditionWho is allowed to execute the transitionOnly Assignee can move to In Review
ValidatorWhat must be true before transition executesStory Points must be set before Done
Post-functionAuto action that runs after transition completesSet resolution=Fixed, notify reporter, close sub-tasks
## 4.2 Default Transition Rules
TransitionFromToValidator RequiredPost Function
Start WorkTo DoIn ProgressAssignee must be setSet started_at timestamp
Submit for ReviewIn ProgressIn ReviewNoneNotify reporter + watchers
Request ChangesIn ReviewIn ProgressComment requiredNotify assignee
Mark BlockedIn ProgressBlockedBlocking issue must be linkedNotify manager
UnblockBlockedIn ProgressNoneRemove blocked link
CompleteIn ReviewDoneAll sub-tasks must be DoneSet completed_at, close sprint tracking
ReopenDoneTo DoNoneClear completed_at, notify assignee
Close (Won't Fix)AnyWon't DoManager role requiredSet resolution=Won't Fix
4.3 Custom Workflow Configuration (Admin UI)
What the admin can configure per project
- Add/remove/rename statuses
- Create new transitions between any two statuses
- Set conditions: role-based (Manager/Developer/Tester) or field-based
- Set validators: required fields, linked issues, sub-task completion

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 9RWPTMS Project Management v1.0March 2026
- Set post-functions: field updates, notifications, webhook calls, automation triggers
- Map different workflows per issue type (e.g. Bug has different flow than Story)

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 10RWPTMS Project Management v1.0March 2026
## 5. Board System — Kanban & Scrum
## 5.1 Board Types
Board TypeBest ForKey DifferenceSprint Support
KanbanContinuous delivery, support, opsNo sprints — continuous flow, WIP limitsNo
ScrumSoftware development, iterative workSprint-based — backlog feeds the boardYes
## 5.2 Kanban Board Features
FeatureDescriptionConfig Options
ColumnsEach column = one workflow statusAdd/remove/reorder, map multiple statuses to one column
WIP LimitsMax issues allowed in a columnPer-column integer limit — shows red when exceeded
SwimlanesHorizontal grouping of issuesGroup by: Assignee / Epic / Priority / Label / None
Quick FiltersOne-click filter buttons on board headerFilter by: Assignee / Priority / Label / Epic — combinable
Card ColorsIssue card background tinted by ruleBased on: Priority / Assignee / Label / Epic
Card FieldsWhat fields show on each cardConfigurable: show/hide Story Points, Assignee, Labels, Due Date
Cumulative FlowAuto-generated CFD chart from board dataAuto — tracks column status counts daily
## 5.3 Scrum Board Features
FeatureDescription
Sprint viewShows only issues in the active sprint — same column/swimlane config as Kanban
Sprint goal bannerProminent sprint goal text at top of board — set when sprint starts
Days remainingCountdown badge showing days left in sprint
Sprint burndownReal-time burndown accessible from board header — story points or issue count
Complete sprint buttonManager-only — moves incomplete issues to backlog or next sprint, generates report
Drag to reorderWithin a column, drag to reprioritize — updates rank field
Assignee avatarsClick avatar in board header to filter to one person's issues

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 11RWPTMS Project Management v1.0March 2026
## 6. Backlog Management & Sprint Planning
The  Backlog  is  the  single  source  of  truth  for  all  planned  work.  It  sits  below  any  active  sprints  and
contains every issue not yet assigned to a sprint. Issues are ranked by drag-and-drop — the rank is
stored as a floating-point number so re-ranking never requires renumbering the whole list.
## 6.1 Backlog Layout
ZoneWhat It ContainsActions Available
Active Sprint(s)Issues in the current running sprint — shown at topDrag from backlog to sprint, complete sprint
Future SprintsSprints created but not started yet — issues assigned to themDrag to reorder, start sprint, delete sprint
BacklogAll unassigned-to-sprint issues — ordered by rankDrag to rank, multi-select, bulk edit, create sprint from selection
## 6.2 Backlog Actions
ActionHow to triggerWhat happens
Create issueBlue + button or press 'C'Inline issue creation at bottom of backlog
Drag to sprintDrag from backlog to sprint zoneIssue.sprint_id updated, removed from backlog
Multi-selectShift+click or checkboxBulk move to sprint, bulk priority change, bulk assign
Epic filterEpic dropdown in headerShow only issues linked to selected epic
Version filterVersion dropdown in headerShow only issues in selected version/release
Quick searchSearch box in headerLive filter backlog by title
Create sprintButton at top of backlog sectionNew sprint created with auto-incremented name
Rank dragDrag handle on left of issue rowUpdates rank float — position persists across sessions
## 6.3 Sprint Planning Tools
ToolDescription
Story points counterLive total of story points in sprint — shown in sprint header
Capacity barConfigure team capacity (hours or points) — bar fills as sprint fills
Velocity referenceShows average velocity from last 3 sprints alongside current sprint total
Issue countCount of issues per type (Story/Bug/Task) in sprint header
Unestimated flagOrange badge on sprint header if any issues have no story points
Sprint goal fieldText field in sprint header — required before start is recommended

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 12RWPTMS Project Management v1.0March 2026
## 7. Sprint Management — Full Scrum Cycle
## 7.1 Sprint Lifecycle
StateHow to enterWhat is visibleWho can change
CreatedClick 'Create Sprint' in backlogSprint header + empty issue listManager
ActiveClick 'Start Sprint' — set dates + goalShows on board, has burndownAuto (can't stop mid-sprint easily)
CompletedClick 'Complete Sprint'Read-only report pageSystem — permanent
CancelledAdmin-only actionHidden from active viewsAdmin only
7.2 Starting a Sprint — Required Fields
FieldRequiredDefaultNotes
Sprint NameYesSprint 1, Sprint 2...Auto-incremented, editable
Start DateYesTodayCannot start in the past
End DateYesStart + 2 weeksDuration = sprint length (2 weeks default)
Sprint GoalRecommendedNoneShort sentence shown on board banner
Team CapacityOptionalCalculated from historyHours or story points — for planning bar
7.3 Completing a Sprint
Complete Sprint dialog — what happens step by step
- System counts: X issues Done, Y issues incomplete
- Manager chooses for incomplete issues: Move to backlog | Move to next sprint | Keep here
- Sprint status changes to 'completed', completed_at timestamp is set
- Sprint report auto-generated: burndown chart, completed issues list, incomplete list
- Velocity data point saved: story points completed this sprint
- Next sprint auto-created (optional toggle in settings)
7.4 Sprint Reports (auto-generated on complete)
ReportData SourceKey Metric
Sprint ReportIssues completed vs incomplete in sprintCompletion rate %
Burndown ChartDaily story points remainingIdeal line vs actual line
Velocity ChartStory points completed per sprint (last 6)Average velocity + trend

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 13RWPTMS Project Management v1.0March 2026
Sprint RetrospectiveManager fills in: What went well / What to improveStored with sprint record

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 14RWPTMS Project Management v1.0March 2026
## 8. Reporting & Analytics Suite
RWPTMS includes the complete Jira reporting suite. All charts are built using Recharts (React) on
the  frontend  and  computed  from  PostgreSQL  queries  via  report-svc.  Reports  are  cached  in  Redis
with a 1-hour TTL and can be exported as PNG or CSV.
ReportTypeDescriptionKey Fields Used
Burndown ChartSprintStory points remaining vs ideal line — daily snapshotstory_points, status, sprint dates
Velocity ChartProjectStory points completed per sprint — last 6 sprintsstory_points, sprint.completed_at
Sprint ReportSprintCompleted vs incomplete issues on sprint closestatus, sprint_id, story_points
Control ChartProjectCycle time per issue — time from In Progress to Donestarted_at, completed_at
Cumulative FlowBoardDaily count of issues per status — stacked areastatus, created_at snapshots
Epic ReportEpicProgress of all stories/tasks within an epicepic_id, status, story_points
Version ReportReleaseIssues completed vs pending per version/releaseversion_id, status
Workload ReportTeamIssues and story points per assigneeassignee_id, story_points, status
Time TrackingProjectEstimated vs actual time logged per issueoriginal_estimate, time_logged
Issue AgeBoardHow long issues have been in each statusstatus_change timestamps
Release BurndownVersionStory points remaining across all sprints in a versionversion, sprint, story_points
Lead TimeProjectTime from issue created to Donecreated_at, completed_at
## 8.1 Dashboard Widgets
The  project  dashboard  (/projects/:id/reports)  shows  configurable  widgets.  Managers  can  add,
remove, and resize widgets. Employees see a read-only version.
WidgetDescriptionConfigurable
Sprint Progress Ring% of sprint issues Done — donut chartSprint to display
Assigned to MeCurrent user's open issues in this projectMax rows
Recently UpdatedLast 10 issues changed — with timestamp and who changedMax rows, filter by type
Issue Status BreakdownPie chart of issues by statusIssue type filter
Priority BreakdownBar chart of open issues by priorityStatus filter
Activity StreamChronological feed of all changes in projectFilter by user, issue type
Burndown PreviewMini burndown chart for active sprintSprint selection
Team WorkloadIssues per assignee — horizontal barSprint or all open
Overdue IssuesIssues past due date — sorted by days overduePriority filter

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 15RWPTMS Project Management v1.0March 2026
- Advanced Search & Filtering (RWQL)
RWQL (RWPTMS Query Language) is the system's advanced search — inspired by Jira's JQL. It
allows managers and admins to build precise queries. The frontend provides both a simple filter UI
(dropdowns) and an advanced RWQL text input.
9.1 Simple Filter UI
FilterUI ElementValues
StatusMulti-select dropdownAll statuses in project workflow
AssigneeUser picker (with avatars)All project members + Unassigned + Me
PriorityMulti-select chipsCritical / High / Medium / Low / Trivial
TypeIcon toggle buttonsEpic / Story / Task / Bug / Sub-task
SprintDropdownActive / All sprints / Backlog / No sprint
EpicDropdown with color indicatorsAll epics in project
LabelTag cloud with click-selectAll labels used in project
Due DateDate range pickerToday / This week / Overdue / Custom range
ReporterUser pickerAny user who has created issues in project
UpdatedRelative pickerLast hour / Today / Last 7 days / Last 30 days
9.2 RWQL Syntax Examples
QueryWhat it finds
status = 'In Progress' AND assignee = me()Issues assigned to current user in progress
priority IN (Critical, High) AND status != DoneAll unresolved high/critical issues
sprint = activeSprint() AND type = BugAll bugs in the active sprint
epic = 'User Authentication' AND status = DoneCompleted issues in auth epic
created >= -7d AND reporter = me()Issues I created in the last 7 days
due <= today() AND status != DoneAll overdue open issues
labels IN ('backend', 'api') ORDER BY priority DESCIssues tagged backend or api, sorted
storyPoints IS EMPTY AND sprint = activeSprint()Unestimated issues in active sprint
assignee IS EMPTY AND status = 'In Progress'Unassigned issues in progress — risk signal
updatedAt >= -1hEverything changed in the last hour — for live monitoring

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 16RWPTMS Project Management v1.0March 2026
## 10. Automation Engine
RWPTMS Automation allows no-code rules: Trigger → Condition → Action. Rules run server-side in
project-svc via BullMQ job queues so they are reliable, retryable, and do not block the request cycle.
## 10.1 Triggers
TriggerFires When
Issue CreatedAny new issue is created in the project
Issue UpdatedAny field changes (configurable: which field)
Status ChangedIssue transitions to a new status
Priority ChangedIssue priority field is modified
Assignee ChangedIssue is assigned or reassigned
Sprint StartedA sprint moves to Active state
Sprint CompletedA sprint moves to Completed state
Due Date ApproachingN days before due_date (configurable N)
Issue Becomes OverdueFires at midnight if due_date < today and status != Done
Comment AddedAnyone comments on an issue
ScheduledCRON expression — e.g. daily at 09:00
## 10.2 Conditions
ConditionLogic
Issue is typeType = Epic / Story / Task / Bug / Sub-task
Priority isPriority IN selected list
Status isCurrent status = selected status
Assignee isAssignee = specific user OR Assignee is empty
Label containsLabels array includes specified tag
Story pointsStory points < / > / = / IS EMPTY
Role checkTrigger user role = Manager / Developer / Admin
## 10.3 Actions
ActionWhat it does
Assign to userSet assignee to specific user or round-robin from team

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 17RWPTMS Project Management v1.0March 2026
Change statusMove issue to specified status (bypasses conditions)
Set priorityChange priority field to specified value
Add labelAppend label(s) to issue.labels array
Send notificationPush notification to specified users or roles
Add commentPost automatic comment on issue (system comment, labeled auto)
Link issueCreate link between trigger issue and another issue by RWQL query
Create sub-taskAuto-create sub-task with specified title and assignee
Webhook callPOST to external URL with issue payload
Log workAdd time entry (useful for automated time logging)
## 10.4 Built-in Automation Templates
Template NameTrigger → Condition → Action
Auto-assign to team leadIssue Created → Type = Bug → Assign to project lead
Escalate overdue criticalIssue Overdue → Priority = Critical → Notify all managers
Close sub-tasks on parent doneStatus → Done → Type = Story → Close all sub-tasks
Notify on sprint startSprint Started → (none) → Notify all assignees with their issues
Unestimated sprint alertSprint Started → Story Points EMPTY → Notify manager
Reopen blocker when resolvedStatus Changed → Done → Remove 'is blocked by' links on linked issues

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 18RWPTMS Project Management v1.0March 2026
## 11. Permissions & Security Matrix
ActionSuper AdminOrg AdminProject ManagerDeveloperViewer
Create projectYesYesNoNoNo
Delete projectYesYesNoNoNo
Create EpicYesYesYesNoNo
Create Story/Task/BugYesYesYesYesNo
Create Sub-taskYesYesYesYesNo
Edit own issueYesYesYesYesNo
Edit any issueYesYesYesNoNo
Delete issueYesYesYes (own)NoNo
Transition statusYesYesYesYesNo
Manage sprintYesYesYesNoNo
Configure workflowYesYesYesNoNo
Configure boardYesYesYesNoNo
View reportsYesYesYesYesYes
Export dataYesYesYesNoNo
Manage automationYesYesYesNoNo
Manage custom fieldsYesYesNoNoNo
Add member to projectYesYesYesNoNo
Log timeYesYesYesYesNo
Add commentYesYesYesYesYes
View all issuesYesYesYesYesYes (public only)

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 19RWPTMS Project Management v1.0March 2026
## 12. Notifications System
EventWho Gets NotifiedChannel
Issue assigned to userNew assigneeIn-app + email
Issue status changedReporter + WatchersIn-app
Issue commented onAssignee + Reporter + WatchersIn-app + email
@mention in comment/descriptionMentioned userIn-app + push
Issue due tomorrowAssigneeIn-app + email
Issue overdueAssignee + ManagerIn-app + email daily
Sprint startedAll sprint assigneesIn-app
Sprint ends in 2 daysAll sprint assignees + ManagerIn-app + email
Sprint completedAll sprint membersIn-app
Issue priority set to CriticalAssignee + All ManagersIn-app + email + push
Blocked issue unblockedAssignee of blocked issueIn-app
Issue moved to your sprintIssue assigneeIn-app
## 12.1 Notification Preferences
Each user can configure their notification preferences per project: enable/disable each event type,
choose  channel  (in-app  only  vs  email),  and  set  quiet  hours  (no  notifications  between  e.g.
## 10pm–8am).

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 20RWPTMS Project Management v1.0March 2026
## 13. Time Tracking & Estimates
13.1 Time Fields per Issue
FieldWho Sets ItFormatNotes
Original EstimateAssignee on creation1h 30m / 2d / 1wNever auto-changes — set once
Remaining EstimateAuto or manualSame formatAuto = original - logged; or manual override
Time Logged (total)Auto-computedDerivedSum of all worklog entries
Worklog entriesAssignee via 'Log Work' actionDate + duration + commentMultiple entries per issue
## 13.2 Time Format Rules
InputStored AsDisplay
30m1800 seconds30m
1h3600 seconds1h
1h 30m5400 seconds1h 30m
1d28800 seconds (8h work day)1d
1w144000 seconds (5 days)1w
13.3 Time Tracking Integration with Monitoring
Unique RWPTMS advantage — auto time logging from activity data
- When an issue is 'In Progress' and the agent detects the developer is in VS Code or Cursor:
time is automatically suggested as a worklog entry
- Developer confirms or edits the suggested time before it is saved
- This bridges the gap between Jira-style manual logging and automatic time tracking
- Screenshot activity tied to the issue gives managers visual proof of work

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 21RWPTMS Project Management v1.0March 2026
## 14. Issue Linking & Dependencies
Link TypeMeaningUI IndicatorAffects Workflow
blocksThis issue must be resolved before the linked issue can proceedRed chain icon on blocked issueBlocked status auto-set if linked issue is open
is blocked byInverse of blocks — auto-created as the mirrorWarning on blocked issue headerSame as above
relates toInformational — connected but no dependencyGray link iconNo
duplicatesThis issue is a duplicate of the linked issueStrikethrough badge on duplicateClosing original auto-closes duplicate
is duplicated byMirror of duplicatesSameSame
clonesThis issue was cloned from the linked issueClone badgeNo
is required byThis issue must be done for another to startDependency arrow on roadmapYes — blocks start of dependent
requiresMirror of is required bySameSame
## 14.1 Dependency Visualization
Roadmap / dependency graph view
- Timeline view (Gantt-style) showing all epics and their child issues
- Dependency arrows drawn between linked issues — blocks/is blocked by
- Color coding: green = on track, amber = at risk, red = overdue or blocked
- Drag to reschedule — updates due_date on the issue
- Collapse/expand epics to zoom in/out

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 22RWPTMS Project Management v1.0March 2026
- Database Schema — Full DDL
Both  project-svc  (rwptms_projects  DB,  port  5435)  and  task-svc  (rwptms_tasks  DB,  port  5436)
schemas are shown below.
15.1 projects table (project-svc)
CREATE TABLE projects ( id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
organization_id UUID NOT NULL, name VARCHAR(150) NOT NULL, key VARCHAR(10) NOT NULL
UNIQUE, -- e.g. 'RWPT', 'DEV' description TEXT, type VARCHAR(20) DEFAULT 'scrum',
-- 'scrum'|'kanban'|'business' lead_id UUID, -- project lead user icon_url
VARCHAR(500), color VARCHAR(7) DEFAULT '#6366F1', -- hex color is_private BOOLEAN
DEFAULT false, status VARCHAR(20) DEFAULT 'active', -- 'active'|'archived'
created_by UUID NOT NULL, created_at TIMESTAMPTZ DEFAULT now(), updated_at
TIMESTAMPTZ DEFAULT now() ); CREATE INDEX idx_projects_org ON
projects(organization_id);
15.2 sprints table (project-svc)
CREATE TABLE sprints ( id UUID PRIMARY KEY DEFAULT gen_random_uuid(), project_id
UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name VARCHAR(100) NOT
NULL, goal TEXT, status VARCHAR(20) DEFAULT 'created', --
'created'|'active'|'completed'|'cancelled' start_date DATE, end_date DATE,
started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ, velocity INT, -- story points
completed (set on complete) capacity INT, -- planned capacity in story points
created_by UUID NOT NULL, created_at TIMESTAMPTZ DEFAULT now() ); CREATE INDEX
idx_sprints_project ON sprints(project_id, status);
15.3 issues table (task-svc) — core table
CREATE TABLE issues ( id UUID PRIMARY KEY DEFAULT gen_random_uuid(), project_id
UUID NOT NULL, organization_id UUID NOT NULL, key VARCHAR(20) NOT NULL UNIQUE, --
e.g. 'RWPT-42' title VARCHAR(255) NOT NULL, description TEXT, -- TipTap JSON stored
as text type issue_type NOT NULL, status VARCHAR(50) NOT NULL DEFAULT 'Backlog',
priority priority_level DEFAULT 'Medium', assignee_id UUID, reporter_id UUID NOT
NULL, epic_id UUID REFERENCES issues(id), -- NULL if this IS an epic or top-level
parent_id UUID REFERENCES issues(id), -- for sub-tasks sprint_id UUID, -- NULL =
backlog story_points SMALLINT, -- Fibonacci: 1/2/3/5/8/13/21 original_est INT, --
seconds remaining_est INT, -- seconds (auto-updated) time_logged INT DEFAULT 0, --
seconds (auto-updated from worklogs) rank DOUBLE PRECISION, -- for drag-drop
ordering due_date DATE, labels TEXT[] DEFAULT '{}', custom_fields JSONB DEFAULT
'{}', started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ, created_at TIMESTAMPTZ
DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(), created_by UUID NOT NULL );
CREATE TYPE issue_type AS ENUM ('epic','story','task','bug','subtask'); CREATE TYPE
priority_level AS ENUM ('Critical','High','Medium','Low','Trivial'); CREATE INDEX
idx_issues_project ON issues(project_id); CREATE INDEX idx_issues_sprint ON
issues(sprint_id) WHERE sprint_id IS NOT NULL; CREATE INDEX idx_issues_assignee ON
issues(assignee_id); CREATE INDEX idx_issues_epic ON issues(epic_id); CREATE INDEX
idx_issues_status ON issues(project_id, status); CREATE INDEX idx_issues_rank ON
issues(project_id, rank); CREATE INDEX idx_issues_search ON issues USING
GIN(to_tsvector('english', title));

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 23RWPTMS Project Management v1.0March 2026
## 15.4 Supporting Tables
-- Comments CREATE TABLE issue_comments ( id UUID PRIMARY KEY DEFAULT
gen_random_uuid(), issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
user_id UUID NOT NULL, content TEXT NOT NULL, -- TipTap JSON is_edited BOOLEAN
DEFAULT false, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT
now() ); -- Worklogs (time tracking) CREATE TABLE worklogs ( id UUID PRIMARY KEY
DEFAULT gen_random_uuid(), issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE
CASCADE, user_id UUID NOT NULL, time_spent INT NOT NULL, -- seconds logged_date DATE
DEFAULT CURRENT_DATE, comment TEXT, source VARCHAR(20) DEFAULT 'manual', --
'manual'|'agent_suggested' created_at TIMESTAMPTZ DEFAULT now() ); -- Issue links
(dependencies) CREATE TABLE issue_links ( id UUID PRIMARY KEY DEFAULT
gen_random_uuid(), source_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
target_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE, link_type
VARCHAR(30) NOT NULL, -- 'blocks'|'relates_to'|'duplicates'|'requires' created_by
UUID NOT NULL, created_at TIMESTAMPTZ DEFAULT now(), UNIQUE(source_id, target_id,
link_type) ); -- Issue attachments CREATE TABLE issue_attachments ( id UUID PRIMARY
KEY DEFAULT gen_random_uuid(), issue_id UUID NOT NULL REFERENCES issues(id) ON
DELETE CASCADE, user_id UUID NOT NULL, file_name VARCHAR(255) NOT NULL, file_size
BIGINT, file_type VARCHAR(100), storage_path VARCHAR(500), created_at TIMESTAMPTZ
DEFAULT now() ); -- Issue watchers CREATE TABLE issue_watchers ( issue_id UUID NOT
NULL REFERENCES issues(id) ON DELETE CASCADE, user_id UUID NOT NULL, PRIMARY KEY
(issue_id, user_id) ); -- Status history (for cycle time / control chart) CREATE
TABLE issue_status_history ( id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE, from_status
VARCHAR(50), to_status VARCHAR(50) NOT NULL, changed_by UUID NOT NULL, changed_at
TIMESTAMPTZ DEFAULT now() ); CREATE INDEX idx_status_history_issue ON
issue_status_history(issue_id, changed_at DESC);

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 24RWPTMS Project Management v1.0March 2026
- HTTP API Reference
16.1 Project Endpoints (via Gateway → project-svc)
MethodEndpointDescriptionAuth
GET/projectsList org projects (with stats)JWT
POST/projectsCreate projectAdmin/Manager
GET/projects/:idGet project detailJWT (member)
PUT/projects/:idUpdate project settingsManager
DELETE/projects/:idArchive projectAdmin
GET/projects/:id/membersList members with rolesJWT
POST/projects/:id/membersAdd member to projectManager
DELETE/projects/:id/members/:userIdRemove memberManager
GET/projects/:id/sprintsList all sprintsJWT
POST/projects/:id/sprintsCreate sprintManager
POST/sprints/:id/startStart sprintManager
POST/sprints/:id/completeComplete sprintManager
GET/projects/:id/epicsList all epicsJWT
GET/projects/:id/boardGet board config + issuesJWT
PUT/projects/:id/boardUpdate board columns/settingsManager
GET/projects/:id/versionsList versions/releasesJWT
POST/projects/:id/versionsCreate versionManager
16.2 Issue Endpoints (via Gateway → task-svc)
MethodEndpointDescriptionAuth
GET/issuesSearch issues (RWQL + filters)JWT
POST/issuesCreate issueDeveloper+
GET/issues/:idGet full issue detailJWT (member)
PUT/issues/:idUpdate issue fieldsDev (own) / Manager
DELETE/issues/:idDelete issue (soft)Manager
POST/issues/:id/transitionMove to new statusDev (rules apply)
POST/issues/:id/assignAssign to userDev (self) / Manager

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 25RWPTMS Project Management v1.0March 2026
POST/issues/:id/commentsAdd commentAny member
PUT/issues/:id/comments/:cIdEdit commentAuthor only
DELETE/issues/:id/comments/:cIdDelete commentAuthor/Manager
POST/issues/:id/worklogsLog timeAssignee/Manager
GET/issues/:id/worklogsGet all worklogsJWT
POST/issues/:id/watchersWatch issueJWT
DELETE/issues/:id/watchersUnwatch issueJWT
POST/issues/:id/linksCreate issue linkDev+
DELETE/issues/:id/links/:linkIdRemove linkDev+
POST/issues/:id/attachmentsUpload attachmentDev+
POST/issues/bulkBulk update issuesManager
POST/issues/:id/rankUpdate issue rank (drag)Dev+

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 26RWPTMS Project Management v1.0March 2026
## 17. Cursor Implementation Tasks
Paste each task into Cursor (CMD+L or open Cursor chat). Complete each fully before starting the
next. Tasks 01-05 are backend. Tasks 06-10 are frontend. Tasks 11-12 are integration.
## CURSOR TASK
## 01
project-svc: Database Entities + Migration
In apps/project-svc, create ALL TypeORM entities:
- Project entity: all fields from Section 15.1 schema
- Sprint entity: all fields from Section 15.2 schema
- Board entity: id, project_id, type (scrum/kanban), columns (JSONB), swimlane_type, wip_limits
## (JSONB)
- Version entity: id, project_id, name, description, release_date, status
- ProjectMember entity: project_id, user_id, role (admin/manager/developer/viewer)
- ProjectLabel entity: id, project_id, name, color
Create TypeORM migration with all tables, indexes, and UNIQUE constraints.
Add project_key_sequence table for auto-generating RWPT-1, RWPT-2 keys.
Add NATS transport in project.module.ts.
All NATS patterns from Section 16.1 — implement in project.controller.ts.

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 27RWPTMS Project Management v1.0March 2026
## CURSOR TASK
## 02
task-svc: Issue + All Supporting Entities
In apps/task-svc, create ALL TypeORM entities from Section 15.3 and 15.4:
- Issue entity: ALL fields exactly as in schema — especially JSONB custom_fields, TEXT[] labels
- IssueComment entity
- Worklog entity (with source: 'manual' | 'agent_suggested')
- IssueLink entity (with UNIQUE on source+target+type)
- IssueAttachment entity
- IssueWatcher entity
- IssueStatusHistory entity (for control chart data)
Create migration. Add issue key generation: Project key + auto-increment number.
issue.key = project.key + '-' + auto_increment (e.g. 'RWPT-42')
Use a separate issue_sequences table: project_id, last_number
Increment atomically using SELECT FOR UPDATE.
All NATS patterns from Section 16.2 — implement in task.controller.ts.
On issue status change: INSERT into issue_status_history automatically.

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 28RWPTMS Project Management v1.0March 2026
## CURSOR TASK
## 03
task-svc: Issue Service — Full Business Logic
Build issue.service.ts with complete business logic:
createIssue(dto): Generate key, set rank = MAX(rank) + 1000 in project, emit issue.created NATS
event
updateIssue(id, dto, userId, role):
- Validate permission (only assignee/manager can edit, admins bypass)
- If status changing: validateTransition() — check conditions from workflow config
- If status changing: record in issue_status_history
- If assignee changing: emit notification via notif-svc
- Set updated_at = now()
rankIssue(id, newRank, sprintId): Update rank + sprint_id in one transaction
Use LexoRank or simple float: put between two adjacent issues
If inserting at position i: rank = (rank[i-1] + rank[i+1]) / 2
If rank < 0.0001: rebalance all ranks in project (spread evenly 1000, 2000, 3000...)
searchIssues(rwql, orgId, userId): Parse RWQL query into TypeORM QueryBuilder
Support: status, assignee, priority, type, sprint, epic, label, created, due, storyPoints operators
Support: IS EMPTY, IN(), me(), activeSprint(), today(), -7d relative dates
ORDER BY support: priority, created, updated, rank, dueDate
logWork(issueId, userId, dto): Insert worklog + UPDATE issues SET time_logged = time_logged +
dto.timeSpent
Recalculate remaining_est = MAX(0, original_est - time_logged)

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 29RWPTMS Project Management v1.0March 2026
## CURSOR TASK
## 04
Automation Engine — BullMQ Jobs
Build automation system in project-svc as a BullMQ job queue.
Create AutomationRule entity: project_id, name, trigger_type, trigger_config JSONB,
condition_type, condition_config JSONB, action_type, action_config JSONB, is_active
AutomationService:
evaluateRule(rule, issueSnapshot): Check condition against issue — return true/false
executeAction(rule, issue): Execute action (assign, change status, notify, comment, webhook)
queueRule(ruleId, issueId): Add to BullMQ 'automation' queue with delay if needed
Register BullMQ consumers for ALL trigger types from Section 10.1:
Listen to NATS events: issue.created, issue.updated, issue.status_changed,
issue.priority_changed, sprint.started, sprint.completed
For each: find all active automation rules for the project + evaluate conditions + queue actions
Scheduled triggers: Use @nestjs/schedule Cron to check due_date approaching (daily at 08:00)
Query: SELECT * FROM issues WHERE due_date = CURRENT_DATE + INTERVAL '1 day' AND
status != 'Done'
Build all 6 automation templates from Section 10.4 as pre-configured rule seeds.
Admin can enable/disable templates per project.

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 30RWPTMS Project Management v1.0March 2026
## CURSOR TASK
## 05
## Reporting Service — All Charts
Extend report-svc to add all project management reports from Section 8.
NATS pattern: report.project.burndown — query params: sprintId, metric ('points'|'count')
SELECT DATE_TRUNC('day', changed_at) as day,
COUNT(*) FILTER(WHERE to_status != 'Done') as remaining
FROM issue_status_history WHERE sprint_id = :sprintId
GROUP BY day ORDER BY day
NATS pattern: report.project.velocity — query: projectId, last N sprints
SELECT s.id, s.name, s.completed_at, s.velocity FROM sprints s
WHERE project_id = :id AND status = 'completed' ORDER BY completed_at DESC LIMIT :n
NATS pattern: report.project.cfd — query: projectId, days back (default 30)
Need daily snapshots: store daily status counts in issue_status_snapshots table
Add cron: every day at midnight → INSERT INTO issue_status_snapshots
(project_id, status, count, snapshot_date) SELECT project_id, status, COUNT(*)
FROM issues GROUP BY project_id, status
NATS pattern: report.project.control_chart — cycle time per issue
SELECT id, key, title,
EXTRACT(EPOCH FROM (completed_at - started_at))/3600 AS cycle_hours
FROM issues WHERE project_id = :id AND completed_at IS NOT NULL
NATS pattern: report.project.workload — issues + points per assignee
NATS pattern: report.project.lead_time — created_at to completed_at per issue
Cache all reports in Redis with key: report:{type}:{projectId}:{params} TTL: 1h

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 31RWPTMS Project Management v1.0March 2026
## CURSOR TASK
## 06
## React: Project List + Create + Detail Shell
Build /projects page and project creation.
ProjectsList (/projects):
- Grid of ProjectCard components — 3 columns
- ProjectCard: project color bar, key badge, name, lead avatar, open issues count,
sprint status badge, last activity date, Board button, Backlog button, Settings icon
- Create Project button (top right) → modal
- Filter: status (active/archived), type (scrum/kanban), search by name
CreateProjectModal:
- Fields: Name, Key (auto-generated from name, editable), Type (scrum/kanban/business),
Description, Color picker (6 preset colors), Icon (emoji picker or first letter)
- Validate: Key must be 2-10 uppercase letters, unique in org
ProjectLayout (wraps all /projects/:id/* routes):
- Left sidebar: Board | Backlog | Sprints | Reports | Settings nav links
- Top bar: Project key + name, breadcrumb, Create Issue button (CMD+K)
Install: pnpm add @dnd-kit/core @dnd-kit/sortable @dnd-kit/utilities
Use React Query keys: ['projects', orgId] and ['project', projectId]

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 32RWPTMS Project Management v1.0March 2026
## CURSOR TASK
## 07
## React: Kanban Board — Drag & Drop
Build the Kanban board at /projects/:id/board using @dnd-kit.
LAYOUT: Horizontal scrollable columns. Each column = one workflow status.
Column header: status name, issue count, WIP limit badge (red if exceeded)
Column body: vertically stacked IssueCard components
Each IssueCard: type icon + priority dot + key + title + assignee avatar + story points badge
IssueCard hover: show labels, due date if set
## DND BEHAVIOR:
- Drag IssueCard between columns → PATCH /issues/:id/transition { status: newStatus }
- Drag within column → PATCH /issues/:id/rank { rank: newRank }
- Show drop preview (ghost card) while dragging
- Optimistic update: move card instantly, rollback if API fails
## BOARD HEADER:
- Assignee avatar filter chips (click to filter board to one person)
- Priority filter dropdown (multi-select)
- Epic filter dropdown
- Label filter
- Sprint info bar (Scrum only): sprint name, dates, days remaining, goal
- Complete Sprint button (manager, Scrum only)
SWIMLANES (optional — toggle in board settings):
Rows grouped by: Assignee | Epic | Priority | Label
Each swimlane row is collapsible
Real-time: subscribe to Socket.io 'issue:updated' and 'issue:created' events
On receive: update React Query cache → board re-renders without reload

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 33RWPTMS Project Management v1.0March 2026
## CURSOR TASK
## 08
## React: Backlog + Sprint Planning
Build /projects/:id/backlog — Jira-style backlog with sprint zones.
LAYOUT (vertical):
- Active Sprint zone: collapsible, blue header, shows sprint name + dates + issue count
- Future Sprint zones (if any): collapsible, gray header
- Backlog zone: purple header, shows unspringed issue count
SPRINT HEADER (each sprint zone):
Story points total badge | Unestimated count badge | Issue count
Start Sprint button (manager, created sprints only)
Complete Sprint button (manager, active sprint only)
ISSUE ROW (in each zone):
Drag handle | Type icon | Priority dot | Key | Title | Assignee avatar | Story points
Hover: show labels, due date
Click title: open IssueDetailPanel (slide-in from right, not full page navigation)
INLINE CREATE (at bottom of each zone):
Click '+ Create Issue' → inline text field appears
Press Enter to save, Escape to cancel
Auto-assigns to that sprint zone
## DRAG BETWEEN ZONES:
Drag issue row from backlog to sprint zone → updates sprint_id
Drag within zone → updates rank
Drag between sprint zones → updates sprint_id + rank
SPRINT PLANNING PANEL (right side, opens on 'Start Sprint'):
Capacity bar: configured points vs assigned points
Velocity reference: last 3 sprint velocities
Goal text field
Date range picker for start/end

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 34RWPTMS Project Management v1.0March 2026
## CURSOR TASK
## 09
## React: Issue Detail Panel
Build the IssueDetailPanel — slide-in right panel (not a new page).
Also build the full-page IssueDetail (/issues/:id) for direct URL access.
Both use the same IssueDetailContent component.
LAYOUT (two-column inside panel):
LEFT (flex 1): Title (inline edit), Description (TipTap rich text editor),
Comments section (threaded), Worklogs section, Attachments section
RIGHT (fixed 260px): All sidebar fields:
- Status (dropdown with transition validation)
- Assignee (user picker with search)
- Priority (styled dropdown)
- Type (icon + label)
## • Sprint (dropdown)
- Epic (dropdown with color dot)
- Story Points (1/2/3/5/8/13/21 pill buttons)
- Labels (tag input)
- Due Date (date picker)
- Time Tracking (original est input + logged progress bar)
- Reporter (read-only + avatar)
- Watchers (avatars list + add/remove self)
## • Created / Updated (timestamps)
- Linked Issues (blocks/is blocked by list with remove button)
## ACTIONS:
- All field edits: auto-save with 1s debounce (no save button)
- Status transition: dropdown shows only valid next statuses per workflow
- Log Work modal: date, time spent, comment
- Create Sub-task button (below title)
- Link Issue button (search modal with RWQL)
- Attachment upload (drag-and-drop zone)
- Copy link button, Open in full page, Delete (manager only)

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 35RWPTMS Project Management v1.0March 2026
## CURSOR TASK
## 10
## React: Reports Dashboard
Build /projects/:id/reports — analytics dashboard.
Install: pnpm add recharts (already in stack)
TAB NAVIGATION: Overview | Burndown | Velocity | Sprints | Control Chart | CFD | Workload
OVERVIEW TAB (default):
- 4 metric cards: Open Issues | Done This Week | Avg Cycle Time | Sprint Health %
- Status Donut chart (issue counts per status)
- Priority Bar chart (open issues by priority)
- Assignee workload (issues per person horizontal bar)
- Recent Activity feed (last 20 issue changes)
## BURNDOWN TAB:
- Sprint selector (dropdown of completed + active sprint)
- Toggle: Story Points vs Issue Count
- LineChart: ideal line (straight) + actual line (step) + remaining area
- Below chart: sprint dates, total points, completed points, remaining
## VELOCITY TAB:
- BarChart: last 6 sprints, story points completed per sprint
- Average velocity line across bars
- Table below: sprint name | dates | committed | completed | completion rate
## CONTROL CHART TAB:
- ScatterChart: X = completion date, Y = cycle time in days
- Percentile lines: 50th, 85th, 95th — for SLA reference
- Hover on dot: shows issue key + title + cycle time
## CFD (CUMULATIVE FLOW) TAB:
- AreaChart: stacked areas, one per status, 30-day or 90-day window
- Healthy CFD: parallel bands of similar width
- Date range picker
## WORKLOAD TAB:
- Per-person card: avatar + name + issue count + story points + overdue count
- Toggle: Active Sprint | All Open | Last 30 days

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 36RWPTMS Project Management v1.0March 2026
All charts: export as PNG button (html-to-canvas) + export data as CSV
## CURSOR TASK
## 11
WebSocket Real-time — Issue Events
Add project management real-time events to the existing ws-gateway.
All events broadcast to Socket.io room: project:{projectId}
NATS events to bridge to Socket.io (in events.controller.ts):
@EventPattern('issue.created') → emit 'issue:created' to project room
@EventPattern('issue.updated') → emit 'issue:updated' to project room
@EventPattern('issue.deleted') → emit 'issue:deleted' to project room
@EventPattern('issue.commented') → emit 'issue:commented' to project room
@EventPattern('sprint.started') → emit 'sprint:started' to project room
@EventPattern('sprint.completed')→ emit 'sprint:completed' to project room
@EventPattern('issue.ranked') → emit 'issue:ranked' { issueId, newRank, sprintId }
CLIENT EVENTS to handle (from browser → socket):
'project:join' → socket.join(`project:${data.projectId}`)
'project:leave' → socket.leave(`project:${data.projectId}`)
REACT integration (add to ProjectLayout.tsx):
On mount: emit project:join
On unmount: emit project:leave
On issue:created: invalidate React Query ['issues', projectId]
On issue:updated: update specific issue in React Query cache
On issue:ranked: update rank in React Query cache → board/backlog re-renders
This makes the board fully collaborative — two managers can edit
simultaneously and see each other's changes in real time.

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 37RWPTMS Project Management v1.0March 2026
## CURSOR TASK
## 12
## Integration: Activity Monitor → Issue Time Suggestions
Bridge the desktop agent's activity data to project management time tracking.
This is RWPTMS's unique feature — no Jira equivalent.
IN agent-svc (already built):
When activityType = 'active' AND appName IN coding_apps (Cursor, VS Code, IntelliJ, etc.):
Store: { userId, startedAt, endedAt, appName, durationSecs }
NEW: issue-time-suggestion.service.ts in task-svc:
Function: suggestWorklogs(userId, date):
- Query activity_logs for userId on date, filter coding apps only
- Merge adjacent sessions < 5 min apart (user switched apps briefly)
- Group into 'work blocks' (continuous sessions > 15 min)
- For each work block: return suggestion { startedAt, endedAt, durationSecs }
Do NOT auto-assign to issue — user picks the issue
NEW API endpoint: GET /issues/time-suggestions?date=2026-03-17
Returns: [ { startedAt, endedAt, durationSecs, suggestedApp } ]
Frontend shows: 'We detected 2h 30m of coding today — log it to an issue?'
IN IssueDetailPanel — 'Log Work' button:
Show suggestions from today if any
User selects suggestion → pre-fills time in worklog form
User confirms → POST /issues/:id/worklogs { source: 'agent_suggested', ... }
NEW UI: /issues/time-inbox — daily time logging page
Shows all unlogged activity blocks
Drag/assign each block to an issue
Confirm all → bulk POST worklogs

RWPTMS — Project Management System SpecificationConfidential | Engineering Document
Page 38RWPTMS Project Management v1.0March 2026
## Implementation Summary
Total build estimate & task breakdown
Task 01 project-svc entities + migration 1 day
Task 02 task-svc entities + migration 1 day
Task 03 Issue service full business logic 2 days
Task 04 Automation engine (BullMQ) 2 days
Task 05 Reporting service — all 12 charts 2 days
Task 06 React: Project list + create + shell 1 day
Task 07 React: Kanban board (drag + drop) 2 days
Task 08 React: Backlog + sprint planning 2 days
Task 09 React: Issue detail panel 2 days
Task 10 React: Reports dashboard 2 days
Task 11 WebSocket real-time events 0.5 days
Task 12 Agent time suggestions integration 1 day
TOTAL ~18.5 days
Zero additional infrastructure needed
- project-svc and task-svc: already in your NestJS monorepo
- PostgreSQL: already running (just add 2 new databases)
- BullMQ + Redis: already running for screenshot queue
- Socket.io: already running in ws-gateway
- MinIO: already running for screenshots — reuse for attachments
- React + Recharts + TipTap: already installed in web portal
- dnd-kit: only new package — tiny (8KB gzipped)

---

## Related engineering documents

- **[RWPTMS_JIRA_PARITY.md](./RWPTMS_JIRA_PARITY.md)** — Jira Enterprise benchmark, gap matrix (spec vs shipped vs partial), professional roadmap (phases P0–P3), and where RWPTMS is designed to exceed typical Jira (workforce + agent + comm + ownership). Update parity rows as features ship.

RWPTMS Project Management System Specification v1.0 — Confidential — Engineering Document