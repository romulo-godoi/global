// Testes do cliente de rede (GJS + Soup 3). Uso: gjs -m testes/cliente.test.js
// Um servidor HTTP mínimo roda dentro do próprio teste (nada vai para a internet).
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GdkPixbuf from 'gi://GdkPixbuf';
import {NewsClient, isCancelled} from '../news.js';

const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const [, bytes] = GLib.file_get_contents(`${here}/../countries.json`);
const data = JSON.parse(new TextDecoder().decode(bytes));
const C = code => [...data.polygons, ...data.markers].find(c => c.c === code);
const dir = GLib.dir_make_tmp('globo-vivo-teste-XXXXXX');
let fails = 0;
const ok = (c, m) => { if (!c) fails++; print(`${c ? 'ok' : 'FALHA'} - ${m}`); };
const sleep = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { r(); return GLib.SOURCE_REMOVE; }));
const fresh = h => new Date(Date.now() - h * 3600000).toUTCString();
const feed = (title, h = 1) => `<rss><channel><item><title>${title} - Folha</title><link>https://news.google.com/rss/articles/x${Math.random().toString(36).slice(2)}</link><pubDate>${fresh(h)}</pubDate><source url="https://folha.uol.com.br">Folha</source></item><item><title>Segunda notícia do dia - UOL</title><link>https://news.google.com/rss/articles/y</link><pubDate>${fresh(2)}</pubDate><source url="https://uol.com.br">UOL</source></item></channel></rss>`;

// ---- servidor HTTP de teste ----
const service = new Gio.SocketService();
const port = service.add_any_inet_port(null);
const hanging = [];
// Lê o pedido inteiro (cabeçalhos + corpo, pelo Content-Length), que pode chegar em partes.
function readRequest(stream, done, so_far = '') {
    stream.read_bytes_async(4096, GLib.PRIORITY_DEFAULT, null, (st, res) => {
        const chunk = new TextDecoder().decode(st.read_bytes_finish(res).get_data() ?? new Uint8Array());
        const req = so_far + chunk;
        const end = req.indexOf('\r\n\r\n');
        const length = Number(/content-length:\s*(\d+)/i.exec(req)?.[1] ?? 0);
        if (chunk && (end < 0 || req.length - end - 4 < length)) readRequest(st, done, req);
        else done(req);
    });
}

service.connect('incoming', (_s, conn) => {
    readRequest(conn.get_input_stream(), req => {
        const path = req.split(' ')[1] ?? '/';
        if (path === '/lento') { hanging.push(conn); return; }
        let status = '200 OK', body = feed('Teste local');
        if (path === '/grande') body = 'x'.repeat(900000);
        else if (path === '/limite') { status = '429 Too Many Requests'; body = 'calma'; }
        else if (path === '/gemini') {
            // Eco do pedido: confere método, cabeçalhos e corpo JSON.
            const lower = req.toLowerCase();
            body = JSON.stringify({post: req.startsWith('POST '), key: lower.includes('x-goog-api-key: chave-teste'),
                json: lower.includes('content-type: application/json'), body: req.split('\r\n\r\n')[1] ?? ''});
        }
        else if (path === '/erro') { status = '500 Internal Server Error'; body = 'erro'; }
        else if (path === '/pagina') body = '<html><head><meta property="og:image" content="https://site.com/og.jpg"></head><body>' + 'x'.repeat(500000) + '</body></html>';
        else if (path.startsWith('/foto')) {
            // Imagens de teste: uma foto 1200×675, um ícone 64×64 e um "não é imagem".
            const send = bytes => {
                const head = new TextEncoder().encode(`HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: ${bytes.length}\r\nConnection: close\r\n\r\n`);
                const all = new Uint8Array(head.length + bytes.length);
                all.set(head); all.set(bytes, head.length);
                conn.get_output_stream().write_all_async(all, GLib.PRIORITY_DEFAULT, null, (o, r) => {
                    try { o.write_all_finish(r); } catch (_) {}
                    conn.close(null);
                });
            };
            if (path === '/foto-texto') { send(new TextEncoder().encode('<html>não é foto</html>')); return; }
            const size = path === '/foto-icone' ? [64, 64] : [1200, 675];
            const pb = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, size[0], size[1]);
            pb.fill(0x3366ccff);
            const [, png] = pb.save_to_bufferv('png', [], []);
            send(png);
            return;
        }
        else if (path !== '/feed') { status = '404 Not Found'; body = 'nada'; }
        const payload = new TextEncoder().encode(body);
        const head = new TextEncoder().encode(`HTTP/1.1 ${status}\r\nContent-Length: ${payload.length}\r\nConnection: close\r\n\r\n`);
        const all = new Uint8Array(head.length + payload.length);
        all.set(head); all.set(payload, head.length);
        conn.get_output_stream().write_all_async(all, GLib.PRIORITY_DEFAULT, null, (o, r) => {
            try { o.write_all_finish(r); } catch (_) {}
            conn.close(null);
        });
    });
    return true;
});
service.start();
const URL = p => `http://127.0.0.1:${port}${p}`;

function newClient() {
    const client = new NewsClient({cacheDir: dir});
    Object.defineProperty(client, 'online', {get: () => true, configurable: true});
    Object.defineProperty(client, 'metered', {get: () => false, configurable: true});
    return client;
}

// Rede simulada controlável: cada download fica pendente até ser liberado.
function gatedFetch(client) {
    const pending = [];
    let count = 0, released = null;
    client.fetchText = (url, cancellable) => new Promise((resolve, reject) => {
        count++;
        if (released !== null) { resolve(released); return; }
        const item = {url, resolve, reject, cancelled: false};
        cancellable?.connect(() => {
            item.cancelled = true;
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                reject(new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, 'x'));
                return GLib.SOURCE_REMOVE;
            });
        });
        pending.push(item);
    });
    return {
        pending, get count() { return count; },
        // Libera os downloads pendentes e responde os próximos na hora.
        release(text = feed('Manchete liberada')) {
            released = text;
            for (const p of pending) if (!p.cancelled) p.resolve(text);
        },
    };
}

