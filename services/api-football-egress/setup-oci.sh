#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run with: sudo bash setup-oci.sh"
  exit 1
fi

read -rp "Relay hostname (for example 203.0.113.10.nip.io): " HOSTNAME
read -rp "Let's Encrypt contact email: " EMAIL
read -rsp "API-Football key (hidden): " API_KEY
echo
read -rsp "Generate/paste a separate bearer token (minimum 40 random characters): " TOKEN
echo

if [[ ! "${HOSTNAME}" =~ ^[A-Za-z0-9.-]+$ ]] || [[ "${HOSTNAME}" != *.* ]]; then
  echo "Invalid hostname."
  exit 1
fi
if [[ ! "${EMAIL}" =~ ^[^@]+@[^@]+\.[^@]+$ ]]; then
  echo "Invalid email."
  exit 1
fi
if [[ ${#API_KEY} -lt 20 || ${#TOKEN} -lt 40 ]]; then
  echo "API key or bearer token is too short."
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y nginx certbot python3-certbot-nginx ca-certificates curl gnupg

# Ubuntu 24.04's archive package is Node.js 18, which is end-of-life.
# Install the supported Node.js 26 Active LTS line from its signed APT repository.
install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
  | gpg --batch --yes --dearmor -o /etc/apt/keyrings/nodesource.gpg
chmod 0644 /etc/apt/keyrings/nodesource.gpg

NODE_ARCH="$(dpkg --print-architecture)"
case "${NODE_ARCH}" in
  amd64|arm64) ;;
  *)
    echo "Unsupported CPU architecture for the Node.js 26 relay package: ${NODE_ARCH}"
    exit 1
    ;;
esac

# NodeSource uses the distribution-independent "nodistro" suite for current
# Node.js repositories. Use deb822 so architecture and signed key are explicit.
cat >/etc/apt/sources.list.d/nodesource.sources <<EOF
Types: deb
URIs: https://deb.nodesource.com/node_26.x
Suites: nodistro
Components: main
Architectures: ${NODE_ARCH}
Signed-By: /etc/apt/keyrings/nodesource.gpg
EOF

# Prefer the signed NodeSource package over an older distro Node.js package.
cat >/etc/apt/preferences.d/nodesource-nodejs <<'EOF'
Package: nodejs
Pin: origin deb.nodesource.com
Pin-Priority: 600
EOF

apt-get update
apt-get install -y nodejs

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [[ "${NODE_MAJOR}" -lt 26 ]]; then
  echo "Node.js 26+ required; found $(node --version)."
  exit 1
fi

id moneyball-egress >/dev/null 2>&1 || useradd --system --home /opt/moneyball-egress --shell /usr/sbin/nologin moneyball-egress
install -d -o root -g root -m 0755 /opt/moneyball-egress
curl -fsSL https://raw.githubusercontent.com/damianwalus3-jpg/moneyball-global/main/services/api-football-egress/server.mjs -o /opt/moneyball-egress/server.mjs
chown root:root /opt/moneyball-egress/server.mjs
chmod 0644 /opt/moneyball-egress/server.mjs

umask 077
cat >/etc/moneyball-egress.env <<EOF
PORT=8080
HOST=127.0.0.1
API_FOOTBALL_KEY=${API_KEY}
MONEYBALL_EGRESS_TOKEN=${TOKEN}
EOF
chmod 0600 /etc/moneyball-egress.env
unset API_KEY TOKEN

cat >/etc/systemd/system/moneyball-egress.service <<'EOF'
[Unit]
Description=Moneyball API-Football fixed-egress relay
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=moneyball-egress
Group=moneyball-egress
EnvironmentFile=/etc/moneyball-egress.env
ExecStart=/usr/bin/node /opt/moneyball-egress/server.mjs
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadOnlyPaths=/opt/moneyball-egress

[Install]
WantedBy=multi-user.target
EOF

cat >/etc/nginx/sites-available/moneyball-egress <<EOF
server {
    listen 80;
    server_name ${HOSTNAME};

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_connect_timeout 10s;
        proxy_read_timeout 30s;
    }
}
EOF

rm -f /etc/nginx/sites-enabled/default
ln -sfn /etc/nginx/sites-available/moneyball-egress /etc/nginx/sites-enabled/moneyball-egress
nginx -t
systemctl enable --now nginx
systemctl daemon-reload
systemctl enable --now moneyball-egress
certbot --nginx --non-interactive --agree-tos --redirect --email "${EMAIL}" -d "${HOSTNAME}"
systemctl reload nginx

echo
echo "Relay installed."
echo "Health: https://${HOSTNAME}/healthz"
echo "Worker proxy URL: https://${HOSTNAME}"
echo "Worker secret API_FOOTBALL_PROXY_TOKEN must equal the bearer token entered above."
echo "Cloudflare production Worker secret API_FOOTBALL_PROXY_URL must be https://${HOSTNAME}"
echo "Do not run an odds scan until the HTTPS health endpoint is healthy and the Worker secrets are set."
