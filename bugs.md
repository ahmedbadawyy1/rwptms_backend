BR-109
____________________
What the backend does today
DELETE /v1/screenshots/:id is implemented and returns a normal success envelope:


screenshot-svc.controller.ts
Lines 625-625
    return { deleted: true };
The gateway wraps that as:

{
  "success": true,
  "data": { "deleted": true },
  "request_id": "..."
}
On failure it returns structured errors (NOT_FOUND, FORBIDDEN, etc.) that the client is expected to turn into toasts — per your own docs:

Use message for toasts or logs only. — rwptms/docs/RPC_ERROR_CONTRACT.md

There is also no screenshot-related logic in notif-svc, and no WebSocket/realtime event for screenshot deletion. The API contract is: HTTP success/error only.

Platform pattern
Elsewhere, success toasts after destructive actions are explicitly assigned to the frontend, for example in FRONTEND_SHIFTS_AND_DEFAULT_SHIFT.md:

FE action: show a toast like "Shift deleted..."

The Screenshots API docs (07-screenshots.md) only document the JSON response — they do not promise a push notification or toast from the server.

What the frontend team should fix
After a successful DELETE /v1/screenshots/:id:

// On 200 + data.deleted === true
toast.success('تم حذف لقطة الشاشة بنجاح'); // or EN equivalent
On error (4xx):

toast.error(error.message); // map by error.code if needed
Match whatever toast library/pattern other delete actions use (shifts, projects, tasks, etc.).

Summary for the tester
Area	Status
Backend delete API
Working
Backend success/error payload
Correct
Backend toast/notification
Not provided (by design)
Missing success toast
Frontend — add after successful delete handler
_______________________________________ 

BR_108
_______________________________________
Leave Management — APIs & Frontend Guide
Base: /v1/time/leave-requests
Auth: Authorization: Bearer <access_token>

All responses use the standard envelope:

interface IApiResponse<T> {
  success: true;
  data: T;
  request_id?: string;
}
Leave request object (from API)
interface LeaveRequest {
  id: string;
  organizationId: string;
  userId: string;              // employee who owns the request
  startDate: string;           // "2026-04-20"
  endDate: string;
  type: 'vacation' | 'sick' | 'personal' | 'unpaid' | 'other';
  status: 'pending' | 'approved' | 'rejected';
  dailyFraction: string;       // "1" = full day, "0.5" = half day
  reason: string | null;       // employee submission — immutable after create
  managerNote: string | null;  // manager/admin review note
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
All APIs (4 endpoints)
Method	Endpoint	Who can call	Purpose
GET
/v1/time/leave-requests
Everyone (scoped by role)
List leave requests
POST
/v1/time/leave-requests
Everyone
Create a leave request
PATCH
/v1/time/leave-requests/:id
Manager, Org Admin only
Approve/reject + manager note
DELETE
/v1/time/leave-requests/:id
Owner or Manager/Admin
Cancel/delete request
1) GET /v1/time/leave-requests
Query params:

Param	Type	Notes
userId
uuid
Manager/Admin only — filter to one employee
status
string
pending | approved | rejected
date
string
Returns leaves covering that date
Response:

{
  "success": true,
  "data": [ /* LeaveRequest[] */ ]
}
Employee behavior
Always sees only their own requests.
userId query is ignored (server uses JWT user id).
Call: GET /v1/time/leave-requests?status=pending
Manager / Org Admin behavior
Without userId → sees only their own leaves (same as employee).
With userId=<employeeUuid> → sees that employee’s leaves.
There is no “all org leaves” endpoint — manager UI must either:
show a user picker and call GET ?userId=..., or
fetch team members first, then load leaves per employee.
// Manager: load one employee's leaves
GET /v1/time/leave-requests?userId={employeeId}&status=pending
2) POST /v1/time/leave-requests
Body:

