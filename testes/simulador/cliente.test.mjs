// O cliente de rede de verdade (news.js) com um servidor de mentira: codificação dos feeds,
// idioma pedido aos servidores, pedidos repetidos e a espera curta pelas fontes lentas.
// Uso: node --import ./testes/simulador/loader.mjs testes/simulador/cliente.test.mjs
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {clock, advance, flush, soup, net} from './gi-core.mjs';
const dir = process.argv[2] ?? fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const errors = [];
console.error = (...a) => errors.push(a.map(x => x?.stack ?? String(x)).join(' '));
process.on('unhandledRejection', e => errors.push(`rejeição sem tratamento: ${e?.stack ?? e}`));
const {NewsClient} = await import(`${dir}/news.js`);
const data = JSON.parse(fs.readFileSync(`${dir}/countries.json`));
const BR = data.polygons.find(c => c.c === 'BR');
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log(`${c ? '  ok  ' : ' FALHA'}  ${m}`); };
const latin1 = s => Uint8Array.from([...s].map(c => c.charCodeAt(0)));
const item = (title, source, host, hoursAgo = 1) => `<item><title>${title} - ${source}</title><link>https://news.google.com/rss/articles/${encodeURIComponent(title)}</link><pubDate>${new Date(Date.now() - hoursAgo * 3600000).toUTCString()}</pubDate><source url="https://${host}">${source}</source></item>`;
const feed = items => `<?xml version="1.0" encoding="UTF-8"?><rss><channel>${items.join('')}</channel></rss>`;

console.log('\nA. Feed em ISO-8859-1 (ex.: jornal com RSS antigo)');
{
    soup.routes = [{test: u => u.includes('latin.example'), type: 'text/xml',
        body: latin1('<?xml version="1.0" encoding="ISO-8859-1"?><rss><channel><item><title>Câmara aprova orçamento; inflação recua em março</title><link>https://latin.example/a</link></item></channel></rss>')}];
    const client = new NewsClient({cacheDir: '/tmp/gv-sim-a'});
    const text = await client.fetchText('https://latin.example/rss', null, 5000);
    const title = /<title>(.*?)<\/title>/.exec(text)[1];
    ok(title === 'Câmara aprova orçamento; inflação recua em março', `título lido: "${title}"`);
    client.destroy();
}

console.log('\nB. Idioma pedido aos servidores (Accept-Language)');
{
    soup.routes = [{test: () => true, body: feed([])}];
    soup.requests.length = 0;
    const de = new NewsClient({cacheDir: '/tmp/gv-sim-b', lang: 'de'});
    await de.fetchText('https://x.example/rss', null, 5000);
    const pt = new NewsClient({cacheDir: '/tmp/gv-sim-b', lang: 'pt'});
    await pt.fetchText('https://x.example/rss', null, 5000);
    ok(soup.requests[0].reqHeaders['accept-language'].startsWith('de'), `usuário em alemão: "${soup.requests[0].reqHeaders['accept-language']}"`);
    ok(soup.requests[1].reqHeaders['accept-language'] === 'pt-BR,pt;q=0.9,en;q=0.8', `usuário em português: "${soup.requests[1].reqHeaders['accept-language']}"`);
    de.destroy(); pt.destroy();
}

console.log('\nC. Tempo do mesmo ponto pedido duas vezes ao mesmo tempo');
{
    soup.routes = [{test: u => u.includes('open-meteo'), type: 'application/json',
        body: JSON.stringify({current: {temperature_2m: 25, apparent_temperature: 26, weather_code: 1, cloud_cover: 20, precipitation: 0, wind_speed_10m: 10, is_day: 1},
            daily: {temperature_2m_max: [30], temperature_2m_min: [18], precipitation_probability_max: [10]}})}];
    soup.requests.length = 0;
    const client = new NewsClient({cacheDir: '/tmp/gv-sim-c'});
    const both = Promise.all([client.pointWeather(-15.8, -47.9), client.pointWeather(-15.8, -47.9)]);
    await advance(1000);
    const [a, b] = await both;
    ok(a.temp === 25 && b.temp === 25, 'as duas respostas chegam');
    ok(soup.requests.length === 1, `${soup.requests.length} pedido(s) à rede`);
    client.destroy();
}

console.log('\nD. Manchete de um país: fontes principais concordam, as lentas ganham um prazo curto');
for (const destroyEarly of [false, true]) {
    const same = [item('Congresso aprova reforma tributária em votação histórica', 'g1', 'g1.globo.com'), item('Senado discute orçamento de 2027', 'Folha', 'folha.uol.com.br', 2)];
    soup.routes = [
        {test: u => /news\.google\.com\/rss\?/.test(u), body: feed(same)},
        {test: u => u.includes('topic/NATION'), body: feed([item('Congresso aprova reforma tributária em votação histórica', 'Estadão', 'estadao.com.br'), ...same.slice(1)])},
        {test: u => u.includes('site%3A'), body: feed([item('Congresso aprova reforma tributária em votação histórica', 'O Globo', 'oglobo.globo.com')])},
        {test: () => true, never: true},
    ];
    soup.requests.length = 0;
    const client = new NewsClient({cacheDir: `/tmp/gv-sim-d${destroyEarly ? 2 : 1}`, lang: 'pt'});
    let partial = null, result = null, failure = null;
    client.load(BR, {lang: 'pt', depth: 'thorough', translate: false}, {onPartial: r => { partial = r; }}).then(r => { result = r; }, e => { failure = e; });
    await advance(600);
    ok(!!partial && !result, 'prévia mostrada enquanto as fontes lentas ainda são esperadas');
    if (destroyEarly) {
        client.destroy();
        await advance(50);
        ok(clock.sources.size === 0, `extensão desativada durante a espera: nenhum temporizador sobrando (${clock.sources.size})`);
        ok(!!failure && !result, 'a consulta termina (cancelada) em vez de ficar pendurada');
    } else {
        await advance(3000);
        ok(result?.result?.title === 'Congresso aprova reforma tributária em votação histórica', `resultado final depois do prazo curto: "${result?.result?.title}"`);
        ok(result?.result?.skipped > 0, `${result?.result?.skipped} fonte(s) lenta(s) não esperada(s)`);
        client.destroy();
        await advance(4000);
        ok(clock.sources.size === 0, `nenhum temporizador sobrando (${clock.sources.size})`);
    }
}
console.log(`\n${fails ? `${fails} verificação(ões) falharam` : 'cliente: tudo certo'}; erros registrados: ${errors.length}`);
if (errors.length) console.log(errors.slice(0, 3).map(e => e.slice(0, 700)).join('\n---\n'));
process.exit(fails || errors.length ? 1 : 0);
