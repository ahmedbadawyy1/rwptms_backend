# Flutter Mobile — Shared Setup

Shared infrastructure every feature module uses: API client, auth token lifecycle, error handling, and navigation shell.

---

## 1. API client

```dart
// lib/core/api/api_response.dart
class ApiResponse<T> {
  final bool success;
  final T data;
  final PaginationMeta? meta;
  final String? requestId;

  ApiResponse({
    required this.success,
    required this.data,
    this.meta,
    this.requestId,
  });

  factory ApiResponse.fromJson(
    Map<String, dynamic> json,
    T Function(Object? json) fromJsonT,
  ) {
    return ApiResponse(
      success: json['success'] as bool? ?? true,
      data: fromJsonT(json['data']),
      meta: json['meta'] != null
          ? PaginationMeta.fromJson(json['meta'] as Map<String, dynamic>)
          : null,
      requestId: json['request_id'] as String?,
    );
  }
}

class PaginationMeta {
  final int page;
  final int limit;
  final int total;
  final int totalPages;
  final bool hasNext;
  final bool hasPrev;

  PaginationMeta({
    required this.page,
    required this.limit,
    required this.total,
    required this.totalPages,
    this.hasNext = false,
    this.hasPrev = false,
  });

  factory PaginationMeta.fromJson(Map<String, dynamic> json) => PaginationMeta(
        page: json['page'] as int? ?? 1,
        limit: json['limit'] as int? ?? 25,
        total: json['total'] as int? ?? 0,
        totalPages: json['totalPages'] as int? ?? 0,
        hasNext: json['hasNext'] as bool? ?? false,
        hasPrev: json['hasPrev'] as bool? ?? false,
      );
}

class ApiException implements Exception {
  final String code;
  final String message;
  final int? statusCode;
  final Map<String, dynamic>? details;
  final String? feature;
  final String? upgradeUrl;

  ApiException({
    required this.code,
    required this.message,
    this.statusCode,
    this.details,
    this.feature,
    this.upgradeUrl,
  });

  factory ApiException.fromDio(DioException e) {
    final body = e.response?.data;
    if (body is Map && body['error'] is Map) {
      final err = body['error'] as Map<String, dynamic>;
      return ApiException(
        code: err['code'] as String? ?? 'UNKNOWN',
        message: err['message'] as String? ?? 'Request failed',
        statusCode: e.response?.statusCode,
        details: err['details'] as Map<String, dynamic>?,
        feature: err['feature'] as String?,
        upgradeUrl: err['upgradeUrl'] as String?,
      );
    }
    return ApiException(
      code: 'NETWORK_ERROR',
      message: e.message ?? 'Network error',
      statusCode: e.response?.statusCode,
    );
  }
}
```

```dart
// lib/core/api/api_client.dart
class ApiClient {
  ApiClient({
    required String baseUrl,
    required TokenStorage tokenStorage,
  })  : _tokenStorage = tokenStorage,
        _dio = Dio(BaseOptions(
          baseUrl: baseUrl,
          connectTimeout: const Duration(seconds: 15),
          receiveTimeout: const Duration(seconds: 30),
          headers: {'Content-Type': 'application/json'},
        )) {
    _dio.interceptors.add(InterceptorsWrapper(
      onRequest: (options, handler) async {
        final token = await _tokenStorage.getAccessToken();
        if (token != null) {
          options.headers['Authorization'] = 'Bearer $token';
        }
        handler.next(options);
      },
      onError: (error, handler) async {
        if (error.response?.statusCode == 401) {
          final refreshed = await _tryRefresh();
          if (refreshed) {
            final opts = error.requestOptions;
            opts.headers['Authorization'] =
                'Bearer ${await _tokenStorage.getAccessToken()}';
            handler.resolve(await _dio.fetch(opts));
            return;
          }
        }
        handler.next(error);
      },
    ));
  }

  final Dio _dio;
  final TokenStorage _tokenStorage;

  Future<T> get<T>(
    String path, {
    Map<String, dynamic>? query,
    required T Function(dynamic json) parser,
  }) async {
    try {
      final res = await _dio.get(path, queryParameters: query);
      return ApiResponse.fromJson(res.data, parser).data;
    } on DioException catch (e) {
      throw ApiException.fromDio(e);
    }
  }

  Future<T> post<T>(
    String path, {
    Object? body,
    required T Function(dynamic json) parser,
  }) async {
    try {
      final res = await _dio.post(path, data: body);
      return ApiResponse.fromJson(res.data, parser).data;
    } on DioException catch (e) {
      throw ApiException.fromDio(e);
    }
  }

  // patch, put, delete — same pattern
}
```