async function main() {
    let client = newClient();
    const opts = {lang: 'pt'};

    // ---- download real via Soup ----
    ok((await client.fetchText(URL('/feed'), null)).includes('Teste local'), 'download via Soup');
    try { await client.fetchText(URL('/grande'), null); ok(false, 'limite'); } catch (e) { ok(e.kind === 'server' && /limit/.test(e.message), 'limite de tamanho'); }
    try { await client.fetchText(URL('/nao-existe'), null); ok(false, '404'); } catch (e) { ok(e.kind === 'server' && /404/.test(e.message), 'HTTP 404 → falha da fonte'); }
    try { await client.fetchText(URL('/limite'), null); ok(false, '429'); } catch (e) { ok(e.kind === 'rate', 'F11: HTTP 429 → limite de consultas'); }
    try { await client.fetchText(URL('/erro'), null); ok(false, '500'); } catch (e) { ok(e.kind === 'server', 'F11: HTTP 500 → falha da fonte'); }
    try { await client.fetchText('http://127.0.0.1:1/x', null); ok(false, 'recusa'); } catch (e) { ok(e.kind === 'network', `F11: conexão recusada → rede (${e.message})`); }
    const t0 = Date.now();
    try { await client.fetchText(URL('/lento'), null, 800); ok(false, 'prazo'); } catch (e) { ok(e.kind === 'timeout' && Date.now() - t0 < 1500, `F07: servidor que não responde → tempo esgotado em ${Date.now() - t0} ms`); }

    // ---- F09: identidade inclui as fontes ----
    ok(client.key(C('BR'), {lang: 'pt', bing: true, gdelt: true}) !== client.key(C('BR'), {lang: 'pt', bing: false, gdelt: false}),
        'F09: chave muda quando Bing/GDELT mudam');

    // ---- F03: assinaturas independentes ----
    let net = gatedFetch(client);
    const c1 = new Gio.Cancellable(), c2 = new Gio.Cancellable();
    const p1 = client.load(C('BR'), opts, {cancellable: c1});
    const p2 = client.load(C('BR'), opts, {cancellable: c2});
    await sleep(30);
    ok(net.count === 3, `consultas simultâneas compartilham os downloads (${net.count}: edição, Nacional e imprensa, uma vez só)`);
    c1.cancel();
    let r1 = 'pendente';
    p1.then(() => (r1 = 'ok'), e => (r1 = isCancelled(e) ? 'cancelado' : 'erro'));
    await sleep(30);
    ok(r1 === 'cancelado' && !net.pending[0].cancelled, 'F03: cancelar o 1º assinante não derruba o download do 2º');
    net.release();
    const res2 = await p2;
    ok(res2.result.title === 'Manchete liberada', 'F03: o 2º assinante recebe a manchete');

    net = gatedFetch(client);
    const c3 = new Gio.Cancellable(), c4 = new Gio.Cancellable();
    const p3 = client.load(C('AR'), opts, {cancellable: c3});
    const p4 = client.load(C('AR'), opts, {cancellable: c4});
    await sleep(30);
    c4.cancel();
    let r4 = 'pendente';
    p4.then(() => (r4 = 'ok'), e => (r4 = isCancelled(e) ? 'cancelado' : 'erro'));
    await sleep(30);
    ok(r4 === 'cancelado', 'F03: o assinante cancelado é desligado na hora');
    net.release();
    ok((await p3).result, 'F03: o outro assinante continua');

    net = gatedFetch(client);
    const c5 = new Gio.Cancellable(), c6 = new Gio.Cancellable();
    const p5 = client.load(C('CL'), opts, {cancellable: c5}).catch(e => e);
    const p6 = client.load(C('CL'), opts, {cancellable: c6}).catch(e => e);
    await sleep(30);
    c5.cancel(); c6.cancel();
    await sleep(50);
    ok(net.pending[0].cancelled && isCancelled(await p5) && isCancelled(await p6), 'F03: sem nenhum assinante, o download é interrompido');

    // ---- F05: limpar o cache vence consultas antigas ----
    net = gatedFetch(client);
    let notes = 0;
    client.onUpdate(code => { if (code) notes++; });
    const pOld = client.load(C('PE'), opts).catch(e => e);
    await sleep(30);
    client.clear();
    net.release();
    const old = await pOld;
    await sleep(50);
    ok(isCancelled(old) && !client.peek(C('PE'), opts) && client.cache.size === 0,
        'F05: consulta iniciada antes de limpar não repovoa o cache');
    net = gatedFetch(client);
    const pNew = client.load(C('PE'), opts);
    await sleep(30);
    net.release();
    ok((await pNew).result && client.peek(C('PE'), opts), 'F05: consulta iniciada depois da limpeza grava normalmente');

    // ---- F04: cancelar durante a tradução não grava nem notifica ----
    notes = 0;
    let translateCalls = 0;
    const c7 = new Gio.Cancellable();
    client.fetchText = (url, cancellable) => {
        if (url.includes('translate')) {
            translateCalls++;
            return new Promise((_r, reject) => cancellable.connect(() => GLib.idle_add(0, () => {
                reject(new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, 'x'));
                return false;
            })));
        }
        return Promise.resolve(url.includes('gl=DE') ? feed('Bundestag beschließt Haushalt').replace(/folha\.uol\.com\.br/g, 'tagesschau.de') : '<rss></rss>');
    };
    const pDe = client.load(C('DE'), opts, {cancellable: c7}).catch(e => e);
    await sleep(60);
    c7.cancel();
    const de = await pDe;
    await sleep(50);
    ok(translateCalls === 1 && isCancelled(de) && !client.peek(C('DE'), opts) && notes === 0,
        'F04: cancelar durante a tradução → nada gravado, nenhum aviso');

    // ---- tradução em lote ----
    client.fetchText = async url => {
        if (url.includes('translate.googleapis.com')) {
            const q = decodeURIComponent(url.match(/[?&]q=([^&]*)/)[1]);
            return JSON.stringify([q.split('\n').map((l, i, arr) => [`PT(${l})` + (i < arr.length - 1 ? '\n' : ''), l]), null, 'de']);
        }
        if (url.includes('gl=DE')) return feed('Bundestag beschließt Haushalt').replace(/folha\.uol\.com\.br/g, 'tagesschau.de');
        return '<rss><channel></channel></rss>';
    };
    const deOk = await client.load(C('DE'), opts);
    ok(deOk.result.title === 'PT(Bundestag beschließt Haushalt)' && deOk.result.original === 'Bundestag beschließt Haushalt', 'tradução em lote');
    ok((await client.load(C('DE'), opts)).cached, 'segunda consulta vem do cache');

    // ---- disco ----
    client.destroy();
    await client._writeChain;
    client = newClient();
    await client.ready;
    ok(client.peek(C('DE'), opts)?.result?.title?.startsWith('PT('), 'cache em disco recarregado após reinício');
    client.setTTL(5); client.invalidate(C('DE'), opts);
    client.fetchText = async () => { const e = new Error('HTTP 503'); e.kind = 'server'; throw e; };
    const stale = await client.load(C('DE'), opts);
    ok(stale.stale && stale.errorKind === 'server' && !stale.offline, 'fontes fora do ar → manchete salva, motivo "fonte"');
    Object.defineProperty(client, 'online', {get: () => false, configurable: true});
    const off = await client.load(C('DE'), opts);
    ok(off.offline && off.stale, 'sem rede → manchete salva, motivo "sem conexão"');
    try { await client.load(C('MN'), opts); ok(false, 'offline'); } catch (e) { ok(e.kind === 'offline', 'sem rede e sem cache → erro "sem conexão"'); }

    // F05: limpar com gravação agendada não recria o arquivo
    Object.defineProperty(client, 'online', {get: () => true, configurable: true});
    client.fetchText = async () => feed('Qualquer');
    await client.load(C('UY'), opts);
    client.clear();
    await sleep(3600);
    await client._writeChain;
    ok(!GLib.file_test(`${dir}/headlines.json`, GLib.FileTest.EXISTS), 'F05: gravação agendada antes de limpar não recria o arquivo');
    client.destroy();
    await healthTests();
    await progressiveTests();
    await weatherTests();
    await contextTests();
    await aiStallTests();
    await imageTests();
    await translationTests();
    await cableTests();
}

