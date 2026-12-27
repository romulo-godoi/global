// Traduções (gettext). Os textos ficam em inglês no código (padrão do gettext e da loja de
// extensões); as traduções estão em po/*.po, compiladas para locale/*/LC_MESSAGES/globo-vivo.mo.
//
// O idioma do Globo Vivo pode ser diferente do idioma do sistema (escolhido na apresentação
// ou nas preferências), por isso o catálogo .mo é lido aqui mesmo (parseMo) em vez do
// gettext do sistema, que só segue o idioma da sessão. Os módulos puros chamam _() e
// ngettext() daqui; a extensão e as preferências carregam o catálogo ao iniciar. Sem
// catálogo (inglês ou testes), os textos ficam em inglês.

let gettextFn = s => s;
let ngettextFn = (one, many, n) => (n === 1 ? one : many);

export function setTranslator(gettext, ngettext) {
    gettextFn = gettext ?? (s => s);
    ngettextFn = ngettext ?? ((one, many, n) => (n === 1 ? one : many));
}

// Regras de plural de cada idioma (o índice da forma no .po).
const PLURALS = {
    en: n => (n === 1 ? 0 : 1),
    de: n => (n === 1 ? 0 : 1),
    es: n => (n === 1 ? 0 : 1),
    pt: n => (n > 1 ? 1 : 0),
    fr: n => (n > 1 ? 1 : 0),
    ru: n => (n % 10 === 1 && n % 100 !== 11 ? 0
        : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 1 : 2),
};

// Lê um catálogo gettext compilado (.mo). bytes: Uint8Array. Retorna Map(msgid → [formas]).
export function parseMo(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = view.getUint32(0, true);
    const little = magic === 0x950412de;
    if (!little && view.getUint32(0, false) !== 0x950412de) throw new Error('not a gettext catalog');
    const u32 = offset => view.getUint32(offset, little);
    const count = u32(8), originals = u32(12), translations = u32(16);
    const decoder = new TextDecoder('utf-8');
    const text = (table, i) => {
        const length = u32(table + i * 8), offset = u32(table + i * 8 + 4);
        return decoder.decode(bytes.subarray(offset, offset + length));
    };
    const catalog = new Map();
    for (let i = 0; i < count; i++) {
        const id = text(originals, i);
        if (!id) continue; // cabeçalho
        catalog.set(id.split('\0')[0], text(translations, i).split('\0'));
    }
    return catalog;
}

// Usa um catálogo (ou nenhum, para inglês) no idioma lang.
export function useCatalog(catalog, lang = 'en') {
    if (!catalog?.size) {
        setTranslator(null, null);
        return;
    }
    const plural = PLURALS[lang] ?? PLURALS.en;
    setTranslator(
        s => catalog.get(s)?.[0] || s,
        (one, many, n) => {
            const forms = catalog.get(one);
            const form = forms?.[Math.min(plural(n), forms.length - 1)];
            return form || (n === 1 ? one : many);
        });
}

// Pasta do catálogo de cada idioma em locale/ (o português é o do Brasil).
export function catalogDir(lang) {
    return lang === 'pt' ? 'pt_BR' : lang;
}

export function _(text) {
    return gettextFn(text);
}

export function ngettext(one, many, n) {
    return ngettextFn(one, many, n);
}

// Marca um texto para tradução sem traduzir agora (listas fixas, traduzidas na hora do uso).
export function N_(text) {
    return text;
}

// Substitui {nome} pelos valores: fmt(_('{n} sources'), {n: 3}).
export function fmt(text, values = {}) {
    return String(text).replace(/\{(\w+)\}/g, (match, key) => (key in values ? String(values[key]) : match));
}

// Idiomas suportados (notícias, nomes dos países, contexto por IA e interface).
export const LANGUAGES = {
    pt: {native: 'Português', english: 'Brazilian Portuguese', flag: '🇧🇷', locale: 'pt-BR'},
    en: {native: 'English', english: 'English', flag: '🇺🇸', locale: 'en'},
    es: {native: 'Español', english: 'Spanish', flag: '🇪🇸', locale: 'es'},
    fr: {native: 'Français', english: 'French', flag: '🇫🇷', locale: 'fr'},
    de: {native: 'Deutsch', english: 'German', flag: '🇩🇪', locale: 'de'},
    ru: {native: 'Русский', english: 'Russian', flag: '🇷🇺', locale: 'ru'},
};

// 'auto' (ou vazio): o idioma do sistema, se suportado; senão inglês.
export function resolveLang(setting, systemNames = []) {
    return supportedLang(setting) ?? systemLang(systemNames);
}

export function supportedLang(code) {
    const base = String(code ?? '').toLowerCase().split(/[-_.@]/)[0];
    return LANGUAGES[base] ? base : null;
}

// Primeiro idioma suportado da lista do sistema (ex.: ["pt_BR.UTF-8", "pt_BR", "pt", "C"]).
export function systemLang(names = []) {
    for (const name of names) {
        const lang = supportedLang(name);
        if (lang) return lang;
    }
    return 'en';
}

// País sugerido pelo idioma do sistema (pt_BR → BR, de_AT → AT).
export function localeCountry(names = []) {
    for (const name of names) {
        const m = /^[a-z]{2,3}_([A-Z]{2})/.exec(name);
        if (m) return m[1];
    }
    return null;
}

// Locale BCP 47 para Intl (datas, nomes de países) a partir do idioma escolhido.
export function intlLocale(lang) {
    return LANGUAGES[lang]?.locale ?? 'en';
}
