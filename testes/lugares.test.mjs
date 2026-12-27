// Nomes de país ambíguos (Geórgia × estado americano, Sudão × Sudão do Sul…) e o país
// das manchetes do mundo. Uso: node testes/lugares.test.mjs
import fs from 'node:fs';
import './traducao.mjs';
import {buildCountryMatcher, buildPlan, clashVerdict, mentionScore, maskClashes, rankCountryStories,
    rankWorldStories, searchQuery, termTester, normalize} from '../sources.js';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FALHA:', m); } else console.log('ok -', m); };
const data = JSON.parse(fs.readFileSync(new URL('../countries.json', import.meta.url)));
const all = [...data.polygons, ...data.markers];
const byCode = new Map(all.map(c => [c.c, c]));
const GE = byCode.get('GE');

// Geórgia: as manchetes reais de uma busca por "Geórgia" em novembro de 2026
const us = [
    'Quem é Keisha Lance Bottoms, 1ª mulher negra eleita governadora nos EUA',
    'Geórgia elege 1ª mulher negra governadora nos EUA',
    'Geórgia, estado conservador, elege primeira mulher negra como governadora nos EUA',
    'Ataque a tiros deixa dois mortos e 35 feridos na Geórgia, e uma adolescente morre por disparo nos EUA',
    'Georgia Bulldogs beat Alabama in SEC thriller',
    'Kemp signs Georgia budget',
];
const ge = [
    'Protesters rally in Tbilisi against Georgian Dream government',
    'Geórgia: oposição denuncia fraude e convoca protestos em Tbilisi',
    'Kobakhidze says Georgia will keep EU path',
];
ok(us.every(t => clashVerdict('GE', t) === 'avoid'), 'Geórgia: manchetes do estado americano reconhecidas');
ok(ge.every(t => clashVerdict('GE', t) === 'sure'), 'Geórgia: manchetes do país confirmadas (Tbilisi, Sonho Georgiano, premiê)');
ok(clashVerdict('GE', 'Banco da Geórgia é símbolo do modernismo') === 'unknown' && clashVerdict('BR', 'x') === null, 'só o nome: dúvida; outros países: sem conflito');
const q = searchQuery(GE, 'pt');
ok(/"Geórgia" OR "Tbilisi"/.test(q) && /-EUA/.test(q) && /-Atlanta/.test(q), `busca da Geórgia com a capital e sem o estado: ${q}`);
const plan = buildPlan(GE, {lang: 'pt', home: 'BR'});
ok(plan.some(st => st.id === 'press' && /civil\.ge/.test(decodeURIComponent(st.url))), 'Geórgia: imprensa nacional (civil.ge…), buscada em inglês');
ok(plan.filter(st => st.type === 'search').every(st => /Tbilisi/.test(decodeURIComponent(st.url)) || st.id === 'bing-native'),
    'todas as buscas da Geórgia incluem Tbilisi');

const now = Date.UTC(2026, 10, 4, 12);
const item = (title, host, extra = {}) => ({title, link: `https://${host}/${encodeURIComponent(title.slice(0, 20))}`, source: host, host,
    date: now - 3600e3, lang: 'pt', ...extra});
const searchStage = {id: 'search', type: 'search', lang: 'pt', weight: 1.3, voice: .7};
const pressStage = {id: 'press', type: 'press', lang: 'auto', weight: 2.6, voice: 1.1, domains: ['civil.ge', 'interpressnews.ge']};
const results = [
    {stage: searchStage, items: [...us.slice(0, 4).map((t, i) => item(t, ['r7.com', 'poder360.com.br', 'tvtnews.com.br', 'oglobo.globo.com'][i])),
        item('Geórgia fará recontagem de votos para governadora', 'em.com.br'),
        item('Geórgia fará recontagem de votos após denúncias', 'terra.com.br'),
        item('Oposição da Geórgia convoca protestos em Tbilisi', 'g1.globo.com')]},
    {stage: pressStage, items: [item('Parliament passes foreign agents amendment', 'civil.ge', {lang: 'en'}),
        item('Parliament adopts amendment on foreign agents', 'interpressnews.ge', {lang: 'en'})]},
];
const stories = rankCountryStories(results, GE, {now});
const titles = stories.flatMap(s => s.members.map(m => m.title));
ok(!titles.some(t => /governadora|Bottoms|tiros/.test(t)), 'nenhuma manchete do estado americano entre as histórias da Geórgia');
ok(!titles.some(t => /recontagem/.test(t)), 'manchete duvidosa parecida com as descartadas também sai');
ok(/foreign agents|Tbilisi/.test(stories[0].rep.title), `a principal é do país: ${stories[0].rep.title}`);

