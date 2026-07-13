# auth-svc — Flutter Mobile Integration

Authentication, MFA, multi-org login, session management, and password flows.

**Gateway prefix:** `/v1/auth`  
**Auth required:** No (public routes) except protected session/MFA routes

---

## 1. Mobile screens

| Screen | Route | APIs |
|--------|-------|------|
| `LoginScreen` | `/login` | `POST /auth/login` |
| `RegisterScreen` | `/register` | `POST /auth/register` |
| `MfaChallengeScreen` | `/mfa` | `POST /auth/mfa/challenge`, `/mfa/send-otp` |
| `OrgPickerScreen` | `/select-org` | `POST /auth/login/select-org` |
| `ForgotPasswordScreen` | `/forgot-password` | `POST /auth/forgot-password` |
| `ResetPasswordScreen` | `/reset-password` | `POST /auth/reset-password` |
| `SessionsScreen` | `/settings/sessions` | `GET /auth/sessions`, revoke endpoints |
| `OrgSwitcherSheet` | bottom sheet | `GET /auth/memberships`, `POST /auth/switch-org` |

### UI widgets

```
LoginScreen
┌──────────────────────────────┐
│         [Logo]               │
│  ┌────────────────────────┐  │
│  │ Email                  │  │
│  └────────────────────────┘  │
│  ┌────────────────────────┐  │
│  │ Password          👁   │  │
│  └────────────────────────┘  │
│  [        Sign In        ]     │  ← FilledButton, 52dp height
│  Forgot password?              │
│  ─── or ───                    │
│  [ Continue with SSO ]         │  ← OutlinedButton if org slug known
└──────────────────────────────┘
```

- Use `TextFormField` with `autofillHints`
- Biometric unlock: store refresh token in secure storage, skip login if valid
- `OrgPickerScreen`: `ListTile` with org name, role chip, workspace URL

---

## 2. Dart models

```dart
// lib/features/auth/models/auth_models.dart
import 'package:json_annotation/json_annotation.dart';

part 'auth_models.g.dart';

@JsonSerializable()
class LoginRequest {
  final String email;
  final String password;
  final String? orgId;
  final String? workspaceSlug;
  final Map<String, dynamic>? deviceInfo;

  LoginRequest({
    required this.email,
    required this.password,
    this.orgId,
    this.workspaceSlug,
    this.deviceInfo,
  });

  Map<String, dynamic> toJson() => _$LoginRequestToJson(this);
}

@JsonSerializable()
class TokenPair {
  @JsonKey(name: 'access_token')
  final String accessToken;
  @JsonKey(name: 'refresh_token')
  final String refreshToken;
  final int expiresIn;
  final String? orgId;
  final String? slug;
  final String? role;
  final String? workspaceUrl;

  TokenPair({
    required this.accessToken,
    required this.refreshToken,
    required this.expiresIn,
    this.orgId,
    this.slug,
    this.role,
    this.workspaceUrl,
  });

  factory TokenPair.fromJson(Map<String, dynamic> json) =>
      _$TokenPairFromJson(json);
}

@JsonSerializable()
class LoginMfaRequired {
  final String status; // "mfa_required"
  @JsonKey(name: 'mfa_token')
  final String mfaToken;

  LoginMfaRequired({required this.status, required this.mfaToken});
  factory LoginMfaRequired.fromJson(Map<String, dynamic> json) =>
      _$LoginMfaRequiredFromJson(json);
}

@JsonSerializable()
class OrgMembership {
  final String orgId;
  final String orgName;
  final String slug;
  final String role;
  final String? workspaceUrl;

  OrgMembership({
    required this.orgId,
    required this.orgName,
    required this.slug,
    required this.role,
    this.workspaceUrl,
  });

  factory OrgMembership.fromJson(Map<String, dynamic> json) =>
      _$OrgMembershipFromJson(json);
}

@JsonSerializable()
class LoginOrgSelection {
  final String status; // "org_selection_required"
  @JsonKey(name: 'login_session')
  final String loginSession;
  final List<OrgMembership> memberships;

  LoginOrgSelection({
    required this.status,
    required this.loginSession,
    required this.memberships,
  });

  factory LoginOrgSelection.fromJson(Map<String, dynamic> json) =>
      _$LoginOrgSelectionFromJson(json);
}

@JsonSerializable()
class AuthSession {
  final String id;
  final String? ipAddress;
  final String? userAgent;
  final String createdAt;
  final String expiresAt;
  final bool isCurrent;

  AuthSession({
    required this.id,
    this.ipAddress,
    this.userAgent,
    required this.createdAt,
    required this.expiresAt,
    this.isCurrent = false,
  });

  factory AuthSession.fromJson(Map<String, dynamic> json) =>
      _$AuthSessionFromJson(json);
}
```

---

## 3. API service

