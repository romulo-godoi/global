// Mede o lado JavaScript do desenho do globo fora do GNOME, com um Cairo de mentira que só
// conta as chamadas (não mede o tempo de pintar os pixels: para isso, gjs -m testes/desempenho.js).
// Uso: node --import ./testes/simulador/loader.mjs testes/simulador/desenho.mjs [pasta]
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import Cairo, {state} from './cairo-stub.mjs';
const dir = process.argv[2] ?? fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const P = await import(`${dir}/painter.js`);
const C = await import(`${dir}/cabos.js`);
const data = JSON.parse(fs.readFileSync(`${dir}/countries.json`));
const byCode = new Map([...data.polygons, ...data.markers].map(c => [c.c, c]));
// Cabos sintéticos: ~620 rotas, com densidade de pontos parecida com a do mapa real.
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const features = [];
for (let i = 0; i < 620; i++) {
    let lon = rnd() * 360 - 180, lat = rnd() * 120 - 60, dl = rnd() * 2 - 1, da = rnd() - .5;
    const coordinates = [];
    for (let k = 0, n = 8 + Math.floor(rnd() * 60); k < n; k++) {
        coordinates.push([lon, lat]);
        dl += rnd() * .6 - .3; da += rnd() * .4 - .2;
        lon += dl; lat = Math.max(-75, Math.min(75, lat + da));
        if (lon > 180) lon -= 360;
        if (lon < -180) lon += 360;
    }
    features.push({properties: {id: `c${i}`, name: `Cabo ${i}`, color: ['#ff0000', '#00aa55', '#3355ff', '#aa8800'][i % 4]}, geometry: {type: 'LineString', coordinates}});
}
const cables = C.parseCableGeo({features});
const weather = {at: 1, points: []};
for (let la = -70; la <= 70; la += 10)
    for (let lo = -180; lo < 180; lo += 10) weather.points.push({lat: la, lon: lo, cloud: Math.abs(la * 7 + lo * 3) % 100, precip: (lo + 180) % 50 === 0 ? 1 : 0, code: (la + 70) % 40 === 0 ? 61 : 3});
const W = 1200;
const base = {cx: W / 2, cy: W / 2, r: 432, polygons: data.polygons, markers: data.markers, byCode, favorites: new Set(['BR', 'JP', 'PT']), labels: true, names: true,
    nameOf: c => c.pt ?? c.n, graticule: true, top: new Map([['US', [1]], ['FR', [2, 5]]]), weather, cables, view: {x: 0, y: 0, w: W, h: W}, namesKey: 'pt',
    events: [{type: 'cyclone', lat: 15, lon: -60, radius: 2.5}, {type: 'heat', lat: 25, lon: 45, radius: 3}], timeOf: () => ({time: '12:00', day: ''})};
const cr = new Cairo.Context(new Cairo.ImageSurface(0, W, W));
const minute = i => new Date(Date.UTC(2026, 10, 9, 15, i));
const time = (label, frames, make) => {
    for (let i = 0; i < 5; i++) P.paintGlobe(cr, make(i));
    const c0 = state.calls, t0 = performance.now();
    for (let i = 0; i < frames; i++) P.paintGlobe(cr, make(i + 5));
    console.log(`${label.padEnd(44)} ${((performance.now() - t0) / frames).toFixed(2).padStart(6)} ms de JS, ${String(Math.round((state.calls - c0) / frames)).padStart(6)} chamadas ao Cairo`);
};
console.log('Por quadro (grade, nomes, tempo e ~620 cabos ligados):');
time('arraste', 200, i => ({...base, fast: true, lon: -52 + i * 1.3, lat: -10 + (i % 9), now: minute(0)}));
time('quadro completo (a vista mudou)', 60, i => ({...base, lon: -52 + i * 1.3, lat: -10 + (i % 9), now: minute(0)}));
time('quadro de cada minuto (vista parada)', 200, i => ({...base, lon: -52, lat: -10, now: minute(i)}));
time('quadro de cada minuto, dois monitores', 100, i => (i % 2 ? {...base, slot: 1, lon: -52, lat: -10, now: minute(i)}
    : {...base, slot: 0, cx: 500, cy: 500, r: 380, view: {x: 0, y: 0, w: 1000, h: 1000}, lon: -52, lat: -10, now: minute(i)}));
