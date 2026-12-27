import * as G from '../globeMath.js';
import fs from 'node:fs';
const data = JSON.parse(fs.readFileSync(new URL('../countries.json', import.meta.url)));
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FALHA:', m); } };
// Monte Carlo: área recortada × fração real de pontos do disco dentro do país
function lonlatPip(lon, lat, rings) { // planar pip em lon/lat (paridade)
  let ins = false;
  for (const r of rings) { let a=false; for (let i=0,j=r.length-1;i<r.length;j=i++){const p=r[i],q=r[j]; if((p[1]>lat)!==(q[1]>lat)&&lon<(q[0]-p[0])*(lat-p[1])/(q[1]-p[1])+p[0]) a=!a;} if(a) ins=!ins; }
  return ins;
}
function inverse(x, y, lon0, lat0) { // ortográfica inversa
  const rho = Math.hypot(x, y); if (rho > 1) return null;
  const c = Math.asin(rho), b = lat0*G.RAD;
  const lat = rho === 0 ? lat0 : Math.asin(Math.cos(c)*Math.sin(b) + y*Math.sin(c)*Math.cos(b)/rho)/G.RAD;
  const lon = lon0 + Math.atan2(x*Math.sin(c), rho*Math.cos(c)*Math.cos(b) - y*Math.sin(c)*Math.sin(b))/G.RAD;
  return [G.wrap(lon), lat];
}
const views = [[-52,-10],[100,60],[40,70],[-100,50],[170,-60],[0,-80],[0,80],[-160,20]];
for (const code of ['RU','CA','AQ','US','BR','ZA','GL','CN','AU','FJ']) {
  const c = data.polygons.find(p => p.c === code);
  for (const [lon, lat] of views) {
    const rings = [...c.p.flatMap(r => G.projectPolygon(r, lon, lat)), ...(c.h||[]).map(r => G.projectRing(r, lon, lat)).filter(r=>r.length>2)];
    let hit=0, agree=0, N=0;
    for (let i=0;i<6000;i++){ const x=Math.random()*2-1,y=Math.random()*2-1; const ll=inverse(x,y,lon,lat); if(!ll) continue; N++;
      const truth = lonlatPip(ll[0], ll[1], [...c.p, ...(c.h||[])]); const got = G.pointInRings(x,y,rings);
      if (truth===got) agree++; if (truth) hit++; }
    const acc = agree/N;
    ok(acc > .985, `${code} vista ${lon},${lat}: concordância ${(acc*100).toFixed(1)}% (área real ${(hit/N*100).toFixed(1)}%)`);
  }
}
// calotas: noite cobre ~ metade
const sun = G.sunPosition(new Date('2026-11-01T15:00:00Z'));
for (const [lon, lat] of views) {
  const cap = G.projectCap(G.wrap(sun.lon+180), -sun.lat, 90, lon, lat);
  let inside=0, truth=0, N=0;
  for (let i=0;i<6000;i++){const x=Math.random()*2-1,y=Math.random()*2-1; const ll=inverse(x,y,lon,lat); if(!ll) continue; N++;
    const t = G.solarCosine(ll[0], ll[1], sun) < 0; const g = cap.full || G.pointInRings(x,y,cap.rings); if (t===g) inside++; }
  ok(inside/N > .99, `noite vista ${lon},${lat}: ${(inside/N*100).toFixed(1)}%`);
}
// calota grande cobrindo o disco inteiro
const full = G.projectCap(10, 10, 150, 10, 10); ok(full.full || full.rings.length, 'calota 150° visível');
const none = G.projectCap(190, -10, 30, 10, 10); ok(!none.full && !none.rings.length, 'calota oculta');
// sol: 1 nov 2026 ~ declinação -14.3°
ok(Math.abs(sun.lat + 14.4) < .6, 'declinação ' + sun.lat);
// meio-dia solar ~ 15h UTC em lon -45 +- equação do tempo (~ +16 min em nov → lon ≈ -49)
ok(Math.abs(sun.lon + 49) < 1.5, 'subsolar lon ' + sun.lon);
// hit-test Lesoto vs África do Sul (buraco)
const za = data.polygons.find(p=>p.c==='ZA'), ls = data.polygons.find(p=>p.c==='LS');
const v = [28.2, -29.5]; const pz = G.toView(v[0], v[1], 25, -28);
const zaR = [...za.p.flatMap(r=>G.projectPolygon(r,25,-28)), ...za.h.map(r=>G.projectRing(r,25,-28))];
const lsR = ls.p.flatMap(r=>G.projectPolygon(r,25,-28));
ok(!G.pointInRings(pz.x,pz.y,zaR) && G.pointInRings(pz.x,pz.y,lsR), 'Lesoto não é África do Sul');

