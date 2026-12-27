import fs from 'node:fs';
import {Actor, Settings} from './gi-core.mjs';
const signals = () => ({h: new Map(), n: 1, connect(sig, fn) { const id = this.n++; this.h.set(id, {sig, fn}); return id; }, disconnect(id) { this.h.delete(id); },
    connectObject() {}, disconnectObject() {}, emit(sig, ...a) { for (const x of [...this.h.values()]) if (x.sig === sig) x.fn(...a); }});
export const shell = {dir: null, settings: null, monitors: [{x: 0, y: 0, width: 1920, height: 1080, index: 0}], locked: false};
export const layoutManager = {...signals(), _backgroundGroup: new Actor(), get monitors() { return shell.monitors; }, primaryIndex: 0};
export const sessionMode = {...signals(), get isLocked() { return shell.locked; }};
export const screenShield = {get locked() { return shell.locked; }};
export const panel = {addToStatusArea() {}};
globalThis.global = {
    display: {...signals(), focus_window: null, get_monitor_in_fullscreen: () => false},
    window_manager: signals(), workspace_manager: {get_active_workspace: () => ({list_windows: () => []})},
    stage: {get_key_focus: () => null, set_key_focus() {}, grab: () => ({dismiss() {}})}, create_app_launch_context: () => ({}),
};
export class Button extends Actor { constructor() { super(); this.menu = {isOpen: false, addMenuItem() {}, connectObject() {}, disconnectObject() {}, close() {}}; } }
export class PopupBaseMenuItem extends Actor {}
export class PopupMenuItem extends Actor {}
export class PopupSeparatorMenuItem extends Actor {}
export class PopupMenuSection extends Actor { addMenuItem() {} removeAll() {} }
export class Extension {
    constructor() { this.path = shell.dir; this.uuid = 'globo-vivo@romulogodoi'; }
    getSettings() { return (shell.settings ??= new Settings(fs.readFileSync(`${shell.dir}/schemas/org.gnome.shell.extensions.globo-vivo.gschema.xml`, 'utf8'))); }
    openPreferences() {}
}
