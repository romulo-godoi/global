// Ciclo de vida da extensão num GNOME Shell de mentira (sem GJS): ativar, desenhar, buscar
// o top 10, cache limpo, opções mudadas, rede que cai e volta, suspender o computador,
// bloquear e desbloquear, dois monitores, conexão tarifada. Confere também que nenhum
// temporizador sobra depois de desativar.
// Uso: node --import ./testes/simulador/loader.mjs testes/simulador/ciclo.test.mjs
import {fileURLToPath} from 'node:url';
import {clock, advance, flush, sleepFor, net, stats} from './gi-core.mjs';
import {shell} from './shell-stub.mjs';
import {calls, cancelled} from './fake-news.mjs';
import {state as cairo} from './cairo-stub.mjs';
const dir = process.argv[2] ?? fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
shell.dir = dir;
const errors = [];
console.error = (...a) => errors.push(a.map(x => x?.stack ?? String(x)).join(' '));
process.on('unhandledRejection', e => errors.push(`rejeição sem tratamento: ${e?.stack ?? e}`));
const {default: Ext} = await import(`${dir}/extension.js`);
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log(`${c ? '  ok  ' : ' FALHA'}  ${m}`); };
const world = (extra = {}, age = 0) => ({result: {items: [{title: 'Manchete A', link: 'https://x.example/a', source: 'S', date: Date.now(), country: 'BR', links: []},
    {title: 'Manchete B', link: 'https://x.example/b', source: 'T', date: Date.now(), country: 'FR', links: []}], at: Date.now() - age, perspective: 'international', sourceCount: 3, regionCount: 2},
    cached: false, stale: false, ...extra});
const timerOf = id => clock.sources.get(id);
const fresh = async (prep = () => {}) => {
    shell.settings = null; shell.locked = false; shell.monitors = [{x: 0, y: 0, width: 1920, height: 1080, index: 0}];
    net.network_available = true; net.network_metered = false;
    calls.world.length = calls.load.length = calls.weather.length = 0; calls.cables = 0;
    const ext = new Ext();
    const s = ext.getSettings();
    s.set_boolean('onboarding-done', true);
    prep(s);
    ext.enable();
    await flush();
    return ext;
};
const paint = ext => { for (const l of ext._layers) for (const a of [l._bg, l._globe, l._overlay]) a.emit('repaint'); };
const stop = async ext => { ext.disable(); await flush(); };

console.log('\n1. Ativar, desenhar e desativar');
{
    const ext = await fresh();
    ok(ext._layers?.length === 1, 'uma camada criada no monitor principal');
    paint(ext);
    await advance(3100);
    ok(calls.world.length === 1, 'top 10 pedido 3 s depois de ativar');
    calls.world[0].resolve(world());
    await flush();
    paint(ext);
    const t = timerOf(ext._worldRefreshId);
    ok(t && Math.abs(t.ms - 30 * 60000) < 2000, `próxima atualização em ${t ? Math.round(t.ms / 60000) : '?'} min (intervalo das preferências: 30)`);
    await stop(ext);
    ok(clock.sources.size === 0, `nenhum temporizador sobrando depois de desativar (${clock.sources.size})`);
    ok(errors.length === 0, `nenhum erro registrado${errors.length ? ': ' + errors[0].slice(0, 300) : ''}`);
}

console.log('\n2. Lista ainda em dia vinda do cache (ex.: ao desbloquear a tela)');
{
    const ext = await fresh();
    await advance(3100);
    calls.world[0].resolve(world({cached: true}, 20 * 60000));
    await flush();
    const t = timerOf(ext._worldRefreshId);
    ok(t && t.ms < 11 * 60000, `lista com 20 min de idade: próxima busca em ${t ? (t.ms / 60000).toFixed(1) : '?'} min (ela vence em 10)`);
    await stop(ext);
}

console.log('\n3. Cache limpo nas preferências durante a busca do top 10');
{
    const ext = await fresh();
    await advance(3100);
    calls.world[0].reject(cancelled());
    await flush();
    ok(ext._worldInfo?.loading !== true || calls.world.length === 2, 'o painel não fica preso em "Atualizando…"');
    ok(calls.world.length === 2, 'a busca é refeita em seguida');
    await stop(ext);
}

