// GJS/GNOME Shell de mentira, o bastante para exercitar a lógica de extension.js no Node.
import fs from 'node:fs';
import Cairo from './cairo-stub.mjs';

// ---------- relógio virtual ----------
export const clock = {wall: Date.UTC(2026, 10, 9, 12, 0, 20), mono: 1e6, seq: 1, sources: new Map(), created: 0};
const RealDate = Date;
globalThis.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(clock.wall); }
    static now() { return clock.wall; }
};
const addSource = (ms, fn, kind) => { const id = clock.seq++; clock.created++; clock.sources.set(id, {at: clock.mono + ms, fn, kind, ms}); return id; };
export async function flush() { for (let i = 0; i < 30; i++) await new Promise(r => setImmediate(r)); }
// Avança o tempo (relógio e temporizadores juntos), disparando o que vencer.
export async function advance(ms) {
    const end = clock.mono + ms;
    for (;;) {
        await flush();
        let next = null;
        for (const [id, s] of clock.sources) if (s.at <= end && (!next || s.at < next.s.at)) next = {id, s};
        if (!next) break;
        const step = Math.max(0, next.s.at - clock.mono);
        clock.mono += step; clock.wall += step;
        clock.sources.delete(next.id);
        const again = next.s.fn();
        if (again === true) clock.sources.set(next.id, {...next.s, at: clock.mono + next.s.ms});
    }
    clock.wall += end - clock.mono; clock.mono = end;
    await flush();
}
// Computador suspenso: a hora anda, os temporizadores não.
export function sleepFor(ms) { clock.wall += ms; }

const enumProxy = name => new Proxy({}, {get: (_t, k) => (typeof k === 'symbol' ? undefined : `${name}.${k}`)});
const nsProxy = (name, base = {}) => new Proxy(base, {get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : enumProxy(`${name}.${k}`))});

// ---------- atores ----------
const DATA = new Set(['style', 'label', 'accessible_name', 'vadjustment', 'mapped', 'y_align', 'x_align', 'translation_y', 'vscrollbar_policy',
    'then', 'toJSON', 'length', 'menu', 'child', 'style_class', 'hint_text', 'toggle_mode', 'can_focus', 'x_expand', 'orientation', 'gicon', 'icon_name']);
export const stats = {actors: 0, destroyed: 0, repaints: 0};
export class Actor {
    constructor(props = {}) {
        stats.actors++;
        this.__signals = []; this.__children = []; this.__parent = null;
        Object.assign(this, {visible: true, width: 0, height: 0, x: 0, y: 0, opacity: 255, text: '', hover: false, checked: false, reactive: false}, props);
    }
    get clutter_text() { return (this.__ct ??= new Actor()); }
    connect(sig, fn) { this.__signals.push({sig, fn}); return this.__signals.length; }
    connectObject(...args) { for (let i = 0; i + 1 < args.length; i += 2) if (typeof args[i] === 'string') this.__signals.push({sig: args[i], fn: args[i + 1]}); }
    emit(sig, ...a) { let r; for (const s of [...this.__signals]) if (s.sig === sig) r = s.fn(this, ...a); return r; }
    add_child(c) { this.__children.push(c); c.__parent = this; }
    remove_child(c) { this.__children = this.__children.filter(x => x !== c); c.__parent = null; }
    get_children() { return [...this.__children]; }
    get_n_children() { return this.__children.length; }
    destroy_all_children() { for (const c of [...this.__children]) c.destroy(); }
    destroy() {
        if (this.__destroyed) return;
        this.__destroyed = true; stats.destroyed++;
        this.emit('destroy');
        for (const c of [...this.__children]) c.destroy();
        this.__parent?.remove_child(this);
    }
    set_position(x, y) { this.x = x; this.y = y; }
    set_size(w, h) { this.width = w; this.height = h; }
    set_width(w) { this.width = w; } set_height(h) { this.height = h; }
    get_width() { return this.width; } get_height() { return this.height; }
    show() { this.visible = true; } hide() { this.visible = false; }
    ease(p) { const {onComplete, duration, mode, ...rest} = p; Object.assign(this, rest); onComplete?.(); }
    get_preferred_height() { return [0, 20]; } get_preferred_width() { return [0, 50]; }
    get_stage() { return null; } is_mapped() { return false; }
    queue_repaint() { stats.repaints++; this.__dirty = true; }
    get_context() { return new Cairo.Context(new Cairo.ImageSurface(0, this.width, this.height)); }
    transform_stage_point(x, y) { return [true, x, y]; }
    set_child_below_sibling() {}
}
Object.setPrototypeOf(Actor.prototype, new Proxy({}, {get(_t, k) {
    if (typeof k === 'symbol' || k.startsWith('_') || DATA.has(k)) return undefined;
    return function () {};
}}));
const St = nsProxy('St', {});
for (const name of ['Widget', 'BoxLayout', 'Label', 'Button', 'Entry', 'Icon', 'DrawingArea', 'ScrollView']) St[name] = class extends Actor {};

