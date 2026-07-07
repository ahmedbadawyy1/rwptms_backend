# Wildcard DNS & TLS Setup — taskio.digital

One-time infrastructure task. All workspace subdomain URLs (`str.taskio.digital`, `acme.taskio.digital`, etc.) become live automatically after this setup.

---

## 1. GoDaddy DNS Records

Log in to GoDaddy → Manage DNS for `taskio.digital` and add these records:

| Type | Name | Value | TTL |
|------|------|-------|-----|
| A | `@` | `YOUR_SERVER_IP` | 600 |
| A | `portal` | `YOUR_SERVER_IP` | 600 |
| A | `login` | `YOUR_SERVER_IP` | 600 |
| A | `api` | `YOUR_SERVER_IP` | 600 |
| A | `ws` | `YOUR_SERVER_IP` | 600 |
| A | `rtc` | `YOUR_SERVER_IP` | 600 |
| **A** | **`*`** | **`YOUR_SERVER_IP`** | **600** |

The wildcard `*` record is the only DNS change needed per new organisation — every new `slug.taskio.digital` resolves to your server automatically.

---

## 2. Wildcard TLS Certificate (Let's Encrypt / Certbot)

DNS challenge is required for wildcard certs (HTTP challenge cannot verify `*.taskio.digital`).

### Option A — Certbot with GoDaddy DNS plugin

```bash
pip install certbot certbot-dns-godaddy

certbot certonly \
  --dns-godaddy \
  --dns-godaddy-credentials ~/.secrets/certbot/godaddy.ini \
  -d taskio.digital \
  -d "*.taskio.digital"
```

`~/.secrets/certbot/godaddy.ini`:

```ini
dns_godaddy_secret = YOUR_GODADDY_API_SECRET
dns_godaddy_key    = YOUR_GODADDY_API_KEY
```

Get API credentials at https://developer.godaddy.com/keys

### Option B — Cloudflare proxy (recommended for simplicity)

1. Transfer DNS management to Cloudflare (free).
2. Enable Cloudflare proxy for `*.taskio.digital`.
3. In Cloudflare → SSL/TLS → Full (Strict): Cloudflare issues and renews the wildcard cert automatically.
4. No certbot needed.

---

## 3. Nginx Configuration

Add to `/etc/nginx/sites-available/taskio.digital`:

```nginx
server {
    listen 443 ssl;
    server_name taskio.digital portal.taskio.digital *.taskio.digital;

    ssl_certificate     /etc/letsencrypt/live/taskio.digital/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/taskio.digital/privkey.pem;

    # Extract workspace slug from subdomain (e.g. str from str.taskio.digital)
    # Gateway reads X-Workspace-Slug header for tenant resolution
    set $workspace_slug "";
    if ($host ~* ^([a-z0-9-]+)\.taskio\.digital$) {
        set $workspace_slug $1;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;  # gateway port
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Workspace-Slug $workspace_slug;
    }
}

server {
    listen 80;
    server_name taskio.digital portal.taskio.digital *.taskio.digital;
    return 301 https://$host$request_uri;
}
```

---

## 4. TenantResolver Middleware (gateway)

The gateway reads the `X-Workspace-Slug` header (set by Nginx) or parses the `Host` header directly to resolve the org:

```
Host: str.taskio.digital  →  slug = "str"  →  orgId = lookup in user-svc
Host: login.taskio.digital  →  no slug (central multi-org login portal)
Host: portal.taskio.digital  →  no slug (marketing / signup)
```

The `organizations.slug` column (already in `user-svc`) is the lookup key. Unique index ensures no collisions.

---

## 5. CORS Update

Add to `gateway` config (`.env.production`):

```
CORS_ORIGINS=https://portal.taskio.digital,https://login.taskio.digital,https://*.taskio.digital
```

---

## 6. Signup Redirect Flow

After `POST /v1/auth/register` succeeds:

1. Backend returns `{ orgId, slug, workspaceUrl: "https://str.taskio.digital" }`.
2. Frontend redirects the browser to `https://str.taskio.digital`.
3. No GoDaddy change needed — wildcard DNS already covers `str.taskio.digital`.

---

## 7. Enterprise Custom Domain (Optional)

For customers who want `portal.str-corp.com` instead of `str.taskio.digital`:

1. Customer adds `CNAME portal.str-corp.com → str.taskio.digital` in their DNS.
2. Super-admin sets `organizations.custom_domain = "portal.str-corp.com"`.
3. Nginx `server_name` must include the custom domain, or use `server_name ~^(?<subdomain>.+)\.taskio\.digital$|(?<custom_domain>.*)$` with a map.
4. Let's Encrypt issues a separate cert via HTTP challenge for the custom domain.

---

## 8. Cost Summary

| Item | Cost |
|------|------|
| `taskio.digital` domain | Already purchased on GoDaddy |
| Wildcard DNS record (`*`) | Free |
| All workspace subdomains | Free and automatic |
| Wildcard TLS cert (Let's Encrypt) | Free |
| Cloudflare proxy (optional) | Free tier sufficient |