console.log('\n4. Opção mudada durante a busca (perspectiva nacional)');
{
    const ext = await fresh(s => s.set_string('home-country', 'BR'));
    await advance(3100);
    ext.getSettings().set_string('world-perspective', 'national');
    await flush();
    calls.world[0].resolve(world());
    await flush();
    ok(calls.world.length === 2 && calls.world[1].options.perspective === 'national', 'o top 10 é refeito com a opção nova, sem esperar o próximo intervalo');
    await stop(ext);
}

console.log('\n5. Sem rede ao ativar; a rede volta depois');
{
    const ext = await fresh(s => s.set_strv('favorites', ['BR', 'JP']));
    net.network_available = false;
    await advance(3100);
    calls.world[0].reject(Object.assign(new Error('sem rede'), {kind: 'offline', offline: true}));
    await advance(26000); // passa a 1ª busca automática dos favoritos (25 s), sem rede
    ok(calls.load.length === 0, 'sem rede, os favoritos não são buscados');
    const before = calls.world.length;
    net.network_available = true; net.emit();
    await advance(6000);
    ok(calls.world.length === before + 1, 'rede de volta: o top 10 é buscado em segundos');
    ok(calls.load.length >= 1, 'rede de volta: os favoritos também');
    await stop(ext);
    ok(clock.sources.size === 0, `nenhum temporizador sobrando (${clock.sources.size})`);
}

console.log('\n6. Relógio de cada minuto, antes e depois de suspender o computador');
{
    const ext = await fresh();
    const ticks = [];
    const real = ext._minute.bind(ext);
    ext._minute = () => { ticks.push(clock.wall % 60000); real(); };
    await advance(3100);
    calls.world[0].resolve(world());
    await advance(3 * 60000);
    ok(ticks.length === 3 && ticks.every(t => t < 1500), `acordado: vira ${ticks.map(t => (t / 1000).toFixed(1)).join(' s, ')} s depois de cada minuto`);
    sleepFor(3 * 3600000 + 37000); // 3 h 0 min 37 s suspenso
    ticks.length = 0;
    const worldBefore = calls.world.length;
    await advance(3 * 60000);
    const late = ticks.slice(1);
    ok(late.length >= 2 && late.every(t => t < 1500), `depois de suspender: vira ${late.map(t => (t / 1000).toFixed(1)).join(' s, ')} s depois de cada minuto`);
    ok(calls.world.length === worldBefore + 1, 'depois de 3 h suspenso, o top 10 (vencido) é buscado ao acordar, sem esperar o prazo antigo');
    await stop(ext);
}

console.log('\n7. Desativar no meio de uma busca e ativar de novo (bloquear e desbloquear a tela)');
{
    const ext = await fresh();
    await advance(3100);
    const old = calls.world[0];
    ext.disable();
    ok(clock.sources.size === 0 || [...clock.sources.values()].every(s => s.kind === 'idle'), 'desativada: nenhum temporizador sobrando');
    ext.enable();
    await flush();
    await advance(3100);
    ok(calls.world.length === 2, 'reativada: o top 10 é pedido de novo (a busca antiga não trava a nova)');
    old.resolve(world());
    await flush();
    ok(ext._worldInfo?.loading === true, 'a resposta da busca antiga é ignorada');
    calls.world[1]?.resolve(world());
    await flush();
    const worldTimers = [...clock.sources.values()].filter(s => Math.abs(s.ms - 30 * 60000) < 2000).length;
    ok(worldTimers === 1, `um só temporizador do top 10 (${worldTimers})`);
    await stop(ext);
    ok(clock.sources.size === 0, `nenhum temporizador sobrando (${clock.sources.size})`);
}

