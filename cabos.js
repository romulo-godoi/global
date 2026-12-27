// Cabos submarinos de internet: dados do mapa público da TeleGeography
// (submarinecablemap.com), baixados quando a camada está ligada e guardados por 30 dias.
// Módulo puro (testável com Node): leitura, simplificação das rotas, empresas e pontos de
// chegada. A rede e o cache ficam em news.js; o desenho, em painter.js.

export const CABLE_SITE = 'https://www.submarinecablemap.com';
export const CABLE_GEO_URL = `${CABLE_SITE}/api/v3/cable/cable-geo.json`;
export const CABLES_TTL = 30 * 24 * 3600 * 1000;
export const CABLES_VERSION = 1;

export function cableURL(id) {
    return `${CABLE_SITE}/api/v3/cable/${encodeURIComponent(id)}.json`;
}

// Página do cabo no mapa da TeleGeography (para "ver no mapa original").
export function cablePage(id) {
    return `${CABLE_SITE}/submarine-cable/${encodeURIComponent(id)}`;
}

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,80}$/;

function validColor(c) {
    return /^#[0-9a-f]{6}$/i.test(c ?? '') ? c.toLowerCase() : '#7fb3c8';
}

// Distância de um ponto ao segmento (em graus, com a longitude encurtada pela latitude).
function segmentDistance(p, a, b) {
    const k = Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180);
    const ax = a[0] * k, ay = a[1], bx = b[0] * k, by = b[1], px = p[0] * k, py = p[1];
    const dx = bx - ax, dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

// Douglas–Peucker: tira os pontos que não mudam a forma da rota (tolerância em graus).
export function simplifyLine(points, tolerance = .05) {
    if (points.length <= 2) return points.slice();
    const keep = new Uint8Array(points.length);
    keep[0] = keep[points.length - 1] = 1;
    let budget = points.length * 32;
    const stack = [[0, points.length - 1]];
    while (stack.length) {
        const [first, last] = stack.pop();
        // Limita o custo até para rotas em zigue-zague. Preserva as extremidades.
        if ((budget -= last - first - 1) < 0) {
            const stride = Math.ceil(points.length / 2048);
            return points.filter((_p, i) => i % stride === 0 || i === points.length - 1);
        }
        let worst = 0, index = -1;
        for (let i = first + 1; i < last; i++) {
            const d = segmentDistance(points[i], points[first], points[last]);
            if (d > worst) {
                worst = d;
                index = i;
            }
        }
        if (index > 0 && worst > tolerance) {
            keep[index] = 1;
            stack.push([first, index], [index, last]);
        }
    }
    return points.filter((_p, i) => keep[i]);
}

// Trechos longos ganham pontos intermediários: na esfera, uma reta entre pontos distantes
// cortaria o caminho (as rotas são desenhadas em latitude/longitude).
function densify(points, remaining, step = 2) {
    const out = [points[0]];
    for (let i = 1; i < points.length; i++) {
        const [x0, y0] = points[i - 1], [x1, y1] = points[i];
        const n = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) / step);
        if (out.length + Math.max(1, n) > remaining) throw new Error('Cable geometry too large');
        for (let k = 1; k < n; k++) out.push([x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n]);
        out.push(points[i]);
    }
    return out;
}

// Linha → trechos, cortados onde a rota pula o antimeridiano (de 179° para −179°).
function splitAtAntimeridian(line) {
    const parts = [];
    let current = [];
    for (const raw of line) {
        if (!Array.isArray(raw) || raw.length < 2) continue;
        const lon = Number(raw[0]), lat = Number(raw[1]);
        if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90) continue;
        const point = [Math.abs(lon) > 180 ? ((lon + 180) % 360 + 360) % 360 - 180 : lon, lat];
        const prev = current[current.length - 1];
        if (prev && Math.abs(point[0] - prev[0]) > 180) {
            // Corta exatamente em ±180°, com a latitude interpolada: a rota continua inteira.
            const east = prev[0] > 0; // indo de +179 para −179 (cruzando para leste)
            const span = east ? 180 - prev[0] + (point[0] + 180) : prev[0] + 180 + (180 - point[0]);
            const t = span > 0 ? (east ? 180 - prev[0] : prev[0] + 180) / span : .5;
            const lat = prev[1] + (point[1] - prev[1]) * t;
            if (Math.abs(prev[0]) !== 180) current.push([east ? 180 : -180, lat]);
            if (current.length > 1) parts.push(current);
            current = Math.abs(point[0]) !== 180 ? [[east ? -180 : 180, lat]] : [];
        }
        current.push(point);
    }
    if (current.length > 1) parts.push(current);
    return parts;
}