{
  "startDate": "2026-04-20",
  "endDate": "2026-04-22",
  "type": "vacation",
  "reason": "Family travel",
  "dailyFraction": 1
}
Field	Required	Notes
startDate
yes
YYYY-MM-DD
endDate
yes
YYYY-MM-DD
type
yes
vacation, sick, personal, unpaid, other
reason
no
Employee explanation (max 1000 chars)
dailyFraction
no
Default 1 (full day); 0.5 = half day
targetUserId
no
Manager/Admin only — create on behalf of employee
Response: 201 with full LeaveRequest (status: "pending").

Employee UI
Form fields: dates, type, reason, daily fraction.
On success: toast + refresh list.
reason is saved once here — cannot be edited later.
Manager UI (optional)
Can create leave for an employee using targetUserId.
Employee’s reason still goes in reason field at create time.
3) PATCH /v1/time/leave-requests/:id (Manager / Org Admin only)
Body:

{
  "status": "approved",
  "managerNote": "Approved — team coverage confirmed",
  "dailyFraction": 1
}
Field	Notes
status
approved or rejected (optional if only updating note)
managerNote
Manager review comment — use this, not reason
dailyFraction
Optional adjustment
reason
Rejected — returns VALIDATION_ERROR
Manager UI — how to handle
┌─────────────────────────────────────────┐
│ Leave Request — Ahmed                   │
├─────────────────────────────────────────┤
│ Employee reason (read-only):            │
│   "Family travel"                       │  ← bind to leave.reason
│                                         │
│ Manager note (editable):                │
│   [ Approved — coverage arranged ]      │  ← bind to managerNote
│                                         │
│ Status:  ( ) Approve  ( ) Reject        │
│                                         │
│ [ Save ]                                │
└─────────────────────────────────────────┘
On save:

await api.patch(`/v1/time/leave-requests/${id}`, {
  status: 'approved',           // or 'rejected'
  managerNote: managerNoteValue, // NOT reason
});
On success: toast e.g. "Leave request approved".

On error:

Code	UI action
VALIDATION_ERROR
If frontend still sends reason — fix to use managerNote
FORBIDDEN
Hide approve UI for non-managers
NOT_FOUND
Refresh list
Employee UI
No PATCH — employee cannot approve or edit after submit.
Show reason (their submission) and managerNote (if present) as read-only.
Show status badge: pending / approved / rejected.
4) DELETE /v1/time/leave-requests/:id
Response:

{ "success": true, "data": { "success": true } }
Role	Can delete
Employee
Own requests only
Manager / Admin
Any request in org
Employee UI
Show Delete only on own pending requests (product choice).
Confirm dialog → DELETE → toast → remove from list.
Manager UI
Can delete employee requests (e.g. duplicate/wrong entry).
Confirm dialog → toast.
Role summary
Employee
Manager
reason saved once
managerNote separate
reason blocked
leave_requests
GET own leaves
POST create + reason
DELETE own pending
View reason + managerNote read-only
GET ?userId=employee
PATCH status + managerNote
DELETE any in org
reason read-only in UI
Action	Employee	Manager / Org Admin
List own leaves
Yes
Yes
List employee leaves
No
Yes (?userId=)
Create leave
Yes
Yes (+ optional targetUserId)
Edit reason
No (immutable)
No (blocked by API)
Set managerNote
No
Yes (PATCH)
Approve / Reject
No
Yes (PATCH)
Delete
Own only
Any in org
Frontend TypeScript example
// types
type LeaveStatus = 'pending' | 'approved' | 'rejected';
type LeaveType = 'vacation' | 'sick' | 'personal' | 'unpaid' | 'other';
// Employee: submit
async function submitLeaveRequest(payload: {
  startDate: string;
  endDate: string;
  type: LeaveType;
  reason?: string;
  dailyFraction?: number;
}) {
  const res = await api.post<IApiResponse<LeaveRequest>>(
    '/v1/time/leave-requests',
    payload,
  );
  toast.success('Leave request submitted');
  return res.data.data;
}
// Manager: review (BR-108 fix)
async function reviewLeaveRequest(
  id: string,
  status: 'approved' | 'rejected',
  managerNote: string,
) {
  const res = await api.patch<IApiResponse<LeaveRequest>>(
    `/v1/time/leave-requests/${id}`,
    { status, managerNote }, // never send reason here
  );
  toast.success(
    status === 'approved'
      ? 'Leave request approved'
      : 'Leave request rejected',
  );
  return res.data.data;
}
// Employee detail view
function LeaveDetail({ leave }: { leave: LeaveRequest }) {
  return (
    <>
      <Field label="Your reason" value={leave.reason} readOnly />
      {leave.managerNote && (
        <Field label="Manager note" value={leave.managerNote} readOnly />
      )}
      <StatusBadge status={leave.status} />
    </>
  );
}
Important frontend checklist

 Employee reason field → editable only on create form

 Manager sees reason as read-only label/text

 Manager has separate “Manager note” input → maps to managerNote

 PATCH body uses managerNote, never reason

 Manager list page passes userId query (or user picker)

 Show both reason and managerNote on detail view for both roles

 Toast on create / approve / reject / delete

 Handle VALIDATION_ERROR if old code still sends reason on PATCH
