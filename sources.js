// Estratégia de busca de manchetes: fontes, ordem de consulta e ranking.
// Módulo puro (sem GNOME), testado com Node. A rede é injetada por news.js.
import {parseFeed, cleanText, safeLink, safeImage, hostOf} from './rssParser.js';
import {WORLD_SOURCES, worldSources, depthOf, pressFor, isPressHost, customSources, siteSearch} from './fontes.js';
import {_, ngettext, fmt, LANGUAGES, supportedLang, intlLocale} from './i18n.js';
import {PLACES, WEAK_PLACES, NAME_CLASHES} from './lugares.js';

export {WORLD_SOURCES};

// Edições nacionais do Google Notícias: [idioma, idioma do ceid, hl].
export const EDITIONS = {
    AE: [['ar', 'ar', 'ar']], AR: [['es', 'es-419', 'es-419']], AT: [['de', 'de', 'de']],
    AU: [['en', 'en', 'en-AU']], BD: [['bn', 'bn', 'bn']], BE: [['fr', 'fr', 'fr'], ['nl', 'nl', 'nl']],
    BG: [['bg', 'bg', 'bg']], BR: [['pt', 'pt-419', 'pt-BR']], BW: [['en', 'en', 'en-BW']],
    CA: [['en', 'en', 'en-CA'], ['fr', 'fr', 'fr-CA']], CH: [['de', 'de', 'de'], ['fr', 'fr', 'fr']],
    CL: [['es', 'es-419', 'es-419']], CN: [['zh', 'zh-Hans', 'zh-CN']], CO: [['es', 'es-419', 'es-419']],
    CU: [['es', 'es-419', 'es-419']], CZ: [['cs', 'cs', 'cs']], DE: [['de', 'de', 'de']],
    EG: [['ar', 'ar', 'ar']], ES: [['es', 'es', 'es']], ET: [['en', 'en', 'en-ET']], FR: [['fr', 'fr', 'fr']],
    GB: [['en', 'en', 'en-GB']], GH: [['en', 'en', 'en-GH']], GR: [['el', 'el', 'el']], HU: [['hu', 'hu', 'hu']],
    ID: [['id', 'id', 'id']], IE: [['en', 'en', 'en-IE']], IL: [['he', 'he', 'he'], ['en', 'en', 'en-IL']],
    IN: [['en', 'en', 'en-IN'], ['hi', 'hi', 'hi']], IT: [['it', 'it', 'it']], JP: [['ja', 'ja', 'ja']],
    KE: [['en', 'en', 'en-KE']], KR: [['ko', 'ko', 'ko']], LB: [['ar', 'ar', 'ar']], LT: [['lt', 'lt', 'lt']],
    LV: [['lv', 'lv', 'lv']], MA: [['fr', 'fr', 'fr']], MX: [['es', 'es-419', 'es-419']],
    MY: [['en', 'en', 'en-MY'], ['ms', 'ms', 'ms']], NA: [['en', 'en', 'en-NA']], NG: [['en', 'en', 'en-NG']],
    NL: [['nl', 'nl', 'nl']], NO: [['no', 'no', 'no']], NZ: [['en', 'en', 'en-NZ']],
    PE: [['es', 'es-419', 'es-419']], PH: [['en', 'en', 'en-PH']], PK: [['en', 'en', 'en-PK']],
    PL: [['pl', 'pl', 'pl']], PT: [['pt', 'pt-150', 'pt-PT']], RO: [['ro', 'ro', 'ro']], RS: [['sr', 'sr', 'sr']],
    RU: [['ru', 'ru', 'ru']], SA: [['ar', 'ar', 'ar']], SE: [['sv', 'sv', 'sv']], SG: [['en', 'en', 'en-SG']],
    SI: [['sl', 'sl', 'sl']], SK: [['sk', 'sk', 'sk']], SN: [['fr', 'fr', 'fr']], TH: [['th', 'th', 'th']],
    TR: [['tr', 'tr', 'tr']], TW: [['zh-TW', 'zh-Hant', 'zh-TW']], TZ: [['en', 'en', 'en-TZ']],
    UA: [['uk', 'uk', 'uk'], ['ru', 'ru', 'ru']], UG: [['en', 'en', 'en-UG']],
    US: [['en', 'en', 'en-US'], ['es', 'es-419', 'es-419']], VE: [['es', 'es-419', 'es-419']],
    VN: [['vi', 'vi', 'vi']], ZA: [['en', 'en', 'en-ZA']], ZW: [['en', 'en', 'en-ZW']],
};

// Edição usada para buscar notícias em um idioma (quando o país não tem edição própria).
const LANGUAGE_SEARCH = {
    pt: ['BR', 'pt-419', 'pt-BR'], en: ['US', 'en', 'en-US'], es: ['MX', 'es-419', 'es-419'],
    fr: ['FR', 'fr', 'fr'], de: ['DE', 'de', 'de'], it: ['IT', 'it', 'it'], ar: ['EG', 'ar', 'ar'],
    ru: ['RU', 'ru', 'ru'], zh: ['CN', 'zh-Hans', 'zh-CN'], 'zh-TW': ['TW', 'zh-Hant', 'zh-TW'],
    ja: ['JP', 'ja', 'ja'], ko: ['KR', 'ko', 'ko'], nl: ['NL', 'nl', 'nl'], sv: ['SE', 'sv', 'sv'],
    no: ['NO', 'no', 'no'], pl: ['PL', 'pl', 'pl'], cs: ['CZ', 'cs', 'cs'], sk: ['SK', 'sk', 'sk'],
    sl: ['SI', 'sl', 'sl'], sr: ['RS', 'sr', 'sr'], hu: ['HU', 'hu', 'hu'], ro: ['RO', 'ro', 'ro'],
    bg: ['BG', 'bg', 'bg'], el: ['GR', 'el', 'el'], tr: ['TR', 'tr', 'tr'], he: ['IL', 'he', 'he'],
    uk: ['UA', 'uk', 'uk'], lt: ['LT', 'lt', 'lt'], lv: ['LV', 'lv', 'lv'], th: ['TH', 'th', 'th'],
    vi: ['VN', 'vi', 'vi'], id: ['ID', 'id', 'id'], ms: ['MY', 'ms', 'ms'], bn: ['BD', 'bn', 'bn'],
    hi: ['IN', 'hi', 'hi'],
};

// Domínios nacionais que não seguem o código ISO.
const TLD = {GB: 'uk', XK: 'xk', XN: 'ct.tr', XS: 'so'};

const STOPWORDS = new Set(('the and for with from that this are was were has have will after over into about ' +
    'como para com uma por que dos das nos nas sobre após mais pelo pela entre ' +
    'los las del con una para por que sus como más ' +
    'les des une pour dans sur avec par est aux ' +
    'der die das und mit von für ist den dem ein eine').split(' '));

const HOUR = 3600000;

export function baseLang(lang) {
    return String(lang || '').toLowerCase().split(/[-_]/)[0];
}

// Sem acentos e em minúsculas. Texto só com ASCII (a maioria dos títulos em inglês) não
// tem o que decompor: só as minúsculas, sem passar pela normalização Unicode.
const NOT_ASCII = /[^\x00-\x7f]/;
export function normalize(text) {
    const lower = String(text).toLowerCase();
    return NOT_ASCII.test(lower) ? lower.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : lower;
}

export function tokens(text) {
    return new Set(normalize(text).split(/[^\p{L}\p{N}]+/u)
        .filter(t => t.length > 2 && !STOPWORDS.has(t)));
}

export function similarity(a, b) {
    if (!a.size || !b.size) return 0;
    let common = 0;
    for (const t of a) if (b.has(t)) common++;
    return common / Math.min(a.size, b.size);
}

export function countryNames(country) {
    const q = country.q ?? {};
    return [...new Set([country.pt, country.n, country.nat, q.pt, q.en, q.nat].filter(Boolean))];
}

// ---------- termos de lugar ----------
// Um termo ("Tbilisi", "georgian*", "EUA") vira um trecho de expressão regular. Siglas em
// maiúsculas valem só escritas assim (no título original); o resto é comparado sem
// acentos nem maiúsculas. Sempre palavra inteira: "Niger" não casa com "Nigeria".
function termParts(term) {
    const prefix = term.endsWith('*');
    const raw = prefix ? term.slice(0, -1) : term;
    const caseSensitive = /^[\p{Lu}.\d-]{2,6}$/u.test(raw) && /\p{Lu}/u.test(raw);
    const text = caseSensitive ? raw : normalize(raw);
    return {caseSensitive, text, body: escapeRegExp(text) + (prefix ? '\\p{L}*' : '')};
}

const EDGE_L = '(^|[^\\p{L}\\p{N}])', EDGE_R = '(?![\\p{L}\\p{N}])';

// Lista de termos → função (título, título dobrado) → true se algum aparece.
export function termTester(terms = []) {
    const exact = [], folded = [];
    for (const term of terms) {
        const p = termParts(term);
        if (!p.text) continue;
        (p.caseSensitive ? exact : folded).push(p.body);
    }
    const reExact = exact.length ? new RegExp(`${EDGE_L}(?:${exact.join('|')})${EDGE_R}`, 'u') : null;
    const reFolded = folded.length ? new RegExp(`${EDGE_L}(?:${folded.join('|')})${EDGE_R}`, 'u') : null;
    return (title, foldedTitle = normalize(title)) => !!(reExact?.test(title) || reFolded?.test(foldedTitle));
}

// Conflitos de nome já compilados, por país (ver NAME_CLASHES em lugares.js).
const clashCache = new Map();
function clashOf(code) {
    if (!NAME_CLASHES[code]) return null;
    if (!clashCache.has(code)) {
        const c = NAME_CLASHES[code];
        const notText = (c.not ?? []).filter(t => typeof t === 'string').map(t => normalize(t)).sort((a, b) => b.length - a.length);
        clashCache.set(code, {
            strict: !!c.strict,
            notText,
            notRegex: (c.not ?? []).filter(t => t instanceof RegExp).map(re => new RegExp(re.source, `${re.flags.replace('g', '')}g`)),
            sure: c.sure ? termTester(c.sure) : null,
            avoid: c.avoid ? termTester(c.avoid) : null,
        });
    }
    return clashCache.get(code);
}

// Título dobrado (sem acentos, minúsculo) com as expressões em que o nome NÃO é o país
// apagadas (trocadas por espaços, mantendo as posições): "South Sudan" não conta como Sudão.
export function maskClashes(code, title, folded = normalize(title)) {
    const c = clashOf(code);
    if (!c) return folded;
    let out = folded;
    const blank = (start, length) => {
        out = out.slice(0, start) + ' '.repeat(length) + out.slice(start + length);
    };
    for (const phrase of c.notText) {
        let at = out.indexOf(phrase);
        while (at >= 0) {
            blank(at, phrase.length);
            at = out.indexOf(phrase, at + phrase.length);
        }
    }
    for (const re of c.notRegex) {
        re.lastIndex = 0;
        for (const m of String(title).matchAll(re)) {
            const start = normalize(String(title).slice(0, m.index)).length;
            blank(start, normalize(m[0]).length);
        }
    }
    return out;
}

