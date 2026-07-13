# support-svc — Flutter Mobile Integration

Organization support tickets for billing, technical, and account issues.

**Gateway prefix:** `/v1/support`  
**Auth:** Bearer JWT

---

## 1. Mobile screens

| Screen | Route | APIs | Roles |
|--------|-------|------|-------|
| `SupportTicketsScreen` | `/support` | `GET /support/tickets` | all |
| `TicketDetailScreen` | `/support/tickets/:id` | `GET /support/tickets/:id` | all |
| `CreateTicketSheet` | bottom sheet | `POST /support/tickets` | org_admin |

### UI widgets

```
┌─────────────────────────────────────┐
│ Support                       ＋    │
├─────────────────────────────────────┤
│ ┌─────────────────────────────────┐ │
│ │ Billing issue with invoice      │ │
│ │ Open · High · Jul 8             │ │
│ └─────────────────────────────────┘ │
└─────────────────────────────────────┘

Ticket detail:
┌─────────────────────────────────────┐
│ ← Billing issue                     │
│ Open · High · Billing               │
├─────────────────────────────────────┤
│ You · Jul 8                         │
│ Cannot download July invoice        │
├─────────────────────────────────────┤
│ Operator · Jul 9                    │
│ We're looking into it               │
├─────────────────────────────────────┤
│ [ Reply... ]              (admin)   │
└─────────────────────────────────────┘
```

**Widgets:**

| Widget | Description |
|--------|-------------|
| `TicketCard` | Subject, status chip, priority, date |
| `TicketStatusChip` | Color by status |
| `MessageBubble` | Customer left / operator right |
| `CategoryDropdown` | billing, technical, account, other |
| `PrioritySelector` | low, normal, high, urgent |

---

## 2. Dart models

```dart
enum SupportCategory { billing, technical, account, other }

enum SupportPriority { low, normal, high, urgent }

enum TicketStatus {
  open,
  inProgress,
  waitingCustomer,
  resolved,
  closed,
}

enum AuthorType { customer, operator }

@JsonSerializable()
class SupportTicket {
  final String id;
  final String orgId;
  final String submitterUserId;
  final String? assignedOperatorId;
  final String subject;
  final String category;
  final String priority;
  final String status;
  final String createdAt;
  final String updatedAt;
  final String? resolvedAt;
  final List<SupportMessage>? messages;

  SupportTicket({
    required this.id,
    required this.orgId,
    required this.submitterUserId,
    this.assignedOperatorId,
    required this.subject,
    required this.category,
    required this.priority,
    required this.status,
    required this.createdAt,
    required this.updatedAt,
    this.resolvedAt,
    this.messages,
  });

  factory SupportTicket.fromJson(Map<String, dynamic> json) =>
      _$SupportTicketFromJson(json);
}

@JsonSerializable()
class SupportMessage {
  final String id;
  final String authorId;
  final String body;
  final String authorType;
  final String createdAt;

  SupportMessage({
    required this.id,
    required this.authorId,
    required this.body,
    required this.authorType,
    required this.createdAt,
  });

  factory SupportMessage.fromJson(Map<String, dynamic> json) =>
      _$SupportMessageFromJson(json);
}

@JsonSerializable()
class CreateSupportTicketRequest {
  final String subject;
  final String body;
  final String? category;
  final String? priority;

  CreateSupportTicketRequest({
    required this.subject,
    required this.body,
    this.category,
    this.priority,
  });

  Map<String, dynamic> toJson() => _$CreateSupportTicketRequestToJson(this);
}
```

**JSON status values:** `open`, `in_progress`, `waiting_customer`, `resolved`, `closed`

---

## 3. API service

```dart
class SupportApi {
  SupportApi(this._client);
  final ApiClient _client;

  Future<SupportTicketList> list({int page = 1, int limit = 25}) =>
      _client.get(
        '/support/tickets',
        query: {'page': page, 'limit': limit},
        parser: (json) => SupportTicketList.fromJson(json as Map<String, dynamic>),
      );

  Future<SupportTicket> getById(String id) => _client.get(
        '/support/tickets/$id',
        parser: (json) => SupportTicket.fromJson(json as Map<String, dynamic>),
      );

  Future<SupportTicket> create(CreateSupportTicketRequest req) =>
      _client.post(
        '/support/tickets',
        body: req.toJson(),
        parser: (json) => SupportTicket.fromJson(json as Map<String, dynamic>),
      );

  Future<SupportMessage> addMessage(String ticketId, String body) =>
      _client.post(
        '/support/tickets/$ticketId/messages',
        body: {'body': body},
        parser: (json) => SupportMessage.fromJson(json as Map<String, dynamic>),
      );
}
```

---

## 4. Endpoints — request / response

### GET `/support/tickets?page=1&limit=25`

**Response:**

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "ticket-uuid",
        "orgId": "org-uuid",
        "submitterUserId": "user-uuid",
        "assignedOperatorId": null,
        "subject": "Billing issue with invoice",
        "category": "billing",
        "priority": "high",
        "status": "open",
        "createdAt": "2026-07-08T10:00:00.000Z",
        "updatedAt": "2026-07-08T10:00:00.000Z",
        "resolvedAt": null
      }
    ],
    "total": 1,
    "page": 1,
    "limit": 25
  }
}
```

### GET `/support/tickets/:id`

**Response:**

```json
{
  "success": true,
  "data": {
    "id": "ticket-uuid",
    "subject": "Billing issue with invoice",
    "category": "billing",
    "priority": "high",
    "status": "in_progress",
    "messages": [
      {
        "id": "msg-uuid",
        "authorId": "user-uuid",
        "body": "Cannot download July invoice",
        "authorType": "customer",
        "createdAt": "2026-07-08T10:00:00.000Z"
      },
      {
        "id": "msg-uuid-2",
        "authorId": "operator-uuid",
        "body": "We're looking into it",
        "authorType": "operator",
        "createdAt": "2026-07-09T08:00:00.000Z"
      }
    ]
  }
}
```

### POST `/support/tickets` (org_admin only)

**Request:**

```json
{
  "subject": "API rate limit issue",
  "body": "We're hitting 429 errors on /tasks endpoint since yesterday.",
  "category": "technical",
  "priority": "urgent"
}
```

**Response:** Created ticket with initial message.

### POST `/support/tickets/:id/messages` (org_admin only)

**Request:**

```json
{ "body": "Here are the request IDs: abc, def" }
```

---

## 5. Role behavior on mobile

| Role | Can create ticket | Can reply |
|------|-------------------|-----------|
| `employee` | No | No (view only) |
| `manager` | No | No (view only) |
| `org_admin` | Yes | Yes |

Show "Contact your admin" for non-admin users who need support.

---

## 6. Status colors

| status | Color |
|--------|-------|
| `open` | blue |
| `in_progress` | orange |
| `waiting_customer` | amber |
| `resolved` | green |
| `closed` | grey |
