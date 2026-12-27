// Desenho Cairo do papel de parede e do globo. Sem St/Clutter: pode ser testado
// fora do GNOME Shell renderizando para um PNG.
//
// Identidade visual "atlas noturno": continentes em pergaminho sobre oceano azul
// profundo; o único destaque forte é a linha do crepúsculo, em âmbar.
import Cairo from 'cairo';
import {clamp, wrap, toView, clipToDisc, clipHemisphere, pointInRings, sunPosition, nightBands, viewMatrix, prepared,
    maybeVisible, projectPrepared, projectLonLat, capFrame, capOutline, projectCapFrame, graticuleLines} from './globeMath.js';

const TAU = Math.PI * 2;

// Paleta (RGB 0–1).
export const PALETTE = {
    skyCenter: [.051, .145, .239],   // #0D253D
    skyEdge: [.016, .051, .098],     // #040D19
    oceanLight: [.180, .443, .561],  // #2E718F
    oceanMid: [.078, .282, .404],    // #144867
    oceanDeep: [.039, .149, .255],   // #0A2641
    land: [.847, .780, .631],        // #D8C7A1 pergaminho
    landHover: [.914, .859, .714],   // #E9DBB6
    landFavorite: [.886, .800, .600],// #E2CC99
    landSelected: [.973, .914, .776],// #F8E9C6
    border: [.282, .231, .157],      // #483B28 sépia
    label: [.247, .196, .125],       // #3F3220 sépia escura (nomes dos países)
    amber: [.949, .651, .353],       // #F2A65A crepúsculo
    night: [.039, .114, .227],       // #0A1D3A (noite azulada: a terra vira ardósia, não cinza)
};

// Seis tons claros de atlas (vizinhos nunca repetem a cor: ver campo "k" em countries.json).
export const COUNTRY_TONES = [
    [.804, .855, .714],  // sálvia     #CDDAB6
    [.910, .839, .671],  // areia      #E8D6AB
    [.906, .773, .725],  // rosa-argila #E7C5B9
    [.816, .776, .875],  // lilás      #D0C6DF
    [.733, .851, .812],  // menta      #BBD9CF
    [.937, .808, .647],  // damasco    #EFCEA5
];

function tone(country, lift = 0) {
    const t = COUNTRY_TONES[(country.k ?? 0) % COUNTRY_TONES.length];
    return lift ? t.map(v => v + (1 - v) * lift) : t;
}

const rgb = (cr, c, a = 1) => cr.setSourceRGBA(c[0], c[1], c[2], a);

function addRing(cr, points, cx, cy, r) {
    if (points.length < 3) return;
    cr.moveTo(cx + points[0].x * r, cy - points[0].y * r);
    for (let i = 1; i < points.length; i++)
        cr.lineTo(cx + points[i].x * r, cy - points[i].y * r);
    cr.closePath();
}

// Contorno do anel original, sem desenhar as costuras artificiais do antimeridiano
// (Rússia, Fiji, Antártida) nem os trechos atrás do horizonte.
function strokeRing(cr, seam, view, cx, cy, r) {
    const n = view.length;
    let pen = false;
    for (let i = 0; i <= n; i++) {
        const pa = view[i % n], pb = view[(i + 1) % n];
        if (i === n || pa.z < 0 || pb.z < 0 || seam[i % n]) { pen = false; continue; }
        if (!pen) { cr.moveTo(cx + pa.x * r, cy - pa.y * r); pen = true; }
        cr.lineTo(cx + pb.x * r, cy - pb.y * r);
    }
}

function drawStroke(cr, pts, cx, cy, r, closed = false) {
    let started = false;
    const list = closed ? [...pts, pts[0]] : pts;
    for (const point of list) {
        if (point.z < 0) { started = false; continue; }
        if (!started) { cr.moveTo(cx + point.x * r, cy - point.y * r); started = true; }
        else cr.lineTo(cx + point.x * r, cy - point.y * r);
    }
}

// Atmosfera: um anel fino e frio em volta do planeta (fica no fundo, muda só com o zoom).
export function paintHalo(cr, cx, cy, r) {
    const halo = new Cairo.RadialGradient(cx, cy, r * .96, cx, cy, r * 1.22);
    halo.addColorStopRGBA(0, .45, .72, .90, .30);
    halo.addColorStopRGBA(.25, .30, .58, .82, .14);
    halo.addColorStopRGBA(1, .10, .30, .55, 0);
    cr.setSource(halo);
    cr.arc(cx, cy, r * 1.25, 0, TAU);
    cr.fill();
}

export function paintBackground(cr, w, h, cx = w * .43, cy = h * .52) {
    const sky = new Cairo.RadialGradient(cx, cy, 0, cx, cy, Math.hypot(w, h) * .62);
    sky.addColorStopRGB(0, ...PALETTE.skyCenter);
    sky.addColorStopRGB(1, ...PALETTE.skyEdge);
    cr.setSource(sky);
    cr.rectangle(0, 0, w, h);
    cr.fill();
    // Estrelas discretas; algumas mornas, como num céu real.
    for (let i = 0; i < 170; i++) {
        const x = ((i * 139.37 + 87.1) % 997) / 997 * w;
        const y = ((i * 281.61 + 45.6) % 991) / 991 * h;
        const warm = i % 11 === 0;
        cr.setSourceRGBA(warm ? 1 : .80, warm ? .86 : .88, warm ? .70 : 1, .10 + (i % 7) * .022);
        cr.arc(x, y, i % 13 === 0 ? 1.15 : .55, 0, TAU);
        cr.fill();
    }
}

// ---------- caches de desenho ----------
// Medição (tela 1200×1200): atmosfera 15 ms, oceano 10 ms, volume 11 ms e noite 16 ms
// por quadro, contra 1,5 ms para projetar todos os países. Os gradientes fixos agora
// são desenhados uma vez por tamanho do globo e apenas copiados nos quadros seguintes.

function deviceScale(cr) {
    try {
        const [sx] = cr.getTarget().getDeviceScale();
        return sx > 0 ? sx : 1;
    } catch (_e) {
        return 1;
    }
}

// Superfícies de "decoração" que só dependem do raio (e da posição subpixel do centro).
const decorCache = new Map();

// Apenas superfícies próprias. Algumas versões do binding só as liberam via GC.
function releaseSurface(surface) {
    if (typeof surface?.finish === 'function') surface.finish();
    else surface?.$dispose?.();
}

function evict(cache, key) {
    const entry = cache.get(key);
    cache.delete(key);
    releaseSurface(entry?.surface);
    releaseSurface(entry?.under);
    releaseSurface(entry?.over);
}

// Cada monitor com globo (s.slot) tem os seus caches: com um cache só, dois monitores
// se revezavam nele e o quadro de cada minuto era sempre redesenhado por inteiro.
const slots = new Set();

function slotOf(s) {
    const slot = s.slot ?? 0;
    slots.add(slot);
    return slot;
}

// Decorações guardadas: o tamanho atual e o anterior ao zoom, mais um por monitor extra.
function decorLimit() {
    return Math.max(2, slots.size + 1);
}

function decorFor(r, cx, cy, scale, fast) {
    const fx = cx - Math.floor(cx), fy = cy - Math.floor(cy);
    const key = `${r.toFixed(2)}|${cx.toFixed(2)}|${cy.toFixed(2)}|${scale}`;
    let entry = decorCache.get(key);
    if (entry) {
        decorCache.delete(key);
        decorCache.set(key, entry); // mais recente por último (LRU)
        return entry;
    }
    if (fast) return null;
    const half = Math.ceil(r * 1.26) + 2;       // atmosfera inclusa
    const ox = half + fx, oy = half + fy;       // centro dentro da superfície de fundo
    const halfOver = Math.ceil(r) + 2;          // o volume só existe dentro do disco
    const make = (size, draw) => {
        const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, Math.ceil(size * scale), Math.ceil(size * scale));
        surface.setDeviceScale(scale, scale);
        const c = new Cairo.Context(surface);
        draw(c);
        c.$dispose();
        surface.flush();
        return surface;
    };
    // Fundo: atmosfera + oceano. Frente: volume (luz no alto à esquerda, sombra na borda).
    const under = make(half * 2, c => paintUnder(c, ox, oy, r));
    const over = make(halfOver * 2, c => paintOver(c, halfOver + fx, halfOver + fy, r));
    entry = {under, over, x: Math.floor(cx) - half, y: Math.floor(cy) - half,
        ox: Math.floor(cx) - halfOver, oy: Math.floor(cy) - halfOver};
    decorCache.set(key, entry);
    // Memória: no máximo 2 tamanhos guardados (o atual e o anterior ao zoom). ~8 MB
    // por tamanho num globo de 430 px de raio.
    while (decorCache.size > decorLimit()) evict(decorCache, decorCache.keys().next().value);
    return entry;
}

