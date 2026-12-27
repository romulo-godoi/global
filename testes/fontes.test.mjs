// Catálogo de fontes, imprensa nacional, suas fontes, profundidade e reservas.
// Uso: node testes/fontes.test.mjs
import './traducao.mjs';
import fs from 'node:fs';
import {WORLD_SOURCES, REGIONS, NATIONAL_PRESS, worldSources, pressFor, pressId, parseCustomSources, sourcesTag,
    siteSearch, validFeedUrl, isPressHost} from '../fontes.js';
import {buildPlan, resolveHeadline, resolveWorldInternational, buildCountryMatcher, fetchStage} from '../sources.js';
const data = JSON.parse(fs.readFileSync(new URL('../countries.json', import.meta.url)));
const all = [...data.polygons, ...data.markers];
const C = code => all.find(c => c.c === code);
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FALHA:', m); } else console.log('ok -', m); };
const NOW = Date.parse('2026-11-01T15:00:00Z');
const rfc = h => new Date(NOW - h * 3600000).toUTCString();
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const google = items => `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items.map(([t, src, h, host]) =>
    `<item><title>${esc(t + ' - ' + src)}</title><link>https://news.google.com/rss/articles/${Math.random().toString(36).slice(2)}</link><pubDate>${rfc(h)}</pubDate><source url="https://${host}">${esc(src)}</source></item>`).join('')}</channel></rss>`;
const fail = kind => Object.assign(new Error(kind), {kind});