// ---------- GLib ----------
const GLib = nsProxy('GLib', {
    SOURCE_REMOVE: false, SOURCE_CONTINUE: true, PRIORITY_DEFAULT: 0, PRIORITY_LOW: 300, PRIORITY_DEFAULT_IDLE: 200,
    timeout_add: (_p, ms, fn) => addSource(ms, fn, 'timeout'),
    timeout_add_seconds: (_p, s, fn) => addSource(s * 1000, fn, 'timeout'),
    idle_add: (_p, fn) => addSource(0, fn, 'idle'),
    source_remove: id => { if (!clock.sources.delete(id)) throw new Error(`source_remove(${id}): fonte inexistente`); return true; },
    get_monotonic_time: () => clock.mono * 1000,
    getenv: () => null,
    file_test: p => fs.existsSync(p),
    build_filenamev: parts => parts.join('/'),
    get_user_cache_dir: () => '/tmp/gv-sim-cache',
    filename_to_uri: p => `file://${p}`,
    get_language_names: () => ['pt_BR.UTF-8', 'pt_BR', 'pt', 'C'],
    TimeZone: {new_identifier: id => ({id, get_identifier: () => id}), new_local: () => ({get_identifier: () => 'America/Sao_Paulo'})},
    DateTime: {new_now_utc: () => { const d = new Date(clock.wall); const mk = off => ({get_hour: () => (d.getUTCHours() + off + 24) % 24, get_minute: () => d.getUTCMinutes(),
        get_utc_offset: () => off * 3600e6, get_year: () => d.getUTCFullYear(), get_day_of_year: () => 100, to_timezone: z => mk(z.id === 'America/Sao_Paulo' ? -3 : 0)}); return mk(0); }},
    Error: class extends Error { constructor(domain, code, msg) { super(msg); this.domain = domain; this.code = code; } matches(d, c) { return this.domain === d && this.code === c; } },
});

// ---------- Gio ----------
class Cancellable {
    constructor() { this.c = false; this.h = new Map(); this.n = 1; }
    cancel() { if (this.c) return; this.c = true; for (const fn of [...this.h.values()]) fn(); }
    is_cancelled() { return this.c; }
    connect(fn) { const id = this.n++; this.h.set(id, fn); if (this.c) fn(); return id; }
    disconnect(id) { this.h.delete(id); }
}
export const net = {network_available: true, network_metered: false, handlers: new Map(), n: 1,
    connect(_sig, fn) { const id = this.n++; this.handlers.set(id, fn); return id; }, disconnect(id) { this.handlers.delete(id); },
    emit() { for (const fn of [...this.handlers.values()]) fn(); }};
