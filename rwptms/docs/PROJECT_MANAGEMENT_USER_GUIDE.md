# Project Management Guide (Simple)

This guide explains how to use the project management system in real work, without technical details.

---

## What this system is

Think of it like Jira:

- You manage work as issues (story, task, bug, subtask).
- You organize work on boards (columns).
- You run work in sprints.
- You keep long-term work in backlog.

In simple terms:

- **Workflow** = the allowed path of work.
- **Board** = where you see and move work.
- **Sprint** = current delivery cycle.
- **Backlog** = work not yet in sprint.

---

## Who does what

## Manager / Admin

- Create projects
- Set board and workflow
- Create/start/complete/archive sprints
- Move scope in or out of sprint
- Monitor progress and team flow

## Employee / Developer

- Work assigned issues
- Move issue through allowed columns
- Add comments and log time
- Complete issues with clear resolution

---

## Real workflow in daily use

## 1) Start project

Manager creates project.  
System prepares default board and workflow.

## 2) Prepare work

Manager creates backlog issues and plans sprint scope.

## 3) Start sprint

Manager starts sprint.  
Team begins moving work through board columns.

## 4) Work execution

Employees:

- pick issue
- update details
- move status
- comment
- log time

## 5) Complete work

When issue moves to Done:

- resolution must be chosen (Done, Won’t Fix, Duplicate, etc.)

If issue is reopened:

- resolution is cleared automatically

## 6) Complete sprint

Manager completes sprint and selects what to do with incomplete issues:

- keep in same sprint history
- move to backlog
- move to next sprint

System saves sprint history snapshot for reporting.

---

## Important behavior you should know

## 1) You cannot move work in invalid ways

A move can fail if:

- you do not have permission
- move is not allowed by workflow
- target column hit WIP limit
- issue was changed by someone else at same time

## 2) Done is controlled by process, not just label

Issue is treated as completed by workflow category and resolution logic, not by column name only.

## 3) Sprint archive is safe

Sprints are archived (hidden), not hard-deleted.

---

## Common cases and what to do

## Case: Move blocked

What to do:

1. Check permission.
2. Check if transition is allowed.
3. Check WIP limit in target column.
4. Refresh page and retry if someone updated issue before you.

## Case: Cannot complete issue

Set a resolution first, then move to Done.

## Case: Need to reopen completed issue

Move it back to active column (if workflow allows).  
System clears resolution automatically.

## Case: Sprint complete but work remains

Manager chooses carry-over option:

- backlog
- next sprint
- keep in sprint history

---

## Manager checklist (quick)

- Project created
- Board and workflow ready
- Sprint scope planned
- Sprint started
- Team flow monitored (WIP + blockers)
- Sprint completed with clear carry-over decision

## Employee checklist (quick)

- Pick assigned issue
- Update progress daily
- Use comments for context
- Log work time
- Set resolution when closing issue
- Reopen correctly when needed