// ---------- catálogo do mundo ----------
const ids = WORLD_SOURCES.map(s => s.id);
ok(new Set(ids).size === ids.length, `${ids.length} fontes do mundo, sem ids repetidos`);
ok(WORLD_SOURCES.every(s => /^https:\/\//.test(s.url) && (!s.alt || /^https:\/\//.test(s.alt)) && REGIONS.includes(s.region)), 'endereços https e regiões válidas');
for (const region of REGIONS) {
    const t1 = WORLD_SOURCES.filter(s => s.region === region && s.tier === 1).length;
    const t2 = WORLD_SOURCES.filter(s => s.region === region && s.tier <= 2).length;
    ok(t1 >= 1 && t2 >= 2, `${region}: ${t1} essencial(is), ${t2} na análise equilibrada`);
}
ok(WORLD_SOURCES.filter(s => s.weight === 1).every(s => s.alt), 'toda redação com RSS próprio tem reserva pela busca do Google');
const quick = worldSources({depth: 'quick'}).length, balanced = worldSources({}).length, thorough = worldSources({depth: 'thorough'}).length;
ok(quick < balanced && balanced < thorough && thorough === WORLD_SOURCES.length, `profundidade: ${quick} / ${balanced} / ${thorough} fontes`);
ok(!worldSources({disabled: new Set(['bbc'])}).some(s => s.id === 'bbc'), 'fonte desligada sai da lista');
ok(siteSearch(['a.com', 'b.com.br']).includes(encodeURIComponent('site:a.com OR site:b.com.br when:1d')), 'busca por veículos: site:a OR site:b');

// ---------- imprensa nacional ----------
const codes = Object.keys(NATIONAL_PRESS);
ok(codes.every(c => C(c)), `imprensa de ${codes.length} países, todos existentes no mapa`);
ok(Object.values(NATIONAL_PRESS).every(list => list.length >= 2 && list.every(([d, n]) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) && n)),
    'pelo menos 2 veículos por país, domínios válidos');
ok(isPressHost('www1.folha.uol.com.br', ['folha.uol.com.br']) && !isPressHost('cnn.com', ['folha.uol.com.br']), 'subdomínios reconhecidos');
const br = buildPlan(C('BR'), {lang: 'pt'}).find(s => s.id === 'press');
ok(br && br.phase === 1 && br.url.includes('gl=BR') && decodeURIComponent(br.url).includes('site:folha.uol.com.br'), `Brasil: imprensa nacional na fase 1 (${br?.via})`);
const off = new Set(NATIONAL_PRESS.BR.map(([d]) => pressId('BR', d)));
ok(!buildPlan(C('BR'), {lang: 'pt', disabled: off}).some(s => s.id === 'press'), 'todos os veículos desligados: sem a etapa');
ok(pressFor('BR', new Set([pressId('BR', 'uol.com.br')])).length === NATIONAL_PRESS.BR.length - 1, 'um veículo desligado');
const jp = buildPlan(C('JP'), {lang: 'pt'}).find(s => s.id === 'press');
ok(jp && jp.url.includes('hl=ja') && jp.lang === 'ja', 'Japão: imprensa buscada em japonês, na edição japonesa');
const ao = buildPlan(C('AO'), {lang: 'pt'}).find(s => s.id === 'press');
ok(ao && ao.phase === 1, 'Angola (sem edição do Google): imprensa nacional mesmo assim');

// ---------- suas fontes ----------
const custom = parseCustomSources(JSON.stringify([
    {url: 'https://exemplo.com.br/feed', name: 'Jornal Local', country: 'BR'},
    {url: 'https://exemplo.com.br/feed', name: 'Repetido', country: 'BR'},
    {url: 'http://inseguro.com/rss', name: 'Inseguro', country: 'BR'},
    {url: 'https://mundo.example.org/rss.xml', country: '@mundo'},
    {url: 'https://x.com/rss', country: 'Brasil'},
    'lixo',
]));
ok(custom.length === 2 && custom[0].name === 'Jornal Local' && custom[1].name === 'mundo.example.org', 'suas fontes: só https, país válido, sem repetir');
ok(parseCustomSources('{quebrado').length === 0 && validFeedUrl('https://a.bc/c') && !validFeedUrl('ftp://a.b'), 'texto inválido não quebra nada');
const withCustom = buildPlan(C('BR'), {lang: 'pt', custom});
ok(withCustom.some(s => s.type === 'feed' && s.url === 'https://exemplo.com.br/feed' && s.phase === 1), 'fonte sua entra no plano do país, na fase 1');
const ws = worldSources({custom});
ok(ws.some(s => s.custom && s.region === null), 'fonte sua do mundo vota, sem contar como região');
ok(sourcesTag({}) !== sourcesTag({custom}) && sourcesTag({}) !== sourcesTag({depth: 'thorough'}) && sourcesTag({}) === sourcesTag({}),
    'mudar as fontes muda a chave do cache');

// ---------- reservas e pausas ----------
{
    const calls = [];
    const io = {fetch: async st => { calls.push(st.id); if (st.id === 'bbc') throw fail('server'); return 'ok'; }};
    const t = await fetchStage(io, WORLD_SOURCES.find(s => s.id === 'bbc'), () => 9000);
    ok(t === 'ok' && calls.join() === 'bbc,bbc:alt', 'RSS fora do ar: usa a mesma redação pela busca do Google');
    calls.length = 0;
    await fetchStage({...io, paused: () => true}, WORLD_SOURCES.find(s => s.id === 'bbc'), () => 9000);
    ok(calls.join() === 'bbc:alt', 'RSS pausado: vai direto à reserva');
    let tried = 0;
    try { await fetchStage({fetch: async () => { tried++; throw fail('server'); }}, WORLD_SOURCES.find(s => s.id === 'reuters'), () => 9000); } catch (_) {}
    ok(tried === 1, 'fonte sem reserva: uma tentativa só');
}

// ---------- manchete do país: consenso da imprensa nacional ----------
async function run(responder, extra = {}) {
    const log = [];
    const res = await resolveHeadline(C('BR'), {lang: 'pt', now: NOW, ...extra}, {
        fetch: async stage => { log.push(stage.id); return responder(stage); }, progress: () => {}});
    return {res, log};
}
{
    const reform = [['Câmara aprova reforma tributária em segundo turno', 'Folha de S.Paulo', 2, 'folha.uol.com.br'],
        ['Reforma tributária é aprovada pela Câmara em segundo turno', 'Estadão', 3, 'estadao.com.br'],
        ['Câmara conclui votação da reforma tributária', 'O Globo', 2, 'oglobo.globo.com'],
        ['Deputados aprovam reforma tributária; texto vai ao Senado', 'Agência Brasil', 4, 'agenciabrasil.ebc.com.br']];
    const {res} = await run(s => s.id === 'edition' ? google([['Prefeito inaugura praça no centro de Curitiba', 'g1', 1, 'g1.globo.com'],
        ['Frente fria chega ao Sul', 'UOL', 2, 'uol.com.br']])
        : s.id === 'press' ? google(reform) : s.id === 'nation' ? google([['Frente fria chega ao Sul do país', 'g1', 3, 'g1.globo.com']]) : '');
    ok(/reforma tributária/i.test(res.title) && res.press >= 3, `vários veículos nacionais com a mesma história vencem o 1º item isolado da edição: "${res.title}" (${res.press} veículos)`);
    ok(res.consulted === 3 && res.links.length >= 3, `fontes consultadas (${res.consulted}) e links dos veículos (${res.links.length})`);
}
{
    // Profundidade: rápida não consulta a fase 2; completa consulta tudo de uma vez.
    const weak = s => s.id === 'edition' ? google([['Notícia isolada sobre o tempo', 'g1', 3, 'g1.globo.com']]) : '';
    const q = await run(weak, {depth: 'quick'});
    ok(!q.log.some(id => /search|bing|gdelt/.test(id)) && q.res, `rápida: só as fontes principais (${q.log.sort().join(', ')})`);
    const b = await run(weak);
    ok(b.log.includes('search') && b.log.includes('gdelt'), 'equilibrada: consenso fraco chama as outras fontes');
    const order = [];
    await resolveHeadline(C('BR'), {lang: 'pt', now: NOW, depth: 'thorough'}, {
        fetch: async st => { order.push(st.id); await new Promise(r => setTimeout(r, 5)); return st.id === 'edition' ? google([['Câmara aprova reforma tributária', 'g1', 1, 'g1.globo.com']]) : ''; },
        progress: p => order.push(`>${p.id}`)});
    ok(order[0] === '>fase-12' && order.includes('gdelt'), 'completa: fases 1 e 2 juntas, mesmo com consenso forte');
    const paused = await run(s => (s.id === 'edition' ? google([['Câmara aprova reforma tributária', 'g1', 1, 'g1.globo.com']]) : ''),
        {});
    ok(paused.log.includes('press'), 'imprensa consultada normalmente');
    const log = [];
    await resolveHeadline(C('BR'), {lang: 'pt', now: NOW}, {fetch: async st => { log.push(st.id); return st.id === 'edition' ? google([['Câmara aprova reforma', 'g1', 1, 'g1.globo.com']]) : ''; },
        paused: st => st.health === 'p:BR'});
    ok(!log.includes('press'), 'imprensa pausada (falhas seguidas, sem reserva): não é consultada');
}

// ---------- resultado progressivo ----------
{
    const strong = [['Câmara aprova reforma tributária em segundo turno', 'Folha de S.Paulo', 2, 'folha.uol.com.br'],
        ['Reforma tributária é aprovada pela Câmara em segundo turno', 'Estadão', 3, 'estadao.com.br'],
        ['Câmara aprova em segundo turno a reforma tributária', 'O Globo', 2, 'oglobo.globo.com']];
    const events = [], abandoned = [];
    const t0 = Date.now();
    const res = await resolveHeadline(C('BR'), {lang: 'pt', now: NOW, depth: 'thorough', graceMs: 150}, {
        fetch: async st => {
            if (st.id === 'gdelt' || st.id === 'bing') { await new Promise(r => setTimeout(r, 3000)); return ''; }
            events.push(`fetch:${st.id}`);
            if (st.id === 'press') return google(strong);
            if (st.id === 'edition') return google([['Câmara aprova reforma tributária', 'g1', 1, 'g1.globo.com']]);
            return '';
        },
        partial: r => events.push(`prévia:${r.title}`),
        abandon: stages => abandoned.push(...stages.map(st => st.id)),
    });
    const ms = Date.now() - t0;
    ok(ms < 1500, `completa com fontes lentas: resultado em ${ms} ms (sem esperar os 3 s do GDELT e do Bing)`);
    ok(events.some(e => e.startsWith('prévia:')) && /reforma tributária/i.test(res.title), 'prévia mostrada assim que as fontes principais concordam');
    ok(abandoned.includes('gdelt') && abandoned.includes('bing') && res.skipped >= 2, `fontes lentas abandonadas (${abandoned.join(', ')})`);
    let partials = 0;
    const weak = await resolveHeadline(C('BR'), {lang: 'pt', now: NOW, depth: 'thorough', graceMs: 150}, {
        fetch: async st => (st.id === 'gdelt' ? (await new Promise(r => setTimeout(r, 300)), '') :
            st.id === 'edition' ? google([['Notícia isolada sobre o tempo', 'g1', 3, 'g1.globo.com']]) : ''),
        partial: () => partials++,
    });
    ok(partials === 0 && weak.skipped === undefined, 'sem consenso nas principais: espera todas as fontes, sem prévia');
}

// ---------- top 10: retorno decrescente por região, assunto leve ----------
{
    const match = buildCountryMatcher(all);
    const na = ['Senate passes sweeping farm subsidy bill', 'Farm subsidy bill passes Senate', 'Senate approves farm subsidy package',
        'Sweeping farm subsidy bill clears Senate', 'Senate votes through farm subsidy bill'];
    const global = ['Cholera outbreak spreads across Sahel region', 'Sahel cholera outbreak spreads, WHO warns', 'WHO warns of spreading Sahel cholera outbreak'];
    const sport = ['Champions League final: Madrid beat Milan 2-1', 'Madrid beat Milan in Champions League final', 'Champions League final won by Madrid against Milan',
        'Madrid lift Champions League trophy after beating Milan', 'Milan lose Champions League final to Madrid'];
    const feeds = {
        npr: [[na[0], 'NPR', 1, 'npr.org']], nyt: [[na[1], 'NYT', 1, 'nytimes.com']], ap: [[na[2], 'AP', 1, 'apnews.com']],
        cbc: [[na[3], 'CBC', 1, 'cbc.ca']], 'g-us': [[na[4], 'Reuters', 1, 'reuters.com']],
        bbc: [[global[0], 'BBC', 2, 'bbc.co.uk'], [sport[0], 'BBC', 1, 'bbc.co.uk']], africanews: [[global[1], 'Africanews', 1, 'africanews.com'], [sport[1], 'Africanews', 2, 'africanews.com']],
        hindu: [[global[2], 'The Hindu', 2, 'thehindu.com'], [sport[2], 'The Hindu', 1, 'thehindu.com']],
    };
    const res = await resolveWorldInternational(match, {lang: 'en', now: NOW}, {fetch: async st => {
        if (!feeds[st.id]) throw fail('server');
        return google(feeds[st.id]);
    }});
    const pos = re => res.items.findIndex(i => re.test(i.title));
    ok(pos(/cholera/i) < pos(/farm subsidy/i), `3 fontes em 3 regiões superam 5 fontes de uma região só (cólera ${pos(/cholera/i) + 1}º, EUA ${pos(/farm subsidy/i) + 1}º)`);
    ok(pos(/cholera/i) < pos(/Champions/i), `final de futebol com o mesmo alcance (3 fontes, 3 regiões, mais destacada) perde pontos de assunto leve (${pos(/Champions/i) + 1}º)`);
    const farm = res.items.find(i => /farm subsidy/i.test(i.title));
    ok(farm.related.length === 4 && farm.related.every(r => r.title && r.source), `material para a IA: ${farm.related.length} outras versões, com o veículo de cada uma`);
    ok(res.items.filter(i => /farm subsidy/i.test(i.title)).length === 1 && res.items.find(i => /farm/i.test(i.title)).voices === 5, 'as 5 versões dos EUA viram 1 história com 5 vozes');
}

console.log(fails ? `\n${fails} falha(s)` : '\nfontes: todos os testes passaram');
process.exit(fails ? 1 : 0);
