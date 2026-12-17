#!/usr/bin/env bash
# Target Amazon EC2, Ubuntu 24.04 x86_64, 2 vCPUs and 8 GB RAM. Keep deployment credentials in a host-only file.
set -Eeuo pipefail
cd "$(dirname "$0")"
umask 077
trap 'echo "Deployment failed near line $LINENO. Public availability has not been confirmed." >&2' ERR
[[ $(uname -s) == Linux && -f /etc/os-release ]] || { echo "Use an Ubuntu Linux host." >&2; exit 1; }
. /etc/os-release
arch=$(uname -m)
echo "Deploying on $PRETTY_NAME ($arch)"
if [[ $ID != ubuntu || $VERSION_ID != 24.04 || $arch != x86_64 ]]; then
  echo "This host differs from the Amazon EC2 Ubuntu 24.04 x86_64 target." >&2
fi
case $arch in x86_64|aarch64|arm64) ;; *) echo "Unsupported processor"; exit 1;; esac
[[ -f frontend/package-lock.json && -f frontend/index.html ]] || { echo "This checkout needs the React app in frontend/."; exit 1; }
exec 9>.deploy.lock
flock -n 9 || { echo "Deployment already running"; exit 1; }
sudo_cmd=()
if (( EUID != 0 )); then sudo_cmd=(sudo); fi
if ! docker compose version >/dev/null 2>&1 || ! docker buildx version >/dev/null 2>&1 || ! command -v curl >/dev/null; then
  case "$ID" in ubuntu|debian) ;; *) echo "Install Docker Engine, Buildx, Compose and curl first."; exit 1;; esac
  "${sudo_cmd[@]}" apt-get update
  "${sudo_cmd[@]}" apt-get install -y ca-certificates curl
  if ! docker compose version >/dev/null 2>&1 || ! docker buildx version >/dev/null 2>&1; then
    "${sudo_cmd[@]}" install -m 0755 -d /etc/apt/keyrings
    curl -fsSL "https://download.docker.com/linux/$ID/gpg" | "${sudo_cmd[@]}" tee /etc/apt/keyrings/docker.asc >/dev/null
    "${sudo_cmd[@]}" chmod a+r /etc/apt/keyrings/docker.asc
    printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/%s %s stable\n' \
      "$(dpkg --print-architecture)" "$ID" "${UBUNTU_CODENAME:-$VERSION_CODENAME}" | "${sudo_cmd[@]}" tee /etc/apt/sources.list.d/desk-docker.list >/dev/null
    "${sudo_cmd[@]}" apt-get update
    "${sudo_cmd[@]}" apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  fi
fi
docker_cmd=(docker)
if ! docker info >/dev/null 2>&1; then
  "${sudo_cmd[@]}" systemctl enable --now docker
  docker_cmd=("${sudo_cmd[@]}" docker)
fi
"${docker_cmd[@]}" info >/dev/null
touch .env.prod
chmod 600 .env.prod
read_key() { sed -n "s/^$1=//p" .env.prod | tail -1; }
for key in APP_SECRET POSTGRES_PASSWORD DEMO_PASSWORD; do
  if [[ -z $(read_key "$key") ]]; then
    secret=$(od -An -N 32 -tx1 /dev/urandom | tr -d ' \n')
    printf '\n%s=%s\n' "$key" "$secret" >> .env.prod
  fi
done
for key in PUBLIC_HOSTNAME PUBLIC_IP ACME_EMAIL BIND_IP; do
  if [[ -n ${!key:-} ]]; then
    [[ ${!key} =~ ^[a-zA-Z0-9.@_-]+$ ]] || { echo "Invalid $key"; exit 1; }
    sed -i "/^$key=/d" .env.prod
    printf '\n%s=%s\n' "$key" "${!key}" >> .env.prod
  fi
done
host=$(read_key PUBLIC_HOSTNAME)
ip=$(read_key PUBLIC_IP)
email=$(read_key ACME_EMAIL)
cert_args=()
if [[ -n $host && $host == "$ip" && $ip =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  cert_args=(--preferred-profile shortlived --ip-address "$ip" --cert-name "$ip")
  if [[ -n $email ]]; then
    cert_args+=(--email "$email")
  else
    cert_args+=(--register-unsafely-without-email)
  fi
elif [[ -n $host ]]; then
  [[ $host =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z]+$ && $email == *@* ]] || { echo "Set PUBLIC_HOSTNAME and ACME_EMAIL for TLS."; exit 1; }
  cert_args=(--email "$email" -d "$host")
fi
unset APP_SECRET POSTGRES_PASSWORD DEMO_PASSWORD
compose() { "${docker_cmd[@]}" compose --env-file .env.prod -f docker-compose.prod.yml "$@"; }
compose config -q
compose build web
if ! compose build api; then
  echo "Retrying with the lightweight Tesseract Hindi and English image"
  MULTILINGUAL=0 compose build api
fi
compose up -d --wait --wait-timeout 150 db redis
admin() { compose run --rm --no-deps -T admin "$@"; }
admin alembic upgrade head
admin alembic check
admin python -m desk.seed
if ! admin timeout 1200 python -m desk.models; then
  echo "WARNING: EasyOCR provisioning failed. Checking offline fallback." >&2
  admin python -c "import subprocess; langs=subprocess.check_output(['tesseract','--list-langs']).split(); assert b'eng' in langs and b'hin' in langs"
fi
compose up -d --no-build --wait --wait-timeout 240 api worker scheduler web
if [[ -n $host ]]; then
  compose run --rm --no-deps --entrypoint certbot certbot certonly --non-interactive \
    --webroot -w /var/www/acme --agree-tos --keep-until-expiring "${cert_args[@]}"
  compose up -d --no-deps --no-build --force-recreate --wait web
  compose up -d --no-deps certbot
fi
worker=$(compose exec -T web sh -ec 'cd /usr/share/nginx/html && ls assets/pdf.worker*.mjs')
origin=http://127.0.0.1
if [[ -n $host ]]; then origin="https://$host"; fi
curl -fsSI --max-time 20 "$origin/$worker" | grep -Ei '^Content-Type: (text|application)/javascript'
admin python -m desk.smoke
compose ps
if [[ -n $host ]]; then
  url="https://$host"
elif [[ -n $ip ]]; then
  [[ $ip =~ ^[0-9.]+$ ]] || exit 1
  url="http://$ip"
else
  echo "Internal checks passed. No public address configured. Public reachability unverified."
  exit 0
fi
if curl -fsSL --max-time 20 "$url/readyz" | grep -q ready && curl -fsSL --max-time 20 "$url/" | grep -qi '<script'; then
  echo "VM verified the public URL $url/ and /readyz. Verify from a separate network before submission."
else
  echo "Internal smoke passed. Could not verify $url from the VM." >&2
  exit 1
fi
