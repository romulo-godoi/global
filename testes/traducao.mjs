// Testes: usa a tradução para o português do Brasil (a mesma que a extensão carrega),
// para conferir as frases traduzidas. Importar este módulo antes dos testados não é
// necessário: o catálogo vale para todas as chamadas de _() feitas depois.
import fs from 'node:fs';
import {parseMo, useCatalog} from '../i18n.js';

export function useLanguage(lang) {
    if (lang === 'en') {
        useCatalog(null, 'en');
        return;
    }
    const dir = lang === 'pt' ? 'pt_BR' : lang;
    const bytes = fs.readFileSync(new URL(`../locale/${dir}/LC_MESSAGES/globo-vivo.mo`, import.meta.url));
    useCatalog(parseMo(new Uint8Array(bytes)), lang);
}

useLanguage('pt');