const Gio = nsProxy('Gio', {
    Cancellable,
    IOErrorEnum: enumProxy('IOErrorEnum'),
    NetworkMonitor: {get_default: () => net},
    File: {new_for_path: path => ({
        load_contents_async(_c, cb) { setImmediate(() => cb(this, path)); },
        load_contents_finish(p) { return [true, new Uint8Array(fs.readFileSync(p))]; },
        query_info_async(_a, _f, _p, _c, cb) { setImmediate(() => cb(this, null)); },
        query_info_finish() { throw new Error('sem link'); },
    })},
    FileIcon: {new: () => ({})},
    Settings: class { constructor() {} get_string() { return '24h'; } connect() { return 1; } disconnect() {} },
    AppInfo: {launch_default_for_uri() {}},
});
// ---------- Soup de mentira: rotas definidas pelo teste ----------
export const soup = {routes: [], requests: [], route(url) { return this.routes.find(r => r.test(url)) ?? null; }};
class Bytes { constructor(d) { this.d = d; } get_data() { return this.d; } }
GLib.Bytes = Bytes;
class Stream {
    constructor(body) { this.body = body; this.done = false; }
    read_bytes_async(_n, _p, _c, cb) { const chunk = this.done ? new Uint8Array() : this.body; this.done = true; setImmediate(() => cb(this, chunk)); }
    read_bytes_finish(chunk) { return new Bytes(chunk); }
    close_async(_p, _c, cb) { setImmediate(() => cb(this, null)); }
    close_finish() {}
}
class Session {
    constructor(props) { Object.assign(this, props); }
    send_async(message, _p, cancellable, cb) {
        soup.requests.push(message);
        const route = soup.route(message.url);
        if (!route || route.never) {
            // Servidor que não responde: só termina se for cancelado.
            cancellable?.connect(() => setImmediate(() => cb(this, {error: new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, 'cancelado')})));
            return;
        }
        setImmediate(() => cb(this, {message, route}));
    }
    send_finish(res) {
        if (res.error) throw res.error;
        res.message.status_code = res.route.status ?? 200;
        res.message.resHeaders = {'content-type': res.route.type ?? 'application/rss+xml', ...res.route.headers};
        return new Stream(typeof res.route.body === 'string' ? new TextEncoder().encode(res.route.body) : res.route.body);
    }
    abort() {}
}
const Soup = {Session, Message: {new: (method, url) => ({method, url, reqHeaders: {}, resHeaders: {}, status_code: 0,
    get_request_headers() { return {append: (k, v) => { this.reqHeaders[k.toLowerCase()] = v; }}; },
    get_response_headers() { return {get_one: k => this.resHeaders[k.toLowerCase()] ?? null, get_content_type: () => [this.resHeaders['content-type'] ?? '', {}]}; },
    set_request_body_from_bytes() {}})}};
Gio.TlsError = {quark: () => 'tls'};
const fileStub = Gio.File.new_for_path;
Gio.File.new_for_path = path => ({...fileStub(path), get_parent() { return Gio.File.new_for_path(path.replace(/\/[^/]*$/, '')); }, get_basename: () => path.split('/').pop(),
    make_directory_async(_p, _c, cb) { setImmediate(() => cb(this, null)); }, make_directory_finish() {},
    replace_contents_bytes_async(_b, _e, _k, _f, _c, cb) { setImmediate(() => cb(this, null)); }, replace_contents_finish() {},
    delete_async(_p, _c, cb) { setImmediate(() => cb(this, null)); }, delete_finish() {}});
const GObject = {registerClass: (a, b) => b ?? a};
const Clutter = nsProxy('Clutter', {EVENT_STOP: true, EVENT_PROPAGATE: false});
const Meta = nsProxy('Meta', {BackgroundActor: class {}});
const Pango = nsProxy('Pango', {});
export const core = {St, GLib, Gio, GObject, Clutter, Meta, Pango, Soup};

// ---------- GSettings de mentira, com os padrões do schema ----------
export class Settings {
    constructor(xml) {
        this.v = new Map(); this.h = [];
        for (const m of xml.matchAll(/<key name="([^"]+)" type="([^"]+)">[\s\S]*?<default>([\s\S]*?)<\/default>/g)) {
            const [, name, type, raw] = m; const d = raw.trim();
            this.v.set(name, type === 'b' ? d === 'true' : type === 'i' || type === 'd' ? Number(d) : type === 'as' ? [] : d.replace(/^'|'$/g, ''));
        }
    }
    _get(k) { if (!this.v.has(k)) throw new Error(`chave inexistente: ${k}`); return this.v.get(k); }
    get_boolean(k) { return this._get(k); } get_string(k) { return this._get(k); } get_int(k) { return this._get(k); } get_double(k) { return this._get(k); }
    get_strv(k) { return [...this._get(k)]; }
    _set(k, val) { this._get(k); if (JSON.stringify(this.v.get(k)) === JSON.stringify(val)) return; this.v.set(k, val); for (const h of [...this.h]) if (h.sig === `changed::${k}`) h.fn(this, k); }
    set_boolean(k, v) { this._set(k, v); } set_string(k, v) { this._set(k, v); } set_int(k, v) { this._set(k, v); } set_double(k, v) { this._set(k, v); } set_strv(k, v) { this._set(k, v); }
    connectObject(sig, fn, obj) { this.h.push({sig, fn, obj}); }
    disconnectObject(obj) { this.h = this.h.filter(h => h.obj !== obj); }
    connect(sig, fn) { this.h.push({sig, fn}); return this.h.length; } disconnect() {}
    delay() {} apply() {}
}
