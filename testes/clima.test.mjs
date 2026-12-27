// Tempo (Open-Meteo): grade, endereços, leitura e textos. Uso: node testes/clima.test.mjs
import './traducao.mjs';
import {weatherGrid, chunks, gridURL, parseGrid, pointURL, parsePoint, describeWeather, weatherKind,
    weatherSentence, WEATHER_TTL, cycloneHotspots, refineGrid, refineURL, parseRefine, classifyCyclone, gridEvents,
    mergeEvents, eventLabel, eventsSummary, cycloneName, MAX_HOTSPOTS, locateGrid, locateURL, parseLocate, locateEvent, locateTargets,
    eventTooltip, cycloneFineGrid, refineCyclone, MAX_LOCATE, eventsAt} from '../clima.js';
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FALHA:', m); } else console.log('ok -', m); };

const grid = weatherGrid();
ok(grid.length > 350 && grid.length < 450, `grade de ${grid.length} pontos (10°, menos pontos perto dos polos)`);
ok(grid.every(p => p.lat >= -70 && p.lat <= 70 && p.lon >= -180 && p.lon < 180), 'coordenadas válidas');
const perDay = grid.length * 24 * 3600000 / WEATHER_TTL;
ok(perDay < 10000 * .4, `no máximo ~${Math.round(perDay)} pontos por dia (o limite gratuito é 10.000 chamadas)`);
const parts = chunks(grid, 100);
ok(parts.length === Math.ceil(grid.length / 100) && parts.flat().length === grid.length, `${parts.length} pedidos por atualização`);
const url = gridURL(parts[0]);
ok(url.startsWith('https://api.open-meteo.com/v1/forecast?') && url.length < 2500 && url.includes('current=cloud_cover,precipitation,weather_code,temperature_2m'),
    `endereço de vários pontos (${url.length} caracteres)`);

const two = [{lat: -15.8, lon: -47.9}, {lat: 48.9, lon: 2.4}];
const answer = JSON.stringify([
    {latitude: -15.75, longitude: -47.875, current: {time: '2026-11-02T12:00', interval: 900, cloud_cover: 78, precipitation: 1.2, weather_code: 61, temperature_2m: 24.1}},
    {latitude: 48.875, longitude: 2.375, current: {time: '2026-11-02T12:00', interval: 900, cloud_cover: 100, precipitation: 0, weather_code: 3, temperature_2m: 9.4}},
]);
const parsed = parseGrid(answer, two);
ok(parsed[0].cloud === 78 && parsed[0].precip === 1.2 && parsed[0].code === 61 && parsed[1].lat === 48.9, 'leitura da lista de pontos');
ok(parseGrid(JSON.stringify({current: {cloud_cover: 5}}), [two[0]])[0].cloud === 5, 'um ponto só: objeto em vez de lista');
let err = null;
try { parseGrid(answer, [two[0]]); } catch (e) { err = e; }
ok(err && /2 pontos/.test(err.message), 'quantidade diferente de pontos é recusada');
err = null;
try { parseGrid(JSON.stringify([{current: {}}, {}]), two); } catch (e) { err = e; }
ok(err?.message.includes('missing measurements'), 'pontos sem medições invalidam a grade');

ok(/latitude=-15\.80&longitude=-47\.90/.test(pointURL(-15.8, -47.9)) && /daily=temperature_2m_max/.test(pointURL(0, 0)), 'endereço do ponto do país');
const w = parsePoint(JSON.stringify({current: {temperature_2m: 24.4, apparent_temperature: 28.1, weather_code: 2, cloud_cover: 40,
    precipitation: 0, wind_speed_10m: 18, is_day: 1}, daily: {temperature_2m_max: [29.2], temperature_2m_min: [17.8], precipitation_probability_max: [40]}}));
ok(weatherSentence(w) === 'Agora: 24 °C, parcialmente nublado, sensação de 28 °C, vento de 18 km/h. Hoje: de 18 a 29 °C, 40% de chance de chuva.',
    `frase do cartão: ${weatherSentence(w)}`);
ok(weatherSentence({...w, feels: 25, wind: 5, rainChance: 0}) === 'Agora: 24 °C, parcialmente nublado. Hoje: de 18 a 29 °C.', 'sem detalhes irrelevantes');
ok(describeWeather(0, false) === 'céu limpo (noite)' && describeWeather(96) === 'trovoadas com granizo' && describeWeather(1234) === 'tempo indefinido', 'descrições WMO em português');
ok(weatherKind(95) === 'storm' && weatherKind(73) === 'snow' && weatherKind(81) === 'rain' && weatherKind(45) === 'fog' && weatherKind(2) === 'cloud', 'categorias de desenho');
let bad = null;
try { parsePoint('{}'); } catch (e) { bad = e; }
ok(!!bad, 'resposta sem temperatura é recusada');