// Palavra inteira e expressões de outro lugar
const NE = byCode.get('NE'), SD = byCode.get('SD'), IN = byCode.get('IN');
ok(mentionScore('Nigeria election results', NE) === 0 && mentionScore('Coup in Niger', NE) === 1, 'Níger não casa com Nigéria');
ok(mentionScore('Oil spill in the Niger Delta', NE) === 0, '"Niger Delta" é da Nigéria');
ok(mentionScore('Fighting in South Sudan', SD) === 0 && mentionScore('RSF advances in Sudan', SD) === 1, 'Sudão × Sudão do Sul');
ok(mentionScore('Indiana governor signs bill', IN) === 0, 'Indiana não é a Índia');
ok(maskClashes('SD', 'Sudan and South Sudan').trim() === 'sudan and', `máscara: "${maskClashes('SD', 'Sudan and South Sudan').trim()}"`);
const tester = termTester(['EUA', 'georgian*', 'Tbilisi']);
ok(tester('Visita aos EUA') && !tester('Visita aos eua') && tester('GEORGIAN parliament') && !tester('Tbilisis'), 'termos: siglas exatas, radicais e palavra inteira');

// País das manchetes do mundo
const match = buildCountryMatcher(all, ['pt']);
const cases = [
    ['Hurricane Melissa batters Kingston as Caribbean braces', 'JM'],
    ['Drone strike hits Kharkiv apartment block', 'UA'],
    ['RSF seizes El Fasher after 18-month siege', 'SD'],
    ['Floods kill dozens in Kerala', 'IN'],
    ['Protests spread across Tbilisi', 'GE'],
    ['Georgia governor race goes to recount', null],
    ['Trump threatens tariffs on Venezuela', 'VE'],
    ['Putin says talks are possible', 'RU'],
    ['Serviço de trens volta a funcionar após greve', null],
    ['Suicídio de jovem gera debate sobre redes', null],
    ['Earthquake strikes off Hokkaido', 'JP'],
    ['M23 rebels advance near Goma', 'CD'],
    ['Latino-americanos lideram ranking', null],
    ['Gaza ceasefire talks resume in Cairo', 'PS'],
    ['Michael Jordan buys team stake', null],
    ['Jordan reopens border crossing', 'JO'],
    ['Election in Guinea-Bissau postponed', 'GW'],
];
for (const [title, want] of cases) ok(match(title) === want, `${title} → ${match(title) ?? 'mundo'}`);

// Histórias sem lugar no título: o resumo decide
const src = id => ({id, name: id, region: id, weight: 1});
const feeds = [
    {source: src('a'), items: [{title: 'Ministers agree on new climate finance target at summit', link: 'https://a.example/1', source: 'A', date: now - 3600e3,
        summary: 'Delegates in Antalya, Turkey, agreed on Saturday to a new target.'}]},
    {source: src('b'), items: [{title: 'Climate summit ministers agree finance target', link: 'https://b.example/1', source: 'B', date: now - 7200e3,
        summary: 'The deal reached in Turkey after two weeks of talks.'}]},
];
const world = rankWorldStories(feeds, match, now);
ok(world[0]?.country === 'TR', `cúpula do clima: país pelo resumo (${world[0]?.country})`);
ok(normalize('Ação') === 'acao', 'normalização');

console.log(fails ? `\n${fails} falha(s)` : '\nlugares: todos os testes passaram');
process.exit(fails ? 1 : 0);
