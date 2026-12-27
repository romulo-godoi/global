// Cliente de rede do Globo Vivo: downloads com limite e prazo, tradução, cache em
// memória e em disco (para funcionar sem conexão) e consultas compartilhadas com
// assinaturas independentes (cada consumidor cancela só a própria participação).
import Gio from 'gi://Gio';
import {logError, logDebug} from './log.js';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';
import {decodeBody, imageSize, pageImage, parseFeed} from './rssParser.js';
import {directLinks, imageSearchPlan, matchImage, normalize} from './sources.js';
import {parseGdelt, resolveHeadline, resolveWorld, parseGoogleTranslate, parseMyMemory, baseLang, newsLang} from './sources.js';
import {sourcesTag} from './fontes.js';
import {_, LANGUAGES} from './i18n.js';
import {weatherGrid, chunks, gridURL, parseGrid, pointURL, parsePoint, WEATHER_TTL, POINT_TTL,
    cycloneHotspots, refineGrid, refineURL, parseRefine, classifyCyclone, gridEvents, mergeEvents,
    locateTargets, locateGrid, locateURL, parseLocate, locateEvent, cycloneFineGrid, refineCyclone} from './clima.js';
import {modelOrder, buildContextRequest, parseGeminiResponse, parseGeminiError, contextKey, CONTEXT_MESSAGES,
    buildTranslateRequest, parseTranslateResponse} from './contexto.js';
import {prepareHeadline, polishTranslation, acceptable, sourceLanguage} from './traduz.js';
import {CABLE_GEO_URL, CABLES_TTL, CABLES_VERSION, cableURL, parseCableGeo, parseCableDetail} from './cabos.js';

const MAX_BYTES = 768 * 1024;
const KEEP_MS = 48 * 3600 * 1000;
const MAX_ENTRIES = 160;
const CONTEXT_TTL = 24 * 3600 * 1000;
const TRANSLATION_TTL = 14 * 24 * 3600 * 1000;
const CACHE_VERSION = 6; // 6: manchetes em chinês e japonês que ficaram sem tradução na 4.5
// Fonte que falha 3 vezes seguidas é pausada por 2 h (o dobro a cada nova série, até 24 h);
// com reserva (busca do Google), a reserva é usada enquanto isso.
const PAUSE_AFTER = 3;
const PAUSE_MS = 2 * 3600 * 1000, PAUSE_MAX_MS = 24 * 3600 * 1000;
const STAGE_TIMEOUT_MS = 12000;
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) GloboVivoGNOME/4';
// Contexto por IA: prazo de cada tentativa. A 1ª é mais curta; se ela não responder, a
// conexão é descartada e a 2ª vai por uma conexão nova.
const AI_TIMEOUTS_MS = [22000, 35000];
// Imagens das notícias: baixadas só ao abrir a notícia, reduzidas e guardadas em disco.
const IMAGE_MAX_BYTES = 3 * 1024 * 1024;
const IMAGE_SIZE = 720;           // lado maior depois de reduzir
const IMAGE_CACHE_FILES = 80;     // ~4 MB em disco
const IMAGE_TIMEOUT_MS = 10000;
// Intervalo mínimo entre consultas ao mesmo servidor (o GDELT pede 1 a cada 5 s).
const HOST_GAP = {'api.gdeltproject.org': 5500, 'translate.googleapis.com': 150, 'api.mymemory.translated.net': 400,
    'news.google.com': 200, 'api.open-meteo.com': 300};

// Idiomas pedidos aos servidores: o do usuário, depois o inglês (antes ia sempre o
// português do Brasil, para qualquer idioma escolhido).
export function acceptLanguage(lang) {
    const locale = LANGUAGES[baseLang(lang)]?.locale ?? 'en';
    const base = locale.split('-')[0];
    const parts = [locale];
    if (base !== locale) parts.push(`${base};q=0.9`);
    if (base !== 'en') parts.push('en;q=0.8');
    return parts.join(',');
}

function cancelledError() {
    return new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, 'Operação cancelada');
}

export function isCancelled(error) {
    return error?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) ?? false;
}

function tagged(kind, message) {
    const e = new Error(message);
    e.kind = kind;
    return e;
}

const NETWORK_CODES = ['NETWORK_UNREACHABLE', 'HOST_UNREACHABLE', 'CONNECTION_REFUSED', 'CONNECTION_CLOSED',
    'NOT_CONNECTED', 'BROKEN_PIPE', 'PROXY_FAILED', 'PROXY_NOT_ALLOWED', 'PROXY_NEED_AUTH',
    'PROXY_AUTH_FAILED', 'HOST_NOT_FOUND'].map(n => Gio.IOErrorEnum[n]).filter(c => c !== undefined);

// Converte erros do GIO/Soup em categorias compreensíveis.
export function classifyError(e) {
    if (e?.kind) return e;
    if (e?.matches?.(Gio.ResolverError, Gio.ResolverError.NOT_FOUND) ||
        e?.matches?.(Gio.ResolverError, Gio.ResolverError.TEMPORARY_FAILURE) ||
        e?.matches?.(Gio.ResolverError, Gio.ResolverError.INTERNAL))
        return tagged('network', `name resolution failed (${e.message})`);
    if (e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.TIMED_OUT))
        return tagged('timeout', 'timed out');
    if (NETWORK_CODES.some(code => e?.matches?.(Gio.IOErrorEnum, code)))
        return tagged('network', e.message);
    if (e?.domain !== undefined && e?.domain === Gio.TlsError?.quark?.())
        return tagged('server', `TLS: ${e.message}`);
    return tagged('other', e?.message ?? String(e));
}

const utf8 = new TextDecoder(), encoder = new TextEncoder();

function delay(ms, cancellable) {
    return new Promise((resolve, reject) => {
        if (cancellable?.is_cancelled()) {
            reject(cancelledError());
            return;
        }
        let cancelId = 0;
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(1, Math.round(ms)), () => {
            if (cancelId) cancellable.disconnect(cancelId);
            resolve();
            return GLib.SOURCE_REMOVE;
        });
        if (cancellable) {
            cancelId = cancellable.connect(() => {
                GLib.source_remove(id);
                // Desconectar dentro do próprio callback trava o GCancellable: adiar.
                GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    cancellable.disconnect(cancelId);
                    return GLib.SOURCE_REMOVE;
                });
                reject(cancelledError());
            });
        }
    });
}

// Liga `outer` → `inner` (cancelar o externo cancela o interno). Devolve a função de desligar.
// GdkPixbuf é carregado só quando a primeira foto é pedida. Se o sistema não tiver a
// biblioteca, as fotos ficam desligadas e o resto da extensão funciona normalmente.
let GdkPixbuf = null;
let pixbufLoading = null;
function loadPixbuf() {
    pixbufLoading ??= import('gi://GdkPixbuf').then(m => {
        GdkPixbuf = m.default;
        return GdkPixbuf;
    }).catch(() => null);
    return pixbufLoading;
}

let webp = null;
function webpSupported() {
    if (webp === null) {
        try {
            webp = !!GdkPixbuf && GdkPixbuf.Pixbuf.get_formats().some(f => f.get_name() === 'webp');
        } catch (_e) {
            webp = false;
        }
    }
    return webp;
}

function chain(outer, inner) {
    if (!outer) return () => {};
    const id = outer.connect(() => inner.cancel());
    return () => {
        if (id) GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            outer.disconnect(id);
            return GLib.SOURCE_REMOVE;
        });
    };
}

function bytePrefix(text, limit) {
    let out = '';
    for (const char of text) {
        limit -= encoder.encode(char).length;
        if (limit < 0) break;
        out += char;
    }
    return out;
}

export class NewsClient {
    constructor({cacheDir = null, ttlMinutes = 30, lang = 'en'} = {}) {
        this._acceptLanguage = acceptLanguage(lang);
        // Até ~40 fontes do mundo em paralelo: mais conexões no total, poucas por servidor.
        this.session = new Soup.Session({timeout: 12, idle_timeout: 30, user_agent: USER_AGENT, max_conns_per_host: 3, max_conns: 24});
        this.ttl = ttlMinutes * 60000;
        this.cache = new Map();
        this.translations = new Map();
        this.inflight = new Map();
        this._jobs = new Set();
        this._fetchOps = new Map();
        this._feeds = new Map();
        this._translationJobs = new Map();
        this._lastHit = new Map();
        this._health = new Map(); // fonte → {fails, strikes, until}
        this._listeners = new Set();
        this._generation = 0;
        this._saveId = 0;
        this._writeChain = Promise.resolve();
        this._destroyed = false;
        const dir = cacheDir ?? GLib.build_filenamev([GLib.get_user_cache_dir(), 'globo-vivo']);
        this._cacheFile = Gio.File.new_for_path(GLib.build_filenamev([dir, 'headlines.json']));
        this._contextFile = Gio.File.new_for_path(GLib.build_filenamev([dir, 'contexts.json']));
        this._translationFile = Gio.File.new_for_path(GLib.build_filenamev([dir, 'translations.json']));
        this._cablesFile = Gio.File.new_for_path(GLib.build_filenamev([dir, 'cables.json']));
        this._cableDetailFile = Gio.File.new_for_path(GLib.build_filenamev([dir, 'cable-details.json']));
        this._cableData = null;
        this._cablesJob = null;
        this._cablesFailedAt = 0;
        this._cableDetails = null;
        this._cableDetailJobs = new Map();
        this._trSaveId = 0;
        this._aiTrInflight = new Map();
        this._cacheDirReady = false;
        this._weatherFile = Gio.File.new_for_path(GLib.build_filenamev([dir, 'weather.json']));
        this.weather = null;          // {points, at}
        this._weatherJob = null;
        this._pointWeather = new Map(); // "lat|lon" → {data, at}
        this._pointJobs = new Map();    // "lat|lon" → pedido em andamento
        this._weatherOps = new Set();
        this.contexts = new Map();
        this._ctxInflight = new Map();
        this._ctxCancellables = new Set();
        this._ctxSaveId = 0;
        this._badKey = null;
        this._aiCooldown = 0;
        this._noGrounding = false;
        this._noThinking = new Set();
        this._unavailableModels = new Set();
        this._modelListeners = new Set();
        this.contextModel = null; // último modelo que respondeu
        this._ai = null;
        this.aiTimeouts = AI_TIMEOUTS_MS;
        this._imageDir = GLib.build_filenamev([dir, 'images']);
        this._imageInflight = new Map();
        this._imageFailed = new Set();
        this._imageOps = new Set();
        this._imageIndex = null;
        this._storyImages = new Map();   // história → endereço da foto (ou null: não tem)
        this._storyImageJobs = new Map();
        this._translationsReady = this._loadTranslations();
        this.ready = Promise.all([this._loadDisk(), this._loadContexts(), this._loadWeather(), this._translationsReady]);
    }