// ---------- eventos extremos ----------
ok((url.match(/current=([^&]+)/)[1].split(',').length) <= 10 && /wind_gusts_10m/.test(url) && /pressure_msl/.test(url) && /cape/.test(url),
    'sinais de eventos extremos no mesmo pedido (até 10 variáveis = 1 chamada)');
const calm = grid.map(p => ({...p, cloud: 30, precip: 0, code: 2, temp: 22, wind: 15, gust: 25, pressure: 1013 - Math.abs(p.lat) / 10, cape: 200}));
ok(cycloneHotspots(calm).length === 0 && mergeEvents(gridEvents(calm)).length === 0, 'tempo calmo: nenhum suspeito, nenhum evento, nenhum pedido extra');
const storm = calm.map(p => (Math.abs(p.lat - 20) < 1 && Math.abs(p.lon + 70) < 12 ? {...p, pressure: 1004, cloud: 95, gust: 70} : p));
const hot = cycloneHotspots(storm);
ok(hot.length >= 1 && hot.length <= MAX_HOTSPOTS && hot[0].lat === 20, `pressão baixa nos trópicos vira suspeito (${hot.length})`);
const fine = refineGrid(hot[0]);
ok(fine.length === 25 && refineURL(fine).length < 1200, 'amostra fina: 25 pontos num pedido curto');
const measured = parseRefine(JSON.stringify(fine.map((p, i) => ({current: {pressure_msl: i === 12 ? 958 : 1000 + (i % 5), wind_speed_10m: i === 13 ? 150 : 60, wind_gusts_10m: 190}}))), fine);
const cyc = classifyCyclone(measured);
ok(cyc?.type === 'cyclone' && cyc.pressure === 958 && cyc.wind === 150 && cyc.lat === fine[12].lat, `ciclone localizado no centro de pressão (${cyc?.pressure} hPa, ${cyc?.wind} km/h)`);
ok(classifyCyclone(fine.map(p => ({...p, pressure: 1006, wind: 40, gust: 60}))) === null, 'baixa fraca não vira ciclone');
ok(classifyCyclone(fine.map((p, i) => ({...p, pressure: i ? 1004 : 1001, wind: 65, gust: 80})))?.type === 'tropical', 'tempestade tropical');
ok(cycloneName(25, -75) === 'Furacão' && cycloneName(20, 130) === 'Tufão' && cycloneName(-15, 60) === 'Ciclone' && cycloneName(15, 88) === 'Ciclone',
    'nome por bacia: furacão, tufão, ciclone');
const extreme = [
    {lat: 35, lon: -97, code: 96, cape: 3500, gust: 85, precip: 4, temp: 28, cloud: 90},
    {lat: 60, lon: -100, code: 75, gust: 70, precip: 1, temp: -12, cloud: 100},
    {lat: 50, lon: -30, code: 3, gust: 115, precip: 2, temp: 9, cloud: 100},
    {lat: 22, lon: 5, code: 0, gust: 20, precip: 0, temp: 46, cloud: 0},
    {lat: 65, lon: 120, code: 0, gust: 10, precip: 0, temp: -42, cloud: 0},
    {lat: -3, lon: -60, code: 65, gust: 40, precip: 15, temp: 26, cloud: 100},
    {lat: 30, lon: -80, code: 95, cape: 800, gust: 50, precip: 3, temp: 27, cloud: 90},
];
const types = gridEvents(extreme).map(e => e.type).sort().join();
ok(types === 'blizzard,cold,heat,rain,severe,storm,wind', `eventos da grade: ${types} (trovoada comum agora também tem ícone e legenda)`);
const merged = mergeEvents([cyc, {type: 'wind', lat: fine[12].lat + 4, lon: fine[12].lon, gust: 120, intensity: 5}, ...gridEvents(extreme),
    {type: 'heat', lat: 25, lon: 8, temp: 41, intensity: 6}]);
ok(merged[0].type === 'cyclone' && !merged.some(e => e.type === 'wind' && Math.abs(e.lat - cyc.lat) < 6) &&
    merged.filter(e => e.type === 'heat').length === 1, 'junta: a ventania do próprio ciclone e o calor vizinho somem');
