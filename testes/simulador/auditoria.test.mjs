// node --import ./testes/simulador/loader.mjs testes/simulador/auditoria.test.mjs
import assert from 'node:assert/strict';
import {clock, advance, flush} from './gi-core.mjs';
import {NewsClient} from '../../news.js';
import {CABLES_VERSION, parseCableDetail} from '../../cabos.js';
import {cycloneBasin, locateGrid, refineGrid} from '../../clima.js';
import {parseFeed, imageSize} from '../../rssParser.js';
import {modelOrder} from '../../contexto.js';
import {paintGlobe} from '../../painter.js';
import Cairo, {state} from './cairo-stub.mjs';
import {resolveWorld} from '../../sources.js';

for (const lat of [70, -70, 84, -84]) {
    const grid = locateGrid({lat, lon: 179});
    assert.ok(grid.every(p => Math.abs(p.lat - lat) < 5));
    assert.equal(new Set(grid.map(p => JSON.stringify(p))).size, grid.length);
}
assert.equal(refineGrid({lat: 85, lon: 0}).length, 15);
assert.equal(cycloneBasin(20, 178), 'typhoon');
assert.equal(parseCableDetail({id: 'Cabo-X'}).id, 'cabo-x');
const [item] = parseFeed('<feed><entry><title type="text" /><title>Caf&eacute; no Par&aacute;</title><link rel="self" href="https://x.test/self"/><link href="https://x.test/post" rel="alternate"/></entry></feed>');
assert.equal(item.title, 'Café no Pará');
assert.equal(item.link, 'https://x.test/post');
for (const marker of [0xda, 0xd9, 0xe0]) {
    const b = new Uint8Array(48);
    b.set([255,216,255,marker,0,0,255,192,0,17,8,2,1,3,1]);
    assert.equal(imageSize(b), null);
}
console.log('ok - clima, cabos, Atom e JPEG');
const cr = new Cairo.Context(new Cairo.ImageSurface(0, 400, 400));
const frame = {lon: 0, lat: 0, r: 130, cx: 200, cy: 200, markers: [], polygons: [], fast: true,
    now: new Date(), view: {x: 0, y: 0, w: 400, h: 400}};
function lines(cables) {
    state.log = [];
    paintGlobe(cr, {...frame, cables});
    return state.log.filter(a => a[0] === 'lineTo').length;
}
assert.equal(lines([{lines: [[[0, 0], [1, 1]]]}]) - lines([]), 1);
assert.equal(lines([{lines: [[[0, 0], [1, 1], [2, 2], [3, 3]]]}]) - lines([]), 2);
state.log = null;
console.log('ok - rotas de dois e quatro pontos no arraste');
const client = new NewsClient({cacheDir: '/tmp/globo-vivo-simulador-auditoria'});
await client.ready;
let reads = 0;
client._readJson = async () => {
    reads++;
    await flush();
    return {version: CABLES_VERSION, entries: {a: {at: Date.now(), detail: {id: 'a'}}, b: {at: Date.now(), detail: {id: 'b'}}}};
};
assert.deepEqual(await Promise.all(['a','b'].map(k => client.cableDetail(k))), [{id:'a'},{id:'b'}]);
assert.equal(reads, 1);
const events = [];
client._ensureCacheDir = async () => { events.push('mkdir'); };
client._weatherFile.replace_contents_bytes_async = function (bytes, e, k, f, c, cb) {
    events.push('save');
    cb(this, null);
};
client._request = async (_, url) => ({status: 200, text: JSON.stringify(new URL(url).searchParams.get('latitude').split(',').map(() => ({current: {cloud_cover: 10}})))});
await client.loadWeather();
await client._writeChain;
assert.deepEqual(events, ['mkdir','save']);
console.log('ok - inicialização concorrente e ordem da gravação do clima');
let posts = 0;
client._request = async () => {
    posts++;
    if (posts === 1) return {status: 404, text: '{"error":{"message":"model not found"}}'};
    if (posts === 2) throw Object.assign(new Error(), {kind: 'config'});
    return {status: 200, text: JSON.stringify({candidates: [{content: {parts: [{text:'["Manchete traduzida pela inteligência artificial"]'}]}}]})};
};
const translate = () => client.aiTranslate([{text: 'Train services increase', from: 'en'}], 'pt', {apiKey: 'fake'});
client.translations.set('ai|pt|Train services increase', {at: 0, text: 'vencida'});
assert.equal((await translate())[0], 'Manchete traduzida pela inteligência artificial');
await translate();
assert.equal(posts, 3);
assert.equal(client.contextModel, modelOrder()[1]);
client._unavailableModels = new Set(modelOrder());
client.translations.clear();
assert.deepEqual(await translate(), [null]);
assert.equal(posts, 3);
await client.clear();
assert.equal(client.weather, null);
assert.equal(client._cableDetails, null);
client.destroy();
console.log('ok - validade, modelos alternativos, cache e limpeza');
const waiting = new NewsClient({cacheDir: '/tmp/globo-vivo-simulador-auditoria'});
await waiting.ready;
waiting._lastHit.set('api.gdeltproject.org', Date.now());
const pending = assert.rejects(waiting.fetchText('https://api.gdeltproject.org/test', null, 45000));
await flush();
assert.ok(clock.sources.size >= 2);
waiting.destroy();
await pending;
await advance(1);
assert.equal(clock.sources.size, 0);
let calls = 0;
await assert.rejects(resolveWorld(null, {lang: 'pt', sources: [{id: 'a', name: 'a', alt: 'https://x.test/'}]},
    {online: () => false, fetch: async () => { calls++; throw Object.assign(new Error(), {kind: 'network'}); }}));
assert.equal(calls, 1);
console.log('ok - desligamento durante espera e perda de rede');
