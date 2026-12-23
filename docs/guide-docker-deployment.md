# Docker Deployment

This guide covers deploying a Spark application with RavenDB using Docker Compose.

## Prerequisites

- Docker and Docker Compose installed
- A Docker network for your services (if using a reverse proxy like Traefik)

## Quick Start

### 1. Create `docker-compose.yml`

```yaml
services:

  spark-raven:
    image: docker.io/ravendb/ravendb:latest
    environment:
      - RAVEN_Setup_Mode=None
      - RAVEN_Security_UnsecuredAccessAllowed=PublicNetwork
      - RAVEN_ServerUrl=http://0.0.0.0:8080
    volumes:
      - raven-data:/home/ravendb/RavenData
    restart: unless-stopped

  spark-app:
    image: ghcr.io/mintplayer/codecoverage:master
    depends_on:
      - spark-raven
    environment:
      - Spark__RavenDB__Urls__0=http://spark-raven:8080
      - Spark__RavenDb__EnsureDatabaseCreated=true
    ports:
      - "5000:8080"
    restart: unless-stopped

volumes:
  raven-data:
```

> **Note:** The `spark-raven` service does not expose ports to the host — it is only reachable by other services in the same Compose stack. The app is exposed on host port 5000 (mapped to container port 8080).

### 2. Start the services

```bash
docker compose up -d
```

The application will be available at `http://localhost:5000`.

### 3. View logs

```bash
docker compose logs -f spark-app
```

### 4. Update to the latest image

```bash
docker compose pull
docker compose up -d
```

## Configuration Reference

### RavenDB Environment Variables

| Variable | Description |
|----------|-------------|
| `RAVEN_Setup_Mode` | Set to `None` to skip the setup wizard |
| `RAVEN_Security_UnsecuredAccessAllowed` | Set to `PublicNetwork` to allow HTTP access from all interfaces |
| `RAVEN_ServerUrl` | The URL RavenDB listens on inside the container |

### Spark Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `Spark__RavenDB__Urls__0` | RavenDB server URL | `http://localhost:8080` |
| `Spark__RavenDb__Database` | Database name | `Spark` |
| `Spark__RavenDb__EnsureDatabaseCreated` | Auto-create database if it doesn't exist | `false` |
| `Spark__RavenDb__MaxConnectionRetries` | Max retry attempts waiting for RavenDB | `30` |
| `Spark__RavenDb__RetryDelaySeconds` | Seconds between retry attempts | `2` |
| `Spark__RavenDb__CertificateFile` | Client certificate for a secured RavenDB server: PEM (key in `CertificateKeyFile` or the same file) or PKCS#12. Requires `https://` URLs | unset (unsecured server) |
| `Spark__RavenDb__CertificateKeyFile` | PEM private key of `CertificateFile` | unset |
| `Spark__RavenDb__CertificatePassword` | Password of a PKCS#12 file or an encrypted PEM key | unset |
| `Spark__RavenDb__ServerCertificateAuthorityFile` | CA (PEM/DER) that issued the server's certificate, when it is not publicly trusted; the host name must still match | unset (OS trust store) |

### Data Protection keys

Outside Development, Spark refuses to start until the Data Protection key ring is persisted —
otherwise every redeploy signs every user out. The recommended production setup is a named volume
for the key ring plus `Spark__DataProtection__KeysPath` pointing into it:

```yaml
services:
  app:
    environment:
      - Spark__DataProtection__KeysPath=/var/lib/myapp/dataprotection-keys
    volumes:
      - dataprotection-keys:/var/lib/myapp/dataprotection-keys
volumes:
  dataprotection-keys:
```

The .NET images run as the non-root `app` user, and a fresh named volume takes the ownership of the
image's mount point, so create that directory in the Dockerfile before `USER app`
(`RUN mkdir -p /var/lib/myapp/dataprotection-keys && chown app:app /var/lib/myapp/dataprotection-keys`),
otherwise the first key cannot be written. Do not also set `Storage` (in `appsettings.json` or the
environment): both together refuse to start. `apps/CodeCoverage` is the worked example. See
[Data Protection](guide-data-protection.md).