// Zoom alto: o disco inteiro não cabe na memória, mas a parte visível sim. Mesma
// decoração, desenhada só na região da tela (e guardada enquanto a vista não muda).
function decorForRegion(s, scale) {
    const region = visibleRegion({...s, r: s.r * 1.26}, 2);
    const key = `R|${s.r.toFixed(2)}|${s.cx.toFixed(2)}|${s.cy.toFixed(2)}|${region.x0}|${region.y0}|${region.w}|${region.h}|${scale}`;
    let entry = decorCache.get(key);
    if (entry) {
        decorCache.delete(key);
        decorCache.set(key, entry);
        return entry;
    }
    if (s.fast) return null;
    const make = draw => {
        const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, Math.ceil(region.w * scale), Math.ceil(region.h * scale));
        surface.setDeviceScale(scale, scale);
        const c = new Cairo.Context(surface);
        c.translate(-region.x0, -region.y0);
        draw(c);
        c.$dispose();
        surface.flush();
        return surface;
    };
    entry = {under: make(c => paintUnder(c, s.cx, s.cy, s.r)), over: make(c => paintOver(c, s.cx, s.cy, s.r)),
        x: region.x0, y: region.y0, ox: region.x0, oy: region.y0};
    decorCache.set(key, entry);
    while (decorCache.size > decorLimit()) evict(decorCache, decorCache.keys().next().value);
    return entry;
}

function paintUnder(c, ox, oy, r) {
    const P = PALETTE;
    c.save();
    paintHalo(c, ox, oy, r);
    c.newPath();
    c.arc(ox, oy, r, 0, TAU);
    c.clip();
    const sea = new Cairo.RadialGradient(ox - r * .30, oy - r * .38, r * .05, ox, oy, r * 1.05);
    sea.addColorStopRGB(0, ...P.oceanLight);
    sea.addColorStopRGB(.55, ...P.oceanMid);
    sea.addColorStopRGB(1, ...P.oceanDeep);
    c.setSource(sea);
    c.paint();
    c.restore();
}

function paintOver(c, qx, qy, r) {
    c.save();
    c.newPath();
    c.arc(qx, qy, r, 0, TAU);
    c.clip();
    const shade = new Cairo.RadialGradient(qx - r * .35, qy - r * .45, r * .25, qx, qy, r);
    shade.addColorStopRGBA(0, 1, .98, .92, .07);
    shade.addColorStopRGBA(.7, 1, 1, 1, 0);
    shade.addColorStopRGBA(1, .01, .03, .08, .34);
    c.setSource(shade);
    c.paint();
    c.restore();
}

function blit(cr, surface, x, y) {
    cr.setSourceSurface(surface, x, y);
    cr.paint();
}

// A noite é um campo suave: desenhada em resolução reduzida (1/2, ou 1/4 durante o
// arraste) e ampliada com filtro bilinear. Mesma aparência, uma fração dos pixels.
const nightCache = new Map();

function nightLayer(slot, w, h, fast) {
    let entry = nightCache.get(slot);
    const surface = entry?.surface;
    // A resolução cai pela metade no arraste. Evita encolher e crescer a cada gesto.
    if (!surface || surface.getWidth() < w || surface.getHeight() < h ||
        (!fast && surface.getWidth() * surface.getHeight() > 2.5 * w * h)) {
        entry = {surface: new Cairo.ImageSurface(Cairo.Format.ARGB32, Math.ceil(w * 1.15), Math.ceil(h * 1.15)), key: null};
        releaseSurface(surface);
        nightCache.set(slot, entry);
    }
    return entry;
}

// Mantém só os caches dos monitores que ainda têm globo (keep: Set de slots).
export function prunePaintSlots(keep) {
    for (const cache of [landCache, cableCache, nightCache])
        for (const slot of [...cache.keys()]) if (!keep.has(slot)) evict(cache, slot);
    for (const slot of [...slots]) if (!keep.has(slot)) slots.delete(slot);
}

export function clearPaintCaches() {
    for (const cache of [decorCache, landCache, nightCache, cableCache, iconCache])
        for (const key of cache.keys()) evict(cache, key);
    releaseSurface(weatherSurface);
    weatherSurface = null;
    nameWidths.clear();
    slots.clear();
}

// ---------- nomes dos países ----------
// Largura de cada nome a 10 px, medida uma vez (o texto escala linearmente com a fonte).
const nameWidths = new Map();

function widthAt10(cr, text) {
    let w = nameWidths.get(text);
    if (w === undefined) {
        cr.setFontSize(10);
        w = cr.textExtents(text).xAdvance;
        nameWidths.set(text, w);
        if (nameWidths.size > 1200) nameWidths.delete(nameWidths.keys().next().value);
    }
    return w;
}

// Divide um nome longo em duas linhas equilibradas ("República Democrática / do Congo").
function twoLines(name) {
    const words = name.split(' ');
    if (words.length < 2) return null;
    let best = null;
    for (let i = 1; i < words.length; i++) {
        const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
        const score = Math.max(a.length, b.length);
        if (!best || score < best.score) best = {lines: [a, b], score};
    }
    return best.lines;
}

// Rótulos em serifa sépia, centrados no ponto de referência do país, só quando o nome
// cabe dentro dele (85% da largura visível). Os maiores escolhem primeiro; nenhum
// rótulo encosta em outro. Favoritos (rótulo próprio) e o país aberto (bandeira) ficam de fora.
function paintCountryNames(cr, hits, s, M, cx, cy, r, favorites) {
    const candidates = [];
    for (const hit of hits) {
        const c = hit.country;
        if (c.c === s.selected || (s.labels && favorites.has(c.c))) continue;
        const [x0, y0, x1, y1] = hit.box;
        const w = (x1 - x0) * r, h = (y1 - y0) * r;
        if (w < 26 || h < 9) continue;
        const p = projectLonLat(c.x, c.y, M);
        if (p.z < .3) continue;
        candidates.push({c, w, h, p, area: w * h});
    }
    candidates.sort((a, b) => b.area - a.area);
    cr.selectFontFace('Serif', Cairo.FontSlant.NORMAL, Cairo.FontWeight.NORMAL);
    const placed = [];
    const P = PALETTE;
    const free = (x, y, w, h) => {
        for (const q of placed)
            if (x < q.x + q.w + 4 && x + w + 4 > q.x && y < q.y + q.h + 2 && y + h + 2 > q.y) return false;
        return true;
    };
    for (const {c, w, h, p} of candidates) {
        const name = s.nameOf ? s.nameOf(c) : c.n;
        if (!name) continue;
        const px = cx + p.x * r, py = cy - p.y * r;
        // Fonte proporcional ao tamanho do país na tela, entre 8 e 14,5 px.
        let size = clamp(Math.sqrt(w * h) / 8, 8, clamp(r / 30, 14.5, 19)); // até 19 px com zoom alto
        let lines = [name];
        let width = widthAt10(cr, name) * size / 10;
        const room = w * .85;
        const split = twoLines(name);
        if (width > room && split) {
            // Nome longo: duas linhas, se assim ficar bem maior que numa linha só.
            const one = room / widthAt10(cr, name) * 10;
            const two = Math.min(size, room / Math.max(...split.map(t => widthAt10(cr, t))) * 10);
            if (two >= 8 && two > one * 1.3 && two * 2.3 < h * .8) {
                size = two;
                lines = split;
                width = Math.max(...split.map(t => widthAt10(cr, t))) * size / 10;
            }
        }
        if (lines.length === 1 && width > room) {
            const fitted = room / widthAt10(cr, name) * 10;
            if (fitted >= 8) {
                size = fitted;
                width = room;
            } else {
                if (!split) continue;
                const widest = Math.max(...split.map(t => widthAt10(cr, t)));
                size = Math.min(size, room / widest * 10);
                if (size < 8) continue;
                lines = split;
                width = widest * size / 10;
            }
        }
        const lineH = size * 1.12;
        const height = lineH * lines.length;
        if (height > h * .8) continue;
        const bx = px - width / 2, by = py - height / 2;
        if (!free(bx, by, width, height)) continue;
        placed.push({x: bx, y: by, w: width, h: height});
        // Perto da borda do planeta o rótulo esmaece, como a terra em escorço.
        const fade = Math.min(1, (p.z - .3) * 3.5);
        const light = tone(c, .45);
        lines.forEach((text, i) => {
            const tw = widthAt10(cr, text) * size / 10;
            cr.setFontSize(size);
            const tx = px - tw / 2, ty = by + lineH * (i + .78);
            rgb(cr, light, .55 * fade);
            for (const [dx, dy] of [[-.7, -.5], [.7, .5]]) {
                cr.moveTo(tx + dx, ty + dy);
                cr.showText(text);
            }
            rgb(cr, P.label, .82 * fade);
            cr.moveTo(tx, ty);
            cr.showText(text);
        });
    }
}