// ---------- tempo (3.0) ----------
async function weatherTests() {
    let client = newClient();
    const urls = [];
    client._request = async (method, url) => {
        urls.push(url);
        const n = decodeURIComponent(/latitude=([^&]+)/.exec(url)[1]).split(',').length;
        return {status: 200, text: JSON.stringify(Array.from({length: n}, (_, i) => ({current: {cloud_cover: i % 100, precipitation: 0, weather_code: 3, temperature_2m: 20}})))};
    };
    const [a, b] = await Promise.all([client.loadWeather(), client.loadWeather()]);
    ok(a === b && a.points.length > 350 && urls.length === Math.ceil(a.points.length / 100), `grade do tempo: ${a.points.length} pontos em ${urls.length} pedidos, sem pedidos duplicados`);
    await client.loadWeather();
    ok(urls.length === 4, 'dentro de 3 h: sem novo pedido');
    await client._writeChain;
    client.destroy();
    client = newClient();
    await client.ready;
    ok(client.weather?.points?.length === a.points.length, 'grade salva em disco volta ao reiniciar');
    let calls = 0;
    client._request = async () => {
        calls++;
        return {status: 200, text: JSON.stringify({current: {temperature_2m: 22, weather_code: 1, is_day: 1}, daily: {temperature_2m_max: [27], temperature_2m_min: [15]}})};
    };
    const p1 = await client.pointWeather(-15.8, -47.9);
    await client.pointWeather(-15.81, -47.92);
    ok(p1.temp === 22 && p1.max === 27 && calls === 1, 'tempo do país: guardado por 1 h (mesmo ponto arredondado)');
    // Suspeita de ciclone: dois pedidos a mais (amostras finas), e o evento aparece.
    const reqs = [];
    client._request = async (method, url) => {
        reqs.push(url);
        const lats = decodeURIComponent(/latitude=([^&]+)/.exec(url)[1]).split(',').map(Number);
        const lons = decodeURIComponent(/longitude=([^&]+)/.exec(url)[1]).split(',').map(Number);
        const near = i => Math.abs(lats[i] - 20) < 5 && Math.abs(lons[i] + 70) < 9;
        if (/pressure_msl,wind_speed_10m,wind_gusts_10m&/.test(url)) // amostra fina
            return {status: 200, text: JSON.stringify(lats.map((_, i) => ({current: {pressure_msl: near(i) && Math.abs(lats[i] - 20) < .1 ? 960 : 1006, wind_speed_10m: near(i) ? 130 : 40, wind_gusts_10m: 170}})))};
        return {status: 200, text: JSON.stringify(lats.map((lat, i) => ({current: {cloud_cover: 80, precipitation: 0, weather_code: 3, temperature_2m: 25,
            wind_speed_10m: 20, wind_gusts_10m: 30, pressure_msl: near(i) ? 1003 : 1012, cape: 300}})))};
    };
    const w2 = await client.loadWeather({force: true});
    const cyclone = w2.events.find(e => e.type === 'cyclone');
    ok(reqs.length === 6 && cyclone && cyclone.pressure === 960, `ciclone: 4 pedidos da grade + 2 amostras finas (2° e 0,6°) (${reqs.length}), centro em ${cyclone?.pressure} hPa`);
    client._request = async () => ({status: 429, text: '{}'});
    let err = null;
    try { await client.loadWeather({force: true}); } catch (e) { err = e; }
    ok(err?.kind === 'rate' && client.weather?.points?.length, 'limite do Open-Meteo: erro "rate", a grade anterior continua');
    client.destroy();
}

