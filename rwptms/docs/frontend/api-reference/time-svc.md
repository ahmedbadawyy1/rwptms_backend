# time-svc — API Reference

Gateway path: **`/v1/time`** — attendance, shifts, leave, task timers, breaks.
Auth: Bearer workspace JWT. Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep docs: [docs/api/05-time.md](../../api/05-time.md) · [timer](../../api/24-task-timer-start-pause-resume-stop.md)

Role legend: **M** = `manager`|`org_admin`

---

## Attendance (check-in/out)

### POST `/time/checkin`
| **Body** | `{ location?: { lat, lng }, notes? }` |
| **Response `data`** | `{ sessionId, checkedInAt, shift? }` |

### POST `/time/checkout`
| **Body** | `{ notes? }` |
| **Response `data`** | `{ sessionId, checkedOutAt, durationSeconds }` |

### GET `/time/attendance/me`
| **Query** | `date?` | **Response `data`** | Daily attendance/compliance summary |

### GET `/time/checkin-requirements/me`
| **Response `data`** | `{ requiresLocation, allowedPolicies[], shift? }` |

### GET `/time/active-checkins`  · **M**
| **Response `data`** | `ActiveCheckin[]` — currently checked-in users + last location |

---

## Task timers

Two shapes: taskId in path **or** in body.

| Method | Path | Body |
|--------|------|------|
| POST | `/time/task/:taskId/start` · `/time/task-timer/start` | `{ taskId? }` |
| POST | `/time/task/:taskId/pause` · `/time/task-timer/pause` | `{ taskId? }` |
| POST | `/time/task/:taskId/resume` · `/time/task-timer/resume` | `{ taskId? }` |
| POST | `/time/task/:taskId/stop` · `/time/task-timer/stop` | `{ taskId? }` |

**Response `data`:** `{ taskId, state: 'running'|'paused'|'stopped', elapsedSeconds }`

---

## Breaks

| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| POST | `/time/break/start` | `{ type? }` | `{ breakId, startedAt }` |
| POST | `/time/break/end` | — | `{ breakId, durationSeconds }` |
| GET | `/time/breaks` | `?date=` / `?startDate=&endDate=` | `Break[]` |

---

## Summary

### GET `/time/summary/today`
| **Response `data`** | `{ totalHours, activeHours, idleHours, productivity }` |

### GET `/time/session/validate`
| **Response `data`** | `{ valid, sessionId? }` |

---

## Shifts · **M**

| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| GET | `/time/shifts` | — | `Shift[]` |
| POST | `/time/shifts` | `{ name, startTime, endTime, days[] }` | Shift |
| PATCH | `/time/shifts/:id` | partial | Shift |
| DELETE | `/time/shifts/:id` | — | `{ deleted }` |
| GET | `/time/shifts/default` | — | Default shift |
| PUT | `/time/shifts/default` | `{ shiftId }` | Set default |
| DELETE | `/time/shifts/default` | — | Clear default |

### Shift assignments · **M**
| GET | `/time/shift-assignments` | `?userId=` | `Assignment[]` |
| POST | `/time/shift-assignments` | `{ userId, shiftId }` | Assignment |
| DELETE | `/time/shift-assignments/:id` | — | `{ deleted }` |

---

## Location policies · **M**

| GET | `/time/location-policies` | — | `Policy[]` |
| POST | `/time/location-policies` | `{ name, lat, lng, radiusMeters }` | Policy |
| PATCH | `/time/location-policies/:id` | partial | Policy |
| DELETE | `/time/location-policies/:id` | — | `{ deleted }` |

---

## Leave, holidays, work modes · **M**

| Method | Path | Body |
|--------|------|------|
| GET/POST | `/time/leave-requests` | `{ type, startDate, endDate, reason? }` |
| PATCH | `/time/leave-requests/:id` | `{ status: 'approved'|'rejected' }` |
| DELETE | `/time/leave-requests/:id` | — |
| GET/POST | `/time/holidays` | `{ name, date }` |
| PATCH/DELETE | `/time/holidays/:id` | partial |
| GET/POST | `/time/work-mode-policies` | `{ name, mode }` |
| PATCH/DELETE | `/time/work-mode-policies/:id` | partial |

---

## Disputes & reconciliation

| Method | Path | Body | Notes |
|--------|------|------|-------|
| GET | `/time/disputes` | — | List (M sees all) |
| POST | `/time/disputes` | `{ sessionId, reason }` | Employee raises |
| PATCH | `/time/disputes/:id/review` · **M** | `{ status, note? }` | Resolve |
| DELETE | `/time/disputes/:id` | — | |
| POST | `/time/reconcile/offline` | `{ sessions: [...] }` | Agent offline sync |
| GET | `/time/reconcile/logs` | — | Reconciliation logs |

---

## Frontend

- [../apps/time-svc/customer-portal.md](../apps/time-svc/customer-portal.md)
