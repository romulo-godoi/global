// Cabos submarinos: leitura do mapa da TeleGeography, simplificação das rotas, empresas,
// pontos de chegada e seleção na tela. Uso: node testes/cabos.test.mjs
import fs from 'node:fs';
import {parseCableGeo, parseCableDetail, splitCompanies, parseLength, simplifyLine, countryIndex, landingsByCountry,
    nearestCable, cableURL, cablePage, pointCount} from '../cabos.js';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FALHA:', m); } else console.log('ok -', m); };
const read = name => fs.readFileSync(new URL(`./amostras/${name}`, import.meta.url), 'utf8');
const data = JSON.parse(fs.readFileSync(new URL('../countries.json', import.meta.url)));
const countries = [...data.polygons, ...data.markers];

// Rotas
const raw = read('cable-geo.json');
const cables = parseCableGeo(raw);
const byId = new Map(cables.map(c => [c.id, c]));
ok(cables.length === 4 && !byId.has('bad id!'), `4 cabos válidos (id inválido descartado): ${cables.map(c => c.id).join(', ')}`);
ok(byId.get('2africa').lines.length === 2, 'trechos do mesmo cabo (2africa-0, 2africa-1) viram um cabo só');
const before = JSON.parse(raw).features.reduce((n, f) => n + f.geometry.coordinates.reduce((m, l) => m + l.length, 0), 0);
ok(pointCount(cables) < before * .6, `rotas simplificadas: ${before} → ${pointCount(cables)} pontos`);
const sc = byId.get('southern-cross');
ok(sc.lines.every(l => l.every(([lon]) => Math.abs(lon) <= 180)) && sc.lines.length >= 2, 'cabo que cruza o antimeridiano: trechos separados, longitudes válidas');
ok(cables.every(c => c.lines.every(l => l.every((p, i) => i === 0 || Math.max(Math.abs(p[0] - l[i - 1][0]), Math.abs(p[1] - l[i - 1][1])) <= 2.0001))),
    'nenhum trecho com mais de 2° (as rotas acompanham a curva do globo)');
ok(byId.get('ellalink').color === '#3cb44b' && byId.get('auur').name === 'AUÐUR' && Array.isArray(byId.get('auur').label), 'cor, nome e posição do rótulo');
const line = [[0, 0], [1, .001], [2, 0], [3, 5], [4, 0]];
ok(simplifyLine(line, .05).length === 4, 'Douglas–Peucker: tira só o ponto que não muda a forma');
const wrapped = parseCableGeo({features: [{properties: {id: 'x', name: 'X'}, geometry: {type: 'LineString', coordinates: [[179, 0], [181, 1], [182, 2]]}}]});
const [west, east] = wrapped[0]?.lines ?? [];
ok(wrapped.length === 1 && west?.[0][0] === 179 && west.at(-1)[0] === 180 && east?.[0][0] === -180 && east[0][1] === .5 && east.at(-1)[0] === -178,
    `longitudes acima de 180° voltam e a rota é cortada em ±180° sem perder trecho (${JSON.stringify(wrapped[0]?.lines)})`);
ok(parseCableGeo('{"features": 5}').length === 0, 'arquivo estranho: nenhum cabo (sem erro)');

// Detalhes
const d = parseCableDetail(read('cable-2africa.json'));
ok(d.owners.length === 9 && d.owners.includes('Telstra, Inc.') && d.owners.includes('center3'), `empresas: ${d.owners.join(' | ')}`);
ok(d.suppliers.join() === 'ASN' && d.lengthKm === 45000 && d.rfsYear === 2024 && !d.planned, 'fornecedor, extensão, ano, em operação');
ok(d.url === 'https://www.2africacable.net/' && d.landings[0].city === 'Bude' && d.landings[0].country === 'United Kingdom', 'site e pontos de chegada (cidade separada do país)');
const p = parseCableDetail(read('cable-auur.json'));
ok(p.planned && p.rfs === '2030 Q1' && p.url === 'https://kordanetworks.com' && p.suppliers.length === 0, 'cabo planejado; site sem https recebe https');
ok(splitCompanies('A, B Co., Ltd., C S.A., D') .join('|') === 'A|B Co., Ltd.|C S.A.|D', 'sufixos (Ltd., S.A.) ficam com a empresa');
ok(parseLength('1,285 km') === 1285 && parseLength('n.a.') === null, 'extensão');
let threw = false;
try { parseCableDetail('{"id": "../../etc"}'); } catch (_e) { threw = true; }
ok(threw, 'id estranho nos detalhes: recusado');
ok(parseCableDetail({id: 'x', url: 'javascript:alert(1)'}).url === null, 'site com esquema perigoso: descartado');

// Países dos pontos de chegada
const index = countryIndex(countries);
const groups = landingsByCountry(d.landings, index);
const codes = groups.map(g => g.code);
ok(codes.includes('CD') && codes.includes('CG') && codes.includes('CI') && codes.includes('RE') && codes.includes('GB'),
    `nomes da TeleGeography (Congo, Dem. Rep.; Côte d'Ivoire; Réunion) → ${codes.join(',')}`);
const sa = groups.find(g => g.code === 'SA');
ok(sa.cities.join() === 'Duba,Yanbu', 'cidades agrupadas por país');
ok(groups.some(g => g.code === null && g.country === 'Atlantis'), 'país desconhecido: fica o nome, sem bandeira');

// Seleção na tela
const projected = [
    {cable: byId.get('ellalink'), pts: new Float32Array([0, 0, 100, 0, NaN, NaN, 200, 0, 300, 0]), box: [0, 0, 300, 0]},
    {cable: byId.get('auur'), pts: new Float32Array([0, 20, 100, 20]), box: [0, 20, 100, 20]},
];
ok(nearestCable(projected, 50, 4)?.cable.id === 'ellalink' && nearestCable(projected, 50, 16)?.cable.id === 'auur', 'clique perto: o cabo mais próximo');
ok(nearestCable(projected, 150, 0) === null, 'o intervalo entre trechos (atrás do horizonte) não conta');
ok(nearestCable(projected, 50, 60) === null, 'longe de tudo: nenhum cabo');
ok(cableURL('2africa') === 'https://www.submarinecablemap.com/api/v3/cable/2africa.json' &&
    cablePage('2africa') === 'https://www.submarinecablemap.com/submarine-cable/2africa', 'endereços');

console.log(fails ? `\n${fails} falha(s)` : '\ncabos: todos os testes passaram');
process.exit(fails ? 1 : 0);