What the bug fix changed (BR-108)
Before	After
Manager PATCH overwrote reason
reason is immutable
One text field
reason + managerNote
Original reason lost
Both fields returned on GET

________________________________
________________________________
BR-107
________________________________



Frontend guide — manager notifications (leave & disputes)
After the backend fix, employees do nothing new on submit. The backend creates notifications for managers automatically.

Managers need the UI wired to receive, show, and route those notifications.

1. What the backend sends
When an employee submits leave or a dispute, each org manager / org_admin / super_admin gets:

Channel	How
In-app DB record
GET /v1/notifications
Real-time push
WebSocket notification:new
Email
Optional (SMTP + manager emailEnabled)
New notification type values
type PendingReviewNotificationType =
  | 'leave_request_submitted'
  | 'attendance_dispute_submitted';
Notification shape (from API / WebSocket)
interface Notification {
  id: string;
  userId: string;
  organizationId: string;
  type: 'leave_request_submitted' | 'attendance_dispute_submitted' | string;
  status: 'unread' | 'read' | 'dismissed';
  title: string;           // e.g. "New leave request pending review"
  body: string | null;     // e.g. "Ahmed Ali submitted a vacation leave (2026-04-20 – 2026-04-22)"
  referenceType: 'leave_request' | 'attendance_dispute' | string | null;
  referenceId: string | null;
  data: {
    employeeUserId: string;
    employeeName: string;
    reviewUrl: string;     // full URL from PUBLIC_APP_URL
    // leave only:
    type?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    submittedAt?: string | null;
    // dispute only:
    category?: string | null;
    date?: string | null;
  } | null;
  createdAt: string;
  readAt: string | null;
}
2. APIs the manager UI uses
Action	Method	Endpoint
Unread badge (bell)
GET
/v1/notifications/unread-count
Notification list
GET
/v1/notifications?page=1&limit=20
Unread only
GET
/v1/notifications?unreadOnly=true
Mark one read
PATCH
/v1/notifications/:id/read
Mark all read
POST
/v1/notifications/mark-all-read
Open the request after click:

Type	Manager list API
Leave
GET /v1/time/leave-requests?userId={employeeUserId}&status=pending
Dispute
GET /v1/time/disputes?userId={employeeUserId}&status=pending
Review actions (unchanged):

Leave: PATCH /v1/time/leave-requests/:id with { status, managerNote }
Dispute: PATCH /v1/time/disputes/:id/review with { status, managerNote }
3. Real-time — listen for notification:new
Connect Socket.IO once after login (same pattern as chat/voice):

import { io } from 'socket.io-client';
const socket = io(import.meta.env.VITE_WS_URL, {
  transports: ['websocket'],
  auth: { token: accessToken },
});
socket.on('notification:new', (notification: Notification) => {
  // 1) Add to in-memory notification list
  queryClient.setQueryData(['notifications'], (old) => prepend(old, notification));
  // 2) Bump unread count
  queryClient.setQueryData(['notifications', 'unread-count'], (c: number) => c + 1);
  // 3) Optional toast for manager-only types
  if (
    notification.type === 'leave_request_submitted' ||
    notification.type === 'attendance_dispute_submitted'
  ) {
    toast.info(notification.title, { description: notification.body ?? undefined });
  }
});
On logout: disconnect the socket.

