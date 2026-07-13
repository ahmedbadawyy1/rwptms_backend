# notion-svc — Flutter Mobile Integration

Workspace docs: pages, blocks, todo lists, kanban views, comments, and sharing.

**Gateway prefix:** `/v1/notion`  
**Entitlement:** `workspace.notion`  
**Auth:** Bearer JWT

---

## 1. Mobile screens

| Screen | Route | APIs |
|--------|-------|------|
| `NotionSidebarScreen` | `/notion` | `GET /notion/pages` |
| `NotionPageScreen` | `/notion/:id` | `GET /notion/pages/:id` |
| `NotionKanbanScreen` | `/notion/:id/kanban` | `GET /notion/pages/:id/kanban` |
| `NotionEditorScreen` | inline | blocks CRUD |
| `SharePageSheet` | bottom sheet | share link endpoints |

### UI widgets

**NotionSidebarScreen (tree):**

```
┌─────────────────────────────────────┐
│ Workspace                     ＋    │
├─────────────────────────────────────┤
│ 📁 Projects                         │
│   📄 Mobile spec                    │
│   ☑ Sprint todos                    │
│ 📄 Meeting notes                    │
└─────────────────────────────────────┘
```

**NotionPageScreen (block editor):**

```
┌─────────────────────────────────────┐
│ ← Mobile spec                  ⋮    │
├─────────────────────────────────────┤
│ # Overview                          │
│ Paragraph text...                   │
│ ☐ Ship auth flow                    │
│ ☐ Kanban polish                     │
│ ─────────────────                   │
│ [ + Add block ]                     │
└─────────────────────────────────────┘
```

**Widgets:**

| Widget | Description |
|--------|-------------|
| `PageTreeTile` | Icon by `pageKind`, title, indent by depth |
| `BlockRenderer` | Switch on `type` → paragraph, heading, todo, etc. |
| `TodoBlockTile` | Checkbox + text + due date chip |
| `NotionKanbanColumn` | Todo items grouped by status |
| `BlockToolbar` | Insert heading, todo, image, divider |
| `CommentThread` | Nested comments with replies |
| `ShareLinkCard` | Copy `shareUrl`, toggle enabled |

---

## 2. Dart models

```dart
enum NotionPageKind { folder, page, todoList, note, doc }

enum NotionBlockType {
  paragraph,
  heading1,
  heading2,
  heading3,
  todo,
  bulletedListItem,
  numberedListItem,
  quote,
  code,
  divider,
  image,
  callout,
  toggle,
}

@JsonSerializable()
class NotionPageSummary {
  final String id;
  final String title;
  final String pageKind;
  final String ownerId;
  final String? parentId;
  final String? icon;
  final int sortOrder;
  final bool isArchived;
  final String createdAt;
  final String updatedAt;

  NotionPageSummary({
    required this.id,
    required this.title,
    required this.pageKind,
    required this.ownerId,
    this.parentId,
    this.icon,
    required this.sortOrder,
    this.isArchived = false,
    required this.createdAt,
    required this.updatedAt,
  });

  factory NotionPageSummary.fromJson(Map<String, dynamic> json) =>
      _$NotionPageSummaryFromJson(json);
}

@JsonSerializable()
class NotionBlockNode {
  final String id;
  final String type;
  final Map<String, dynamic> content;
  final int sortOrder;
  final String? parentBlockId;
  final List<NotionBlockNode> children;

  NotionBlockNode({
    required this.id,
    required this.type,
    required this.content,
    required this.sortOrder,
    this.parentBlockId,
    this.children = const [],
  });

  factory NotionBlockNode.fromJson(Map<String, dynamic> json) =>
      _$NotionBlockNodeFromJson(json);
}

@JsonSerializable()
class NotionPageDetail {
  final Map<String, dynamic> page;
  final List<NotionBlockNode> blocks;
  final List<NotionPageSummary> children;

  NotionPageDetail({
    required this.page,
    required this.blocks,
    this.children = const [],
  });

  factory NotionPageDetail.fromJson(Map<String, dynamic> json) =>
      NotionPageDetail(
        page: json['page'] as Map<String, dynamic>,
        blocks: (json['blocks'] as List)
            .map((e) => NotionBlockNode.fromJson(e as Map<String, dynamic>))
            .toList(),
        children: (json['children'] as List? ?? [])
            .map((e) => NotionPageSummary.fromJson(e as Map<String, dynamic>))
            .toList(),
      );
}

@JsonSerializable()
class CreateNotionPageRequest {
  final String title;
  final String pageKind;
  final String? parentId;
  final String? icon;

  CreateNotionPageRequest({
    required this.title,
    required this.pageKind,
    this.parentId,
    this.icon,
  });

  Map<String, dynamic> toJson() => _$CreateNotionPageRequestToJson(this);
}
```

**Block content by type:**

| type | content fields |
|------|----------------|
| `paragraph` | `{ "text": "..." }` |
| `heading_1` | `{ "text": "..." }` |
| `todo` | `{ "text", "checked", "status", "dueAt", "priority" }` |
| `image` | `{ "url", "caption" }` |
| `callout` | `{ "text", "emoji", "color" }` |

---

## 3. API service