    get online() {
        try { return Gio.NetworkMonitor.get_default().network_available; } catch (_e) { return true; }
    }

    get metered() {
        try { return Gio.NetworkMonitor.get_default().network_metered; } catch (_e) { return false; }
    }

    setTTL(minutes) { this.ttl = Math.max(5, minutes) * 60000; }

    // Idioma do usuário (cabeçalho Accept-Language dos pedidos).
    setLanguage(lang) { this._acceptLanguage = acceptLanguage(lang); }

    // Ouvintes recebem (código do país, chave) quando uma manchete nova é guardada,
    // e (null, null) quando o cache é limpo.
    onUpdate(callback) {
        this._listeners.add(callback);
        return () => this._listeners.delete(callback);
    }

    _notify(code, key) {
        for (const fn of [...this._listeners]) {
            try { fn(code, key); } catch (e) { logError(e, 'news listener'); }
        }
    }

    // A identidade inclui idioma, tradução e as fontes habilitadas.
    key(country, options) {
        const lang = newsLang(options.lang);
        const sources = `${options.bing === false ? '' : 'b'}${options.gdelt === false ? '' : 'g'}`;
        return `${country.c}|${lang}|${options.translate === false ? 'o' : 't'}|${sources || '-'}|${sourcesTag(options)}|${options.home ?? ''}`;
    }

    peek(country, options) {
        return this.cache.get(this.key(country, options)) ?? null;
    }

    invalidate(country, options) {
        const entry = this.cache.get(this.key(country, options));
        if (entry) entry.at = 0;
    }

    // Limpa tudo. Consultas e gravações iniciadas antes não conseguem repovoar o cache.
    clear() {
        this._generation++;
        this._feeds.clear();
        this._translationJobs.clear();
        for (const cancel of this._fetchOps.values()) cancel();
        for (const ops of [this._weatherOps, this._imageOps, this._ctxCancellables])
            for (const op of ops) op.cancel();
        this._cableDetailsReady = this._cablesJob = this._weatherJob = this.weather = null;
        this._cablesFailedAt = 0;
        for (const map of [this._pointWeather, this._pointJobs, this._storyImages, this._storyImageJobs,
            this._imageFailed, this._imageInflight, this._cableDetailJobs, this._aiTrInflight, this._ctxInflight]) map.clear();
        const images = this._imageIndexReady();
        this._imageIndex = this._queueDisk(async () => {
            const index = await images;
            for (const name of index.keys()) {
                const file = Gio.File.new_for_path(GLib.build_filenamev([this._imageDir, name]));
                await new Promise(resolve => file.delete_async(GLib.PRIORITY_LOW, null, (f, res) => {
                    try { f.delete_finish(res); } catch (_e) { /* já removido */ }
                    resolve();
                }));
            }
        }).then(() => new Map());
        for (const job of [...this._jobs]) job.cancellable.cancel();
        this.inflight.clear();
        this.cache.clear();
        this.translations.clear();
        this._health.clear();
        this.contexts.clear();
        if (this._ctxSaveId) {
            GLib.source_remove(this._ctxSaveId);
            this._ctxSaveId = 0;
        }
        this._queueDisk(() => new Promise(resolve => {
            this._contextFile.delete_async(GLib.PRIORITY_LOW, null, (file, res) => {
                try { file.delete_finish(res); } catch (_e) { /* já não existia */ }
                resolve();
            });
        }));
        if (this._saveId) {
            GLib.source_remove(this._saveId);
            this._saveId = 0;
        }
        if (this._trSaveId) {
            GLib.source_remove(this._trSaveId);
            this._trSaveId = 0;
        }
        this._cableData = null;
        this._cableDetails = null;
        for (const file of [this._weatherFile, this._cacheFile, this._translationFile, this._cablesFile, this._cableDetailFile]) {
            this._queueDisk(() => new Promise(resolve => {
                file.delete_async(GLib.PRIORITY_LOW, null, (f, res) => {
                    try { f.delete_finish(res); } catch (_e) { /* já não existia */ }
                    resolve();
                });
            }));
        }
        this._notify(null, null);
        return this._writeChain;
    }

    // Devolve {result, cached, stale, offline, errorKind}. Cada chamada é uma assinatura
    // própria: cancelar a sua `cancellable` só afeta esta chamada; o download comum só é
    // interrompido quando não resta nenhum interessado.
    load(country, options, extra = {}) {
        return this._load(this.key(country, options), country.c,
            io => resolveHeadline(country, options, io), extra);
    }

    worldKey(options) {
        const lang = newsLang(options.lang);
        const view = options.perspective === 'national' ? `n${options.home ?? ''}` : 'int';
        return `@mundo|${view}|${lang}|${options.translate === false ? 'o' : 't'}|${options.bing === false ? '-' : 'b'}|${sourcesTag(options)}`;
    }

    // As 10 principais manchetes do mundo. `match(title)` → código do país.
    loadWorld(match, options, extra = {}) {
        return this._load(this.worldKey(options), '@mundo', io => resolveWorld(match, options, io), extra);
    }

    async _load(key, code, run, {force = false, onProgress = null, onPartial = null, cancellable = null} = {}) {
        await this.ready;
        if (cancellable?.is_cancelled() || this._destroyed) throw cancelledError();
        const entry = this.cache.get(key);
        if (!force && entry && Date.now() - entry.at < this.ttl)
            return {result: entry.result, cached: true, stale: false};
        if (!this.online) {
            if (entry && Date.now() - entry.result.at < KEEP_MS)
                return {result: entry.result, cached: true, stale: true, offline: true, errorKind: 'offline'};
            throw tagged('offline', _('No internet connection.'));
        }
        let job = this.inflight.get(key);
        if (!job || job.cancellable.is_cancelled()) job = this._startJob(key, code, run, entry);
        return this._subscribe(job, onProgress, cancellable, onPartial);
    }

    _startJob(key, code, run, previous) {
        const job = {key, cancellable: new Gio.Cancellable(), subscribers: new Set(),
            generation: this._generation, promise: null};
        const alive = () => !job.cancellable.is_cancelled() && !this._destroyed && job.generation === this._generation;
        // Cada download tem seu próprio cancelamento: fontes lentas abandonadas param na hora.
        const ops = new Map();
        job.promise = (async () => {
            try {
                const result = await run({
                    online: () => this.online,
                    fetch: async (stage, remaining) => {
                        const op = new Gio.Cancellable();
                        const unlink = chain(job.cancellable, op);
                        ops.set(stage.id, op);
                        try {
                            return await this._fetchStage(stage, op, Math.min(stage.timeout ?? STAGE_TIMEOUT_MS, remaining));
                        } finally {
                            unlink();
                            if (ops.get(stage.id) === op) ops.delete(stage.id);
                        }
                    },
                    abandon: stages => {
                        for (const stage of stages) {
                            ops.get(stage.id)?.cancel();
                            ops.get(`${stage.id}:alt`)?.cancel();
                        }
                    },
                    partial: result => {
                        for (const sub of job.subscribers) {
                            try { sub.onPartial?.(result); } catch (_e) { /* ignorado */ }
                        }
                    },
                    paused: stage => this.isPaused(stage),
                    translate: (texts, from, to, remaining) => this.translate(texts, from, to, job.cancellable, remaining),
                    progress: stage => {
                        for (const sub of job.subscribers) {
                            try { sub.onProgress?.(stage); } catch (_e) { /* ignorado */ }
                        }
                    },
                    cancelled: () => !alive(),
                    now: () => GLib.get_monotonic_time() / 1000,
                    // Espera que acaba junto com a consulta (cancelada ou extensão desativada):
                    // nenhum temporizador fica para trás.
                    sleep: ms => delay(ms, job.cancellable).catch(() => {}),
                });
                if (!result || !alive()) throw cancelledError();
                this._store(key, result);
                this._notify(code, key);
                return {result, cached: false, stale: false};
            } catch (e) {
                if (isCancelled(e) || !alive()) throw cancelledError();
                if (previous && Date.now() - previous.result.at < KEEP_MS && job.generation === this._generation) {
                    return {result: previous.result, cached: true, stale: true, offline: !!e.offline,
                        errorKind: e.kind ?? 'other', error: e};
                }
                throw e;
            } finally {
                this._jobs.delete(job);
                if (this.inflight.get(key) === job) this.inflight.delete(key);
            }
        })();
        job.promise.catch(() => {}); // evita aviso de rejeição sem tratamento
        this._jobs.add(job);
        this.inflight.set(key, job);
        return job;
    }