4. Notification bell (manager)
// On app load (manager role)
const { data } = await api.get('/v1/notifications/unread-count');
// data.data.count → show on bell icon
// Dropdown list
const list = await api.get('/v1/notifications?unreadOnly=true&page=1&limit=10');
Render by type:

function NotificationItem({ n }: { n: Notification }) {
  const icon =
    n.type === 'leave_request_submitted' ? <CalendarIcon /> :
    n.type === 'attendance_dispute_submitted' ? <AlertIcon /> :
    <BellIcon />;
  return (
    <button onClick={() => openNotification(n)}>
      {icon}
      <strong>{localizedTitle(n)}</strong>
      <p>{n.body}</p>
      <time>{formatRelative(n.createdAt)}</time>
    </button>
  );
}
Arabic titles (optional override in UI):

type	AR title
leave_request_submitted
طلب إجازة جديد بانتظار المراجعة
attendance_dispute_submitted
اعتراض جديد بانتظار المراجعة
Use n.body from API for EN, or rebuild from n.data for AR:

// AR example for leave
`${n.data?.employeeName} قدّم طلب إجازة (${n.data?.startDate} – ${n.data?.endDate})`
5. Click notification → open the right screen
Backend puts a full URL in data.reviewUrl. Prefer parsing it into your router:

function navigateFromNotification(n: Notification, navigate: NavigateFn) {
  const d = n.data;
  if (!d) return;
  if (n.type === 'leave_request_submitted') {
    navigate(`/leave-management`, {
      state: {
        userId: d.employeeUserId,
        requestId: n.referenceId,
      },
    });
    // or query: /leave-management?userId=...&requestId=...
    return;
  }
  if (n.type === 'attendance_dispute_submitted') {
    navigate(`/disputes`, {
      state: {
        userId: d.employeeUserId,
        disputeId: n.referenceId,
        status: 'pending',
      },
    });
    return;
  }
  // fallback: external reviewUrl
  if (d.reviewUrl) window.location.href = d.reviewUrl;
}
On click, always:

await api.patch(`/v1/notifications/${n.id}/read`);
6. Leave Management page (manager)
When opened from a notification (query or state):

const userId = searchParams.get('userId');      // employee
const requestId = searchParams.get('requestId');
// Load that employee's leaves
const res = await api.get(`/v1/time/leave-requests`, {
  params: { userId, status: 'pending' },
});
const leaves = res.data.data;
// Highlight / open the matching row
const selected = leaves.find((l) => l.id === requestId);
Review panel (BR-108):

Field	UI
reason
Read-only — employee submission
managerNote
Editable textarea
status
Approve / Reject
await api.patch(`/v1/time/leave-requests/${id}`, {
  status: 'approved',
  managerNote: managerNoteValue,  // NOT reason
});
toast.success('تمت الموافقة على طلب الإجازة');
7. Disputes page (manager)
const userId = searchParams.get('userId');
const disputeId = searchParams.get('disputeId');
const res = await api.get(`/v1/time/disputes`, {
  params: { userId, status: 'pending' },
});
const disputes = res.data.data;
const selected = disputes.find((d) => d.id === disputeId);
Review:

await api.patch(`/v1/time/disputes/${id}/review`, {
  status: 'approved',
  managerNote: '...',
});
8. Nav badges (Leave & Disputes icons)
Backend does not expose one “org pending count” endpoint. Two options:

Option A — from notifications (simplest)
Count unread notifications of these types:

const pendingLeave = notifications.filter(
  (n) => n.type === 'leave_request_submitted' && n.status === 'unread',
).length;
const pendingDisputes = notifications.filter(
  (n) => n.type === 'attendance_dispute_submitted' && n.status === 'unread',
).length;
Show badge on sidebar:

