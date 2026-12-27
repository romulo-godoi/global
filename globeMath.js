// Geometria e astronomia puras: sem dependências do GNOME. Testável com Node.
import {N_} from './i18n.js';
export const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const TAU = Math.PI * 2;

export function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
export function wrap(lon) { return ((lon + 180) % 360 + 360) % 360 - 180; }

// Projeção ortográfica: x para leste, y para norte, z para o observador.
export function toView(lon, lat, centerLon, centerLat) {
    const a = lat * RAD, d = wrap(lon - centerLon) * RAD, b = centerLat * RAD;
    return {
        x: Math.cos(a) * Math.sin(d),
        y: Math.sin(a) * Math.cos(b) - Math.cos(a) * Math.sin(b) * Math.cos(d),
        z: Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(d),
    };
}

// Inversa da projeção: ponto do disco (x, y; raio 1) → {lon, lat}, ou null fora do disco.
export function fromView(x, y, centerLon, centerLat) {
    const rr = x * x + y * y;
    if (rr > 1) return null;
    const z = Math.sqrt(1 - rr), b = centerLat * RAD;
    const lat = Math.asin(clamp(y * Math.cos(b) + z * Math.sin(b), -1, 1)) / RAD;
    const lon = wrap(centerLon + Math.atan2(x, z * Math.cos(b) - y * Math.sin(b)) / RAD);
    return {lon, lat};
}

// Centro da vista que põe o ponto geográfico (lon, lat) na posição (x, y) do disco.
// Usado no zoom em direção ao cursor. Algumas iterações bastam (erro < 0,01°).
export function centerFor(lon, lat, x, y, startLon, startLat) {
    let cl = startLon, cb = startLat;
    for (let i = 0; i < 12; i++) {
        const at = fromView(x, y, cl, cb);
        if (!at) break;
        const dl = wrap(lon - at.lon), db = lat - at.lat;
        cl = wrap(cl + dl);
        cb = clamp(cb + db, -80, 80);
        if (Math.abs(dl) < .005 && Math.abs(db) < .005) break;
    }
    return {lon: cl, lat: cb};
}

// Distância angular (graus) entre dois pontos da esfera.
export function angularDistance(lon1, lat1, lon2, lat2) {
    const p1 = lat1 * RAD, p2 = lat2 * RAD, dl = wrap(lon2 - lon1) * RAD;
    const c = Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl);
    return Math.acos(clamp(c, -1, 1)) * DEG;
}

function limbPoint(a, b) {
    const t = a.z / (a.z - b.z);
    const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
    const h = Math.hypot(x, y) || 1;
    return {x: x / h, y: y / h, z: 0};
}

function ccwDelta(from, to) {
    return ((to - from) % TAU + TAU) % TAU;
}

function pushArc(out, from, delta, step) {
    const n = Math.max(1, Math.ceil(delta / step));
    for (let i = 1; i < n; i++) {
        const t = from + delta * i / n;
        out.push({x: Math.cos(t), y: Math.sin(t), z: 0});
    }
}

// Recorte simples (corda entre as saídas): usado apenas para buracos pequenos.
export function clipHemisphere(points) {
    if (!points.length) return [];
    const output = [];
    let previous = points[points.length - 1];
    for (const next of points) {
        const wasInside = previous.z >= 0;
        const isInside = next.z >= 0;
        if (wasInside !== isInside) output.push(limbPoint(previous, next));
        if (isInside) output.push(next);
        previous = next;
    }
    return output;
}