    _subscribe(job, onProgress, cancellable, onPartial = null) {
        return new Promise((resolve, reject) => {
            const sub = {onProgress, onPartial};
            let done = false, unlink = () => {};
            const finish = () => {
                done = true;
                job.subscribers.delete(sub);
                unlink();
            };
            if (cancellable) {
                if (cancellable.is_cancelled()) {
                    reject(cancelledError());
                    if (!job.subscribers.size) job.cancellable.cancel();
                    return;
                }
                const id = cancellable.connect(() => {
                    if (done) return;
                    finish();
                    reject(cancelledError());
                    // Ninguém mais quer esta consulta: interrompe o download.
                    if (!job.subscribers.size) job.cancellable.cancel();
                });
                unlink = () => {
                    if (!id) return;
                    GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                        cancellable.disconnect(id);
                        return GLib.SOURCE_REMOVE;
                    });
                };
            }
            job.subscribers.add(sub);
            job.promise.then(value => {
                if (done) return;
                finish();
                resolve(value);
            }, error => {
                if (done) return;
                finish();
                reject(error);
            });
        });
    }

    // ---------- saúde das fontes ----------
    async _fetchStage(stage, cancellable, timeoutMs) {
        try {
            const generation = this._generation;
            const cacheable = stage.health?.startsWith('w:');
            const key = `${this._acceptLanguage}|${stage.url}`;
            const previous = cacheable && this._feeds.get(key);
            const headers = {};
            if (previous?.etag) headers['If-None-Match'] = previous.etag;
            if (previous?.modified) headers['If-Modified-Since'] = previous.modified;
            const request = {headers, feed: stage.type !== 'gdelt', previous, queued: true};
            const text = await this.fetchText(stage.url, cancellable, timeoutMs, request);
            if (generation !== this._generation || this._destroyed || cancellable?.is_cancelled()) throw cancelledError();
            const items = request.unchanged ? previous.items :
                stage.type === 'gdelt' ? parseGdelt(text) : parseFeed(text, cacheable || stage.id?.startsWith('world') ? 60 : 40);
            if (!items.length && !request.unchanged) {
                const empty = stage.type === 'gdelt' ? /"articles"\s*:\s*\[\s*\]/.test(text)
                    : /<(?:rss|feed|rdf:RDF)[\s>]/i.test(text) && !/<(?:item|entry)[\s>]/i.test(text);
                if (!empty) throw tagged('server', 'invalid feed');
            }
            if (cacheable && !request.unchanged) {
                this._feeds.delete(key);
                if (request.etag || request.modified) {
                    // Evita reter o XML inteiro por meio de substrings ou links enormes.
                    const packed = JSON.stringify(items);
                    if (packed.length <= 96000)
                        this._feeds.set(key, {etag: request.etag, modified: request.modified, items: JSON.parse(packed)});
                }
                while (this._feeds.size > 48) this._feeds.delete(this._feeds.keys().next().value);
            }
            this._healthReport(stage, null);
            return items;
        } catch (e) {
            this._healthReport(stage, e);
            throw e;
        }
    }

    isPaused(stage) {
        const h = stage?.health ? this._health.get(stage.health) : null;
        return !!h && h.until > Date.now();
    }

    // Falhas de rede (computador sem internet) e cancelamentos não contam contra a fonte.
    _healthReport(stage, error) {
        const key = stage?.health;
        if (!key) return;
        if (!error) {
            this._health.delete(key);
            return;
        }
        if (isCancelled(error) || error.queued || error.kind === 'network' || error.offline || !this.online) return;
        const h = this._health.get(key) ?? {fails: 0, strikes: 0, until: 0};
        if (error.retryMs) {
            h.until = Date.now() + Math.min(PAUSE_MAX_MS, error.retryMs);
            this._health.set(key, h);
            return;
        }
        h.fails++;
        if (h.fails >= PAUSE_AFTER) {
            h.until = Date.now() + Math.min(PAUSE_MAX_MS, PAUSE_MS * 2 ** h.strikes);
            h.strikes++;
            h.fails = 0;
            logDebug(`source "${stage.via ?? key}" paused until ${new Date(h.until).toLocaleTimeString()} (${error.message})`);
        }
        this._health.set(key, h);
    }

    // Fontes pausadas agora: [{key, until}] (para o diagnóstico).
    pausedSources() {
        const now = Date.now();
        return [...this._health].filter(([, h]) => h.until > now).map(([key, h]) => ({key, until: h.until}));
    }

    resetHealth() {
        this._health.clear();
    }

    async _throttle(url, cancellable) {
        const host = url.match(/^https:\/\/([^/]+)/)?.[1] ?? '';
        const gap = HOST_GAP[host];
        if (!gap) return;
        const wait = (this._lastHit.get(host) ?? 0) + gap - Date.now();
        this._lastHit.set(host, Math.max(Date.now(), (this._lastHit.get(host) ?? 0) + gap));
        if (wait > 0) await delay(wait, cancellable);
    }

    // Download com prazo total (inclui a espera por limite de host e a leitura do corpo).
    async fetchText(url, cancellable, timeoutMs = STAGE_TIMEOUT_MS, request = null) {
        if (this._destroyed || !this.session) throw cancelledError();
        const op = new Gio.Cancellable();
        const unlink = chain(cancellable, op);
        let timedOut = false;
        let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(1, Math.round(timeoutMs)), () => {
            timer = 0;
            timedOut = true;
            op.cancel();
            return GLib.SOURCE_REMOVE;
        });
        this._fetchOps.set(op, () => {
            if (timer) GLib.source_remove(timer);
            timer = 0;
            op.cancel();
        });
        try {
            return await this._download(url, op, request);
        } catch (e) {
            if (timedOut && !cancellable?.is_cancelled()) throw Object.assign(tagged('timeout', 'timed out'), {queued: !!request?.queued});
            if (isCancelled(e)) throw e;
            throw classifyError(e);
        } finally {
            if (timer) GLib.source_remove(timer);
            this._fetchOps.delete(op);
            unlink();
        }
    }

    async _download(url, cancellable, request = null) {
        const {status, text} = await this._request('GET', url, request, cancellable);
        if (status === 304 && request?.previous) {
            request.unchanged = true;
            return '';
        }
        if (status !== 200) {
            if (status === 429) throw Object.assign(tagged('rate', 'rate limited (HTTP 429)'), {retryMs: request?.retryMs});
            throw tagged('server', `HTTP ${status}`);
        }
        return text;
    }

    // Requisição HTTP genérica: devolve {status, text} (o corpo é lido também nos erros,
    // para a API do Gemini explicar o motivo). Limite de tamanho sempre aplicado.
    async _request(method, url, request, cancellable) {
        await this._throttle(url, cancellable);
        if (request?.queued) request.queued = false;
        const session = request?.session ?? this.session;
        if (this._destroyed || !session || cancellable?.is_cancelled()) throw cancelledError();
        const message = Soup.Message.new(method, url);
        if (!message) throw tagged('other', 'invalid address');
        const headers = message.get_request_headers();
        headers.append('Accept', request?.accept ?? 'application/rss+xml, application/xml, application/json;q=0.9, */*;q=0.5');
        headers.append('Accept-Language', this._acceptLanguage);
        for (const [k, v] of Object.entries(request?.headers ?? {})) headers.append(k, v);
        if (request?.json !== undefined) {
            const payload = encoder.encode(JSON.stringify(request.json));
            message.set_request_body_from_bytes('application/json', new GLib.Bytes(payload));
        }
        const maxBytes = request?.maxBytes ?? MAX_BYTES;
        const stream = await new Promise((resolve, reject) => session.send_async(
            message, GLib.PRIORITY_DEFAULT, cancellable, (session, result) => {
                try { resolve(session.send_finish(result)); } catch (e) { reject(e); }
            }));
        // status_code (inteiro): get_status() lança exceção para códigos fora do enum, como 429.
        const status = message.status_code;
        if (request?.feed && status === 200) {
            const response = message.get_response_headers();
            request.etag = response.get_one('ETag');
            request.modified = response.get_one('Last-Modified');
        }
        if (request && status === 429) {
            const hint = message.get_response_headers().get_one('Retry-After') ?? '';
            const ms = /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now();
            if (ms > 0) request.retryMs = ms;
        }
        const parts = [];
        let size = 0, tail = '';
        try {
            while (true) {
                const bytes = await new Promise((resolve, reject) => stream.read_bytes_async(
                    65536, GLib.PRIORITY_DEFAULT, cancellable, (s, result) => {
                        try { resolve(s.read_bytes_finish(result)); } catch (e) { reject(e); }
                    }));
                const chunk = bytes.get_data();
                if (!chunk || !chunk.length) break;
                if (request?.feed && size + chunk.length > maxBytes) {
                    parts.push(chunk.subarray(0, maxBytes - size));
                    size = maxBytes;
                    break;
                }
                size += chunk.length;
                if (size > maxBytes) throw tagged('server', 'response above the safety limit');
                parts.push(chunk);
                if (status !== 200 && size > 16384) break; // erro: o começo basta
                // Página HTML: só o <head> interessa (a foto de destaque fica nele).
                if (request?.stopAt) {
                    const text = tail + utf8.decode(chunk);
                    if (request.stopAt.test(text)) break;
                    tail = text.slice(-16);
                }
            }
        } finally {
            try {
                stream.close_async(GLib.PRIORITY_LOW, null, (st, res) => {
                    try { st.close_finish(res); } catch (_e) { /* encerrado */ }
                });
            } catch (_e) { /* ignorado */ }
        }
        const buffer = new Uint8Array(size);
        let at = 0;
        for (const part of parts) { buffer.set(part, at); at += part.length; }
        if (request?.binary) return {status, bytes: buffer, type: message.get_response_headers().get_content_type()[0] ?? ''};
        let contentType = '';
        try { contentType = message.get_response_headers().get_one('Content-Type') ?? ''; } catch (_e) { /* sem cabeçalho */ }
        return {status, text: decodeBody(buffer, contentType)};
    }

    // Sessão só para o Gemini. Sem o limite de 12 s de silêncio da sessão das notícias (o
    // modelo pode levar mais que isso para começar a responder), e as conexões ociosas
    // fecham em 20 s: depois de horas parado, de suspender o computador ou de trocar de
    // rede, uma conexão antiga "morta" não é reaproveitada (o pedido ficava esperando até
    // o fim do prazo, sempre, até a conexão ser descartada).
    _aiSession() {
        this._ai ??= new Soup.Session({timeout: 0, idle_timeout: 20, user_agent: USER_AGENT, max_conns_per_host: 2});
        return this._ai;
    }

    // Descarta as conexões do Gemini (rede mudou, computador acordou, tentativa sem resposta).
    resetAiConnections() {
        try {
            this._ai?.abort();
        } catch (_e) {
            // nada a fechar
        }
        this._ai = null;
    }

    // ---------- contexto por IA ----------
    // Economia de pedidos: só sob demanda (clique), um pedido por história (o cartão e o
    // top 10 compartilham), cache em memória e em disco por 24 h, pedidos simultâneos da
    // mesma história reaproveitados, chave recusada não é reenviada, e após "limite
    // atingido" nada é pedido até o fim da espera indicada pela API.
    // model: 'auto' (o 1º disponível, lembrado em this.contextModel) ou um id específico.
    async context(story, {lang = 'en', grounding = false, apiKey = '', model = 'auto', revision = 0} = {}) {
        await this.ready;
        if (!apiKey) throw tagged('nokey', CONTEXT_MESSAGES.nokey);
        const key = contextKey(story, lang, {grounding, model, revision});
        const hit = this.contexts.get(key);
        if (hit && Date.now() - hit.at < CONTEXT_TTL) return {...hit, cached: true};
        if (this._badKey === apiKey) throw tagged('key', CONTEXT_MESSAGES.key);
        if (Date.now() < this._aiCooldown) throw tagged('rate', CONTEXT_MESSAGES.rate);
        if (!this.online) throw tagged('offline', CONTEXT_MESSAGES.offline);
        const running = this._ctxInflight.get(key);
        if (running) return running;
        const promise = (async () => {
            const generation = this._generation;
            const askOnce = async (withSearch, modelId, thinking, timeoutMs) => {
                const {url, body} = buildContextRequest(story, {lang, grounding: withSearch, model: modelId, thinking});
                const op = new Gio.Cancellable();
                this._ctxCancellables.add(op);
                let timedOut = false;
                let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
                    timer = 0;
                    timedOut = true;
                    op.cancel();
                    return GLib.SOURCE_REMOVE;
                });
                try {
                    const res = await this._request('POST', url,
                        {json: body, headers: {'x-goog-api-key': apiKey}, session: this._aiSession()}, op);
                    if (res.status !== 200) throw parseGeminiError(res.status, res.text);
                    return parseGeminiResponse(res.text);
                } catch (e) {
                    if (timedOut) throw tagged('timeout', CONTEXT_MESSAGES.timeout);
                    if (isCancelled(e) || e.kind) throw e;
                    throw classifyError(e);
                } finally {
                    if (timer) GLib.source_remove(timer);
                    this._ctxCancellables.delete(op);
                }
            };
            // Uma falha local não deve interromper outros pedidos da mesma sessão.
            const ask = async (withSearch, modelId, thinking) => {
                for (let attempt = 0; ; attempt++) {
                    try {
                        return await askOnce(withSearch, modelId, thinking, this.aiTimeouts[attempt]);
                    } catch (e) {
                        const retry = (e.kind === 'timeout' || e.kind === 'network' || e.kind === 'other') &&
                            attempt + 1 < this.aiTimeouts.length && !this._destroyed && generation === this._generation;
                        if (!retry) throw e;
                    }
                }
            };
            // Um modelo: sem pesquisa se a conta não puder usá-la; sem o ajuste de raciocínio
            // se o modelo não aceitar esse parâmetro. Cada recusa é lembrada (não se repete).
            const tryModel = async modelId => {
                let withSearch = grounding && !this._noGrounding;
                let thinking = !this._noThinking.has(modelId);
                for (let attempt = 0; attempt < 3; attempt++) {
                    try {
                        return await ask(withSearch, modelId, thinking);
                    } catch (e) {
                        if (e.kind === 'grounding' && withSearch) {
                            this._noGrounding = true;
                            withSearch = false;
                        } else if (e.kind === 'config' && thinking) {
                            this._noThinking.add(modelId);
                            thinking = false;
                        } else {
                            throw e;
                        }
                    }
                }
                throw tagged('request', CONTEXT_MESSAGES.request);
            };
            try {
                let out = null, used = null, lastModelError = null;
                const preferred = model && model !== 'auto' ? model : this.contextModel;
                for (const modelId of modelOrder(preferred, this._unavailableModels)) {
                    try {
                        out = await tryModel(modelId);
                        used = modelId;
                        break;
                    } catch (e) {
                        // Modelo inexistente ou restrito para esta chave: passa ao próximo.
                        if (e.kind !== 'model') throw e;
                        this._unavailableModels.add(modelId);
                        lastModelError = e;
                    }
                }
                if (!out) throw lastModelError ?? tagged('model', CONTEXT_MESSAGES.model);
                if (generation !== this._generation || this._destroyed) throw cancelledError();
                if (used !== this.contextModel) {
                    this.contextModel = used;
                    for (const fn of this._modelListeners) {
                        try { fn(used); } catch (_e) { /* ignorado */ }
                    }
                }
                const entry = {...out, at: Date.now(), model: used};
                if (generation === this._generation && !this._destroyed) {
                    this.contexts.set(key, entry);
                    while (this.contexts.size > 200) this.contexts.delete(this.contexts.keys().next().value);
                    this._scheduleContextSave();
                }
                return {...entry, cached: false};
            } catch (e) {
                if (e.kind === 'key') this._badKey = apiKey;
                if (e.kind === 'rate') this._aiCooldown = Date.now() + (e.retryMs || 60000);
                if (e.kind === 'network') e.kind = 'offline';
                if (CONTEXT_MESSAGES[e.kind] && e.kind !== 'request') e.message = CONTEXT_MESSAGES[e.kind];
                throw e;
            } finally {
                if (generation === this._generation) this._ctxInflight.delete(key);
            }
        })();
        this._ctxInflight.set(key, promise);
        return promise;
    }

    peekContext(story, lang = 'en', options = {}) {
        const hit = this.contexts.get(contextKey(story, lang, options));
        return hit && Date.now() - hit.at < CONTEXT_TTL ? hit : null;
    }

    // Uma chave nova merece nova tentativa.
    resetContextErrors() {
        this._badKey = null;
        this._aiCooldown = 0;
        this._noGrounding = false;
        this._unavailableModels.clear();
        this._noThinking.clear();
    }

    // Avisa quando o modelo usado muda (a extensão guarda o último que funcionou).
    onModel(fn) {
        this._modelListeners.add(fn);
        return () => this._modelListeners.delete(fn);
    }

    _loadContexts() {
        const generation = this._generation;
        return new Promise(resolve => {
            this._contextFile.load_contents_async(null, (file, res) => {
                try {
                    const [, bytes] = file.load_contents_finish(res);
                    if (generation !== this._generation) return resolve();
                    const data = JSON.parse(utf8.decode(bytes));
                    const now = Date.now();
                    if (data?.version === 1)
                        for (const [k, v] of Object.entries(data.entries ?? {}))
                            if (v?.text && now - v.at < CONTEXT_TTL && !this.contexts.has(k)) this.contexts.set(k, v);
                } catch (_e) { /* ainda sem contextos */ }
                resolve();
            });
        });
    }

    _scheduleContextSave() {
        if (this._ctxSaveId || this._destroyed) return;
        this._ctxSaveId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 3, () => {
            this._ctxSaveId = 0;
            this._saveContexts();
            return GLib.SOURCE_REMOVE;
        });
    }

    _saveContexts() {
        const generation = this._generation;
        const entries = Object.fromEntries(this.contexts);
        const bytes = encoder.encode(JSON.stringify({version: 1, entries}));
        return this._queueDisk(() => this._ensureCacheDir().then(() => new Promise(resolve => {
            if (generation !== this._generation) {
                resolve();
                return;
            }
            this._contextFile.replace_contents_bytes_async(new GLib.Bytes(bytes), null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION, null, (file, res) => {
                    try { file.replace_contents_finish(res); } catch (e) { logError(e, 'contexts not saved'); }
                    resolve();
                });
        })));
    }

    // Traduz uma lista curta de manchetes. Google Tradutor primeiro (um pedido para todas,
    // com o idioma de origem detectado); se as linhas não baterem, uma por uma; MyMemory como
    // reserva. Antes, a manchete é preparada (caixa alta e "Title Case" viram frase comum);
    // depois, recebe o acabamento do idioma (aspas, pontuação, sem ponto final). Traduções
    // ruins (avisos do serviço, texto igual, tamanho absurdo) são descartadas. Cada tradução
    // fica guardada em disco por 14 dias: a mesma manchete não é traduzida duas vezes.
    // Devolve a lista (null onde não deu), com .langs = idioma de origem de cada uma, ou null.
    async translate(texts, from, to, cancellable, timeoutMs = 8000) {
        // Consultas com cancelamentos independentes não se interrompem mutuamente.
        const key = JSON.stringify([texts, from, to, timeoutMs]);
        const pending = this._translationJobs.get(key);
        if (pending && pending.owner === cancellable) return pending.promise;
        if (pending) return this._translate(texts, from, to, cancellable, timeoutMs);
        const job = {owner: cancellable};
        job.promise = this._translate(texts, from, to, cancellable, timeoutMs).finally(() => {
            if (this._translationJobs.get(key) === job) this._translationJobs.delete(key);
        });
        this._translationJobs.set(key, job);
        return job.promise;
    }

    async _translate(texts, from, to, cancellable, timeoutMs) {
        await this._translationsReady;
        const target = LANGUAGES[baseLang(to)] ? baseLang(to) : 'en';
        const generation = this._generation;
        const deadline = Date.now() + timeoutMs;
        const left = () => Math.max(1, deadline - Date.now());
        const out = new Array(texts.length).fill(null);
        const langs = new Array(texts.length).fill(null);
        const declared = baseLang(from) && baseLang(from) !== 'auto' ? baseLang(from) : null;
        const missing = [];
        texts.forEach((t, i) => {
            const hit = this._translationHit(target, t);
            if (hit) {
                out[i] = hit.text;
                langs[i] = hit.lang;
            } else {
                missing.push(i);
            }
        });
        const remember = (i, text, lang) => {
            if (generation !== this._generation || this._destroyed) return;
            const source = lang || sourceLanguage(texts[i], declared);
            // Já estava no idioma pedido: fica o original (e isso também é lembrado).
            const same = source && baseLang(source) === target;
            const final = same ? texts[i] : polishTranslation(text, texts[i], target);
            if (!same && !acceptable(final, texts[i])) return;
            out[i] = final;
            langs[i] = source;
            this._rememberTranslation(target, texts[i], final, source);
        };
        const google = async text => {
            const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&dt=t' +
                `&sl=auto&tl=${target}&q=${encodeURIComponent(text)}`;
            return parseGoogleTranslate(await this.fetchText(url, cancellable, left()));
        };
        if (missing.length) {
            const prepared = new Map(missing.map(i => [i, prepareHeadline(texts[i], declared ?? 'auto')]));
            let pending = missing;
            try {
                const parsed = await google(pending.map(i => prepared.get(i).replace(/\n/g, ' ')).join('\n'));
                const lines = parsed?.text.split('\n').map(line => line.trim());
                if (lines?.length === pending.length) {
                    // Um idioma detectado para o bloco: vale para as linhas sem escrita própria.
                    pending.forEach((i, k) => remember(i, lines[k], sourceLanguage(texts[i], declared, parsed.lang)));
                    pending = pending.filter(i => !out[i]);
                }
            } catch (e) {
                if (isCancelled(e)) throw e;
            }
            // Linhas trocadas ou faltando: uma manchete por pedido (a fila por servidor espaça).
            if (pending.length && pending.length <= 12 && deadline - Date.now() > 800) {
                await Promise.all(pending.map(async i => {
                    try {
                        const parsed = await google(prepared.get(i));
                        if (parsed?.text) remember(i, parsed.text, sourceLanguage(texts[i], declared, parsed.lang));
                    } catch (e) {
                        if (isCancelled(e)) throw e;
                    }
                }));
                pending = pending.filter(i => !out[i]);
            }
            for (const i of pending) {
                const source = sourceLanguage(texts[i], declared);
                if (!source || deadline - Date.now() < 300) continue;
                try {
                    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(bytePrefix(prepared.get(i), 450))}` +
                        `&langpair=${encodeURIComponent(source)}|${target === 'pt' ? 'pt-BR' : target}`;
                    const text = parseMyMemory(await this.fetchText(url, cancellable, left()));
                    if (text) remember(i, text, source);
                } catch (e) {
                    if (isCancelled(e)) throw e;
                }
            }
            if (cancellable?.is_cancelled()) throw cancelledError();
        }
        if (!out.some(Boolean)) return null;
        out.langs = langs;
        return out;
    }

    // ---------- tradução por IA (opcional, com a chave do Gemini) ----------
    // Reescreve manchetes já traduzidas como uma redação do idioma escreveria. Um pedido por
    // lote (o top 10, ou a manchete do país e as outras), guardado em disco: a mesma manchete
    // não é pedida de novo. Sem chave, com a chave recusada ou com o limite atingido, nada é
    // pedido e a tradução automática fica. items: [{text, from}] → lista (null onde não deu).
    async aiTranslate(items, to, {apiKey = '', model = 'auto', country = ''} = {}) {
        await this._translationsReady;
        const target = LANGUAGES[baseLang(to)] ? baseLang(to) : 'en';
        const generation = this._generation;
        const out = items.map(it => this._translationHit(`ai|${target}`, it.text)?.text ?? null);
        const todo = items.map((it, i) => i).filter(i => !out[i]);
        if (!todo.length) return out;
        if (!apiKey || this._badKey === apiKey || Date.now() < this._aiCooldown || !this.online || this._destroyed) return out;
        const key = `${target}|${todo.map(i => items[i].text).join('\u0001')}`;
        let job = this._aiTrInflight.get(key);
        if (!job) {
            job = (async () => {
                const preferred = model && model !== 'auto' ? model : this.contextModel;
                const batch = todo.map(i => items[i]);
                for (const modelId of modelOrder(preferred, this._unavailableModels)) {
                    for (let attempt = 0; attempt < 2; attempt++) {
                        if (generation !== this._generation || this._destroyed) return null;
                        const thinking = !this._noThinking.has(modelId);
                        const {url, body} = buildTranslateRequest(batch, {to: target, model: modelId, country,
                            thinking});
                        const op = new Gio.Cancellable();
                        this._ctxCancellables.add(op);
                        let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20000, () => {
                            timer = 0;
                            op.cancel();
                            return GLib.SOURCE_REMOVE;
                        });
                        try {
                            const res = await this._request('POST', url,
                                {json: body, headers: {'x-goog-api-key': apiKey}, session: this._aiSession()}, op);
                            if (res.status !== 200) throw parseGeminiError(res.status, res.text);
                            const result = parseTranslateResponse(res.text, batch.length);
                            if (this._destroyed || generation !== this._generation) return null;
                            if (result?.some(Boolean) && this.contextModel !== modelId) {
                                this.contextModel = modelId;
                                for (const fn of this._modelListeners) {
                                    try { fn(modelId); } catch (_e) { /* ignorado */ }
                                }
                            }
                            return result;
                        } catch (e) {
                            if (e.kind === 'key') this._badKey = apiKey;
                            if (e.kind === 'rate') this._aiCooldown = Date.now() + (e.retryMs || 60000);
                            if (e.kind === 'model') {
                                this._unavailableModels.add(modelId);
                                break;
                            }
                            if (e.kind === 'config') {
                                if (!thinking) break;
                                this._noThinking.add(modelId);
                                continue;
                            }
                            logDebug(`AI translation failed: ${e.kind ?? ''} ${e.message}`);
                            return null;
                        } finally {
                            if (timer) GLib.source_remove(timer);
                            this._ctxCancellables.delete(op);
                        }
                    }
                }
                return null;
            })().finally(() => {
                if (this._aiTrInflight.get(key) === job) this._aiTrInflight.delete(key);
            });
            this._aiTrInflight.set(key, job);
        }
        const answer = await job;
        if (!answer || this._destroyed || generation !== this._generation) return out;
        todo.forEach((i, k) => {
            const text = answer[k] ? polishTranslation(answer[k], items[i].text, target) : null;
            if (!text || !acceptable(text, items[i].text) && baseLang(items[i].from) !== target) return;
            out[i] = text;
            this._rememberTranslation(`ai|${target}`, items[i].text, text, target);
        });
        return out;
    }

    // ---------- cabos submarinos ----------
    // O mapa público da TeleGeography (~750 KB), baixado quando a camada está ligada e o
    // globo visível, simplificado (~1/3 dos pontos) e guardado em disco por 30 dias. Sem
    // rede, vale a cópia guardada, mesmo antiga. → {at, cables} ou null.
    cables({keepStale = false} = {}) {
        if (this._destroyed) return Promise.resolve(null);
        const fresh = this._cableData && (keepStale || Date.now() - this._cableData.at < CABLES_TTL);
        if (fresh) return Promise.resolve(this._cableData);
        const generation = this._generation;
        this._cablesJob ??= (async () => {
            try {
                if (!this._cableData) {
                    await this._writeChain;
                    const saved = await this._readJson(this._cablesFile);
                    if (generation !== this._generation || this._destroyed) return null;
                    if (saved?.version === CABLES_VERSION && Array.isArray(saved.cables) && saved.cables.length)
                        this._cableData = {at: saved.at, cables: saved.cables};
                }
                if (this._cableData && (keepStale || Date.now() - this._cableData.at < CABLES_TTL)) return this._cableData;
                // Falhou há pouco (rede, servidor): não insiste a cada quadro.
                if (!this.online || Date.now() - this._cablesFailedAt < 30 * 60 * 1000) return this._cableData;
                const text = await this.fetchText(CABLE_GEO_URL, null, 45000, {accept: 'application/json', maxBytes: 8 * 1024 * 1024});
                const cables = parseCableGeo(text);
                if (!cables.length) throw new Error('empty cable map');
                if (generation !== this._generation || this._destroyed) return null;
                this._cableData = {at: Date.now(), cables};
                this._writeJson(this._cablesFile, {version: CABLES_VERSION, at: this._cableData.at, cables});
            } catch (e) {
                if (!isCancelled(e)) {
                    this._cablesFailedAt = Date.now();
                    logDebug(`cable map not loaded: ${e.message}`);
                }
            } finally {
                if (generation === this._generation) this._cablesJob = null;
            }
            return this._cableData;
        })();
        return this._cablesJob;
    }

    // Detalhes de um cabo (empresas, extensão, ano, pontos de chegada), pedidos ao clicar e
    // guardados por 30 dias (até 300 cabos).
    async cableDetail(id) {
        if (!/^[a-z0-9][a-z0-9_-]{0,80}$/.test(id ?? '')) throw new Error('invalid cable');
        const generation = this._generation;
        this._cableDetailsReady ??= (async () => {
            await this._writeChain;
            const entries = new Map();
            const saved = await this._readJson(this._cableDetailFile);
            if (saved?.version === CABLES_VERSION)
                for (const [k, v] of Object.entries(saved.entries ?? {})) if (v?.detail && !entries.has(k)) entries.set(k, v);
            return entries;
        })();
        const entries = await this._cableDetailsReady;
        if (generation !== this._generation || this._destroyed) throw cancelledError();
        this._cableDetails = entries;
        const hit = this._cableDetails.get(id);
        if (hit && Date.now() - hit.at < CABLES_TTL) return hit.detail;
        let job = this._cableDetailJobs.get(id);
        if (!job) {
            job = (async () => {
                try {
                    const detail = parseCableDetail(await this.fetchText(cableURL(id), null, 15000, {accept: 'application/json', maxBytes: 512 * 1024}));
                    if (generation !== this._generation || this._destroyed) throw cancelledError();
                    if (detail.id !== id) throw new Error('unexpected cable');
                    this._cableDetails.delete(id);
                    this._cableDetails.set(id, {at: Date.now(), detail});
                    while (this._cableDetails.size > 300) this._cableDetails.delete(this._cableDetails.keys().next().value);
                    this._writeJson(this._cableDetailFile, {version: CABLES_VERSION, entries: Object.fromEntries(this._cableDetails)});
                    return detail;
                } catch (e) {
                    // Sem rede: os detalhes antigos servem.
                    if (hit) return hit.detail;
                    throw e;
                } finally {
                    if (generation === this._generation) this._cableDetailJobs.delete(id);
                }
            })();
            this._cableDetailJobs.set(id, job);
        }
        return job;
    }

    _readJson(file) {
        return new Promise(resolve => file.load_contents_async(null, (f, res) => {
            try {
                resolve(JSON.parse(utf8.decode(f.load_contents_finish(res)[1])));
            } catch (_e) {
                resolve(null);
            }
        }));
    }

    _writeJson(file, data) {
        const generation = this._generation;
        const bytes = encoder.encode(JSON.stringify(data));
        return this._queueDisk(async () => {
            if (generation !== this._generation) return;
            await this._ensureCacheDir();
            await new Promise(resolve => file.replace_contents_bytes_async(new GLib.Bytes(bytes), null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION, null, (f, res) => {
                    try { f.replace_contents_finish(res); } catch (e) { logError(e, `${file.get_basename()} not saved`); }
                    resolve();
                }));
        });
    }

    _translationHit(target, text) {
        const hit = this.translations.get(`${target}|${text}`);
        if (!hit || Date.now() - hit.at > TRANSLATION_TTL) return null;
        return hit;
    }

    _rememberTranslation(target, text, translated, lang) {
        const key = `${target}|${text}`;
        this.translations.delete(key);
        this.translations.set(key, {text: translated, lang, at: Date.now()});
        while (this.translations.size > 1500) this.translations.delete(this.translations.keys().next().value);
        this._scheduleTranslationSave();
    }

    _loadTranslations() {
        const generation = this._generation;
        return new Promise(resolve => {
            this._translationFile.load_contents_async(null, (file, res) => {
                try {
                    const [, bytes] = file.load_contents_finish(res);
                    if (generation !== this._generation) return resolve();
                    const data = JSON.parse(utf8.decode(bytes));
                    const now = Date.now();
                    if (data?.version === 1)
                        for (const [k, v] of Object.entries(data.entries ?? {}))
                            if (v?.text && now - v.at < TRANSLATION_TTL && !this.translations.has(k)) this.translations.set(k, v);
                    while (this.translations.size > 1500) this.translations.delete(this.translations.keys().next().value);
                } catch (_e) { /* ainda sem traduções */ }
                resolve();
            });
        });
    }

    _scheduleTranslationSave() {
        if (this._trSaveId || this._destroyed) return;
        this._trSaveId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 5, () => {
            this._trSaveId = 0;
            this._saveTranslations();
            return GLib.SOURCE_REMOVE;
        });
    }

    _saveTranslations() {
        const generation = this._generation;
        const bytes = encoder.encode(JSON.stringify({version: 1, entries: Object.fromEntries(this.translations)}));
        return this._queueDisk(async () => {
            if (generation !== this._generation) return;
            await this._ensureCacheDir();
            await new Promise(resolve => this._translationFile.replace_contents_bytes_async(new GLib.Bytes(bytes), null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION, null, (file, res) => {
                    try { file.replace_contents_finish(res); } catch (e) { logError(e, 'translations not saved'); }
                    resolve();
                }));
        });
    }

    // A pasta do cache (~/.cache/globo-vivo), criada sem bloquear quando ainda não existe.
    async _ensureCacheDir() {
        if (this._cacheDirReady) return;
        const create = async dir => {
            const mkdir = () => new Promise((resolve, reject) =>
                dir.make_directory_async(GLib.PRIORITY_LOW, null, (f, res) => {
                    try { f.make_directory_finish(res); resolve(); }
                    catch (e) {
                        if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS)) resolve();
                        else reject(e);
                    }
                }));
            try { await mkdir(); } catch (e) {
                const parent = dir.get_parent();
                if (!parent || !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND)) throw e;
                await create(parent);
                await mkdir();
            }
        };
        await create(this._cacheFile.get_parent());
        this._cacheDirReady = true;
    }

    _store(key, result) {
        this.cache.delete(key);
        this.cache.set(key, {result, at: Date.now()});
        while (this.cache.size > MAX_ENTRIES) this.cache.delete(this.cache.keys().next().value);
        this._scheduleSave();
    }

    // ---------- disco (tudo assíncrono e em fila) ----------
    _loadDisk() {
        const generation = this._generation;
        return new Promise(resolve => {
            this._cacheFile.load_contents_async(null, (file, res) => {
                try {
                    const [, bytes] = file.load_contents_finish(res);
                    const data = JSON.parse(utf8.decode(bytes));
                    if (generation === this._generation && data?.version === CACHE_VERSION &&
                        typeof data.entries === 'object') {
                        const now = Date.now();
                        for (const [key, value] of Object.entries(data.entries)) {
                            if (!this.cache.has(key) && (value?.result?.title || value?.result?.items?.length) && now - value.result.at < KEEP_MS)
                                this.cache.set(key, {result: value.result, at: value.at});
                        }
                    }
                } catch (_e) { /* sem cache ainda, ou arquivo de versão antiga */ }
                resolve();
            });
        });
    }

    _queueDisk(task) {
        this._writeChain = this._writeChain.then(task).catch(e => logError(e, 'cache'));
        return this._writeChain;
    }

    saveRefinements() {
        if (!this._destroyed) this._scheduleSave();
    }

    _scheduleSave() {
        if (this._saveId || this._destroyed) return;
        this._saveId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 3, () => {
            this._saveId = 0;
            this._saveDisk();
            return GLib.SOURCE_REMOVE;
        });
    }

    _serialize() {
        const entries = {};
        const now = Date.now();
        for (const [key, value] of this.cache)
            if (now - value.result.at < KEEP_MS) entries[key] = value;
        return encoder.encode(JSON.stringify({version: CACHE_VERSION, entries}));
    }

    // A geração é conferida na hora de escrever: uma gravação agendada antes de clear()
    // não recria o arquivo.
    _saveDisk() {
        const generation = this._generation;
        const bytes = this._serialize();
        return this._queueDisk(() => this._ensureCacheDir().then(() => new Promise(resolve => {
            if (generation !== this._generation) {
                resolve();
                return;
            }
            this._cacheFile.replace_contents_bytes_async(new GLib.Bytes(bytes), null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION, null, (file, res) => {
                    try { file.replace_contents_finish(res); } catch (e) { logError(e, 'cache not saved'); }
                    resolve();
                });
        })));
    }

    cancelAll() {
        for (const job of [...this._jobs]) job.cancellable.cancel();
    }

    // ---------- tempo (Open-Meteo) ----------
    // Grade do globo: ~400 pontos em 4 pedidos, guardada por 3 h (em disco também, para
    // reaparecer na hora ao reiniciar a sessão). Um pedido por vez, nunca dois juntos.
    async loadWeather({force = false, maxAge = WEATHER_TTL} = {}) {
        await this.ready;
        if (!force && this.weather && Date.now() - this.weather.at < maxAge) return this.weather;
        if (!this.online) throw tagged('offline', _('No internet connection.'));
        if (this._weatherJob) return this._weatherJob;
        const generation = this._generation;
        this._weatherJob = (async () => {
            const op = new Gio.Cancellable();
            this._weatherOps.add(op);
            let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60000, () => {
                timer = 0;
                op.cancel();
                return GLib.SOURCE_REMOVE;
            });
            try {
                const points = [];
                for (const part of chunks(weatherGrid(), 100)) {
                    const res = await this._request('GET', gridURL(part), null, op);
                    if (res.status === 429) throw tagged('rate', 'Open-Meteo: rate limited');
                    if (res.status !== 200) throw tagged('server', `Open-Meteo: HTTP ${res.status}`);
                    points.push(...parseGrid(res.text, part));
                }
                if (this._destroyed) throw cancelledError();
                const candidates = mergeEvents([...await this._refineCyclones(points, op), ...gridEvents(points)]);
                // Posição exata dos que aparecem no globo; depois de reposicionados, dois do
                // mesmo tipo que caíram no mesmo lugar viram um.
                const events = mergeEvents(await this._locateEvents(candidates, op), 24, 4);
                if (this._destroyed || op.is_cancelled()) throw cancelledError();
                this.weather = {points, events, at: Date.now()};
                this._writeJson(this._weatherFile, {version: 2, ...this.weather});
                return this.weather;
            } catch (e) {
                if (!timer) throw tagged('timeout', 'weather deadline');
                if (isCancelled(e) || e.kind) throw e;
                throw e instanceof SyntaxError ? tagged('server', 'Open-Meteo: invalid response') : classifyError(e);
            } finally {
                if (timer) GLib.source_remove(timer);
                this._weatherOps.delete(op);
                if (generation === this._generation) this._weatherJob = null;
            }
        })();
        return this._weatherJob;
    }

    // Amostra fina só onde a grade sugere um ciclone tropical (no máximo 6 lugares, 150
    // pontos num ou dois pedidos). Sem suspeitos, nenhum pedido a mais. Falhar aqui não
    // derruba o tempo: os demais eventos continuam.
    async _refineCyclones(points, op) {
        const hotspots = cycloneHotspots(points);
        if (!hotspots.length) return [];
        const samples = hotspots.map(h => refineGrid(h));
        const flat = samples.flat();
        try {
            const measured = [];
            for (const part of chunks(flat, 100)) {
                const res = await this._request('GET', refineURL(part), null, op);
                if (res.status !== 200) return [];
                measured.push(...parseRefine(res.text, part));
            }
            const out = [];
            let at = 0;
            for (const sample of samples) {
                const found = classifyCyclone(measured.slice(at, at + sample.length));
                at += sample.length;
                if (found) out.push(found);
            }
            return await this._sharpenCyclones(out, op);
        } catch (e) {
            if (isCancelled(e)) throw e;
            logDebug(`fine weather sample failed: ${e.message}`);
            return [];
        }
    }

    // 2ª amostra (0,6°) em volta do centro dos ciclones achados, para o ícone ficar no olho.
    // No máximo 4 (100 pontos). Se falhar, ficam com a posição da 1ª amostra.
    async _sharpenCyclones(cyclones, op) {
        const strongest = [...cyclones].sort((a, b) => b.intensity - a.intensity).slice(0, 4);
        if (!strongest.length) return cyclones;
        const grids = strongest.map(c => cycloneFineGrid(c));
        try {
            const measured = [];
            for (const part of chunks(grids.flat(), 100)) {
                const res = await this._request('GET', refineURL(part), null, op);
                if (res.status !== 200) return cyclones;
                measured.push(...parseRefine(res.text, part));
            }
            let at = 0;
            const sharp = new Map(strongest.map((c, i) => {
                const sample = measured.slice(at, at + grids[i].length);
                at += grids[i].length;
                return [c, refineCyclone(c, sample)];
            }));
            return cyclones.map(c => sharp.get(c) ?? c);
        } catch (e) {
            if (isCancelled(e)) throw e;
            logDebug(`cyclone eye sample failed: ${e.message}`);
            return cyclones;
        }
    }

    // Amostra fina em volta de cada evento que vai aparecer no globo (até MAX_LOCATE, 25
    // pontos cada, em pedidos de 100). Os que ficarem de fora, ou se a amostra falhar,
    // continuam na posição da grade, marcados como aproximados.
    async _locateEvents(events, op) {
        const targets = locateTargets(events);
        const approx = e => (e.refined || e.located ? e : {...e, approx: true});
        if (!targets.length) return events.map(approx);
        const grids = targets.map(e => locateGrid(e));
        try {
            const measured = [];
            for (const part of chunks(grids.flat(), 100)) {
                const res = await this._request('GET', locateURL(part), null, op);
                if (res.status !== 200) return events.map(approx);
                measured.push(...parseLocate(res.text, part));
            }
            let at = 0;
            const located = new Map(targets.map((e, i) => {
                const sample = measured.slice(at, at + grids[i].length);
                at += grids[i].length;
                return [e, locateEvent(e, sample)];
            }));
            return events.map(e => located.get(e) ?? approx(e));
        } catch (e) {
            if (isCancelled(e)) throw e;
            logDebug(`event location sample failed: ${e.message}`);
            return events.map(approx);
        }
    }

    _loadWeather() {
        const generation = this._generation;
        return new Promise(resolve => {
            this._weatherFile.load_contents_async(null, (file, res) => {
                try {
                    const [, bytes] = file.load_contents_finish(res);
                    if (generation !== this._generation) return resolve();
                    const data = JSON.parse(utf8.decode(bytes));
                    // Até 12 h, uma grade antiga ainda serve de ponto de partida (é refeita logo).
                    // Versão 2: eventos com posição medida de perto (a 1 tinha só a da grade).
                    if (data?.version === 2 && Array.isArray(data.points) && Date.now() - data.at < 12 * 3600 * 1000)
                        this.weather = {points: data.points, events: Array.isArray(data.events) ? data.events : [], at: data.at};
                } catch (_e) { /* ainda sem tempo salvo */ }
                resolve();
            });
        });
    }

    // Tempo de um ponto (o país aberto no cartão), guardado por 1 h.
    async pointWeather(lat, lon) {
        const key = `${lat.toFixed(1)}|${lon.toFixed(1)}`;
        const generation = this._generation;
        const hit = this._pointWeather.get(key);
        if (hit && Date.now() - hit.at < POINT_TTL) return hit.data;
        if (!this.online) throw tagged('offline', _('No internet connection.'));
        // O mesmo ponto pedido de novo antes da resposta (dois monitores, cliques seguidos):
        // um pedido só.
        const running = this._pointJobs.get(key);
        if (running) return running;
        const job = (async () => {
            const op = new Gio.Cancellable();
            this._weatherOps.add(op);
            let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 15000, () => {
                timer = 0;
                op.cancel();
                return GLib.SOURCE_REMOVE;
            });
            try {
                const res = await this._request('GET', pointURL(lat, lon), null, op);
                if (res.status !== 200) throw tagged(res.status === 429 ? 'rate' : 'server', `Open-Meteo: HTTP ${res.status}`);
                if (op.is_cancelled()) throw cancelledError();
                const data = parsePoint(res.text);
                this._pointWeather.set(key, {data, at: Date.now()});
                while (this._pointWeather.size > 60) this._pointWeather.delete(this._pointWeather.keys().next().value);
                return data;
            } catch (e) {
                if (!timer) throw tagged('timeout', 'point weather deadline');
                throw e;
            } finally {
                if (timer) GLib.source_remove(timer);
                this._weatherOps.delete(op);
                if (generation === this._generation) this._pointJobs.delete(key);
            }
        })();
        this._pointJobs.set(key, job);
        return job;
    }

    // ---------- imagens das notícias ----------
    // Foto de uma história aberta. Tenta, nesta ordem, parando no primeiro que der certo:
    // 1. a imagem que veio no feed (da manchete ou de outra versão da mesma história);
    // 2. a foto de destaque da página do artigo (og:image), nos 2 primeiros links diretos;
    // 3. uma busca da manchete no Bing Notícias (a maioria das manchetes vem do Google
    //    Notícias, cujo feed não traz fotos nem o endereço do artigo).
    // O resultado fica guardado por história: abrir de novo não repete nada.
    storyImage(story, userLang = 'en') {
        if (!story?.title || this._destroyed) return Promise.resolve(null);
        const key = normalize(story.original || story.title).slice(0, 200);
        const generation = this._generation;
        const stale = () => generation !== this._generation || this._destroyed;
        const known = this._storyImages.get(key);
        if (known !== undefined) return known ? this.image(known) : Promise.resolve(null);
        const running = this._storyImageJobs.get(key);
        if (running) return running;
        const job = (async () => {
            // "Não tem foto" só é lembrado se a busca terminou de verdade (sem falha de rede).
            const deadline = Date.now() + 15000;
            const expired = () => Date.now() >= deadline;
            let definitive = true;
            const soft = e => {
                definitive = false;
                return null;
            };
            const tryUrl = async url => {
                if (!url || stale() || expired()) return null;
                const path = await this.image(url);
                if (!path && !this._imageFailed.has(url)) definitive = false;
                return {url, path};
            };
            let found = await tryUrl(story.image);
            for (const link of directLinks(story).slice(0, 3)) {
                if (found?.path || stale() || expired()) break;
                found = await tryUrl(await this._pageImage(link).catch(soft));
            }
            // Buscas da manchete no Bing (até três formas), parando na primeira foto boa.
            for (const attempt of imageSearchPlan(story, userLang)) {
                if (found?.path || stale() || expired()) break;
                if (!this.online) {
                    soft({kind: 'offline'});
                    break;
                }
                const match = await this._searchImage(story, attempt).catch(soft);
                if (!match) continue;
                found = await tryUrl(match.image);
                if (!found?.path && !expired() && match.link && !/^https:\/\/(?:[^/]*\.)?(?:news\.google\.com|bing\.com)\//i.test(match.link))
                    found = await tryUrl(await this._pageImage(match.link).catch(soft));
            }
            if (stale()) return null;
            if (found?.path || (definitive && !expired())) this._storyImages.set(key, found?.path ? found.url : null);
            while (this._storyImages.size > 300) this._storyImages.delete(this._storyImages.keys().next().value);
            return found?.path ?? null;
        })().finally(() => !stale() && this._storyImageJobs.delete(key));
        this._storyImageJobs.set(key, job);
        return job;
    }

    async _pageImage(link) {
        const text = await this.fetchText(link, null, 6000, {accept: 'text/html,application/xhtml+xml;q=0.9', maxBytes: 600 * 1024,
            stopAt: /<\/head>|<body[\s>]/i});
        return pageImage(text, link);
    }

    async _searchImage(story, attempt) {
        const text = await this.fetchText(attempt.url, null, 6000);
        return matchImage(story, parseFeed(text, 20), attempt.titles, attempt.loose);
    }

    // Caminho de uma cópia local, reduzida, da imagem (ou null). Só baixa quando pedida
    // (notícia aberta), uma vez por endereço: depois vem do disco. Imagens pequenas demais
    // (ícones, logotipos), em formato estranho ou que falharam não são tentadas de novo.
    image(url) {
        if (!url || !/^https:\/\//.test(url) || this._destroyed) return Promise.resolve(null);
        if (this._imageFailed.has(url)) return Promise.resolve(null);
        const running = this._imageInflight.get(url);
        if (running) return running;
        const name = `${GLib.compute_checksum_for_string(GLib.ChecksumType.SHA1, url, -1)}.jpg`;
        const path = GLib.build_filenamev([this._imageDir, name]);
        const generation = this._generation;
        const promise = this._imageIndexReady().then(index => {
            if (generation !== this._generation || this._destroyed) return null;
            if (index.has(name)) return path;
            return this._downloadImage(url, path, generation);
        }).catch(e => {
            // Falha de rede ou prazo: tenta de novo numa próxima vez. O resto (não é foto,
            // pequena demais, formato que não abre, HTTP 404) não é tentado de novo.
            if (generation === this._generation && !isCancelled(e) &&
                !['network', 'timeout', 'offline'].includes(classifyError(e).kind)) this._imageFailed.add(url);
            return null;
        }).finally(() => generation === this._generation && this._imageInflight.delete(url));
        this._imageInflight.set(url, promise);
        return promise;
    }

    async _downloadImage(url, path, generation = this._generation) {
        if (!this.online) throw tagged('offline', 'offline');
        if (!await loadPixbuf()) throw tagged('server', 'GdkPixbuf not available');
        if (this._destroyed || generation !== this._generation) throw cancelledError();
        const op = new Gio.Cancellable();
        this._imageOps.add(op);
        let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, IMAGE_TIMEOUT_MS, () => {
            timer = 0;
            op.cancel();
            return GLib.SOURCE_REMOVE;
        });
        try {
            // WebP só é pedido se o sistema souber abrir (o leitor de WebP é um pacote à parte).
            const res = await this._request('GET', url, {binary: true, maxBytes: IMAGE_MAX_BYTES,
                accept: webpSupported() ? 'image/webp,image/jpeg,image/png;q=0.9,image/gif;q=0.5' : 'image/jpeg,image/png;q=0.9,image/gif;q=0.5'}, op);
            if (res.status === 429 || res.status >= 500) throw tagged('network', `HTTP ${res.status}`);
            if (res.status !== 200) throw tagged('server', `HTTP ${res.status}`);
            // Só formatos de foto comuns, reconhecidos pelo conteúdo (não pelo nome nem pelo
            // cabeçalho HTTP). As dimensões vêm do próprio arquivo, sem decodificar: ícones e
            // logotipos são recusados antes de gastar memória com eles.
            const size = imageSize(res.bytes);
            if (!size || (size.type === 'webp' && !webpSupported())) throw tagged('server', 'not a photo');
            const {width: w0, height: h0} = size;
            if (w0 > 12000 || h0 > 12000 || w0 * h0 > 64e6 || w0 < 300 || h0 < 160 || w0 / h0 > 3.2 || w0 / h0 < .6) throw tagged('server', 'not a story photo');
            // Decodificada já reduzida (nunca ampliada), numa linha de execução à parte.
            const scale = Math.min(1, IMAGE_SIZE / Math.max(w0, h0));
            const tw = Math.max(1, Math.round(w0 * scale)), th = Math.max(1, Math.round(h0 * scale));
            const stream = Gio.MemoryInputStream.new_from_bytes(new GLib.Bytes(res.bytes));
            const pixbuf = await new Promise((resolve, reject) => GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(
                stream, tw, th, false, op, (_s, r) => {
                    try { resolve(GdkPixbuf.Pixbuf.new_from_stream_finish(r)); } catch (e) { reject(e); }
                }));
            const w = pixbuf.get_width(), h = pixbuf.get_height();
            if (this._destroyed) throw cancelledError();
            await this._ensureImageDir();
            // JPEG não tem transparência: imagens com canal alfa são assentadas sobre o azul do cartão.
            let out = pixbuf;
            if (pixbuf.get_has_alpha()) {
                out = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, w, h);
                out.fill(0x0b1e33ff);
                pixbuf.composite(out, 0, 0, w, h, 0, 0, 1, 1, GdkPixbuf.InterpType.BILINEAR, 255);
            }
            // Gravação assíncrona; replace() só troca o arquivo quando ele está completo.
            const file = Gio.File.new_for_path(path);
            const output = Gio.MemoryOutputStream.new_resizable();
            try {
                await new Promise((resolve, reject) => out.save_to_streamv_async(output, 'jpeg', ['quality'], ['82'], op,
                    (_s, r) => { try { resolve(GdkPixbuf.Pixbuf.save_to_stream_finish(r)); } catch (e) { reject(e); } }));
            } finally {
                output.close(null); // Apenas memória. A gravação em disco só começa com o JPEG completo.
            }
            const bytes = output.steal_as_bytes();
            const index = await this._imageIndexReady();
            let saved = false;
            await this._queueDisk(async () => {
                if (op.is_cancelled() || generation !== this._generation) return;
                await new Promise((resolve, reject) => file.replace_contents_bytes_async(bytes, null, false,
                    Gio.FileCreateFlags.PRIVATE, op, (f, res) => {
                        try { f.replace_contents_finish(res); resolve(); } catch (e) { reject(e); }
                    }));
                index.set(GLib.path_get_basename(path), Date.now());
                saved = true;
            });
            if (!saved || generation !== this._generation) throw cancelledError();
            this._pruneImages(index);
            return path;
        } finally {
            if (timer) GLib.source_remove(timer);
            this._imageOps.delete(op);
        }
    }

    // Pasta das fotos (e a do cache, se ainda não existir), criadas sem bloquear.
    async _ensureImageDir() {
        await this._ensureCacheDir();
        await new Promise((resolve, reject) => Gio.File.new_for_path(this._imageDir)
            .make_directory_async(GLib.PRIORITY_LOW, null, (f, r) => {
                try { f.make_directory_finish(r); resolve(); } catch (e) {
                    if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS)) resolve();
                    else reject(e);
                }
            }));
    }

    // Índice das fotos guardadas (nome → data), lido uma vez da pasta, sem bloquear.
    _imageIndexReady() {
        this._imageIndex ??= (async () => {
            const index = new Map();
            try {
                const dir = Gio.File.new_for_path(this._imageDir);
                const list = await new Promise((resolve, reject) => dir.enumerate_children_async('standard::name,time::modified',
                    Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_LOW, null, (d, r) => { try { resolve(d.enumerate_children_finish(r)); } catch (e) { reject(e); } }));
                for (;;) {
                    const infos = await new Promise((resolve, reject) => list.next_files_async(50, GLib.PRIORITY_LOW, null,
                        (l, r) => { try { resolve(l.next_files_finish(r)); } catch (e) { reject(e); } }));
                    if (!infos.length) break;
                    for (const info of infos)
                        if (info.get_name().endsWith('.jpg')) index.set(info.get_name(), Number(info.get_attribute_uint64('time::modified')) * 1000);
                }
                list.close_async(GLib.PRIORITY_LOW, null, null);
            } catch (_e) {
                // pasta ainda não existe
            }
            return index;
        })();
        return this._imageIndex;
    }

    // Mantém só as fotos mais recentes (no máximo IMAGE_CACHE_FILES), apagando sem bloquear.
    _pruneImages(index) {
        if (index.size <= IMAGE_CACHE_FILES) return;
        const old = [...index].sort((a, b) => b[1] - a[1]).slice(IMAGE_CACHE_FILES);
        for (const [name] of old) {
            index.delete(name);
            Gio.File.new_for_path(GLib.build_filenamev([this._imageDir, name])).delete_async(GLib.PRIORITY_LOW, null, (f, r) => {
                try { f.delete_finish(r); } catch (_e) { /* já apagado */ }
            });
        }
    }

    destroy() {
        this._destroyed = true;
        for (const cancel of this._fetchOps.values()) cancel();
        this._fetchOps.clear();
        this._feeds.clear();
        this._translationJobs.clear();
        this._modelListeners.clear();
        for (const op of this._weatherOps) op.cancel();
        this._weatherOps.clear();
        this.cancelAll();
        for (const c of this._ctxCancellables) c.cancel();
        this._ctxCancellables.clear();
        if (this._ctxSaveId) {
            GLib.source_remove(this._ctxSaveId);
            this._ctxSaveId = 0;
            this._saveContexts();
        }
        if (this._saveId) {
            GLib.source_remove(this._saveId);
            this._saveId = 0;
            this._saveDisk();
        }
        if (this._trSaveId) {
            GLib.source_remove(this._trSaveId);
            this._trSaveId = 0;
            this._saveTranslations();
        }
        this.session?.abort();
        this.session = null;
        this.resetAiConnections();
        for (const op of this._imageOps) op.cancel();
        this._imageOps.clear();
        this._listeners.clear();
        this.inflight.clear();
    }
}