// Para países com nome de outro lugar: 'sure' (cita algo que só é do país), 'avoid' (cita
// o outro lugar), 'unknown' (só o nome), ou null (país sem esse problema).
export function clashVerdict(code, text) {
    const c = clashOf(code);
    if (!c || (!c.sure && !c.avoid)) return null;
    const folded = normalize(text);
    if (c.sure?.(text, folded)) return 'sure';
    if (c.avoid?.(text, folded)) return 'avoid';
    return 'unknown';
}

export function isStrictName(code) {
    return !!clashOf(code)?.strict;
}

// Consulta de busca do país: os nomes (e termos que só existem lá, como a capital, quando o
// nome é ambíguo), menos as palavras do outro sentido do nome.
export function searchQuery(country, lang) {
    const clash = NAME_CLASHES[country.c];
    let q = quoted([...queryNames(country, lang), ...(clash?.query ?? [])]);
    const minus = clash?.minus?.[baseLang(lang)];
    if (minus?.length) q += ` ${minus.map(m => (/\s/.test(m) ? `-"${m}"` : `-${m}`)).join(' ')}`;
    return q;
}

// Idioma das notícias: um dos seis suportados (o inglês na falta de outro).
export function newsLang(lang) {
    return supportedLang(lang) ?? 'en';
}

// Nome do país em qualquer idioma, pelos dados do Unicode (CLDR) que o JavaScript já traz.
const displayNames = new Map();
export function localName(code, lang) {
    try {
        let names = displayNames.get(lang);
        if (!names) {
            names = new Intl.DisplayNames([intlLocale(lang)], {type: 'region'});
            displayNames.set(lang, names);
        }
        const name = names.of(code);
        return name && name !== code ? name : null;
    } catch (_e) {
        return null;
    }
}

export function nameFor(country, lang) {
    const base = baseLang(lang);
    if (base === 'pt') return country.pt ?? country.n;
    if (base === 'en') return country.n;
    if (base === baseLang(country.l) && country.nat) return country.nat;
    if (LANGUAGES[base]) return localName(country.c, base) ?? country.n;
    return country.nat ?? country.n;
}

function queryNames(country, lang) {
    const base = baseLang(lang);
    const key = base === 'pt' ? 'pt' : base === 'en' ? 'en' : base === baseLang(country.l) ? 'nat' : null;
    return [...new Set([nameFor(country, lang), key ? country.q?.[key] : null].filter(Boolean))];
}

// Edição do Google Notícias para buscar no idioma do usuário: a do país dele, se existir
// nesse idioma (ex.: português de Portugal), senão a edição padrão do idioma.
export function searchEdition(lang, home = null) {
    const edition = home ? (EDITIONS[home] ?? []).find(e => baseLang(e[0]) === lang) : null;
    return edition ? [home, edition[1], edition[2]] : LANGUAGE_SEARCH[lang] ?? LANGUAGE_SEARCH.en;
}

// Mercado do Bing para o idioma (e o país do usuário, quando combinam).
const BING_MARKETS = {pt: ['pt-BR', 'BR'], en: ['en-US', 'US'], es: ['es-ES', 'ES'], fr: ['fr-FR', 'FR'],
    de: ['de-DE', 'DE'], ru: ['ru-RU', 'RU']};
export function bingMarket(lang, home = null) {
    if (home && (EDITIONS[home] ?? []).some(e => baseLang(e[0]) === lang)) return [`${lang}-${home}`, home];
    return BING_MARKETS[lang] ?? BING_MARKETS.en;
}

function quoted(names) {
    const q = names.map(n => `"${n.replace(/"/g, '')}"`);
    return q.length > 1 ? `(${q.join(' OR ')})` : q[0];
}

export function googleTopURL(cc, edition) {
    const [, ceid, hl] = edition;
    return `https://news.google.com/rss?hl=${hl}&gl=${cc}&ceid=${cc}:${ceid}`;
}

export function googleSearchURL(query, searchEdition, window = '1d') {
    const [cc, ceid, hl] = searchEdition;
    const q = encodeURIComponent(`${query} when:${window}`);
    return `https://news.google.com/rss/search?q=${q}&hl=${hl}&gl=${cc}&ceid=${cc}:${ceid}`;
}

export function bingURL(query, lang, cc) {
    const params = [`q=${encodeURIComponent(query)}`, 'format=rss',
        `setlang=${encodeURIComponent(lang)}`, `cc=${encodeURIComponent(cc)}`,
        `qft=${encodeURIComponent('interval="7"')}`];
    return `https://www.bing.com/news/search?${params.join('&')}`;
}

export function gdeltURL(fips) {
    const q = encodeURIComponent(`sourcecountry:${fips}`);
    return `https://api.gdeltproject.org/api/v2/doc/doc?query=${q}&mode=artlist&format=json&maxrecords=40&timespan=1d&sort=hybridrel`;
}

const GDELT_LANG = {english: 'en', portuguese: 'pt', spanish: 'es', french: 'fr', german: 'de', italian: 'it',
    russian: 'ru', arabic: 'ar', chinese: 'zh', japanese: 'ja', korean: 'ko', turkish: 'tr', dutch: 'nl'};

export function parseGdelt(text) {
    let json;
    try { json = JSON.parse(text); } catch (_e) { return []; }
    const out = [];
    for (const a of Array.isArray(json?.articles) ? json.articles : []) {
        const title = cleanText(String(a.title ?? ''));
        const link = safeLink(String(a.url ?? ''));
        if (!title || !link) continue;
        const m = String(a.seendate ?? '').match(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/);
        const date = m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : 0;
        const domain = String(a.domain ?? hostOf(link)).toLowerCase().replace(/^www\./, '');
        const image = safeImage(String(a.socialimage ?? ''));
        out.push({title, link, source: domain, host: domain, date, cluster: 0,
            lang: GDELT_LANG[String(a.language ?? '').toLowerCase()] ?? 'auto', ...(image ? {image} : {})});
    }
    return out;
}

export function googleTopicURL(cc, edition, topic) {
    const [, ceid, hl] = edition;
    return `https://news.google.com/rss/headlines/section/topic/${topic}?hl=${hl}&gl=${cc}&ceid=${cc}:${ceid}`;
}

// Fontes consultadas para um país. "phase 1" = consultadas juntas, logo de início;
// "phase 2" = só se o consenso da fase 1 for fraco; "stale" = últimos 7 dias.
export function buildPlan(country, options = {}) {
    const lang = newsLang(options.lang);
    const native = country.l ?? 'en';
    const nativeBase = baseLang(native);
    const editions = EDITIONS[country.c] ?? [];
    const plan = [];
    const name = nameFor(country, lang);
    const editionLabel = fmt(_('Google News ({country} edition)'), {country: name});
    const nationLabel = fmt(_('Google News (National, {country})'), {country: name});
    const home = options.home ?? null;
    const own = editions.find(e => baseLang(e[0]) === lang);
    // Edição nacional: destaques + editoria "Nacional" (política, economia, sociedade),
    // que não mistura esporte e entretenimento.
    if (own) {
        plan.push({id: 'edition', type: 'top', phase: 1, lang: own[0], weight: 3.2, voice: 1,
            url: googleTopURL(country.c, own), via: editionLabel});
        plan.push({id: 'nation', type: 'top', phase: 1, lang: own[0], weight: 3.2, voice: 1.2,
            url: googleTopicURL(country.c, own, 'NATION'), via: nationLabel});
    }
    const nativeEdition = editions.find(e => e[0] === native) ??
        editions.find(e => baseLang(e[0]) === nativeBase) ?? editions[0];
    if (nativeEdition && nativeEdition !== own) {
        plan.push({id: 'native-edition', type: 'top', phase: 1, lang: nativeEdition[0], weight: 2.9, voice: 1,
            url: googleTopURL(country.c, nativeEdition), via: editionLabel});
        plan.push({id: 'native-nation', type: 'top', phase: 1, lang: nativeEdition[0], weight: 2.9, voice: 1.2,
            url: googleTopicURL(country.c, nativeEdition, 'NATION'), via: nationLabel});
    }
    // Imprensa nacional: os principais veículos do país numa busca só (site:a OR site:b…),
    // na edição do Google do próprio país (ou do idioma dele).
    const press = pressFor(country.c, options.disabled);
    if (press.length) {
        // Sem edição nem busca no idioma do país (ex.: georgiano): a busca em inglês, que
        // também acha os veículos do país (muitos publicam em inglês).
        const nativeSearch = LANGUAGE_SEARCH[native] ?? LANGUAGE_SEARCH[nativeBase];
        const own = nativeEdition ? [country.c, nativeEdition[1], nativeEdition[2]] : nativeSearch ?? LANGUAGE_SEARCH.en;
        if (own) {
            plan.push({id: 'press', type: 'press', phase: 1, lang: nativeEdition?.[0] ?? (nativeSearch ? native : 'auto'), weight: 2.6, voice: 1.1,
                domains: press, health: `p:${country.c}`, url: siteSearch(press.slice(0, 10), own),
                via: press.length > 1 ? fmt(_('press of {n} outlets'), {n: press.length}) : _('national press')});
        }
    }
    // Suas fontes para este país (feeds adicionados nas preferências).
    for (const c of customSources(options.custom, country.c))
        plan.push({id: c.id, type: 'feed', phase: 1, lang: native, weight: 2.8, voice: 1, health: c.id, url: c.url, via: c.name});
    const hasEdition = plan.length > 0;
    plan.push({id: 'search', type: 'search', timeout: 7000, phase: hasEdition ? 2 : 1, lang, weight: 1.3, voice: .7,
        url: googleSearchURL(searchQuery(country, lang), searchEdition(lang, home)),
        via: _('Google News (search)')});
    if (nativeBase !== lang) {
        const edition = LANGUAGE_SEARCH[native] ?? LANGUAGE_SEARCH[nativeBase];
        if (edition && !nativeEdition)
            plan.push({id: 'native-search', type: 'search', timeout: 7000, phase: 1, lang: native, weight: 1.4, voice: .8,
                url: googleSearchURL(searchQuery(country, native), edition),
                via: _('Google News (local press)')});
        if (options.bing !== false)
            plan.push({id: 'bing-native', type: 'search', timeout: 7000, phase: hasEdition ? 2 : 1, lang: native, weight: 1.3, voice: .8,
                url: bingURL(NAME_CLASHES[country.c] ? searchQuery(country, native) : nameFor(country, native), native, country.c),
                via: _('Bing News (local press)')});
    }
    if (options.bing !== false)
        plan.push({id: 'bing', type: 'search', timeout: 7000, phase: 2, lang, weight: 1.1, voice: .6,
            url: bingURL(NAME_CLASHES[country.c] ? searchQuery(country, lang) : nameFor(country, lang), ...bingMarket(lang, home)),
            via: _('Bing News')});
    if (options.gdelt !== false && country.f)
        plan.push({id: 'gdelt', type: 'gdelt', timeout: 7000, phase: 2, lang: 'auto', weight: 1.2, voice: .8,
            url: gdeltURL(country.f), via: _('GDELT (press in the country)')});
    if (lang !== 'en')
        plan.push({id: 'search-en', type: 'search', timeout: 7000, phase: 2, lang: 'en', weight: .9, voice: .5,
            url: googleSearchURL(searchQuery(country, 'en'), LANGUAGE_SEARCH.en),
            via: _('Google News (search in English)')});
    plan.push({id: 'week', type: 'search', phase: 3, lang, weight: .4, voice: .4, stale: true,
        url: googleSearchURL(searchQuery(country, lang), searchEdition(lang, home), '7d'),
        via: _('Google News (last 7 days)')});
    for (const stage of plan) stage.health ??= `service:${stage.id}`;
    return plan;
}

