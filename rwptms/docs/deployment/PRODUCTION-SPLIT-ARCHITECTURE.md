# Production split architecture (multi-VM)

This document describes a **professional** production layout for RWPTMS: **how many VMs** to use, **what runs on each**, suggested **hardware**, and how it maps to the services defined in `docker-compose.prod.yml` at the repository root.

For a **single Ubuntu server** with everything on one host, see [ubuntu-production.md](./ubuntu-production.md).

---

## 1. How many VMs?

| Deployment style | VM count (typical) | When to use |
|------------------|-------------------|-------------|
| **All-in-one** | **1** server (+ CDN for frontend) | Smaller teams, moderate traffic, simpler ops. |
| **Split (recommended for scale)** | **4–6** compute VMs (+ CDN for frontend) | Isolate databases, objects, and realtime media; easier scaling and incident containment. |
| **Split + HA** | **6+** (duplicate app tier, DB replication, etc.) | Strict availability targets and higher concurrency. |

**Frontend** is usually **not** a long-lived VM: static assets on a **CDN** (or object storage + CDN). Count it as **zero app servers** for the SPA itself.

### Minimum split (professional baseline)

| # | Role | Count |
|---|------|-------|
| 1 | Load balancer / TLS termination | **1** (or use a **managed** cloud load balancer) |
| 2 | Application layer (APIs, message bus, cache) | **1** (scale to **2+** for horizontal scaling) |
| 3 | Data layer (PostgreSQL) | **1** (add replica VMs later for HA) |
| 4 | Object storage (MinIO) or use **managed S3** | **0–1** VM if self-hosting MinIO |
| 5 | LiveKit (voice/video WebRTC) | **1** |
| 6 | Frontend | **0** VMs (CDN) |

**Typical total: 4–5 VMs** (LB + app + DB + objects + LiveKit), or **4 VMs** if objects are **cloud S3** and the load balancer is managed (no dedicated LB VM).

---

## 2. High-level architecture

```mermaid
flowchart TB
  subgraph internet[Internet]
    Users[Users browsers and desktop agents]
  end

  subgraph edge[Edge]
    CDN[CDN static frontend]
    LB[Load balancer TLS]
  end

  subgraph vm_app[VM App layer]
    GW[gateway]
    WSG[ws-gateway]
    MS[Nest microservices]
    NATS[NATS JetStream]
    REDIS[Redis]
  end

  subgraph vm_db[VM Data layer]
    PG[(PostgreSQL x11)]
  end

  subgraph vm_obj[VM or cloud Objects]
    OBJ[MinIO or S3-compatible API]
  end

  subgraph vm_rtc[VM LiveKit]
    LK[LiveKit server]
  end

  Users --> CDN
  Users --> LB
  LB --> GW
  LB --> WSG
  LB --> LK
  GW --> NATS
  WSG --> NATS
  MS --> NATS
  MS --> REDIS
  MS --> PG
  MS --> OBJ
  MS --> LK
  LK -->|webhook HTTP| MS
```

**Traffic flow**

- Browsers and agents hit **TLS** on the load balancer, then **gateway** (HTTP API) and **ws-gateway** (WebSockets).
- **LiveKit** is reached directly for **WebRTC signaling** (`wss://`) and **UDP** media; clients use URLs returned by the API (see `LIVEKIT_WS_URL`).
- Microservices communicate over **NATS**; **Redis** is used for caching and related features; **eleven** PostgreSQL databases back domain services; **MinIO** (or cloud storage) holds screenshots and files.

---

## 3. Component inventory (maps to `docker-compose.prod.yml`)

These are the **runtime components** to place across VMs (same images and env patterns as production compose).

| Component | Type |
|-----------|------|
| `gateway` | NestJS HTTP API |
| `ws-gateway` | NestJS WebSocket gateway |
| `auth-svc`, `user-svc`, `project-svc`, `task-svc`, `time-svc`, `agent-svc`, `screenshot-svc`, `report-svc`, `notif-svc`, `admin-svc`, `comm-svc` | NestJS microservices |
| `nats` | NATS 2.x with JetStream |
| `redis` | Redis 7 |
| `postgres-auth`, `postgres-users`, `postgres-projects`, `postgres-tasks`, `postgres-time`, `postgres-agent`, `postgres-screenshots`, `postgres-reports`, `postgres-notif`, `postgres-admin`, `postgres-comm` | PostgreSQL 16 (one database per service) |
| `minio` | S3-compatible object storage (optional if using cloud object storage) |
| `livekit` | LiveKit server (WebRTC SFU) |

---

## 4. Per-VM specification and software

The following tables assume **Linux** (e.g. Ubuntu LTS) on each machine, **Docker Engine** and **Docker Compose**, or an orchestrator (**Kubernetes**, **Nomad**, etc.) with equivalent networking and volumes.

### 4.1 VM: Load balancer and TLS

| Item | Detail |
|------|--------|
| **Purpose** | Terminate HTTPS, route HTTP to **gateway**, WebSockets to **ws-gateway**, optional path-based routing to **LiveKit** or separate hostnames (`api.`, `ws.`, `rtc.`). |
| **Suggested size** | **1–2 vCPU**, **2–4 GB RAM** (light if only proxying). |
| **Software** | **Nginx**, **Caddy**, or **Traefik**; TLS certificates (Let’s Encrypt or ACM on cloud LB). |
| **Does not run** | NestJS application code (unless you colocate a tiny proxy on the app VM instead). |

### 4.2 VM: Application layer