### Forwarded headers (behind a reverse proxy)

Spark configures `X-Forwarded-For` / `X-Forwarded-Proto` handling itself and places
`UseForwardedHeaders()` at the front of the pipeline — do **not** call it or configure
`ForwardedHeadersOptions` yourself.

| Variable | Meaning | Default |
|---|---|---|
| `Spark__ForwardedHeaders__KnownNetworks__0` … | trusted proxy networks (CIDR); setting any **replaces** the default | loopback, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7` |
| `Spark__ForwardedHeaders__KnownProxies__0` … | trusted proxy addresses; setting any replaces the default | — |
| `Spark__ForwardedHeaders__ProxyHops` | proxies between the internet and the app (ASP.NET Core's `ForwardLimit`); at least 1 | `1` |
| `Spark__ForwardedHeaders__ForwardHost` | also honour `X-Forwarded-Host` — refused while `AllowedHosts` is `*` | `false` |

The effective trust list is logged at startup. Outside Development, a configuration that trusts
**every** sender (both lists empty — what `KnownNetworks.Clear(); KnownProxies.Clear();` does) is a
startup error: it lets any caller choose the address every rate limiter partitions on.

The default is right when the app is reachable **only** through a proxy on a private network — the
compose file below, where the app publishes no ports and Traefik is the sole ingress on the `web`
network. It is wrong when:

- the app is exposed directly on a private network to untrusted clients — name the proxy instead;
- a **CDN** sits in front of the proxy — add the CDN's published ranges and raise `ProxyHops`, or
  every visitor shares the CDN's address and one rate-limit bucket.

The **entry** proxy should *overwrite* (or append to, with `ProxyHops` counting it) the client's
`X-Forwarded-For` rather than trust it: nginx `proxy_set_header X-Forwarded-For $remote_addr;`,
Traefik `forwardedHeaders.trustedIPs` limited to real upstreams — **never** `forwardedHeaders.insecure`.

#### Proxy recipes

Spark reads only `X-Forwarded-For` and `X-Forwarded-Proto` (and `X-Forwarded-Host` with
`ForwardHost`). Vendor headers such as `CF-Connecting-IP` are not read.

**nginx in front, app on the same host or a private network** — the default trust list already covers
it (`ProxyHops = 1`). Have nginx write the address it saw:

```nginx
location / {
    proxy_pass         http://127.0.0.1:8080;
    proxy_set_header   Host              $host;
    proxy_set_header   X-Forwarded-For   $remote_addr;   # overwrite, never $proxy_add_x_forwarded_for at the edge
    proxy_set_header   X-Forwarded-Proto $scheme;
}
```

**Caddy** — `reverse_proxy` sets `X-Forwarded-For` / `X-Forwarded-Proto` itself and ignores the
values a client sent, unless the client's address is in the global `servers { trusted_proxies … }`
option (meant for a CDN in front of Caddy). Leave `trusted_proxies` unset when Caddy is the entry
point; the Spark defaults then fit.

**Traefik** — the compose file below: Traefik is the only ingress on a private Docker network, so the
defaults fit. Set `entryPoints.<name>.forwardedHeaders.trustedIPs` only when something sits in front
of Traefik.

**A CDN in front of the proxy (e.g. Cloudflare → Traefik → app)** — two hops, and the CDN's edge
addresses are public, so neither default holds:

1. Let the proxy keep the CDN's `X-Forwarded-For`: Traefik `forwardedHeaders.trustedIPs` = the CDN's
   published ranges (Cloudflare: `https://www.cloudflare.com/ips-v4` and `/ips-v6`).