const round = v => Math.round(v * 1000) / 1000;

// cable-geo.json (GeoJSON) → [{id, name, color, lines: [[[lon, lat], …], …], label: [lon, lat]}].
// Vários trechos do mesmo cabo (feature_id "x-0", "x-1"…) viram um cabo só.
export function parseCableGeo(text, tolerance = .05) {
    const data = typeof text === 'string' ? JSON.parse(text) : text;
    const features = Array.isArray(data?.features) ? data.features : [];
    let input = 500000, output = 200000;
    if (features.length > 25000) throw new Error('Too many cable features');
    const byId = new Map();
    for (const f of features) {
        const props = f?.properties ?? {};
        const id = String(props.id ?? '').toLowerCase();
        if (!ID_RE.test(id)) continue;
        const geometry = f.geometry ?? {};
        const lines = geometry.type === 'LineString' ? [geometry.coordinates]
            : geometry.type === 'MultiLineString' ? geometry.coordinates : [];
        let cable = byId.get(id);
        if (!cable) {
            const label = Array.isArray(props.coordinates) && props.coordinates.length >= 2 &&
                props.coordinates.every(Number.isFinite) ? [round(props.coordinates[0]), round(props.coordinates[1])] : null;
            cable = {id, name: String(props.name ?? id).replace(/\s+/g, ' ').trim().slice(0, 120), color: validColor(props.color),
                lines: [], label};
            byId.set(id, cable);
        }
        for (const line of Array.isArray(lines) ? lines : []) {
            if (!Array.isArray(line)) continue;
            if ((input -= line.length + 1) < 0) throw new Error('Too many cable points');
            for (const part of splitAtAntimeridian(line)) {
                const simple = densify(simplifyLine(part, tolerance), output).map(([x, y]) => [round(x), round(y)]);
                output -= simple.length;
                if (simple.length > 1) cable.lines.push(simple);
            }
        }
    }
    const cables = [...byId.values()].filter(c => c.lines.length);
    for (const c of cables) {
        if (c.label) continue;
        const line = c.lines[Math.floor(c.lines.length / 2)];
        c.label = line[Math.floor(line.length / 2)];
    }
    return cables.sort((a, b) => a.name.localeCompare(b.name));
}

// Sufixos de empresas que vêm depois de uma vírgula ("Telstra, Inc."): não são outra empresa.
const SUFFIX = /^(?:inc|ltd|llc|l\.l\.c|plc|corp|corporation|co|company|s\.?a|s\.?p\.?a|s\.?a\.?s|s\.?l|s\.?r\.?l|gmbh|ag|b\.?v|n\.?v|pte\.? ltd|pty\.? ltd|sa de cv|limited|lp|l\.p|kk|k\.k|oy|ab|as|a\/s)\.?$/i;

// "Meta, Orange, Telstra, Inc., Vodafone" → ["Meta", "Orange", "Telstra, Inc.", "Vodafone"]
export function splitCompanies(text) {
    if (!text || typeof text !== 'string') return [];
    const out = [];
    for (const part of text.split(/,\s*/)) {
        const name = part.trim();
        if (!name) continue;
        if (out.length && SUFFIX.test(name)) out[out.length - 1] += `, ${name}`;
        else out.push(name);
    }
    return [...new Set(out)].slice(0, 80);
}

