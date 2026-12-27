// Horário local dos países. Uso: node testes/fusos.test.mjs
import './traducao.mjs';
import fs from 'node:fs';
import {COUNTRY_TZ, MULTI_ZONE_CITY, zoneCandidates, describeDifference, shortDifference, clockSentence, parseZoneTab,
    homeZoneId, formatOffset, groupZones, zoneCity} from '../timezones.js';
import {useLanguage} from './traducao.mjs';
const BRASILIA = 'America/Sao_Paulo';
const data = JSON.parse(fs.readFileSync(new URL('../countries.json', import.meta.url)));
const all = [...data.polygons, ...data.markers];
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FALHA:', m); } else console.log('ok -', m); };
const valid = id => { try { new Intl.DateTimeFormat('en', {timeZone: id}); return true; } catch (_e) { return false; } };
const missing = all.filter(c => c.c !== 'AQ' && !zoneCandidates(c.c).some(valid)).map(c => c.c);
ok(!missing.length, `fuso válido para ${all.length - 1} países (todos menos a Antártida)${missing.length ? ': faltam ' + missing : ''}`);
ok(Object.keys(COUNTRY_TZ).every(code => all.some(c => c.c === code)), 'nenhum fuso para país inexistente');
ok(Object.keys(MULTI_ZONE_CITY).every(code => COUNTRY_TZ[code]), 'capitais citadas só para países com fuso');
// Diferença real num instante fixo (3 de nov. de 2026, 15:00 em Brasília = 18:00 UTC).
const at = Date.UTC(2026, 10, 3, 18, 0);
const offset = id => {
  const parts = new Intl.DateTimeFormat('en-US', {timeZone: id, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric'}).formatToParts(at);
  const v = k => +parts.find(p => p.type === k).value;
  return (Date.UTC(v('year'), v('month') - 1, v('day'), v('hour'), v('minute')) - at) / 60000;
};
const diff = code => offset(zoneCandidates(code).find(valid)) - offset(BRASILIA);
for (const [code, expected] of [['JP', 720], ['PT', 180], ['US', -120], ['IN', 510], ['NP', 525], ['AR', 0], ['BR', 0], ['NZ', 960], ['RU', 360]])
  ok(diff(code) === expected, `${code}: ${describeDifference(diff(code))}`);
ok(describeDifference(0) === 'mesmo horário que você' && describeDifference(-210) === '3 h 30 atrás de você' && describeDifference(45) === '45 min à sua frente', 'frases de diferença');
ok(shortDifference(720) === '+12 h' && shortDifference(-30) === '−30 min', 'diferença curta');
ok(clockSentence({time: '03:00', diff: 720, dayDiff: 1, city: null}) === 'Lá são 03:00 (amanhã), 12 h à sua frente.', 'frase do cartão (dia seguinte)');
ok(clockSentence({time: '13:00', diff: -120, dayDiff: 0, city: 'Washington'}) === 'Em Washington são 13:00, 2 h atrás de você.', 'frase do cartão (país com vários fusos)');
ok(clockSentence({time: '15:20', diff: 0, dayDiff: 0, city: null, home: true}) === 'Seu horário: 15:20.', 'seu país: sem comparar com ele mesmo');

// Outros idiomas
useLanguage('en');
ok(clockSentence({time: '3:00 AM', diff: 720, dayDiff: 1, city: 'Moscow'}) === 'In Moscow it is 3:00 AM (tomorrow), 12 h ahead of you.', 'inglês');
useLanguage('ru');
ok(clockSentence({time: '03:00', diff: 180, dayDiff: 0, city: 'Moscow'}) === 'В Москве сейчас 03:00, на 3 ч впереди вас.', 'russo (cidade no caso preposicional)');
useLanguage('de');
ok(clockSentence({time: '09:00', diff: -360, dayDiff: -1}) === 'Dort ist es 09:00 (gestern), 6 Std. hinter dir.', 'alemão');
useLanguage('pt');

// zone.tab: país do fuso, fusos do país e o fuso do usuário
const tab = parseZoneTab(fs.readFileSync('/usr/share/zoneinfo/zone.tab', 'utf8'));
ok(tab.countryOf.get('America/Sao_Paulo') === 'BR' && tab.countryOf.get('Europe/Berlin') === 'DE', 'zone.tab: país de cada fuso');
ok(tab.byCountry.get('US').length > 20 && tab.byCountry.get('PT').length === 3 && tab.byCountry.get('JP').length === 1, 'zone.tab: fusos de cada país');
const multi = parseZoneTab('# x\nAE,OM,RE\t+2518+05518\tAsia/Dubai\n');
ok(multi.byCountry.get('OM')?.[0].zone === 'Asia/Dubai' && multi.countryOf.get('Asia/Dubai') === 'AE', 'zone1970.tab: fuso compartilhado por vários países');
const us = tab.byCountry.get('US').map(z => z.zone);
ok(homeZoneId({chosen: 'America/Denver', system: 'America/New_York', country: 'US', zones: us}) === 'America/Denver', 'fuso escolhido vale');
ok(homeZoneId({chosen: '', system: 'America/Chicago', country: 'US', zones: us}) === 'America/Chicago', 'sem escolha: o do sistema, se for do país');
ok(homeZoneId({chosen: '', system: 'Europe/Lisbon', country: 'US', zones: us}) === 'America/New_York', 'sistema fora do país: a capital');
ok(homeZoneId({chosen: 'Mars/Base', system: 'Asia/Tokyo', country: null, zones: [], valid: id => id !== 'Mars/Base'}) === 'Asia/Tokyo', 'fuso inválido é ignorado');
ok(formatOffset(-180) === 'UTC−03:00' && formatOffset(330) === 'UTC+05:30' && formatOffset(0) === 'UTC', 'deslocamento UTC');
const fixed = {'America/New_York': -300, 'America/Detroit': -300, 'America/Chicago': -360, 'America/Denver': -420, 'America/Phoenix': -420};
const groups = groupZones(Object.keys(fixed).map(zone => ({zone})), z => fixed[z], ['America/Detroit']);
ok(groups.length === 3 && groups[0].zone === 'America/Denver' && groups[2].zone === 'America/Detroit' && groups[2].label === 'UTC−05:00 · Detroit, New York' && groups[1].label === 'UTC−06:00 · Chicago',
    'fusos agrupados pelo horário, com o preferido como representante');
ok(zoneCity('America/Argentina/Buenos_Aires') === 'Buenos Aires', 'nome da cidade do fuso');
console.log(fails ? `${fails} falha(s)` : 'fusos: todos os testes passaram');
process.exit(fails ? 1 : 0);
