Employee (My Reports)
What the employee sees

A daily timeline of work: total work time, active time, idle time, overtime.
A daily productivity score (or N/A on exempt days).
Top apps they used and how time was distributed.
A tasks summary for the chosen period (how many started/completed/overdue + estimated vs actual effort).
How the employee report is created

The system records the employee’s day as work sessions (check-in/out) + activity segments (active vs idle) + app usage + task progress/work logs.
Each day is summarized into one daily report row. The employee page loads those daily rows for the selected period.
Manager/Admin (Reports & Export)
What managers/admins see

A table of daily rows per employee (and filters for organization/team/user/date range).
Summary KPIs at the top (attendance rates, productivity distribution, work hours, low-confidence rate).
Drill-down for one employee on one day: top apps + task summary + “why the score is this”.
Fairness principle (important)

The system separates two different things:
Attendance compliance (present/late/absent/leave/holiday/off-day)
Productivity score (only when it’s meaningful)
This prevents penalizing someone’s productivity because they had leave/holiday/off-day.
KPI logic (simple rules)
1) Attendance Compliance (0–100)
Present / Late / Leave / Holiday / Off-day → 100% compliance
Absent → 0% compliance
We still show the day even if productivity is N/A, because attendance is still a valid record.
2) Work time (hours)
Total work time = time the system counted inside the work session.
It splits into:
Active time (user was working / not idle)
Idle time (no input for longer than the policy idle threshold)
Managers can see totals and trends across people/teams.
3) Productivity score (0–100, explainable)
The score is a weighted blend of 4 components:

Active ratio: how much of work time was active (not idle)
Focus ratio: how much time was spent in productive apps
Task delivery: delivery signal (story points completed vs expected, or tasks completed vs started)
Idle penalty: idle time reduces the score (with a fairness clamp so it can’t dominate)
Fairness rules

If the day is leave/holiday/off-day → productivity score is N/A (not counted).
If the system thinks the data is low quality (missing activity, offline conflict, incomplete session), it marks low confidence.
Managers’ KPI alerts do not trigger for productivity on:
exempt days
low-confidence days
(attendance alerts still work independently)
4) Tasks summary (for employee “Report me” and drill-down)
For a chosen range, it reports:

tasksStarted
tasksCompleted
tasksOverdue
estimatedHours vs actualHours
efficiency = estimatedHours / actualHours (if actualHours is 0 → N/A)
It also shows data quality (e.g. many tasks missing estimates or missing time logs) and a confidence score.