<NavItem to="/leave-management" badge={pendingLeave}>إدارة الإجازات</NavItem>
<NavItem to="/disputes" badge={pendingDisputes}>الاعتراضات</NavItem>
Option B — from API counts (more accurate after review)
Loop team members and count status=pending — heavier; only if you need counts independent of notifications.

9. Employee side — no notification work
Employee submit flow stays the same:

// Leave
POST /v1/time/leave-requests { startDate, endDate, type, reason }
// Dispute
POST /v1/time/disputes { date, category, reason, workSessionId? }
Only add a success toast:

toast.success('تم إرسال طلب الإجازة بنجاح');
// or
toast.success('تم إرسال الاعتراض بنجاح');
Employee does not receive manager-review notifications for their own submission (those go to managers).

10. Manager-only gating
Show bell badges and HR review modules only for:

const isManager = ['manager', 'org_admin', 'super_admin'].includes(user.role);
PATCH leave/dispute review is already blocked for employees at the API — hide approve UI for them.

11. Flow diagram
POST leave / dispute
NATS event
Create notification per manager
notification.created
notification:new
Toast + badge +1
GET notifications (optional refresh)
Click → leave-management / disputes
PATCH approve/reject
Employee UI
Gateway API
notif-svc
WebSocket
Manager UI
12. Frontend checklist

 Listen to WebSocket notification:new

 Poll / refresh GET /v1/notifications/unread-count on load

 Handle types leave_request_submitted and attendance_dispute_submitted

 Show toast when real-time notification arrives (manager only)

 Click → navigate using data.employeeUserId + referenceId

 PATCH /v1/notifications/:id/read on click

 Leave page: reason read-only, managerNote editable

 Disputes page: open correct row from disputeId

 Optional nav badges on إدارة الإجازات and الاعتراضات

 Arabic copy for titles/toasts

 Employee submit: success toast only (no manager notification logic)
13. What frontend does not need to do
Do not call a “notify manager” API after employee submit — backend handles it
Do not send WebSocket events from the client
Do not build email — backend sends it when SMTP is configured

_________________________________________________________________________
BR-106
_________________________________________________________________________

rontend — employee handling
1. Listen for real-time notifications
socket.on('notification:new', (n: Notification) => {
  if (n.type === 'leave_request_reviewed' || n.type === 'attendance_dispute_reviewed') {
    bumpUnreadCount();
    toast.success(n.title, { description: n.body ?? undefined });
  }
});
2. New notification types to handle
'leave_request_reviewed'      // employee: leave approved/rejected
'attendance_dispute_reviewed' // employee: dispute approved/rejected
3. Click → open request
function openEmployeeNotification(n: Notification) {
  if (n.type === 'leave_request_reviewed') {
    navigate(`/leave?requestId=${n.referenceId}`);
  }
  if (n.type === 'attendance_dispute_reviewed') {
    navigate(`/disputes?disputeId=${n.referenceId}`);
  }
  await api.patch(`/v1/notifications/${n.id}/read`);
}
Use n.data.detailUrl as fallback.

4. Arabic copy (optional UI override)
type + data.status	AR title
leave_request_reviewed + approved
تمت الموافقة على طلب إجازتك
leave_request_reviewed + rejected
تم رفض طلب إجازتك
attendance_dispute_reviewed + approved
تمت الموافقة على اعتراضك
attendance_dispute_reviewed + rejected
تم رفض اعتراضك
Show reviewer: n.data.reviewerName
Show dates: n.data.startDate / n.data.endDate (leave) or n.data.date (dispute)

5. Employee APIs (unchanged)
GET /v1/time/leave-requests              // refresh list after notification
GET /v1/time/disputes                    // refresh disputes
GET /v1/notifications/unread-count       // bell badge
6. Employee checklist

 Handle leave_request_reviewed and attendance_dispute_reviewed in notification bell

 Listen to WebSocket notification:new

 Show toast on approve/reject

 Navigate to /leave or /disputes on click

 Display reviewerName, dates, and managerNote if present

 Mark notification read on click
