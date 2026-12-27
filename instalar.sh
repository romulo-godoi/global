#!/usr/bin/env bash
# Instalador pessoal do Globo Vivo para GNOME Shell (sem sudo).
# Uso: bash instalar.sh [caminho/para/globo-vivo-gnome50-51-v4.6.3.zip]
#
# Segurança da atualização: o pacote é extraído e validado numa pasta temporária
# (no mesmo sistema de arquivos). A versão instalada só é trocada depois que tudo
# passou, e fica guardada até a troca terminar; qualquer falha a restaura.
set -euo pipefail
UUID='globo-vivo@romulogodoi'
# Até a versão 3.1 o identificador era outro: a pasta antiga é removida depois da troca
# (as configurações, favoritos e chave continuam, pois não dependem do identificador).
OLD_UUID='globo-vivo@local.extensions'
BASE="$HOME/.local/share/gnome-shell/extensions"
DIR="$BASE/$UUID"
HERE="$(dirname "$(realpath "$0")")"
ARCHIVE="${1:-}"
REQUIRED=(metadata.json extension.js prefs.js painter.js globeMath.js news.js sources.js rssParser.js timezones.js contexto.js chave.js fontes.js prefsFontes.js clima.js cabos.js icones.js traduz.js lugares.js
          i18n.js locale.js welcome.js busca.js log.js locale/pt_BR/LC_MESSAGES/globo-vivo.mo
          icons/globo-vivo-symbolic.svg stylesheet.css countries.json schemas/org.gnome.shell.extensions.globo-vivo.gschema.xml)

fail() { printf 'Erro: %s\nA instalação anterior não foi alterada.\n' "$1" >&2; exit 1; }

if [ -z "$ARCHIVE" ]; then
    DL="$(xdg-user-dir DOWNLOAD 2>/dev/null || echo "$HOME/Downloads")"
    ARCHIVE="$(ls -t "$HERE"/globo-vivo-gnome50*-v*.zip "$DL"/globo-vivo-gnome50*-v*.zip 2>/dev/null | head -1 || true)"
fi
command -v unzip >/dev/null || fail 'falta o programa unzip.'
command -v glib-compile-schemas >/dev/null || fail 'falta glib-compile-schemas.'
[ -n "$ARCHIVE" ] && [ -f "$ARCHIVE" ] || fail 'arquivo ZIP do Globo Vivo não encontrado. Use: bash instalar.sh arquivo.zip'

mkdir -p "$BASE"
STAGE="$(mktemp -d "$HOME/.local/share/.globo-vivo-novo.XXXXXX")"
BACKUP=''
cleanup() { if [ -n "$STAGE" ]; then rm -rf "$STAGE"; fi; }
trap cleanup EXIT

# 1. Integridade e extração na pasta temporária.
unzip -tq "$ARCHIVE" >/dev/null 2>&1 || fail 'o ZIP está corrompido ou não é um ZIP.'
unzip -oq "$ARCHIVE" -d "$STAGE" || fail 'falha ao extrair o ZIP.'

# 2. Validação do conteúdo.
for f in "${REQUIRED[@]}"; do
    [ -s "$STAGE/$f" ] || fail "o pacote não contém $f."
done
grep -Eq "\"uuid\"[[:space:]]*:[[:space:]]*\"$UUID\"" "$STAGE/metadata.json" || fail "o pacote não é do $UUID."
glib-compile-schemas --strict "$STAGE/schemas" 2>/dev/null || fail 'o schema de configurações é inválido.'
[ -f "$STAGE/schemas/gschemas.compiled" ] || fail 'o schema não foi compilado.'

# 3. Troca: desativa, guarda a versão atual, coloca a nova; se algo falhar, restaura.
if command -v gnome-extensions >/dev/null; then
    for id in "$UUID" "$OLD_UUID"; do
        if gnome-extensions list --enabled 2>/dev/null | grep -qx "$id"; then gnome-extensions disable "$id" || true; fi
    done
fi
if [ -e "$DIR" ]; then
    BACKUP="$(mktemp -d "$HOME/.local/share/.globo-vivo-anterior.XXXXXX")"
    rmdir "$BACKUP"
    mv "$DIR" "$BACKUP" || fail 'não foi possível guardar a versão atual.'
fi
if ! mv "$STAGE" "$DIR"; then
    if [ -n "$BACKUP" ]; then mv "$BACKUP" "$DIR"; fi
    fail 'não foi possível colocar a nova versão; a anterior foi restaurada.'
fi
STAGE=''
if [ -n "$BACKUP" ]; then rm -rf "$BACKUP"; fi
if [ -d "$BASE/$OLD_UUID" ]; then rm -rf "${BASE:?}/$OLD_UUID"; printf 'Versão anterior (%s) removida.\n' "$OLD_UUID"; fi

printf '\nGlobo Vivo instalado em: %s\n' "$DIR"
printf 'Saia da sessão e entre novamente (Wayland). Depois execute:\n'
printf '  gnome-extensions enable %s\n' "$UUID"
printf '  gnome-extensions prefs %s\n' "$UUID"
exit 0