// ===== otimizações: geometria pré-calculada e descarte de países ocultos =====
{
  let maxErr = 0, wrongCull = 0, checked = 0;
  for (const [lon, lat] of [...views, [10, 0], [-120, 35], [60, -45]]) {
    const M = G.viewMatrix(lon, lat);
    for (const c of data.polygons) {
      const geo = G.prepared(c);
      const anyVisible = c.p.some(r => r.some(p => G.toView(p[0], p[1], lon, lat).z >= 0));
      checked++;
      if (anyVisible && !G.maybeVisible(geo, M)) wrongCull++;
      geo.rings.forEach((pr, k) => {
        const fast = G.projectPrepared(pr, M);
        c.p[k].forEach((p, i) => {
          const v = G.toView(p[0], p[1], lon, lat);
          maxErr = Math.max(maxErr, Math.abs(v.x - fast[i].x), Math.abs(v.y - fast[i].y), Math.abs(v.z - fast[i].z));
        });
      });
    }
  }
  ok(maxErr < 1e-9, `projeção por matriz = projeção original (erro ${maxErr.toExponential(1)})`);
  ok(wrongCull === 0, `nenhum país visível é descartado (${checked} casos)`);
  const ru = data.polygons.find(c => c.c === 'RU'), fj = data.polygons.find(c => c.c === 'FJ');
  ok(G.prepared(ru).rings.some(r => r.seam.some(Boolean)) && G.prepared(fj).rings.some(r => r.seam.some(Boolean)), 'costuras do antimeridiano marcadas (Rússia, Fiji)');
}
// Zoom em direção ao cursor: inversa da projeção e centro que mantém o ponto no lugar.
{
  const {fromView, centerFor, toView} = await import('../globeMath.js');
  let worst = 0;
  for (const [lon, lat, cl, cb] of [[10, 50, -52, -10], [-170, 60, 170, 40], [100, -30, 80, -10], [0, 0, 0, 0]]) {
    const v = toView(lon, lat, cl, cb);
    if (v.z <= 0) continue;
    const g = fromView(v.x, v.y, cl, cb);
    worst = Math.max(worst, Math.abs(((g.lon - lon + 540) % 360) - 180), Math.abs(g.lat - lat));
  }
  ok(worst < 1e-6, `inversa da projeção (erro máximo ${worst.toExponential(1)}°)`);
  const c = centerFor(10, 50, .3, -.2, -52, -10);
  const v = toView(10, 50, c.lon, c.lat);
  ok(Math.abs(v.x - .3) < 1e-3 && Math.abs(v.y + .2) < 1e-3, 'novo centro deixa o ponto do cursor no mesmo lugar');
  ok(fromView(.9, .9, 0, 0) === null, 'fora do disco: sem ponto');
}
// Calotas direto na vista (noite e crepúsculo sem senos por vértice): mesmos vértices de
// capRing() + toView(), e a mesma resposta de projectCap().
{
  let worst = 0, mismatch = 0;
  for (let k = 0; k < 300; k++) {
    const lon = Math.random() * 360 - 180, lat = Math.random() * 160 - 80;
    const clon = Math.random() * 360 - 180, clat = Math.random() * 180 - 90, radius = 40 + Math.random() * 100;
    const M = G.viewMatrix(lon, lat), frame = G.capFrame(clon, clat, M);
    const a = G.capRing(clon, clat, radius, 144).map(p => G.toView(p[0], p[1], lon, lat)), b = G.capOutline(frame, radius, 144);
    for (let i = 0; i < 144; i++) worst = Math.max(worst, Math.abs(a[i].x - b[i].x), Math.abs(a[i].y - b[i].y), Math.abs(a[i].z - b[i].z));
    const pa = G.projectCap(clon, clat, radius, lon, lat, 144), pb = G.projectCapFrame(frame, radius, 144);
    if (pa.full !== pb.full || pa.rings.length !== pb.rings.length) mismatch++;
  }
  ok(worst < 1e-9, `calota direto na vista = capRing + toView (diferença máxima ${worst.toExponential(1)})`);
  ok(mismatch === 0, 'projectCapFrame responde como projectCap (anéis e "cobre tudo")');
  // Grade pré-calculada: 11 paralelos e 24 meridianos, vetores unitários, pontas certas.
  for (const step of [1, 2, 3]) {
    const lines = G.graticuleLines(step);
    let unit = true;
    for (const xyz of lines) for (let i = 0; i < xyz.length; i += 3) if (Math.abs(Math.hypot(xyz[i], xyz[i + 1], xyz[i + 2]) - 1) > 1e-12) unit = false;
    const meridian = lines[11], last = meridian.length - 3;
    ok(lines.length === 35 && unit && Math.abs(meridian[2] + 1) < 1e-12 && Math.abs(meridian[last + 2] - 1) < 1e-12,
      `grade pré-calculada (passo ${step}°): 35 linhas, do polo sul ao polo norte`);
  }
}
console.log(fails ? `${fails} falha(s)` : 'geometria: todos os testes passaram');
process.exit(fails ? 1 : 0);