// Parte do disco que aparece na tela (coordenadas absolutas, inteiras). Com zoom alto o
// planeta é muito maior que o monitor: as superfícies auxiliares cobrem só esta parte.
// margin: folga além da área visível, para as camadas em baixa resolução (noite, tempo).
// Ampliadas com filtro bilinear, elas se misturam com o vazio na primeira linha e coluna da
// superfície: sem a folga, com zoom, a noite e as nuvens clareavam na borda de cima e na
// esquerda da tela.
function visibleRegion(s, pad = 2, margin = 0) {
    let x0 = Math.floor(s.cx - s.r) - pad, y0 = Math.floor(s.cy - s.r) - pad;
    let x1 = Math.ceil(s.cx + s.r) + pad, y1 = Math.ceil(s.cy + s.r) + pad;
    if (s.view) {
        x0 = Math.max(x0, Math.floor(s.view.x));
        y0 = Math.max(y0, Math.floor(s.view.y));
        x1 = Math.min(x1, Math.ceil(s.view.x + s.view.w));
        y1 = Math.min(y1, Math.ceil(s.view.y + s.view.h));
    }
    x0 -= margin; y0 -= margin; x1 += margin; y1 += margin;
    return {x0, y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0)};
}

// ---------- camada de terra em cache ----------
// O quadro de cada minuto (só o Sol andou) é o mais frequente: a terra fica igual. Ela é
// desenhada uma vez numa superfície própria e só copiada enquanto a vista, os destaques e
// os nomes não mudarem. Durante o arraste (modo rápido) não há cache: a vista muda sempre.
const ANTIALIAS_FAST = 4; // CAIRO_ANTIALIAS_FAST (o GJS não exporta o nome)
const landCache = new Map(); // monitor (slot) → {key, surface, hits, back, scale}

function landKey(s, favorites, scale, v) {
    return [s.lon.toFixed(5), s.lat.toFixed(5), s.r.toFixed(3), s.cx.toFixed(2), s.cy.toFixed(2), scale, v.x0, v.y0, v.w, v.h,
        s.selected ?? '', s.hover ?? '', [...favorites].sort().join(','), s.names ? 1 : 0, s.labels ? 1 : 0,
        s.top ? [...s.top.keys()].sort().join(',') : '', s.weather?.at ?? 0,
        s.namesKey ?? '', s.polygons.length, s.graticule ? 1 : 0].join('|');
}

// Devolve {hits, back}: os países visíveis na ordem do desenho e na ordem do hit-test
// (de cima para baixo). Com a vista parada, as duas listas vêm prontas do cache.
function landLayer(cr, s, M, favorites) {
    if (s.fast) {
        paintLand(cr, s, M, favorites);
        return {hits: [], back: []};
    }
    const scale = deviceScale(cr);
    const region = visibleRegion(s);
    const key = landKey(s, favorites, scale, region);
    const ox = region.x0, oy = region.y0;
    const slot = slotOf(s);
    let cache = landCache.get(slot);
    if (cache?.key !== key) {
        const pw = Math.ceil(region.w * scale), ph = Math.ceil(region.h * scale);
        // Mesma medida: reaproveita a superfície (só limpa), sem alocar ~3 MB por quadro.
        let surface = cache?.surface;
        const reuse = surface && surface.getWidth() === pw && surface.getHeight() === ph && cache.scale === scale;
        if (!reuse) {
            surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, pw, ph);
            surface.setDeviceScale(scale, scale);
        }
        const c = new Cairo.Context(surface);
        if (reuse) {
            c.setOperator(Cairo.Operator.CLEAR);
            c.paint();
            c.setOperator(Cairo.Operator.OVER);
        }
        c.translate(-ox, -oy); // mesmas coordenadas do quadro: pixels idênticos
        c.newPath();
        c.arc(s.cx, s.cy, s.r, 0, TAU);
        c.clip();
        const hits = paintLand(c, s, M, favorites);
        c.$dispose();
        surface.flush();
        if (!reuse) releaseSurface(cache?.surface);
        cache = {key, surface, hits, back: [...hits].reverse(), scale};
        landCache.set(slot, cache);
    }
    cr.setSourceSurface(cache.surface, ox, oy);
    cr.paint();
    return cache;
}

// Grade de coordenadas (paralelos e meridianos a cada 15°), tracejada. Os vértices são
// vetores prontos, só girados para a vista; o espaço entre eles (1°, 2° ou 3°) acompanha o
// tamanho do globo, para o desvio da curva ficar abaixo de 0,2 px.
function paintGraticule(cr, s, M) {
    const {cx, cy, r} = s;
    const [a0, a1, a2, b0, b1, b2, c0, c1, c2] = M;
    const step = r < 520 ? 3 : r < 1170 ? 2 : 1;
    cr.setSourceRGBA(.85, .80, .68, .12);
    cr.setLineWidth(.7);
    cr.setDash([2, 4], 0);
    for (const xyz of graticuleLines(step)) {
        cr.newPath();
        let pen = false;
        for (let i = 0; i < xyz.length; i += 3) {
            const X = xyz[i], Y = xyz[i + 1], Z = xyz[i + 2];
            if (c0 * X + c1 * Y + c2 * Z < 0) { pen = false; continue; }
            const px = cx + (a0 * X + a1 * Y + a2 * Z) * r, py = cy - (b0 * X + b1 * Y + b2 * Z) * r;
            if (pen) cr.lineTo(px, py);
            else { cr.moveTo(px, py); pen = true; }
        }
        cr.stroke();
    }
    cr.setDash([], 0);
}

// Terra: países (preenchimento por tom), fronteiras, destaques e nomes. Devolve a
// geometria visível (para o hit-test).
function paintLand(cr, s, M, favorites) {
    const {cx, cy, r} = s;
    const P = PALETTE;
    const hits = [];
    const special = [];
    cr.setFillRule(Cairo.FillRule.EVEN_ODD);
    cr.setLineJoin(Cairo.LineJoin.BEVEL);
    // Países comuns: um preenchimento por tom e um único traço (rápido).
    const byTone = COUNTRY_TONES.map(() => []);
    const outlines = [];
    // Vetores pré-calculados + matriz da vista; países inteiros atrás do planeta são pulados.
    for (const country of s.polygons) {
        const geo = prepared(country);
        if (!maybeVisible(geo, M)) continue;
        const views = geo.rings.map(p => projectPrepared(p, M, s.fast));
        const rings = [];
        for (const v of views) for (const clipped of clipToDisc(v)) rings.push(clipped);
        if (!rings.length) continue;
        for (const hole of geo.holes) {
            const clipped = clipHemisphere(projectPrepared(hole, M, s.fast));
            if (clipped.length >= 3) rings.push(clipped);
        }
        if (!s.fast) {
            // Caixa do país (coordenadas do disco) para o hit-test descartar rápido.
            let x0 = 1, y0 = 1, x1 = -1, y1 = -1;
            for (const ring of rings) for (const q of ring) {
                if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x;
                if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y;
            }
            hits.push({country, rings, views, box: [x0, y0, x1, y1]});
        }
        if (s.selected === country.c || s.hover === country.c || favorites.has(country.c) || s.top?.has(country.c)) {
            special.push({country, rings, views});
            continue;
        }
        byTone[(country.k ?? 0) % COUNTRY_TONES.length].push(rings);
        if (!s.fast) outlines.push({country, views});
    }
    byTone.forEach((group, k) => {
        if (!group.length) return;
        cr.newPath();
        for (const rings of group) for (const ring of rings) addRing(cr, ring, cx, cy, r);
        rgb(cr, COUNTRY_TONES[k]);
        cr.fill();
    });
    // Durante o arraste (modo rápido) as fronteiras comuns são omitidas.
    if (!s.fast) {
        cr.newPath();
        for (const {country, views} of outlines)
            prepared(country).rings.forEach((p, i) => strokeRing(cr, p.seam, views[i], cx, cy, r));
        rgb(cr, P.border, .42);
        cr.setLineWidth(.6);
        // Antialias "rápido" só neste traço fino (o mais caro do quadro): ~33 → ~7 ms,
        // sem diferença visível numa linha de 0,6 px.
        cr.setAntialias(ANTIALIAS_FAST);
        cr.stroke();
        cr.setAntialias(Cairo.Antialias.DEFAULT);
    }
    // Favoritos, país sob o cursor e país selecionado, por cima.
    special.sort((a, b) => (a.country.c === s.selected) - (b.country.c === s.selected));
    for (const {country, rings, views} of special) {
        const selected = s.selected === country.c;
        const hover = s.hover === country.c;
        const favorite = favorites.has(country.c);
        const top = s.top?.has(country.c);
        cr.newPath();
        for (const ring of rings) addRing(cr, ring, cx, cy, r);
        // Países das manchetes do mundo: tom mais claro e contorno âmbar fino.
        rgb(cr, tone(country, selected ? .55 : hover ? .35 : top ? .32 : .12));
        cr.fill();
        cr.newPath();
        prepared(country).rings.forEach((p, i) => strokeRing(cr, p.seam, views[i], cx, cy, r));
        if (selected || favorite) {
            rgb(cr, P.amber, selected ? 1 : .85);
            cr.setLineWidth(selected ? 1.8 : 1.2);
        } else if (top) {
            rgb(cr, P.amber, .6);
            cr.setLineWidth(1);
        } else {
            rgb(cr, P.border, .7);
            cr.setLineWidth(.9);
        }
        cr.stroke();
    }
    cr.setFillRule(Cairo.FillRule.WINDING);

    // Tempo (nuvens, chuva, neve): por cima da terra, por baixo dos nomes. Durante o
    // arraste fica de fora (como as fronteiras), para o giro continuar leve.
    if (s.weather?.points?.length && !s.fast) paintWeather(cr, s, M);

    // Nomes dos países, como num atlas: antes da noite (escurecem junto com a terra).
    if (s.names && !s.fast) paintCountryNames(cr, hits, s, M, cx, cy, r, favorites);

    // Grade: por cima da terra e dos nomes, por baixo da noite. Faz parte desta camada
    // (guardada com a vista parada): o quadro de cada minuto não a traça de novo.
    if (s.graticule) paintGraticule(cr, s, M);

    return hits;
}

