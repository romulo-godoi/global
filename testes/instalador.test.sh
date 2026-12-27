#!/usr/bin/env bash
# F02: pacotes defeituosos nunca podem apagar a instalação anterior.
# Uso: bash testes/instalador.test.sh  (usa um HOME temporário; não toca na instalação real)
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
UUID='globo-vivo@romulogodoi'
FAILS=0
ok() { if [ "$1" = 0 ]; then echo "ok - $2"; else echo "FALHA - $2"; FAILS=$((FAILS+1)); fi; }

FILES="metadata.json extension.js painter.js globeMath.js news.js sources.js rssParser.js timezones.js contexto.js chave.js fontes.js prefsFontes.js clima.js cabos.js icones.js traduz.js lugares.js i18n.js locale.js welcome.js busca.js log.js locale prefs.js stylesheet.css countries.json icons flags schemas/org.gnome.shell.extensions.globo-vivo.gschema.xml"
build() { (cd "$1" && zip -qr "$2" $FILES); }
(cd "$ROOT" && zip -qr "$T/bom.zip" $FILES)
mkdir -p "$T/src" && (cd "$ROOT" && cp -r $FILES "$T/src/" 2>/dev/null; mkdir -p "$T/src/schemas"; cp schemas/*.xml "$T/src/schemas/")

setup_old() {
    export HOME="$T/home"
    rm -rf "$HOME"; mkdir -p "$HOME/.local/share/gnome-shell/extensions/$UUID"
    echo 'versão anterior' > "$HOME/.local/share/gnome-shell/extensions/$UUID/MARCA"
}
still_old() { [ -f "$HOME/.local/share/gnome-shell/extensions/$UUID/MARCA" ]; }
no_leftovers() { ! ls -d "$HOME"/.local/share/.globo-vivo-* >/dev/null 2>&1; }

# 1. arquivo que não é ZIP
setup_old; echo 'lixo' > "$T/falso.zip"
bash "$ROOT/instalar.sh" "$T/falso.zip" >/dev/null 2>&1; rc=$?
[ $rc -ne 0 ] && still_old && no_leftovers; ok $? 'ZIP inválido preserva a instalação anterior'
# 2. ZIP truncado
setup_old; head -c 30000 "$T/bom.zip" > "$T/truncado.zip"
bash "$ROOT/instalar.sh" "$T/truncado.zip" >/dev/null 2>&1; rc=$?
[ $rc -ne 0 ] && still_old && no_leftovers; ok $? 'ZIP corrompido preserva a instalação anterior'
# 3. UUID incorreto
setup_old; rm -rf "$T/u" && cp -r "$T/src" "$T/u" && sed -i 's/globo-vivo@romulogodoi/outro@x/' "$T/u/metadata.json" && build "$T/u" "$T/uuid.zip"
bash "$ROOT/instalar.sh" "$T/uuid.zip" >/dev/null 2>&1; rc=$?
[ $rc -ne 0 ] && still_old && no_leftovers; ok $? 'UUID incorreto preserva a instalação anterior'
# 4. schema quebrado
setup_old; rm -rf "$T/s" && cp -r "$T/src" "$T/s" && sed -i 's/<key name="zoom" type="d">/<key name="zoom" type="QQ">/' "$T/s/schemas/"*.xml && build "$T/s" "$T/schema.zip"
bash "$ROOT/instalar.sh" "$T/schema.zip" >/dev/null 2>&1; rc=$?
[ $rc -ne 0 ] && still_old && no_leftovers; ok $? 'schema quebrado preserva a instalação anterior'
# 5. arquivo obrigatório ausente
setup_old; rm -rf "$T/m" && cp -r "$T/src" "$T/m" && rm "$T/m/news.js" && build "$T/m" "$T/falta.zip" 2>/dev/null
bash "$ROOT/instalar.sh" "$T/falta.zip" >/dev/null 2>&1; rc=$?
[ $rc -ne 0 ] && still_old && no_leftovers; ok $? 'pacote incompleto preserva a instalação anterior'
for missing in cabos.js icones.js traduz.js lugares.js icons/globo-vivo-symbolic.svg; do
    setup_old
    cp "$T/bom.zip" "$T/parcial.zip"
    zip -qd "$T/parcial.zip" "$missing"
    bash "$ROOT/instalar.sh" "$T/parcial.zip" >/dev/null 2>&1; rc=$?
    [ $rc -ne 0 ] && still_old && no_leftovers; ok $? "preserva versão anterior se faltar $missing"
done
# 6. pacote bom substitui e compila
setup_old
bash "$ROOT/instalar.sh" "$T/bom.zip" >/dev/null 2>&1; rc=$?
D="$HOME/.local/share/gnome-shell/extensions/$UUID"
[ $rc -eq 0 ] && ! still_old && [ -f "$D/schemas/gschemas.compiled" ] && [ -f "$D/extension.js" ] && no_leftovers; ok $? 'pacote válido instala, compila o schema e não deixa pastas temporárias'

# 7. a pasta do identificador antigo (até a 3.1) é removida depois de instalar
setup_old; mkdir -p "$HOME/.local/share/gnome-shell/extensions/globo-vivo@local.extensions"
bash "$ROOT/instalar.sh" "$T/bom.zip" >/dev/null 2>&1; rc=$?
[ $rc -eq 0 ] && [ ! -e "$HOME/.local/share/gnome-shell/extensions/globo-vivo@local.extensions" ] && [ -f "$D/locale/ru/LC_MESSAGES/globo-vivo.mo" ]; ok $? 'remove a instalação com o identificador antigo e instala as traduções'

[ $FAILS -eq 0 ] && echo 'instalador: todos os testes passaram' || echo "$FAILS falha(s)"
exit $FAILS