```dart
class NotionApi {
  NotionApi(this._client);
  final ApiClient _client;

  Future<List<NotionPageSummary>> listPages({
    String? parentId,
    String? kind,
  }) =>
      _client.get(
        '/notion/pages',
        query: {
          if (parentId != null) 'parentId': parentId,
          if (kind != null) 'kind': kind,
        },
        parser: (json) => (json as List)
            .map((e) => NotionPageSummary.fromJson(e as Map<String, dynamic>))
            .toList(),
      );

  Future<NotionPageDetail> getPage(String id) => _client.get(
        '/notion/pages/$id',
        parser: (json) => NotionPageDetail.fromJson(json as Map<String, dynamic>),
      );

  Future<NotionPageSummary> createPage(CreateNotionPageRequest req) =>
      _client.post(
        '/notion/pages',
        body: req.toJson(),
        parser: (json) =>
            NotionPageSummary.fromJson(json as Map<String, dynamic>),
      );

  Future<void> batchSaveBlocks(
    String pageId, {
    List<Map<String, dynamic>>? upsert,
    List<String>? delete,
  }) =>
      _client.put(
        '/notion/pages/$pageId/blocks',
        body: {
          if (upsert != null) 'upsert': upsert,
          if (delete != null) 'delete': delete,
        },
        parser: (_) => null,
      );
}
```

---

## 4. Endpoints — request / response

### GET `/notion/pages?parentId=null`

**Response:**

```json
{
  "success": true,
  "data": [
    {
      "id": "page-uuid",
      "title": "Mobile Spec",
      "pageKind": "doc",
      "ownerId": "user-uuid",
      "parentId": null,
      "icon": "📱",
      "sortOrder": 0,
      "isArchived": false,
      "createdAt": "2026-01-01T00:00:00.000Z",
      "updatedAt": "2026-07-09T00:00:00.000Z"
    }
  ]
}
```

### GET `/notion/pages/:id`

**Response:**

```json
{
  "success": true,
  "data": {
    "page": {
      "id": "page-uuid",
      "title": "Mobile Spec",
      "pageKind": "doc",
      "metadata": { "docType": "documentation" },
      "progress": { "total": 5, "completed": 2, "percent": 40 }
    },
    "blocks": [
      {
        "id": "block-uuid",
        "type": "heading_1",
        "content": { "text": "Overview" },
        "sortOrder": 0,
        "parentBlockId": null,
        "children": []
      },
      {
        "id": "block-uuid-2",
        "type": "todo",
        "content": {
          "text": "Ship auth flow",
          "checked": false,
          "status": "todo",
          "dueAt": "2026-07-15",
          "priority": "high"
        },
        "sortOrder": 1,
        "children": []
      }
    ],
    "children": []
  }
}
```

### POST `/notion/pages`

**Request:**

```json
{
  "title": "Sprint Todos",
  "pageKind": "todo_list",
  "parentId": null,
  "icon": "☑"
}
```

### PUT `/notion/pages/:id/blocks` (batch save)

**Request:**

```json
{
  "upsert": [
    {
      "id": "client-generated-uuid",
      "type": "todo",
      "sortOrder": 0,
      "content": {
        "text": "New item",
        "checked": false,
        "status": "todo"
      }
    }
  ],
  "delete": ["old-block-uuid"]
}
```

### GET `/notion/pages/:id/kanban` (todo_list pages)

**Response:**

```json
{
  "success": true,
  "data": {
    "page": { "id": "page-uuid", "title": "Sprint" },
    "columns": [
      {
        "id": "todo",
        "title": "To Do",
        "color": "#94A3B8",
        "tasks": [
          {
            "blockId": "block-uuid",
            "text": "Ship auth",
            "status": "todo",
            "checked": false,
            "dueAt": "2026-07-15",
            "priority": "high",
            "sortOrder": 0
          }
        ]
      }
    ],
    "progress": { "total": 5, "completed": 2, "percent": 40 }
  }
}
```

### POST `/notion/pages/:id/share`

**Request:**

```json
{ "expiresAt": "2026-12-31T23:59:59.000Z" }
```

**Response:**

```json
{
  "success": true,
  "data": {
    "shareToken": "st_abc123",
    "isEnabled": true,
    "expiresAt": "2026-12-31T23:59:59.000Z",
    "shareUrl": "https://app.taskio.digital/public/notion/st_abc123"
  }
}
```

---

## 5. Image upload

```http
POST /notion/pages/:id/images
Content-Type: multipart/form-data
field: file
```

**Response:** `{ "url": "...", "key": "..." }`

Display via `GET /notion/assets/{key}` (public cache, no auth).

---

## 6. Mobile editor UX

- Debounce block saves (500ms) → batch `PUT /blocks`
- Use client-generated UUIDs for new blocks (offline-friendly)
- Todo checkbox: optimistic toggle → upsert block with `checked: true`
- Long-press block → reorder handle or delete
- Read-only mode when collaborator permission is `view`

---

## 7. Enums (JSON values)

```dart
// pageKind: folder | page | todo_list | note | doc
// block type: heading_1 | bulleted_list_item | checklist_item | ...
// collaborator permission: view | comment | edit
```
