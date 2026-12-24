# CNC MES as a multi-company service (one Hostinger VPS, next to CellMate)

```
Internet ─► CellMate's Caddy (80/443, HTTPS for every name)
              ├─ chat domain(s)          ─► CellMate
              ├─ mes.example.com         ─┐  /api /socket.io /uploads ─► cnc-api:4000 (network "web")
              └─ *.mes.example.com       ─┘  everything else         ─► /srv/cnc (deploy/web-dist)
cnc-db (Postgres 18, private): cnc_platform (companies, super admins) + cnc_<code> per company
cnc-backup: every night, each database dumped separately + all uploads → deploy/backups/<date>/
```

## How it works

| Who | Where | What |
|---|---|---|
| A new company | `https://mes.example.com/signup` | Registers: company, code, first admin's e-mail + password. Waits for approval. |
| You (super admin) | `https://mes.example.com/platform` | Approve / reject requests, pick modules, user + machine limits, trial / paid period; suspend, re-activate, delete; reset a company admin's password; activity log. |
| Company staff | `https://<code>.mes.example.com` or `https://mes.example.com/login` + company code | Their own workspace. Admin adds employees, roles, machines… |
| Shop-floor tablet | `/t/login` | Company code entered once per tablet, then machine + operator PIN as before. |
| Customers | `/portal/login` | Only if the company has the Customer portal module. |

- **Isolation**: every company has its own database and its own `uploads/<code>/` folder. Live updates, caches and
  AI jobs are separated per company. One company's login, token or file link never works in another.
- **Modules**: a company's users only ever get permissions of the modules it has. Menus, screens, buttons and the
  API all follow. Turning a module off keeps its data and role settings; turning it back on restores them.
- **Trial / period end**: the workspace becomes read-only (sign in and view, no changes) with a banner, until you
  extend "Access until". The last 7 days show a reminder.
- **Limits**: max active users, max machines (`402` with a clear message when full).
- **Suspend**: everyone of that company is signed out at once; nothing is deleted.

## 0. Only CNC MES on the server (standalone — the current setup, mes.cellbe.in)

CNC MES runs with its own HTTPS front door (the `caddy` service, profile `standalone`). Skip §1; do §2 and §3–§7.
Later, when CellMate moves to this server, set `COMPOSE_PROFILES=` (empty), restart, and do §1 so CellMate's
Caddy serves both (pass `CNC_DOMAIN=mes.cellbe.in` to that Caddy).

```bash
# once, as root on a fresh Ubuntu 24.04
apt update && apt -y upgrade
curl -fsSL https://get.docker.com | sh                 # Docker Engine + compose plugin
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp && ufw --force enable
docker network create web
```

## 1. Changes in CellMate (`/opt/cellmate/infra`)

1. `Caddyfile`: put this at the very top (global options), and this as the last line:
   ```
   {
   	on_demand_tls {
   		ask http://cnc-api:4000/api/v1/platform/public/tls-check
   	}
   }
   ...
   import /etc/caddy/sites/*.caddy
   ```
   If the Caddyfile already starts with a `{ … }` block, add the `on_demand_tls` lines inside it.
2. `docker-compose.yml`, in the `caddy` service:
   ```yaml
   volumes:
     - ./sites:/etc/caddy/sites:ro
     - /opt/cnc/deploy/web-dist:/srv/cnc:ro
   networks: [default, web]
   ```
   and at the bottom:
   ```yaml
   networks:
     web:
       external: true
   ```
3. `docker network create web`, then `docker compose up -d caddy`.

## 2. DNS

Two `A` records at your DNS provider, both pointing to the VPS IP:

| Name | Type | Value |
|---|---|---|
| `mes.example.com` | A | VPS IP |
| `*.mes.example.com` | A | VPS IP |

## 3. Code and settings

```bash
sudo mkdir -p /opt/cnc && sudo chown $USER /opt/cnc
git clone <repo-url> /opt/cnc
cd /opt/cnc/deploy
cp .env.example .env && nano .env        # fill in every value
```

## 4. Web build

```bash
cd /opt/cnc
docker build --target web-export --output type=local,dest=deploy/web-dist .
```

## 5. Start, and make yourself super admin

```bash
cd /opt/cnc/deploy
docker compose up -d --build
docker compose logs -f cnc-api                       # "Migrated platform + 0 company database(s)" then "CNC MES API Server"
docker compose exec cnc-api bun run platform admin you@example.com "Your Name"   # prints a password once
```

Sign in at `https://mes.example.com/platform` and change that password (Super admins → Your password).

## 6. Your existing company (today's data on Aiven) becomes the first company

On your PC (Postgres 18 client tools — same major version as Aiven):

```bash
pg_dump "postgres://USER:PASS@HOST:PORT/defaultdb?sslmode=require" -Fc --no-owner --no-acl -f globe.dump
```

Copy `globe.dump` and the folder `apps/api/uploads/` to the server, then:

```bash
cd /opt/cnc/deploy
docker compose exec cnc-db createdb -U cnc cnc_globe
docker compose cp ~/globe.dump cnc-db:/tmp/globe.dump
docker compose exec cnc-db pg_restore -U cnc -d cnc_globe --no-owner --no-acl /tmp/globe.dump
docker compose exec cnc-api bun run platform adopt globe cnc_globe "Globe Overseas" you@example.com
docker compose cp ~/uploads/. cnc-api:/app/apps/api/uploads/
docker compose restart cnc-api
```

`globe` is the company code your staff type from now on (or they open `https://globe.mes.example.com`). Usernames
and passwords stay the same. The old files stay where they are — this one company may open files directly in
`uploads/`; new files go to `uploads/globe/`. Everyone signs in again once (old tokens carry no company).

## 7. Operating it

```bash
# update
cd /opt/cnc && git pull
docker build --target web-export --output type=local,dest=deploy/web-dist .
cd deploy && docker compose up -d --build cnc-api      # migrates every company database at start

docker compose exec cnc-api bun run platform list                       # companies and status
docker compose exec cnc-api bun run platform run <code> src/db/seed.ts  # a script against one company
```

- **Backups**: `deploy/backups/<date>/` holds one `.dump` per database plus `uploads.tar.gz`, kept 14 days. Copy them
  off the server (same S3 bucket as CellMate's off-site backups). Restore one company:
  `pg_restore --clean -U cnc -d cnc_<code> <file>.dump`.
- **A failed company migration** at start is logged (`FAILED: <code>`) and only that company's requests fail; the
  others keep working. Fix and restart.
- **API errors**: expected application 4xx responses are logged as warnings with their status and optional error
  code, without a stack trace or error message. Server errors retain their error details and stack traces.
- **Connections**: each company in use opens up to `DB_POOL_MAX` (5) connections; idle companies close theirs.
  `max_connections=300` covers about 50 companies in use at once — raise it (and the VPS RAM) beyond that.
- **E-mail**: without SMTP settings the sign-up / approval e-mails are only written to the API log, and you send
  the company its code and login yourself.

Once the server copy has been checked, the Aiven service can be shut down.
