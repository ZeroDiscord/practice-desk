# Standalone Linux deployment

The production target is one authorized Ubuntu VM with persistent storage. The target budget is 2 OCPUs and 12 GB RAM, with no GPU. A native ARM64 Oracle VM is the primary target. The same configuration supports Linux x86_64. No VM, account, public endpoint or certificate was provisioned during development.

## Prepare the VM

1. Use an existing authorized VM or obtain one through your cloud administrator. Confirm free capacity, block storage and network allowances before launch. Nothing in this repository calls a cloud provisioning API. Use a fresh Ubuntu 24.04 LTS image with SSH key access, sudo and at least 30 GiB free for builds, models and the initial demo. Keep Docker's data root on persistent storage. Retain the disk if replacing the instance.
2. Allow inbound TCP 80 and 443 in both the cloud network rules and host firewall. Restrict SSH to your administration network. Keep PostgreSQL, Redis and port 8000 private. Allow outbound DNS and HTTPS for package, model and certificate downloads. Check the [Docker host firewall guidance](https://docs.docker.com/engine/install/ubuntu/#firewall-limitations) before exposing ports.
3. Check out the reviewed release on the VM, including the independently maintained React source, package lockfile and backend. There is no runtime connection to the workstation. The script checks for React sources and runs the production typecheck and build before bringing up the app.
4. Recommended for public logins, point a DNS A record at the public IP. If an AAAA record exists it must also serve the challenge. Set PUBLIC_HOSTNAME to the DNS name alone and ACME_EMAIL to an operator address. The [ACME HTTP-01 challenge](https://letsencrypt.org/docs/challenge-types/#http-01-challenge) needs port 80. Without DNS use PUBLIC_IP for an HTTP reachability check only. Avoid transmitting credentials over public plaintext HTTP.

From the repository root on the authorized VM, run the following command.

```bash
bash deploy.sh
```

First-run hostname values can be passed as environment variables or placed in a mode-600 `.env.prod` using plain unquoted KEY=value lines. The following illustrates the form with placeholders.

```bash
PUBLIC_HOSTNAME=desk.example.org ACME_EMAIL=ops@example.org bash deploy.sh
```

The script stores settings on the VM. It generates missing application, PostgreSQL and demo secrets from the OS random source, preserves existing values, serializes deployments with flock, verifies Compose, builds web and API, starts storage, applies Alembic and seeds eight demo users. For a fresh Ubuntu or Debian host, Docker packages are installed through the signed [Docker apt repository](https://docs.docker.com/engine/install/ubuntu/). Existing working Docker installations are reused. On hosts with a conflicting container runtime, reconcile packages before deployment. The script does not remove existing packages.

The web container runs Nginx and serves the compiled bundle with relative `/api/v1` URLs. One Celery child processes work. Containers restart automatically. Rotated logs are capped at three 10 MB files per service. A 64 MiB request cap, 12 MiB per-file cap and bounded proxy timeouts apply. Nginx limits login and registration by IP to 10 per minute plus burst allowance, other API requests to 15 per second plus a burst of 50. Adjust for shared office networks if necessary.

## First start and verification

The model setup container downloads EasyOCR's pretrained detector and Devanagari recognizer into a named volume. No OCR task needs internet access. On a missing native wheel, the deployment retries with MULTILINGUAL=0 and validates the Hindi and English Tesseract fallback. If model preparation fails, inspect the warning and retry deployment once downloads are available. Warm-up can take several minutes. The default automatic mode is evidence-led. The [comparison](evaluation/REPORT.md) explains the routing.

The script waits for health checks, uploads a small synthetic PDF into Birch's OCR and Recovery workspace, waits for indexing, verifies citations and repeat-query caching, and logs out. Repeated runs reuse the same synthetic bytes. It checks the public readiness route and the compiled page when a public address is provided. Without a configured address it reports internal status only. A failed external probe can indicate DNS propagation, firewall rules or a network that cannot route back to its own public address. Verify from a separate network before sharing the URL.

Use the host's private `.env.prod` to retrieve DEMO_PASSWORD. Demo accounts share this generated password for evaluation only. Never commit this file or publish login details. Use only synthetic data. Seeded email patterns and workspace assignments are in the [README](README.md). Registration and assignment work with new accounts. There is no self-service password reset, email verification or role revocation UI.

For HTTPS, Certbot obtains the certificate by webroot, Nginx reloads with the TLS configuration and redirects application HTTP traffic. The challenge path stays open. A renewal loop checks every 12 hours and Nginx reloads twice daily. Keep the DNS name stable. Certificate issuance only occurs when the operator explicitly configures the hostname and ACME email and runs the deployment script, which accepts the ACME terms.

## Operate and update

```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml ps
docker compose --env-file .env.prod -f docker-compose.prod.yml logs --tail=80 worker scheduler
bash stop.sh
bash update.sh
```

Use sudo for Docker commands where required. Stop preserves named volumes. To deploy a new reviewed version, check it out on the VM, then run `bash update.sh`. The optional `bash update.sh --pull` first fast-forwards the current upstream. The updater uses the same build, migration, cache, seed and verification path. No secret or dataset is replaced. Back up before migrations, use backward-compatible schema changes and reserve a maintenance window for breaking upgrades. A prior code release alone cannot reverse an incompatible migration.

PostgreSQL stores uploaded files alongside records in `pgdata`. Redis holds only renewable data. The other durable volumes are `models`, `certs` and `challenge`. Keep the project name and Docker storage path stable. Never run a volume-removing teardown on production. Back up the environment file and certificates separately with restricted access. A database backup includes every private document. Encrypt backups, transfer them to approved storage and verify restoration on an isolated database.

```bash
umask 077
docker compose --env-file .env.prod -f docker-compose.prod.yml exec -T db pg_dump -U desk -Fc desk > "desk-$(date +%F-%H%M%S).dump"
```

The optional SSH wrapper runs the exact checkout already on an authorized VM. The laptop may disconnect after deployment.

```bash
bash remote-deploy.sh ubuntu@desk.example.org /srv/practice-desk
```

## Architecture compatibility checks

The Python 3.11 image resolves native wheels on Linux x86_64 and aarch64. CPU PyTorch and torchvision use architecture-specific requirements and the [PyTorch CPU wheel index](https://download.pytorch.org/whl/cpu/). The ARM resolution uses torchvision 0.23.0 without the x86-only local version suffix. No emulation, embeddings or external model service is required. To repeat the resolver check from a machine with uv, run the command below. It verifies binary availability, not target execution.

```bash
uv pip compile backend/requirements.txt backend/ocr-requirements.txt \
  --python-version 3.11 --python-platform aarch64-unknown-linux-gnu \
  --index-strategy unsafe-best-match --only-binary :all: -o /tmp/practice-arm.lock
```

On a new CPU architecture, verify import, local OCR, health checks and end-to-end processing before accepting real traffic. The production topology, proxy and authentication require the separate frontend workstream to build successfully.
