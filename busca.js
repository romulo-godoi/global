// Busca de países pelo nome (a barra no topo da coluna). Módulo puro, testável com Node.
// Aceita o nome no idioma escolhido, em inglês, em português, o nome nativo, a sigla ISO
// e apelidos comuns (EUA, Reino Unido, Holanda…), sem diferenciar acentos e maiúsculas.
import {COUNTRY_ALIASES} from './sources.js';

export function fold(text) {
    return String(text ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// Pontos de um nome para a consulta: igual > começa com > uma palavra começa com > contém.
function scoreName(n, q) {
    if (!n) return 0;
    if (n === q) return 100;
    if (n.startsWith(q)) return 90 - Math.min(20, n.length - q.length) * .5;
    if (n.split(' ').some(word => word.startsWith(q))) return 70;
    if (q.length >= 3 && n.includes(q)) return 50;
    return 0;
}

// countries: [{c, n, pt?, nat?, q?}]; nameOf(country) → nome no idioma escolhido.
// → [{country, name, score}] (no máximo `max`), melhores primeiro.
const foldedNames = new WeakMap();
export function searchCountries(query, countries, nameOf, max = 6) {
    const q = fold(query);
    if (!q) return [];
    const aliases = aliasIndex();
    const out = [];
    for (const country of countries) {
        if (country.c === 'AQ') continue;
        const name = nameOf(country);
        let index = foldedNames.get(country);
        if (index?.name !== name || !index) {
            index = {name, primary: fold(name), other: [country.n, country.pt, country.nat,
                country.q?.en, country.q?.pt, country.q?.nat].map(fold)};
            foldedNames.set(country, index);
        }
        let score = scoreName(index.primary, q);
        for (const other of index.other)
            score = Math.max(score, scoreName(other, q) - 5);
        if (q.length === 2 && q === country.c.toLowerCase()) score = Math.max(score, 85);
        if (q.length >= 3) for (const alias of aliases.get(country.c) ?? []) score = Math.max(score, scoreName(alias, q) - 12);
        if (score > 0) out.push({country, name, score});
    }
    out.sort((a, b) => b.score - a.score || a.name.length - b.name.length || a.name.localeCompare(b.name));
    return out.slice(0, max);
}

let aliasCache = null;
function aliasIndex() {
    if (!aliasCache) {
        aliasCache = new Map();
        // Apelidos e capitais ("EUA", "Holanda", "Moscou"); radicais como "brasileir*" ficam de fora.
        for (const [code, terms] of Object.entries(COUNTRY_ALIASES))
            aliasCache.set(code, terms.filter(t => !t.endsWith('*')).map(fold));
    }
    return aliasCache;
}