console.log('\n8. Dois monitores: quadro de cada minuto');
{
    const ext = await fresh(s => s.set_boolean('show-on-all-monitors', true));
    shell.monitors = [{x: 0, y: 0, width: 1920, height: 1080, index: 0}, {x: 1920, y: 0, width: 2560, height: 1440, index: 1}];
    ext._createLayers();
    await flush();
    ok(ext._layers.length === 2, 'duas camadas');
    const globes = () => { for (const l of ext._layers) l._globe.emit('repaint'); };
    globes(); globes();
    const c0 = cairo.calls;
    for (let i = 0; i < 5; i++) globes();
    const per = Math.round((cairo.calls - c0) / 10);
    ok(per < 6000, `${per} chamadas de desenho por globo a cada minuto (vista parada)`);
    await stop(ext);
}

console.log('\n9. Conexão tarifada');
{
    const ext = await fresh();
    net.network_metered = true;
    await advance(3100);
    calls.world[0].resolve(world());
    await flush();
    const t = timerOf(ext._worldRefreshId);
    ok(t && t.ms >= 89 * 60000, `em dados móveis, o top 10 se atualiza sozinho a cada ${t ? Math.round(t.ms / 60000) : '?'} min (em vez de 30)`);
    await stop(ext);
}
console.log('\n10. Cartão de um país aberto sem rede; a rede volta');
{
    const ext = await fresh();
    await advance(3100);
    calls.world[0].resolve(world());
    await flush();
    const layer = ext._layers[0];
    net.network_available = false;
    layer.selectCountry(ext.countryByCode('JP'));
    await flush();
    ok(calls.load.length === 1, 'manchete do Japão pedida');
    calls.load[0].reject(Object.assign(new Error('Sem conexão com a internet.'), {kind: 'offline', offline: true}));
    await flush();
    paint(ext);
    net.network_available = true; net.emit();
    await advance(6000);
    ok(calls.load.length === 2, 'rede de volta: o cartão aberto tenta de novo sozinho');
    calls.load[1]?.resolve({result: {title: 'Manchete do Japão', link: 'https://x.example/jp', source: 'NHK', host: 'nhk.or.jp', date: Date.now(), via: 'Google', kind: 'top', lang: 'pt',
        outlets: 3, consulted: 4, extras: [{title: 'Outra', link: 'https://x.example/2', source: 'Asahi', date: Date.now(), lang: 'pt'}], at: Date.now()}, cached: false, stale: false});
    await flush();
    paint(ext);
    ok(layer._headline.text === 'Manchete do Japão', 'a manchete aparece no cartão');
    layer.tick();
    layer.closeCard();
    await advance(61000);
    await stop(ext);
    ok(clock.sources.size === 0, `nenhum temporizador sobrando (${clock.sources.size})`);
}
console.log('Apresentação com dois monitores e alternância de foco');
{
    const ext = await fresh(s => {
        s.set_boolean('onboarding-done', false);
        s.set_boolean('show-on-all-monitors', true);
        s.set_boolean('show-cables', true);
        s.set_boolean('show-weather', true);
        shell.monitors.push({x: 1920, y: 0, width: 1366, height: 768, index: 1});
    });
    await advance(30000);
    ok(ext._layers.length === 2 && ext._layers.every(l => !l._world?.visible && !l._search.entry.visible), 'colunas ocultas durante a apresentação');
    ok(!calls.world.length && !calls.weather.length && !calls.cables && !calls.load.length, 'apresentação sem consultas');
    ext.finishWelcome();
    await flush();
    ok(ext._layers.every(l => l._search.entry.visible), 'busca disponível em ambos os monitores');
    const search = ext._layers[0]._search;
    search.entry.text = 'Brasil';
    search.entry.clutter_text.emit('key-focus-out');
    search.entry.clutter_text.emit('key-focus-in');
    await advance(250);
    ok(search.list.visible && !search._blurId, 'retorno rápido do foco preserva a busca');
    await stop(ext);
    ok(!clock.sources.size, 'sem temporizadores depois da apresentação');
}
console.log(`\n${fails ? `${fails} verificação(ões) falharam` : 'simulação: tudo certo'}; erros registrados: ${errors.length}`);
if (errors.length) console.log(errors.slice(0, 3).map(e => e.slice(0, 600)).join('\n---\n'));
process.exit(fails || errors.length ? 1 : 0);
