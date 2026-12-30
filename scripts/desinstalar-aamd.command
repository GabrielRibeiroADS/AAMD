#!/bin/bash
set -euo pipefail
export LC_ALL=C
fail() { printf '%s\n' "$1" >&2; exit 1; }
[[ $EUID != 0 ]] || fail "Execute como usuário normal, sem sudo."
[[ "$HOME" == /* && "$HOME" != / ]] || fail "Pasta de usuário inválida."
id=com.aamd.desktop
system=$(uname -s)
paths=()
case "$system" in
  Linux)
    data="${XDG_DATA_HOME:-$HOME/.local/share}/$id"
    paths=("$data" "${XDG_CONFIG_HOME:-$HOME/.config}/$id" "${XDG_CACHE_HOME:-$HOME/.cache}/$id")
    echo "1) Desinstalar pacote Debian/Ubuntu"
    echo "2) Mover o AppImage para a lixeira"
    ;;
  Darwin)
    data="$HOME/Library/Application Support/$id"
    paths=("$data" "$HOME/Library/Caches/$id" "$HOME/Library/WebKit/$id" "$HOME/Library/HTTPStorages/$id" "$HOME/Library/Preferences/$id.plist")
    echo "1) Mover AAMD.app para a lixeira"
    ;;
  *) fail "No Windows use Configurações → Aplicativos → AAMD → Desinstalar." ;;
esac
echo "3) Apenas limpar os dados locais"
echo "Enter cancela. Feche o AAMD antes de continuar."
read -r action
case "$system-$action" in
  Linux-1)
    [[ $(dpkg-query -W -f='${Status}' aamd 2>/dev/null) == 'install ok installed' ]] || fail "Pacote aamd não encontrado."
    [[ $(dpkg-query -L aamd | grep -Fx '/usr/lib/AAMD/backend/src/app-server.js') ]] || fail "O pacote não corresponde ao AAMD."
    target="pacote aamd" ;;
  Linux-2)
    echo "Cole o caminho completo do arquivo AAMD_0.5.1_amd64.AppImage, sem aspas."
    IFS= read -r target
    [[ $target == /*/AAMD_0.5.1_amd64.AppImage && -f $target && ! -L $target ]] || fail "AppImage não reconhecido."
    [[ $(sha256sum -- "$target" | cut -d' ' -f1) == 66e7e9393cbb8892754d84956e485ec9dd495d05880ab11d16305e961cd84cc2 ]] || fail "O arquivo não corresponde ao AAMD 0.5.1."
    command -v gio >/dev/null || fail "Sem acesso à lixeira. Use a opção 3 e mova o AppImage manualmente." ;;
  Darwin-1)
    target=/Applications/AAMD.app
    [[ -d $target ]] || target="$HOME/Applications/AAMD.app"
    [[ ! -L $target && $(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$target/Contents/Info.plist") == "$id" ]] || fail "AAMD.app não encontrado." ;;
  *-3) target="apenas os dados locais" ;;
  *) exit 0 ;;
esac
purge=no
if [[ $action == 3 ]]; then
  purge=yes
else
  echo "Excluir também os dados locais deste usuário? Digite SIM para excluir ou Enter para manter."
  read -r choice
  case "$choice" in SIM) purge=yes ;; "") ;; *) exit 0 ;; esac
fi
echo "Destino da operação: $target"
if [[ $purge == yes ]]; then
  echo "Exclusão permanente de configurações, regras, modelos, login e registros nas pastas abaixo."
  echo "Arquivos externos e a autorização na conta Google serão preservados."
  for item in "${paths[@]}"; do
    [[ $item == /* && ! -L $item && $item != */../* ]] || fail "Caminho inválido ou link simbólico."
    if [[ -e $item ]]; then
      [[ -O $item ]] || fail "Dados de outro usuário."
      echo "$item"
    fi
  done
  confirm=EXCLUIR
else
  echo "Os dados serão mantidos."
  confirm=DESINSTALAR
fi
echo "Digite $confirm para confirmar ou Enter para cancelar."
read -r reply
[[ $reply == "$confirm" ]] || exit 0
command -v pgrep >/dev/null || fail "Não foi possível verificar se o AAMD está aberto."
if pgrep -ix aamd >/dev/null || pgrep -f '/AAMD/backend/src/app-server.js' >/dev/null; then
  fail "Feche o AAMD e tente novamente."
fi
if [[ $purge == yes && $system == Linux && -d $data ]]; then
  # Only clear entries referenced by AAMD, never all entries of the legacy service.
  if grep -q '^YOUTUBE_TOKEN_PATH=' "$data/.env" 2>/dev/null &&
     ! grep -Fxq 'YOUTUBE_TOKEN_PATH=credentials/google-token.json' "$data/.env"; then
    fail "Token personalizado. Desconecte a conta no AAMD e restaure o caminho padrão do token antes de limpar."
  fi
  marker="$data/credentials/google-token.json"
  [[ ! -L "$data/credentials" && ! -L "$marker" ]] || fail "Credencial vinculada externamente."
  if [[ -f $marker ]] && grep -q 'linux-secret-service' "$marker"; then
    entry=$(sed -nE 's/.*"id":"([a-f0-9-]{36})".*/\1/p' "$marker")
    [[ $entry =~ ^[a-f0-9-]{36}$ ]] || fail "Desconecte a conta no AAMD antes de limpar."
    tool=/usr/lib/AAMD/backend/tools/secret/secret-tool
    [[ -x $tool ]] || tool=secret-tool
    "$tool" clear application com.livetriggerdesk.desktop entry "$entry" ||
      fail "Não foi possível limpar o cofre. Desconecte a conta no AAMD e tente novamente."
  fi
fi
if [[ $purge == yes ]]; then
  for item in "${paths[@]}"; do
    if [[ -e $item ]]; then
      [[ ! -L $item && -O $item && ( ${item##*/} == "$id" || ${item##*/} == "$id.plist" ) ]] || fail "Destino inválido."
      find -P "$item" -xdev -depth -delete
    fi
  done
  echo "Dados locais removidos."
fi
case "$system-$action" in
  Linux-1) sudo dpkg --remove aamd ;;
  Linux-2) gio trash -- "$target" ;;
  Darwin-1) /usr/bin/osascript -e 'on run argv' -e 'tell application "Finder" to delete (POSIX file (item 1 of argv) as alias)' -e 'end run' "$target" ;;
esac
echo "Concluído."
