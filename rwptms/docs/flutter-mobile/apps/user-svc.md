# user-svc — Flutter Mobile Integration

User profile, organization settings, team directory, and org peer search (for DMs).

**Gateway prefix:** `/v1/auth/me`, `/v1/users`, `/v1/teams`, `/v1/organizations`  
**Auth:** Bearer JWT required on all routes

---

## 1. Mobile screens

| Screen | Route | APIs |
|--------|-------|------|
| `ProfileScreen` | `/profile` | `GET/PATCH /auth/me` |
| `ChangePasswordScreen` | `/profile/password` | `POST /auth/change-password` |
| `AvatarPickerSheet` | bottom sheet | `POST /auth/me/avatar` |
| `OrgSettingsScreen` | `/settings/org` | `GET/PATCH /organizations/me` (org_admin) |
| `TeamDirectoryScreen` | `/teams` | `GET /teams` |
| `UserPickerSheet` | modal | `GET /users/org-peers` |

### UI widgets

**ProfileScreen:**

```
┌──────────────────────────────┐
│      [Avatar 96dp]  ✏️       │
│      Ahmed Badawy              │
│      ahmed@acme.com            │
│      Employee · Engineering    │
├──────────────────────────────┤
│  First name    [ Ahmed     ] │
│  Last name     [ Badawy    ] │
│  Job title     [ Developer ] │
│  Timezone      [ Asia/Dubai▼]│
│  [ Save changes ]            │
└──────────────────────────────┘
```

- `UserAvatar`: loads `GET /users/:id/avatar` as WebP with `CachedNetworkImage`
- `OrgPeerTile`: avatar + display name for DM picker

---

## 2. Dart models

```dart
@JsonSerializable()
class UserProfile {
  final String id;
  final String organizationId;
  final String email;
  final String firstName;
  final String lastName;
  final String? avatarUrl;
  final String role;
  final String status;
  final String? department;
  final String? jobTitle;
  final String? phone;
  final String timezone;
  final bool mfaEnabled;
  final String createdAt;
  final String updatedAt;

  UserProfile({
    required this.id,
    required this.organizationId,
    required this.email,
    required this.firstName,
    required this.lastName,
    this.avatarUrl,
    required this.role,
    required this.status,
    this.department,
    this.jobTitle,
    this.phone,
    required this.timezone,
    this.mfaEnabled = false,
    required this.createdAt,
    required this.updatedAt,
  });

  String get displayName => '$firstName $lastName'.trim();
  factory UserProfile.fromJson(Map<String, dynamic> json) =>
      _$UserProfileFromJson(json);
}

@JsonSerializable()
class Organization {
  final String id;
  final String name;
  final String slug;
  final String? logoUrl;
  final String plan;
  final int maxUsers;
  final String timezone;
  final String workStartTime;
  final String workEndTime;
  final String workDays;
  final bool isActive;

  Organization({
    required this.id,
    required this.name,
    required this.slug,
    this.logoUrl,
    required this.plan,
    required this.maxUsers,
    required this.timezone,
    required this.workStartTime,
    required this.workEndTime,
    required this.workDays,
    required this.isActive,
  });

  factory Organization.fromJson(Map<String, dynamic> json) =>
      _$OrganizationFromJson(json);
}

@JsonSerializable()
class MeResponse {
  final UserProfile user;
  final Organization organization;

  MeResponse({required this.user, required this.organization});
  factory MeResponse.fromJson(Map<String, dynamic> json) => MeResponse(
        user: UserProfile.fromJson(json['user'] as Map<String, dynamic>),
        organization:
            Organization.fromJson(json['organization'] as Map<String, dynamic>),
      );
}

@JsonSerializable()
class OrgPeer {
  final String id;
  final String firstName;
  final String lastName;
  final String email;

  OrgPeer({
    required this.id,
    required this.firstName,
    required this.lastName,
    required this.email,
  });

  String get displayName => '$firstName $lastName'.trim();
  factory OrgPeer.fromJson(Map<String, dynamic> json) =>
      _$OrgPeerFromJson(json);
}

@JsonSerializable()
class Team {
  final String id;
  final String organizationId;
  final String name;
  final String? description;
  final String? managerId;
  final String? color;
  final String createdAt;
  final String updatedAt;

  Team({
    required this.id,
    required this.organizationId,
    required this.name,
    this.description,
    this.managerId,
    this.color,
    required this.createdAt,
    required this.updatedAt,
  });

  factory Team.fromJson(Map<String, dynamic> json) => _$TeamFromJson(json);
}
```

