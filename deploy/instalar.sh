#!/usr/bin/env bash
# Instala ou atualiza o Synux num Debian/Ubuntu (container LXC ou VM do Proxmox).
# Uso (como root, dentro da pasta extraída):  bash deploy/instalar.sh
set -euo pipefail

APP=/opt/synux
SRC="$(cd "$(dirname "$0")/.." && pwd)"

if [ "$(id -u)" -ne 0 ]; then echo "Rode como root."; exit 1; fi

echo "==> Instalando Node.js (dos pacotes oficiais do sistema)"
apt-get update -qq
apt-get install -y -qq nodejs npm ca-certificates >/dev/null
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "Node $NODE_MAJOR é antigo demais (precisa 18+). Use Debian 12 ou Ubuntu 24.04."; exit 1
fi
echo "    Node $(node -v)"

echo "==> Criando o usuário do sistema 'synux' (sem login)"
id synux >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin synux

echo "==> Copiando os arquivos para $APP"
mkdir -p "$APP/data"
rm -rf "$APP/src"
cp -r "$SRC/src" "$SRC/package.json" "$SRC/package-lock.json" "$APP/"
# .env e dados: só na primeira instalação. Numa atualização, os do servidor são mantidos.
[ -f "$APP/.env" ] || cp "$SRC/.env" "$APP/.env"
[ -f "$APP/data/db.json" ] || { [ -f "$SRC/data/db.json" ] && cp "$SRC/data/db.json" "$APP/data/db.json"; } || true

chown -R synux:synux "$APP"
chmod 600 "$APP/.env"
chmod 700 "$APP/data"

echo "==> Instalando dependências"
cd "$APP"
sudo -u synux npm ci --omit=dev --no-audit --no-fund --loglevel=error 2>/dev/null \
  || runuser -u synux -- npm ci --omit=dev --no-audit --no-fund --loglevel=error

echo "==> Configurando o serviço (liga sozinho com o servidor)"
cp "$SRC/deploy/synux.service" /etc/systemd/system/synux.service
systemctl daemon-reload
systemctl enable synux >/dev/null
systemctl restart synux
sleep 5
systemctl --no-pager --lines=8 status synux || true

IP="$(hostname -I | awk '{print $1}')"
echo
echo "Pronto! O Synux está rodando."
echo "Painel web (na sua rede): http://$IP:8080"
echo "Ver o log:     journalctl -u synux -f"
echo "Reiniciar:     systemctl restart synux"
