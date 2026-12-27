#!/bin/sh
# Compila as traduções (po/*.po) para locale/<idioma>/LC_MESSAGES/globo-vivo.mo.
# Para atualizar o modelo depois de mudar textos no código:
#   xgettext -L JavaScript --from-code=UTF-8 --keyword=_ --keyword=ngettext:1,2 --keyword=N_ \
#       --add-comments=Translators -o po/globo-vivo.pot *.js
#   for f in po/*.po; do msgmerge -U --backup=none "$f" po/globo-vivo.pot; done
# (o "%" de "{n}%" faz o xgettext marcar javascript-format e o msgmerge marcar fuzzy:
# confira com msgfmt --statistics; textos fuzzy não entram no .mo.)
set -e
cd "$(dirname "$0")/.."
for po in po/*.po; do
    lang=$(basename "$po" .po)
    mkdir -p "locale/$lang/LC_MESSAGES"
    msgfmt --check -o "locale/$lang/LC_MESSAGES/globo-vivo.mo" "$po"
done