Full notification matrix (both bugs)
Who acts	Event	Who gets notified	Type
Employee submits leave
leave.request_created
Managers
leave_request_submitted
Manager approves/rejects leave
leave.request_reviewed
Employee
leave_request_reviewed
Employee submits dispute
attendance.dispute_created
Managers
attendance_dispute_submitted
Manager approves/rejects dispute
attendance.dispute_reviewed
Employee
attendance_dispute_reviewed
_______________________________________________
_______________________________________________
BR-086
______________________________________________
_______________________________________________
Frontend — what to do for personal report export
The backend now forces employee exports to the logged-in user only. The frontend should still align with that so the UI matches behavior and managers keep org-wide export working.

1. “تقريري” (My report) — always send userId
When the user picks personal scope, include their own id on both export and preview APIs:

const myUserId = auth.user.id; // JWT sub
// Preview table (optional)
GET /v1/reports/export-data?userId={myUserId}&startDate=...&endDate=...&timezone=...
// Queue PDF/CSV download
POST /v1/reports/export?userId={myUserId}&startDate=...&endDate=...&timezone=...
Body: { "format": "pdf" }  // or "csv"
Do not call export without userId on the personal tab — even though the backend now fixes it server-side, sending userId keeps requests explicit and debuggable.

2. “جميع المستخدمين” (All users) — manager only, omit userId
// Manager / org_admin only — org-wide
GET /v1/reports/export-data?startDate=...&endDate=...
POST /v1/reports/export?startDate=...&endDate=...
Hide this scope toggle for employees — they should only see “تقريري”.

const canViewAllUsers = ['manager', 'org_admin', 'super_admin'].includes(user.role);
3. Export flow (unchanged pattern)
// 1) Queue
const { data } = await api.post('/v1/reports/export', body, { params: query });
const exportId = data.data.exportId;
// 2) Poll every 2s (max ~90s)
let status = 'pending';
while (status === 'pending' || status === 'generating') {
  const st = await api.get(`/v1/reports/export/${exportId}`);
  status = st.data.data.status;
  if (status === 'failed') throw new Error('Export failed');
  await sleep(2000);
}
// 3) Download
const dl = await api.get(`/v1/reports/export/${exportId}/download`, {
  params: { disposition: 'attachment' }, // or 'inline' for preview
});
window.location.href = dl.data.data.downloadUrl;
4. Scope toggle → query mapping
UI selection	Who sees it	API query
تقريري
Everyone
userId=<JWT sub>
جميع المستخدمين
Manager+ only
no userId
Team filter
Manager+ only
teamId=<uuid> (no userId unless also filtering one person)
5. Validate the PDF is personal (optional UX)
After download, you can sanity-check the export metadata if you call export-data first:

const bundle = await api.get('/v1/reports/export-data', { params });
// Personal scope should show:
bundle.data.data.scope.mode === 'employee'
bundle.data.data.scope.employeeUserId === auth.user.id
// Rows should all be the same user:
bundle.data.data.rows.every((r) => r.userId === auth.user.id)
Show a warning in dev if that fails.

6. Error handling
Code	UI message
403 + “only view your own”
Employee tried another user’s id
403 + “filter exports by team”
Employee sent teamId
Export failed
Toast + Retry
Empty rows
“No data for this period” empty state
7. Frontend checklist

 Personal tab always sends userId=<current user>

 “All users” tab hidden for employees

 Manager “all users” omits userId

 Team dropdown only for managers (teamId query)

 Export poll → download flow wired

 Success toast after download starts

 Date range + timezone passed consistently to export and table
8. What frontend does not need
No new API endpoints
No client-side filtering of org data (backend scopes it)
No change to employee GET /v1/reports/me (that was already personal)
________________________________________________________________
________________________________________________________________
BR-105
_______________________________________________________________
_______________________________________________________________
Frontend — what to do
1. Handle new notification type
'leave_request_deleted'
2. WebSocket (employee)
socket.on('notification:new', (n) => {
  if (n.type === 'leave_request_deleted') {
    bumpUnreadCount();
    toast.info(n.title, { description: n.body });
    refreshLeaveList(); // GET /v1/time/leave-requests
  }
});
3. Click notification → leave list
Request is gone — navigate to list, not a detail page:

