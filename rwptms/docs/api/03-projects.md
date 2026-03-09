# Projects API — Request & Response Models

Base path: **`/v1/projects`**. **Auth:** Bearer required.

---

## POST /v1/projects

**Request body:** `CreateProjectRequest`

```ts
{
  name: string;
  description?: string;
  startDate?: string;
  targetDate?: string;
  teamIds?: string[];
  color?: string;
  estimatedHours?: number;
}
```

**Response:** `IApiResponse<Project>`

---

## GET /v1/projects

**Query:** `PaginationQuery & { search?: string; status?: string }`

**Response:** `IApiResponse<Project[]>` with `meta: IPaginationMeta`

---

## GET /v1/projects/:id

**Response:** `IApiResponse<Project>`

---

## PATCH /v1/projects/:id

**Request body:** `UpdateProjectRequest`

```ts
{
  name?: string;
  description?: string;
  startDate?: string;
  targetDate?: string;
  status?: string;
  teamIds?: string[];
  color?: string;
  estimatedHours?: number;
}
```

**Response:** `IApiResponse<Project>`

---

## GET /v1/projects/:id/members

**Query:** `PaginationQuery`

**Response:** `IApiResponse<ProjectMember[]>` with `meta`

---

## POST /v1/projects/:id/members

**Request body:** `AddMemberRequest`

```ts
{ userId: string; role?: string }
```

**Response:** `IApiResponse<ProjectMember>`

---

## DELETE /v1/projects/:id/members/:userId

**Response:** `IApiResponse<{ deleted: boolean }>`

---

## GET /v1/projects/:id/kanban

**Response:** `IApiResponse<{ columns: KanbanColumn[]; tasksByColumn: Record<string, Task[]> }>`

---

## POST /v1/projects/:id/columns

**Request body:** `CreateColumnRequest`

```ts
{ name: string; order?: number }
```

**Response:** `IApiResponse<KanbanColumn>`

---

## PATCH /v1/projects/:id/columns/:columnId

**Request body:** `UpdateColumnRequest`

```ts
{ name?: string; order?: number }
```

**Response:** `IApiResponse<KanbanColumn>`

---

## PUT /v1/projects/:id/columns/reorder

**Request body:** `ReorderColumnsRequest`

```ts
{ columnIds: string[] }  // ordered list of column IDs
```

**Response:** `IApiResponse<KanbanColumn[]>`

---

## DELETE /v1/projects/:id/columns/:columnId

**Response:** `IApiResponse<{ deleted: boolean }>`
