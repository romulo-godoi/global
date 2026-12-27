// Mede o custo de desenho do globo. Uso: gjs -m testes/desempenho.js
import Cairo from 'cairo';
import GLib from 'gi://GLib';
import {paintGlobe, hitItem} from '../painter.js';
const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const [, bytes] = GLib.file_get_contents(`${here}/../countries.json`);
const data = JSON.parse(new TextDecoder().decode(bytes));
const byCode = new Map([...data.polygons, ...data.markers].map(c => [c.c, c]));
const W = 1200, R = 432;
const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, W, W);
const cr = new Cairo.Context(surface);
const base = {cx: W / 2, cy: W / 2, r: R, polygons: data.polygons, markers: data.markers, byCode,
    favorites: new Set(['BR', 'JP', 'PT']), labels: true, names: true, nameOf: c => c.pt, now: new Date()};
const run = (fast, frames) => {
    const t0 = GLib.get_monotonic_time();
    for (let i = 0; i < frames; i++) paintGlobe(cr, {...base, fast, lon: -52 + i * 7, lat: -10 + (i % 9) * 6});
    return (GLib.get_monotonic_time() - t0) / 1000 / frames;
};
run(false, 3);
const full = run(false, 20), fast = run(true, 40);
const g = paintGlobe(cr, {...base, lon: -52, lat: -10});
const t0 = GLib.get_monotonic_time();
for (let i = 0; i < 2000; i++) hitItem(g, 300 + (i % 600), 300 + (i % 37) * 16, W / 2, W / 2, R);
print(`quadro completo: ${full.toFixed(1)} ms`);
print(`quadro durante o arraste: ${fast.toFixed(1)} ms`);
print(`país sob o cursor: ${((GLib.get_monotonic_time() - t0) / 2000).toFixed(1)} µs`);

// Zoom alto (6×) num monitor 1920×1080: as superfícies auxiliares cobrem só a parte visível.
{
    const big = new Cairo.ImageSurface(Cairo.Format.ARGB32, 1920, 1080);
    const c = new Cairo.Context(big);
    const zoomed = {...base, cx: 700, cy: 560, r: 2600, view: {x: 0, y: 0, w: 1920, h: 1080}};
    paintGlobe(c, {...zoomed, lon: 10, lat: 48});
    const z0 = GLib.get_monotonic_time();
    for (let i = 0; i < 6; i++) paintGlobe(c, {...zoomed, lon: 10 + i, lat: 48});
    const full = (GLib.get_monotonic_time() - z0) / 6000;
    const m0 = GLib.get_monotonic_time();
    for (let i = 0; i < 6; i++) paintGlobe(c, {...zoomed, lon: 15, lat: 48});
    const minute = (GLib.get_monotonic_time() - m0) / 6000;
    const f0 = GLib.get_monotonic_time();
    for (let i = 0; i < 6; i++) paintGlobe(c, {...zoomed, fast: true, lon: 15 + i, lat: 48});
    const fast = (GLib.get_monotonic_time() - f0) / 6000;
    print(`zoom 6×: quadro completo ${full.toFixed(1)} ms, minuto ${minute.toFixed(1)} ms, arraste ${fast.toFixed(1)} ms`);
}
