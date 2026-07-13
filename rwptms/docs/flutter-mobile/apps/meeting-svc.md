# meeting-svc — Flutter Mobile Integration

Schedule meetings, join via LiveKit, guest lobby, and link tasks.

**Gateway prefix:** `/v1/meetings`, `/v1/public/meetings`  
**Entitlement:** `collab.meetings`  
**Auth:** Bearer JWT (public routes for guests)

---

## 1. Mobile screens

| Screen | Route | APIs |
|--------|-------|------|
| `MeetingsListScreen` | `/meetings` | `GET /meetings` |
| `MeetingDetailScreen` | `/meetings/:id` | `GET /meetings/:id` |
| `CreateMeetingSheet` | bottom sheet | `POST /meetings` |
| `MeetingLobbyScreen` | `/meetings/:id/lobby` | join with passcode |
| `MeetingRoomScreen` | full screen | LiveKit after join |
| `GuestLobbyScreen` | `/join/:token` | public preview + join |

### UI widgets

**MeetingsListScreen:**

```
┌─────────────────────────────────────┐
│ Meetings                      ＋    │
│ [ Upcoming | Past ]                 │
├─────────────────────────────────────┤
│ ┌─────────────────────────────────┐ │
│ │ 📹 Daily Standup                │ │
│ │ Today 9:00 AM · 30 min          │ │
│ │ [ Join ]                        │ │
│ └─────────────────────────────────┘ │
└─────────────────────────────────────┘
```

**MeetingRoomScreen:**

```
┌─────────────────────────────────────┐
│  [Participant grid - LiveKit]       │
│                                     │
├─────────────────────────────────────┤
│  🎤  📹  🖥  ⋯  [ Leave ]           │
└─────────────────────────────────────┘
```

**Widgets:**

| Widget | Description |
|--------|-------------|
| `MeetingCard` | Title, time range, host, Join button if live/upcoming |
| `MeetingStatusChip` | scheduled / live / ended / cancelled |
| `ParticipantAvatarRow` | Stacked avatars from participants |
| `PasscodeField` | 6-digit or text passcode entry |
| `LiveKitParticipantTile` | Video/audio tile from LiveKit SDK |
| `MeetingControlsBar` | Mute, camera, screen share, leave |

---

## 2. Dart models

```dart
enum MeetingStatus { scheduled, live, ended, cancelled }

enum MeetingListFilter { upcoming, past }

@JsonSerializable()
class Meeting {
  final String id;
  final String organizationId;
  final String hostUserId;
  final String title;
  final String? description;
  final String startsAt;
  final String endsAt;
  final String timezone;
  final String status;
  final String livekitRoom;
  final String joinToken;
  final String joinUrl;
  final String? passcode;
  final bool passcodeEnabled;
  final bool reminderEmail15MinBefore;
  final Map<String, dynamic>? settings;
  final List<String> linkedTaskIds;
  final String? recordingUrl;
  final List<MeetingParticipant>? participants;
  final String createdAt;
  final String? endedAt;

  Meeting({
    required this.id,
    required this.organizationId,
    required this.hostUserId,
    required this.title,
    this.description,
    required this.startsAt,
    required this.endsAt,
    required this.timezone,
    required this.status,
    required this.livekitRoom,
    required this.joinToken,
    required this.joinUrl,
    this.passcode,
    this.passcodeEnabled = true,
    this.reminderEmail15MinBefore = false,
    this.settings,
    this.linkedTaskIds = const [],
    this.recordingUrl,
    this.participants,
    required this.createdAt,
    this.endedAt,
  });

  factory Meeting.fromJson(Map<String, dynamic> json) =>
      _$MeetingFromJson(json);
}

@JsonSerializable()
class MeetingParticipant {
  final String id;
  final String participantType;
  final String? userId;
  final String? email;
  final String? displayName;
  final String role;
  final String rsvpStatus;

  MeetingParticipant({
    required this.id,
    required this.participantType,
    this.userId,
    this.email,
    this.displayName,
    required this.role,
    required this.rsvpStatus,
  });

  factory MeetingParticipant.fromJson(Map<String, dynamic> json) =>
      _$MeetingParticipantFromJson(json);
}

@JsonSerializable()
class CreateMeetingRequest {
  final String title;
  final String? description;
  final String startsAt;
  final String endsAt;
  final String? timezone;
  final bool? passcodeEnabled;
  final List<String>? participantUserIds;

  CreateMeetingRequest({
    required this.title,
    this.description,
    required this.startsAt,
    required this.endsAt,
    this.timezone,
    this.passcodeEnabled,
    this.participantUserIds,
  });

  Map<String, dynamic> toJson() => _$CreateMeetingRequestToJson(this);
}

@JsonSerializable()
class MeetingJoinResponse {
  final String livekitToken;
  final String livekitWsUrl;
  final Meeting meeting;

  MeetingJoinResponse({
    required this.livekitToken,
    required this.livekitWsUrl,
    required this.meeting,
  });

  factory MeetingJoinResponse.fromJson(Map<String, dynamic> json) =>
      _$MeetingJoinResponseFromJson(json);
}
```