// ---------- prévia e abandono de fontes lentas (3.0) ----------
async function progressiveTests() {
    const client = newClient();
    const seen = [];
    let slowError = null;
    const t0 = Date.now();
    const res = await client._load('teste|prévia', 'XX', async io => {
        const slow = io.fetch({id: 'lenta', url: URL('/lento')}, 10000).catch(e => { slowError = e; });
        await new Promise(r => GLib.idle_add(GLib.PRIORITY_DEFAULT, () => { r(); return GLib.SOURCE_REMOVE; }));
        io.partial({title: 'prévia'});
        await new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => { r(); return GLib.SOURCE_REMOVE; }));
        io.abandon([{id: 'lenta'}]);
        await slow;
        return {title: 'final', at: Date.now()};
    }, {onPartial: r => seen.push(r.title)});
    ok(seen.join() === 'prévia' && res.result.title === 'final', 'a prévia chega ao cartão antes do resultado final');
    ok(isCancelled(slowError) && Date.now() - t0 < 2000, `fonte lenta abandonada é cancelada na hora (${Date.now() - t0} ms)`);
    ok(!client.isPaused({health: 'lenta'}), 'fonte abandonada não conta como falha');
    client.destroy();
}

// ---------- saúde das fontes (2.9) ----------
async function healthTests() {
    const client = newClient();
    const bad = {id: 'x', health: 'w:x', via: 'Fonte X', url: URL('/erro')};
    for (let i = 0; i < 2; i++) await client._fetchStage(bad, null, 3000).catch(() => {});
    ok(!client.isPaused(bad), '2 falhas seguidas: a fonte continua ativa');
    await client._fetchStage(bad, null, 3000).catch(() => {});
    ok(client.isPaused(bad) && client.pausedSources()[0].until - Date.now() > 7000000, '3ª falha seguida: pausada por 2 h');
    const good = {id: 'y', health: 'w:y', url: URL('/feed')};
    await client._fetchStage(good, null, 3000);
    await client._fetchStage({...good, url: URL('/erro')}, null, 3000).catch(() => {});
    await client._fetchStage({...good, url: URL('/erro')}, null, 3000).catch(() => {});
    await client._fetchStage(good, null, 3000);
    await client._fetchStage({...good, url: URL('/erro')}, null, 3000).catch(() => {});
    ok(!client.isPaused(good), 'um sucesso zera a contagem');
    const off = {id: 'z', health: 'w:z', url: 'https://127.0.0.1:1/nada'};
    for (let i = 0; i < 4; i++) await client._fetchStage(off, null, 3000).catch(() => {});
    ok(!client.isPaused(off), 'falha de conexão (rede) não pausa a fonte');
    client.clear();
    ok(!client.isPaused(bad), 'limpar o cache também reativa as fontes pausadas');
    // A pausa chega ao plano: o world usa a reserva da BBC direto.
    const {resolveWorldInternational, buildCountryMatcher} = await import('../sources.js');
    client._health.set('w:bbc', {fails: 0, strikes: 1, until: Date.now() + 3600000});
    const seen = [];
    await resolveWorldInternational(buildCountryMatcher([]), {lang: 'en'}, {
        fetch: async st => { seen.push(st.id); throw Object.assign(new Error('x'), {kind: 'server'}); },
        paused: st => client.isPaused(st),
    }).catch(() => {});
    ok(seen.includes('bbc:alt') && !seen.includes('bbc'), 'fonte pausada com reserva: só a reserva é consultada');
    client.destroy();
}