if (n.type === 'leave_request_deleted') {
  navigate('/leave'); // or n.data.detailUrl
  await api.patch(`/v1/notifications/${n.id}/read`);
}
4. Show details from data
Field	Show
data.actorName
Who deleted it
data.startDate / endDate
Original dates
data.type
Leave type
data.reason
Employee’s original reason
5. Arabic (optional)
EN	AR
Your leave request was deleted
تم حذف طلب إجازتك
6. Manager delete — optional toast
await api.delete(`/v1/time/leave-requests/${id}`);
toast.success('Leave request deleted');
Checklist

 Handle leave_request_deleted in notification bell

 Listen to notification:new on WebSocket

 Toast for employee when notification arrives

 Navigate to /leave on click (request no longer exists)

 Refresh leave list after notification

 Manager: success toast after delete (optional)
____________________________________________________________
____________________________________________________________
BR-084
___________________________________________________________
___________________________________________________________
What frontend must implement
1. “اضافة للتصدير” — must call POST, not only local state
async function addForExport(filters: ExportFilters) {
  const res = await api.post('/v1/reports/export', 
    { format: filters.format ?? 'pdf' },
    { params: {
        startDate: filters.startDate,
        endDate: filters.endDate,
        userId: filters.scope === 'mine' ? currentUser.id : undefined,
        teamId: filters.teamId,
        timezone: filters.timezone,
      },
    },
  );
  const exportId = res.data.data.exportId;
  // Store in queue list — Preview/Download need this id
  return { exportId, status: 'pending' as const };
}
Without exportId from POST, Preview/Download have nothing to call.

2. Poll until ready (before Preview or Download)
async function waitUntilExportReady(exportId: string): Promise<void> {
  for (let i = 0; i < 45; i++) {
    const res = await api.get(`/v1/reports/export/${exportId}`);
    const status = res.data.data.status;
    if (status === 'ready') return;
    if (status === 'failed') throw new Error('Export failed');
    await sleep(2000);
  }
  throw new Error('Export timed out');
}
Show spinner: “جاري تجهيز التقرير…”

3. Preview button
async function previewExport(exportId: string) {
  setLoading(true);
  try {
    await waitUntilExportReady(exportId);
    const res = await api.get(`/v1/reports/export/${exportId}/download`, {
      params: { disposition: 'inline' },
    });
    const url = res.data.data.downloadUrl; // presigned S3 URL
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch (e) {
    toast.error('تعذر عرض المعاينة');
  } finally {
    setLoading(false);
  }
}
Or embed in modal:

<iframe src={presignedUrl} title="Preview" style={{ width: '100%', height: 700 }} />
4. Download button (تنزيل)
async function downloadExport(exportId: string) {
  setLoading(true);
  try {
    await waitUntilExportReady(exportId);
    const res = await api.get(`/v1/reports/export/${exportId}/download`, {
      params: { disposition: 'attachment' },
    });
    const { downloadUrl, filename } = res.data.data;
    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast.success('تم بدء التنزيل');
  } catch (e) {
    toast.error('تعذر تنزيل التقرير');
  } finally {
    setLoading(false);
  }
}
Common frontend mistakes
Mistake	Result
“Add for Export” only updates UI list, no POST
Preview/Download have no exportId → no action
onClick not bound / disabled without exportId
Buttons appear dead
Using status.downloadUrl from poll (/v1/reports/export/.../download) in window.open without Bearer
401 / blank tab
Preview before status === 'ready'
API returns “Export is not ready”
Nested body { params: { format } } instead of flat { format }
Queue may fail
Personal report scope (from BR-104 fix)
For تقريري:

params: { userId: currentUser.id, startDate, endDate }
Frontend checklist

 “اضافة للتصدير” calls POST /v1/reports/export and stores exportId

 Preview calls poll → download?disposition=inline → window.open(downloadUrl)

 Download calls poll → download?disposition=attachment → <a download>

 Loading spinner while polling

 Toast on success / failure

 Disable Preview/Download until row has exportId

 Personal scope sends userId=<JWT sub>