// Recorte correto de um anel (interior à esquerda, sentido anti-horário visto de fora)
// pelo hemisfério visível. Os trechos que saem do disco são ligados por arcos do
// limbo, então países grandes na borda (Rússia, Canadá, Antártida) não perdem área.
// Devolve uma lista de anéis já projetados (coordenadas unitárias do disco).
export function clipToDisc(points, step = 0.06) {
    const n = points.length;
    if (n < 3) return [];
    let start = -1, anyIn = false;
    for (let i = 0; i < n; i++) {
        if (points[i].z >= 0) anyIn = true;
        else if (start < 0) start = i;
    }
    if (start < 0) return [points];
    if (!anyIn) return [];
    const chains = [];
    let current = null;
    for (let k = 0; k < n; k++) {
        const a = points[(start + k) % n], b = points[(start + k + 1) % n];
        const aIn = a.z >= 0, bIn = b.z >= 0;
        if (aIn) current.pts.push(a);
        if (aIn === bIn) continue;
        const p = limbPoint(a, b);
        const angle = Math.atan2(p.y, p.x);
        if (!aIn) {
            current = {pts: [p], entry: angle, exit: 0};
        } else {
            current.pts.push(p);
            current.exit = angle;
            chains.push(current);
            current = null;
        }
    }
    const used = new Array(chains.length).fill(false);
    const rings = [];
    for (let first = 0; first < chains.length; first++) {
        if (used[first]) continue;
        const ring = [];
        let index = first;
        while (!used[index]) {
            used[index] = true;
            const chain = chains[index];
            for (const p of chain.pts) ring.push(p);
            let best = first, bestDelta = Infinity;
            for (let j = 0; j < chains.length; j++) {
                if (used[j] && j !== first) continue;
                const d = ccwDelta(chain.exit, chains[j].entry);
                if (d < bestDelta) { bestDelta = d; best = j; }
            }
            pushArc(ring, chain.exit, bestDelta, step);
            index = best;
        }
        if (ring.length >= 3) rings.push(ring);
    }
    return rings;
}

export function projectRing(ring, lon, lat) {
    return clipHemisphere(ring.map(p => toView(p[0], p[1], lon, lat)));
}

export function projectPolygon(ring, lon, lat) {
    return clipToDisc(ring.map(p => toView(p[0], p[1], lon, lat)));
}

// Calota esférica (interior à esquerda) de raio angular `radius` em torno de (lon, lat).
export function capRing(lon, lat, radius, segments = 144) {
    const l = lon * RAD, p = lat * RAD, r = radius * RAD;
    const c = [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
    let e = [-Math.sin(l), Math.cos(l), 0];
    const n = [
        c[1] * e[2] - c[2] * e[1],
        c[2] * e[0] - c[0] * e[2],
        c[0] * e[1] - c[1] * e[0],
    ];
    const ring = [];
    for (let i = 0; i < segments; i++) {
        const t = i / segments * TAU;
        const v = [0, 1, 2].map(k => c[k] * Math.cos(r) + Math.sin(r) * (e[k] * Math.cos(t) + n[k] * Math.sin(t)));
        ring.push([Math.atan2(v[1], v[0]) * DEG, Math.asin(clamp(v[2], -1, 1)) * DEG]);
    }
    return ring;
}

// Projeta uma calota; `full` indica que ela cobre todo o disco visível.
export function projectCap(lon, lat, radius, viewLon, viewLat, segments = 144) {
    const rings = projectPolygon(capRing(lon, lat, radius, segments), viewLon, viewLat);
    if (rings.length) return {full: false, rings};
    return {full: angularDistance(lon, lat, viewLon, viewLat) < radius, rings: []};
}

export function pointInRing(x, y, vertices) {
    let inside = false;
    for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
        const a = vertices[i], b = vertices[j];
        if (((a.y > y) !== (b.y > y)) &&
            x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
}

// Paridade par-ímpar sobre todos os anéis de um país (respeita buracos, ex.: Lesoto).
export function pointInRings(x, y, rings) {
    let inside = false;
    for (const ring of rings) if (pointInRing(x, y, ring)) inside = !inside;
    return inside;
}

export function ringArea(ring) {
    let a = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
        a += ring[j].x * ring[i].y - ring[i].x * ring[j].y;
    return a / 2;
}

export function sunPosition(now = new Date()) {
    const julian = now.getTime() / 86400000 + 2440587.5;
    const n = julian - 2451545;
    const g = (357.528 + 0.9856003 * n) * RAD;
    const lambda = (280.460 + 0.9856474 * n + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
    const eps = (23.439 - .0000004 * n) * RAD;
    const rightAscension = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda)) * DEG;
    const declination = Math.asin(Math.sin(eps) * Math.sin(lambda)) * DEG;
    const gst = 280.46061837 + 360.98564736629 * n;
    return {lon: wrap(rightAscension - gst), lat: declination};
}

export function solarCosine(lon, lat, sun) {
    const p = lat * RAD, s = sun.lat * RAD;
    return Math.sin(p) * Math.sin(s) + Math.cos(p) * Math.cos(s) * Math.cos(wrap(lon - sun.lon) * RAD);
}

// Faixas de crepúsculo: calotas concêntricas em torno do ponto antissolar.
// Cada uma escurece um pouco; juntas reproduzem a rampa suave dia → noite.
export function nightBands(sun, layers = 14, maxOpacity = .76, from = .12, to = -.11) {
    const alpha = 1 - (1 - maxOpacity) ** (1 / layers);
    const center = {lon: wrap(sun.lon + 180), lat: -sun.lat};
    const bands = [];
    for (let i = 0; i < layers; i++) {
        const t = from + (to - from) * (i + .5) / layers;
        bands.push({...center, radius: Math.acos(clamp(-t, -1, 1)) * DEG, alpha});
    }
    return bands;
}

export function easeInOut(t) {
    return t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

// Interpolação de longitude pelo caminho mais curto.
export function lerpLon(a, b, t) {
    return wrap(a + wrap(b - a) * t);
}

function planarInRing(lon, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i], b = ring[j];
        if ((a[1] > lat) !== (b[1] > lat) && lon < (b[0] - a[0]) * (lat - a[1]) / (b[1] - a[1]) + a[0])
            inside = !inside;
    }
    return inside;
}