// Quanto a manchete cita o país: 1 = pelo nome (palavra inteira, fora das expressões em
// que o nome é de outro lugar) ou por um termo que só existe lá; .6 = uma flexão do nome
// ("Brasil" → "brasileiros"); 0 = não cita.
const mentionCache = new Map();
export function mentionScore(title, country) {
    const folded = maskClashes(country.c, title);
    let res = mentionCache.get(country.c);
    if (!res) {
        const names = countryNames(country).map(n => normalize(n)).filter(n => n.length >= 3);
        const whole = names.map(escapeRegExp);
        const stems = names.filter(n => n.length >= 6).map(n => escapeRegExp(n.slice(0, 5)));
        res = {
            whole: whole.length ? new RegExp(`${EDGE_L}(?:${whole.join('|')})${EDGE_R}`, 'u') : null,
            stem: stems.length ? new RegExp(`${EDGE_L}(?:${stems.join('|')})`, 'u') : null,
        };
        mentionCache.set(country.c, res);
    }
    if (res.whole?.test(folded) || clashVerdict(country.c, title) === 'sure') return 1;
    return res.stem?.test(folded) ? .6 : 0;
}

export function isLocalHost(host, country) {
    if (!host) return false;
    const tld = TLD[country.c] ?? country.c.toLowerCase();
    return host === tld || host.endsWith(`.${tld}`);
}

// Política de tempo (vale para a escolha e para os rótulos do cartão):
// "manchete de hoje" = publicada nas últimas 24 horas; reserva = até 7 dias, sinalizada.
export const FRESH_HOURS = 24;
export const RECENT_HOURS = 48;
export const MAX_AGE_HOURS = 168;