---

## 3. API service

```dart
class UserApi {
  UserApi(this._client);
  final ApiClient _client;

  Future<MeResponse> getMe() => _client.get(
        '/auth/me',
        parser: (json) => MeResponse.fromJson(json as Map<String, dynamic>),
      );

  Future<MeResponse> updateMe(Map<String, dynamic> body) => _client.patch(
        '/auth/me',
        body: body,
        parser: (json) => MeResponse.fromJson(json as Map<String, dynamic>),
      );

  Future<List<OrgPeer>> orgPeers({String? search, int limit = 20}) =>
      _client.get(
        '/users/org-peers',
        query: {
          if (search != null) 'search': search,
          'limit': limit,
        },
        parser: (json) => (json as List)
            .map((e) => OrgPeer.fromJson(e as Map<String, dynamic>))
            .toList(),
      );

  String avatarUrl(String userId) =>
      '${_client.baseUrl}/users/$userId/avatar';
}
```

---

## 4. Endpoints — request / response

### GET `/auth/me`

**Response:**

```json
{
  "success": true,
  "data": {
    "user": {
      "id": "user-uuid",
      "organizationId": "org-uuid",
      "email": "ahmed@acme.com",
      "firstName": "Ahmed",
      "lastName": "Badawy",
      "avatarUrl": null,
      "role": "employee",
      "status": "active",
      "department": "Engineering",
      "jobTitle": "Developer",
      "phone": null,
      "timezone": "Asia/Dubai",
      "mfaEnabled": false,
      "createdAt": "2026-01-01T00:00:00.000Z",
      "updatedAt": "2026-07-09T00:00:00.000Z"
    },
    "organization": {
      "id": "org-uuid",
      "name": "Acme Inc",
      "slug": "acme-inc",
      "logoUrl": null,
      "plan": "professional",
      "maxUsers": 50,
      "timezone": "UTC",
      "workStartTime": "09:00",
      "workEndTime": "17:00",
      "workDays": "1,2,3,4,5",
      "isActive": true
    }
  }
}
```

### PATCH `/auth/me`

**Request:**

```json
{
  "firstName": "Ahmed",
  "lastName": "Badawy",
  "jobTitle": "Senior Developer",
  "timezone": "Asia/Dubai"
}
```

**Response:** Same shape as `GET /auth/me`.

### POST `/auth/me/avatar`

**Request:** `multipart/form-data`, field `avatar` (PNG/JPEG, max 5 MB)

**Response:**

```json
{
  "success": true,
  "data": {
    "user": { "avatarUrl": "https://..." }
  }
}
```

### GET `/users/org-peers?search=ahmed&limit=20`

**Response:**

```json
{
  "success": true,
  "data": [
    {
      "id": "user-uuid",
      "firstName": "Ahmed",
      "lastName": "Badawy",
      "email": "ahmed@acme.com"
    }
  ]
}
```

### POST `/auth/change-password`

**Request:**

```json
{
  "currentPassword": "OldPass123",
  "newPassword": "NewPass456"
}
```

**Response:**

```json
{ "success": true, "data": { "success": true } }
```

---

## 5. Avatar loading

Avatars are served as **WebP** streams, not JSON:

```dart
CachedNetworkImage(
  imageUrl: '${apiBase}/users/$userId/avatar',
  httpHeaders: {'Authorization': 'Bearer $token'},
  placeholder: (_, __) => CircleAvatar(child: Text(initials)),
  errorWidget: (_, __, ___) => CircleAvatar(child: Text(initials)),
)
```

---

## 6. Roles on mobile

| Role | Mobile access |
|------|---------------|
| `employee` | Own profile, org peers, teams list |
| `manager` | + user directory, invite users |
| `org_admin` | + org settings, deactivate users |
