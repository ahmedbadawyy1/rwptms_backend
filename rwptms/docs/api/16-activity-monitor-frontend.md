# Activity Monitor (Frontend) — API requests & responses

This guide explains exactly what the frontend should call for the **Activity Monitor** page and what each response looks like.

Base URL (gateway): **`/v1`**  
Auth: **Bearer token** required on all endpoints.

---

## 1) Load employees for dropdown

Use this to fill the employee selector.

### Request

`GET /v1/users?role=employee&page=1&limit=100`

Optional filters:

- `search=ahmed`
- `teamId=<team-uuid>`
- `status=active`

### Example response

```json
{
  "success": true,
  "data": [
    {
      "id": "12222e12-a188-4413-b483-746ab73bb6f3",
      "firstName": "Ahmed",
      "lastName": "Gamal",
      "email": "ahmed@example.com",
      "role": "employee",
      "status": "active",
      "teamId": "c11c5af5-5c20-4d96-8c5a-2e6b5cbf7d41"
    }
  ],
  "meta": {
    "total": 1,
    "page": 1,
    "limit": 100,
    "totalPages": 1
  },
  "request_id": "req-1"
}
```

---

## 2) Load live status + activity timeline (today)

Use this as the main source for:

- live status card
- activity timeline section

### Request

`GET /v1/activity/:userId/today`

Example:

`GET /v1/activity/12222e12-a188-4413-b483-746ab73bb6f3/today`

### Example response (target shape)

```json
{
  "success": true,
  "data": {
    "userId": "12222e12-a188-4413-b483-746ab73bb6f3",
    "status": "active",
    "currentApp": "Visual Studio Code",
    "lastHeartbeatAt": "2026-03-25T20:12:10.000Z",
    "timeline": [
      {
        "hour": "09:00",
        "activeSecs": 2400,
        "idleSecs": 1200
      },
      {
        "hour": "10:00",
        "activeSecs": 3000,
        "idleSecs": 600
      }
    ],
    "summary": {
      "activeSecs": 5400,
      "idleSecs": 1800,
      "productivityPct": 75
    }
  },
  "request_id": "req-2"
}
```

If there is no activity, backend may return empty timeline and zero totals:

```json
{
  "success": true,
  "data": {
    "userId": "12222e12-a188-4413-b483-746ab73bb6f3",
    "status": "offline",
    "timeline": [],
    "summary": {
      "activeSecs": 0,
      "idleSecs": 0,
      "productivityPct": 0
    }
  },
  "request_id": "req-3"
}
```

---

## 3) Load app usage ("apps user opened")

This endpoint is the main one to answer: **what apps the user opened/used**.

### Request

`GET /v1/activity/:userId/apps?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD`

Example:

`GET /v1/activity/12222e12-a188-4413-b483-746ab73bb6f3/apps?startDate=2026-03-25&endDate=2026-03-25`

### Example response

```json
{
  "success": true,
  "data": {
    "userId": "12222e12-a188-4413-b483-746ab73bb6f3",
    "startDate": "2026-03-25",
    "endDate": "2026-03-25",
    "apps": [
      {
        "appName": "Visual Studio Code",
        "category": "development",
        "totalSecs": 7200,
        "percentage": 60
      },
      {
        "appName": "Google Chrome",
        "category": "browsing",
        "totalSecs": 4800,
        "percentage": 40
      }
    ],
    "totalSecs": 12000
  },
  "request_id": "req-4"
}
```

No app records case:

```json
{
  "success": true,
  "data": {
    "userId": "12222e12-a188-4413-b483-746ab73bb6f3",
    "apps": [],
    "totalSecs": 0
  },
  "request_id": "req-5"
}
```

---

## 4) Load session summary card

Use this endpoint for the "session summary" panel.

### Request

`GET /v1/time/sessions?userId=:userId&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&page=1&limit=20`

Example:

`GET /v1/time/sessions?userId=12222e12-a188-4413-b483-746ab73bb6f3&startDate=2026-03-25&endDate=2026-03-25&page=1&limit=20`

### Example response

```json
{
  "success": true,
  "data": [
    {
      "id": "2c7a7f87-8ac7-4f62-826f-91d5c7d53f26",
      "userId": "12222e12-a188-4413-b483-746ab73bb6f3",
      "date": "2026-03-25",
      "checkInAt": "2026-03-25T09:00:00.000Z",
      "checkOutAt": "2026-03-25T17:00:00.000Z",
      "totalBreakMinutes": 45,
      "status": "completed"
    }
  ],
  "meta": {
    "total": 1,
    "page": 1,
    "limit": 20,
    "totalPages": 1
  },
  "request_id": "req-6"
}
```

---

## Suggested frontend call flow (Activity Monitor page)

1. On page load:
   - call `GET /v1/users?role=employee...`
   - select first employee (or keep empty until user selects)
2. When employee changes:
   - call `GET /v1/activity/:userId/today`
   - call `GET /v1/activity/:userId/apps?...`
   - call `GET /v1/time/sessions?...`
3. Refresh every 30-60 seconds for live behavior, or subscribe to socket events.

---

## Error handling

Show `error.message` when `success` is false.

Typical cases:

- `401` unauthorized (token expired/invalid)
- `403` forbidden (role not manager/org_admin)
- `404` user not found
- `500` service unavailable/internal error

---

## Notes

- The exact `data` fields may evolve; always check `success` first and handle empty arrays (`[]`) safely.
- For "apps user opened", **primary endpoint is `/v1/activity/:userId/apps`**.
- If you need historical reporting views, you can also use `/v1/reports/apps/:userId` and `/v1/reports/timeline/:userId`.