function cleanText(value, max = 200) {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

// "45,000 km" → 45000
export function parseLength(text) {
    const m = /([\d.,\s]+)\s*km/i.exec(String(text ?? ''));
    if (!m) return null;
    const n = Number(m[1].replace(/[\s,]/g, ''));
    return Number.isFinite(n) && n > 0 ? n : null;
}

function safeUrl(url) {
    if (typeof url !== 'string') return null;
    const u = url.trim();
    if (/^https?:\/\/[^\s"'<>]+$/i.test(u)) return u.replace(/^http:/i, 'https:');
    if (/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s"'<>]*)?$/i.test(u)) return `https://${u}`;
    return null;
}

// Detalhes de um cabo (api/v3/cable/<id>.json) → objeto limpo.
export function parseCableDetail(text) {
    const d = typeof text === 'string' ? JSON.parse(text) : text;
    if (!d || typeof d !== 'object' || !ID_RE.test(String(d.id ?? '').toLowerCase())) throw new Error('unexpected cable data');
    const landings = (Array.isArray(d.landing_points) ? d.landing_points : []).map(p => {
        const full = cleanText(p?.name, 160);
        const country = cleanText(p?.country, 80);
        // "Fortaleza, Brazil" → cidade "Fortaleza" (o país vem à parte).
        const city = country && full.endsWith(`, ${country}`) ? full.slice(0, -country.length - 2) : full;
        return {city, country, tbd: !!p?.is_tbd};
    }).filter(p => p.city || p.country);
    const year = Number(d.rfs_year);
    return {
        id: String(d.id).toLowerCase(),
        name: cleanText(d.name, 120),
        length: cleanText(d.length, 40),
        lengthKm: parseLength(d.length),
        owners: splitCompanies(d.owners),
        suppliers: splitCompanies(d.suppliers),
        rfs: cleanText(d.rfs, 40),
        rfsYear: Number.isInteger(year) && year > 1850 && year < 2200 ? year : null,
        planned: d.is_planned === true,
        url: safeUrl(d.url),
        notes: cleanText(d.notes, 400),
        landings,
    };
}

// Nomes de países e territórios como a TeleGeography escreve → código ISO (para a bandeira
// e o nome no idioma do usuário). Os demais são achados pelos nomes da base cartográfica.
const COUNTRY_ALIASES = {
    'congo, dem. rep.': 'CD', 'congo, rep.': 'CG', 'democratic republic of the congo': 'CD', 'republic of the congo': 'CG',
    'congo': 'CG', "cote d'ivoire": 'CI', 'korea, rep.': 'KR', 'korea': 'KR', 'south korea': 'KR', 'viet nam': 'VN',
    'russian federation': 'RU', 'united states': 'US', 'usa': 'US', 'united kingdom': 'GB', 'uk': 'GB', 'cabo verde': 'CV',
    'micronesia, federated states of': 'FM', 'micronesia': 'FM', 'timor-leste': 'TL', 'east timor': 'TL', 'brunei darussalam': 'BN',
    'saint vincent and the grenadines': 'VC', 'sao tome and principe': 'ST', 'syrian arab republic': 'SY', 'iran, islamic rep.': 'IR',
    'egypt, arab rep.': 'EG', 'yemen, rep.': 'YE', 'gambia, the': 'GM', 'the gambia': 'GM', 'bahamas, the': 'BS', 'the bahamas': 'BS',
    'turkiye': 'TR', 'turkey': 'TR', 'czechia': 'CZ', 'eswatini': 'SZ', 'north macedonia': 'MK', 'palestine': 'PS',
    'guam': 'GU', 'hong kong': 'HK', 'china, hong kong sar': 'HK', 'macau': 'MO', 'macao': 'MO', 'french polynesia': 'PF',
    'reunion': 'RE', 'mayotte': 'YT', 'guadeloupe': 'GP', 'martinique': 'MQ', 'french guiana': 'GF',
    'saint pierre and miquelon': 'PM', 'saint barthelemy': 'BL', 'saint martin': 'MF', 'sint maarten': 'SX', 'curacao': 'CW',
    'aruba': 'AW', 'bonaire, sint eustatius and saba': 'BQ', 'anguilla': 'AI', 'montserrat': 'MS', 'cayman islands': 'KY',
    'bermuda': 'BM', 'gibraltar': 'GI', 'faroe islands': 'FO', 'guernsey': 'GG', 'jersey': 'JE', 'isle of man': 'IM',
    'aland islands': 'AX', 'svalbard and jan mayen': 'SJ', 'norfolk island': 'NF', 'cook islands': 'CK', 'niue': 'NU',
    'tokelau': 'TK', 'pitcairn islands': 'PN', 'christmas island': 'CX', 'cocos (keeling) islands': 'CC',
    'northern mariana islands': 'MP', 'american samoa': 'AS', 'virgin islands (u.s.)': 'VI', 'u.s. virgin islands': 'VI',
    'virgin islands (u.k.)': 'VG', 'british virgin islands': 'VG', 'turks and caicos islands': 'TC', 'wallis and futuna': 'WF',
    'saint helena, ascension and tristan da cunha': 'SH', 'saint helena': 'SH', 'british indian ocean territory': 'IO',
    'falkland islands': 'FK', 'greenland': 'GL', 'puerto rico': 'PR', 'new caledonia': 'NC', 'western sahara': 'EH',
    'antarctica': 'AQ', 'taiwan': 'TW', 'kosovo': 'XK',
};

function fold(text) {
    return String(text ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, "'")
        .replace(/\s+/g, ' ').trim();
}

// Índice nome → código, com a base de países (nomes em inglês e alternativos).
export function countryIndex(countries) {
    const index = new Map(Object.entries(COUNTRY_ALIASES));
    for (const c of countries) {
        for (const name of [c.n, c.q?.en, c.pt]) {
            const key = fold(name);
            if (key && !index.has(key)) index.set(key, c.c);
        }
    }
    return index;
}

// Pontos de chegada agrupados por país, na ordem em que aparecem:
// [{code (ou null), country (nome em inglês), cities: [...]}].
export function landingsByCountry(landings, index) {
    const groups = new Map();
    for (const p of landings ?? []) {
        const key = fold(p.country);
        const code = index.get(key) ?? null;
        const id = code ?? key;
        if (!groups.has(id)) groups.set(id, {code, country: p.country, cities: []});
        const g = groups.get(id);
        if (p.city && !g.cities.includes(p.city)) g.cities.push(p.city);
    }
    return [...groups.values()];
}

// ---------- seleção na tela ----------
// Distância (px) de (x, y) ao cabo mais próximo, entre os trechos projetados na tela:
// [{cable, pts: Float32Array [x0, y0, x1, y1, …] com NaN separando trechos, box: [x0, y0, x1, y1]}].
export function nearestCable(projected, x, y, maxDist = 7) {
    let best = null, bestDist = maxDist;
    for (const item of projected ?? []) {
        const b = item.box;
        if (x < b[0] - maxDist || x > b[2] + maxDist || y < b[1] - maxDist || y > b[3] + maxDist) continue;
        const p = item.pts;
        for (let i = 0; i + 3 < p.length; i += 2) {
            const ax = p[i], ay = p[i + 1], bx = p[i + 2], by = p[i + 3];
            if (Number.isNaN(ax) || Number.isNaN(bx)) continue;
            const dx = bx - ax, dy = by - ay;
            const len = dx * dx + dy * dy;
            const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
            const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
            if (d < bestDist) {
                bestDist = d;
                best = item.cable;
            }
        }
    }
    return best ? {cable: best, distance: bestDist} : null;
}

// Pontos totais (para medir o custo do desenho).
export function pointCount(cables) {
    return cables.reduce((n, c) => n + c.lines.reduce((m, l) => m + l.length, 0), 0);
}