// ---------- imagens das notícias (4.1) ----------
async function imageTests() {
    const client = newClient();
    const dir = client._imageDir;
    const path = name => GLib.build_filenamev([dir, name]);
    const got = await client._downloadImage(URL('/foto.png'), path('a.jpg'));
    const pb = got ? GdkPixbuf.Pixbuf.new_from_file(got) : null;
    ok(pb && pb.get_width() === 720 && pb.get_height() === 405 && !pb.get_has_alpha(), `foto reduzida para 720×405, JPEG sem alfa (${pb?.get_width()}×${pb?.get_height()})`);
    let err = null;
    try { await client._downloadImage(URL('/foto-icone'), path('b.jpg')); } catch (e) { err = e; }
    ok(err && !GLib.file_test(path('b.jpg'), GLib.FileTest.EXISTS), 'ícone pequeno é recusado');
    err = null;
    try { await client._downloadImage(URL('/foto-texto'), path('c.jpg')); } catch (e) { err = e; }
    ok(err && /not a photo/.test(err.message), 'conteúdo que não é foto é recusado');
    ok(await client.image('http://inseguro.com/x.jpg') === null, 'só https');
    // Cache: a 2ª vez vem do disco, sem pedido.
    let requests = 0;
    const real = client._downloadImage.bind(client);
    client._downloadImage = (u, p) => { requests++; return real(URL('/foto.png'), p); };
    const p1 = await client.image('https://exemplo.com/foto.jpg');
    const [p2, p3] = await Promise.all([client.image('https://exemplo.com/foto.jpg'), client.image('https://exemplo.com/foto.jpg')]);
    ok(p1 && p1 === p2 && p2 === p3 && requests === 1, `mesma imagem: um download só, depois o disco (${requests})`);
    client._downloadImage = async () => { requests++; throw new Error('falhou'); };
    await client.image('https://exemplo.com/quebrada.jpg');
    await client.image('https://exemplo.com/quebrada.jpg');
    ok(requests === 2, 'imagem que falhou não é tentada de novo');
    // Limite do cache em disco
    const index = await client._imageIndexReady();
    for (let i = 0; i < 90; i++) {
        GLib.file_set_contents(path(`velha-${i}.jpg`), 'x');
        index.set(`velha-${i}.jpg`, i);
    }
    client._pruneImages(index);
    await sleep(300);
    const left = [];
    const en = Gio.File.new_for_path(dir).enumerate_children('standard::name', 0, null);
    let info;
    while ((info = en.next_file(null))) left.push(info.get_name());
    ok(left.filter(n => n.endsWith('.jpg')).length === 80 && index.size === 80, `cache de imagens limitado a 80 arquivos (${left.length})`);
    // Índice lido da pasta numa sessão nova (sem bloquear): a foto já baixada vem do disco.
    const c3 = newClient();
    let downloads3 = 0;
    c3._downloadImage = async () => { downloads3++; return null; };
    ok(await c3.image('https://exemplo.com/foto.jpg') === p1 && downloads3 === 0, 'nova sessão: foto guardada é encontrada pelo índice');
    c3.destroy();
    client.destroy();

    // Foto de uma história aberta: feed → página do artigo → busca no Bing.
    const c2 = newClient();
    const head = await c2.fetchText(URL('/pagina'), null, 5000, {stopAt: /<\/head>/i, maxBytes: 600 * 1024});
    ok(/og\.jpg/.test(head) && head.length < 200000, `página: só o começo é lido (${head.length} bytes de ~500 kB)`);
    const fetched = [], downloads = [];
    c2.image = async url => { downloads.push(url); return /quebrada/.test(url) ? null : `/tmp/${url.split('/').pop()}`; };
    c2.fetchText = async (url, _c, _t, req) => {
        fetched.push(url);
        if (/bing\.com/.test(url)) return `<rss><channel><item><title>Câmara aprova a reforma do ensino médio</title><link>https://g1.globo.com/x</link><News:Image>https://www.bing.com/th?id=abc&amp;pid=News</News:Image></item></channel></rss>`;
        if (/folha/.test(url)) return '<head><meta property="og:image" content="https://folha.com/capa.jpg"></head>';
        if (/caiu/.test(url)) { const e = new Error('rede'); e.kind = 'network'; throw e; }
        return '<head></head>';
    };
    const google = 'https://news.google.com/rss/articles/A';
    let p = await c2.storyImage({title: 'Com foto no feed', image: 'https://feed.com/f.jpg', link: google});
    ok(p === '/tmp/f.jpg' && fetched.length === 0, 'foto do feed: nenhuma consulta a mais');
    p = await c2.storyImage({title: 'Só no artigo', link: google, links: [{link: 'https://folha.com/a'}]});
    ok(p === '/tmp/capa.jpg' && fetched.join() === 'https://folha.com/a', 'sem foto no feed: a da página do artigo');
    fetched.length = 0;
    p = await c2.storyImage({title: 'Câmara aprova reforma do ensino médio', link: google, lang: 'pt'});
    ok(/th\?id=abc/.test(downloads.at(-1)) && p && fetched.length === 1 && /bing\.com\/news\/search/.test(fetched[0]), 'só Google Notícias: a foto vem da busca no Bing');
    fetched.length = 0;
    await c2.storyImage({title: 'Câmara aprova reforma do ensino médio', link: google, lang: 'pt'});
    ok(fetched.length === 0, 'abrir de novo: nada é consultado');
    p = await c2.storyImage({title: 'Sem foto em lugar nenhum', link: 'https://semfoto.com/a'});
    const n = fetched.length;
    await c2.storyImage({title: 'Sem foto em lugar nenhum', link: 'https://semfoto.com/a'});
    ok(p === null && fetched.length === n, '"não tem foto" é lembrado');
    await c2.storyImage({title: 'Rede caiu', link: 'https://caiu.com/a'});
    const m = fetched.length;
    await c2.storyImage({title: 'Rede caiu', link: 'https://caiu.com/a'});
    ok(fetched.length > m, 'falha de rede não é lembrada: tenta de novo depois');
    c2.destroy();
}

// ---------- contexto por IA: conexão parada (4.1) ----------
async function aiStallTests() {
    const client = newClient();
    client.aiTimeouts = [300, 3000];
    const sessions = [];
    let resets = 0;
    const realReset = client.resetAiConnections.bind(client);
    client.resetAiConnections = () => { resets++; realReset(); };
    client._request = (method, url, opts, cancellable) => {
        sessions.push(opts.session);
        if (sessions.length === 1) {
            // 1ª tentativa: conexão "morta", nunca responde (só o cancelamento a encerra).
            return new Promise((_r, reject) => cancellable.connect(() => reject(new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, 'cancelado'))));
        }
        return Promise.resolve(geminiOk('Respondeu na conexão nova.'));
    };
    const t0 = Date.now();
    const out = await client.context({title: 'Conexão parada', date: Date.now()}, {apiKey: 'k'});
    ok(out.text === 'Respondeu na conexão nova.' && sessions.length === 2 && resets >= 1 && Date.now() - t0 < 2500,
        `sem resposta: descarta a conexão e tenta de novo por uma nova (${sessions.length} pedidos, ${Date.now() - t0} ms)`);
    ok(sessions[0] !== client.session && sessions[0] !== sessions[1], 'o Gemini usa uma sessão própria, refeita depois da falha');
    ok(sessions[1].timeout === 0 && sessions[1].idle_timeout === 20, 'sessão do Gemini: sem limite de silêncio, conexões ociosas fecham em 20 s');
    // As duas tentativas sem resposta: erro "timeout", sem ficar preso.
    client._request = (method, url, opts, cancellable) => new Promise((_r, reject) =>
        cancellable.connect(() => reject(new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, 'cancelado'))));
    client.aiTimeouts = [200, 200];
    await ok_rejects(client.context({title: 'Nunca responde', date: Date.now()}, {apiKey: 'k'}), 'timeout', 'duas tentativas sem resposta: erro "timeout"');
    client.destroy();
}