---

## 3. API service

```dart
class MeetingApi {
  MeetingApi(this._client);
  final ApiClient _client;

  Future<List<Meeting>> list({MeetingListFilter filter = MeetingListFilter.upcoming}) =>
      _client.get(
        '/meetings',
        query: {'filter': filter.name},
        parser: (json) => (json as List)
            .map((e) => Meeting.fromJson(e as Map<String, dynamic>))
            .toList(),
      );

  Future<Meeting> create(CreateMeetingRequest req) => _client.post(
        '/meetings',
        body: req.toJson(),
        parser: (json) => Meeting.fromJson(json as Map<String, dynamic>),
      );

  Future<MeetingJoinResponse> join(String meetingId, {String? passcode}) =>
      _client.post(
        '/meetings/$meetingId/join',
        body: if (passcode != null) {'passcode': passcode} else {},
        parser: (json) =>
            MeetingJoinResponse.fromJson(json as Map<String, dynamic>),
      );

  Future<void> leave(String meetingId) => _client.post(
        '/meetings/$meetingId/leave',
        body: {},
        parser: (_) => null,
      );

  Future<void> end(String meetingId) => _client.post(
        '/meetings/$meetingId/end',
        body: {},
        parser: (_) => null,
      );
}
```

---

## 4. Endpoints — request / response

### POST `/meetings`

**Request:**

```json
{
  "title": "Sprint Planning",
  "description": "Q3 sprint kickoff",
  "startsAt": "2026-07-10T09:00:00.000Z",
  "endsAt": "2026-07-10T10:00:00.000Z",
  "timezone": "Asia/Dubai",
  "passcodeEnabled": true,
  "participantUserIds": ["user-uuid-1", "user-uuid-2"],
  "settings": { "muteOnEntry": true, "maxParticipants": 25 }
}
```

**Response:**

```json
{
  "success": true,
  "data": {
    "id": "meeting-uuid",
    "title": "Sprint Planning",
    "status": "scheduled",
    "livekitRoom": "meeting_abc123",
    "joinToken": "jt_abc123",
    "joinUrl": "https://app.taskio.digital/join/jt_abc123",
    "passcode": "482910",
    "passcodeEnabled": true,
    "startsAt": "2026-07-10T09:00:00.000Z",
    "endsAt": "2026-07-10T10:00:00.000Z",
    "timezone": "Asia/Dubai",
    "hostUserId": "user-uuid",
    "linkedTaskIds": [],
    "participants": []
  }
}
```

### GET `/meetings?filter=upcoming`

**Response:** Array of `Meeting` objects.

### POST `/meetings/:id/join`

**Request:**

```json
{ "passcode": "482910" }
```

**Response:**

```json
{
  "success": true,
  "data": {
    "livekitToken": "eyJhbG...",
    "livekitWsUrl": "wss://livekit.example.com",
    "meeting": { "id": "meeting-uuid", "status": "live", "title": "..." }
  }
}
```

### GET `/public/meetings/:joinToken` (no auth)

**Response:**

```json
{
  "success": true,
  "data": {
    "title": "Sprint Planning",
    "hostName": "Ahmed Badawy",
    "startsAt": "2026-07-10T09:00:00.000Z",
    "endsAt": "2026-07-10T10:00:00.000Z",
    "timezone": "Asia/Dubai",
    "status": "scheduled",
    "passcodeEnabled": true
  }
}
```

### POST `/public/meetings/:joinToken/join` (guest)

**Request:**

```json
{
  "displayName": "Guest User",
  "email": "guest@example.com",
  "passcode": "482910"
}
```

**Response:**

```json
{
  "success": true,
  "data": {
    "livekitToken": "eyJhbG...",
    "livekitWsUrl": "wss://livekit.example.com"
  }
}
```

---

## 5. LiveKit integration

```dart
import 'package:livekit_client/livekit_client.dart';

Future<void> connectToMeeting(MeetingJoinResponse join) async {
  final room = Room();
  await room.connect(join.livekitWsUrl, join.livekitToken);
  // Build participant grid from room.participants
}

// On leave
await room.disconnect();
await meetingApi.leave(meetingId);
```

**Permissions:** Request camera + microphone before join.

---

## 6. Host actions

Only when `meeting.hostUserId == currentUser.id`:

- `PATCH /meetings/:id` — reschedule
- `POST /meetings/:id/end` — end for all
- `POST /meetings/:id/participants` — invite
- `POST /meetings/:id/regenerate-passcode`

---

## 7. Calendar integration

Use `startsAt` / `endsAt` / `timezone` to add to device calendar via `add_2_calendar` package. Share `joinUrl` via system share sheet.
