# project-svc — API Reference

Gateway paths: **`/v1/projects`**, **`/v1/views`**
Auth: Bearer workspace JWT. Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep doc: [docs/api/03-projects.md](../../api/03-projects.md)

Role legend: **M** = `manager`|`org_admin`

---

## Projects — `/v1/projects`

### GET `/projects`
| **Query** | `page?`, `limit?`, `search?`, `status?`, `teamId?` |
| **Response `data`** | `{ items: Project[], total, page, limit }` |

```typescript
Project: { id, key, name, description?, status, leadUserId?, createdAt, updatedAt }
```

### POST `/projects`  · **M**
| **Body** | `{ name, key?, description?, leadUserId?, teamIds? }` |
| **Response `data`** | Created project |

### POST `/projects/from-template`  · **M**
| **Body** | `{ templateSlug, name, key? }` |
| **Response `data`** | Created project |

### GET `/projects/templates`
| **Response `data`** | `Template[]` — `{ slug, name, description, columns[] }` |

### POST `/projects/teams/members-preview`  · **M**
| **Body** | `{ teamIds: string[] }` |
| **Response `data`** | `{ members: User[] }` |

### GET `/projects/:id`
| **Response `data`** | Project + members + stats |

### PATCH `/projects/:id`  · **M**
| **Body** | Partial project fields |
| **Response `data`** | Updated project |

---

## Sprints

### GET `/projects/:id/sprints`
| **Response `data`** | `Sprint[]` — `{ id, name, status, startDate?, endDate?, goal? }` |

### POST `/projects/:id/sprints`  · **M**
| **Body** | `{ name, startDate?, endDate?, goal? }` |
| **Response `data`** | Created sprint |

### POST `/projects/sprints/:sprintId/start`  · **M** — `{ status: 'active' }`

### POST `/projects/sprints/:sprintId/complete`  · **M**
| **Body** | `{ moveIncompleteTo?: 'backlog'|sprintId }` |
| **Response `data`** | Completed sprint summary |

---

## Board & versions

### GET `/projects/:id/board`
| **Response `data`** | `{ columns: [{ id, name, order, wipLimit? }], swimlanes?, wip? }` |

### PUT `/projects/:id/board`  · **M**
| **Body** | `{ columns[], swimlanes?, wip? }` |
| **Response `data`** | Updated board config |

### GET `/projects/:id/epics`
| **Response `data`** | `Epic[]` |

### GET `/projects/:id/versions`
| **Response `data`** | `Version[]` — `{ id, name, released, releaseDate? }` |

### POST `/projects/:id/versions`  · **M**
| **Body** | `{ name, description?, releaseDate? }` |
| **Response `data`** | Created version |

---

## Members

### GET `/projects/:id/members`
| **Response `data`** | `ProjectMember[]` — `{ userId, role, capabilities[] }` |

### POST `/projects/:id/members`  · **M**
| **Body** | `{ userId, role }` |
| **Response `data`** | Added member |

---

## Dashboard views / widgets — `/v1/views`

### GET `/views/widgets`
| **Response `data`** | `{ layout: Widget[] }` — user's dashboard layout |

### PUT `/views/widgets`
| **Body** | `{ layout: Widget[] }` |
| **Response `data`** | Saved layout |

---

## Frontend

- [../apps/project-svc/customer-portal.md](../apps/project-svc/customer-portal.md)
- Tasks: [task-svc.md](./task-svc.md)