// País que contém o ponto (lon, lat), ou null (oceano). Respeita buracos.
const bounds = new WeakMap();
export function countryAt(lon, lat, polygons) {
    for (const country of polygons) {
        let inside = false;
        let boxes = bounds.get(country);
        if (!boxes) {
            boxes = [...country.p, ...(country.h ?? [])].map(ring => {
                let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
                for (const [x, y] of ring) {
                    west = Math.min(x, west); east = Math.max(x, east);
                    south = Math.min(y, south); north = Math.max(y, north);
                }
                return {ring, west, east, south, north};
            });
            bounds.set(country, boxes);
        }
        for (const b of boxes) {
            if (lon < b.west || lon > b.east || lat < b.south || lat > b.north) continue;
            if (planarInRing(lon, lat, b.ring)) inside = !inside;
        }
        if (inside) return country;
    }
    return null;
}

// Nome aproximado do mar/oceano entre os trópicos (onde o Sol pode estar a pino).
// Nome do mar ou oceano (em inglês; traduzido na hora de mostrar).
export function oceanName(lon, lat) {
    lon = wrap(lon);
    if (lat >= 66.5) return N_('Arctic Ocean');
    if (lon >= -90 && lon <= -60 && lat >= 9 && lat <= 23) return N_('Caribbean Sea');
    if (lon >= -98 && lon <= -81 && lat >= 18 && lat <= 31) return N_('Gulf of Mexico');
    if (lon >= 32 && lon <= 44 && lat >= 12 && lat <= 28) return N_('Red Sea');
    if (lon >= 99 && lon <= 121 && lat >= 0 && lat <= 25) return N_('South China Sea');
    if (lon > -70 && lon < 20) return N_('Atlantic Ocean');
    if (lon >= 20 && lon < 100) return N_('Indian Ocean');
    if (lon >= 100 && lon < 130 && lat < 0) return N_('Indian Ocean');
    return N_('Pacific Ocean');
}

// ---------- geometria pré-calculada (otimização) ----------
// Cada vértice vira um vetor unitário 3D uma única vez; projetar passa a ser uma
// multiplicação por matriz (sem seno/cosseno por vértice a cada quadro). Países que
// estão inteiros atrás do planeta são descartados por uma calota envolvente.

