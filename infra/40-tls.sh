#!/bin/sh
set -eu
mkdir -p /etc/nginx/desk-tls
host=${PUBLIC_HOSTNAME:-}
if [ -n "$host" ] && [ -s "/etc/letsencrypt/live/$host/fullchain.pem" ]; then
    case "$host" in *[!a-zA-Z0-9.-]*) exit 1;; esac
    # Leave HTTP available for ACME validation. All application traffic uses HTTPS.
    sed -i 's/listen 80;/listen 443 ssl;/' /etc/nginx/conf.d/default.conf
    cat > /etc/nginx/desk-tls/tls.conf <<EOF
server_name $host;
ssl_certificate /etc/letsencrypt/live/$host/fullchain.pem;
ssl_certificate_key /etc/letsencrypt/live/$host/privkey.pem;
ssl_protocols TLSv1.2 TLSv1.3;
EOF
    cat > /etc/nginx/conf.d/redirect.conf <<EOF
server {
    listen 80;
    server_name $host;
    location ^~ /.well-known/acme-challenge/ { root /var/www/acme; }
    location / { return 308 https://$host\$request_uri; }
}
EOF
    (while sleep 12h; do nginx -s reload; done) &
fi