// ---------- tempo ----------
// Campo suave desenhado em resolução baixíssima (cada ponto da grade vira uma mancha de
// ~16 px) e ampliado com filtro bilinear: nuvens e chuva sem custo e sem esconder os países.
const WEATHER_COLORS = {
    cloud: [.96, .97, 1],
    rain: [.27, .74, .64],   // verde-azulado, como no radar (azul sumiria no oceano)
    snow: [.92, .95, 1],
};
let weatherSurface = null;

function weatherKindOf(code) {
    if (code >= 95) return 'storm';
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
    return 'cloud';
}

function paintWeather(cr, s, M) {
    const {cx, cy, r} = s;
    const spacing = .1745 * r;                         // 10° de arco, em pixels
    const q = clamp(10 / (spacing * .6), .03, .5);     // tufos de ~10 px na superfície pequena
    const region = visibleRegion(s, 4, Math.ceil(2 / q));
    const w = Math.ceil(region.w * q) + 2, h = Math.ceil(region.h * q) + 2;
    if (!weatherSurface || weatherSurface.getWidth() < w || weatherSurface.getHeight() < h ||
        weatherSurface.getWidth() * weatherSurface.getHeight() > 8 * w * h) {
        releaseSurface(weatherSurface);
        weatherSurface = new Cairo.ImageSurface(Cairo.Format.ARGB32, Math.ceil(w * 1.2), Math.ceil(h * 1.2));
    }
    const c = new Cairo.Context(weatherSurface);
    c.setOperator(Cairo.Operator.CLEAR);
    c.paint();
    c.setOperator(Cairo.Operator.OVER);
    c.scale(q, q);
    c.translate(-region.x0, -region.y0);
    const blob = (x, y, radius, color, alpha) => {
        const g = new Cairo.RadialGradient(x, y, 0, x, y, radius);
        g.addColorStopRGBA(0, color[0], color[1], color[2], alpha);
        g.addColorStopRGBA(.55, color[0], color[1], color[2], alpha * .6);
        g.addColorStopRGBA(1, color[0], color[1], color[2], 0);
        c.setSource(g);
        c.newPath();
        c.arc(x, y, radius, 0, TAU);
        c.fill();
    };
    const visible = [];
    for (const pt of s.weather.points) {
        const p = projectLonLat(pt.lon, pt.lat, M);
        if (p.z < -.08) continue;
        const x = cx + p.x * r, y = cy - p.y * r;
        if (x < region.x0 - spacing * 2 || x > region.x0 + region.w + spacing * 2 ||
            y < region.y0 - spacing * 2 || y > region.y0 + region.h + spacing * 2) continue;
        visible.push({pt, x, y, scale: .45 + .55 * Math.max(0, p.z)}); // escorço perto da borda
    }
    // Nuvens primeiro, como tufos: cada ponto vira 2 a 5 manchas em posições fixas (sorteadas
    // pela coordenada, não mudam de um quadro para outro), para não parecer uma névoa lisa.
    for (const {pt, x, y, scale} of visible) {
        if (pt.cloud < 12) continue;
        const cover = pt.cloud / 100;
        const puffs = 2 + Math.round(cover * 3);
        let seed = Math.abs(Math.round(pt.lat * 73 + pt.lon * 151)) + 1;
        const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
        for (let i = 0; i < puffs; i++) {
            const angle = rand() * TAU, dist = rand() * spacing * .62;
            const px = x + Math.cos(angle) * dist * scale, py = y + Math.sin(angle) * dist * .7 * scale;
            blob(px, py, spacing * (.42 + rand() * .38) * scale, WEATHER_COLORS.cloud, .5 * cover ** 1.2);
        }
    }
    for (const {pt, x, y, scale} of visible) {
        const kind = weatherKindOf(pt.code);
        if (kind === 'rain' || (kind === 'storm' && pt.precip > 0) || (kind === 'cloud' && pt.precip >= .2))
            blob(x, y, spacing * .62 * scale, WEATHER_COLORS.rain, Math.min(.55, .25 + .08 * pt.precip));
        else if (kind === 'snow')
            blob(x, y, spacing * .62 * scale, WEATHER_COLORS.snow, .55);
    }
    c.$dispose();
    weatherSurface.flush();
    cr.save();
    cr.translate(region.x0, region.y0);
    cr.scale(1 / q, 1 / q);
    cr.setSourceSurface(weatherSurface, 0, 0);
    cr.getSource().setFilter(Cairo.Filter.BILINEAR);
    cr.paint();
    cr.restore();
}

// ---------- eventos extremos ----------
const EVENT_COLORS = {
    cyclone: [.90, .28, .42],   // magenta-vermelho
    tropical: [.95, .54, .23],  // laranja
    severe: [1, .80, .30],      // âmbar
    wind: [.86, .91, .95],
    blizzard: [.93, .96, 1],
    rain: [.27, .74, .64],      // o mesmo verde-azulado da chuva
    heat: [.91, .33, .23],
    cold: [.56, .79, 1],
    storm: [1, .84, .35],       // amarelo do raio
};

// Ícone de cada tipo de evento (a trovoada comum é o raio).
const ICON_OF = {storm: 'bolt'};

// Para a legenda (o mesmo desenho do globo, em qualquer superfície).
export function drawEventIcon(cr, type, x, y, size) {
    eventIcon(cr, ICON_OF[type] ?? type, x, y, size, 1);
}

// Amostras de tempo da legenda: nuvem, chuva ou neve como no globo (mancha suave).
export function drawWeatherSwatch(cr, kind, x, y, size) {
    const c = WEATHER_COLORS[kind] ?? WEATHER_COLORS.cloud;
    const alpha = kind === 'cloud' ? .55 : .7;
    const g = new Cairo.RadialGradient(x, y, 0, x, y, size);
    g.addColorStopRGBA(0, c[0], c[1], c[2], alpha);
    g.addColorStopRGBA(.55, c[0], c[1], c[2], alpha * .6);
    g.addColorStopRGBA(1, c[0], c[1], c[2], 0);
    cr.setSource(g);
    cr.newPath();
    cr.arc(x, y, size, 0, TAU);
    cr.fill();
}

// Área atingida em volta do ícone (só dos eventos com posição medida de perto).
export function drawEventArea(cr, type, x, y, radius, alpha = 1) {
    const c = EVENT_COLORS[type] ?? [1, 1, 1];
    const g = new Cairo.RadialGradient(x, y, 0, x, y, radius);
    g.addColorStopRGBA(0, c[0], c[1], c[2], .22 * alpha);
    g.addColorStopRGBA(.7, c[0], c[1], c[2], .12 * alpha);
    g.addColorStopRGBA(1, c[0], c[1], c[2], 0);
    cr.setSource(g);
    cr.newPath();
    cr.arc(x, y, radius, 0, TAU);
    cr.fill();
}