// Matriz 3×3 (linhas x, y, z) equivalente a toView(…, lon, lat).
export function viewMatrix(lon, lat) {
    const c = lon * RAD, b = lat * RAD;
    const sc = Math.sin(c), cc = Math.cos(c), sb = Math.sin(b), cb = Math.cos(b);
    return [-sc, cc, 0, -sb * cc, -sb * sc, cb, cb * cc, cb * sc, sb];
}

export function prepareRing(ring) {
    const n = ring.length;
    const xyz = new Float64Array(n * 3);
    const seam = new Uint8Array(n); // aresta i→i+1 sobre o antimeridiano (costura artificial)
    for (let i = 0; i < n; i++) {
        const lo = ring[i][0] * RAD, la = ring[i][1] * RAD, cl = Math.cos(la);
        xyz[i * 3] = cl * Math.cos(lo);
        xyz[i * 3 + 1] = cl * Math.sin(lo);
        xyz[i * 3 + 2] = Math.sin(la);
        const next = ring[(i + 1) % n];
        seam[i] = Math.abs(ring[i][0]) >= 179.99 && Math.abs(next[0]) >= 179.99 ? 1 : 0;
    }
    return {xyz, seam, n};
}

// Calota que envolve todos os vértices: centro (vetor unitário) e seno do raio angular.
function boundingCap(prepared) {
    let x = 0, y = 0, z = 0, count = 0;
    for (const p of prepared) {
        for (let i = 0; i < p.n; i++) {
            x += p.xyz[i * 3]; y += p.xyz[i * 3 + 1]; z += p.xyz[i * 3 + 2];
            count++;
        }
    }
    const len = Math.hypot(x, y, z);
    if (len < 1e-6 || !count) return {x: 0, y: 0, z: 1, sin: 2}; // envolve tudo (ex.: Antártida)
    x /= len; y /= len; z /= len;
    let minDot = 1;
    for (const p of prepared) {
        for (let i = 0; i < p.n; i++)
            minDot = Math.min(minDot, x * p.xyz[i * 3] + y * p.xyz[i * 3 + 1] + z * p.xyz[i * 3 + 2]);
    }
    // sin(raio) = cos(90° − raio); raio > 90° → nunca descartar.
    return {x, y, z, sin: minDot <= 0 ? 2 : Math.sqrt(1 - minDot * minDot)};
}

export function prepared(country) {
    if (country._geo) return country._geo;
    const rings = (country.p ?? []).map(prepareRing);
    const holes = (country.h ?? []).map(prepareRing);
    const geo = {rings, holes, cap: boundingCap(rings)};
    Object.defineProperty(country, '_geo', {value: geo, enumerable: false});
    return geo;
}

// Falso se o país inteiro está atrás do horizonte para a vista M.
export function maybeVisible(geo, M) {
    const c = geo.cap;
    return M[6] * c.x + M[7] * c.y + M[8] * c.z > -c.sin - 1e-3;
}

const dragBuffers = new WeakMap();
export function projectPrepared(p, M, fast = false) {
    let out = fast ? dragBuffers.get(p) : null;
    if (!out) {
        out = new Array(p.n);
        if (fast) dragBuffers.set(p, out);
    }
    const {xyz} = p;
    const [a0, a1, a2, b0, b1, b2, c0, c1, c2] = M;
    for (let i = 0, j = 0; i < p.n; i++, j += 3) {
        const X = xyz[j], Y = xyz[j + 1], Z = xyz[j + 2];
        const v = out[i] ??= {};
        v.x = a0 * X + a1 * Y + a2 * Z;
        v.y = b0 * X + b1 * Y + b2 * Z;
        v.z = c0 * X + c1 * Y + c2 * Z;
    }
    return out;
}

export function projectLonLat(lon, lat, M) {
    const lo = lon * RAD, la = lat * RAD, cl = Math.cos(la);
    const X = cl * Math.cos(lo), Y = cl * Math.sin(lo), Z = Math.sin(la);
    return {x: M[0] * X + M[1] * Y + M[2] * Z, y: M[3] * X + M[4] * Y + M[5] * Z, z: M[6] * X + M[7] * Y + M[8] * Z};
}