ok(mergeEvents(Array.from({length: 60}, (_, i) => ({type: 'heat', lat: -60 + i * 2.1, lon: i * 13 - 180, temp: 41, intensity: i}))).length <= 24, 'no máximo 24 ícones');
// Posição exata: a amostra fina leva o ícone ao ponto mais intenso
const gridHeat = {type: 'heat', lat: 30, lon: 10, temp: 41, intensity: 6};
const box = locateGrid(gridHeat);
ok(box.length === 25 && box.some(p => p.lat === 30 && p.lon === 10) && Math.max(...box.map(p => Math.abs(p.lat - 30))) <= 4.4 + 1e-9,
    'amostra fina de 5×5 cobrindo a célula da grade (centro incluído)');
ok(locateURL(box).includes('current=weather_code,precipitation,temperature_2m,wind_gusts_10m,cape') && locateURL(box).length < 1200, 'pedido curto, 5 variáveis');
const peak = box.find(p => Math.abs(p.lat - 25.6) < .01 && Math.abs(p.lon - 14.4) < .01) ?? box[6];
const samples2 = box.map(p => ({...p, code: 0, precip: 0, gust: 20, cape: 0,
    temp: p === peak ? 47 : Math.hypot(p.lat - peak.lat, p.lon - peak.lon) < 3.2 ? 42 : 33}));
const located = locateEvent(gridHeat, samples2);
ok(located.located && !located.approx && located.lat === peak.lat && located.lon === peak.lon && located.temp === 47,
    `calor: ícone no ponto mais quente da amostra (${located.lat}, ${located.lon}; ${located.temp} °C), não no ponto da grade`);
ok(located.radius >= 2.2 && located.radius <= 5, `área atingida medida (${located.radius}°)`);
const parsedFine = parseLocate(JSON.stringify(box.map(() => ({current: {temperature_2m: 41.5, weather_code: 0, precipitation: 0, wind_gusts_10m: 20, cape: 0}}))), box);
ok(parsedFine.length === 25 && parsedFine[0].temp === 41.5 && parsedFine[0].lat === box[0].lat, 'leitura da amostra fina');
const lost = locateEvent(gridHeat, box.map(p => ({...p, code: 0, precip: 0, gust: 10, cape: 0, temp: 30})));
ok(lost.approx && lost.lat === 30 && lost.lon === 10, 'evento que sumiu na amostra: fica na grade, marcado como aproximado');
const storms = locateEvent({type: 'storm', lat: 0, lon: 20, gust: 30, intensity: 1},
    locateGrid({lat: 0, lon: 20}).map((p, i) => ({...p, code: i === 3 ? 96 : i === 7 ? 95 : 3, cape: i === 3 ? 1800 : 300, gust: 40, precip: 2, temp: 25})));
ok(storms.type === 'severe' && storms.hail, 'trovoada que, de perto, tem granizo vira tempestade severa');
ok(locateTargets([cyc, gridHeat, ...Array.from({length: 30}, (_, i) => ({type: 'storm', lat: i, lon: i, intensity: 1}))]).length === MAX_LOCATE &&
    !locateTargets([cyc]).length, `no máximo ${MAX_LOCATE} amostras finas por atualização; ciclones já têm a sua`);
const cycFine = cycloneFineGrid(cyc);
const sharper = refineCyclone(cyc, cycFine.map((p, i) => ({...p, pressure: i === 18 ? 951 : 965, wind: 160, gust: 200})));
ok(Math.abs(sharper.lat - cycFine[18].lat) < 1e-9 && sharper.pressure === 951 && sharper.wind === 160 && Math.abs(cycFine[1].lon - cycFine[0].lon - .6) < 1e-6,
    'ciclone: 2ª amostra a cada 0,6° acha o olho');
ok(eventsAt({lat: 0, lon: 0, code: 95, cape: 400, gust: 50, precip: 3, temp: 26})[0].type === 'storm', 'trovoada comum');
ok(/\n/.test(eventTooltip({...gridHeat, approx: true})) && !/\n/.test(eventTooltip(located)), 'posição aproximada avisada na dica');

ok(eventLabel(cyc) === 'Furacão: ventos de 150 km/h, rajadas de 190 km/h, pressão de 958 hPa', `rótulo: ${eventLabel(cyc)}`);
ok(/risco de rajadas fortes e tornados/.test(eventLabel(gridEvents(extreme).find(e => e.type === 'severe'))), 'tempestades severas citam o risco de tornados');
ok(eventsSummary([cyc, {type: 'severe'}, {type: 'severe'}, {type: 'heat'}]) === '1 furacão, 2 áreas de tempestades severas, calor extremo em 1 região',
    `resumo: ${eventsSummary([cyc, {type: 'severe'}, {type: 'severe'}, {type: 'heat'}])}`);

console.log(fails ? `\n${fails} falha(s)` : '\nclima: todos os testes passaram');
process.exit(fails ? 1 : 0);