2. Tell Spark about both hops. Setting `KnownNetworks` **replaces** the default list, so name the
   proxy's own network too:

```yaml
environment:
  - Spark__ForwardedHeaders__ProxyHops=2
  - Spark__ForwardedHeaders__KnownNetworks__0=172.16.0.0/12      # the Docker network Traefik is on
  - Spark__ForwardedHeaders__KnownNetworks__1=173.245.48.0/20    # one entry per published CDN range …
  - Spark__ForwardedHeaders__KnownNetworks__2=2400:cb00::/32     # … IPv4 and IPv6
```

Copy the ranges from the CDN's published list rather than from this page, and re-check it when the
CDN announces changes. Check the trust list Spark logs at startup, then confirm that the client
address the app sees (`HttpContext.Connection.RemoteIpAddress`) is the visitor's and not an edge
address: if every visitor shares one address, they all share one rate-limit bucket.

#### WebSockets: live updates (`/spark/live`)

[Live updates](guide-live-updates.md) use one WebSocket per browser tab at `/spark/live`. The proxy
must pass the upgrade, and must not close a quiet socket before Spark's heartbeat (`Spark:Live:Heartbeat`,
a `ping` after 30 s of silence) arrives.

**nginx** does not pass the upgrade by default. Add the `map` once (in the `http` block) and a
`location` for the socket next to the one above:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

location /spark/live {
    proxy_pass         http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header   Upgrade           $http_upgrade;
    proxy_set_header   Connection        $connection_upgrade;
    proxy_set_header   Host              $host;
    proxy_set_header   X-Forwarded-For   $remote_addr;
    proxy_set_header   X-Forwarded-Proto $scheme;
    proxy_read_timeout 120s;   # comfortably above the 30 s heartbeat
}
```

Keep `Host` forwarded as for every other request: the upgrade is protected by `UseSpark()`'s same-origin
check.

**Traefik** passes WebSocket upgrades by default; nothing to configure. A browser opens the socket over a
connection of its own with HTTP/1.1, also on a site that serves its pages over HTTP/2, unless the proxy
announces WebSockets over HTTP/2 (`SETTINGS_ENABLE_CONNECT_PROTOCOL`), which the one measured did not. Its
idle timeouts are longer than the heartbeat, which keeps an idle socket alive (measured: 11 minutes with
nothing but pings). Lowering `Spark:Live:Heartbeat` is the fix if some other
hop (a CDN, a load balancer) closes idle connections sooner.

### Connection Retry

When using Docker Compose, the application container may start before RavenDB is ready. Spark includes built-in retry logic that waits for RavenDB to become available. With the default settings (30 retries, 2 second delay), the app will wait up to ~60 seconds for RavenDB to start.

The app connects once, in `UseSpark()` (and in `--spark-migrate`). Commands that read no data, such as `--spark-verify`, never connect.

### Database Auto-Creation

In Development mode, Spark always creates the database if it doesn't exist. For container deployments running in Production mode, set `Spark__RavenDb__EnsureDatabaseCreated=true` to enable auto-creation.

## Production Deployment with Traefik

The repository includes a production-ready `docker-compose.yml` at `apps/CodeCoverage/docker-compose.yml` that uses `${...}` placeholders for secrets. These are resolved from a `.env` file you create on the server.

### 1. Create the `.env` file

On your server, create `/var/www/code-coverage/.env` (see `apps/CodeCoverage/.env.example` for a template):

```env
GITHUB_WEBHOOK_SECRET=whsec_your_webhook_secret
GITHUB_APP_CLIENT_ID=Iv1.your_client_id
GITHUB_PRODUCTION_APP_ID=123456
TRAEFIK_HOST=spark-webhooks.example.com
```

### 2. Place the GitHub App private key

Copy your GitHub App's `.pem` file to the same directory:

```bash
# Copy or create the file
cp ~/my-app.private-key.pem /var/www/code-coverage/github-app.pem
chmod 600 /var/www/code-coverage/github-app.pem
```

The `docker-compose.yml` mounts this file read-only into the container at `/run/secrets/github-app.pem`.

### 3. Docker Compose file

The included `apps/CodeCoverage/docker-compose.yml` sets up:

```yaml
services:

  spark-raven:
    image: docker.io/ravendb/ravendb:latest
    environment:
      - RAVEN_Setup_Mode=None
      - RAVEN_Security_UnsecuredAccessAllowed=PublicNetwork
      - RAVEN_ServerUrl=http://0.0.0.0:8080
    volumes:
      - raven-data:/home/ravendb/RavenData
    networks:
      - web
    restart: unless-stopped

  spark-app:
    image: ghcr.io/mintplayer/codecoverage:master
    depends_on:
      - spark-raven
    environment:
      - Spark__RavenDB__Urls__0=http://spark-raven:8080
      - Spark__RavenDb__EnsureDatabaseCreated=true
      - GitHub__WebhookSecret=${GITHUB_WEBHOOK_SECRET}
      - GitHub__ClientId=${GITHUB_APP_CLIENT_ID}
      - GitHub__ProductionAppId=${GITHUB_PRODUCTION_APP_ID}
      - GitHub__PrivateKeyPath=/run/secrets/github-app.pem
    volumes:
      - ./github-app.pem:/run/secrets/github-app.pem:ro
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.spark-webhooks.rule=Host(`${TRAEFIK_HOST}`)"
      - "traefik.http.routers.spark-webhooks.entrypoints=websecure"
      - "traefik.http.routers.spark-webhooks.tls.certresolver=letsencrypt"
    networks:
      - web
    restart: unless-stopped