| Item | Detail |
|------|--------|
| **Purpose** | All **stateless-ish** backend processes: gateways, microservices, **NATS**, **Redis**. |
| **Suggested size** | **8–16 vCPU**, **32–64 GB RAM** (raise with load testing). |
| **Software** | **Docker** + **Compose** (or k8s); deploy images built from the repo `Dockerfile`; shared **private network** to DB, MinIO, LiveKit. |
| **Containers / services** | `gateway`, `ws-gateway`, `auth-svc`, `user-svc`, `project-svc`, `task-svc`, `time-svc`, `agent-svc`, `screenshot-svc`, `report-svc`, `notif-svc`, `admin-svc`, `comm-svc`, `nats`, `redis`. |
| **Scaling** | Add **second app VM** with duplicated gateways and services behind the load balancer; keep **one NATS cluster** and **one Redis** (or move to Redis HA) per design. |

**Why this size:** Many Node.js processes plus NATS and Redis consume RAM; CPU scales with concurrent HTTP, WebSocket, and NATS traffic.

### 4.3 VM: Data layer (PostgreSQL)

| Item | Detail |
|------|--------|
| **Purpose** | Host **eleven** PostgreSQL instances (or consolidate later with strong isolation—your codebase today assumes separate DBs). |
| **Suggested size** | **16–32 vCPU**, **64–128 GB RAM**, **fast NVMe** volumes per data directory. |
| **Software** | **Docker** with `postgres:16-alpine` per instance, or **managed PostgreSQL** (fewer VMs, provider operates HA). |
| **Containers** | `postgres-auth`, `postgres-users`, `postgres-projects`, `postgres-tasks`, `postgres-time`, `postgres-agent`, `postgres-screenshots`, `postgres-reports`, `postgres-notif`, `postgres-admin`, `postgres-comm`. |

**Why this size:** Each Postgres uses buffers and connections; eleven instances together need substantial RAM and good disk IOPS. Isolating DB from app and LiveKit avoids I/O contention.

### 4.4 VM: Object storage (optional if using cloud S3)

| Item | Detail |
|------|--------|
| **Purpose** | **MinIO** for screenshots, exports, and S3-compatible APIs used by gateway and services. |
| **Suggested size** | **8+ vCPU**, **16–32 GB RAM**, **large SSD** sized to **stored data + growth** and **egress** patterns. |
| **Software** | **Docker** running `minio/minio` with persistent volume; restrict API to **private network**; public reads via signed URLs or gateway. |
| **Alternative** | **No VM**: use **AWS S3**, **Google Cloud Storage**, or **Azure Blob** and configure application environment variables accordingly. |

### 4.5 VM: LiveKit (realtime media)

| Item | Detail |
|------|--------|
| **Purpose** | WebRTC SFU for voice/video; separate from DB to protect latency and disk. |
| **Suggested size** | **4–8+ vCPU**, **8–16 GB RAM**, **≥1 Gbps** network; **UDP** port range open (see `.env.production.example` and `LIVEKIT_RTC_*`). |
| **Software** | **Docker** `livekit/livekit-server` with generated config; **`LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET`** aligned with `comm-svc`; **`LIVEKIT_USE_EXTERNAL_IP`** for public deployments. |
| **Network** | Publish signaling (e.g. **7880/tcp**) and **RTC UDP range**; clients use **`LIVEKIT_WS_URL`** (`wss://` in production). |

**Why dedicated:** WebRTC is CPU- and bandwidth-sensitive; mixing with eleven Postgres instances on one disk is risky under load.

### 4.6 Frontend: CDN (not a traditional VM)

| Item | Detail |
|------|--------|
| **Purpose** | Serve the SPA **static build** (HTML, JS, CSS, assets). |
| **Infrastructure** | **Cloudflare**, **AWS CloudFront + S3**, **Azure CDN**, **Google Cloud CDN**, or similar. |
| **Software on edge** | None you manage; upload build artifacts from CI. |

---

## 5. Environment and connectivity checklist

- **Private networking** between app VM and DB, MinIO, LiveKit (VPC subnets, security groups, firewall).
- **Secrets**: database passwords, `LIVEKIT_*`, MinIO keys, JWT secrets—use a secret manager in production.
- **`LIVEKIT_WS_URL`**: must be a **browser-reachable** URL (typically `wss://rtc.example.com`), not a Docker-internal hostname.
- **`LIVEKIT_HTTP_URL`**: internal URL from **comm-svc** to LiveKit HTTP API (e.g. `http://livekit.internal:7880`).
- **Webhooks**: LiveKit → `comm-svc` `/livekit/webhook` must be reachable from the LiveKit VM.
- **CORS / WS origins**: match your real frontend and API URLs (see [ubuntu-production.md](./ubuntu-production.md)).

---

## 6. Sizing summary table

| VM role | vCPU | RAM | Notes |
|---------|------|-----|--------|
| Load balancer | 1–2 | 2–4 GB | Or managed LB |
| App (gateways + services + NATS + Redis) | 8–16 | 32–64 GB | Add VMs to scale out |
| Data (11× Postgres) | 16–32 | 64–128 GB | NVMe; consider managed DB |
| Objects (MinIO) | 8+ | 16–32 GB | Disk size driven by data; or use cloud S3 |
| LiveKit | 4–8+ | 8–16 GB | Scale with concurrent video participants |
| Frontend | — | — | CDN only |

User counts (e.g. “4000 users”) must be translated into **concurrent sessions**, **requests per second**, and **LiveKit participants**; validate with **load tests** before finalizing hardware.

---

## 7. Related documentation

- [ubuntu-production.md](./ubuntu-production.md) — single-server Docker Compose, firewall, LiveKit env vars.
- [../api/25-communication-system.md](../api/25-communication-system.md) — LiveKit and voice integration.
- Repository root `docker-compose.prod.yml` — authoritative list of services and dependencies.