// ---------- contexto por IA (2.8) ----------
const geminiOk = text => ({status: 200, text: JSON.stringify({candidates: [{content: {parts: [{text}]},
    groundingMetadata: {groundingChunks: [{web: {uri: 'https://vertexaisearch.cloud.google.com/r/1', title: 'reuters.com'}}]}}]})});

async function contextTests() {
    let client = newClient();
    // _request de verdade: POST com JSON e a chave no cabeçalho (nunca na URL).
    const echo = await client._request('POST', URL('/gemini'), {json: {a: 1}, headers: {'x-goog-api-key': 'chave-teste'}}, new Gio.Cancellable());
    const seen = JSON.parse(echo.text);
    ok(echo.status === 200 && seen.post && seen.key && seen.json && seen.body === '{"a":1}', `POST com JSON e chave no cabeçalho (${echo.text})`);

    const calls = [];
    let reply = () => geminiOk('Contexto de teste.');
    client._request = async (method, url, opts) => {
        calls.push({url, opts});
        await sleep(30);
        return reply(opts);
    };
    const story = {title: 'Parlamento aprova orçamento', source: 'Folha', date: Date.now() - 3600000, country: 'Brasil'};
    await ok_rejects(client.context(story, {apiKey: ''}), 'nokey', 'sem chave: erro "nokey" e nenhum pedido');
    ok(calls.length === 0, 'sem chave, nenhum pedido');
    const [a, b] = await Promise.all([client.context(story, {apiKey: 'k1'}), client.context(story, {apiKey: 'k1'})]);
    ok(calls.length === 1 && a.text === 'Contexto de teste.' && b.text === a.text, 'dois pedidos simultâneos da mesma notícia viram um');
    ok(calls[0].url.includes('gemini-3.5-flash-lite:generateContent') && !calls[0].url.includes('k1') &&
        calls[0].opts.headers['x-goog-api-key'] === 'k1', 'modelo certo e chave só no cabeçalho');
    ok(a.sources.length === 1 && a.grounded && !a.cached, 'fontes da pesquisa');
    const again = await client.context({...story, related: ['outra']}, {apiKey: 'k1'});
    ok(calls.length === 1 && again.cached, 'mesma notícia de novo: cache, sem pedido');
    ok(client.peekContext(story)?.text === 'Contexto de teste.', 'peekContext devolve o contexto salvo');
    ok(!client.peekContext(story, 'ru'), 'contexto é por idioma');

    // Chave recusada: não reenviar a mesma chave; uma chave nova tenta de novo.
    reply = () => ({status: 400, text: JSON.stringify({error: {code: 400, status: 'INVALID_ARGUMENT',
        message: 'API key not valid. Please pass a valid API key.'}})});
    const s2 = {...story, title: 'Outra notícia'};
    await ok_rejects(client.context(s2, {apiKey: 'ruim'}), 'key', 'chave inválida: erro "key"');
    await ok_rejects(client.context({...s2, title: 'Mais uma'}, {apiKey: 'ruim'}), 'key', 'chave recusada não é reenviada');
    ok(calls.length === 2, `só um pedido com a chave ruim (${calls.length - 1})`);
    reply = () => geminiOk('Agora sim.');
    ok((await client.context(s2, {apiKey: 'boa'})).text === 'Agora sim.', 'chave nova funciona');

    // Limite de uso: respeita a espera pedida pela API.
    reply = () => ({status: 429, text: JSON.stringify({error: {code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded',
        details: [{retryDelay: '45s'}]}})});
    const n = calls.length;
    await ok_rejects(client.context({...story, title: 'Limite 1'}, {apiKey: 'boa'}), 'rate', 'limite: erro "rate"');
    await ok_rejects(client.context({...story, title: 'Limite 2'}, {apiKey: 'boa'}), 'rate', 'durante a espera, nada é pedido');
    ok(calls.length === n + 1 && client._aiCooldown - Date.now() > 40000, 'espera de 45 s respeitada');
    client.resetContextErrors();

    // Conta sem pesquisa Google: repete uma vez sem a ferramenta e lembra disso.
    let first = true;
    reply = opts => {
        if (opts.json.tools && first) {
            first = false;
            return {status: 400, text: JSON.stringify({error: {code: 400, status: 'INVALID_ARGUMENT', message: 'Search grounding is not supported.'}})};
        }
        return geminiOk(opts.json.tools ? 'com pesquisa' : 'sem pesquisa');
    };
    const g = await client.context({...story, title: 'Grounding'}, {apiKey: 'boa', grounding: true});
    ok(g.text === 'sem pesquisa', 'sem pesquisa disponível: repete sem a ferramenta');
    const g2 = await client.context({...story, title: 'Grounding 2'}, {apiKey: 'boa', grounding: true});
    ok(g2.text === 'sem pesquisa' && !calls.at(-1).opts.json.tools, 'e não tenta a pesquisa de novo');
    reply = () => ({status: 200, text: JSON.stringify({candidates: [{finishReason: 'SAFETY', content: {parts: []}}]})});
    await ok_rejects(client.context({...story, title: 'Bloqueada'}, {apiKey: 'boa'}), 'blocked', 'resposta vazia: erro "blocked"');

    // Modelos: todos menos o 2.5 respondem 404 (cenário de teste); o 2.5 funciona. Depois disso, vai direto ao 2.5.
    client.resetContextErrors();
    client.contextModel = null;
    const seenModels = [];
    let remembered = null;
    const unsub = client.onModel(id => { remembered = id; });
    reply = opts => {
        const id = /models\/([^:]+):/.exec(calls.at(-1).url)[1];
        seenModels.push(id);
        if (id !== 'gemini-2.5-flash-lite')
            return {status: 404, text: JSON.stringify({error: {code: 404, status: 'NOT_FOUND', message: `models/${id} is not found for API version v1beta`}})};
        return geminiOk('Resposta do 2.5');
    };
    const m1 = await client.context({...story, title: 'Modelo 1'}, {apiKey: 'boa'});
    ok(m1.text === 'Resposta do 2.5' && m1.model === 'gemini-2.5-flash-lite' && seenModels.join() ===
        'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash,gemini-2.5-flash-lite', `404: tenta o próximo modelo (${seenModels.join(' → ')})`);
    ok(remembered === 'gemini-2.5-flash-lite' && client.contextModel === 'gemini-2.5-flash-lite', 'o modelo que funcionou é lembrado');
    seenModels.length = 0;
    await client.context({...story, title: 'Modelo 2'}, {apiKey: 'boa'});
    ok(seenModels.join() === 'gemini-2.5-flash-lite', 'pedido seguinte vai direto ao modelo que funciona');
    reply = () => ({status: 404, text: JSON.stringify({error: {code: 404, status: 'NOT_FOUND', message: 'not found'}})});
    client.resetContextErrors();
    await ok_rejects(client.context({...story, title: 'Modelo 3'}, {apiKey: 'boa'}), 'model', 'nenhum modelo disponível: erro "model"');
    client.resetContextErrors();
    let configOnce = true;
    reply = opts => {
        if (opts.json.generationConfig.thinkingConfig && configOnce) {
            configOnce = false;
            return {status: 400, text: JSON.stringify({error: {code: 400, status: 'INVALID_ARGUMENT', message: 'Unknown name "thinkingLevel"'}})};
        }
        return geminiOk(opts.json.generationConfig.thinkingConfig ? 'com' : 'sem raciocínio');
    };
    ok((await client.context({...story, title: 'Modelo 4'}, {apiKey: 'boa'})).text === 'sem raciocínio', 'parâmetro de raciocínio recusado: repete sem ele');
    unsub();

    // Disco: os contextos sobrevivem ao reinício; limpar apaga.
    client.destroy(); // grava os contextos ao encerrar
    await client._writeChain;
    client = newClient();
    await client.ready;
    ok(client.peekContext(story)?.text === 'Contexto de teste.', 'contextos salvos em disco voltam após reiniciar');
    client.clear();
    await client._writeChain;
    await sleep(300);
    ok(!client.peekContext(story) && !GLib.file_test(`${dir}/contexts.json`, GLib.FileTest.EXISTS), 'limpar o cache apaga os contextos');
    client.destroy();
}