volumes:
  raven-data:

networks:
  web:
    external: true
```

> **Note:** The `web` network must already exist. Create it with `docker network create web` if it doesn't.

### GitHub App Environment Variables

| `.env` variable | Maps to | Description |
|---|---|---|
| `GITHUB_WEBHOOK_SECRET` | `GitHub__WebhookSecret` | Webhook secret for HMAC-SHA256 signature validation |
| `GITHUB_APP_CLIENT_ID` | `GitHub__ClientId` | GitHub App Client ID for API authentication |
| `GITHUB_PRODUCTION_APP_ID` | `GitHub__ProductionAppId` | GitHub App ID (used for dev-forwarding routing) |
| `TRAEFIK_HOST` | Traefik router rule | Hostname for HTTPS routing |

The private key is provided via a file mount rather than an environment variable, since PEM content is multi-line.

### CI/CD

The GitHub Actions workflow (`code-coverage-deploy.yml`) automatically:

1. Builds and pushes the Docker image to GHCR
2. SSHes into the VPS and downloads the latest `docker-compose.yml` from the repository
3. Pulls the new image and restarts the stack

The workflow only needs VPS SSH credentials as GitHub secrets. Application secrets (webhook secret, GitHub App credentials) live in the `.env` file and `github-app.pem` that you manage directly on the server.

## File uploads

An app with `BinaryFile` or `Image` attributes ([guide-file-attributes.md](guide-file-attributes.md)) needs, beyond the app and
RavenDB: nothing extra (RavenDB attachments, no scanner in Development), or a scanner and optionally a storage service.

### Native libraries per base image

The image processors ship their natives in NuGet packages, so **no `apt`/`apk` package is needed** (PRD SP5, measured
2026-11-22):

| Base image | OS | Packages to install | Publish |
|---|---|---|---|
| `mcr.microsoft.com/dotnet/aspnet:11.0` | Ubuntu 26.04, glibc | none | portable, or `-r linux-x64` |
| `mcr.microsoft.com/dotnet/aspnet:11.0-resolute-chiseled` | Ubuntu 26.04, distroless | none | portable, or `-r linux-x64` |
| `mcr.microsoft.com/dotnet/aspnet:11.0-alpine` | Alpine 3.24, musl | none | portable, or `-r linux-musl-x64` |

- `MintPlayer.Spark.Files.Images.SkiaSharp` references `SkiaSharp.NativeAssets.Linux.NoDependencies` itself. Referencing the plain
  `SkiaSharp` package instead fails on Linux with `DllNotFoundException: libSkiaSharp`.
- `MintPlayer.Spark.Files.Images.NetVips` brings `libvips.so.42` through `NetVips.Native` (LGPL; see its README).
- A RID-specific publish must match the base image's C library.

### Storage: Garage (S3-compatible)

Run the store as its own service, with **its own volume that no other service mounts**, on an `internal: true` network shared
with the app alone. Never publish its ports. Give each app its own bucket and its own key with read and write on that
bucket only, never `--owner`. The keys are secrets in `.env`.

```yaml
services:
  garage:
    image: docker.io/dxflrs/garage:v1.1.0
    environment:
      - GARAGE_RPC_SECRET=${GARAGE_RPC_SECRET:-}
    volumes:
      - ./garage.toml:/etc/garage.toml:ro
      - garage-data:/var/lib/garage
    networks: [files]
  app:
    environment:
      - Files__S3__ServiceUrl=http://garage:3900
      - Files__S3__Region=garage
      - Files__S3__Bucket=${FILES_BUCKET}
      - Files__S3__AccessKey=${FILES_ACCESS_KEY}
      - Files__S3__SecretKey=${FILES_SECRET_KEY}
    networks: [files, default]