// Ícones vetoriais (não dependem de fonte com símbolos), com contorno escuro para
// aparecer sobre terra, oceano, nuvens ou noite.
function eventIcon(cr, type, x, y, size, alpha) {
    const c = EVENT_COLORS[type] ?? [1, 1, 1];
    const halo = () => {
        rgb(cr, PALETTE.oceanDeep, .75 * alpha);
        cr.setLineWidth(size * .32);
        cr.strokePreserve();
    };
    cr.save();
    cr.setLineCap(Cairo.LineCap.ROUND);
    cr.setLineJoin(Cairo.LineJoin.ROUND);
    cr.newPath();
    if (type === 'cyclone' || type === 'tropical') {
        // Espiral: olho no centro e dois braços curvos.
        for (const turn of [0, Math.PI]) {
            cr.newSubPath();
            for (let t = 0; t <= 1.0001; t += .1) {
                const a = turn + t * Math.PI * 1.25, rad = size * (.22 + .55 * t);
                const px = x + Math.cos(a) * rad, py = y + Math.sin(a) * rad;
                if (t === 0) cr.moveTo(px, py); else cr.lineTo(px, py);
            }
        }
        rgb(cr, PALETTE.oceanDeep, .75 * alpha);
        cr.setLineWidth(size * .42);
        cr.strokePreserve();
        cr.setSourceRGBA(c[0], c[1], c[2], alpha);
        cr.setLineWidth(size * .2);
        cr.stroke();
        cr.newPath();
        cr.arc(x, y, size * .2, 0, TAU);
        halo();
        cr.setSourceRGBA(c[0], c[1], c[2], alpha);
        cr.fill();
    } else if (type === 'bolt') {
        // Raio em zigue-zague (trovoada comum).
        cr.moveTo(x + .15 * size, y - size);
        cr.lineTo(x - .45 * size, y + .1 * size);
        cr.lineTo(x - .02 * size, y + .1 * size);
        cr.lineTo(x - .2 * size, y + size);
        cr.lineTo(x + .5 * size, y - .2 * size);
        cr.lineTo(x + .05 * size, y - .2 * size);
        cr.closePath();
        rgb(cr, PALETTE.oceanDeep, .7 * alpha);
        cr.setLineWidth(2.2);
        cr.strokePreserve();
        cr.setSourceRGBA(1, .84, .35, alpha);
        cr.fill();
    } else if (type === 'severe') {
        // Triângulo de alerta com um raio.
        cr.moveTo(x, y - size * .85);
        cr.lineTo(x + size * .8, y + size * .6);
        cr.lineTo(x - size * .8, y + size * .6);
        cr.closePath();
        halo();
        cr.setSourceRGBA(c[0], c[1], c[2], alpha);
        cr.fill();
        cr.newPath();
        cr.moveTo(x + size * .08, y - size * .45);
        cr.lineTo(x - size * .2, y + size * .1);
        cr.lineTo(x + size * .05, y + size * .1);
        cr.lineTo(x - size * .08, y + size * .45);
        cr.setSourceRGBA(.15, .1, .03, alpha);
        cr.setLineWidth(size * .13);
        cr.stroke();
    } else if (type === 'wind') {
        for (const dy of [-.4, 0, .4]) {
            cr.moveTo(x - size * .75, y + dy * size);
            cr.curveTo(x - size * .25, y + (dy - .25) * size, x + size * .2, y + (dy + .25) * size, x + size * .75, y + dy * size);
        }
        rgb(cr, PALETTE.oceanDeep, .75 * alpha);
        cr.setLineWidth(size * .38);
        cr.strokePreserve();
        cr.setSourceRGBA(c[0], c[1], c[2], alpha);
        cr.setLineWidth(size * .16);
        cr.stroke();
    } else if (type === 'blizzard' || type === 'cold') {
        // Floco de neve: três traços cruzados.
        for (let k = 0; k < 3; k++) {
            const a = k * Math.PI / 3;
            cr.moveTo(x - Math.cos(a) * size * .8, y - Math.sin(a) * size * .8);
            cr.lineTo(x + Math.cos(a) * size * .8, y + Math.sin(a) * size * .8);
        }
        rgb(cr, PALETTE.oceanDeep, .75 * alpha);
        cr.setLineWidth(size * .38);
        cr.strokePreserve();
        cr.setSourceRGBA(c[0], c[1], c[2], alpha);
        cr.setLineWidth(size * .16);
        cr.stroke();
    } else if (type === 'rain') {
        // Gota.
        cr.moveTo(x, y - size * .85);
        cr.curveTo(x + size * .55, y - size * .15, x + size * .6, y + size * .65, x, y + size * .65);
        cr.curveTo(x - size * .6, y + size * .65, x - size * .55, y - size * .15, x, y - size * .85);
        cr.closePath();
        halo();
        cr.setSourceRGBA(c[0], c[1], c[2], alpha);
        cr.fill();
    } else {
        // Calor: sol com raios.
        for (let k = 0; k < 8; k++) {
            const a = k * Math.PI / 4;
            cr.moveTo(x + Math.cos(a) * size * .55, y + Math.sin(a) * size * .55);
            cr.lineTo(x + Math.cos(a) * size * .9, y + Math.sin(a) * size * .9);
        }
        rgb(cr, PALETTE.oceanDeep, .75 * alpha);
        cr.setLineWidth(size * .34);
        cr.strokePreserve();
        cr.setSourceRGBA(c[0], c[1], c[2], alpha);
        cr.setLineWidth(size * .14);
        cr.stroke();
        cr.newPath();
        cr.arc(x, y, size * .38, 0, TAU);
        halo();
        cr.setSourceRGBA(c[0], c[1], c[2], alpha);
        cr.fill();
    }
    cr.restore();
}

// Ícones prontos (sprites): cada tipo e tamanho é desenhado uma vez numa superfície
// pequena e depois só copiado (~1 ms por ícone desenhado → ~0,05 ms copiado).
const iconCache = new Map();

function iconSprite(type, size, scale) {
    const key = `${type}|${size.toFixed(1)}|${scale}`;
    let sprite = iconCache.get(key);
    if (!sprite) {
        const half = Math.ceil(size * 1.35);
        const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, Math.ceil(half * 2 * scale), Math.ceil(half * 2 * scale));
        surface.setDeviceScale(scale, scale);
        const c = new Cairo.Context(surface);
        eventIcon(c, type, half, half, size, 1);
        c.$dispose();
        surface.flush();
        sprite = {surface, half};
        iconCache.set(key, sprite);
        while (iconCache.size > 32) evict(iconCache, iconCache.keys().next().value);
    }
    return sprite;
}

// Desenha os eventos e devolve onde ficaram na tela (para a dica ao passar o mouse).
function paintEvents(cr, s, M) {
    const {cx, cy, r} = s;
    const size = clamp(r / 36, 9, 15);
    const placed = [];
    // Os mais fracos primeiro: os mais fortes ficam por cima.
    const visible = [];
    for (const e of [...s.events].reverse()) {
        const p = projectLonLat(e.lon, e.lat, M);
        if (p.z < .12) continue;
        const x = cx + p.x * r, y = cy - p.y * r;
        if (s.view && (x < s.view.x - 20 || y < s.view.y - 20 || x > s.view.x + s.view.w + 20 || y > s.view.y + s.view.h + 20))
            continue;
        visible.push({e, x, y, fade: Math.min(1, (p.z - .12) * 4), z: p.z});
    }
    // Primeiro as áreas atingidas (por baixo de todos os ícones), achatadas perto da borda.
    for (const {e, x, y, fade, z} of visible) {
        if (!e.radius || e.approx) continue;
        const px = Math.min(r * .35, Math.max(size * .9, r * e.radius * Math.PI / 180));
        cr.save();
        cr.translate(x, y);
        // Na esfera, a área se achata na direção do centro do globo (escorço).
        cr.rotate(Math.atan2(y - cy, x - cx));
        cr.scale(Math.max(.35, z), 1);
        drawEventArea(cr, e.type, 0, 0, px, fade);
        cr.restore();
    }
    for (const {e, x, y, fade} of visible) {
        const big = e.type === 'cyclone' ? 1.45 : e.type === 'tropical' ? 1.2 : e.type === 'storm' ? .8 : 1;
        const sprite = iconSprite(ICON_OF[e.type] ?? e.type, size * big, deviceScale(cr));
        cr.setSourceSurface(sprite.surface, Math.round(x - sprite.half), Math.round(y - sprite.half));
        // Posição aproximada (grade de 10°): ícone um pouco mais apagado.
        cr.paintWithAlpha(fade * (e.approx ? .7 : 1));
        placed.push({x, y, radius: size * big + 3, event: e});
    }
    return placed.reverse();
}

// Selos das manchetes do mundo: a posição no top 10 sobre o país ("1", ou "2, 6" quando o
// país aparece em mais de uma). Desenhados por cima da noite, para valer a qualquer hora.
function paintTopBadges(cr, s, M, favorites) {
    const {cx, cy, r} = s;
    const P = PALETTE;
    cr.selectFontFace('Sans', Cairo.FontSlant.NORMAL, Cairo.FontWeight.BOLD);
    const size = clamp(r / 40, 9.5, 12);
    cr.setFontSize(size);
    for (const [code, ranks] of s.top) {
        const country = s.byCode?.get(code);
        if (!country || code === s.selected) continue;
        const p = projectLonLat(country.x, country.y, M);
        if (p.z < .15) continue;
        let px = cx + p.x * r, py = cy - p.y * r;
        // Favorito com rótulo: o selo vai para cima e à esquerda do ponto do nome. Com os
        // nomes dos países ligados, fica logo acima do nome.
        if (s.labels && favorites.has(code)) { px -= 11; py -= 11; } else if (s.names) py -= size + 9;
        const text = ranks.slice(0, 3).join(', ');
        const ext = cr.textExtents(text);
        const h = size + 7, w = Math.max(h, ext.xAdvance + 10);
        const fade = Math.min(1, p.z * 3);
        const x0 = px - w / 2, y0 = py - h / 2, rad = h / 2;
        cr.newPath();
        cr.arc(x0 + rad, y0 + rad, rad, Math.PI / 2, 3 * Math.PI / 2);
        cr.arc(x0 + w - rad, y0 + rad, rad, -Math.PI / 2, Math.PI / 2);
        cr.closePath();
        rgb(cr, P.oceanDeep, .55 * fade);
        cr.setLineWidth(3);
        cr.strokePreserve();
        rgb(cr, P.amber, fade);
        cr.fill();
        cr.setSourceRGBA(.12, .08, .03, fade);
        cr.moveTo(px - ext.xAdvance / 2, py + size * .36);
        cr.showText(text);
    }
}