---

## 2. Token storage

```dart
// lib/core/api/token_storage.dart
class TokenStorage {
  final _storage = const FlutterSecureStorage();

  static const _accessKey = 'access_token';
  static const _refreshKey = 'refresh_token';

  Future<void> saveTokens({
    required String accessToken,
    required String refreshToken,
  }) async {
    await _storage.write(key: _accessKey, value: accessToken);
    await _storage.write(key: _refreshKey, value: refreshToken);
  }

  Future<String?> getAccessToken() => _storage.read(key: _accessKey);
  Future<String?> getRefreshToken() => _storage.read(key: _refreshKey);

  Future<void> clear() async {
    await _storage.delete(key: _accessKey);
    await _storage.delete(key: _refreshKey);
  }
}
```

**Refresh flow:**

```http
POST /v1/auth/refresh
{ "refresh_token": "<stored_refresh_token>" }
```

Response `data`:

```json
{
  "access_token": "eyJ...",
  "refresh_token": "eyJ...",
  "expiresIn": 900
}
```

---

## 3. Login state machine

```
POST /auth/login
  ├─ status == "mfa_required"     → MfaChallengeScreen
  ├─ status == "org_selection_required" → OrgPickerScreen
  └─ else                         → save tokens → HomeShell
```

On 401 `TOKEN_EXPIRED` → auto-refresh via interceptor → retry once.

---

## 4. App shell (Material 3)

Modern bottom navigation with 5 tabs:

```
┌─────────────────────────────────────┐
│  AppBar (org name, avatar, bell)    │
├─────────────────────────────────────┤
│                                     │
│           Feature content           │
│                                     │
├─────────────────────────────────────┤
│ 🏠 Home │ ✓ Tasks │ ⏱ Time │ 💬 Chat │ ⋯ More │
└─────────────────────────────────────┘
```

**Theme tokens:**

```dart
// lib/core/theme/app_theme.dart
ThemeData buildAppTheme(Brightness brightness) {
  final colorScheme = ColorScheme.fromSeed(
    seedColor: const Color(0xFF4F46E5), // indigo
    brightness: brightness,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: colorScheme,
    cardTheme: CardTheme(
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: colorScheme.outlineVariant),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
    ),
  );
}
```

**Reusable widgets:**

| Widget | Use |
|--------|-----|
| `AppScaffold` | Safe area + pull-to-refresh wrapper |
| `AsyncStateView` | Loading / error / empty states |
| `UserAvatar` | Circle avatar from `/users/:id/avatar` |
| `PriorityChip` | Task priority badge |
| `StatusBadge` | Colored status pill |
| `EntitlementGate` | Hide feature when 403 `FEATURE_NOT_AVAILABLE` |

---

## 5. Error UX

| Code | Mobile action |
|------|---------------|
| `UNAUTHORIZED` / `TOKEN_EXPIRED` | Refresh or redirect to login |
| `FORBIDDEN` | SnackBar "You don't have permission" |
| `FEATURE_NOT_AVAILABLE` | Upgrade dialog with `upgradeUrl` |
| `SEAT_LIMIT_REACHED` | Show billing contact message |
| `VALIDATION_ERROR` | Inline field errors from `details` |
| `RATE_LIMIT_EXCEEDED` | "Too many attempts, try later" |

---

## 6. Device info on login

Send on every login for session management:

```dart
final deviceInfo = {
  'platform': Platform.isIOS ? 'ios' : 'android',
  'deviceId': await getDeviceId(),
  'appVersion': packageInfo.version,
};
```

```http
POST /v1/auth/login
{
  "email": "user@company.com",
  "password": "********",
  "device_info": { "platform": "android", "deviceId": "abc", "appVersion": "1.0.0" }
}
```

---

## 7. Feature entitlements

Cache from `GET /auth/me` → `organization.plan` and feature flags. Gate UI before calling APIs:

| Feature key | Module |
|-------------|--------|
| `core.pm` | Tasks, Projects |
| `core.chat` | Channels, Messages |
| `collab.voice` | Voice rooms |
| `collab.meetings` | Meetings |
| `hr.attendance` | Check-in/out |
| `hr.leave` | Leave requests |
| `monitor.agent` | Activity tracking |
| `workspace.notion` | Notion docs |
| `reports.productivity` | Dashboard |

When API returns `403` with `error.feature`, show upgrade sheet.
