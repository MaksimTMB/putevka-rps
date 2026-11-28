#!/usr/bin/env bash
# Обновление сервера «Путёвки» на Linux. С v8.5.6 ставит и обновляет один установщик (под root):
#   wget -nv -O- https://raw.githubusercontent.com/MaksimTMB/putevka-rps/main/install.sh | bash
# Этот файл оставлен для старых инструкций: он скачивает и запускает тот же установщик.
set -euo pipefail
URL="https://raw.githubusercontent.com/MaksimTMB/putevka-rps/main/install.sh"
T="$(mktemp)"
trap 'rm -f "$T"' EXIT
if command -v curl >/dev/null 2>&1; then curl -fsSL "$URL" -o "$T"; else wget -nv -O "$T" "$URL"; fi
D="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# программа поставлена без службы (вручную) — обновляем её в той же папке
if [ -f "$D/server.py" ] && [ ! -f /etc/systemd/system/putevka.service ]; then set -- --dir "$D" "$@"; fi
if [ "$(id -u)" -eq 0 ]; then bash "$T" "$@"
elif command -v sudo >/dev/null 2>&1; then sudo bash "$T" "$@"
else echo "Нужны права администратора, а sudo нет: войдите под root (su -) и запустите $0 ещё раз" >&2; exit 1
fi