// ---------- calotas direto na vista (otimização) ----------
// capRing() + toView() calculam ~12 senos e cossenos por vértice (ida a longitude/latitude
// e volta). A noite usa ~18 calotas de 144 vértices com o mesmo centro: aqui a base da
// calota (centro e dois eixos) é girada para a vista uma vez só, e cada vértice sai de uma
// tabela fixa de senos e cossenos, só com multiplicações. Mesmos vértices, na mesma ordem.
const circleTables = new Map();

function circleTable(segments) {
    let table = circleTables.get(segments);
    if (!table) {
        table = {cos: new Float64Array(segments), sin: new Float64Array(segments)};
        for (let i = 0; i < segments; i++) {
            const t = i / segments * TAU;
            table.cos[i] = Math.cos(t);
            table.sin[i] = Math.sin(t);
        }
        circleTables.set(segments, table);
    }
    return table;
}

// Base de uma calota centrada em (lon, lat), já nas coordenadas da vista M: o centro (c) e
// dois eixos perpendiculares (e: leste, n: norte), os mesmos de capRing().
export function capFrame(lon, lat, M) {
    const l = lon * RAD, p = lat * RAD;
    const c = [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
    const e = [-Math.sin(l), Math.cos(l), 0];
    const n = [c[1] * e[2] - c[2] * e[1], c[2] * e[0] - c[0] * e[2], c[0] * e[1] - c[1] * e[0]];
    const turn = v => ({x: M[0] * v[0] + M[1] * v[1] + M[2] * v[2], y: M[3] * v[0] + M[4] * v[1] + M[5] * v[2],
        z: M[6] * v[0] + M[7] * v[1] + M[8] * v[2]});
    return {c: turn(c), e: turn(e), n: turn(n)};
}

// Borda da calota de raio angular `radius` (graus), em coordenadas da vista ({x, y, z}).
export function capOutline(frame, radius, segments = 144) {
    const r = radius * RAD, cr = Math.cos(r), sr = Math.sin(r);
    const {c, e, n} = frame;
    const table = circleTable(segments);
    const out = new Array(segments);
    for (let i = 0; i < segments; i++) {
        const ct = table.cos[i] * sr, st = table.sin[i] * sr;
        out[i] = {x: c.x * cr + e.x * ct + n.x * st, y: c.y * cr + e.y * ct + n.y * st, z: c.z * cr + e.z * ct + n.z * st};
    }
    return out;
}

// Equivalente a projectCap(), a partir da base já girada: `full` = cobre todo o disco.
export function projectCapFrame(frame, radius, segments = 144) {
    const rings = clipToDisc(capOutline(frame, radius, segments));
    if (rings.length) return {full: false, rings};
    // Nenhuma borda no disco: ou a calota cobre tudo (o centro da vista está dentro dela), ou nada.
    return {full: frame.c.z > Math.cos(radius * RAD), rings: []};
}

// ---------- grade de coordenadas pré-calculada ----------
// Paralelos e meridianos a cada 15°, como vetores unitários calculados uma vez por passo
// (1°, 2° ou 3° entre vértices): a cada quadro, só a rotação.
const graticules = new Map();

export function graticuleLines(step = 1) {
    let lines = graticules.get(step);
    if (lines) return lines;
    lines = [];
    const add = (count, at) => {
        const xyz = new Float64Array(count * 3);
        for (let i = 0; i < count; i++) {
            const [lo, la] = at(i);
            const cl = Math.cos(la * RAD);
            xyz[i * 3] = cl * Math.cos(lo * RAD);
            xyz[i * 3 + 1] = cl * Math.sin(lo * RAD);
            xyz[i * 3 + 2] = Math.sin(la * RAD);
        }
        lines.push(xyz);
    };
    for (let la = -75; la <= 75; la += 15) add(Math.floor(360 / step) + 1, i => [i * step - 180, la]);
    for (let lo = -180; lo < 180; lo += 15) add(Math.floor(180 / step) + 1, i => [lo, i * step - 90]);
    graticules.set(step, lines);
    return lines;
}