```dart
// lib/features/auth/data/auth_api.dart
class AuthApi {
  AuthApi(this._client);
  final ApiClient _client;

  Future<dynamic> login(LoginRequest req) => _client.post(
        '/auth/login',
        body: req.toJson(),
        parser: (json) => json,
      );

  Future<TokenPair> selectOrg({
    required String loginSession,
    required String orgId,
  }) =>
      _client.post(
        '/auth/login/select-org',
        body: {'login_session': loginSession, 'orgId': orgId},
        parser: (json) => TokenPair.fromJson(json as Map<String, dynamic>),
      );

  Future<TokenPair> refresh(String refreshToken) => _client.post(
        '/auth/refresh',
        body: {'refresh_token': refreshToken},
        parser: (json) => TokenPair.fromJson(json as Map<String, dynamic>),
      );

  Future<List<OrgMembership>> memberships() => _client.get(
        '/auth/memberships',
        parser: (json) => (json['memberships'] as List)
            .map((e) => OrgMembership.fromJson(e as Map<String, dynamic>))
            .toList(),
      );

  Future<TokenPair> switchOrg(String orgId, {String? refreshToken}) =>
      _client.post(
        '/auth/switch-org',
        body: {
          'orgId': orgId,
          if (refreshToken != null) 'refresh_token': refreshToken,
        },
        parser: (json) => TokenPair.fromJson(json as Map<String, dynamic>),
      );

  Future<List<AuthSession>> sessions({String? currentSessionId}) =>
      _client.get(
        '/auth/sessions',
        query: currentSessionId != null
            ? {'currentSessionId': currentSessionId}
            : null,
        parser: (json) => (json as List)
            .map((e) => AuthSession.fromJson(e as Map<String, dynamic>))
            .toList(),
      );

  Future<void> logout() => _client.post(
        '/auth/logout',
        body: {},
        parser: (_) => null,
      );
}
```

---

## 4. Endpoints — request / response

### POST `/auth/login`

**Request:**

```json
{
  "email": "ahmed@acme.com",
  "password": "SecurePass123",
  "workspaceSlug": "acme-inc",
  "device_info": {
    "platform": "android",
    "deviceId": "device-uuid",
    "appVersion": "1.0.0"
  }
}
```

**Response A — success:**

```json
{
  "success": true,
  "data": {
    "access_token": "eyJhbG...",
    "refresh_token": "eyJhbG...",
    "expiresIn": 900,
    "orgId": "550e8400-e29b-41d4-a716-446655440000",
    "slug": "acme-inc",
    "role": "employee",
    "workspaceUrl": "https://acme-inc.taskio.digital"
  }
}
```

**Response B — MFA required:**

```json
{
  "success": true,
  "data": {
    "status": "mfa_required",
    "mfa_token": "mfa_temp_token_abc"
  }
}
```

**Response C — org selection:**

```json
{
  "success": true,
  "data": {
    "status": "org_selection_required",
    "login_session": "ls_abc123",
    "memberships": [
      {
        "orgId": "uuid-1",
        "orgName": "Acme Inc",
        "slug": "acme-inc",
        "role": "employee",
        "workspaceUrl": "https://acme-inc.taskio.digital"
      }
    ]
  }
}
```

### POST `/auth/mfa/challenge`

**Request:**

```json
{
  "mfa_token": "mfa_temp_token_abc",
  "code": "123456",
  "orgId": "550e8400-e29b-41d4-a716-446655440000"
}
```

**Response:** Same as login success (`TokenPair`).

### POST `/auth/refresh`

**Request:**

```json
{ "refresh_token": "eyJhbG..." }
```

**Response:**

```json
{
  "success": true,
  "data": {
    "access_token": "eyJnew...",
    "refresh_token": "eyJnew...",
    "expiresIn": 900
  }
}
```

### GET `/auth/memberships`

**Response:**

```json
{
  "success": true,
  "data": {
    "memberships": [
      {
        "orgId": "uuid",
        "orgName": "Acme Inc",
        "slug": "acme-inc",
        "role": "employee",
        "userId": "membership-uuid",
        "authUserId": "auth-uuid",
        "status": "active",
        "orgIsActive": true,
        "workspaceUrl": "https://acme-inc.taskio.digital"
      }
    ]
  }
}
```

### GET `/auth/sessions`

**Response:**

```json
{
  "success": true,
  "data": [
    {
      "id": "session-uuid",
      "ipAddress": "192.168.1.1",
      "userAgent": "Flutter/3.0 Android",
      "createdAt": "2026-07-09T10:00:00.000Z",
      "expiresAt": "2026-07-16T10:00:00.000Z",
      "isCurrent": true
    }
  ]
}
```

---

## 5. Error codes

| Code | HTTP | UI action |
|------|------|-----------|
| `UNAUTHORIZED` | 401 | Wrong email/password |
| `ACCOUNT_SUSPENDED` | 403 | Show contact admin |
| `NO_ORG_ACCESS` | 403 | No active org memberships |
| `TOKEN_EXPIRED` | 401 | MFA code expired |
| `RATE_LIMIT_EXCEEDED` | 429 | Disable button 15 min |

---

## 6. State management

```dart
// LoginNotifier with Riverpod
// 1. Call login API
// 2. Parse response type (TokenPair | MfaRequired | OrgSelection)
// 3. Save tokens on success
// 4. Navigate accordingly
```

**Headers for mobile org scoping:**

```dart
options.headers['X-Workspace-Slug'] = workspaceSlug;
```