// Desenha o globo e devolve a geometria visível para o hit-test.
// s: {cx, cy, r, lon, lat, now, polygons, markers, byCode, selected, hover, favorites, graticule,
//     labels, names, namesKey (idioma dos nomes), nameOf, timeOf, fast, view {x, y, w, h} (área visível), top (Map código → posições no top 10), weather {points, at}}. O halo fica no fundo (paintHalo), que muda pouco.
// ---------- cabos submarinos ----------
// Cada rota vira vetores unitários uma vez só (como os países); a cada quadro, só a
// rotação. Os cabos são agrupados por cor: um traço por cor, não um por cabo.
const CABLE_TINT = [.62, .86, .95];

function cableGeo(cable) {
    if (cable._geo) return cable._geo;
    const R = Math.PI / 180;
    let sx = 0, sy = 0, sz = 0;
    const lines = cable.lines.map(line => {
        const xyz = new Float64Array(line.length * 3);
        line.forEach(([lo, la], i) => {
            const cl = Math.cos(la * R);
            xyz[i * 3] = cl * Math.cos(lo * R);
            xyz[i * 3 + 1] = cl * Math.sin(lo * R);
            xyz[i * 3 + 2] = Math.sin(la * R);
            sx += xyz[i * 3]; sy += xyz[i * 3 + 1]; sz += xyz[i * 3 + 2];
        });
        return xyz;
    });
    // Calota que envolve a rota: descarta de uma vez os cabos atrás do globo.
    const len = Math.hypot(sx, sy, sz);
    let cap = {x: 0, y: 0, z: 1, sin: 2};
    if (len > 1e-6) {
        const c = {x: sx / len, y: sy / len, z: sz / len};
        let minDot = 1;
        for (const xyz of lines)
            for (let i = 0; i < xyz.length; i += 3) minDot = Math.min(minDot, c.x * xyz[i] + c.y * xyz[i + 1] + c.z * xyz[i + 2]);
        cap = {...c, sin: minDot <= 0 ? 2 : Math.sqrt(1 - minDot * minDot)};
    }
    const rgb3 = [1, 3, 5].map(i => parseInt(cable.color?.slice(i, i + 2) ?? '88', 16) / 255);
    const tint = rgb3.map((v, i) => Number.isFinite(v) ? v * .5 + CABLE_TINT[i] * .5 : CABLE_TINT[i]);
    const geo = {lines, cap, tint, key: tint.map(v => v.toFixed(2)).join(',')};
    Object.defineProperty(cable, '_geo', {value: geo, enumerable: false});
    return geo;
}

// Projeta os cabos visíveis: trechos na tela por cor e, fora do modo rápido, os pontos de
// cada cabo para a seleção pelo mouse ([{cable, pts: Float32Array, box}]). No arraste,
// um ponto a cada dois basta (o traço é fino e a vista muda a cada quadro).
function projectCables(s, M) {
    const {cx, cy, r} = s;
    const [a0, a1, a2, b0, b1, b2, c0, c1, c2] = M;
    const groups = new Map();
    const out = [];
    const stride = 3;
    for (const cable of s.cables) {
        const geo = cableGeo(cable);
        const c = geo.cap;
        if (c0 * c.x + c1 * c.y + c2 * c.z < -c.sin - 1e-3) continue;
        let group = groups.get(geo.key);
        if (!group) groups.set(geo.key, group = {tint: geo.tint, paths: []});
        const pts = [];
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const xyz of geo.lines) {
            let run = [];
            const last = xyz.length - 3;
            for (let i = 0; i <= last; i += stride) {
                const X = xyz[i], Y = xyz[i + 1], Z = xyz[i + 2];
                if (c0 * X + c1 * Y + c2 * Z < 0) {
                    if (run.length > 2) group.paths.push(run);
                    run = [];
                    if (pts?.length && !Number.isNaN(pts[pts.length - 1])) pts.push(NaN, NaN);
                    continue;
                }
                const px = cx + (a0 * X + a1 * Y + a2 * Z) * r, py = cy - (b0 * X + b1 * Y + b2 * Z) * r;
                run.push(px, py);
                if (pts) {
                    pts.push(px, py);
                    if (px < x0) x0 = px;
                    if (px > x1) x1 = px;
                    if (py < y0) y0 = py;
                    if (py > y1) y1 = py;
                }
            }
            if (run.length > 2) group.paths.push(run);
            if (pts?.length && !Number.isNaN(pts[pts.length - 1])) pts.push(NaN, NaN);
        }
        if (pts && pts.length > 3) out.push({cable, pts: new Float32Array(pts), box: [x0, y0, x1, y1]});
    }
    return {groups, out};
}

function traceRuns(cr, paths) {
    cr.newPath();
    for (const run of paths) {
        cr.moveTo(run[0], run[1]);
        for (let i = 2; i < run.length; i += 2) cr.lineTo(run[i], run[i + 1]);
    }
}

// Um único caminho no arraste. Mantém os dois extremos até nas rotas de dois pontos.
function traceFastCables(cr, s, M) {
    cr.newPath();
    for (const cable of s.cables) {
        const geo = cableGeo(cable), c = geo.cap;
        if (M[6] * c.x + M[7] * c.y + M[8] * c.z < -c.sin - 1e-3) continue;
        for (const xyz of geo.lines) {
            let pen = false;
            const last = xyz.length - 3;
            for (let i = 0; i <= last; i = i === last ? last + 3 : Math.min(last, i + 6)) {
                const x = xyz[i], y = xyz[i + 1], z = xyz[i + 2];
                if (M[6] * x + M[7] * y + M[8] * z < 0) {
                    pen = false;
                    continue;
                }
                const px = s.cx + s.r * (M[0] * x + M[1] * y + M[2] * z);
                const py = s.cy - s.r * (M[3] * x + M[4] * y + M[5] * z);
                if (pen) cr.lineTo(px, py);
                else cr.moveTo(px, py);
                pen = true;
            }
        }
    }
}

function strokeCables(cr, groups, s, M = null) {
    const width = clamp(s.r / 560, .75, 1.6);
    cr.save();
    cr.setLineCap(Cairo.LineCap.BUTT);
    cr.setLineJoin(Cairo.LineJoin.BEVEL);
    cr.setLineWidth(width);
    if (s.fast) {
        // Arraste e voo: um traço só, com suavização rápida.
        cr.setAntialias(ANTIALIAS_FAST);
        traceFastCables(cr, s, M);
        cr.setSourceRGBA(CABLE_TINT[0], CABLE_TINT[1], CABLE_TINT[2], .3);
        cr.stroke();
    } else {
        for (const g of groups.values()) {
            traceRuns(cr, g.paths);
            cr.setSourceRGBA(g.tint[0], g.tint[1], g.tint[2], .55);
            cr.stroke();
        }
    }
    cr.restore();
}

// Camada dos cabos em cache: com a vista parada (o quadro de cada minuto, o mouse
// passando), os cabos são só copiados. Desenhados de novo quando a vista muda.
const cableCache = new Map(); // monitor (slot) → {key, list, surface, scale, out}

function paintCables(cr, s, M) {
    if (s.fast) {
        strokeCables(cr, null, s, M);
        return [];
    }
    const scale = deviceScale(cr);
    const region = visibleRegion(s);
    const key = [s.lon.toFixed(5), s.lat.toFixed(5), s.r.toFixed(3), s.cx.toFixed(2), s.cy.toFixed(2), scale,
        region.x0, region.y0, region.w, region.h, s.cables.length].join('|');
    const slot = slotOf(s);
    let cache = cableCache.get(slot);
    if (cache?.key !== key || cache.list !== s.cables) {
        const {groups, out} = projectCables(s, M);
        const pw = Math.ceil(region.w * scale), ph = Math.ceil(region.h * scale);
        let surface = cache?.surface;
        const reuse = surface && surface.getWidth() === pw && surface.getHeight() === ph && cache.scale === scale;
        if (!reuse) {
            surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, pw, ph);
            surface.setDeviceScale(scale, scale);
        }
        const c = new Cairo.Context(surface);
        if (reuse) {
            c.setOperator(Cairo.Operator.CLEAR);
            c.paint();
            c.setOperator(Cairo.Operator.OVER);
        }
        c.translate(-region.x0, -region.y0);
        strokeCables(c, groups, s);
        c.$dispose();
        surface.flush();
        if (!reuse) releaseSurface(cache?.surface);
        cache = {key, list: s.cables, surface, scale, out};
        cableCache.set(slot, cache);
    }
    cr.setSourceSurface(cache.surface, region.x0, region.y0);
    cr.paint();
    return cache.out;
}