async function ok_rejects(promise, kind, message) {
    try {
        await promise;
        ok(false, `${message} (não falhou)`);
    } catch (e) {
        ok(e.kind === kind, `${message} (${e.kind}: ${e.message})`);
    }
}

const loop = new GLib.MainLoop(null, false);
async function translationTests() {
    let client = newClient();
    await client.ready;
    client.translations.clear();
    const calls = [];
    // Google: um bloco com uma linha a menos (o tradutor juntou duas), depois uma por uma.
    client.fetchText = async url => {
        calls.push(url);
        if (url.includes('translate.googleapis.com')) {
            const q = decodeURIComponent(url.match(/[?&]q=([^&]*)/)[1]);
            const lines = q.split('\n');
            if (lines.length > 1) return JSON.stringify([[[`Juntas: ${lines.join(' ')}`, q]], null, 'en']);
            const out = {'Israel and Hamas agree to new ceasefire talks': 'Israel e Hamas concordam com novas negociações de cessar-fogo .',
                'Lula fala com Xi': 'Lula fala com Xi', 'MYSTERY': 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS'}[q] ?? `pt:${q}`;
            return JSON.stringify([[[out, q]], null, /Lula/.test(q) ? 'pt' : 'en']);
        }
        throw new Error('sem MyMemory neste teste');
    };
    const out = await client.translate(['Israel And Hamas Agree To New Ceasefire Talks', 'Lula fala com Xi', 'MYSTERY'], 'auto', 'pt', null, 5000);
    ok(out?.[0] === 'Israel e Hamas concordam com novas negociações de cessar-fogo' && calls.filter(u => u.includes('translate')).length === 4,
        `linhas trocadas: refeitas uma a uma, com o acabamento (${out?.[0]})`);
    ok(out[1] === 'Lula fala com Xi' && out.langs[1] === 'pt' && out.langs[0] === 'en', 'manchete já no idioma pedido: fica a original; idioma detectado de cada uma');
    ok(out[2] === null, 'resposta que é aviso do serviço: descartada');
    // Japonês e chinês (o bug da 4.5): traduções bem mais longas que o original são normais.
    client.fetchText = async url => {
        const q = decodeURIComponent(url.match(/[?&]q=([^&]*)/)[1]);
        const map = {'首相、20兆円規模の経済対策を表明': 'Primeiro-ministro anuncia pacote econômico de 20 trilhões de ienes',
            '習近平氏と会談へ': 'Primeiro-ministro deve se reunir com Xi Jinping'};
        return JSON.stringify([[[q.split('\n').map(l => map[l] ?? l).join('\n'), q]], null, 'zh-CN']);
    };
    const cjk = await client.translate(['首相、20兆円規模の経済対策を表明', '習近平氏と会談へ'], 'ja', 'pt', null, 5000);
    ok(cjk?.[0] === 'Primeiro-ministro anuncia pacote econômico de 20 trilhões de ienes' && cjk.langs[0] === 'ja' && cjk[1] && cjk.langs[1] === 'ja',
        `japonês traduzido e marcado como japonês (${cjk?.langs?.join()})`);
    client.fetchText = async url => {
        calls.push(url);
        const q = decodeURIComponent(url.match(/[?&]q=([^&]*)/)[1]);
        return JSON.stringify([[[`pt:${q}`, q]], null, 'en']);
    };
    calls.length = 0;
    const again = await client.translate(['Israel And Hamas Agree To New Ceasefire Talks'], 'en', 'pt', null, 5000);
    ok(again?.[0] === out[0] && !calls.length, 'a mesma manchete não é traduzida de novo');
    await sleep(10);
    client._saveTranslations();
    await client._writeChain;
    client.destroy();
    client = newClient();
    await client.ready;
    ok(client.translations.get('pt|Israel And Hamas Agree To New Ceasefire Talks')?.text === out[0], 'traduções guardadas em disco');

    // Tradução por IA: um pedido para o lote, guardado; chave recusada não é reenviada.
    const posts = [];
    client._request = async (method, url, req) => {
        posts.push({url, body: req.json, key: req.headers?.['x-goog-api-key']});
        const n = req.json.contents[0].parts[0].text.split('\n').filter(l => /^\d+\. /.test(l)).length;
        return {status: 200, text: JSON.stringify({candidates: [{content: {parts: [{text: JSON.stringify(Array.from({length: n}, (_, i) => `Manchete ${i + 1} traduzida pela IA.`))}]}}]})};
    };
    const items = [{text: 'Baku-Tbilisi train services increase', from: 'en'}, {text: 'Выборы в Грузии', from: 'ru'}];
    const ai = await client.aiTranslate(items, 'pt', {apiKey: 'chave', country: 'Geórgia'});
    ok(ai[0] === 'Manchete 1 traduzida pela IA' && ai[1] === 'Manchete 2 traduzida pela IA' && posts.length === 1 && posts[0].key === 'chave' && !/chave/.test(posts[0].url),
        'IA: um pedido para o lote, chave no cabeçalho, sem ponto final');
    const ai2 = await client.aiTranslate(items, 'pt', {apiKey: 'chave'});
    ok(ai2[1] === 'Manchete 2 traduzida pela IA' && posts.length === 1, 'IA: o lote já traduzido não é pedido de novo');
    client._request = async () => ({status: 403, text: JSON.stringify({error: {status: 'PERMISSION_DENIED', message: 'API key not valid'}})});
    const bad = await client.aiTranslate([{text: 'Outra manchete', from: 'en'}], 'pt', {apiKey: 'ruim'});
    let asked = false;
    client._request = async () => { asked = true; return {status: 500, text: '{}'}; };
    await client.aiTranslate([{text: 'Mais uma', from: 'en'}], 'pt', {apiKey: 'ruim'});
    ok(bad[0] === null && !asked, 'IA: chave recusada fica a tradução automática e não é reenviada');
    ok((await client.aiTranslate([{text: 'Sem chave', from: 'en'}], 'pt', {apiKey: ''}))[0] === null, 'IA: sem chave, nada é pedido');
    client.destroy();
}

async function cableTests() {
    const sample = name => new TextDecoder().decode(GLib.file_get_contents(GLib.build_filenamev([GLib.get_current_dir(), 'testes', 'amostras', name]))[1]);
    let client = newClient();
    await client.ready;
    for (const f of [client._cablesFile, client._cableDetailFile]) {
        try { f.delete(null); } catch (_e) { /* não existia */ }
    }
    const urls = [];
    client.fetchText = async url => {
        urls.push(url);
        if (url.endsWith('/cable-geo.json')) return sample('cable-geo.json');
        if (url.endsWith('/2africa.json')) return sample('cable-2africa.json');
        throw new Error('404');
    };
    const [a, b] = await Promise.all([client.cables(), client.cables()]);
    ok(a?.cables?.length === 4 && a === b && urls.length === 1 && urls[0] === 'https://www.submarinecablemap.com/api/v3/cable/cable-geo.json',
        'mapa dos cabos: um download só, mesmo com dois pedidos ao mesmo tempo');
    const again = await client.cables();
    ok(again === a && urls.length === 1, 'dentro de 30 dias: nada é baixado de novo');
    const detail = await client.cableDetail('2africa');
    ok(detail.owners.includes('Meta') && detail.landings.length === 12, `detalhes ao clicar: ${detail.owners.slice(0, 3).join(', ')}…`);
    await client.cableDetail('2africa');
    ok(urls.filter(u => u.endsWith('/2africa.json')).length === 1, 'detalhes guardados (um pedido por cabo)');
    let rejected = false;
    try { await client.cableDetail('../etc/passwd'); } catch (_e) { rejected = true; }
    ok(rejected && !urls.some(u => u.includes('etc')), 'id estranho: recusado sem pedir nada');
    await sleep(10);
    await client._writeChain;
    client.destroy();

    // Da próxima vez, tudo vem do disco (sem rede).
    client = newClient();
    await client.ready;
    client.fetchText = async url => { urls.push(url); throw new Error('offline'); };
    const before = urls.length;
    const disk = await client.cables();
    const diskDetail = await client.cableDetail('2africa');
    ok(disk?.cables?.length === 4 && diskDetail?.owners?.length === 9 && urls.length === before, 'mapa e detalhes lidos do disco, sem rede');
    // Mapa vencido e sem rede: fica a cópia antiga; a tentativa seguinte espera 30 min.
    client._cableData.at -= 31 * 24 * 3600 * 1000;
    const stale = await client.cables();
    const tries = urls.length;
    await client.cables();
    ok(stale?.cables?.length === 4 && tries === before + 1 && urls.length === tries, 'mapa vencido sem rede: vale a cópia antiga e não insiste');
    ok((await client.cables({keepStale: true})) === stale && urls.length === tries, 'dados móveis: a cópia antiga serve, sem baixar');
    client.destroy();
}

main().catch(e => { fails++; print(`ERRO ${e}\n${e.stack}`); }).finally(() => {
    for (const c of hanging) try { c.close(null); } catch (_) {}
    service.stop();
    GLib.spawn_command_line_sync(`rm -rf ${dir}`);
    print(fails ? `${fails} falha(s)` : 'cliente GJS: todos os testes passaram');
    loop.quit();
});
loop.run();
