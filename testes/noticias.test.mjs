import './traducao.mjs';
import fs from 'node:fs';
import {buildPlan, resolveHeadline, resolveWorld, resolveWorldInternational, WORLD_SOURCES, buildCountryMatcher, parseGdelt, flagEmoji, isLocalHost, scoreItems} from '../sources.js';
import {parseFeed, decodeEntities, safeLink, decodeBody} from '../rssParser.js';
const data = JSON.parse(fs.readFileSync(new URL('../countries.json', import.meta.url)));
const all = [...data.polygons, ...data.markers];
const C = code => all.find(c => c.c === code);
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FALHA:', m); } else console.log('ok -', m); };
const NOW = Date.parse('2026-11-01T15:00:00Z');
const rfc = h => new Date(NOW - h * 3600000).toUTCString();
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function google(items) {
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items.map(([t, src, h, host, n = 0]) =>
    `<item><title>${esc(t + ' - ' + src)}</title><link>https://news.google.com/rss/articles/CBMi${Math.random().toString(36).slice(2)}?oc=5</link><guid isPermaLink="false">x</guid><pubDate>${rfc(h)}</pubDate><description>${esc('<ol>' + '<li><a href="#">a</a></li>'.repeat(n) + '</ol>')}</description><source url="https://${host}">${esc(src)}</source></item>`).join('')}</channel></rss>`;
}
function bing(items) {
  return `<?xml version="1.0" encoding="utf-8" ?><rss version="2.0" xmlns:News="https://www.bing.com/news/search?q=x&amp;format=rss"><channel>${items.map(([t, src, h, url]) =>
    `<item><title>${esc(t)}</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;aid=&amp;tid=1&amp;url=${encodeURIComponent(url)}&amp;c=1&amp;mkt=en-us</link><description>d</description><pubDate>${new Date(NOW - h * 3600000).toUTCString()}</pubDate><News:Source>${esc(src)}</News:Source></item>`).join('')}</channel></rss>`;
}

// 1) parser
const feed = parseFeed(google([['Lula anuncia <plano> & metas', 'Folha de S.Paulo', 2, 'www1.folha.uol.com.br', 12]]));
ok(feed[0].title === 'Lula anuncia <plano> & metas', 'decodificação única de entidades: ' + feed[0].title);
ok(feed[0].source === 'Folha de S.Paulo' && feed[0].cluster === 12 && feed[0].host === 'www1.folha.uol.com.br', 'fonte, host e cobertura do Google');
ok(decodeEntities('&amp;lt;') === '&lt;', 'sem decodificação dupla');
const b = parseFeed(bing([['Mongolia parliament votes', 'Montsame', 3, 'https://www.montsame.mn/en/read/1']]));
ok(b[0].link === 'https://www.montsame.mn/en/read/1' && b[0].source === 'Montsame' && b[0].host === 'montsame.mn', 'Bing: link real extraído do redirecionamento');
ok(safeLink('javascript:alert(1)') === '' && safeLink('http://exemplo.com.br/a') === 'https://exemplo.com.br/a', 'links inseguros descartados');
const g = parseGdelt(JSON.stringify({articles: [{url: 'https://ikon.mn/n/1', title: 'Улаанбаатар хотод', seendate: '20261101T120000Z', domain: 'ikon.mn', language: 'Mongolian', sourcecountry: 'Mongolia'}]}));
ok(g.length === 1 && g[0].date === Date.parse('2026-11-01T12:00:00Z'), 'GDELT: data e campos');
ok(flagEmoji('BR') === '🇧🇷' && flagEmoji('XS') === '', 'bandeiras');
ok(isLocalHost('bbc.co.uk', C('GB')) && isLocalHost('folha.uol.com.br', C('BR')) && !isLocalHost('cnn.com', C('BR')), 'domínios nacionais');

// 2) plano para todos os países
let stagesTotal = 0;
for (const c of all) for (const lang of ['pt', 'en']) {
  const plan = buildPlan(c, {lang});
  stagesTotal += plan.length;
  if (!plan.every(s => /^https:\/\//.test(s.url) && s.via && s.weight > 0)) { fails++; console.log('plano inválido', c.c, lang); }
  if (plan.some(s => s.url.includes('undefined'))) { fails++; console.log('undefined na URL', c.c, lang, plan.map(s => s.url)); }
}
ok(true, `planos válidos para ${all.length} países × 2 idiomas (média ${(stagesTotal / all.length / 2).toFixed(1)} etapas)`);
ok(buildPlan(C('BR'), {lang: 'pt'})[0].id === 'edition', 'Brasil em pt: edição nacional primeiro');
ok(buildPlan(C('DE'), {lang: 'pt'})[0].id === 'native-edition', 'Alemanha em pt: edição alemã (traduzida)');
ok(buildPlan(C('US'), {lang: 'en'})[0].id === 'edition', 'EUA em en: edição nacional');
ok(!buildPlan(C('MN'), {lang: 'pt', bing: false, gdelt: false}).some(s => /bing|gdelt/.test(s.id)), 'fontes desativadas respeitadas');

const translator = async (texts, from, to) => texts.map(t => `[${from}→${to}] ${t}`);
async function run(code, lang, responder, extra = {}) {
  const log = [];
  const res = await resolveHeadline(C(code), {lang, now: NOW, ...extra}, {
    fetch: async stage => { log.push(stage.id); return responder(stage); },
    translate: translator, progress: () => {},
  });
  return {res, log};
}
// 3) Brasil: edição nacional + editoria Nacional, consultadas juntas
{
  const {res, log} = await run('BR', 'pt', s => s.id === 'edition' ? google([['Governo anuncia pacote', 'g1', 3, 'g1.globo.com', 20], ['Outro fato', 'UOL', 1, 'uol.com.br', 3], ['Mais um', 'Estadão', 5, 'estadao.com.br']])
    : s.id === 'nation' ? google([['Governo anuncia pacote fiscal', 'Folha', 2, 'folha.uol.com.br', 8]]) : '');
  ok(log.sort().join() === 'edition,nation,press' && res.kind === 'top' && !res.original, `Brasil: 3 consultas em paralelo (edição, Nacional, imprensa), manchete "${res.title}"`);
  ok(res.extras.length === 2, 'Brasil: outras manchetes');
}
// O caso real que motivou a 2.7: o 1º item da edição era a escalação do Vasco.
{
  const {res} = await run('BR', 'pt', s => {
    if (s.id === 'edition') return google([
      ['Escalação do Vasco: Pedro Emanuel define time com Piton e Adson para semifinal da Copa do Brasil', 'ge', 1, 'ge.globo.com', 2],
      ['Entenda por que Flávio Bolsonaro não é foragido nem exilado', 'Poder360', 8, 'poder360.com.br', 3],
      ['Câmara aprova novo marco do ensino médio em votação simbólica', 'g1', 3, 'g1.globo.com', 6],
      ['Mega-Sena acumula e prêmio vai a R$ 50 milhões', 'g1', 2, 'g1.globo.com']]);
    if (s.id === 'nation') return google([
      ['Câmara aprova marco do ensino médio; texto vai ao Senado', 'Folha de S.Paulo', 2, 'folha.uol.com.br', 7],
      ['Ensino médio: Câmara aprova novo marco em votação simbólica', 'Estadão', 3, 'estadao.com.br', 5],
      ['Entenda por que Flávio Bolsonaro não é foragido', 'CNN Brasil', 9, 'cnnbrasil.com.br']]);
    return '';
  });
  ok(/ensino médio/i.test(res.title) && res.outlets >= 3, `Brasil: manchete do dia é a história com mais destaque e cobertura, não a escalação do Vasco ("${res.title}", ${res.outlets} veículos)`);
  ok(!res.extras.some(e => /Mega-Sena|Vasco/.test(e.title)) || res.extras.findIndex(e => /Vasco/.test(e.title)) > 0, 'esporte e loteria ficam atrás das notícias de interesse geral');
}
{
  // Um grande evento esportivo ainda pode ser a manchete, se o consenso for enorme.
  const big = Array.from({length: 4}, (_, i) => [`Brasil vence a Argentina e conquista a Copa do Mundo ${['no Catar', 'em final histórica', 'nos pênaltis', 'e faz festa'][i]}`, `V${i}`, 1 + i, `v${i}.com.br`, 10]);
  const {res} = await run('BR', 'pt', s => s.id === 'edition' ? google([...big.slice(0, 2), ['Câmara vota projeto', 'g1', 3, 'g1.globo.com', 1]])
    : s.id === 'nation' ? google(big.slice(2)) : '');
  ok(/Copa do Mundo/.test(res.title), 'evento esportivo com consenso enorme ainda vence');
}
// 4) Alemanha em pt: edição alemã traduzida
{
  const {res, log} = await run('DE', 'pt', s => s.id === 'native-edition' ? google([['Bundestag beschließt Haushalt', 'Tagesschau', 4, 'tagesschau.de', 30]]) : '');
  ok(log[0] === 'native-edition' && res.original === 'Bundestag beschließt Haushalt' && res.title.startsWith('[de→pt]'), `Alemanha: traduzida "${res.title}"`);
}
// 5) Mongólia: buscas fracas, imprensa local no Bing
{
  const {res, log} = await run('MN', 'pt', s => {
    if (s.id === 'search') return google([['Jogador nascido na Ásia brilha', 'Lance', 3, 'lance.com.br']]);
    if (s.id === 'bing-native') return bing([['Улсын Их Хурал төсөв баталлаа', 'Montsame', 2, 'https://montsame.mn/mn/read/1'], ['Улсын Их Хурал төсвийг баталжээ', 'Ikon', 3, 'https://ikon.mn/n/2'], ['Монгол Улсын эдийн засаг', 'Gogo', 5, 'https://gogo.mn/r/3']]);
    return '';
  });
  ok(res.host.endsWith('.mn') && res.original && log.includes('bing-native'), `Mongólia: imprensa local (${res.host}) após ${log.join(' → ')}`);
}
// 6) tudo falha → erro de conexão
try { await run('MN', 'pt', () => { throw new Error('HTTP 503'); }); ok(false, 'deveria falhar'); }
catch (e) { ok(!e.offline && e.kind === 'server' && e.details.length > 3, 'HTTP 503 em todas as fontes: "fontes indisponíveis", não "sem conexão"'); }
// 7) só notícias antigas → últimos 7 dias
{
  const {res, log} = await run('TV', 'pt', s => s.id === 'week' ? google([['Tuvalu e a elevação do mar', 'BBC', 90, 'bbc.co.uk']]) : google([]), {bing: false, gdelt: false});
  ok(log.at(-1) === 'week' && res.title.includes('Tuvalu'), `Tuvalu: recorre aos 7 dias (${log.join(' → ')})`);
}
// 8) consenso: notícia repetida por vários veículos vence a primeira da lista
{
  const {res} = await run('AO', 'pt', s => s.id === 'search' ? google([
    ['Angola recebe festival de música', 'Blog X', 1, 'blogx.com'],
    ['Angola aprova Orçamento Geral do Estado para 2027', 'Jornal de Angola', 4, 'jornaldeangola.ao'],
    ['Parlamento de Angola aprova Orçamento Geral do Estado', 'RTP', 5, 'rtp.pt'],
    ['Orçamento Geral do Estado de Angola é aprovado', 'Lusa', 6, 'lusa.pt']]) : '');
  ok(/Orçamento/.test(res.title) && res.local, `Angola: consenso + imprensa local → "${res.title}"`);
}
// 9) sem tradução quando desativada
{
  const {res} = await run('JP', 'pt', s => s.id === 'native-edition' ? google([['首相が会見', 'NHK', 2, 'nhk.or.jp']]) : '', {translate: false});
  ok(!res.original && res.title === '首相が会見', 'Japão sem tradução: título original');
}

// ===== Critérios de aceite da auditoria externa =====
const fail = (kind, msg) => { const e = new Error(msg); e.kind = kind; return e; };
// F06: nada com mais de 7 dias; notícia de 35 h não encerra a busca
try {
  await run('MN', 'pt', s => s.id === 'search' ? google([['Mongólia em notícia antiga', 'X', 24 * 30, 'x.mn']]) : google([]));
  ok(false, 'F06: notícia de 30 dias não pode ser aceita');
} catch (e) { ok(e.kind === 'empty', 'F06: notícia de 30 dias recusada → "nenhuma notícia" (' + e.kind + ')'); }
{
  const {res, log} = await run('BR', 'pt', s => s.id === 'edition' ? google([['Notícia de ontem', 'g1', 35, 'g1.globo.com', 9]])
    : s.id === 'search' ? google([['Brasil aprova reforma hoje', 'Folha', 1, 'folha.uol.com.br'], ['Brasil aprova reforma, diz governo', 'UOL', 2, 'uol.com.br']]) : '');
  ok(log.length > 1 && /hoje/.test(res.title), `F06: edição com notícia de 35 h não encerra a busca (${log.join(' → ')}) → "${res.title}"`);
}
{
  const {res} = await run('TV', 'pt', s => s.id === 'week' ? google([['Tuvalu: 6 dias', 'BBC', 6 * 24, 'bbc.co.uk'], ['Tuvalu: 10 dias', 'BBC', 240, 'bbc.co.uk']]) : google([]), {bing: false, gdelt: false});
  ok(res.title === 'Tuvalu: 6 dias', 'F06: reserva de 7 dias aceita 6 dias e descarta 10 dias');
}
{
  const xml = google([['Sem data', 'X', 1, 'x.br']]).replace(/<pubDate>[^<]*<\/pubDate>/, '');
  const {res, log} = await run('BR', 'pt', s => s.id === 'edition' ? xml : s.id === 'search' ? google([['Brasil hoje', 'Folha', 2, 'folha.uol.com.br']]) : '');
  ok(log.length > 1 && res.title === 'Brasil hoje', 'F06: item sem data não encerra a busca nem vence notícia datada');
}
// F07: prazo total com fontes lentas (as de cada fase rodam em paralelo)
{
  let clock = 0, calls = 0;
  try {
    await resolveHeadline(C('JP'), {lang: 'pt', now: NOW, budgetMs: 35000}, {
      now: () => clock,
      fetch: async (stage, remaining) => {
        const start = clock;
        calls++;
        await Promise.resolve();
        clock = Math.max(clock, start + Math.min(12000, remaining));
        throw fail('timeout', 'tempo esgotado');
      },
    });
    ok(false, 'F07');
  } catch (e) { ok(clock <= 35000 && e.kind === 'timeout', `F07: prazo respeitado (${calls} consultas em 3 fases, ${clock / 1000}s lógicos de 35 s) → ${e.kind}`); }
}
// F04: cancelar durante a tradução não devolve sucesso
{
  let cancelled = false;
  const out = await resolveHeadline(C('DE'), {lang: 'pt', now: NOW}, {
    cancelled: () => cancelled,
    fetch: async s => s.id === 'native-edition' ? google([['Bundestag beschließt Haushalt', 'Tagesschau', 4, 'tagesschau.de']]) : '',
    translate: async () => { cancelled = true; throw new Error('cancelado'); },
  });
  ok(out === null, 'F04: cancelamento na tradução → nenhum resultado');
  const ok2 = await resolveHeadline(C('DE'), {lang: 'pt', now: NOW}, {
    fetch: async s => s.id === 'native-edition' ? google([['Bundestag beschließt Haushalt', 'Tagesschau', 4, 'tagesschau.de']]) : '',
    translate: async () => { throw new Error('HTTP 500'); },
  });
  ok(ok2?.title === 'Bundestag beschließt Haushalt', 'F04: falha comum do tradutor mantém o original');
}
// F11: categorias de erro
for (const [kind, expected, label] of [['rate', 'rate', 'HTTP 429'], ['network', 'offline', 'sem rede'], ['server', 'server', 'HTTP 500']]) {
  try { await run('MN', 'pt', () => { throw fail(kind, label); }); ok(false, 'F11'); }
  catch (e) { ok(e.kind === expected && e.offline === (expected === 'offline'), `F11: ${label} → ${e.kind} ("${e.message}")`); }
}
try { await run('MN', 'pt', s => { if (s.id === 'search') return google([]); throw fail('network', 'x'); }); }
catch (e) { ok(e.kind === 'empty' && !e.offline, 'F11: uma fonte respondeu vazia → "nenhuma notícia", não "sem conexão"'); }
// F12: duplicatas não viram consenso
{
  const dup = Array.from({length: 6}, () => ['Mongolia aprova orçamento', 'Montsame', 2, 'montsame.mn']);
  const xml = google(dup).replace(/articles\/CBMi[a-z0-9]+/g, 'articles/MESMA');
  const ranked = scoreItems(parseFeed(xml), {id: 'search', type: 'search', weight: 1.3, lang: 'pt', via: 'x'}, C('MN'), NOW);
  ok(ranked.length === 1 && ranked[0].consensus === 0, `F12: 6 cópias da mesma URL → 1 item, consenso ${ranked[0]?.consensus}`);
  const sameOutlet = google([['Orçamento aprovado no parlamento', 'Montsame', 2, 'montsame.mn'], ['Parlamento: orçamento aprovado', 'Montsame', 3, 'montsame.mn'], ['Orçamento do parlamento aprovado hoje', 'Montsame', 4, 'montsame.mn']]);
  const r2 = scoreItems(parseFeed(sameOutlet), {id: 'search', type: 'search', weight: 1.3, lang: 'pt', via: 'x'}, C('MN'), NOW);
  ok(r2.every(i => i.consensus === 0), 'F12: várias matérias do MESMO veículo não contam como consenso');
  const indep = google([['Orçamento aprovado no parlamento', 'Montsame', 2, 'montsame.mn'], ['Parlamento: orçamento aprovado', 'Ikon', 3, 'ikon.mn'], ['Orçamento do parlamento aprovado hoje', 'Gogo', 4, 'gogo.mn']]);
  const r3 = scoreItems(parseFeed(indep), {id: 'search', type: 'search', weight: 1.3, lang: 'pt', via: 'x'}, C('MN'), NOW);
  ok(r3[0].consensus === 2, 'F12: três veículos diferentes → consenso 2');
}

// ===== Manchetes do mundo =====
{
  const match = buildCountryMatcher(all);
  const cases = [
    ['Israel e Hamas negociam cessar-fogo em Gaza', 'IL'], ['Kremlin diz que conversas com EUA avançam', 'RU'],
    ['Coreia do Norte lança míssil sobre o Japão', 'KP'], ['Brasileiros enfrentam calor recorde', 'BR'],
    ['Sul-americanos discutem clima em cúpula', null], ['Ukraine says Russian drones hit Kyiv', 'UA'],
    ['US Fed holds rates steady', 'US'], ['Chuvas no Peru deixam mortos', 'PE'], ['Banco Central Europeu mantém juros', null],
    ['Terremoto atinge o leste da Indonésia', 'ID'], ['Primeiro-ministro britânico convoca eleições', 'GB'],
  ];
  const wrong = cases.filter(([t, c]) => match(t) !== c);
  ok(!wrong.length, `país de cada manchete: ${cases.length - wrong.length}/${cases.length}` + (wrong.length ? ' erros: ' + wrong.map(w => `${w[0]}→${match(w[0])}`).join('; ') : ''));
  const titles = ['Israel retoma negociações em Gaza', 'Ucrânia sofre ataque com drones', 'Japão escolhe premiê',
    'Chile aprova reforma previdenciária', 'Quênia enfrenta seca histórica', 'Índia lança missão lunar',
    'Canadá amplia cotas de imigração', 'Alemanha reduz tarifas de energia', 'França debate orçamento',
    'México emite alerta de furacão', 'Argentina corta subsídios', 'Egito inaugura museu', 'Turquia sedia cúpula do clima',
    'Peru decreta emergência por chuvas'];
  const items = titles.map((t, i) => [t, `Fonte${i}`, 1 + i, `f${i}.com`, i === 9 ? 20 : 0]);
  items.push(['Notícia velha de três dias sobre Cuba', 'X', 72, 'x.com']);
  items.splice(3, 0, ['Israel retoma negociações em Gaza com mediação', 'Outra', 2, 'outra.com']); // repetida
  const world = await resolveWorld(match, {lang: 'pt', now: NOW}, {fetch: async s => s.id === 'world' ? google(items) : ''});
  ok(world.items.length === 10, `10 manchetes do mundo (${world.items.length})`);
  ok(!world.items.some(i => /velha/.test(i.title)), 'notícia de 3 dias fica fora');
  ok(world.items.filter(i => /Israel retoma/.test(i.title)).length === 1, 'repetições removidas');
  ok(world.items.findIndex(i => i.title.includes('México')) < 3, 'cobertura grande (20 veículos) sobe no ranking');
  ok(world.items.every(i => i.country), 'cada manchete tem país detectado');
  // fallback em inglês, traduzido, quando a edição em português falha
  const en = await resolveWorld(match, {lang: 'pt', now: NOW}, {
    fetch: async s => { if (s.id === 'world') throw fail('server', 'HTTP 503'); return s.id === 'world-en' ? google([['Japan elects new prime minister', 'NHK', 1, 'nhk.or.jp']]) : ''; },
    translate: async texts => texts.map(t => `PT: ${t}`),
  });
  ok(en.items[0].title === 'PT: Japan elects new prime minister' && en.items[0].country === 'JP' && en.items[0].original, 'reserva em inglês traduzida, com país');
}

// ===== Manchetes do mundo: perspectiva internacional (várias fontes) =====
{
  const match = buildCountryMatcher(all);
  const A = ['Gaza ceasefire talks resume in Doha as mediators push for deal', 'Ceasefire talks on Gaza resume in Doha',
    'Mediators restart Gaza ceasefire talks in Doha', 'Gaza truce talks resume in Doha, officials say',
    'Doha hosts new round of Gaza ceasefire talks', 'Gaza ceasefire negotiations resume in Doha'];
  const C = ['Strong earthquake hits eastern Indonesia, no tsunami warning', 'Earthquake of magnitude 6.1 strikes eastern Indonesia',
    'Indonesia: powerful earthquake shakes eastern islands', 'Eastern Indonesia earthquake: no tsunami threat'];
  const fillers = ['Museum reopens after decade of restoration', 'Climbers reach summit in record time', 'Rare orchid found in mountain valley',
    'Chess prodigy wins junior title', 'Festival of lanterns draws crowds', 'Train line extension opens to commuters',
    'Scientists map deep ocean trench', 'Old lighthouse becomes hotel', 'Marathon runners brave heatwave', 'Library digitises ancient maps',
    'Bridge repairs finished ahead of schedule', 'Football club unveils new stadium design', 'Coral reef shows signs of recovery'];
  const filler = i => [fillers[i % fillers.length], 'X', 3, 'x.com'];
  const feeds = {
    aj: [[A[0], 'Al Jazeera', 1, 'aljazeera.com'], filler(1)],
    bbc: [filler(2), filler(3), [A[1], 'BBC', 2, 'bbc.co.uk']],
    dw: [filler(4), [A[2], 'DW', 3, 'dw.com']],
    'g-us': [['Brazil Senate approves sweeping tax reform', 'Reuters', 1, 'reuters.com', 12], [A[3], 'AP', 2, 'apnews.com', 9],
      ['US Senate passes budget bill', 'CNN', 1, 'cnn.com'], ['US Fed holds interest rates', 'CNBC', 2, 'cnbc.com'],
      ['US storms leave thousands without power', 'ABC', 2, 'abc.com'], ['US jobs report beats expectations', 'WSJ', 3, 'wsj.com']],
    'g-in': [filler(5), filler(6), filler(7), filler(8), [A[4], 'NDTV', 4, 'ndtv.com']],
    npr: [filler(9), [A[5], 'NPR', 5, 'npr.org'], ['Senate passes budget bill in late vote, US lawmakers say', 'NPR', 2, 'npr.org'],
      ['US Fed holds rates steady again', 'NPR', 2, 'npr.org'], ['Storms in US leave thousands without power', 'NPR', 3, 'npr.org'],
      ['US jobs report surprises economists', 'NPR', 3, 'npr.org']],
    scmp: [[C[0], 'SCMP', 1, 'scmp.com'], [C[0], 'SCMP', 1, 'scmp.com']], // repetida
    hindu: [filler(10), filler(11), [C[1], 'The Hindu', 2, 'thehindu.com']],
    'g-au': [filler(12), [C[2], 'ABC', 2, 'abc.net.au']],
    'g-sg': [[C[3], 'CNA', 1, 'channelnewsasia.com']],
    merco: [['Argentina and Uruguay sign river agreement', 'MercoPress', 2, 'en.mercopress.com']],
  };
  const io = {fetch: async st => { if (!feeds[st.id]) throw fail('server', 'HTTP 503'); return google(feeds[st.id]); },
    translate: async texts => texts.map(t => `PT: ${t}`)};
  const res = await resolveWorldInternational(match, {lang: 'pt', now: NOW}, io);
  const pos = re => res.items.findIndex(i => re.test(i.original ?? ''));
  ok(pos(/Gaza|Doha/) === 0, `história citada por 6 fontes em 4 regiões fica em 1º (${res.items[0].voices} fontes, ${res.items[0].regions.length} regiões)`);
  ok(res.items.filter(i => /Gaza|Doha/.test(i.original)).length === 1, 'as 6 versões da mesma história viram 1 item');
  ok(pos(/Indonesia/) === 1 && res.items[1].country === 'ID', 'terremoto (4 fontes, Ásia e Oceania) em 2º, país Indonésia');
  ok(pos(/Brazil Senate/) > pos(/Indonesia/), `manchete de uma fonte só (Brasil, mesmo no topo de uma edição) não supera as de consenso (posição ${pos(/Brazil Senate/) + 1})`);
  ok(res.items.filter(i => i.country === 'US').length <= 3, `no máximo 3 histórias sobre o mesmo país (EUA: ${res.items.filter(i => i.country === 'US').length})`);
  ok(res.items[0].title.startsWith('PT: ') && res.items[0].original && res.items[0].country === 'PS', 'traduzida para o português, país detectado no título original');
  const balanced = WORLD_SOURCES.filter(src => src.tier <= 2).length;
  ok(res.sourceCount === 11 && res.failed === balanced - 11, `fontes que falham não votam (${res.sourceCount} responderam, ${res.failed} de ${balanced} falharam)`);
  const sep = await resolveWorldInternational(match, {lang: 'en', now: NOW}, {fetch: async st => {
    const sets = {aj: [['Israel strikes Lebanon border towns', 'AJ', 1, 'aljazeera.com'], ['Trump meets Xi for trade talks', 'AJ', 1, 'aljazeera.com']],
      bbc: [['Israel strikes Gaza city overnight', 'BBC', 1, 'bbc.co.uk'], ['Trump signs order on immigration', 'BBC', 1, 'bbc.co.uk']]};
    if (!sets[st.id]) throw fail('server', 'x');
    return google(sets[st.id]);
  }});
  ok(sep.items.length === 4, `histórias parecidas mas diferentes não se juntam (Líbano × Gaza, dois assuntos de Trump): ${sep.items.length} itens`);
  // Quase tudo fora do ar: completa com a edição Mundo do Google no idioma do usuário.
  const fb = await resolveWorld(match, {lang: 'pt', now: NOW}, {
    fetch: async st => { if (st.id === 'world') return google([['Notícia de reserva sobre o Japão', 'g1', 1, 'g1.globo.com']]); throw fail('network', 'x'); },
  });
  ok(fb.items[0].title === 'Notícia de reserva sobre o Japão', 'sem fontes internacionais: reserva na edição Mundo');
  const br = await resolveWorld(match, {lang: 'pt', home: 'BR', now: NOW, perspective: 'national'}, {
    fetch: async st => st.id === 'world' ? google([['Argentina anuncia novas medidas econômicas', 'g1', 1, 'g1.globo.com']]) : '',
  });
  ok(br.items[0].country === 'AR', 'perspectiva nacional (Google Notícias do seu país)');
}
// Codificação: feeds que não são UTF-8 (ISO-8859-1, windows-1251…) são lidos pela
// codificação declarada; UTF-8 válido nunca muda, mesmo com cabeçalho errado do servidor.
{
    const bytesOf = (text, table) => Uint8Array.from([...text].map(ch => table(ch)));
    const latin = ch => ch.charCodeAt(0);
    const cp1251 = ch => { const c = ch.charCodeAt(0); return c >= 0x410 && c <= 0x44f ? c - 0x410 + 0xc0 : c; };
    const xml = enc => `<?xml version="1.0"${enc ? ` encoding="${enc}"` : ''}?><rss><channel><item><title>Câmara aprova orçamento; inflação recua</title><link>https://ex.com/a</link></item></channel></rss>`;
    const titleOf = text => parseFeed(text)[0]?.title;
    const want = 'Câmara aprova orçamento; inflação recua';
    ok(titleOf(decodeBody(new TextEncoder().encode(xml('UTF-8')), 'application/rss+xml; charset=utf-8')) === want, 'codificação: UTF-8 continua igual');
    ok(titleOf(decodeBody(bytesOf(xml('ISO-8859-1'), latin), 'text/xml')) === want, 'codificação: ISO-8859-1 declarado no XML (acentos certos, sem "�")');
    ok(titleOf(decodeBody(bytesOf(xml(''), latin), 'text/xml; charset=ISO-8859-1')) === want, 'codificação: ISO-8859-1 só no cabeçalho HTTP');
    ok(titleOf(decodeBody(new TextEncoder().encode(xml('')), 'text/xml; charset=ISO-8859-1')) === want, 'codificação: UTF-8 válido com cabeçalho errado não é estragado');
    const ru = '<?xml version="1.0" encoding="windows-1251"?><rss><channel><item><title>Правительство утвердило бюджет</title><link>https://ex.ru/a</link></item></channel></rss>';
    ok(titleOf(decodeBody(bytesOf(ru, cp1251))) === 'Правительство утвердило бюджет', 'codificação: windows-1251 (russo)');
    ok(decodeBody(Uint8Array.from([0x41, 0xe7, 0x42]), 'text/plain; charset=x-inexistente') === 'A\ufffdB', 'codificação desconhecida: fica como antes, sem erro');
    ok(decodeBody(new Uint8Array(), '') === '', 'codificação: corpo vazio');
}
console.log(fails ? `\n${fails} falha(s)` : '\nnotícias: todos os testes passaram');
process.exit(fails ? 1 : 0);