networks:
  files:
    internal: true
volumes:
  garage-data:
```

Direct browser uploads and reads (`DirectUploads`, `DirectDownloads`) need the store on a public host of its own, behind the
reverse proxy, with no cookies. Without one, leave both `false` and the app proxies the bytes. The single-node bootstrap
(layout, bucket, key) and the backup are written out in [code-coverage/hosting.md](code-coverage/hosting.md), "File storage
(Garage) and the upload scanner".

### Scanner: ClamAV

Outside Development an app with file attributes **refuses to start without a scanner**. Run `clamav/clamav-debian`, pinned
to a version, with the [`clamd.conf`](../libs/files/MintPlayer.Spark.Files.ClamAV/clamd.conf) from the ClamAV package mounted
read-only:

- **`AlertExceedsMax yes`** is the setting that matters: without it an archive that unpacks past clamd's limits scans `OK`.
- **Memory: about 1.05 GiB** once the signatures are loaded (CodeCoverage sets `mem_limit: 1400m`). The first start
  downloads the signatures, about 70 s. Size the host for it; a small VPS may need swap.
- Put it on an internal network shared with the app alone (never publish 3310), plus an egress network of its own for
  freshclam's signature updates.

Details and the measured limits are in the [ClamAV package README](../libs/files/MintPlayer.Spark.Files.ClamAV/README.md).

### No sshd in any image

No image in the stack may contain `openssh-server` (Alpine images included). CodeCoverage's image check enforces this with
Trivy: `tools/ci/trivy-no-sshd.sh <image>…` fails on an `openssh-server*` package or a banned CVE. It runs on the images CI
builds and on every third-party image the compose file pins.

## Data Persistence

The `raven-data` volume persists the RavenDB data directory. Without this volume, all data is lost when the container is recreated.

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| `Connection refused` on startup | RavenDB not ready yet | The retry logic handles this automatically. Check `MaxConnectionRetries` if it times out. |
| `Database 'X' does not exist` | Auto-creation disabled | Set `Spark__RavenDb__EnsureDatabaseCreated=true` |
| `UnsecuredAccessAllowed` error | ServerUrl binds to `0.0.0.0` but security set to `PrivateNetwork` | Change to `RAVEN_Security_UnsecuredAccessAllowed=PublicNetwork` |
| `network web not found` | External Docker network missing | Run `docker network create web` |