// Destaque de um cabo (camada de cima, redesenhada sozinha): a rota em âmbar, com brilho,
// e as pontas (onde o cabo chega à costa).
export function paintCableHighlight(cr, cable, cx, cy, r, lon, lat) {
    if (!cable) return;
    const M = viewMatrix(lon, lat);
    const [a0, a1, a2, b0, b1, b2, c0, c1, c2] = M;
    const geo = cableGeo(cable);
    const runs = [], ends = [];
    for (const xyz of geo.lines) {
        let run = [];
        const n = xyz.length / 3;
        for (let i = 0; i < n; i++) {
            const X = xyz[i * 3], Y = xyz[i * 3 + 1], Z = xyz[i * 3 + 2];
            const z = c0 * X + c1 * Y + c2 * Z;
            if (z < 0) {
                if (run.length > 2) runs.push(run);
                run = [];
                continue;
            }
            const px = cx + (a0 * X + a1 * Y + a2 * Z) * r, py = cy - (b0 * X + b1 * Y + b2 * Z) * r;
            run.push(px, py);
            if (i === 0 || i === n - 1) ends.push([px, py]);
        }
        if (run.length > 2) runs.push(run);
    }
    if (!runs.length) return;
    const width = clamp(r / 300, 1.6, 3);
    cr.save();
    cr.setLineCap(Cairo.LineCap.ROUND);
    cr.setLineJoin(Cairo.LineJoin.ROUND);
    cr.newPath();
    for (const run of runs) {
        cr.moveTo(run[0], run[1]);
        for (let i = 2; i < run.length; i += 2) cr.lineTo(run[i], run[i + 1]);
    }
    cr.setSourceRGBA(1, .72, .35, .22);
    cr.setLineWidth(width * 4);
    cr.strokePreserve();
    cr.setSourceRGBA(1, .84, .56, .95);
    cr.setLineWidth(width);
    cr.stroke();
    for (const [x, y] of ends) {
        cr.newPath();
        cr.arc(x, y, width * 1.9, 0, TAU);
        rgb(cr, PALETTE.oceanDeep, .9);
        cr.fillPreserve();
        cr.setSourceRGBA(1, .9, .7, 1);
        cr.setLineWidth(1.2);
        cr.stroke();
    }
    cr.restore();
}

export function paintGlobe(cr, s) {
    const {cx, cy, r, lon, lat} = s;
    const P = PALETTE;
    const sun = sunPosition(s.now ?? new Date());
    // Atmosfera e oceano: superfície pronta, copiada (antes: ~25 ms de gradientes).
    // Com zoom alto, guardar a atmosfera e o volume do disco inteiro ocuparia centenas de
    // MB: aí só a parte visível é guardada.
    const big = r * 2.6 * deviceScale(cr) > 2600;
    const decor = big ? decorForRegion(s, deviceScale(cr)) : decorFor(r, cx, cy, deviceScale(cr), s.fast);
    // Falta de cache durante o voo: um disco inteiro pequeno, válido em qualquer zoom.
    // A decoração regional de zoom alto seria cortada ao reduzir o raio.
    const layer = decor ?? decorFor(256, 0, 0, 1, false);
    const drawDecor = (surface, x, y) => {
        if (decor) return blit(cr, surface, x, y);
        cr.save();
        cr.translate(cx, cy);
        cr.scale(r / 256, r / 256);
        blit(cr, surface, x, y);
        cr.restore();
    };
    drawDecor(layer.under, layer.x, layer.y);
    cr.save();
    cr.newPath();
    cr.arc(cx, cy, r, 0, TAU);
    cr.clip();

    const favorites = s.favorites ?? new Set();
    const M = viewMatrix(lon, lat);
    const land = landLayer(cr, s, M, favorites);
    // Noite e crepúsculo giram em torno do ponto oposto ao Sol: a base das calotas é
    // levada para a vista uma vez, e cada faixa sai dela sem senos nem cossenos.
    const antisolar = capFrame(wrap(sun.lon + 180), -sun.lat, M);

    // Noite: calotas concêntricas suaves em torno do ponto antissolar, desenhadas numa
    // superfície menor (1/2; 1/4 no arraste) e ampliadas com filtro bilinear.
    {
        // Planeta grande (zoom alto): resolução menor e mais faixas. A noite é um degradê
        // suave; assim as faixas não aparecem como listras e o custo não cresce com o zoom.
        const q = (s.fast ? .25 : .5) * deviceScale(cr) * clamp(700 / r, .2, 1);
        // Só a parte visível do disco (com zoom alto, o disco passa muito do monitor).
        const region = visibleRegion(s, 4, Math.ceil(2 / q));
        const w = Math.ceil(region.w * q) + 2, h = Math.ceil(region.h * q) + 2;
        const night = nightLayer(slotOf(s), w, h, s.fast);
        const layer = night.surface;
        const key = s.fast ? null : [lon, lat, r, cx, cy, q, region.x0, region.y0, region.w, region.h,
            Math.floor((s.now?.getTime() ?? Date.now()) / 60000)].join('|');
        if (!key || key !== night.key) {
            const n = new Cairo.Context(layer);
            n.rectangle(0, 0, w, h);
            n.clip();
            n.setOperator(Cairo.Operator.CLEAR);
            n.paint();
            n.setOperator(Cairo.Operator.OVER);
            n.scale(q, q);
            // Coordenadas locais: o disco ocupa [0, 2r] em x e y; a superfície começa na região visível.
            n.translate(-(region.x0 - (cx - r)), -(region.y0 - (cy - r)));
            for (const band of nightBands(sun, s.fast ? 7 : Math.round(18 * clamp(r / 500, 1, 2.8)), .74)) {
                const cap = projectCapFrame(antisolar, band.radius, s.fast ? 72 : 144);
                rgb(n, P.night, band.alpha);
                if (cap.full) {
                    n.paint();
                    continue;
                }
                if (!cap.rings.length) continue;
                n.newPath();
                for (const ring of cap.rings) addRing(n, ring, r, r, r);
                n.fill();
            }
            n.$dispose();
            layer.flush();
            night.key = key;
        }
        cr.save();
        cr.rectangle(region.x0, region.y0, region.w, region.h);
        cr.clip();
        cr.translate(region.x0, region.y0);
        cr.scale(1 / q, 1 / q);
        cr.setSourceSurface(layer, 0, 0);
        cr.getSource().setFilter(Cairo.Filter.BILINEAR);
        cr.paint();
        cr.restore();
    }

    // Luz do dia: brilho quente onde o Sol está a pino.
    const sp = toView(sun.lon, sun.lat, lon, lat);
    if (sp.z > 0 && !s.fast) {
        const sx = cx + sp.x * r, sy = cy - sp.y * r;
        const glow = new Cairo.RadialGradient(sx, sy, 0, sx, sy, r * .62);
        glow.addColorStopRGBA(0, 1, .90, .70, .20 * sp.z);
        glow.addColorStopRGBA(.5, 1, .86, .62, .07 * sp.z);
        glow.addColorStopRGBA(1, 1, .86, .62, 0);
        cr.setSource(glow);
        cr.newPath();
        cr.arc(sx, sy, r * .62, 0, TAU); // só a área do brilho, não o disco inteiro
        cr.fill();
    }

    // A linha do crepúsculo: onde o Sol nasce ou se põe agora.
    const dusk = capOutline(antisolar, 90, s.fast ? 120 : 240);
    cr.setLineCap(Cairo.LineCap.ROUND);
    cr.newPath();
    drawStroke(cr, dusk, cx, cy, r, true);
    rgb(cr, P.amber, .16);
    cr.setLineWidth(Math.max(5, r / 55));
    cr.strokePreserve();
    rgb(cr, P.amber, .28);
    cr.setLineWidth(Math.max(2.4, r / 140));
    cr.strokePreserve();
    cr.setSourceRGBA(1, .82, .58, .85);
    cr.setLineWidth(1.1);
    cr.stroke();

    // Cabos submarinos: depois da noite (brilham no escuro), antes do volume.
    const cables = s.cables?.length ? paintCables(cr, s, M) : [];

    // Volume: luz no hemisfério superior esquerdo, sombra suave na borda.
    drawDecor(layer.over, layer.ox, layer.oy);

    // Países pequenos (sem polígono): pontos de pergaminho com contorno.
    const points = [];
    const dot = clamp(r / 120, 2.3, 5.5); // com zoom alto, o ponto não vira uma bola
    for (const country of s.markers) {
        const p = projectLonLat(country.x, country.y, M);
        if (p.z < .01) continue;
        const px = cx + p.x * r, py = cy - p.y * r;
        points.push({country, x: px, y: py});
        const selected = s.selected === country.c, hover = s.hover === country.c;
        const size = selected || hover ? dot * 1.5 : dot;
        cr.newPath();
        cr.arc(px, py, size + 1, 0, TAU);
        rgb(cr, P.oceanDeep, .8);
        cr.fill();
        cr.arc(px, py, size, 0, TAU);
        if (favorites.has(country.c) || selected) rgb(cr, P.amber);
        else rgb(cr, tone(country, hover ? .4 : 0), .97);
        cr.fill();
    }

    if (!s.fast && s.labels && favorites.size) {
        cr.selectFontFace('Sans', Cairo.FontSlant.NORMAL, Cairo.FontWeight.BOLD);
        cr.setFontSize(clamp(r / 30, 10.5, 13.5));
        for (const code of favorites) {
            const country = s.byCode?.get(code);
            // O país aberto no cartão recebe a bandeira na camada de destaque: sem rótulo aqui.
            if (!country || code === s.selected) continue;
            const p = projectLonLat(country.x, country.y, M);
            if (p.z < .22) continue;
            const px = cx + p.x * r, py = cy - p.y * r;
            const name = s.nameOf ? s.nameOf(country) : country.n;
            const fade = Math.min(1, p.z * 2);
            cr.newPath();
            cr.arc(px, py, 3.4, 0, TAU);
            rgb(cr, P.oceanDeep, .85 * fade);
            cr.fill();
            cr.arc(px, py, 2.4, 0, TAU);
            rgb(cr, P.amber, fade);
            cr.fill();
            // Rótulo com halo escuro (o Cairo do GJS não tem textPath: halo por deslocamento).
            rgb(cr, P.oceanDeep, .55 * fade);
            for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [1, 1]]) {
                cr.moveTo(px + 8 + dx, py + 4 + dy);
                cr.showText(name);
            }
            cr.setSourceRGBA(1, .95, .84, fade);
            cr.moveTo(px + 8, py + 4);
            cr.showText(name);
            // Favoritos mostram o horário local ao lado do nome, em âmbar, e "amanhã" ou
            // "ontem" quando o país já está (ou ainda está) em outro dia.
            const clockInfo = s.timeOf?.(country);
            const time = typeof clockInfo === 'string' ? clockInfo : clockInfo?.time;
            if (time) {
                const x = px + 8 + cr.textExtents(name).xAdvance + 6;
                const day = typeof clockInfo === 'object' ? clockInfo.day : '';
                const parts = [[time, 1]];
                if (day) parts.push([day, .8]);
                let at = x;
                const size = clamp(r / 30, 10.5, 13.5);
                for (const [text, scale] of parts) {
                    cr.setFontSize(size * scale);
                    rgb(cr, P.oceanDeep, .55 * fade);
                    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
                        cr.moveTo(at + dx, py + 4 + dy);
                        cr.showText(text);
                    }
                    rgb(cr, P.amber, fade * (scale < 1 ? .85 : 1));
                    cr.moveTo(at, py + 4);
                    cr.showText(text);
                    at += cr.textExtents(text).xAdvance + 5;
                }
                cr.setFontSize(size);
            }
        }
    }
    const events = s.events?.length && !s.fast ? paintEvents(cr, s, M) : [];
    if (!s.fast && s.top?.size) paintTopBadges(cr, s, M, favorites);
    cr.restore();

    // Borda fina do planeta.
    cr.newPath();
    cr.arc(cx, cy, r - .5, 0, TAU);
    cr.setSourceRGBA(.62, .82, .95, .35);
    cr.setLineWidth(1);
    cr.stroke();
    return {hits: land.back, points, events, cables};
}

