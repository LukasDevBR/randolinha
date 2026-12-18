#!/usr/bin/env bash
# Uma vez só: muda o bot instalado de "randolinha" para "synux" (pasta, usuário do sistema e serviço).
# O .env e os dados (data/) vão junto com a pasta. Depois roda o instalar.sh, que liga o serviço novo.
# Uso (como root, dentro da pasta do clone):  bash deploy/migrar-para-synux.sh
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then echo "Rode como root."; exit 1; fi

if [ -d /opt/randolinha ] && [ -d /opt/synux ]; then
  echo "Existem /opt/randolinha e /opt/synux ao mesmo tempo. Confira qual tem o .env certo antes de continuar."; exit 1
fi

echo "==> Desligando o serviço antigo"
systemctl stop randolinha 2>/dev/null || true
systemctl disable randolinha >/dev/null 2>&1 || true
rm -f /etc/systemd/system/randolinha.service
systemctl daemon-reload

if [ -d /opt/randolinha ]; then
  echo "==> Movendo /opt/randolinha para /opt/synux"
  mv /opt/randolinha /opt/synux
fi

if id randolinha >/dev/null 2>&1; then
  echo "==> Renomeando o usuário do sistema para synux"
  usermod -l synux randolinha
  groupmod -n synux randolinha
  usermod -d /opt/synux synux
fi

bash "$(dirname "$0")/instalar.sh"
