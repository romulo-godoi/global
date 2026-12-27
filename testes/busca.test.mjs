// Busca de países pela barra no topo. Uso: node testes/busca.test.mjs
import fs from 'node:fs';
import {searchCountries, fold} from '../busca.js';
import {nameFor} from '../sources.js';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FALHA:', m); } else console.log('ok -', m); };
const data = JSON.parse(fs.readFileSync(new URL('../countries.json', import.meta.url)));
const all = [...data.polygons, ...data.markers];
const find = (q, lang = 'pt') => searchCountries(q, all, c => nameFor(c, lang)).map(r => r.country.c);

ok(fold('  São   Tomé! ') === 'sao tome', 'sem acentos, maiúsculas e pontuação');
ok(find('brasil')[0] === 'BR' && find('BRA')[0] === 'BR', 'nome e começo do nome');
ok(find('japao')[0] === 'JP' && find('Japão')[0] === 'JP', 'com ou sem acento');
ok(find('japan')[0] === 'JP' && find('日本')[0] === 'JP', 'nome em inglês e nome nativo');
ok(find('EUA')[0] === 'US' && find('estados')[0] === 'US', 'apelido (EUA) e começo do nome');
ok(find('coreia').slice(0, 2).sort().join() === 'KP,KR', 'as duas Coreias');
ok(find('norte').includes('KP') && find('norte').includes('MK'), 'palavra no meio do nome');
ok(find('de')[0] === 'DE', 'sigla ISO de duas letras');
ok(find('Deutsch', 'de')[0] === 'DE' && find('Deutschland', 'de')[0] === 'DE', 'em alemão');
ok(find('Герм', 'ru')[0] === 'DE', 'em russo');
ok(find('moscou')[0] === 'RU', 'capital leva ao país');
ok(find('').length === 0 && find('   ').length === 0 && find('zzzzqq').length === 0, 'vazio ou sem resultado');
ok(find('a').length <= 6 && !find('antar').includes('AQ'), 'no máximo 6 resultados, sem a Antártida');
const t0 = performance.now();
for (let i = 0; i < 100; i++) find('ma');
ok(performance.now() - t0 < 400, `rápida (100 buscas em ${Math.round(performance.now() - t0)} ms)`);

console.log(fails ? `\n${fails} falha(s)` : '\nbusca: todos os testes passaram');
process.exit(fails ? 1 : 0);