// Camada de destaque (redesenhada sozinha ao passar o mouse): a bandeira do país
// ocupa o território visível, recortada pelo contorno. `flag` é uma Cairo.ImageSurface.
// item: {country, rings} (de geometry.hits) ou {country, x, y} (país pequeno/marcador).
export function paintHover(cr, item, flag, cx, cy, r) {
    if (!item) return;
    const flagSize = flag ? [flag.getWidth(), flag.getHeight()] : null;
    if (item.rings) {
        // Caixas dos anéis na tela. Os anéis próximos do maior (o "corpo" do país)
        // compartilham uma bandeira; territórios distantes (ex.: Guiana Francesa)
        // recebem a sua, para a bandeira não ser esticada pelo mapa inteiro.
        const boxes = item.rings.map(ring => {
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (const p of ring) {
                const x = cx + p.x * r, y = cy - p.y * r;
                if (x < x0) x0 = x; if (x > x1) x1 = x;
                if (y < y0) y0 = y; if (y > y1) y1 = y;
            }
            return {ring, x0, y0, x1, y1, area: (x1 - x0) * (y1 - y0)};
        });
        const main = boxes.reduce((a, b) => (b.area > a.area ? b : a));
        const reach = .6 * Math.max(main.x1 - main.x0, main.y1 - main.y0, 20);
        const near = b => b.x1 >= main.x0 - reach && b.x0 <= main.x1 + reach &&
            b.y1 >= main.y0 - reach && b.y0 <= main.y1 + reach;
        const groups = [{rings: [], x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity}];
        for (const box of boxes) {
            const g = near(box) ? groups[0] : {rings: [], x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity};
            if (g !== groups[0]) groups.push(g);
            g.rings.push(box.ring);
            g.x0 = Math.min(g.x0, box.x0); g.y0 = Math.min(g.y0, box.y0);
            g.x1 = Math.max(g.x1, box.x1); g.y1 = Math.max(g.y1, box.y1);
        }
        cr.save();
        cr.newPath();
        cr.arc(cx, cy, r, 0, TAU);
        cr.clip();
        cr.setFillRule(Cairo.FillRule.EVEN_ODD);
        for (const g of groups) {
            cr.save();
            cr.newPath();
            for (const ring of g.rings)
                addRing(cr, ring, cx, cy, r);
            cr.clip();
            if (flag) {
                // "cobrir": a bandeira preenche todo o retângulo do grupo, centralizada.
                const scale = Math.max((g.x1 - g.x0) / flagSize[0], (g.y1 - g.y0) / flagSize[1]) * 1.04;
                cr.translate((g.x0 + g.x1) / 2 - flagSize[0] * scale / 2, (g.y0 + g.y1) / 2 - flagSize[1] * scale / 2);
                cr.scale(scale, scale);
                cr.setSourceSurface(flag, 0, 0);
                cr.paintWithAlpha(.96);
            } else {
                rgb(cr, PALETTE.landSelected);
                cr.paint();
            }
            cr.restore();
        }
        cr.newPath();
        if (item.views) {
            prepared(item.country).rings.forEach((p, i) => strokeRing(cr, p.seam, item.views[i], cx, cy, r));
        } else {
            for (const ring of item.rings) addRing(cr, ring, cx, cy, r);
        }
        cr.setSourceRGBA(.02, .06, .12, .55);
        cr.setLineWidth(3);
        cr.strokePreserve();
        cr.setSourceRGBA(1, .97, .9, .95);
        cr.setLineWidth(1.4);
        cr.stroke();
        cr.restore();
        cr.setFillRule(Cairo.FillRule.WINDING);
        return;
    }
    // País pequeno: um disco com a bandeira.
    const rad = 13;
    cr.save();
    cr.newPath();
    cr.arc(item.x, item.y, rad + 2.5, 0, TAU);
    cr.setSourceRGBA(.02, .06, .12, .6);
    cr.fill();
    cr.arc(item.x, item.y, rad, 0, TAU);
    cr.clip();
    if (flag) {
        const scale = (rad * 2) / Math.min(flagSize[0], flagSize[1]);
        cr.translate(item.x - flagSize[0] * scale / 2, item.y - flagSize[1] * scale / 2);
        cr.scale(scale, scale);
        cr.setSourceSurface(flag, 0, 0);
        cr.paint();
    } else {
        rgb(cr, PALETTE.landSelected);
        cr.paint();
    }
    cr.restore();
    cr.newPath();
    cr.arc(item.x, item.y, rad, 0, TAU);
    cr.setSourceRGBA(1, .97, .9, .95);
    cr.setLineWidth(1.4);
    cr.stroke();
}

// Pequenos países (marcadores) primeiro, depois polígonos (do topo para o fundo).
export function hitItem(geometry, x, y, cx, cy, r) {
    if (!geometry) return null;
    let best = null, bestDist = 12;
    for (const p of geometry.points) {
        const d = Math.hypot(x - p.x, y - p.y);
        if (d < bestDist) { best = p; bestDist = d; }
    }
    if (best) return best;
    if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) return null;
    const sx = (x - cx) / r, sy = (cy - y) / r;
    for (const item of geometry.hits) {
        const b = item.box;
        if (b && (sx < b[0] || sx > b[2] || sy < b[1] || sy > b[3])) continue;
        if (pointInRings(sx, sy, item.rings)) return item;
    }
    return null;
}

export function hitTest(geometry, x, y, cx, cy, r) {
    return hitItem(geometry, x, y, cx, cy, r)?.country ?? null;
}
