// Cliente de notícias de mentira: cada chamada fica registrada e é respondida pelo teste.
import {core} from './gi-core.mjs';
const {GLib, Gio} = core;
export const calls = {world: [], load: [], weather: [], cables: 0, clients: []};
export function isCancelled(e) { return e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) ?? false; }
export const cancelled = () => new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, 'cancelada');
export class NewsClient {
    constructor({ttlMinutes = 30, lang = 'en'} = {}) { this.ttl = ttlMinutes * 60000; this.lang = lang; this.weather = null; this.ready = Promise.resolve(); this.listeners = new Set(); this.contextModel = null; calls.clients.push(this); }
    get online() { return Gio.NetworkMonitor.get_default().network_available; }
    get metered() { return Gio.NetworkMonitor.get_default().network_metered; }
    setTTL(m) { this.ttl = Math.max(5, m) * 60000; } setLanguage(l) { this.lang = l; }
    onUpdate(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); } onModel() { return () => {}; }
    key(c) { return c.c; } peek() { return null; } peekContext() { return null; }
    resetAiConnections() {} resetContextErrors() {} clear() {} destroy() { this.destroyed = true; }
    loadWorld(match, options, extra) { return new Promise((resolve, reject) => calls.world.push({client: this, match, options, extra, resolve, reject})); }
    load(country, options, extra) { return new Promise((resolve, reject) => calls.load.push({country, extra, resolve, reject})); }
    loadWeather(o) { return new Promise((resolve, reject) => calls.weather.push({o, resolve, reject})); }
    pointWeather() { return Promise.reject(new Error('sem tempo no simulador')); }
    cables() { calls.cables++; return Promise.resolve(null); }
    cableDetail() { return Promise.reject(new Error('x')); } storyImage() { return Promise.resolve(null); }
    aiTranslate() { return Promise.resolve(null); } context() { return Promise.reject(new Error('x')); }
}