export function normalizeUrl(link) {
    const m = String(link).match(/^https?:\/\/([^/?#]+)([^?#]*)(\?[^#]*)?/i);
    if (!m) return String(link);
    const host = m[1].toLowerCase().replace(/^www\./, '');
    const path = m[2].replace(/\/+$/, '');
    const query = (m[3] ?? '').slice(1).split('&')
        .filter(p => p && !/^(utm_|oc=|ocid=|cmpid=|fbclid=|gclid=)/i.test(p)).sort().join('&');
    return `${host}${path}${query ? `?${query}` : ''}`;
}

export function outletOf(item) {
    return item.host || normalize(item.source || '').replace(/[^\p{L}\p{N}]+/gu, '') || normalizeUrl(item.link).split('/')[0];
}

// Remove repetições antes de pontuar: mesma URL, ou mesmo título no mesmo veículo.
export function dedupeItems(items) {
    const urls = new Set(), titles = new Set(), out = [];
    for (const item of items) {
        const url = normalizeUrl(item.link);
        const title = `${outletOf(item)}|${normalize(item.title).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`;
        if (urls.has(url) || titles.has(title)) continue;
        urls.add(url);
        titles.add(title);
        out.push(item);
    }
    return out;
}

// Pontua os itens de uma etapa. Edições: ordem editorial manda; buscas: consenso
// entre veículos DIFERENTES, imprensa local, menção ao país e frescor.
// Itens com mais de 7 dias ou datados no futuro são descartados.
export function scoreItems(rawItems, stage, country, now = Date.now()) {
    const items = dedupeItems(rawItems);
    const toks = items.map(i => tokens(i.title));
    const outlets = items.map(outletOf);
    return items.map((item, index) => {
        const age = item.date ? (now - item.date) / HOUR : null;
        if (age !== null && (age < -2 || age > MAX_AGE_HOURS)) return null;
        let fresh;
        if (age === null) fresh = -.8;
        else if (age <= FRESH_HOURS) fresh = 1 - Math.max(0, age) / 48;
        else if (age <= RECENT_HOURS) fresh = .15;
        else fresh = stage.stale ? .05 : -1.2;
        const others = new Set();
        for (let j = 0; j < items.length; j++) {
            if (j === index || outlets[j] === outlets[index]) continue;
            if (similarity(toks[index], toks[j]) >= .34) others.add(outlets[j]);
        }
        const consensus = others.size;
        const local = isLocalHost(item.host, country) ? 1 : 0;
        let score = stage.weight + fresh;
        if (stage.type === 'top') {
            score += Math.max(0, 1 - index * .18) + Math.min(item.cluster ?? 0, 8) * .05;
        } else {
            const mention = mentionScore(item.title, country);
            score += .55 * local + .35 * mention + .3 * Math.min(consensus, 5) + Math.max(0, .3 - index * .03);
            if (!local && !mention && stage.type !== 'gdelt') score -= .9;
        }
        return {...item, lang: item.lang && item.lang !== 'auto' ? item.lang : stage.lang,
            score, age, local: !!local, consensus, stage: stage.id, via: stage.via, kind: stage.type};
    }).filter(Boolean).sort((a, b) => b.score - a.score);
}

export function isFresh(item) {
    return !!item && item.age !== null && item.age <= FRESH_HOURS;
}

// Quando uma etapa é boa o suficiente para parar de consultar outras fontes.
// Só uma notícia das últimas 24 h encerra a procura.
export function isConvincing(best, stage) {
    if (!isFresh(best) || stage.stale) return false;
    if (stage.type === 'top') return true;
    return best.score >= stage.weight + 1.5 && (best.local || best.consensus >= 1 || stage.type === 'gdelt');
}

export function pickExtras(items, best, max = 3) {
    const chosen = [];
    const seen = [tokens(best.title)];
    for (const item of items) {
        if (item === best || item.link === best.link || item.age === null || item.age > RECENT_HOURS) continue;
        const t = tokens(item.title);
        if (seen.some(s => similarity(s, t) >= .5)) continue;
        seen.push(t);
        chosen.push({title: item.title, link: item.link, source: item.source, date: item.date, lang: item.lang});
        if (chosen.length >= max) break;
    }
    return chosen;
}

function itemsFor(stage, text) {
    if (Array.isArray(text)) return text;
    return stage.type === 'gdelt' ? parseGdelt(text) : parseFeed(text);
}

// Categorias de falha: offline (rede), timeout, rate (HTTP 429), server (5xx/4xx/conteúdo
// inválido), empty (fontes responderam sem notícias). "offline" só com evidência de rede.
export const FAILURE_MESSAGES = {
    get offline() { return _('No internet connection.'); },
    get timeout() { return _('The sources took too long to answer. Try again.'); },
    get rate() { return _('The sources are limiting requests for now. Try again in a few minutes.'); },
    get server() { return _('The news sources are not responding properly right now.'); },
    get empty() { return _('No news from the last 7 days was found for this country.'); },
};

export function classifyFailure(errors, responded, timedOut) {
    const kinds = errors.map(e => e.kind ?? 'other');
    let kind;
    if (timedOut) kind = 'timeout';
    else if (responded > 0) kind = 'empty';
    else if (kinds.length && kinds.every(k => k === 'timeout')) kind = 'timeout';
    else if (kinds.length && kinds.every(k => k === 'network')) kind = 'offline';
    else if (kinds.includes('rate')) kind = 'rate';
    else if (kinds.length) kind = kinds.every(k => k === 'network' || k === 'timeout') ? 'timeout' : 'server';
    else kind = 'empty';
    const error = new Error(FAILURE_MESSAGES[kind]);
    error.kind = kind;
    error.offline = kind === 'offline';
    error.details = errors.map(e => `${e.via}: ${e.message}`);
    return error;
}

// ---------- assuntos "leves" ----------
// Esporte, entretenimento e serviço (loteria, horóscopo, receitas, ofertas) raramente
// são "a manchete do dia". Não são excluídos: perdem pontos, e só vencem com grande
// consenso (ex.: final de Copa do Mundo).
const SOFT_HOSTS = {
    esporte: /(^|\.)(ge\.globo\.com|lance\.com\.br|espn\.[a-z.]+|goal\.com|marca\.com|as\.com|ole\.com\.ar|sportv|gazetaesportiva|placar|skysports|olympics\.com|fifa\.com|uefa\.com|nba\.com)/,
    entretenimento: /(^|\.)(gshow\.globo\.com|purepeople|ofuxico|contigo|caras\.|quem\.globo|tmz\.com|people\.com|eonline\.com|variety\.com|hollywoodreporter)/,
};
const SOFT_PATHS = {
    esporte: /\/(esporte|esportes|sport|sports|futebol|football|soccer|deportes|calcio|fussball)(\/|$)/,
    entretenimento: /\/(entretenimento|pop-arte|celebridades|famosos|tv-e-novelas|entertainment|celebrity|lifestyle|gente)(\/|$)/,
    servico: /\/(loterias?|horoscopo|receitas?|gastronomia|ofertas|compras|horoscope|recipes?|deals|shopping)(\/|$)/,
};
const SOFT_WORDS = {
    esporte: ['escalacao', 'escalado', 'rodada', 'brasileirao', 'libertadores', 'sul-americana', 'copa do brasil',
        'campeonato', 'futebol', 'gols', 'goleiro', 'zagueiro', 'atacante', 'tecnico do', 'treinador',
        'flamengo', 'palmeiras', 'corinthians', 'vasco', 'fluminense', 'botafogo', 'gremio', 'cruzeiro', 'santos fc',
        'sao paulo fc', 'atletico-mg', 'premier league', 'champions league', 'la liga', 'bundesliga', 'serie a',
        'nba', 'nfl', 'mlb', 'formula 1', 'f1', 'grande premio', 'grand prix', 'tenis', 'tennis', 'striker', 'midfielder', 'lineup', 'transfer window', 'futbol', 'seleccion', 'placar'],
    entretenimento: ['bbb', 'big brother', 'a fazenda', 'novela', 'celebridade', 'famosos', 'atriz',
        'cantora', 'cantor', 'influenciadora', 'netflix', 'trailer', 'bilheteria', 'celebrity', 'box office',
        'kardashian', 'grammy',],
    servico: ['mega-sena', 'megasena', 'quina', 'lotofacil', 'lotomania', 'loteria', 'resultado do concurso',
        'horoscopo', 'signo', 'receita', 'promocao', 'cupom', 'black friday', 'ofertas', 'horoscope', 'lottery',
        'recipe', 'deals', 'como assistir', 'onde assistir', 'ao vivo e online', 'how to watch', 'palpite'],
};
// Placar de jogo: "Flamengo x Palmeiras", "Brasil 2 x 1 Chile".
const MATCHUP = /\b[\p{Lu}][\p{L}-]+ (\d+ )?x( \d+)? [\p{Lu}][\p{L}-]+/u;
// As palavras de cada assunto numa expressão só (antes, ~90 buscas de texto por manchete;
// no ranking do top 10 são mais de mil manchetes de uma vez).
const SOFT_TESTS = [
    Object.entries(SOFT_HOSTS),
    Object.entries(SOFT_PATHS),
    Object.entries(SOFT_WORDS).map(([kind, words]) => [kind, new RegExp(` (?:${words.map(escapeRegExp).join('|')}) `)]),
];

export function softKind(item) {
    const host = item.host || hostOf(item.link || '');
    const path = (String(item.link || '').match(/^https?:\/\/[^/]+(\/[^?#]*)/)?.[1] ?? '').toLowerCase();
    if (/(^|\.)bbc\.co\.uk$/i.test(host) && /^\/sport(?:\/|$)/.test(path)) return 'esporte';
    for (const [kind, re] of SOFT_TESTS[0]) if (re.test(host)) return kind;
    for (const [kind, re] of SOFT_TESTS[1]) if (re.test(path)) return kind;
    // " x " é obrigatório num placar: sem ele, nem tenta a expressão (cara, com Unicode).
    if (item.title.includes(' x ') && MATCHUP.test(item.title)) return 'esporte';
    const text = ` ${normalize(item.title).replace(/[^\p{L}\p{N}-]+/gu, ' ')} `;
    for (const [kind, re] of SOFT_TESTS[2]) if (re.test(text)) return kind;
    return null;
}

// Agrupa as manchetes de todas as fontes do país em histórias e pontua cada uma:
// destaque em cada fonte, número de veículos diferentes, cobertura indicada pelo
// Google, frescor e imprensa local; assuntos leves perdem pontos.
export function rankCountryStories(results, country, options = {}) {
    const now = options.now ?? Date.now();
    const match = options.match;
    const entries = [];
    const avoided = [];
    for (const {stage, items} of results) {
        let rank = 0;
        for (const item of dedupeItems(items)) {
            const age = item.date ? (now - item.date) / HOUR : null;
            if (age !== null && (age < -2 || age > MAX_AGE_HOURS)) continue;
            const toks = storyTokens(item.title);
            // Imprensa nacional e suas fontes falam do próprio país: não precisam citá-lo.
            const national = stage.type === 'press' || stage.type === 'feed';
            const local = isLocalHost(item.host, country) || (stage.type === 'press' && isPressHost(item.host, stage.domains)) ||
                stage.type === 'feed';
            const lang = item.lang && item.lang !== 'auto' ? item.lang : stage.lang;
            let mention = stage.type === 'top' || national ? 1 : mentionScore(item.title, country);
            // Nome de país que também é de outro lugar (a Geórgia e o estado americano): nas
            // buscas, o que fala do outro lugar sai; o que só cita o nome fica sob suspeita.
            let doubt = false;
            if (!national && !local && stage.type !== 'top' && stage.type !== 'gdelt' && baseLang(lang) !== baseLang(country.l)) {
                const verdict = clashVerdict(country.c, `${item.title} ${item.summary ?? ''}`);
                if (verdict === 'avoid') {
                    avoided.push(toks);
                    continue;
                }
                if (verdict === 'unknown' && isStrictName(country.c)) {
                    doubt = true;
                    mention = Math.min(mention, .5);
                }
            }
            entries.push({...item, outlet: item.source, stage, rank: rank++, age, toks,
                places: new Set([...toks].filter(t => match?.places?.has(t))),
                country: null, soft: softKind(item), local, mention, doubt, lang});
            if (rank >= 30) break;
        }
    }
    // Uma manchete duvidosa parecida com uma descartada é da mesma história do outro lugar.
    if (avoided.length) {
        for (let i = entries.length - 1; i >= 0; i--)
            if (entries[i].doubt && avoided.some(a => overlap(entries[i].toks, a).ratio >= .3)) entries.splice(i, 1);
    }
    const df = new Map();
    for (const e of entries) for (const t of e.toks) df.set(t, (df.get(t) ?? 0) + 1);
    const cut = Math.max(8, entries.length * .08);
    for (const e of entries) e.toks = new Set([...e.toks].filter(t => df.get(t) <= cut));
    entries.sort((a, b) => a.rank - b.rank || b.stage.voice - a.stage.voice);
    const clusters = clusterEntries(entries, false);
    const stories = clusters.map(({members}) => {
        const byStage = new Map();
        for (const m of members) {
            const prev = byStage.get(m.stage.id);
            if (!prev || m.rank < prev.rank) byStage.set(m.stage.id, m);
        }
        const prominence = [...byStage.values()].reduce((sum, m) => sum + m.stage.voice / (1 + m.rank / 6), 0);
        const outlets = new Set(members.map(m => m.host || normalize(m.outlet || ''))).size;
        const coverage = Math.max(0, ...members.map(m => m.cluster ?? 0));
        const ages = members.map(m => m.age).filter(a => a !== null);
        const newest = ages.length ? Math.min(...ages) : null;
        const stale = members.every(m => m.stage.stale);
        let fresh;
        if (newest === null) fresh = -.8;
        else if (newest <= 6) fresh = .5;
        else if (newest <= FRESH_HOURS) fresh = .3;
        else if (newest <= RECENT_HOURS) fresh = -.6;
        else fresh = stale ? -.2 : -1.5;
        const local = members.some(m => m.local);
        const mention = Math.max(...members.map(m => m.mention));
        const fromTop = members.some(m => m.stage.type === 'top');
        const pressOutlets = new Set(members.filter(m => m.stage.type === 'press' || m.stage.type === 'feed')
            .map(m => m.host || normalize(m.outlet || ''))).size;
        const softVotes = members.filter(m => m.soft).length;
        const soft = softVotes * 2 > members.length ? members.find(m => m.soft).soft : null;
        // Vários veículos nacionais diferentes com a mesma história: sinal forte de manchete.
        let score = prominence + .35 * Math.min(outlets - 1, 6) + .12 * Math.min(coverage, 8) + fresh + (local ? .4 : 0) +
            .45 * Math.min(Math.max(0, pressOutlets - 1), 4);
        if (!fromTop && !local && !mention && !members.some(m => m.stage.type === 'gdelt')) score -= .9;
        if (members.every(m => m.doubt)) score -= .8;
        if (soft) score -= 1.8;
        // Título representativo: o mais parecido com as outras versões, de preferência
        // vindo dos destaques nacionais e sem marca de assunto leve.
        const rep = members.reduce((best, m) => {
            const fit = members.reduce((sum, o) => sum + (o === m ? 0 : overlap(m.toks, o.toks).ratio), 0) +
                (m.stage.type === 'top' ? .4 : 0) + (m.soft ? -.5 : 0) + (m.local ? .2 : 0) - m.rank * .02 -
                (m.age === null ? .5 : 0);
            return !best || fit > best.fit ? {m, fit} : best;
        }, null).m;
        return {rep, members, score, newest, voices: byStage.size, outlets, coverage, local, soft, fromTop, stale, pressOutlets};
    });
    return stories.sort((a, b) => b.score - a.score);
}

// Até 6 links da mesma história, um por veículo (o representativo primeiro).
export function storyLinks(members, rep, nameOf = m => m.outlet) {
    const out = [], seen = new Set();
    for (const m of [rep, ...members]) {
        const name = String(nameOf(m) || m.host || '').trim();
        const key = normalize(name) || m.link;
        // Só https: é o que o Globo Vivo aceita abrir no navegador.
        if (!/^https:\/\//i.test(m.link ?? '') || seen.has(key)) continue;
        seen.add(key);
        out.push({name: name || hostOf(m.link), link: m.link});
        if (out.length >= 6) break;
    }
    return out;
}

// Material para o contexto por IA: as outras versões da mesma história (um veículo de
// cada), com o resumo quando a fonte traz um. Até 8, sem títulos repetidos.
export function relatedOf(members, rep, nameOf) {
    const out = [], seen = new Set([normalize(rep.title)]), outlets = new Set();
    for (const m of members) {
        if (m === rep || seen.has(normalize(m.title))) continue;
        const outlet = String(nameOf(m) || m.host || '').trim();
        if (outlet && outlets.has(outlet) && !m.summary) continue;
        seen.add(normalize(m.title));
        outlets.add(outlet);
        out.push({title: m.title, source: outlet || null, ...(m.summary ? {summary: m.summary} : {})});
        if (out.length >= 8) break;
    }
    return out;
}

// O resumo da própria manchete, ou o primeiro disponível entre as versões da história.
export function summaryOf(members, rep) {
    return rep.summary ?? members.find(m => m.summary)?.summary ?? null;
}

// Endereços que levam direto ao artigo (de onde a foto da página pode ser lida). Os do
// Google Notícias e do Bing são intermediários e ficam de fora.
export function directLinks(story) {
    const out = [];
    for (const link of [story.link, ...(story.links ?? []).map(l => l.link)]) {
        if (!link || /^https:\/\/(?:[^/]*\.)?(?:news\.google\.com|bing\.com)\//i.test(link) || out.includes(link)) continue;
        out.push(link);
    }
    return out;
}

// Buscas no Bing Notícias pela própria manchete, para achar a foto da mesma história em
// outro veículo (o Google Notícias não traz fotos nem o endereço do artigo). Até três
// tentativas, da mais provável para a menos: a manchete original no idioma e no país dela;
// a tradução no idioma do usuário (a imprensa local também cobre); as palavras-chave em
// inglês. Cada uma traz os títulos com que o resultado é comparado.
export function imageSearchPlan(story, userLang = 'en') {
    const original = story.original || story.title;
    const from = baseLang(story.translatedFrom || story.lang || 'en');
    const cc = /^[A-Z]{2}$/.test(story.cc ?? '') ? story.cc : null;
    const variants = [original, ...(story.related ?? []).map(r => (typeof r === 'string' ? r : r?.title)).filter(Boolean)];
    const plan = [];
    const market = LANGUAGES[from] ? bingMarket(from, cc) : [from, cc ?? 'US'];
    plan.push({url: bingURL(original.slice(0, 160), market[0].split('-')[0], market[1]), titles: variants});
    const user = baseLang(userLang);
    if (story.original && story.title && LANGUAGES[user] && user !== from) {
        const [mkt, mcc] = bingMarket(user);
        plan.push({url: bingURL(story.title.slice(0, 160), mkt.split('-')[0], mcc), titles: [story.title]});
    }
    // Palavras-chave (as mais longas, que distinguem a história), em inglês e sem país.
    const keys = [...tokens(original)].sort((a, b) => b.length - a.length).slice(0, 6);
    if (keys.length >= 3 && /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u.test(original))
        plan.push({url: bingURL(keys.join(' '), 'en', 'US'), titles: variants, loose: true});
    return plan.slice(0, 3);
}

// A primeira busca do plano (a mais provável).
export function imageSearchURL(story) {
    return imageSearchPlan(story)[0].url;
}

// O resultado da busca que é a mesma história: parecido o bastante com algum dos títulos
// (a manchete ou outra versão dela). Com foto, melhor; sem foto, o endereço do artigo
// serve para ler a foto da página.
export function matchImage(story, items, titles = null, loose = false) {
    const wants = (titles ?? [story.original || story.title]).map(t => tokens(t)).filter(t => t.size);
    const min = loose ? .55 : .45;
    let best = null;
    items.forEach((item, index) => {
        const got = tokens(item.title);
        const score = Math.max(0, ...wants.map(w => similarity(w, got))) + (item.image ? .05 : 0) - index * .005;
        if (score >= min && (!best || score > best.score)) best = {score, image: item.image ?? null, link: item.link};
    });
    return best;
}

// Imagem da história: a da própria manchete ou a de outra versão da mesma notícia.
export function imageOf(members, rep) {
    return rep.image ?? members.find(m => m.image)?.image ?? null;
}

// Consenso suficiente para não consultar mais fontes.
function isStrongStory(story) {
    return !!story && story.newest !== null && story.newest <= FRESH_HOURS && !story.soft &&
        (story.voices >= 2 || story.outlets >= 3 || story.coverage >= 3 || story.pressOutlets >= 3);
}

function storyFresh(story) {
    return !!story && story.newest !== null && story.newest <= FRESH_HOURS;
}

// Baixa uma fonte. Se ela tiver reserva (a mesma redação pela busca do Google) e o RSS
// próprio falhar, ou estiver pausado por falhas seguidas, usa a reserva.
// remaining(): milissegundos até o prazo total.
export async function fetchStage(io, stage, remaining) {
    const alt = stage.alt ? {...stage, id: `${stage.id}:alt`, url: stage.alt, alt: null, health: null} : null;
    if (alt && io.paused?.(stage)) return io.fetch(alt, Math.max(400, remaining()));
    try {
        return await io.fetch(stage, Math.max(400, remaining()));
    } catch (e) {
        if (!alt || io.cancelled?.() || io.online?.() === false || e.offline || e.kind === 'offline' || remaining() < 800) throw e;
        return io.fetch(alt, remaining());
    }
}

// Fontes pausadas (falharam várias vezes seguidas) sem reserva ficam de fora.
function usable(io, stage) {
    return !!stage.alt || !io.paused?.(stage);
}

// Busca a manchete do dia do país: consulta as fontes em paralelo, agrupa as versões
// da mesma história e escolhe a mais destacada pelo conjunto (não só pelo 1º item de
// uma edição). Respeita o prazo total e o cancelamento.
// io: {fetch(stage, msRestantes) → texto ou itens já lidos, translate(texts, from, to, msRestantes) → texts|null,
//      progress(stage), cancelled(), now() → ms monotônicos}
// Fontes principais de um país: as edições e a editoria Nacional do Google, a imprensa
// nacional e as suas fontes. As demais (buscas, Bing, GDELT) só confirmam.
export function isCoreStage(stage) {
    return ['edition', 'nation', 'native-edition', 'native-nation', 'press'].includes(stage.id) || stage.type === 'feed';
}

// Quanto esperar pelas fontes de confirmação depois que as principais já chegaram a um
// consenso forte. Acabado o prazo, a escolha sai com o que chegou.
export const GRACE_MS = {quick: 0, balanced: 1800, thorough: 2500};

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// Busca a manchete do dia do país, de forma progressiva:
// 1. todas as fontes da fase saem juntas;
// 2. quando as principais respondem e já há consenso forte, uma prévia vai para a tela
//    (io.partial) e as fontes lentas ganham só um prazo curto (GRACE_MS);
// 3. as que não chegarem a tempo são abandonadas (io.abandon) e não atrasam o resultado.
// io: {fetch(stage, msRestantes) → texto ou itens já lidos, translate(texts, from, to, msRestantes) → texts|null,
//      progress(stage), partial(result), abandon(stages), cancelled(), now() → ms monotônicos, sleep(ms)}
export async function resolveHeadline(country, options, io) {
    const lang = newsLang(options.lang);
    const plan = buildPlan(country, options).filter(stage => usable(io, stage));
    const depth = depthOf(options);
    const clock = () => io.now?.() ?? Date.now();
    const sleep = io.sleep ?? pause;
    const deadline = clock() + (options.budgetMs ?? 35000);
    const grace = options.graceMs ?? GRACE_MS[depth];
    const errors = [];
    const results = [];
    let responded = 0, timedOut = false, skipped = 0;
    const rank = () => rankCountryStories(results, country, options);

    const runPhase = async (...phases) => {
        const stages = plan.filter(s => phases.includes(s.phase));
        if (!stages.length || io.cancelled?.()) return;
        if (deadline - clock() < 400) { timedOut = true; return; }
        io.progress?.(stages.length === 1 ? stages[0]
            : {id: `fase-${phases.join('')}`, via: fmt(ngettext('{n} source', '{n} sources', stages.length), {n: stages.length}), phase: phases[0]});
        let open = true;
        const tasks = stages.map(stage => {
            const task = {stage, done: false};
            task.promise = (async () => {
                try {
                    const text = await fetchStage(io, stage, () => deadline - clock());
                    if (open) {
                        results.push({stage, items: itemsFor(stage, text)});
                        responded++;
                    }
                } catch (e) {
                    if (open && !io.cancelled?.()) errors.push({via: stage.via, kind: e.kind ?? 'other', message: e.message});
                } finally {
                    task.done = true;
                }
            })();
            return task;
        });
        const core = tasks.filter(t => isCoreStage(t.stage)), rest = tasks.filter(t => !isCoreStage(t.stage));
        if (core.length && rest.length) {
            await Promise.all(core.map(t => t.promise));
            if (io.cancelled?.()) return;
            const stories = rank();
            if (isStrongStory(stories[0])) {
                await showPartial(stories);
                if (rest.some(t => !t.done)) {
                    const left = rest.filter(t => !t.done).length;
                    io.progress?.({id: 'confirmando', via: fmt(ngettext('confirming with {n} source', 'confirming with {n} sources', left), {n: left})});
                    await Promise.race([Promise.all(rest.map(t => t.promise)), sleep(Math.max(0, grace))]);
                }
                const late = rest.filter(t => !t.done).map(t => t.stage);
                if (late.length) {
                    skipped += late.length;
                    io.abandon?.(late);
                }
                open = false;
                return;
            }
        }
        await Promise.all(tasks.map(t => t.promise));
        open = false;
    };

    // Prévia: a mesma montagem do resultado final, mostrada assim que há consenso.
    const showPartial = async stories => {
        if (!io.partial || !stories.length) return;
        const result = await finalize(stories, true);
        if (!result || io.cancelled?.()) return;
        io.partial(result);
    };

    const finalize = async (stories, preview = false) => {
        const best = stories[0], rep = best.rep;
        const extras = [];
        const seen = [rep.toks];
        for (const st of stories.slice(1)) {
            if (extras.length >= 3) break;
            if (st.newest === null || st.newest > RECENT_HOURS) continue;
            if (seen.some(t => overlap(t, st.rep.toks).ratio >= .5)) continue;
            seen.push(st.rep.toks);
            extras.push({title: st.rep.title, link: st.rep.link, source: st.rep.outlet, date: st.rep.date, lang: st.rep.lang});
        }
        const result = {
            title: rep.title, link: rep.link, source: rep.outlet, host: rep.host, date: rep.date,
            lang: rep.lang, via: rep.stage.via, kind: best.fromTop ? 'top' : rep.stage.type, stage: rep.stage.id,
            local: best.local, voices: best.voices, outlets: best.outlets, links: storyLinks(best.members, rep),
            consulted: responded, press: best.pressOutlets, ...(skipped ? {skipped} : {}), ...(preview ? {preview: true} : {}),
            related: relatedOf(best.members, rep, m => m.outlet), summary: summaryOf(best.members, rep),
            image: imageOf(best.members, rep),
            original: null, translatedFrom: null, extras, at: Date.now(),
        };
        const remaining = deadline - clock();
        if (options.translate !== false && io.translate && remaining > 1500) {
            const pending = [result, ...result.extras].filter(i => baseLang(i.lang) !== lang);
            if (pending.length) {
                const langs = new Set(pending.map(i => i.lang || 'auto'));
                const from = langs.size === 1 && !langs.has('auto') ? pending[0].lang : 'auto';
                let out = null;
                try {
                    out = await io.translate(pending.map(i => i.title), from, lang, remaining);
                } catch (_e) {
                    // Falha comum do tradutor: mantém o original. Cancelamento é verificado abaixo.
                }
                if (io.cancelled?.()) return null;
                if (out?.length === pending.length) {
                    pending.forEach((item, i) => {
                        if (!out[i] || normalize(out[i]) === normalize(item.title)) return;
                        item.original = item.title;
                        item.title = cleanText(out[i]);
                        item.translatedFrom = out.langs?.[i] ?? item.lang;
                    });
                }
            }
        }
        return io.cancelled?.() ? null : result;
    };

    // Análise completa: todas as fontes juntas. Rápida: só as principais. Equilibrada:
    // as demais só quando as principais não chegam a um consenso.
    if (depth === 'thorough') await runPhase(1, 2);
    else await runPhase(1);
    if (io.cancelled?.()) return null;
    let stories = rank();
    if (depth === 'balanced' && !isStrongStory(stories[0])) {
        await runPhase(2);
        if (io.cancelled?.()) return null;
        stories = rank();
    }
    if (!storyFresh(stories[0])) {
        await runPhase(3);
        if (io.cancelled?.()) return null;
        stories = rank();
    }
    if (!stories.length) throw classifyFailure(errors, responded, timedOut);
    return finalize(stories);
}

// Resposta do endpoint gtx do Google Tradutor: [[["trad","orig",...],...],...].
export function parseGoogleTranslate(text) {
    const json = JSON.parse(text);
    if (!Array.isArray(json?.[0])) return null;
    return {text: json[0].map(seg => seg?.[0] ?? '').join(''), lang: typeof json[2] === 'string' ? json[2] : null};
}

export function parseMyMemory(text) {
    const json = JSON.parse(text);
    if (Number(json?.responseStatus) !== 200) return null;
    return String(json?.responseData?.translatedText ?? '') || null;
}

export function flagEmoji(code) {
    if (!/^[A-Z]{2}$/.test(code) || code === 'XN' || code === 'XS') return '';
    return String.fromCodePoint(...[...code].map(ch => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

// ======================================================================
// Manchetes do mundo: as 10 principais do dia e o país de cada uma.
// ======================================================================

// Termos que identificam o país numa manchete, além dos nomes: capitais, sedes de
// governo e gentílicos (pt e en). "*" no fim = aceita terminações (brasileir* → brasileiro,
// brasileira, brasileiros…). Nomes de pessoas ficam de fora: mudam com o tempo.
export const COUNTRY_ALIASES = {
    US: ['EUA', 'E.U.A.', 'Estados Unidos', 'Washington', 'Casa Branca', 'Pentágono', 'Congresso americano', 'norte-american*', 'estadunidense*', 'US', 'U.S.', 'USA', 'United States', 'White House', 'Pentagon'],
    BR: ['Brasil', 'Brasília', 'Planalto', 'brasileir*', 'Brazil', 'Brazilian*'],
    AR: ['Argentina', 'Buenos Aires', 'argentin*', 'Argentine*'],
    CN: ['China', 'Pequim', 'Beijing', 'chines*', 'Chinese'],
    RU: ['Rússia', 'Moscou', 'Kremlin', 'russo', 'russa', 'russos', 'russas', 'Russia', 'Moscow', 'Russian*'],
    UA: ['Ucrânia', 'Kiev', 'Kyiv', 'ucranian*', 'Ukraine', 'Ukrainian*'],
    IL: ['Israel', 'Jerusalém', 'Tel Aviv', 'israelense*', 'Jerusalem', 'Israeli*'],
    PS: ['Palestina', 'Gaza', 'Cisjordânia', 'Hamas', 'palestin*', 'West Bank', 'Palestinian*'],
    IR: ['Irã', 'Teerã', 'iranian*', 'Iran', 'Tehran', 'Iranian*'],
    IQ: ['Iraque', 'Bagdá', 'iraquian*', 'Iraq', 'Baghdad', 'Iraqi*'],
    SY: ['Síria', 'Damasco', 'Syria', 'Damascus', 'Syrian*'],
    LB: ['Líbano', 'Beirute', 'Hezbollah', 'libanes*', 'Lebanon', 'Beirut', 'Lebanese'],
    SA: ['Arábia Saudita', 'Riad', 'saudit*', 'Saudi*', 'Riyadh'],
    YE: ['Iêmen', 'Houthi*', 'iemenit*', 'Yemen*'],
    TR: ['Turquia', 'Ancara', 'Istambul', 'turco', 'turca', 'turcos', 'turcas', 'Turkey', 'Türkiye', 'Ankara', 'Istanbul', 'Turkish'],
    EG: ['Egito', 'Cairo', 'egípci*', 'Egypt*'],
    GB: ['Reino Unido', 'Londres', 'Inglaterra', 'Escócia', 'britânic*', 'inglês', 'UK', 'Britain', 'British', 'London', 'England', 'Scotland', 'Downing Street'],
    FR: ['França', 'Paris', 'Eliseu', 'francês', 'francesa', 'franceses', 'francesas', 'France', 'French', 'Élysée'],
    DE: ['Alemanha', 'Berlim', 'alemã', 'alemão', 'alemães', 'Germany', 'Berlin', 'German', 'Germans'],
    IT: ['Itália', 'Roma', 'italian*', 'Italy', 'Rome', 'Italian*'],
    ES: ['Espanha', 'Madri', 'espanhol', 'espanhola', 'espanhóis', 'Spain', 'Madrid', 'Spanish'],
    PT: ['Portugal', 'Lisboa', 'portugues*', 'Lisbon', 'Portuguese'],
    VA: ['Vaticano', 'papa', 'Vatican', 'Pope'],
    PL: ['Polônia', 'Varsóvia', 'polones*', 'Poland', 'Warsaw', 'Polish'],
    NL: ['Holanda', 'Países Baixos', 'Amsterdã', 'Haia', 'holandes*', 'Netherlands', 'Dutch', 'The Hague'],
    BE: ['Bélgica', 'Bruxelas', 'belga*', 'Belgium', 'Brussels', 'Belgian*'],
    CH: ['Suíça', 'Genebra', 'suíço', 'suíça', 'suíços', 'suíças', 'Switzerland', 'Geneva', 'Swiss'],
    AT: ['Áustria', 'Viena', 'austríac*', 'Austria', 'Vienna', 'Austrian*'],
    SE: ['Suécia', 'Estocolmo', 'suec*', 'Sweden', 'Stockholm', 'Swedish'],
    NO: ['Noruega', 'Oslo', 'norueg*', 'Norway', 'Norwegian*'],
    DK: ['Dinamarca', 'Copenhague', 'dinamarques*', 'Denmark', 'Copenhagen', 'Danish'],
    FI: ['Finlândia', 'Helsinque', 'finlandes*', 'Finland', 'Helsinki', 'Finnish'],
    GR: ['Grécia', 'Atenas', 'Greece', 'Athens', 'Greek*'],
    HU: ['Hungria', 'Budapeste', 'húngar*', 'Hungary', 'Budapest', 'Hungarian*'],
    RO: ['Romênia', 'Bucareste', 'romen*', 'Romania', 'Bucharest', 'Romanian*'],
    RS: ['Sérvia', 'Belgrado', 'sérvio', 'sérvios', 'sérvias', 'Serbia', 'Belgrade', 'Serbian*'],
    BY: ['Belarus', 'Bielorrússia', 'Minsk', 'bielorruss*', 'Belarusian*'],
    GE: ['Geórgia', 'Tbilisi', 'georgian*'],
    AM: ['Armênia', 'Ierevan', 'armêni*', 'Armenia', 'Yerevan', 'Armenian*'],
    AZ: ['Azerbaijão', 'Baku', 'azerbaijan*', 'Azerbaijan*'],
    JP: ['Japão', 'Tóquio', 'japones*', 'Japan', 'Tokyo', 'Japanese'],
    KR: ['Coreia do Sul', 'Seul', 'sul-corean*', 'South Korea', 'Seoul', 'South Korean*'],
    KP: ['Coreia do Norte', 'Pyongyang', 'Pyongyang', 'norte-corean*', 'North Korea', 'North Korean*'],
    TW: ['Taiwan', 'Taipé', 'taiwanes*', 'Taipei', 'Taiwanese'],
    IN: ['Índia', 'Nova Délhi', 'indiano', 'indianos', 'indianas', 'India', 'New Delhi', 'Indian', 'Indians'],
    PK: ['Paquistão', 'Islamabad', 'paquistanes*', 'Pakistan*'],
    AF: ['Afeganistão', 'Cabul', 'Talibã', 'afeg*', 'Afghanistan', 'Kabul', 'Taliban', 'Afghan*'],
    BD: ['Bangladesh', 'Daca', 'Dhaka'],
    ID: ['Indonésia', 'Jacarta', 'indonésio*', 'indonésia*', 'Indonesia*', 'Jakarta'],
    PH: ['Filipinas', 'Manila', 'filipin*', 'Philippines', 'Filipino*'],
    VN: ['Vietnã', 'Hanói', 'vietnamit*', 'Vietnam*', 'Hanoi'],
    TH: ['Tailândia', 'Bangcoc', 'tailandes*', 'Thailand', 'Bangkok', 'Thai'],
    MM: ['Mianmar', 'Myanmar', 'Birmânia'],
    AU: ['Austrália', 'Canberra', 'Sydney', 'australian*', 'Australia*'],
    NZ: ['Nova Zelândia', 'neozelandes*', 'New Zealand*'],
    CA: ['Canadá', 'Ottawa', 'canadens*', 'Canada', 'Canadian*'],
    MX: ['México', 'mexican*', 'Mexico', 'Mexican*'],
    CU: ['Cuba', 'Havana', 'cuban*', 'Cuban*'],
    HT: ['Haiti', 'Porto Príncipe', 'haitian*', 'Haitian*'],
    VE: ['Venezuela', 'Caracas', 'venezuelan*', 'Venezuelan*'],
    CO: ['Colômbia', 'Bogotá', 'colombian*', 'Colombia', 'Colombian*'],
    PE: ['Peru', 'Lima', 'peruan*', 'Peruvian*'],
    CL: ['Chile', 'Santiago do Chile', 'chilen*', 'Chilean*'],
    BO: ['Bolívia', 'La Paz', 'bolivian*', 'Bolivia', 'Bolivian*'],
    PY: ['Paraguai', 'paraguai*', 'Paraguay*'],
    UY: ['Uruguai', 'Montevidéu', 'uruguai*', 'Uruguay*'],
    EC: ['Equador', 'Quito', 'equatorian*', 'Ecuador*'],
    NG: ['Nigéria', 'Abuja', 'Lagos', 'nigerian*', 'Nigeria*'],
    ZA: ['África do Sul', 'Pretória', 'Joanesburgo', 'sul-african*', 'South Africa*', 'Johannesburg'],
    ET: ['Etiópia', 'Adis Abeba', 'etíope*', 'Ethiopia*'],
    KE: ['Quênia', 'Nairóbi', 'quenian*', 'Kenya*', 'Nairobi'],
    SD: ['Sudão', 'Cartum', 'sudanes*', 'Sudan', 'Khartoum', 'Sudanese'],
    SS: ['Sudão do Sul', 'South Sudan*'],
    CD: ['RD Congo', 'Congo', 'Kinshasa', 'congoles*', 'DR Congo', 'Congolese'],
    LY: ['Líbia', 'Trípoli', 'líbio', 'líbios', 'líbias', 'Libya*', 'Tripoli'],
    DZ: ['Argélia', 'Argel', 'argelin*', 'Algeria*', 'Algiers'],
    MA: ['Marrocos', 'Rabat', 'marroquin*', 'Morocc*'],
    AO: ['Angola', 'Luanda', 'angolan*', 'Angolan*'],
    MZ: ['Moçambique', 'Maputo', 'moçambican*', 'Mozambique', 'Mozambican*'],
    CV: ['Cabo Verde', 'cabo-verdian*', 'Cape Verde'],
    QA: ['Catar', 'Doha', 'catarian*', 'Qatar*'],
    AE: ['Emirados Árabes', 'Dubai', 'Abu Dhabi', 'emiradens*', 'UAE', 'Emirati*'],
    JO: ['Jordânia', 'Amã', 'jordanian*', 'Jordan', 'Jordanian*'],
    GL: ['Groenlândia', 'Greenland*'],
};

// Editoria Mundo do Google Notícias no idioma do usuário (na edição do país dele, se houver).
function worldFeed(lang, home = null) {
    const [cc, ceid, hl] = searchEdition(lang, home);
    return {url: googleTopicURL(cc, [lang, ceid, hl], 'WORLD'), lang};
}

// Termos de busca do Bing para "notícias do mundo" (consulta, não interface).
const WORLD_QUERY = {pt: 'notícias internacionais', en: 'world news', es: 'noticias internacionales',
    fr: 'actualité internationale', de: 'Weltnachrichten', ru: 'мировые новости'};

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Índice de termos → país, montado uma vez a partir da base cartográfica.
// Nomes do país num idioma a mais (CLDR), com variações simples de flexão: em russo o
// radical casa com os casos ("Россия" → "Росси…": России, Россию); em alemão, o genitivo.
function extraNames(code, lang) {
    const name = localName(code, lang);
    if (!name) return [];
    if (lang === 'ru') {
        if (/[аяйоеыь]$/u.test(name) && name.length >= 5) return [name, `${name.slice(0, -1)}*`];
        return [name, `${name}*`];
    }
    if (lang === 'de') return [name, `${name}s`];
    return [name];
}

const RU_ALIASES = {US: ['США', 'Вашингтон', 'Белый дом'], GB: ['Великобритани*', 'Лондон*'], RU: ['Кремл*', 'Москв*'],
    UA: ['Киев*', 'Украин*'], CN: ['Китай*', 'Китая', 'Пекин*', 'КНР'], EU: [], IL: ['Израил*'], PS: ['Газ*', 'ХАМАС'], IR: ['Иран*', 'Тегеран*'],
    FR: ['Франци*', 'Париж*'], DE: ['Германи*', 'Берлин*', 'ФРГ'], JP: ['Япони*', 'Токио'], IN: ['Инди*', 'Дели'], TR: ['Турци*', 'Анкар*']};

export function buildCountryMatcher(countries, langs = []) {
    // Índices dos termos, para cada título testar só os que podem casar com ele. Siglas
    // (comparadas como escritas: "EUA", "UK") e o resto (sem acentos nem maiúsculas) ficam
    // separados. Em cada grupo:
    // - whole: termos cuja 1ª palavra aparece inteira no título ("paris", "south africa"),
    //   achados pela própria palavra;
    // - stem: radicais de uma palavra só ("brasileir*"), achados pelo começo da palavra.
    const index = {exact: {whole: new Map(), stem: new Map()}, folded: {whole: new Map(), stem: new Map()}};
    const WORD_BREAK = /[^\p{L}\p{N}]+/u;
    // checked: o termo pode ser de outro lugar ("Georgia", "Jordan"), então passa pelas
    // regras de NAME_CLASHES; os termos de confirmação ("Tbilisi") não precisam.
    const add = (term, code, weak = false, checked = true) => {
        const p = termParts(term);
        if (p.text.length < 3 && !p.caseSensitive) return;
        const words = p.text.split(WORD_BREAK).filter(Boolean);
        const first = words[0] ?? '';
        // A expressão só é compilada no primeiro uso: montar ~1.500 delas na ativação
        // travava o Shell; a maioria nunca é testada.
        const entry = {code, length: p.text.length, caseSensitive: p.caseSensitive, body: p.body, lit: p.text, weak,
            checked: checked && !!NAME_CLASHES[code], re: null};
        // Radical de uma palavra só: a palavra do título continua depois dele, então o índice
        // é pelo começo (3 letras). Nos demais, a 1ª palavra do termo aparece inteira.
        const stem = term.endsWith('*') && words.length === 1;
        const group = index[p.caseSensitive ? 'exact' : 'folded'];
        const map = stem ? group.stem : group.whole;
        const key = stem ? first.slice(0, 3) : first;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(entry);
    };
    const collect = (text, group, candidates) => {
        const {whole, stem} = group;
        if (!whole.size && !stem.size) return;
        for (const word of text.split(WORD_BREAK)) {
            if (!word) continue;
            const exact = whole.get(word);
            if (exact) for (const e of exact) candidates.add(e);
            if (!stem.size) continue;
            const n = Math.min(3, word.length);
            for (let k = 1; k <= n; k++) {
                const list = stem.get(k === word.length ? word : word.slice(0, k));
                if (list) for (const e of list) candidates.add(e);
            }
        }
    };
    const extra = [...new Set(langs.map(l => supportedLang(l)).filter(l => l && l !== 'pt' && l !== 'en'))];
    for (const c of countries) {
        const names = [...countryNames(c), ...extra.flatMap(l => extraNames(c.c, l))];
        for (const name of new Set(names)) if (/^[\p{Script=Latin}\p{Script=Cyrillic}\s'’.*-]+$/u.test(name)) add(name, c.c);
    }
    for (const [code, terms] of Object.entries(COUNTRY_ALIASES)) for (const t of terms) add(t, code);
    for (const [code, terms] of Object.entries(PLACES)) for (const t of terms) add(t, code);
    for (const [code, terms] of Object.entries(WEAK_PLACES)) for (const t of terms) add(t, code, true);
    for (const [code, c] of Object.entries(NAME_CLASHES)) for (const t of c.sure ?? []) add(t, code, false, false);
    if (extra.includes('ru')) for (const [code, terms] of Object.entries(RU_ALIASES)) for (const t of terms) add(t, code);
    // → {code, weak} da menção mais cedo: lugares e nomes valem mais que pessoas (fracos).
    const detail = title => {
        title = String(title ?? '');
        if (!title) return null;
        const folded = normalize(title);
        const candidates = new Set();
        collect(title, index.exact, candidates);
        collect(folded, index.folded, candidates);
        const masked = new Map();
        let best = null;
        for (const e of candidates) {
            // Filtro rápido: o termo nem aparece no texto (a maioria dos candidatos).
            if (!(e.caseSensitive ? title : folded).includes(e.lit)) continue;
            e.re ??= new RegExp(`${EDGE_L}${e.body}${EDGE_R}`, 'gu');
            e.re.lastIndex = 0;
            let text = e.caseSensitive ? title : folded;
            // O nome do país, fora das expressões em que ele é outra coisa ("South Sudan").
            if (e.checked && !e.caseSensitive) {
                if (!masked.has(e.code)) masked.set(e.code, maskClashes(e.code, title, folded));
                text = masked.get(e.code);
            }
            const m = e.re.exec(text);
            if (!m) continue;
            if (e.checked && clashVerdict(e.code, title) === 'avoid') continue;
            const at = m.index + m[1].length;
            // Vence quem é forte; depois, a menção mais cedo; empate → o termo mais longo.
            if (!best || (best.weak && !e.weak) || (best.weak === e.weak &&
                (at < best.at || (at === best.at && e.length > best.length))))
                best = {code: e.code, at, length: e.length, weak: e.weak};
        }
        return best ? {code: best.code, weak: best.weak} : null;
    };
    const matcher = title => detail(title)?.code ?? null;
    matcher.detail = detail;
    // Palavras de lugar (nomes de países, capitais), para não juntar "Israel ataca o
    // Líbano" com "Israel ataca Gaza" só porque compartilham "Israel" e "ataca".
    matcher.places = new Set();
    const addPlace = term => {
        if (term.endsWith('*') || /\s/.test(term)) return;
        for (const t of tokens(term)) matcher.places.add(t.length > 4 && t.endsWith('s') ? t.slice(0, -1) : t);
    };
    for (const c of countries) for (const name of [...countryNames(c), ...extra.flatMap(l => extraNames(c.c, l))]) addPlace(name);
    for (const terms of [...Object.values(COUNTRY_ALIASES), ...Object.values(PLACES)]) for (const t of terms) addPlace(t);
    return matcher;
}

export function worldPlan(options = {}) {
    const lang = newsLang(options.lang);
    const home = options.home ?? null;
    const plan = [];
    // Perspectiva nacional: a editoria Mundo do seu país, mesmo quando ela não sai no seu
    // idioma (um brasileiro lendo em inglês vê a do Brasil, traduzida).
    const editions = home ? EDITIONS[home] ?? [] : [];
    if (options.perspective === 'national' && editions.length && !editions.some(e => baseLang(e[0]) === lang)) {
        const [edLang, ceid, hl] = editions[0];
        plan.push({id: 'world-home', type: 'top', url: googleTopicURL(home, [edLang, ceid, hl], 'WORLD'), lang: baseLang(edLang),
            via: _('Google News (World)')});
    }
    plan.push({id: 'world', type: 'top', ...worldFeed(lang, home), via: _('Google News (World)')});
    if (lang !== 'en') plan.push({id: 'world-en', type: 'top', ...worldFeed('en'), via: _('Google News (World, in English)')});
    if (options.bing !== false)
        plan.push({id: 'world-bing', type: 'search', lang, via: _('Bing News'),
            url: bingURL(WORLD_QUERY[lang], ...bingMarket(lang, home))});
    for (const stage of plan) stage.health ??= `service:${stage.id}`;
    return plan;
}

// As 10 manchetes mundiais mais importantes das últimas 24 h (até 36 h se faltar),
// em ordem editorial com peso para a cobertura (quantos veículos tratam do assunto).
export async function resolveWorld(match, options, io) {
    const clock = () => io.now?.() ?? Date.now();
    const deadline = clock() + (options.budgetMs ?? 30000);
    let partial = null;
    if (options.perspective !== 'national') {
        try {
            const result = await resolveWorldInternational(match, options, io);
            if (result?.items?.length) partial = result;
            if (result === null || result.items.length >= 5 || deadline - clock() < 800) return result;
        } catch (e) {
            if (io.cancelled?.()) return null;
            if (deadline - clock() < 800) throw e;
            if ((e.offline || e.kind === 'offline') && io.online?.() === false) throw e;
        }
        // Poucas fontes responderam: completa com a edição Mundo do Google no seu idioma.
    }
    try {
        const extra = await resolveWorldEdition(match, {...options, budgetMs: deadline - clock()}, io);
        if (!partial || !extra || io.cancelled?.()) return extra;
        return {...partial, items: dedupeItems([...partial.items, ...extra.items]).slice(0, options.count ?? 10)};
    } catch (e) {
        if (io.cancelled?.()) return null;
        if (partial) return partial;
        throw e;
    }
}

async function resolveWorldEdition(match, options, io) {
    const lang = newsLang(options.lang);
    const clock = () => io.now?.() ?? Date.now();
    const deadline = clock() + (options.budgetMs ?? 30000);
    const now = options.now ?? Date.now();
    const want = options.count ?? 10;
    const errors = [];
    let responded = 0;
    const chosen = [];
    for (const stage of worldPlan(options)) {
        if (io.cancelled?.()) return null;
        const remaining = deadline - clock();
        if (remaining < 400) break;
        io.progress?.(stage);
        if (!usable(io, stage)) continue;
        let items;
        try {
            const feed = await io.fetch(stage, remaining);
            items = dedupeItems(Array.isArray(feed) ? feed : parseFeed(feed, 60));
            responded++;
        } catch (e) {
            if (io.cancelled?.()) return null;
            errors.push({via: stage.via, kind: e.kind ?? 'other', message: e.message});
            continue;
        }
        const ranked = items.map((item, index) => {
            const age = item.date ? (now - item.date) / HOUR : null;
            if (age === null || age < -2 || age > 36) return null;
            const score = (1 - index * .035) + Math.min(item.cluster ?? 0, 12) * .04 + (age <= FRESH_HOURS ? .3 : 0);
            return {...item, age, score, lang: stage.lang, via: stage.via};
        }).filter(Boolean).sort((a, b) => b.score - a.score);
        for (const item of ranked) {
            if (chosen.length >= want) break;
            const t = tokens(item.title);
            if (chosen.some(c => similarity(tokens(c.original ?? c.title), t) >= .45)) continue;
            chosen.push(item);
        }
        if (chosen.length >= want) break;
    }
    if (io.cancelled?.()) return null;
    if (!chosen.length) throw classifyFailure(errors, responded, false);
    // País de cada manchete (detectado no título original, antes de traduzir).
    const items = chosen.map(i => ({title: i.title, link: i.link, source: i.source, date: i.date, lang: i.lang,
        country: countryVote(match, i).country, original: null, translatedFrom: null, links: [{name: i.source || hostOf(i.link), link: i.link}],
        ...(i.image ? {image: i.image} : {})}));
    const pending = items.filter(i => baseLang(i.lang) !== lang);
    const remaining = deadline - clock();
    if (pending.length && options.translate !== false && io.translate && remaining > 1500) {
        let out = null;
        const from = new Set(pending.map(i => baseLang(i.lang))).size === 1 ? pending[0].lang : 'auto';
        try { out = await io.translate(pending.map(i => i.title), from, lang, remaining); } catch (_e) { /* original */ }
        if (io.cancelled?.()) return null;
        if (out?.length === pending.length) {
            pending.forEach((item, k) => {
                if (!out[k] || normalize(out[k]) === normalize(item.title)) return;
                item.original = item.title;
                item.title = cleanText(out[k]);
                item.translatedFrom = out.langs?.[k] ?? item.lang;
                item.country ??= match(item.title);
            });
        }
    }
    if (io.cancelled?.()) return null;
    return {items, at: Date.now(), via: chosen[0].via};
}

// ======================================================================
// Perspectiva internacional: várias fontes de regiões diferentes.
// ======================================================================
// O ranking não depende de uma redação só. Cada história é agrupada entre as fontes;
// vence a que é destacada por mais vozes independentes, de mais regiões do mundo.
// Todas as fontes são em inglês (língua comum entre redações de vários países), o que
// permite comparar títulos sem traduzir; as 10 escolhidas são traduzidas no fim.

const EN_STOPWORDS = new Set(('diz dizem afirma apos sobre contra sera ser sao pode podem vai vao novo nova novos '
    + 'hoje ontem ainda ate mais menos quer veja entenda saiba ao-vivo segundo dice tras sobre ante '
    + 'says said say after amid over new will news live updates update latest what how why '
    + 'who could would should more than into from with about just first last year years day days week '
    + 'video watch report reports explainer analysis opinion its their they them his her our your this that '
    + 'were been being have has had not but are was for and the').split(' '));

function storyTokens(title) {
    const clean = title.replace(/^(live|watch|video|explainer|analysis|opinion)\s*[:|–-]\s*/i, '');
    const out = new Set();
    for (const t of tokens(clean)) {
        if (EN_STOPWORDS.has(t)) continue;
        out.add(t.length > 4 && t.endsWith('s') ? t.slice(0, -1) : t); // plural simples
    }
    return out;
}

function overlap(a, b) {
    let common = 0;
    for (const t of a) if (b.has(t)) common++;
    return {common, ratio: a.size && b.size ? common / Math.min(a.size, b.size) : 0};
}

// Mesma história? Exige palavras-chave em comum. Se os títulos citam países diferentes
// (ex.: "Doha" × "Gaza"), a exigência sobe.
function sameStory(a, b) {
    const {common, ratio} = overlap(a.toks, b.toks);
    // Cada título cita um lugar que o outro não cita: provavelmente histórias diferentes.
    const onlyA = [...a.places].some(p => !b.places.has(p)), onlyB = [...b.places].some(p => !a.places.has(p));
    if (onlyA && onlyB && common < 4) return false;
    if (a.country && b.country && a.country !== b.country) return common >= 3 && ratio >= .5;
    return (common >= 2 && ratio >= .5) || (common >= 3 && ratio >= .34);
}

// Agrupamento guloso (das manchetes mais destacadas para as menos): cada manchete entra na
// 1ª história em que algum dos 8 primeiros membros conta a mesma coisa. Um índice de
// palavras limita a comparação às histórias com 2+ palavras em comum (necessário para
// sameStory): com ~40 fontes, o custo cai de centenas de ms para poucos ms.
function clusterEntries(entries, skipShort) {
    const clusters = [], index = new Map();
    for (const e of entries) {
        if (skipShort && e.toks.size < 2) continue;
        let home = null;
        if (e.toks.size >= 2) {
            const hits = new Map();
            for (const t of e.toks) for (const ci of index.get(t) ?? []) hits.set(ci, (hits.get(ci) ?? 0) + 1);
            const candidates = [...hits].filter(([, n]) => n >= 2).map(([ci]) => ci).sort((a, b) => a - b);
            for (const ci of candidates) {
                if (clusters[ci].members.slice(0, 8).some(m => m.toks.size >= 2 && sameStory(m, e))) { home = clusters[ci]; break; }
            }
        }
        if (!home) clusters.push(home = {members: [], id: clusters.length});
        home.members.push(e);
        if (home.members.length <= 8) {
            for (const t of e.toks) {
                if (!index.has(t)) index.set(t, new Set());
                index.get(t).add(home.id);
            }
        }
    }
    return clusters;
}

// País citado por uma manchete, com peso: lugar no título (1), pessoa no título (.5),
// lugar no resumo (.4), pessoa no resumo (.2).
function countryVote(match, item) {
    const d = match.detail ? match.detail(item.title) : (c => (c ? {code: c, weak: false} : null))(match(item.title));
    if (d && !d.weak) return {country: d.code, weight: 1};
    const s = item.summary && match.detail ? match.detail(item.summary) : null;
    if (s && !s.weak) return {country: s.code, weight: .4};
    if (d) return {country: d.code, weight: .5};
    return s ? {country: s.code, weight: .2} : {country: null, weight: 0};
}

// País da história: o mais citado entre as versões (a soma dos pesos).
function storyCountry(members) {
    const votes = new Map();
    for (const m of members) if (m.country) votes.set(m.country, (votes.get(m.country) ?? 0) + (m.weight ?? 1));
    return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// Agrupa as manchetes de todas as fontes em histórias e pontua cada uma.
export function rankWorldStories(feeds, match, now = Date.now(), want = 10) {
    const entries = [];
    for (const {source, items} of feeds) {
        let rank = 0;
        for (const item of dedupeItems(items)) {
            const age = item.date ? (now - item.date) / HOUR : null;
            if (age === null || age < -2 || age > 36) continue;
            // "outlet" = veículo que publicou (ex.: Reuters); "source" = fonte consultada.
            const toks = storyTokens(item.title);
            entries.push({...item, outlet: item.source, age, rank: rank++, source, toks,
                places: new Set([...toks].filter(t => match.places?.has(t))), ...countryVote(match, item)});
            if (rank >= 30) break;
        }
    }
    // Palavras presentes em muitas manchetes de assuntos diferentes ("president", "war"…)
    // não servem para dizer que duas manchetes são a mesma história.
    const df = new Map();
    for (const e of entries) for (const t of e.toks) df.set(t, (df.get(t) ?? 0) + 1);
    const common = Math.max(8, entries.length * .08);
    for (const e of entries) e.toks = new Set([...e.toks].filter(t => df.get(t) <= common));
    // Agrupamento guloso, das manchetes mais destacadas para as menos.
    entries.sort((a, b) => a.rank - b.rank);
    const clusters = clusterEntries(entries, true);
    const stories = clusters.map(c => {
        const bySource = new Map();
        for (const m of c.members) {
            const prev = bySource.get(m.source.id);
            if (!prev || m.rank < prev.rank) bySource.set(m.source.id, m);
        }
        const voices = [...bySource.values()];
        const regions = new Set(voices.map(v => v.source.region).filter(Boolean));
        // Destaque por região, com retorno decrescente: a 2ª fonte da mesma região vale 60%
        // da 1ª, a 3ª, 36%… Muitas fontes de um só lugar não decidem o top 10 sozinhas.
        const byRegion = new Map();
        for (const v of voices) {
            const key = v.source.region ?? `@${v.source.id}`;
            if (!byRegion.has(key)) byRegion.set(key, []);
            byRegion.get(key).push(v.source.weight / (1 + v.rank / 8));
        }
        let prominence = 0;
        for (const list of byRegion.values())
            list.sort((a, b) => b - a).forEach((value, i) => { prominence += value * .6 ** i; });
        const newest = Math.min(...c.members.map(m => m.age));
        const coverage = Math.max(0, ...c.members.map(m => m.cluster ?? 0));
        // Esporte, entretenimento e serviço perdem pontos (como na manchete de cada país).
        const softVotes = c.members.filter(m => softKind(m)).length;
        const soft = softVotes * 2 > c.members.length;
        const score = prominence + .9 * regions.size + (newest <= 6 ? .5 : newest <= FRESH_HOURS ? .3 : 0) +
            .03 * Math.min(coverage, 15) - (soft ? 1.8 : 0);
        // Título representativo: o mais parecido com os demais (a formulação "do meio"),
        // preferindo redações diretas a agregadores.
        const rep = c.members.reduce((best, m) => {
            const fit = c.members.reduce((s, o) => s + (o === m ? 0 : overlap(m.toks, o.toks).ratio), 0) +
                (m.source.weight === 1 ? .3 : 0) - m.rank * .01;
            return !best || fit > best.fit ? {m, fit} : best;
        }, null).m;
        const country = storyCountry(c.members);
        return {rep, members: c.members, voices: voices.length, regions: [...regions], country, score, newest};
    });
    stories.sort((a, b) => b.score - a.score);
    // Seleção final: histórias citadas por 2+ fontes primeiro; no máximo 3 sobre o mesmo
    // país, para um único assunto nacional não ocupar a lista inteira.
    const chosen = [], perCountry = new Map();
    const take = list => {
        for (const s of list) {
            if (chosen.length >= want) return;
            if (chosen.includes(s)) continue;
            const n = perCountry.get(s.country) ?? 0;
            if (s.country && n >= 3) continue;
            perCountry.set(s.country, n + 1);
            chosen.push(s);
        }
    };
    take(stories.filter(s => s.voices >= 3));
    take(stories.filter(s => s.voices >= 2));
    take(stories);
    return chosen;
}

export async function resolveWorldInternational(match, options, io) {
    const lang = newsLang(options.lang);
    const clock = () => io.now?.() ?? Date.now();
    const deadline = clock() + (options.budgetMs ?? 30000);
    const sources = (options.sources ?? worldSources(options))
        .map(src => ({...src, via: src.name, health: src.health ?? `w:${src.id}`}))
        .filter(src => usable(io, src));
    io.progress?.({id: 'world-multi', via: fmt(_('{n} international sources'), {n: sources.length})});
    const errors = [];
    // Todas as fontes em paralelo; quem falhar ou demorar simplesmente não vota.
    const results = await Promise.all(sources.map(async source => {
        try {
            const text = await fetchStage(io, source, () => deadline - clock());
            return {source, items: Array.isArray(text) ? text : parseFeed(text, 60)};
        } catch (e) {
            errors.push({via: source.name, kind: e.kind ?? 'other', message: e.message});
            return null;
        }
    }));
    if (io.cancelled?.()) return null;
    const feeds = results.filter(r => r && r.items.length);
    const stories = rankWorldStories(feeds, match, options.now ?? Date.now(), options.count ?? 10);
    if (!stories.length) throw classifyFailure(errors, feeds.length, false);
    const items = stories.map(s => ({
        title: s.rep.title, link: s.rep.link,
        source: s.rep.source.weight === 1 ? s.rep.source.name : s.rep.outlet || s.rep.source.name,
        date: s.rep.date, lang: 'en', country: s.country, original: null, translatedFrom: null,
        voices: s.voices, regions: s.regions,
        links: storyLinks(s.members, s.rep, m => (m.source.weight === 1 ? m.source.name : m.outlet || m.source.name)),
        related: relatedOf(s.members, s.rep, m => (m.source.weight === 1 ? m.source.name : m.outlet || m.source.name)),
        summary: summaryOf(s.members, s.rep),
        image: imageOf(s.members, s.rep),
    }));
    const remaining = deadline - clock();
    if (lang !== 'en' && options.translate !== false && io.translate && remaining > 1500) {
        let out = null;
        try { out = await io.translate(items.map(i => i.title), 'en', lang, remaining); } catch (_e) { /* original */ }
        if (io.cancelled?.()) return null;
        if (out?.length === items.length) {
            items.forEach((item, k) => {
                if (!out[k] || normalize(out[k]) === normalize(item.title)) return;
                item.original = item.title;
                item.title = cleanText(out[k]);
                item.translatedFrom = out.langs?.[k] ?? 'en';
            });
        }
    }
    if (io.cancelled?.()) return null;
    const regions = new Set(feeds.map(f => f.source.region).filter(Boolean));
    return {items, at: Date.now(), via: _('several sources'), perspective: 'international',
        sourceCount: feeds.length, regionCount: regions.size, failed: errors.length};
}
