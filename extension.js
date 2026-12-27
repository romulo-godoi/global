import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import {logError, logDebug} from './log.js';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {_, ngettext, fmt, supportedLang} from './i18n.js';
import {currentLang, loadTranslations, homeCountry, homeZone, systemZoneId, prepareLocale, ensureCatalog} from './locale.js';
import {Welcome} from './welcome.js';
import {searchCountries} from './busca.js';
import {clamp, wrap, toView, fromView, centerFor, easeInOut, lerpLon, sunPosition, countryAt, oceanName} from './globeMath.js';
import {paintBackground, paintGlobe, paintHover, paintCableHighlight, hitItem, clearPaintCaches, prunePaintSlots, drawEventIcon, drawEventArea, drawWeatherSwatch} from './painter.js';
import {NewsClient, isCancelled} from './news.js';
import {flagEmoji, buildCountryMatcher, nameFor, FRESH_HOURS, RECENT_HOURS} from './sources.js';
import {MULTI_ZONE_CITY, zoneCandidates, clockSentence, dayWord} from './timezones.js';
import {CONTEXT_MESSAGES, modelLabel} from './contexto.js';
import {loadKey} from './chave.js';
import {parseCustomSources} from './fontes.js';
import {weatherPanel, eventLabel, eventTooltip, eventsSummary, resolveUnits, legendRows, WEATHER_TTL} from './clima.js';
import {drawSkyIcon, drawStatIcon} from './icones.js';
import {cablePage, countryIndex, landingsByCountry, nearestCable} from './cabos.js';
import {sourceLanguage} from './traduz.js';

const MAX_FAVORITES = 40;
// Zoom: de 0,65 (planeta inteiro com folga) a 6 (uma região, como a Europa ou o Sudeste).
const ZOOM_MIN = .65, ZOOM_MAX = 6;
// A partir deste zoom, a roda do mouse aproxima em direção ao cursor (antes, ao centro).
const ZOOM_TO_CURSOR = 1.3;

// O papel de parede do GNOME (Meta.BackgroundActor). Conferido pelo nome da classe se o
// tipo não estiver exposto, para não quebrar caso a API mude numa versão nova.
function isBackgroundActor(actor) {
    const type = Meta.BackgroundActor;
    if (type) return actor instanceof type;
    return /BackgroundActor/.test(actor?.constructor?.name ?? '');
}

function label(text, style = '', wrapText = false) {
    const l = new St.Label({text, style_class: style, x_align: Clutter.ActorAlign.START, x_expand: true});
    if (wrapText) {
        l.clutter_text.line_wrap = true;
        l.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        l.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    } else {
        l.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    }
    return l;
}

// Formatos de data e hora no idioma da interface; 12 ou 24 horas como no GNOME.
let uiLocale = 'en';
let hour12 = false;
let listFormat = null, numberFormat = null;
let timeFormat = null, dateFormat = null, hmFormat = null;

// Nomes de idiomas e de regiões no idioma da interface: o tradutor de nomes é criado uma
// vez por tipo (antes, um novo a cada nome mostrado).
const displayNames = new Map();

function setFormats(locale, use12h) {
    uiLocale = locale;
    hour12 = use12h;
    listFormat = numberFormat = timeFormat = dateFormat = hmFormat = null;
    displayNames.clear();
}

function displayName(type, code) {
    let names = displayNames.get(type);
    if (!names) displayNames.set(type, names = new Intl.DisplayNames([uiLocale], {type}));
    return names.of(code);
}

// Hora e minuto já calculados em outro fuso (GLib), no formato do usuário.
function formatHM(hour, minute) {
    hmFormat ??= new Intl.DateTimeFormat(uiLocale, {hour: hour12 ? 'numeric' : '2-digit', minute: '2-digit', hour12, timeZone: 'UTC'});
    return hmFormat.format(new Date(Date.UTC(2000, 0, 1, hour, minute)));
}

function clock(ms) {
    timeFormat ??= new Intl.DateTimeFormat(uiLocale, {hour: hour12 ? 'numeric' : '2-digit', minute: '2-digit', hour12});
    return timeFormat.format(new Date(ms));
}

function shortDate(ms) {
    dateFormat ??= new Intl.DateTimeFormat(uiLocale, {day: '2-digit', month: '2-digit'});
    return dateFormat.format(new Date(ms));
}

function relativeTime(ms) {
    if (!ms) return '';
    const minutes = Math.round((Date.now() - ms) / 60000);
    if (minutes < 1) return _('now');
    if (minutes < 60) return fmt(_('{n} min ago'), {n: minutes});
    if (minutes < 24 * 60) return fmt(_('{n} h ago'), {n: Math.round(minutes / 60)});
    return shortDate(ms);
}

function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

// "today, 2 h ago", "yesterday at 22:10" ou "on 28/10 at 09:15", no fuso do computador.
function whenLabel(ms) {
    if (!ms) return '';
    const date = new Date(ms), now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (sameDay(date, now)) return fmt(_('today, {relative}'), {relative: relativeTime(ms)});
    if (sameDay(date, yesterday)) return fmt(_('yesterday at {time}'), {time: clock(ms)});
    return fmt(_('on {date} at {time}'), {date: shortDate(ms), time: clock(ms)});
}

function languageName(code) {
    try {
        return displayName('language', code) ?? code;
    } catch (_e) {
        return code;
    }
}

// O sistema tem fonte para estas letras? Sem fontes de chinês e japonês (por exemplo),
// os ideogramas viram caixinhas. Confere alguns caracteres de cada bloco Unicode na fonte
// que o Pango escolheria para eles, e lembra a resposta por bloco.
const glyphBlocks = new Map();
function canDisplay(actor, text) {
    const chars = [...String(text ?? '')].filter(ch => ch.codePointAt(0) > 0x2ff && /\p{L}/u.test(ch));
    if (!chars.length) return true;
    const byBlock = new Map();
    for (const ch of chars) {
        const block = ch.codePointAt(0) >> 7;
        if (!byBlock.has(block)) byBlock.set(block, ch);
    }
    for (const [block, ch] of byBlock) {
        if (!glyphBlocks.has(block)) {
            let ok = true;
            try {
                const context = actor.get_pango_context();
                const fontset = context.get_font_map().load_fontset(context, context.get_font_description(),
                    context.get_language() ?? Pango.Language.get_default());
                const font = fontset?.get_font(ch.codePointAt(0));
                if (font) ok = font.has_char(ch);
            } catch (_e) {
                ok = true; // sem como saber: mostra o texto
            }
            glyphBlocks.set(block, ok);
        }
        if (!glyphBlocks.get(block)) return false;
    }
    return true;
}

// Endereço do site (sem "www."), para quando o nome do veículo não pode ser desenhado.
function siteOf(link) {
    return /^https?:\/\/(?:www\.)?([^/:?#]+)/i.exec(link ?? '')?.[1] ?? '';
}

// "BBC and 8 more sources in 4 regions"
function reachText(item) {
    if (!(item.voices > 1)) return item.source;
    const more = item.voices - 1;
    const base = fmt(ngettext('{source} and {n} more source', '{source} and {n} more sources', more), {source: item.source, n: more});
    const regions = item.regions?.length ?? 0;
    return regions > 1 ? fmt(_('{reach} in {n} regions'), {reach: base, n: regions}) : base;
}

// Botões-pílula lado a lado, quebrando linha quando não cabem. A largura de cada um é
// estimada pelo texto (o tema só mede atores já no palco), com folga.
function pillRows(pills, maxWidth) {
    const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true, style_class: 'globo-vivo-pills'});
    let row = null, used = 0;
    for (const {actor, text} of pills) {
        const width = text.length * 6.1 + 22;
        if (!row || used + width > maxWidth) {
            row = new St.BoxLayout({style_class: 'globo-vivo-pill-row'});
            box.add_child(row);
            used = 0;
        }
        row.add_child(actor);
        used += width + 6;
    }
    return box;
}

function hostOf(url) {
    const m = /^https?:\/\/(?:www\.)?([^/?#]+)/i.exec(url ?? '');
    return m ? m[1] : '';
}

// Barra de busca de países, no topo da coluna. Digitar mostra até 6 países (nome no seu
// idioma, em inglês, nativo, sigla ou apelido); Enter ou clique abre o país no globo.
// Setas escolhem, Esc limpa. Nada é consultado na internet enquanto se digita.
const SEARCH_H = 54;

class CountrySearch {
    constructor(ext, {x, y, width, onPick}) {
        this._ext = ext;
        this._onPick = onPick;
        this._results = [];
        this._selected = 0;
        this._blurId = 0;
        this.entry = new St.Entry({style_class: 'globo-vivo-search', hint_text: _('Search for a country…'), can_focus: true,
            width, x, y, track_hover: true, reactive: true});
        this.entry.set_primary_icon(new St.Icon({icon_name: 'edit-find-symbolic', style_class: 'globo-vivo-search-icon'}));
        this._clear = new St.Icon({icon_name: 'edit-clear-symbolic', style_class: 'globo-vivo-search-icon'});
        this.entry.connect('secondary-icon-clicked', () => this.reset(false));
        this.list = new St.BoxLayout({style_class: 'globo-vivo-search-results', orientation: Clutter.Orientation.VERTICAL,
            x, y: y + 44, width, visible: false, reactive: true});
        const text = this.entry.clutter_text;
        text.connect('text-changed', () => this._update());
        text.connect('activate', () => this._pick(this._selected));
        text.connect('key-press-event', (_a, event) => this._onKey(event));
        text.connect('key-focus-out', () => {
            // Atraso: um clique num resultado tira o foco antes de chegar ao botão.
            if (this._blurId) GLib.source_remove(this._blurId);
            this._blurId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
                this._blurId = 0;
                this.list.hide();
                return GLib.SOURCE_REMOVE;
            });
        });
        text.connect('key-focus-in', () => {
            this._cancelBlur();
            this._update();
        });
        this.entry.connect('destroy', () => {
            if (this._blurId) GLib.source_remove(this._blurId);
            this._blurId = 0;
        });
    }

    get focused() {
        return global.stage.get_key_focus() === this.entry.clutter_text;
    }

    // Limpa; com blur, devolve o teclado para as janelas.
    _cancelBlur() {
        if (this._blurId) GLib.source_remove(this._blurId);
        this._blurId = 0;
    }

    reset(blur = true) {
        this.entry.text = '';
        this.list.hide();
        if (blur && this.focused) global.stage.set_key_focus(null);
        this._cancelBlur();
    }

    _update() {
        const query = this.entry.text;
        this.entry.set_secondary_icon(query ? this._clear : null);
        const ext = this._ext;
        const countries = ext._byCode.values();
        this._results = searchCountries(query, countries, c => ext.nameOf(c));
        this._selected = 0;
        this.list.destroy_all_children();
        if (!query.trim()) {
            this.entry.accessible_name = _('Search for a country…');
            this.list.hide();
            return;
        }
        if (!this._results.length) {
            this.list.add_child(new St.Label({text: _('No country found'), style_class: 'globo-vivo-search-empty'}));
        }
        this._results.forEach(({country, name}, index) => {
            const row = new St.BoxLayout({style_class: 'globo-vivo-search-row', x_expand: true, x_align: Clutter.ActorAlign.FILL});
            const flag = flagEmoji(country.c);
            row.add_child(new St.Label({text: flag || '🌐', style_class: 'globo-vivo-search-flag', y_align: Clutter.ActorAlign.CENTER}));
            row.add_child(new St.Label({text: name, style_class: 'globo-vivo-search-name', y_align: Clutter.ActorAlign.CENTER, x_expand: true}));
            // O nome em inglês ajuda quando a busca casou por ele ("Germany" → Alemanha).
            if (country.n && country.n !== name)
                row.add_child(new St.Label({text: country.n, style_class: 'globo-vivo-search-alt', y_align: Clutter.ActorAlign.CENTER}));
            const button = new St.Button({child: row, style_class: 'globo-vivo-search-result', can_focus: false, x_expand: true,
                x_align: Clutter.ActorAlign.FILL, accessible_name: name});
            button.connectObject('clicked', () => this._pick(index), this.entry);
            button.connectObject('notify::hover', () => {
                if (button.hover) this._highlight(index);
            }, this.entry);
            this.list.add_child(button);
        });
        this._highlight(0);
        this.list.show();
    }

    _highlight(index) {
        this._selected = index;
        const name = this._results[index]?.name ?? _('No country found');
        this.entry.accessible_name = this._results.length ? `${name} (${index + 1}/${this._results.length})` : name;
        const rows = this.list.get_children().filter(c => c instanceof St.Button);
        rows.forEach((row, i) => {
            if (i === index) row.add_style_pseudo_class('selected');
            else row.remove_style_pseudo_class('selected');
        });
    }

    _onKey(event) {
        const key = event.get_key_symbol();
        if (key === Clutter.KEY_Down && !this.entry.text) {
            this.entry.get_parent().grab_key_focus();
            return Clutter.EVENT_STOP;
        }
        if (key === Clutter.KEY_Escape) {
            this.reset(true);
            return Clutter.EVENT_STOP;
        }
        if (!this._results.length) return Clutter.EVENT_PROPAGATE;
        if (key === Clutter.KEY_Down || key === Clutter.KEY_Up) {
            const n = this._results.length;
            this._highlight((this._selected + (key === Clutter.KEY_Down ? 1 : n - 1)) % n);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _pick(index) {
        const found = this._results[index];
        if (!found) return;
        this.reset(true);
        this._onPick(found.country);
    }

    setVisible(visible) {
        this.entry.visible = visible;
        if (!visible) this.list.hide();
    }

    destroy() {
        if (this._blurId) GLib.source_remove(this._blurId);
        this._blurId = 0;
        if (this.focused) global.stage.set_key_focus(null);
        if (!this._clear.get_parent()) this._clear.destroy();
        this.list?.destroy();
        this.entry?.destroy();
        this.list = this.entry = null;
        this._results = [];
    }
}

// Foto da notícia, quando a fonte traz uma. Baixada só quando a notícia é aberta (e só
// se as imagens estiverem ligadas), já reduzida e guardada em disco pelo cliente; aparece
// sem empurrar o texto antes de estar pronta.
// Tempo agora no país, com ícones: o tempo (grande), a temperatura e a condição; embaixo,
// sensação, vento, chance de chuva e mínima/máxima, cada uma com o seu símbolo; acima, os
// alertas de eventos extremos com o mesmo símbolo do globo. Para leitores de tela, a frase.
class WeatherPanel {
    constructor(width) {
        // Largura útil: a do corpo do cartão menos o recuo da caixa (12 + 8 px) e uma folga.
        this._width = width - 24;
        this._sky = null;
        this.actor = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'globo-vivo-weather-box',
            x_expand: true, visible: false, reactive: false});
        this._alerts = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'globo-vivo-weather-alerts', visible: false});
        this._main = new St.BoxLayout({style_class: 'globo-vivo-weather-main', visible: false});
        this._icon = new St.DrawingArea({width: 54, height: 54, y_align: Clutter.ActorAlign.CENTER});
        this._icon.connect('repaint', area => {
            const cr = area.get_context();
            try {
                if (this._sky) drawSkyIcon(cr, this._sky, 27, 27, 54);
            } finally {
                cr.$dispose();
            }
        });
        const words = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, y_align: Clutter.ActorAlign.CENTER, x_expand: true});
        const row = new St.BoxLayout({style_class: 'globo-vivo-weather-headline'});
        this._temp = new St.Label({style_class: 'globo-vivo-weather-temp', y_align: Clutter.ActorAlign.END});
        this._where = new St.Label({style_class: 'globo-vivo-weather-where', y_align: Clutter.ActorAlign.END, x_expand: true});
        this._where.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        row.add_child(this._temp);
        row.add_child(this._where);
        this._cond = label('', 'globo-vivo-weather-cond', true);
        this._cond.width = this._width - 64;
        words.add_child(row);
        words.add_child(this._cond);
        this._main.add_child(this._icon);
        this._main.add_child(words);
        this._stats = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'globo-vivo-weather-stats', visible: false});
        this.actor.add_child(this._alerts);
        this.actor.add_child(this._main);
        this.actor.add_child(this._stats);
    }

    clear() {
        this.actor.hide();
        this._alerts.destroy_all_children();
        this._alerts.hide();
        this._main.hide();
        this._stats.destroy_all_children();
        this._stats.hide();
        this._sentence = '';
        this._alertText = [];
    }

    // events: os eventos extremos no país; units: 'metric' ou 'imperial'.
    setAlerts(events, units) {
        this._alerts.destroy_all_children();
        this._alertText = events.map(e => fmt(_('Alert: {event}.'), {event: eventLabel(e, units)}));
        events.forEach((e, i) => {
            const line = new St.BoxLayout({style_class: 'globo-vivo-weather-alert'});
            const icon = new St.DrawingArea({width: 22, height: 22, y_align: Clutter.ActorAlign.START});
            icon.connect('repaint', area => {
                const cr = area.get_context();
                try {
                    drawEventIcon(cr, e.type, 11, 11, e.type === 'cyclone' ? 9 : 8);
                } finally {
                    cr.$dispose();
                }
            });
            const text = label(this._alertText[i], 'globo-vivo-weather-alert-text', true);
            text.width = this._width - 30;
            line.add_child(icon);
            line.add_child(text);
            this._alerts.add_child(line);
        });
        this._alerts.visible = events.length > 0;
        this._sync();
    }

    // panel: weatherPanel() de clima.js; central: o ponto é o centro de um país grande.
    setWeather(panel, central = false) {
        this._stats.destroy_all_children();
        if (!panel) {
            this._main.hide();
            this._stats.hide();
            this._sentence = '';
            this._sync();
            return;
        }
        this._sky = panel.icon;
        this._icon.queue_repaint();
        this._temp.text = panel.temp;
        this._where.text = central ? _('central region') : '';
        this._cond.text = panel.condition;
        // Cada informação: símbolo, valor e o nome embaixo (largura igual para todas). Em
        // cartões estreitos (telas pequenas), duas por linha, para nada ficar cortado.
        const n = panel.stats.length;
        let perRow = Math.max(3, n);
        if ((this._width - 4) / perRow < 90) perRow = 2;
        const chip = Math.floor((this._width - 4) / perRow);
        let rowBox = null;
        panel.stats.forEach((stat, index) => {
            const box = new St.BoxLayout({style_class: 'globo-vivo-weather-stat', width: chip});
            const icon = new St.DrawingArea({width: 20, height: 20, y_align: Clutter.ActorAlign.CENTER});
            icon.connect('repaint', area => {
                const cr = area.get_context();
                try {
                    drawStatIcon(cr, stat.icon, 10, 10, 20);
                } finally {
                    cr.$dispose();
                }
            });
            const texts = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
            const value = new St.Label({text: stat.value, style_class: 'globo-vivo-weather-stat-value'});
            const name = new St.Label({text: stat.label, style_class: 'globo-vivo-weather-stat-label'});
            for (const l of [value, name]) l.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            texts.add_child(value);
            texts.add_child(name);
            box.add_child(icon);
            box.add_child(texts);
            if (index % perRow === 0) {
                rowBox = new St.BoxLayout({style_class: 'globo-vivo-weather-stats-row'});
                this._stats.add_child(rowBox);
            }
            rowBox.add_child(box);
        });
        this._main.show();
        this._stats.visible = panel.stats.length > 0;
        this._sentence = panel.sentence;
        this._sync();
    }

    // O tempo do país já está na tela?
    get shown() {
        return this._main.visible;
    }

    // Texto completo (alertas e tempo), também para leitores de tela.
    get text() {
        return [...(this._alertText ?? []), this._sentence].filter(Boolean).join('\n');
    }

    _sync() {
        this.actor.visible = this._alerts.visible || this._main.visible;
        this.actor.accessible_name = this.text;
    }
}

// Cartão de um cabo submarino: nome, situação (em operação desde… / previsto para…),
// extensão, as empresas donas, quem construiu e onde o cabo chega (país a país, com
// bandeiras). Os detalhes vêm da TeleGeography ao abrir (e ficam guardados 30 dias).
class CableCard {
    constructor(layer, ext, {x, y, width, onClose, fit}) {
        this._ext = ext;
        this._fit = fit;
        this._width = width;
        this.cable = null;
        this._request = 0;
        this.actor = new St.BoxLayout({style_class: 'globo-vivo-card globo-vivo-cable-card', orientation: Clutter.Orientation.VERTICAL,
            reactive: true, visible: false, width});
        this.actor.set_position(x, y);
        const heading = new St.BoxLayout({x_expand: true, style_class: 'globo-vivo-heading'});
        this._swatch = new St.DrawingArea({width: 30, height: 22, y_align: Clutter.ActorAlign.CENTER, style_class: 'globo-vivo-cable-swatch'});
        this._swatch.connect('repaint', area => {
            const cr = area.get_context();
            try {
                const [r, g, b] = [1, 3, 5].map(i => parseInt(this.cable?.color?.slice(i, i + 2) ?? '9f', 16) / 255);
                cr.setLineCap(1); // ROUND
                cr.moveTo(2, 15);
                cr.curveTo(10, 3, 18, 21, 28, 8);
                cr.setSourceRGBA(1, .72, .35, .25);
                cr.setLineWidth(6);
                cr.strokePreserve();
                cr.setSourceRGBA(r * .5 + .5, g * .5 + .43, b * .5 + .28, 1);
                cr.setLineWidth(2.2);
                cr.stroke();
            } finally {
                cr.$dispose();
            }
        });
        this._name = label('', 'globo-vivo-country', true);
        this._name.y_align = Clutter.ActorAlign.CENTER;
        const close = new St.Button({style_class: 'globo-vivo-icon-button globo-vivo-close', can_focus: true, label: '×',
            accessible_name: _('Close'), y_align: Clutter.ActorAlign.START});
        close.connectObject('clicked', () => onClose(), layer);
        heading.add_child(this._swatch);
        heading.add_child(this._name);
        heading.add_child(close);

        this._status = label('', 'globo-vivo-clock', true);
        this._facts = label('', 'globo-vivo-cable-facts', true);
        this._ownersTitle = label(ngettext('Company responsible', 'Companies responsible', 2), 'globo-vivo-extras-title', true);
        this._owners = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'globo-vivo-cable-owners'});
        this._suppliers = label('', 'globo-vivo-source', true);
        this._landingsTitle = label('', 'globo-vivo-extras-title', true);
        this._landings = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'globo-vivo-cable-landings'});
        this._message = label('', 'globo-vivo-source', true);
        const buttons = new St.BoxLayout({style_class: 'globo-vivo-actions'});
        this._site = new St.Button({style_class: 'globo-vivo-main-button', label: _('Cable website'), can_focus: true, visible: false});
        this._site.connectObject('clicked', () => {
            if (this._detail?.url) this._ext.openURL(this._detail.url);
        }, layer);
        this._map = new St.Button({style_class: 'globo-vivo-quiet-button', label: _('Open in the TeleGeography map'), can_focus: true});
        this._map.connectObject('clicked', () => {
            if (this.cable) this._ext.openURL(cablePage(this.cable.id));
        }, layer);
        this._retry = new St.Button({style_class: 'globo-vivo-quiet-button', label: _('Try again'), can_focus: true, visible: false});
        this._retry.connectObject('clicked', () => this._load(), layer);
        buttons.add_child(this._site);
        buttons.add_child(this._map);
        buttons.add_child(this._retry);
        this._note = label(_('Data: TeleGeography Submarine Cable Map. Routes are schematic, not the exact path on the seabed.'),
            'globo-vivo-legend-note', true);

        this.body = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'globo-vivo-card-body', x_expand: true});
        for (const item of [this._status, this._facts, this._message, this._ownersTitle, this._owners, this._suppliers,
            this._landingsTitle, this._landings, buttons, this._note])
            this.body.add_child(item);
        this.scroll = new St.ScrollView({style_class: 'globo-vivo-card-scroll', hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true, x_expand: true});
        if (typeof this.scroll.set_child === 'function') this.scroll.set_child(this.body);
        else this.scroll.add_actor(this.body);
        this.body.connect('notify::height', () => this._fit());
        this.actor.add_child(heading);
        this.actor.add_child(this.scroll);
    }

    get visible() {
        return this.actor.visible;
    }

    show(cable) {
        this.cable = cable;
        this._detail = null;
        this._name.text = cable.name;
        this._swatch.queue_repaint();
        if (!this.actor.visible) {
            this.actor.opacity = 0;
            this.actor.translation_y = 10;
            this.actor.show();
            this.actor.ease({opacity: 255, translation_y: 0, duration: 180, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
        this.scroll.vadjustment?.set_value(0);
        this._load();
    }

    hide() {
        ++this._request;
        this.cable = null;
        this._detail = null;
        this.actor.hide();
    }

    async _load() {
        const id = ++this._request;
        const cable = this.cable;
        this._fill(null);
        this._message.text = _('Loading the companies…');
        this._message.show();
        this._retry.hide();
        try {
            const detail = await this._ext.cableDetail(cable.id);
            if (id !== this._request) return;
            this._fill(detail);
        } catch (e) {
            if (id !== this._request) return;
            logDebug(`cable ${cable.id}: ${e.message}`);
            this._message.text = _('Could not load the details of this cable now.');
            this._retry.show();
        }
        this._fit();
    }

    _fill(detail) {
        this._detail = detail;
        this._owners.destroy_all_children();
        this._landings.destroy_all_children();
        const has = !!detail;
        for (const item of [this._ownersTitle, this._owners, this._landingsTitle, this._landings]) item.visible = has;
        this._status.visible = this._facts.visible = this._suppliers.visible = false;
        this._site.visible = !!detail?.url;
        if (!detail) return;
        this._message.hide();
        this._retry.hide();
        const list = items => {
            try {
                return (listFormat ??= new Intl.ListFormat([uiLocale], {type: 'conjunction'})).format(items);
            } catch (_e) {
                return items.join(', ');
            }
        };
        // Situação: previsto (com a data) ou em operação (desde o ano).
        // "2030 Q1" → "1º trimestre de 2030" (cada idioma escreve o trimestre do seu jeito).
        const quarter = /^(\d{4})\s*Q([1-4])$/.exec(detail.rfs);
        // Translators: a quarter of a year, e.g. "Q1 2030" (in Portuguese, "1º trimestre de 2030").
        const when = quarter ? fmt(_('Q{n} {year}'), {n: quarter[2], year: quarter[1]}) : detail.rfs;
        this._status.text = detail.planned
            ? when ? fmt(_('Planned for {date}'), {date: when}) : _('Planned')
            : detail.rfsYear ? fmt(_('In service since {year}'), {year: detail.rfsYear}) : _('In service');
        this._status.show();
        const groups = landingsByCountry(detail.landings, this._ext.cableCountryIndex());
        const facts = [];
        if (detail.lengthKm) {
            const units = this._ext.units();
            const value = units === 'imperial' ? Math.round(detail.lengthKm * .621371) : detail.lengthKm;
            facts.push(fmt(units === 'imperial' ? _('{length} mi long') : _('{length} km long'),
                {length: (numberFormat ??= new Intl.NumberFormat([uiLocale])).format(value)}));
        }
        const points = detail.landings.length;
        if (points) facts.push(fmt(ngettext('{n} landing point', '{n} landing points', points), {n: points}));
        this._facts.text = facts.join('. ');
        this._facts.visible = facts.length > 0;

        // Empresas donas: uma por linha, com um traço âmbar à esquerda.
        if (detail.owners.length) {
            this._ownersTitle.text = ngettext('Company responsible', 'Companies responsible', detail.owners.length);
            for (const owner of detail.owners) {
                const row = label(owner, 'globo-vivo-cable-owner', true);
                row.width = this._width - 64;
                this._owners.add_child(row);
            }
        } else {
            this._ownersTitle.text = ngettext('Company responsible', 'Companies responsible', 2);
            this._owners.add_child(label(_('Not informed by the source.'), 'globo-vivo-source', true));
        }
        if (detail.suppliers.length) {
            this._suppliers.text = fmt(_('Built by {suppliers}.'), {suppliers: list(detail.suppliers)});
            this._suppliers.show();
        }
        // Onde chega: país a país, com a bandeira e as cidades.
        this._landingsTitle.text = groups.length
            ? fmt(ngettext('Lands in {n} country', 'Lands in {n} countries', groups.length), {n: groups.length})
            : '';
        this._landingsTitle.visible = groups.length > 0;
        for (const g of groups) {
            const flag = g.code ? flagEmoji(g.code) : '';
            const name = this._ext.regionName(g.code) ?? g.country;
            const text = g.cities.length ? fmt(_('{country}: {cities}'), {country: name, cities: list(g.cities)}) : name;
            const row = label(`${flag ? `${flag}  ` : ''}${text}`, 'globo-vivo-cable-landing', true);
            row.width = this._width - 52;
            this._landings.add_child(row);
        }
    }
}

class StoryImage {
    constructor(ext, width, onShown) {
        this._ext = ext;
        this._onShown = onShown;
        this._seq = 0;
        this.actor = new St.Widget({style_class: 'globo-vivo-photo', width, height: Math.round(width * .5), visible: false});
        this.actor.connect('destroy', () => { this._seq++; });
    }

    // story: a notícia ({title, original?, image?, link, links?, lang?}).
    show(story) {
        this.clear();
        const seq = this._seq;
        if (!story || !this._ext.imagesEnabled()) return;
        this._ext.storyImage(story).then(path => {
            if (seq !== this._seq || !path || !this.actor) return;
            this.actor.style = `background-image: url("${GLib.filename_to_uri(path, null)}");`;
            this.actor.opacity = 0;
            this.actor.show();
            this.actor.ease({opacity: 255, duration: 220, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            this._onShown?.();
        }).catch(() => {});
    }

    clear() {
        this._seq++;
        this.actor.hide();
        this.actor.style = null;
    }

    destroy() {
        this._seq++;
        this.actor?.destroy();
        this.actor = null;
    }
}

// Bloco "Contexto": texto gerado pela IA, as fontes da notícia e os sites consultados.
// Usado no cartão do país (sob demanda) e na notícia aberta do top 10 (automático).
// Nenhum pedido sai daqui sem passar pelo cache do cliente (ext.peekContext/contextFor).
class ContextView {
    constructor(ext, onChange, width) {
        this._ext = ext;
        this._onChange = onChange;
        this._width = width;
        this._story = null;
        this._id = 0;
        this._error = null;
        this._retry = null;
        this.actor = new St.BoxLayout({style_class: 'globo-vivo-context', orientation: Clutter.Orientation.VERTICAL,
            x_expand: true, visible: false});
        const head = new St.BoxLayout({style_class: 'globo-vivo-context-head', x_expand: true});
        this._dot = new St.Widget({style_class: 'globo-vivo-dot loading', y_align: Clutter.ActorAlign.CENTER});
        head.add_child(this._dot);
        head.add_child(label(_('Context'), 'globo-vivo-context-title'));
        this._text = label('', 'globo-vivo-context-text', true);
        this._action = new St.Button({style_class: 'globo-vivo-quiet-button globo-vivo-small-button', can_focus: true,
            visible: false, x_align: Clutter.ActorAlign.START, x_expand: false});
        this._action.connectObject('clicked', () => this._retry?.(), this.actor);
        this._links = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'globo-vivo-context-links',
            x_expand: true});
        this._note = label('', 'globo-vivo-context-note', true);
        for (const child of [head, this._text, this._action, this._links, this._note]) this.actor.add_child(child);
    }

    get visible() { return this.actor?.visible ?? false; }
    get story() { return this._story; }

    destroy() {
        ++this._id;
        this._retry = null;
        this._story = null;
        this.actor?.destroy();
        this.actor = null;
        this._dot = this._text = this._action = this._links = this._note = null;
    }

    open(story) {
        this._story = story;
        this.actor.show();
        const cached = this._ext.peekContext(story);
        if (cached) this._render(cached);
        else this._request();
    }

    close() {
        ++this._id;
        this._story = null;
        this._error = null;
        if (this.actor.visible) {
            this.actor.hide();
            this._onChange();
        }
    }

    // Chave nova nas preferências: quem estava esperando por ela tenta de novo.
    keyChanged() {
        if (this.actor.visible && this._story && ['nokey', 'key'].includes(this._error?.kind)) this._request();
    }

    _setDot(state) {
        for (const c of ['fresh', 'loading', 'problem']) this._dot.remove_style_class_name(c);
        this._dot.add_style_class_name(state);
    }

    async _request() {
        const id = ++this._id;
        const story = this._story;
        this._error = null;
        this._setDot('loading');
        this._text.text = _('Generating the context with AI…');
        this._text.add_style_class_name('dim');
        this._action.hide();
        this._note.text = '';
        this._note.hide();
        this._renderLinks(story, null);
        this._onChange();
        try {
            const entry = await this._ext.contextFor(story);
            if (id === this._id) this._render(entry);
        } catch (e) {
            if (id === this._id && !isCancelled(e)) this._showError(e);
        }
    }

    _render(entry) {
        this._error = null;
        this._setDot('fresh');
        this._text.remove_style_class_name('dim');
        this._text.text = entry.text;
        this._action.hide();
        this._renderLinks(this._story, entry.sources, entry.queries);
        const outlets = 1 + (this._story?.related?.length ?? 0);
        const values = {model: modelLabel(entry.model), when: whenLabel(entry.at), n: outlets};
        this._note.text = entry.grounded
            ? fmt(_('Generated by AI ({model}) with Google Search, {when}. It may contain errors; check the sources.'), values)
            : fmt(ngettext('Generated by AI ({model}) from the story collected by Globo Vivo, {when}. It may contain errors; check the sources.',
                'Generated by AI ({model}) from {n} versions of the story collected by Globo Vivo, {when}. It may contain errors; check the sources.',
                outlets), values);
        this._note.show();
        this._onChange();
    }

    _showError(e) {
        const kind = e.kind ?? 'server';
        this._error = {kind};
        if (kind === 'request') logDebug(`context refused by the API: ${e.message}`);
        this._setDot('problem');
        this._text.remove_style_class_name('dim');
        this._text.text = CONTEXT_MESSAGES[kind] ?? CONTEXT_MESSAGES.server;
        if (kind === 'nokey' || kind === 'key') {
            this._action.label = _('Open preferences');
            this._retry = () => this._ext.openPreferences();
        } else {
            this._action.label = _('Try again');
            this._retry = () => this._request();
        }
        this._action.show();
        this._note.hide();
        this._onChange();
    }

    // Fontes da notícia (os veículos que deram a história) e, se houver, os sites que a
    // IA consultou e as pesquisas que ela fez no Google. Botões-pílula: um clique abre no navegador.
    _renderLinks(story, sources, queries) {
        this._links.destroy_all_children();
        const groups = [
            [_('Sources of the story'), story?.links ?? []],
            [_('Sites consulted by the AI'), sources ?? []],
            [_('Google searches'), (queries ?? []).map(q => ({name: q,
                link: `https://www.google.com/search?q=${encodeURIComponent(q)}`}))],
        ];
        for (const [title, list] of groups) {
            const links = list.filter(l => /^https:\/\//i.test(l?.link ?? ''));
            if (!links.length) continue;
            this._links.add_child(label(title, 'globo-vivo-links-title'));
            const pills = links.map(l => {
                const name = (l.name || hostOf(l.link)).replace(/\s+/g, ' ').trim();
                const text = name.length > 34 ? `${name.slice(0, 33)}…` : name;
                const actor = new St.Button({style_class: 'globo-vivo-link', label: text, can_focus: true,
                    accessible_name: fmt(_('Open {name}'), {name})});
                actor.connectObject('clicked', () => this._ext.openURL(l.link), this.actor);
                return {actor, text};
            });
            this._links.add_child(pillRows(pills, this._width));
        }
        this._links.visible = this._links.get_n_children() > 0;
    }
}

const GlobeLayer = GObject.registerClass(
class GlobeLayer extends St.Widget {
    constructor(monitor, ext, primary = true) {
        super({reactive: true, can_focus: true, accessible_name: 'Globo Vivo', clip_to_allocation: true});
        this._ext = ext;
        this._primary = primary;
        this._welcome = null;
        this._welcomeColumn = null;
        this._monitor = monitor;
        this._country = null;
        this._hover = null;
        this._hoverItem = null;
        this._zoomBase = null;
        this._zoomId = 0;
        this._press = null;
        this._geometry = null;
        this._requestId = 0;
        this._cancellable = null;
        this._article = null;
        this._flyId = 0;
        this._saveId = 0;
        this._tipId = 0;
        this._grab = null;
        this._fast = false;
        this._destroyed = false;
        this._loading = false;
        this._lastRes = null;
        const s = ext._settings;
        this._lon = wrap(s.get_double('longitude'));
        this._lat = clamp(s.get_double('latitude'), -80, 80);
        this._zoom = clamp(s.get_double('zoom'), ZOOM_MIN, ZOOM_MAX);
        this.set_position(monitor.x, monitor.y);
        this.set_size(monitor.width, monitor.height);

        this._bg = new St.DrawingArea({reactive: false});
        this._bg.set_size(monitor.width, monitor.height);
        this._bg.connect('repaint', area => this._paintBackground(area));
        this._globe = new St.DrawingArea({reactive: false});
        this._globe.connect('repaint', area => this._paintGlobe(area));
        // Camada só do destaque (bandeira sob o cursor): redesenhar o globo inteiro a cada
        // movimento do mouse deixaria a interação pesada.
        this._overlay = new St.DrawingArea({reactive: false});
        this._overlay.connect('repaint', area => this._paintOverlay(area));
        this.add_child(this._bg);
        this.add_child(this._globe);
        this.add_child(this._overlay);
        this._columnView = 'world';
        this._createWorldPanel();
        this._createCard();
        this._createStory();
        this._tooltip = new St.Label({style_class: 'globo-vivo-tooltip', visible: false});
        this._createCaption();
        if (primary && ext.welcomeActive()) this._createWelcome();
        else if (ext.welcomeActive()) this._showColumn('welcome');
        this._createSearch();
        this.add_child(this._tooltip);
        this._layoutGlobe();

        this.connect('button-press-event', (_a, event) => this._onPress(event));
        this.connect('button-release-event', (_a, event) => this._onRelease(event));
        this.connect('key-press-event', (_, event) => this._globeKey(event));
        this.connect('motion-event', (_a, event) => this._onMotion(event));
        this.connect('scroll-event', (_a, event) => this._onScroll(event));
        this.connect('leave-event', () => {
            if (!this._press && !this._destroyed) this._setHover(null);
            return Clutter.EVENT_PROPAGATE;
        });
        this.connect('destroy', () => this._onDestroy());
    }

    // ---------- apresentação ----------
    _createWelcome() {
        const {width: w, height: h} = this._monitor;
        let column = this._column();
        // Durante a apresentação a busca fica escondida: o cartão ocupa o lugar dela.
        if (column) column = {...column, y: column.y - SEARCH_H, h: column.h + SEARCH_H};
        // Tela estreita (sem a coluna das manchetes): durante a apresentação o cartão ganha
        // uma coluna própria e o globo encolhe ao lado, para o país poder ser clicado.
        if (!column) {
            const cw = Math.round(clamp(w * .4, 320, 440));
            const y = Math.round(clamp(h * .07, 48, 84));
            column = this._welcomeColumn = {x: w - cw - 24, y, w: cw, h: h - y - 24};
        }
        const width = column.w;
        const top = column.y;
        this._welcome = new Welcome(this._ext, {
            width,
            maxHeight: column.h,
            onCountryShown: code => {
                const country = this._ext.countryByCode(code);
                if (country) this.flyTo(country.x, country.y);
            },
        });
        this._welcome.actor.set_position(column.x, top);
        this.add_child(this._welcome.actor);
        this._welcome._fit();
        this._showColumn('welcome');
    }

    closeWelcome() {
        this._welcome?.destroy();
        this._welcome = null;
        if (this._welcomeColumn) {
            this._welcomeColumn = null;
            this._layoutGlobe();
            this.repaintAll();
        }
        this._search?.setVisible(true);
        this._showColumn('world');
    }

    // ---------- manchetes do mundo ----------
    _createWorldPanel() {
        const column = this._column();
        this._world = null;
        if (!column) return;
        this._world = new St.BoxLayout({style_class: 'globo-vivo-world', orientation: Clutter.Orientation.VERTICAL,
            reactive: true, x: column.x, y: column.y, width: column.w});
        const head = new St.BoxLayout({x_expand: true, style_class: 'globo-vivo-world-head'});
        const titles = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
        titles.add_child(label(_('World headlines'), 'globo-vivo-world-title', true));
        this._worldStatus = label(_('Loading…'), 'globo-vivo-world-status', true);
        titles.add_child(this._worldStatus);
        this._worldRefresh = new St.Button({style_class: 'globo-vivo-quiet-button globo-vivo-small-button',
            label: _('Refresh'), can_focus: true, y_align: Clutter.ActorAlign.START});
        this._worldRefresh.connectObject('clicked', () => this._ext.refreshWorld(true), this);
        head.add_child(titles);
        head.add_child(this._worldRefresh);
        this._worldList = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'globo-vivo-world-list', x_expand: true});
        this._worldScroll = new St.ScrollView({
            style_class: 'globo-vivo-world-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
        });
        if (typeof this._worldScroll.set_child === 'function') this._worldScroll.set_child(this._worldList);
        else this._worldScroll.add_actor(this._worldList);
        this._worldScroll.set_height(Math.max(200, column.h - 92));
        this._world.add_child(head);
        this._world.add_child(this._worldScroll);
        this.add_child(this._world);
        this._worldData = null;
        const current = this._ext.worldState();
        if (current) this.setWorld(current);
    }

    // state: {result?, loading?, error?, stale?}
    setWorld(state) {
        if (this._destroyed || !this._world) return;
        this._worldState = state;
        const {result, loading, error, stale} = state;
        if (loading && !result) {
            this._worldStatus.text = _('Looking for the most important headlines of the day…');
            this._worldRefresh.reactive = false;
            return;
        }
        this._worldRefresh.reactive = !loading;
        if (loading) this._worldStatus.text = _('Updating…');
        else if (error && !result) this._worldStatus.text = error.message || _('Could not load.');
        else if (result) this._worldStatus.text = stale
            ? fmt(_('No update right now. List saved at {time}.'), {time: clock(result.at)})
            : result.perspective === 'international'
                ? fmt(_('The {n} most featured by {sources} sources from {regions} regions, at {time}'),
                    {n: result.items.length, sources: result.sourceCount, regions: result.regionCount, time: clock(result.at)})
                : fmt(_('The {n} top stories of the day (Google News), at {time}'), {n: result.items.length, time: clock(result.at)});
        if (result && result !== this._worldShown) {
            this._renderWorld(result);
            // Tradução por IA do top 10 (um pedido para a lista): refaz a lista quando chega.
            this._ext.refineTranslations(result.items).then(changed => {
                if (changed && !this._destroyed && this._worldShown === result) this._renderWorld(result);
            }).catch(() => {});
        }
    }

    _renderWorld(result) {
        this._worldShown = result;
        this._worldMeta = [];
        this._worldList.destroy_all_children();
        const ext = this._ext;
        result.items.forEach((item, index) => {
            const country = item.country ? ext._byCode.get(item.country) : null;
            const row = new St.BoxLayout({style_class: 'globo-vivo-world-row', x_expand: true});
            const rank = new St.Label({text: String(index + 1), style_class: 'globo-vivo-world-rank', y_align: Clutter.ActorAlign.START});
            const text = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
            text.add_child(label(item.title, 'globo-vivo-world-headline', true));
            // Duas linhas se precisar: em alemão ou russo, "há 3 h" ficava cortado no fim.
            const meta = label('', 'globo-vivo-world-meta', true);
            // Na perspectiva internacional: quantas fontes e regiões destacaram a história.
            const reach = reachText(item);
            const setMeta = () => { meta.text = [reach, relativeTime(item.date)].filter(Boolean).join(', '); };
            setMeta();
            this._worldMeta.push(setMeta);
            text.add_child(meta);
            const article = new St.Button({style_class: 'globo-vivo-world-article', child: text, x_expand: true,
                can_focus: true, accessible_name: item.title});
            // Clicar abre a notícia na coluna, com o contexto por IA e as fontes.
            article.connectObject('clicked', () => this.openStory(item, index), this);
            // País da manchete, ao lado: bandeira e nome. Clicar leva o globo até ele.
            const where = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_align: Clutter.ActorAlign.CENTER});
            const flag = country ? flagEmoji(country.c) : '';
            where.add_child(new St.Label({text: flag || '🌐', style_class: 'globo-vivo-world-flag', x_align: Clutter.ActorAlign.CENTER}));
            const name = new St.Label({text: country ? ext.nameOf(country) : _('World'), style_class: 'globo-vivo-world-country',
                x_align: Clutter.ActorAlign.CENTER});
            // Largura fixa: sem ela o nome não quebra e nomes longos ("Vereinigte Staaten")
            // eram cortados com reticências.
            name.width = 82;
            name.clutter_text.line_wrap = true;
            name.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
            name.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
            name.clutter_text.line_alignment = Pango.Alignment.CENTER;
            where.add_child(name);
            if (country && ext.localTime(country.c)) {
                const time = new St.Label({style_class: 'globo-vivo-world-time', x_align: Clutter.ActorAlign.CENTER});
                // "amanhã"/"ontem" quando lá já é (ou ainda é) outro dia em relação a Brasília.
                const day = new St.Label({style_class: 'globo-vivo-world-day', x_align: Clutter.ActorAlign.CENTER});
                const setTime = () => {
                    const info = ext.localTime(country.c);
                    time.text = info?.time ?? '';
                    day.text = dayWord(info?.dayDiff ?? 0);
                    day.visible = !!day.text;
                };
                setTime();
                this._worldMeta.push(setTime);
                where.add_child(time);
                where.add_child(day);
            }
            const place = new St.Button({style_class: 'globo-vivo-world-place', child: where, can_focus: !!country,
                reactive: !!country, y_align: Clutter.ActorAlign.START,
                accessible_name: country ? fmt(_('Show {country} on the globe'), {country: ext.nameOf(country)}) : _('Story without a defined country')});
            if (country) {
                place.connectObject('clicked', () => ext.showCountry(country.c), this);
                for (const actor of [article, place]) {
                    actor.connectObject('notify::hover', () => {
                        if (actor.hover) this._focusFromList(country);
                        else this._unfocusFromList(country);
                    }, this);
                }
            }
            row.add_child(rank);
            row.add_child(article);
            row.add_child(place);
            this._worldList.add_child(row);
        });
    }

    // A coluna mostra uma coisa por vez: as manchetes do mundo, o cartão do país ou a
    // notícia aberta do top 10. view: 'world' | 'card' | 'story'.
    _showColumn(view) {
        this._columnView = view;
        if (view !== 'cable' && this._cableCard?.visible) {
            this._cableCard.hide();
            this._openCable = null;
            this._overlay.queue_repaint();
        }
        if (view !== 'story' && this._story?.visible) {
            this._storyPhoto?.clear();
            this._story.hide();
            this._storyContext.close();
            this._storyItem = null;
            this._storyClock = null;
        }
        if (!this._world) return;
        if (view === 'world') {
            this._world.show();
            this._world.ease({opacity: 255, duration: 180, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        } else {
            this._world.ease({opacity: 0, duration: 150, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => { if (!this._destroyed && this._columnView !== 'world') this._world.hide(); }});
        }
    }

    // ---------- notícia aberta do top 10 ----------
    _createStory() {
        const column = this._column();
        this._story = null;
        if (!column || !this._world) return;
        this._story = new St.BoxLayout({style_class: 'globo-vivo-card globo-vivo-story',
            orientation: Clutter.Orientation.VERTICAL, reactive: true, visible: false, width: column.w});
        this._story.set_position(column.x, column.y);
        const heading = new St.BoxLayout({x_expand: true, style_class: 'globo-vivo-heading'});
        this._storyRank = new St.Label({style_class: 'globo-vivo-story-rank', y_align: Clutter.ActorAlign.CENTER});
        this._storyName = label('', 'globo-vivo-country', true);
        this._storyName.y_align = Clutter.ActorAlign.CENTER;
        const back = new St.Button({style_class: 'globo-vivo-quiet-button globo-vivo-small-button', label: _('Back'),
            can_focus: true, y_align: Clutter.ActorAlign.CENTER, accessible_name: _('Back to the world headlines')});
        back.connectObject('clicked', () => this.closeStory(), this);
        heading.add_child(this._storyRank);
        heading.add_child(this._storyName);
        heading.add_child(back);

        this._storyClockLabel = label('', 'globo-vivo-clock', true);
        this._storyHeadline = label('', 'globo-vivo-headline', true);
        this._storyMeta = label('', 'globo-vivo-source', true);
        const buttons = new St.BoxLayout({style_class: 'globo-vivo-actions'});
        const read = new St.Button({style_class: 'globo-vivo-main-button', label: _('Read story'), can_focus: true});
        read.connectObject('clicked', () => {
            if (this._storyItem?.link) this._ext.openURL(this._storyItem.link);
        }, this);
        this._storyGlobe = new St.Button({style_class: 'globo-vivo-quiet-button', label: _('Show on globe'), can_focus: true});
        this._storyGlobe.connectObject('clicked', () => {
            const country = this._storyItem?.country ? this._ext._byCode.get(this._storyItem.country) : null;
            if (!country) return;
            this.flyTo(country.x, country.y);
            this.selectCountry(country);
        }, this);
        buttons.add_child(read);
        buttons.add_child(this._storyGlobe);
        this._storyContext = new ContextView(this._ext, () => this._fitCard(), column.w - 84);
        this._storyPhoto = new StoryImage(this._ext, column.w - 48, () => this._fitCard());

        const body = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'globo-vivo-card-body', x_expand: true});
        for (const item of [this._storyClockLabel, this._storyPhoto.actor, this._storyHeadline, this._storyMeta, buttons, this._storyContext.actor])
            body.add_child(item);
        this._storyScroll = new St.ScrollView({
            style_class: 'globo-vivo-card-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
        });
        if (typeof this._storyScroll.set_child === 'function') this._storyScroll.set_child(body);
        else this._storyScroll.add_actor(body);
        this._storyBody = body;
        body.connect('notify::height', () => this._fitCard());
        this._story.add_child(heading);
        this._story.add_child(this._storyScroll);
        this.add_child(this._story);
    }

    // O contexto é gerado na hora (ou vem do cache, se a mesma notícia já foi explicada).
    openStory(item, index) {
        if (!this._story) {
            this._ext.openURL(item.link);
            return;
        }
        if (this._card.visible) this.closeCard(false);
        const ext = this._ext;
        const country = item.country ? ext._byCode.get(item.country) : null;
        this._storyItem = item;
        this._storyRank.text = String(index + 1);
        const flag = country ? flagEmoji(country.c) : '';
        this._storyName.text = country ? `${flag ? `${flag}  ` : ''}${ext.nameOf(country)}` : `🌐  ${_('World')}`;
        this._storyClock = () => {
            const text = country ? clockSentence(ext.localTime(country.c)) : '';
            this._storyClockLabel.text = text;
            this._storyClockLabel.visible = !!text;
            const reach = reachText(item);
            this._storyMeta.text = [reach, item.date ? whenLabel(item.date) : ''].filter(Boolean).join(', ');
        };
        this._storyClock();
        this._storyHeadline.text = item.title;
        this._storyPhoto.show({...item, cc: item.country});
        this._storyGlobe.visible = !!country;
        if (!this._story.visible) {
            this._story.opacity = 0;
            this._story.translation_y = 10;
            this._story.show();
            this._story.ease({opacity: 255, translation_y: 0, duration: 180, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
        this._showColumn('story');
        this._storyScroll.vadjustment?.set_value(0);
        this._storyContext.open({
            title: item.title, original: item.original, source: item.source, date: item.date,
            country: country ? ext.nameOf(country) : '', related: item.related, links: item.links, summary: item.summary,
        });
        this._fitCard();
    }

    closeStory() {
        if (this._story?.visible) this._showColumn('world');
    }

    onKeyChanged() {
        this._cardContext?.keyChanged();
        this._storyContext?.keyChanged();
    }

    // ---------- cartão de notícias ----------
    _createCard() {
        this._card = new St.BoxLayout({
            style_class: 'globo-vivo-card',
            orientation: Clutter.Orientation.VERTICAL,
            reactive: true,
            visible: false,
        });
        const column = this._column();
        const width = column ? column.w : Math.round(Math.min(370, Math.max(280, this._monitor.width * .3)));
        const top = column ? column.y : Math.round(Math.max(56, Math.min(this._monitor.height * .1, 96))) + SEARCH_H;
        this._card.set_width(width);
        this._card.set_position(column ? column.x : Math.max(16, this._monitor.width - width - 40), top);

        // Cabeçalho: bandeira e país (serifa, como num jornal), favoritar e fechar.
        const heading = new St.BoxLayout({x_expand: true, style_class: 'globo-vivo-heading'});
        this._name = label('', 'globo-vivo-country', true);
        this._name.y_align = Clutter.ActorAlign.CENTER;
        // Glifos em vez de ícones: aparecem em qualquer tema de ícones.
        this._star = new St.Button({
            style_class: 'globo-vivo-icon-button globo-vivo-star', can_focus: true, label: '☆',
            accessible_name: _('Add to favorites'),
        });
        this._star.connectObject('clicked', () => {
            if (this._country) this._ext.toggleFavorite(this._country.c);
        }, this);
        const close = new St.Button({
            style_class: 'globo-vivo-icon-button globo-vivo-close', can_focus: true, label: '×',
            accessible_name: _('Close'),
        });
        close.connectObject('clicked', () => this.closeCard(), this);
        this._star.y_align = Clutter.ActorAlign.START;
        close.y_align = Clutter.ActorAlign.START;
        heading.add_child(this._name);
        heading.add_child(this._star);
        heading.add_child(close);

        // Situação da manchete: um ponto colorido (frescor) e uma frase curta.
        const statusRow = new St.BoxLayout({style_class: 'globo-vivo-status-row', x_expand: true});
        this._dot = new St.Widget({style_class: 'globo-vivo-dot loading', y_align: Clutter.ActorAlign.CENTER});
        this._state = label('', 'globo-vivo-status', true);
        statusRow.add_child(this._dot);
        statusRow.add_child(this._state);
        // Horário local do país, comparado com o de Brasília.
        this._clock = label('', 'globo-vivo-clock', true);
        // Tempo agora no país (Open-Meteo), pedido ao abrir o cartão e guardado por 1 h.
        this._weather = new WeatherPanel(width - 48);
        this._headline = label('', 'globo-vivo-headline', true);
        this._original = label('', 'globo-vivo-original', true);
        this._source = label('', 'globo-vivo-source', true);

        const buttons = new St.BoxLayout({style_class: 'globo-vivo-actions'});
        this._open = new St.Button({style_class: 'globo-vivo-main-button', label: _('Read story'), can_focus: true});
        this._open.connectObject('clicked', () => {
            if (this._article?.link) this._ext.openURL(this._article.link);
        }, this);
        // Contexto por IA: só sob demanda. Abrir de novo a mesma notícia usa o cache.
        this._contextButton = new St.Button({style_class: 'globo-vivo-quiet-button', label: _('Context'), can_focus: true,
            toggle_mode: true, visible: false, accessible_name: _('Context of the story, generated by AI')});
        this._contextButton.connectObject('clicked', () => {
            if (this._contextButton.checked && this._article) this._cardContext.open(this._storyOf(this._article));
            else this._cardContext.close();
        }, this);
        // Só o símbolo: com o texto, os três botões não cabiam no cartão em alemão ou russo.
        this._again = new St.Button({style_class: 'globo-vivo-quiet-button globo-vivo-refresh', label: '↻', can_focus: true,
            accessible_name: _('Refresh')});
        this._again.connectObject('clicked', () => this._fetch(true), this);
        buttons.add_child(this._open);
        buttons.add_child(this._contextButton);
        buttons.add_child(this._again);
        this._cardContext = new ContextView(this._ext, () => this._fitCard(), width - 84);
        this._photo = new StoryImage(this._ext, width - 48, () => this._fitCard());

        this._extrasBox = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'globo-vivo-extras'});

        // Corpo rolável: em telas baixas (ex.: 1366×768) o cartão nunca passa da borda.
        const body = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'globo-vivo-card-body', x_expand: true});
        for (const item of [this._clock, this._weather.actor, statusRow, this._photo.actor, this._headline, this._original, this._source, buttons,
            this._cardContext.actor, this._extrasBox])
            body.add_child(item);
        this._scroll = new St.ScrollView({
            style_class: 'globo-vivo-card-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
        });
        if (typeof this._scroll.set_child === 'function') this._scroll.set_child(body);
        else this._scroll.add_actor(body);
        this._body = body;
        // O conteúdo mudou de altura (foto que chegou, contexto, outras manchetes): reajusta
        // a área rolável. Sem isso, o que entrasse depois do último ajuste ficava escondido.
        body.connect('notify::height', () => this._fitCard());
        this._maxBody = Math.max(160, this._monitor.height - top - 120);
        this._fitId = 0;
        this._card.add_child(heading);
        this._card.add_child(this._scroll);
        this.add_child(this._card);
        // Cartão de cabo submarino: no mesmo lugar do cartão do país.
        this._cableCard = new CableCard(this, this._ext, {x: this._card.x, y: top, width,
            onClose: () => this.closeCable(), fit: () => this._fitCard()});
        this.add_child(this._cableCard.actor);
    }

    // Legenda viva no canto: nome e onde o Sol está a pino agora.
    _createCaption() {
        this._caption = new St.BoxLayout({style_class: 'globo-vivo-caption', orientation: Clutter.Orientation.VERTICAL,
            reactive: false});
        this._caption.add_child(new St.Label({text: 'Globo Vivo', style_class: 'globo-vivo-title'}));
        this._sunLabel = new St.Label({text: '', style_class: 'globo-vivo-sun'});
        this._caption.add_child(this._sunLabel);
        this._weatherLabel = new St.Label({text: '', style_class: 'globo-vivo-weather-note', visible: false});
        this._caption.add_child(this._weatherLabel);
        this._eventsLabel = new St.Label({text: '', style_class: 'globo-vivo-events-note', visible: false});
        this._caption.add_child(this._eventsLabel);
        // Legenda dos ícones: um botão discreto abre a lista de símbolos e o que cada um quer dizer.
        this._legendButton = new St.Button({style_class: 'globo-vivo-quiet-button globo-vivo-small-button globo-vivo-legend-button',
            label: _('Icon legend'), can_focus: true, toggle_mode: true, x_align: Clutter.ActorAlign.START, visible: false});
        this._legendButton.connectObject('clicked', () => this._toggleLegend(), this);
        this._caption.add_child(this._legendButton);
        // Legendas longas (alemão, francês) quebram linha em vez de invadir o globo.
        const captionWidth = Math.round(clamp(this._monitor.width * .3, 340, 540));
        for (const note of [this._sunLabel, this._weatherLabel, this._eventsLabel]) {
            note.width = captionWidth;
            note.clutter_text.line_wrap = true;
            note.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
            note.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        }
        this._legend = null;
        this._caption.set_position(40, 34);
        this.add_child(this._caption);
        this._hint = new St.Label({
            text: _('Drag to rotate. Click a country to read its headline; right-click to add it to favorites.'),
            style_class: 'globo-vivo-hint', reactive: false,
        });
        // Posição fixa (sem medir o texto: a camada ainda não está no palco aqui).
        this._hint.set_position(42, Math.round(this._monitor.height - 52));
        this.add_child(this._hint);
        this._placeHint();
        this.updateCaption();
    }

    _placeHint() {
        this._hint.visible = this._ext._settings.get_boolean('show-hints');
    }

    _toggleLegend() {
        if (this._legend) {
            this._legend.destroy();
            this._legend = null;
            this._legendButton.checked = false;
            this._legendButton.label = _('Icon legend');
            return;
        }
        this._legendButton.checked = true;
        this._legendButton.label = _('Hide legend');
        const units = this._ext.units();
        const list = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'globo-vivo-legend-list'});
        for (const row of legendRows(units)) {
            const line = new St.BoxLayout({style_class: 'globo-vivo-legend-row'});
            const icon = new St.DrawingArea({width: 30, height: 30, y_align: Clutter.ActorAlign.START});
            icon.connectObject('repaint', area => {
                const cr = area.get_context();
                try {
                    if (row.kind === 'weather') drawWeatherSwatch(cr, row.type, 15, 15, 13);
                    else if (row.kind === 'area') {
                        drawEventArea(cr, row.type, 15, 15, 14);
                        drawEventIcon(cr, row.type, 15, 15, 7);
                    } else if (row.kind === 'approx') {
                        cr.pushGroup();
                        drawEventIcon(cr, row.type, 15, 15, 9);
                        cr.popGroupToSource();
                        cr.paintWithAlpha(.7);
                    } else {
                        drawEventIcon(cr, row.type, 15, 15, row.type === 'cyclone' ? 11 : row.type === 'storm' ? 8 : 9.5);
                    }
                } finally {
                    cr.$dispose();
                }
            }, this);
            const texts = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
            texts.add_child(label(row.name, 'globo-vivo-legend-name', true));
            texts.add_child(label(row.text, 'globo-vivo-legend-text', true));
            line.add_child(icon);
            line.add_child(texts);
            list.add_child(line);
        }
        list.add_child(label(_('Positions are measured with a finer sample around each event (every 2.2°). Data from Open-Meteo, updated every 3 hours. These are not official warnings.'),
            'globo-vivo-legend-note', true));
        const width = Math.round(clamp(this._monitor.width * .26, 320, 420));
        this._legend = new St.ScrollView({style_class: 'globo-vivo-legend', hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true, reactive: true, width});
        if (typeof this._legend.set_child === 'function') this._legend.set_child(list);
        else this._legend.add_actor(list);
        const [, captionH] = this._caption.get_preferred_height(-1);
        const top = Math.round(34 + captionH + 8);
        this._legend.set_position(40, top);
        // Mede depois de entrar no palco (o tema só existe lá).
        this.add_child(this._legend);
        const maxH = Math.max(1, this._monitor.height - top - 70);
        const [, listH] = this._legend.is_mapped() || this.get_stage() ? list.get_preferred_height(width - 28) : [0, maxH];
        this._legendNatural = Math.ceil(listH) + 30;
        this._legend.set_height(Math.min(this._legendNatural, maxH));
    }

    updateCaption() {
        if (this._destroyed) return;
        const sun = sunPosition(new Date());
        const country = countryAt(sun.lon, sun.lat, this._ext._data.polygons);
        let place;
        if (country) {
            const flag = flagEmoji(country.c);
            place = `${this._ext.nameOf(country)}${flag ? ` ${flag}` : ''}`;
        } else {
            place = _(oceanName(sun.lon, sun.lat));
        }
        this._sunLabel.text = fmt(_('Sun overhead now: {place}'), {place});
        const weather = this._ext.weatherState();
        this._weatherLabel.visible = !!weather;
        if (weather) this._weatherLabel.text = fmt(_('Clouds, rain and storms: Open-Meteo, at {time}'), {time: clock(weather.at)});
        this._legendButton.visible = !!weather;
        if (!weather && this._legend) this._toggleLegend();
        const summary = eventsSummary(this._ext.extremeEvents());
        this._eventsLabel.visible = !!summary;
        if (summary) this._eventsLabel.text = fmt(_('Extreme events now: {summary}. Hover over the icons.'), {summary});
        if (this._legend) {
            const top = Math.round(42 + this._caption.get_preferred_height(-1)[1]);
            this._legend.set_position(40, top);
            this._legend.set_height(Math.min(this._legendNatural, Math.max(1, this._monitor.height - top - 70)));
        }
    }

    // Altura do corpo = conteúdo, limitada ao espaço útil da tela (o resto rola).
    _fitCard() {
        if (this._fitId || this._destroyed) return;
        this._fitId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._fitId = 0;
            if (this._destroyed) return GLib.SOURCE_REMOVE;
            const views = [[this._card, this._scroll, this._body]];
            if (this._cableCard) views.push([this._cableCard.actor, this._cableCard.scroll, this._cableCard.body]);
            if (this._story) views.push([this._story, this._storyScroll, this._storyBody]);
            for (const [box, scroll, body] of views) {
                if (!box.visible) continue;
                const width = scroll.width > 0 ? scroll.width : box.width - 44;
                const [, natural] = body.get_preferred_height(width);
                const overflow = natural > this._maxBody;
                // Sem excesso: sem barra de rolagem (evita uma barra "cheia" por arredondamento).
                scroll.vscrollbar_policy = overflow ? St.PolicyType.AUTOMATIC : St.PolicyType.NEVER;
                const height = overflow ? this._maxBody : Math.ceil(natural) + 1;
                if (scroll.height !== height) scroll.set_height(height);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _updateClock() {
        const info = this._country ? this._ext.localTime(this._country.c) : null;
        this._clock.text = clockSentence(info);
        this._clock.visible = !!info;
    }

    async _loadWeather(country) {
        const seq = this._weatherRequest = (this._weatherRequest ?? 0) + 1;
        this._weather.clear();
        if (!this._ext._settings.get_boolean('show-weather')) { this._fitCard(); return; }
        // Evento extremo no país (já calculado com a grade): aparece mesmo sem a previsão.
        const units = this._ext.units();
        const events = (this._ext.extremeEvents() ?? []).filter(e => e.country === country.c);
        if (events.length) {
            this._weather.setAlerts(events, units);
            this._fitCard();
        }
        try {
            const w = await this._ext._client.pointWeather(country.y, country.x);
            if (this._destroyed || this._country !== country || seq !== this._weatherRequest ||
                !this._ext._settings.get_boolean('show-weather')) return;
            // Países grandes (vários fusos): o ponto é o centro do país, não a capital.
            this._weather.setWeather(weatherPanel(w, units), !!MULTI_ZONE_CITY[country.c]);
            this._fitCard();
        } catch (_e) {
            // Sem tempo agora (rede, limite): fica só o alerta, se houver.
        }
    }

    _updateStar() {
        const fav = this._country && this._ext.isFavorite(this._country.c);
        this._star.accessible_name = fav ? _('Remove from favorites') : _('Add to favorites');
        this._star.label = fav ? '★' : '☆';
        if (fav) this._star.add_style_class_name('active');
        else this._star.remove_style_class_name('active');
    }

    closeCard(toWorld = true) {
        ++this._requestId;
        this._cancellable?.cancel();
        this._cancellable = null;
        this._loading = false;
        this._offlineFail = false;
        this._resetContext();
        this._photo?.clear();
        this._card.hide();
        this._overlay.queue_repaint();
        if (toWorld) this._showColumn('world');
        this._country = null;
        this._article = null;
        this._lastRes = null;
        this._globe.queue_repaint();
    }

    // Abre o cartão de um cabo (fecha o do país: os dois ocupam o mesmo lugar).
    openCable(cable) {
        if (this._card.visible) this.closeCard(false);
        this._openCable = cable;
        this._showColumn('cable');
        this._cableCard.show(cable);
        this._fitCard();
        this._overlay.queue_repaint();
    }

    closeCable() {
        if (!this._cableCard?.visible) return;
        this._cableCard.hide();
        this._openCable = null;
        this._overlay.queue_repaint();
        if (this._columnView === 'cable') this._showColumn('world');
    }

    selectCountry(country) {
        this._country = country;
        this._article = null;
        this._lastRes = null;
        this._offlineFail = false;
        const flag = flagEmoji(country.c);
        this._name.text = `${flag ? `${flag}  ` : ''}${this._ext.nameOf(country)}`;
        this._updateClock();
        this._loadWeather(country);
        this._headline.text = '';
        this._photo.clear();
        this._original.hide();
        this._source.text = '';
        this._extrasBox.destroy_all_children();
        this._extrasBox.hide();
        this._open.hide();
        this._resetContext();
        this._contextButton.hide();
        this._updateStar();
        this._setDot('loading');
        if (!this._card.visible) {
            // Entrada curta, em resposta ao clique (o GNOME respeita "reduzir animações").
            this._card.opacity = 0;
            this._card.translation_y = 10;
            this._card.show();
            this._card.ease({opacity: 255, translation_y: 0, duration: 180, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
        if (this._columnView !== 'card') this._showColumn('card');
        this._scroll.vadjustment?.set_value(0);
        this._fitCard();
        this._globe.queue_repaint();
        this._fetch(false);
    }

    _resetContext() {
        this._cardContext.close();
        this._contextButton.checked = false;
    }

    // O que a IA recebe sobre a manchete do cartão.
    _storyOf(result) {
        return {
            title: result.title, original: result.original, source: result.source || result.host, date: result.date,
            country: this._country ? this._ext.nameOf(this._country) : '', related: result.related, links: result.links,
            summary: result.summary,
        };
    }

    refreshCountry() {
        if (this._country && this._card.visible) this.selectCountry(this._country);
    }

    // Chamado quando o cliente guarda uma manchete nova (ex.: busca dos favoritos em
    // segundo plano). Atualiza o cartão aberto sem nova consulta de rede.
    onNewsUpdated(code, key) {
        if (this._destroyed || !this._card.visible || !this._country || this._loading) return;
        if (code === null) return; // cache limpo: o cartão mantém o que está exibindo
        if (code !== this._country.c) return;
        const options = this._ext.newsOptions();
        if (key !== this._ext._client.key(this._country, options)) return;
        const entry = this._ext._client.peek(this._country, options);
        if (entry && entry.result !== this._article) this._showResult({result: entry.result, cached: true, stale: false}, false);
    }

    // A manchete do cartão aberto ficou sem atualizar por falta de rede?
    needsRetry() {
        return !this._destroyed && this._card.visible && !!this._country && !this._loading && !!this._offlineFail;
    }

    // A rede voltou: o cartão aberto tenta de novo sozinho (a manchete e o tempo do país).
    retryIfFailed() {
        if (!this.needsRetry()) return;
        this._offlineFail = false;
        if (!this._weather.shown) this._loadWeather(this._country);
        this._fetch(false);
    }

    _covered() {
        return this._ext.monitorCovered(this._monitor.index);
    }

    // Chamado a cada minuto. Se ninguém pode ver o globo, só marca que está desatualizado.
    minute(locked) {
        if (this._destroyed) return;
        if (locked || this._covered()) {
            this._stale = true;
            return;
        }
        this._stale = false;
        this.refresh();
        this.tick();
    }

    catchUp() {
        if (this._destroyed || !this._stale || this._covered()) return;
        this._stale = false;
        this.refresh();
        this.tick();
    }

    // A cada minuto: recalcula "há X min" e o rótulo de hoje/ontem.
    tick() {
        if (this._destroyed) return;
        this.updateCaption();
        // Só os textos de tempo ("há 5 min") mudam: nada é recriado.
        if (this._world?.visible) for (const setMeta of this._worldMeta ?? []) setMeta();
        if (this._card.visible && this._country) this._updateClock();
        if (this._story?.visible) this._storyClock?.();
        if (!this._card.visible || this._loading || !this._lastRes) return;
        this._state.text = this._statusFor(this._lastRes);
        for (const setMeta of this._extraMeta ?? []) setMeta();
    }

    async _fetch(force) {
        const country = this._country;
        if (!country) return;
        this._cancellable?.cancel();
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        const id = ++this._requestId;
        const client = this._ext._client;
        const options = this._ext.newsOptions();
        const previous = client.peek(country, options);
        if (previous && !force && !this._article)
            this._showResult({result: previous.result, cached: true, stale: false}, true);
        this._state.text = force ? _('Updating…') : _('Looking for today’s headline…');
        if (!this._article) this._setDot('loading');
        this._loading = true;
        this._again.reactive = false;
        this._again.add_style_pseudo_class('insensitive');
        try {
            const res = await client.load(country, options, {
                force, cancellable,
                onProgress: stage => {
                    if (id === this._requestId && !this._destroyed && !this._article)
                        this._state.text = fmt(_('Checking {source}…'), {source: stage.via});
                },
                // Prévia: as fontes principais já concordam; a tela não espera as lentas.
                onPartial: result => {
                    if (id === this._requestId && !this._destroyed) this._showResult({result, cached: false}, true);
                },
            });
            if (id !== this._requestId || this._destroyed) return;
            this._loading = false;
            this._showResult(res, false);
        } catch (e) {
            if (id !== this._requestId || this._destroyed) return;
            this._loading = false;
            if (isCancelled(e)) {
                // Consulta comum interrompida por outro motivo (ex.: cache limpo): tenta de novo.
                if (!cancellable.is_cancelled()) this._fetch(force);
                return;
            }
            this._showError(e);
        } finally {
            if (id === this._requestId && !this._destroyed) {
                this._loading = false;
                this._again.reactive = true;
                this._again.remove_style_pseudo_class('insensitive');
            }
        }
    }

    _setDot(state) {
        for (const c of ['fresh', 'recent', 'old', 'loading', 'problem'])
            this._dot.remove_style_class_name(c);
        this._dot.add_style_class_name(state);
    }

    _statusFor(res) {
        const {result, stale, errorKind} = res;
        if (stale) {
            this._setDot('problem');
            const why = {offline: _('No connection'), rate: _('Sources limiting requests'), timeout: _('Slow sources')}[errorKind] ??
                _('Sources unavailable');
            return fmt(_('{reason}. Headline saved at {time}.'), {reason: why, time: clock(result.at)});
        }
        const age = result.date ? (Date.now() - result.date) / 3600000 : null;
        const when = whenLabel(result.date);
        if (age === null) {
            this._setDot('old');
            return _('Headline without a publication date');
        }
        if (age <= FRESH_HOURS) {
            this._setDot('fresh');
            const what = result.kind === 'top' ? _('Main headline of the country') : result.local ? _('Local press') : _('Recent story');
            return `${what}, ${when}`;
        }
        this._setDot(age <= RECENT_HOURS ? 'recent' : 'old');
        return fmt(_('Nothing in the last {hours} h. The most recent one is from {when}.'), {hours: age <= RECENT_HOURS ? 24 : 48, when});
    }

    // Manchete que o sistema consegue desenhar: sem fonte para o alfabeto dela (e sem
    // tradução), um aviso no lugar das caixinhas.
    _legibleTitle(item) {
        if (canDisplay(this._headline, item.title)) return item.title;
        const language = languageName(sourceLanguage(item.title, item.lang !== 'auto' ? item.lang : null) ?? item.lang);
        return fmt(_('Headline in {language}: your system has no font for this alphabet. Open the story to read it.'), {language});
    }

    // Nome do veículo, ou o endereço do site quando o nome não pode ser desenhado.
    _legibleOutlet(item) {
        const name = item.source || item.host || '';
        return canDisplay(this._source, name) ? name : item.host || siteOf(item.link) || '';
    }

    _showResult(res, preliminary) {
        const {result} = res;
        // A prévia e o resultado final costumam ser a mesma notícia: a foto não pisca.
        if (result.link !== this._article?.link || !this._photo.actor.visible) this._photo.show({...result, cc: this._country?.c});
        this._article = result;
        if (!preliminary) {
            this._lastRes = res;
            this._offlineFail = !!(res.stale && (res.offline || res.errorKind === 'offline'));
        }
        this._headline.text = this._legibleTitle(result);
        if (result.original) {
            const language = languageName(result.translatedFrom);
            this._original.text = !canDisplay(this._original, result.original)
                ? fmt(_('Original ({language}): your system has no font for this alphabet.'), {language})
                : fmt(result.refined ? _('Original ({language}), translated with AI: {title}') : _('Original ({language}): {title}'),
                    {language, title: result.original});
            this._original.show();
        } else {
            this._original.hide();
        }
        const source = this._legibleOutlet(result);
        // Quantos veículos deram a mesma história (o consenso que a escolheu).
        const others = (result.outlets ?? 1) - 1;
        const who = source && others > 0
            ? fmt(ngettext('{source} and {n} more outlet', '{source} and {n} more outlets', others), {source, n: others}) : source;
        let consulted = '';
        if (result.consulted > 1) {
            consulted = result.skipped
                ? fmt(ngettext('{n} sources compared ({slow} slow one not awaited).', '{n} sources compared ({slow} slow ones not awaited).', result.skipped),
                    {n: result.consulted, slow: result.skipped})
                : fmt(_('{n} sources compared.'), {n: result.consulted});
        }
        this._source.text = [who ? fmt(_('{who}, via {via}.'), {who, via: result.via}) : fmt(_('Via {via}.'), {via: result.via}), consulted]
            .filter(Boolean).join(' ');
        if (preliminary) {
            this._setDot('loading');
            this._state.text = result.preview ? _('Confirming with more sources…') : _('Checking for something newer…');
        } else {
            this._state.text = this._statusFor(res);
        }
        this._open.visible = !!result.link;
        this._contextButton.visible = !!result.title;
        // Chegou outra manchete: o contexto aberto era da anterior. Fecha (sem pedir um novo).
        const story = this._cardContext.story;
        if (this._cardContext.visible && (story?.original || story?.title) !== (result.original || result.title)) this._resetContext();
        this._extrasBox.destroy_all_children();
        this._extraMeta = [];
        const extras = result.extras ?? [];
        if (extras.length) {
            this._extrasBox.add_child(label(_('Other headlines'), 'globo-vivo-extras-title', true));
            for (const extra of extras) {
                const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
                const title = label(this._legibleTitle(extra), 'globo-vivo-extra-title', true);
                const meta = label('', 'globo-vivo-extra-meta');
                const setMeta = () => { meta.text = [this._legibleOutlet(extra), relativeTime(extra.date)].filter(Boolean).join(', '); };
                setMeta();
                this._extraMeta.push(setMeta);
                box.add_child(title);
                box.add_child(meta);
                const button = new St.Button({style_class: 'globo-vivo-extra', child: box, x_expand: true, can_focus: true});
                button.connectObject('clicked', () => this._ext.openURL(extra.link), this);
                this._extrasBox.add_child(button);
            }
            this._extrasBox.show();
        } else {
            this._extrasBox.hide();
        }
        this._fitCard();
        if (!preliminary) this._refineShown(res);
    }

    // Tradução por IA da manchete e das outras, depois de mostradas; refaz o cartão se ele
    // ainda estiver na mesma notícia.
    _refineShown(res) {
        const {result} = res;
        if (!result.original && !(result.extras ?? []).some(x => x.original)) return;
        const country = this._country;
        this._ext.refineTranslations([result, ...(result.extras ?? [])], country).then(changed => {
            if (changed && !this._destroyed && this._article === result) this._showResult(res, false);
        }).catch(() => {});
    }

    _showError(e) {
        const kind = e.kind ?? (e.offline ? 'offline' : 'other');
        if (e.details?.length) logDebug(e.details.join(' | '));
        this._offlineFail = kind === 'offline';
        this._setDot('problem');
        if (this._article) {
            this._state.text = {
                offline: _('No connection. Showing the last headline.'),
                rate: _('Sources limiting requests. Showing the last headline.'),
                timeout: _('Slow sources. Showing the last headline.'),
            }[kind] ?? _('Could not update. Showing the last headline.');
            return;
        }
        this._state.text = {
            offline: _('No connection'),
            rate: _('Temporary limit of the sources'),
            timeout: _('Timed out'),
            server: _('Sources unavailable'),
            empty: _('No headline found'),
        }[kind] ?? _('Error while checking');
        this._headline.text = e.message || _('Try again.');
        this._source.text = _('Try again with the ↻ button.');
        this._contextButton.hide();
        this._resetContext();
        this._fitCard();
    }

    // ---------- vista e desenho ----------
    // Coluna da direita (manchetes do mundo / cartão do país), quando há espaço.
    _column() {
        const {width: w, height: h} = this._monitor;
        if (!this._ext._settings.get_boolean('show-world-panel') || w < 1100) return null;
        const cw = Math.round(clamp(w * .25, 360, 470));
        // A barra de busca fica no alto; os painéis começam logo abaixo dela.
        const y = Math.round(clamp(h * .07, 56, 84)) + SEARCH_H;
        return {x: w - cw - 44, y, w: cw, h: h - y - 40};
    }

    // Lugar da barra de busca: no alto da coluna, ou no canto direito em telas estreitas.
    _searchSpot() {
        const {width: w, height: h} = this._monitor;
        const column = this._column();
        const y = Math.round(clamp(h * .07, 56, 84));
        if (column) return {x: column.x, y, w: column.w};
        const sw = Math.round(clamp(w * .3, 280, 370));
        return {x: Math.max(16, w - sw - 40), y, w: sw};
    }

    _globeKey(event) {
        if (this._destroyed || this._ext.welcomeActive()) return Clutter.EVENT_PROPAGATE;
        const key = event.get_key_symbol();
        if (global.stage.get_key_focus() !== this) return Clutter.EVENT_PROPAGATE;
        this._finishZoom();
        this._stopFlight();
        const step = 8 / this._zoom;
        const centerCountry = () => countryAt(this._lon, this._lat, this._ext._data.polygons) ??
            this._ext._data.markers.find(m => Math.hypot(wrap(m.x - this._lon), m.y - this._lat) < step / 2);
        const move = (dx, dy) => {
            this._lon = wrap(this._lon + dx * step);
            this._lat = clamp(this._lat + dy * step, -80, 80);
            this.refresh();
            this._scheduleSave();
        };
        switch (key) {
        case Clutter.KEY_Left: move(-1, 0); break;
        case Clutter.KEY_Right: move(1, 0); break;
        case Clutter.KEY_Up: move(0, 1); break;
        case Clutter.KEY_Down: move(0, -1); break;
        case Clutter.KEY_plus: case Clutter.KEY_equal: case Clutter.KEY_KP_Add:
        case Clutter.KEY_minus: case Clutter.KEY_KP_Subtract: {
            const out = key === Clutter.KEY_minus || key === Clutter.KEY_KP_Subtract;
            this._zoom = clamp(this._zoom * (out ? 1 / 1.15 : 1.15), ZOOM_MIN, ZOOM_MAX);
            this._layoutGlobe();
            this._scheduleSave();
            break;
        }
        case Clutter.KEY_Return: case Clutter.KEY_KP_Enter: case Clutter.KEY_f: case Clutter.KEY_F: {
            const c = centerCountry();
            if (!c) break;
            if (key === Clutter.KEY_f || key === Clutter.KEY_F) this._ext.toggleFavorite(c.c);
            else this.selectCountry(c);
            break;
        }
        case Clutter.KEY_slash: this._search.entry.clutter_text.grab_key_focus(); return Clutter.EVENT_STOP;
        case Clutter.KEY_Escape: global.stage.set_key_focus(null); return Clutter.EVENT_STOP;
        default: return Clutter.EVENT_PROPAGATE;
        }
        const center = centerCountry();
        this.accessible_name = center ? this._ext.nameOf(center) : _(oceanName(this._lon, this._lat));
        return Clutter.EVENT_STOP;
    }

    _createSearch() {
        const spot = this._searchSpot();
        this._search = new CountrySearch(this._ext, {x: spot.x, y: spot.y, width: spot.w, onPick: country => {
            this.flyTo(country.x, country.y);
            this.selectCountry(country);
            this.accessible_name = this._ext.nameOf(country);
            this.grab_key_focus();
        }});
        this.add_child(this._search.entry);
        this.add_child(this._search.list);
        this._search.setVisible(!this._ext.welcomeActive());
    }

    _metrics() {
        const {width: w, height: h} = this._monitor;
        const column = this._column() ?? this._welcomeColumn;
        if (column) {
            const area = column.x - 24;
            return {cx: area / 2 + 16, cy: h * .52, r: Math.min(h * .40, area * .40) * this._zoom};
        }
        return {cx: w * (w < 900 ? .49 : .43), cy: h * .52, r: Math.min(h * .395, w * .33) * this._zoom};
    }

    _layoutGlobe(zoom = this._zoom) {
        const {cx, cy, r: radius} = this._metrics();
        const r = radius * zoom / this._zoom;
        const {width: w, height: h} = this._monitor;
        const pad = Math.ceil(r * .26) + 3; // inclui a atmosfera
        const x0 = Math.floor(cx - r - pad), y0 = Math.floor(cy - r - pad);
        const x1 = Math.ceil(cx + r + pad), y1 = Math.ceil(cy + r + pad);
        const x = Math.max(0, x0), y = Math.max(0, y0);
        const width = Math.max(1, Math.min(w, x1) - x), height = Math.max(1, Math.min(h, y1) - y);
        this._globeOrigin = {x, y};
        for (const area of [this._globe, this._overlay]) {
            area.set_scale(1, 1);
            area.set_position(x, y);
            area.set_size(width, height);
        }
        this._globe.queue_repaint();
        this._overlay.queue_repaint();
    }

    refresh() {
        if (!this._destroyed) this._globe.queue_repaint();
    }

    repaintAll() {
        if (this._destroyed) return;
        this._bg.queue_repaint();
        this._globe.queue_repaint();
        this._overlay.queue_repaint();
    }

    _paintBackground(area) {
        const cr = area.get_context();
        try {
            const {cx, cy} = this._metrics();
            paintBackground(cr, this._monitor.width, this._monitor.height, cx, cy);
        } catch (e) {
            logError(e, 'failed to draw the background');
        } finally {
            cr.$dispose();
        }
    }

    _paintGlobe(area) {
        const cr = area.get_context();
        try {
            const {cx, cy, r} = this._metrics();
            cr.translate(-this._globeOrigin.x, -this._globeOrigin.y);
            const ext = this._ext;
            this._geometry = paintGlobe(cr, {
                cx, cy, r, lon: this._lon, lat: this._lat, now: new Date(),
                polygons: ext._data.polygons, markers: ext._data.markers, byCode: ext._byCode,
                selected: this._card.visible ? this._country?.c : null, hover: null,
                favorites: ext._favorites, graticule: ext._settings.get_boolean('show-graticule'),
                labels: ext._settings.get_boolean('show-favorite-labels'), nameOf: c => ext.nameOf(c),
                names: ext._settings.get_boolean('show-country-names'),
                top: ext.topCountries(),
                weather: ext.weatherState(),
                events: ext.mapEvents(),
                cables: ext.cableList(),
                view: {x: this._globeOrigin.x, y: this._globeOrigin.y, w: area.get_width?.() ?? this._globe.width,
                    h: area.get_height?.() ?? this._globe.height},
                namesKey: ext.lang(),
                slot: this._monitor.index,
                timeOf: c => {
                    const info = ext.localTime(c.c);
                    return info ? {time: info.time, day: dayWord(info.dayDiff)} : null;
                },
                fast: this._fast,
            });
            // A geometria mudou: o destaque (bandeira) acompanha, se houver algum.
            if (!this._fast && (this._hoverItem || this._overlayDrawn || this._card.visible))
                this._overlay.queue_repaint();
        } catch (e) {
            logError(e, 'failed to draw the globe');
        } finally {
            cr.$dispose();
        }
    }

    _paintOverlay(area) {
        const cr = area.get_context();
        try {
            // Sob o cursor tem prioridade; senão, o país aberto no cartão mantém a bandeira.
            const item = this._hoverItem ?? this._selectedItem();
            // Cabo sob o cursor ou aberto no cartão: a rota em destaque.
            const cable = this._cableHover ?? this._openCable ?? null;
            this._overlayDrawn = false;
            if ((!item && !cable) || this._zoomBase !== null || this._press?.moved || this._flyId) return;
            this._overlayDrawn = true;
            const {cx, cy, r} = this._metrics();
            cr.translate(-this._globeOrigin.x, -this._globeOrigin.y);
            if (cable && this._ext.cableList()) paintCableHighlight(cr, cable, cx, cy, r, this._lon, this._lat);
            if (item) paintHover(cr, item, this._ext.flag(item.country.c), cx, cy, r);
        } catch (e) {
            logError(e, 'failed to draw the highlight');
        } finally {
            cr.$dispose();
        }
    }

    _selectedItem() {
        const code = this._card.visible ? this._country?.c : null;
        const g = this._geometry;
        if (!code || !g) return null;
        return g.hits.find(h => h.country.c === code) ?? g.points.find(p => p.country.c === code) ?? null;
    }

    setView(lon, lat, zoom) {
        if (this._press || this._flyId) return;
        lon = wrap(lon);
        lat = clamp(lat, -80, 80);
        zoom = clamp(zoom, ZOOM_MIN, ZOOM_MAX);
        const zoomChanged = Math.abs(zoom - this._zoom) > 1e-6;
        if (!zoomChanged && Math.abs(wrap(lon - this._lon)) < 1e-6 && Math.abs(lat - this._lat) < 1e-6) return;
        this._lon = lon;
        this._lat = lat;
        this._zoom = zoom;
        if (zoomChanged) this._layoutGlobe();
        else this.refresh();
    }

    _scheduleSave() {
        if (this._saveId) GLib.source_remove(this._saveId);
        this._saveId = GLib.timeout_add(GLib.PRIORITY_LOW, 600, () => {
            this._saveId = 0;
            this._ext.saveView(this._lon, this._lat, this._zoom);
            return GLib.SOURCE_REMOVE;
        });
    }

    flyTo(lon, lat, zoom = this._zoom, onDone = null) {
        this._finishZoom();
        this._stopFlight();
        this._setHover(null);
        const from = {lon: this._lon, lat: this._lat, zoom: this._zoom};
        const to = {lon: wrap(lon), lat: clamp(lat, -70, 70), zoom: clamp(zoom, ZOOM_MIN, ZOOM_MAX)};
        const distance = Math.hypot(wrap(to.lon - from.lon), to.lat - from.lat);
        if (this._ext._interface?.get_boolean?.('enable-animations') === false) {
            this._lon = to.lon;
            this._lat = to.lat;
            this._zoom = to.zoom;
            this._fast = false;
            this._layoutGlobe();
            this._scheduleSave();
            if (onDone) this._doneId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._doneId = 0;
                if (!this._destroyed) onDone();
                return GLib.SOURCE_REMOVE;
            });
            return;
        }
        // Reserva uma área que cobre todo o voo, limitada pelas bordas do monitor.
        this._flightResize = from.zoom !== to.zoom;
        if (to.zoom > from.zoom) this._layoutGlobe(to.zoom);
        this._overlay.queue_repaint();
        const duration = clamp(350 + distance * 3, 350, 1100);
        const start = GLib.get_monotonic_time();
        this._fast = true;
        this._flyId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            const t = clamp((GLib.get_monotonic_time() - start) / 1000 / duration, 0, 1);
            const k = easeInOut(t);
            this._lon = lerpLon(from.lon, to.lon, k);
            this._lat = from.lat + (to.lat - from.lat) * k;
            this._zoom = from.zoom + (to.zoom - from.zoom) * k;
            if (t >= 1) {
                this._flyId = 0;
                this._fast = false;
            }
            if (t >= 1 && this._flightResize) {
                this._flightResize = false;
                this._layoutGlobe();
            } else this.refresh();
            if (t >= 1) {
                this._scheduleSave();
                // O destaque depende da geometria nova: espera o quadro ser desenhado.
                if (this._doneId) GLib.source_remove(this._doneId);
                this._doneId = 0;
                if (onDone) this._doneId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    this._doneId = 0;
                    if (!this._destroyed) onDone();
                    return GLib.SOURCE_REMOVE;
                });
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopFlight() {
        if (this._doneId) GLib.source_remove(this._doneId);
        this._doneId = 0;
        if (!this._flyId) return;
        GLib.source_remove(this._flyId);
        this._flyId = 0;
        this._fast = false;
        if (this._flightResize) this._layoutGlobe();
        else this.refresh();
        this._flightResize = false;
    }

    // ---------- eventos ----------
    _eventActor(event) {
        try { return global.stage.get_event_actor(event); } catch (_e) { /* API antiga */ }
        try { return event.get_source(); } catch (_e) { return null; }
    }

    _isGlobeEvent(event) {
        const actor = this._eventActor(event);
        return !actor || actor === this || actor === this._bg || actor === this._globe || actor === this._overlay;
    }

    _local(event) {
        const [sx, sy] = event.get_coords();
        const [ok, x, y] = this.transform_stage_point(sx, sy);
        return ok ? {x, y} : {x: sx - this._monitor.x, y: sy - this._monitor.y};
    }

    _hitItem(x, y) {
        if (this._zoomBase !== null) return null;
        const {cx, cy, r} = this._metrics();
        return hitItem(this._geometry, x, y, cx, cy, r);
    }

    _hit(x, y) {
        return this._hitItem(x, y)?.country ?? null;
    }

    _insideGlobe(x, y) {
        const {cx, cy, r} = this._metrics();
        return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
    }

    _onPress(event) {
        if (!this._isGlobeEvent(event)) return Clutter.EVENT_PROPAGATE;
        if (this._search?.focused) this._search.reset(true);
        this._finishZoom();
        const {x, y} = this._local(event);
        const button = event.get_button();
        if (button === 3) {
            if (this._ext.welcomeActive()) return Clutter.EVENT_STOP;
            const country = this._hit(x, y);
            if (!country) return Clutter.EVENT_PROPAGATE;
            const added = this._ext.toggleFavorite(country.c);
            this._flashTip(fmt(added ? _('★ {country} added to favorites') : _('{country} removed from favorites'), {country: this._ext.nameOf(country)}), x, y);
            return Clutter.EVENT_STOP;
        }
        if (button !== 1 || !this._insideGlobe(x, y)) return Clutter.EVENT_PROPAGATE;
        this._stopFlight();
        this._press = {x, y, lon: this._lon, lat: this._lat, moved: false};
        try { this._grab = global.stage.grab(this); } catch (_e) { this._grab = null; }
        return Clutter.EVENT_STOP;
    }

    _endDrag() {
        const press = this._press;
        this._press = null;
        try { this._grab?.dismiss(); } catch (_e) { /* já liberado */ }
        this._grab = null;
        if (press?.moved) {
            this._fast = false;
            this.refresh();
            this._scheduleSave();
        }
        return press;
    }

    _onMotion(event) {
        const {x, y} = this._local(event);
        if (this._press) {
            if (!(event.get_state() & Clutter.ModifierType.BUTTON1_MASK)) {
                // O botão foi solto fora do nosso alcance: não deixar o arraste "preso".
                this._endDrag();
                return Clutter.EVENT_PROPAGATE;
            }
            const dx = x - this._press.x, dy = y - this._press.y;
            if (!this._press.moved && Math.hypot(dx, dy) > 5) {
                this._press.moved = true;
                this._fast = true;
                this._setHover(null);
            }
            if (this._press.moved) {
                const {r} = this._metrics();
                this._lon = wrap(this._press.lon - dx * 80 / r);
                this._lat = clamp(this._press.lat + dy * 70 / r, -80, 80);
                this.refresh();
            }
            return Clutter.EVENT_STOP;
        }
        if (!this._isGlobeEvent(event) || !this._insideGlobe(x, y)) {
            this._setHover(null);
            return Clutter.EVENT_PROPAGATE;
        }
        this._pointer = {x, y};
        if (!this._motionId) this._motionId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            this._motionId = 0;
            if (!this._destroyed && !this._press && !this._fast)
                this._hoverAt(this._pointer.x, this._pointer.y);
            return GLib.SOURCE_REMOVE;
        });
        return Clutter.EVENT_PROPAGATE;
    }

    _hoverAt(x, y) {
        // Eventos extremos têm prioridade: a dica explica o que é e onde.
        const ev = this._hitEvent(x, y);
        if (ev) {
            this._showEventTip(ev);
            return Clutter.EVENT_PROPAGATE;
        }
        if (this._eventTip) {
            this._eventTip = null;
            this._tooltip.hide();
        }
        // Sobre o mar (fora de um país), um cabo perto do cursor: nome e destaque da rota.
        const item = this._hitItem(x, y);
        const cable = item || this._ext.welcomeActive() ? null : this._hitCable(x, y);
        if (cable) {
            this._showCableTip(cable, x, y);
            return Clutter.EVENT_PROPAGATE;
        }
        if (this._cableHover) this._clearCableHover();
        this._setHoverItem(item);
        return Clutter.EVENT_PROPAGATE;
    }

    _hitCable(x, y) {
        if (this._zoomBase !== null || this._fast || !this._geometry?.cables?.length) return null;
        return nearestCable(this._geometry.cables, x, y, 6)?.cable ?? null;
    }

    _showCableTip(cable, x, y) {
        if (this._tipId) return;
        this._setHoverItem(null);
        if (this._cableHover !== cable) {
            this._cableHover = cable;
            this._overlay.queue_repaint();
        }
        if (this._tipCable !== cable || !this._tooltip.visible) this._tooltip.text = `${cable.name}\n${_('Click to see the companies')}`;
        this._placeTip(x, y, cable);
    }

    _clearCableHover() {
        this._cableHover = null;
        this._tipCable = null;
        this._tooltip.hide();
        this._overlay.queue_repaint();
    }

    _hitEvent(x, y) {
        if (this._zoomBase !== null || this._fast) return null;
        for (const p of this._geometry?.events ?? []) {
            if (Math.hypot(p.x - x, p.y - y) <= p.radius) return p;
        }
        return null;
    }

    _showEventTip(p) {
        if (this._cableHover) this._clearCableHover();
        if (this._eventTip === p.event || this._tipId) return;
        this._eventTip = p.event;
        this._setHoverItem(null);
        const country = p.event.country ? this._ext._byCode.get(p.event.country) : null;
        const [first, ...rest] = eventTooltip(p.event, this._ext.units()).split('\n');
        this._tooltip.text = [`${first}${country ? ` (${this._ext.nameOf(country)})` : ''}`, ...rest].join('\n');
        this._tooltip.show();
        const [, natW] = this._tooltip.get_preferred_width(-1);
        this._tooltip.set_position(Math.round(clamp(p.x - natW / 2, 4, this._monitor.width - natW - 4)),
            Math.round(clamp(p.y + p.radius + 8, 4, this._monitor.height - 40)));
    }

    _setHover(country) {
        if (this._motionId) GLib.source_remove(this._motionId);
        this._motionId = 0;
        if (country) return;
        if (this._cableHover) this._clearCableHover();
        this._eventTip = null;
        this._setHoverItem(null);
        this._tooltip.hide();
    }

    // Destaque: bandeira sobre o território + nome no centro do país.
    _setHoverItem(item) {
        if (this._tipId || this._destroyed) return;
        if ((item?.country ?? null) === (this._hoverItem?.country ?? null)) {
            // Mesmo país: nada a redesenhar nem a reposicionar (o rótulo fica no centro dele).
            if (!item || this._tooltip.visible) return;
        } else {
            this._hoverItem = item;
            this._hover = item?.country ?? null;
            this._overlay.queue_repaint();
        }
        if (!item) {
            this._tooltip.hide();
            return;
        }
        const country = item.country;
        const star = this._ext.isFavorite(country.c) ? '  ★' : '';
        this._tooltip.text = `${this._ext.nameOf(country)}${star}`;
        let x, y;
        if (item.rings) {
            const {cx, cy, r} = this._metrics();
            const p = toView(country.x, country.y, this._lon, this._lat);
            [x, y] = p.z > .05 ? [cx + p.x * r, cy - p.y * r] : [cx + item.rings[0][0].x * r, cy - item.rings[0][0].y * r];
        } else {
            [x, y] = [item.x, item.y + 20];
        }
        this._tooltip.show();
        const [, natW] = this._tooltip.get_preferred_width(-1);
        const [, natH] = this._tooltip.get_preferred_height(-1);
        this._tooltip.set_position(
            Math.round(clamp(x - natW / 2, 4, this._monitor.width - natW - 4)),
            Math.round(clamp(y - natH / 2, 4, this._monitor.height - natH - 4)));
    }

    // Passar o mouse numa manchete do mundo: o país é destacado na hora e, depois de uma
    // pausa curta (para não girar o globo a cada linha cruzada), o globo vai até ele.
    _focusFromList(country) {
        this._listFocus = country.c;
        this.highlightCountry(country.c);
        if (this._focusId) GLib.source_remove(this._focusId);
        this._focusId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 380, () => {
            this._focusId = 0;
            if (this._destroyed || this._listFocus !== country.c || this._press) return GLib.SOURCE_REMOVE;
            const v = toView(country.x, country.y, this._lon, this._lat);
            // Já está perto do centro da vista: só destaca.
            if (v.z > .93) {
                this.highlightCountry(country.c);
                return GLib.SOURCE_REMOVE;
            }
            this.flyTo(country.x, country.y, this._zoom, () => {
                if (this._listFocus === country.c) this.highlightCountry(country.c);
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    _unfocusFromList(country) {
        if (this._listFocus !== country.c) return;
        this._listFocus = null;
        if (this._focusId) GLib.source_remove(this._focusId);
        this._focusId = 0;
        if (this._hover?.c === country.c) this.highlightCountry(null);
    }

    // Usado pelo painel do mundo: destacar no globo o país de uma manchete.
    highlightCountry(code) {
        if (!code) {
            this._setHoverItem(null);
            return;
        }
        const g = this._geometry;
        const item = g?.hits.find(h => h.country.c === code) ?? g?.points.find(p => p.country.c === code) ?? null;
        this._setHoverItem(item);
    }

    _placeTip(x, y, cable = null) {
        const measure = !cable || this._tipCable !== cable || !this._tooltip.visible;
        this._tooltip.show();
        this._tipCable = cable;
        if (measure) this._tipWidth = this._tooltip.get_preferred_width(-1)[1];
        const natW = this._tipWidth;
        const nx = x + 16 + natW > this._monitor.width - 8 ? x - natW - 12 : x + 16;
        this._tooltip.set_position(Math.round(Math.max(4, nx)), Math.round(Math.max(4, y + 18)));
    }

    _flashTip(text, x, y) {
        if (this._tipId) GLib.source_remove(this._tipId);
        this._tipId = 0;
        this._tooltip.text = text;
        this._placeTip(x, y);
        this._tipId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1800, () => {
            this._tipId = 0;
            this._tooltip.hide();
            return GLib.SOURCE_REMOVE;
        });
    }

    _onRelease(event) {
        if (!this._press) return Clutter.EVENT_PROPAGATE;
        const press = this._endDrag();
        if (!press.moved && event.get_button() === 1) {
            const {x, y} = this._local(event);
            if (Math.hypot(x - press.x, y - press.y) < 9) {
                const country = this._hit(x, y);
                if (!this._welcome && this._ext.welcomeActive()) return Clutter.EVENT_STOP;
                const cable = country || this._welcome ? null : this._hitCable(x, y);
                if (country && this._welcome) {
                    if (this._welcome.pickCountry(country.c)) this.flyTo(country.x, country.y);
                } else if (country) {
                    this.selectCountry(country);
                } else if (cable) {
                    this.openCable(cable);
                }
            }
        }
        return Clutter.EVENT_STOP;
    }

    _onScroll(event) {
        if (!this._isGlobeEvent(event)) return Clutter.EVENT_PROPAGATE;
        const {x, y} = this._local(event);
        if (!this._insideGlobe(x, y)) return Clutter.EVENT_PROPAGATE;
        // Cada clique da roda chega duas vezes (discreto + suave emulado): usar só um.
        if (event.is_pointer_emulated?.() ?? (event.get_flags() & Clutter.EventFlags.POINTER_EMULATED))
            return Clutter.EVENT_STOP;
        const d = event.get_scroll_direction();
        let factor;
        if (d === Clutter.ScrollDirection.UP) factor = 1.1;
        else if (d === Clutter.ScrollDirection.DOWN) factor = 1 / 1.1;
        else if (d === Clutter.ScrollDirection.SMOOTH) factor = Math.exp(-event.get_scroll_delta()[1] * .08);
        else return Clutter.EVENT_PROPAGATE;
        const zoom = clamp(this._zoom * factor, ZOOM_MIN, ZOOM_MAX);
        if (Math.abs(zoom - this._zoom) < 1e-4) return Clutter.EVENT_STOP;
        this._stopFlight();
        this._zoomTo(zoom, {x, y});
        return Clutter.EVENT_STOP;
    }

    // Zoom instantâneo: durante o giro da roda o globo já desenhado é ampliado pela GPU
    // (sem redesenhar nada); 160 ms depois do último passo ele é redesenhado nítido.
    _zoomTo(zoom, pointer = null) {
        if (this._zoomBase === null) {
            this._zoomBase = this._zoom;
            this._setHoverItem(null);
            this._overlay.queue_repaint();
            // Ponto geográfico sob o cursor: com zoom alto, ele continua sob o cursor.
            const {cx, cy, r} = this._metrics();
            this._zoomAnchor = null;
            if (pointer) {
                const geo = fromView((pointer.x - cx) / r, -(pointer.y - cy) / r, this._lon, this._lat);
                if (geo) this._zoomAnchor = {...pointer, geo};
            }
        }
        this._zoom = zoom;
        const {cx, cy} = this._metrics();
        const k = zoom / this._zoomBase;
        const anchored = this._zoomAnchor && Math.max(zoom, this._zoomBase) >= ZOOM_TO_CURSOR;
        const px = anchored ? this._zoomAnchor.x : cx, py = anchored ? this._zoomAnchor.y : cy;
        const w = this._globe.width || 1, h = this._globe.height || 1;
        for (const area of [this._globe, this._overlay]) {
            area.set_pivot_point((px - this._globeOrigin.x) / w, (py - this._globeOrigin.y) / h);
            area.set_scale(k, k);
        }
        if (this._zoomId) GLib.source_remove(this._zoomId);
        this._zoomId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 160, () => {
            this._zoomId = 0;
            this._finishZoom();
            return GLib.SOURCE_REMOVE;
        });
    }

    _finishZoom() {
        if (this._zoomId) {
            GLib.source_remove(this._zoomId);
            this._zoomId = 0;
        }
        if (this._zoomBase === null) return;
        const anchor = this._zoomAnchor;
        if (anchor && Math.max(this._zoom, this._zoomBase) >= ZOOM_TO_CURSOR) {
            // Gira a vista para o ponto do cursor ficar no mesmo lugar com o novo raio.
            const {cx, cy, r} = this._metrics();
            const x = (anchor.x - cx) / r, y = -(anchor.y - cy) / r;
            if (x * x + y * y < .96) {
                const c = centerFor(anchor.geo.lon, anchor.geo.lat, x, y, this._lon, this._lat);
                this._lon = c.lon;
                this._lat = c.lat;
            }
        }
        this._zoomBase = null;
        this._zoomAnchor = null;
        this._layoutGlobe();
        this._scheduleSave();
    }

    _onDestroy() {
        this.release();
    }

    // Solta tudo o que a camada mantém (temporizadores, pedidos, partes da interface).
    // Chamado pela extensão ao desativar, antes de destruir a camada, e de novo no destroy.
    release() {
        if (this._released) return;
        this._released = true;
        if (this._motionId) GLib.source_remove(this._motionId);
        this._motionId = 0;
        for (const actor of [this._world, this._card, this._story]) actor?.remove_all_transitions?.();
        this._destroyed = true;
        ++this._requestId;
        if (this._doneId) GLib.source_remove(this._doneId);
        this._doneId = 0;
        if (this._flyId) GLib.source_remove(this._flyId);
        this._flyId = 0;
        this._cardContext?.destroy();
        this._cardContext = null;
        this._storyContext?.destroy();
        this._storyContext = null;
        this._cableCard?.hide();
        this._cableCard = null;
        this._cableHover = null;
        this._openCable = null;
        this._photo?.destroy();
        this._photo = null;
        this._storyPhoto?.destroy();
        this._storyPhoto = null;
        this._search?.destroy();
        this._search = null;
        this._legend = null;
        this._welcome?.destroy();
        this._welcome = null;
        this._cancellable?.cancel();
        this._cancellable = null;
        this._stopFlight();
        try { this._grab?.dismiss(); } catch (_e) { /* nada */ }
        this._grab = null;
        this._press = null;
        if (this._tipId) GLib.source_remove(this._tipId);
        this._tipId = 0;
        if (this._fitId) GLib.source_remove(this._fitId);
        this._fitId = 0;
        if (this._zoomId) GLib.source_remove(this._zoomId);
        this._zoomId = 0;
        if (this._focusId) GLib.source_remove(this._focusId);
        this._focusId = 0;
        if (this._saveId) {
            GLib.source_remove(this._saveId);
            this._saveId = 0;
            try { this._ext.saveView(this._lon, this._lat, this._zoom); } catch (_e) { /* desativando */ }
        }
    }
});

const FavoriteItem = GObject.registerClass(
class FavoriteItem extends PopupMenu.PopupBaseMenuItem {
    constructor(ext, country, entry) {
        super({style_class: 'globo-vivo-fav-item'});
        const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
        const flag = flagEmoji(country.c);
        const top = new St.BoxLayout({x_expand: true});
        const nameLabel = new St.Label({text: `${flag ? `${flag}  ` : ''}${ext.nameOf(country)}`, style_class: 'globo-vivo-fav-name'});
        top.add_child(nameLabel);
        const local = ext.localTime(country.c);
        if (local) {
            const day = dayWord(local.dayDiff);
            top.add_child(new St.Label({text: day ? `${local.time} (${day})` : local.time, style_class: 'globo-vivo-fav-clock',
                y_align: Clutter.ActorAlign.CENTER}));
        }
        top.add_child(new St.Widget({x_expand: true}));
        if (entry?.date) top.add_child(new St.Label({text: relativeTime(entry.date), style_class: 'globo-vivo-fav-time',
            y_align: Clutter.ActorAlign.CENTER}));
        box.add_child(top);
        box.add_child(label(entry ? entry.title : _('Headline not loaded yet'),
            entry ? 'globo-vivo-fav-headline' : 'globo-vivo-fav-headline dim'));
        this.add_child(box);
        if (entry?.link) {
            const open = new St.Button({
                style_class: 'globo-vivo-menu-open', can_focus: true, y_align: Clutter.ActorAlign.CENTER,
                label: _('Read'),
            });
            open.connectObject('clicked', () => {
                ext.openURL(entry.link);
                ext._indicator?.menu.close();
            }, this);
            this.add_child(open);
        }
        this.connect('activate', () => ext.showCountry(country.c));
    }
});

export default class GlobeLiveExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        // Instância separada só para gravar a vista em lote: delay() deixa a instância
        // permanentemente em modo adiado, e as demais gravações (favoritos etc.) ficariam
        // presas sem chegar ao dconf.
        this._viewSettings = this.getSettings();
        this._enabled = true;
        this._layers = [];
        this._data = null;
        this._cableData = null;
        this._cablesPending = false;
        this._cableTick = 0;
        // Estado das buscas: começa limpo a cada ativação (a tela bloqueada desativa a
        // extensão; uma busca interrompida pela metade não pode travar a seguinte).
        this._worldLoading = false;
        this._worldAgain = false;
        this._worldFailed = false;
        this._weatherFailed = false;
        this._prefetching = false;
        this._prefetchManual = false;
        this._prefetchSkipped = false;
        this._prefetchDone = null;
        this._lastMinuteAt = 0;
        this._lastNetRetry = 0;
        // Mapa, tradução e dados de fuso são lidos sem bloquear o Shell; o globo aparece
        // assim que estiverem prontos (uma fração de segundo).
        const token = this._startToken = {};
        this._start(token).catch(e => {
            if (!this._alive(token)) return;
            logError(e, 'could not start');
            this.disable();
            Main.notifyError?.('Globo Vivo', _('Could not load.'));
        });
    }

    // Esta ativação ainda vale? Depois de cada espera (rede, disco), o que foi pedido antes
    // de desativar (ou de desativar e ativar de novo) não mexe mais em nada.
    _alive(run) {
        return this._enabled && run === this._startToken;
    }

    async _readJSON(path) {
        const bytes = await new Promise((resolve, reject) => Gio.File.new_for_path(path).load_contents_async(null, (file, res) => {
            try {
                resolve(file.load_contents_finish(res)[1]);
            } catch (e) {
                reject(e);
            }
        }));
        return JSON.parse(new TextDecoder().decode(bytes));
    }

    async _start(token) {
        let data;
        try {
            [data] = await Promise.all([
                this._readJSON(`${this.path}/countries.json`),
                prepareLocale(this.path, currentLang(this._settings)),
            ]);
            const valid = c => typeof c?.c === 'string' && typeof c.n === 'string' &&
                Number.isFinite(c.x) && Number.isFinite(c.y) && Math.abs(c.x) <= 180 && Math.abs(c.y) <= 90;
            const rings = a => Array.isArray(a) && a.every(r => Array.isArray(r) && r.length >= 3 &&
                r.every(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])));
            if (!Array.isArray(data?.polygons) || !data.polygons.length || !Array.isArray(data.markers) ||
                !data.markers.every(valid) || !data.polygons.every(c => valid(c) && rings(c.p) && c.p.length && rings(c.h ?? [])))
                throw new Error('unexpected format');
        } catch (e) {
            throw new Error(`map or locale: ${e.message}`);
        }
        // Desativada enquanto lia: não continua.
        if (!this._enabled || token !== this._startToken) return;
        this._data = data;
        this._byCode = new Map([...this._data.polygons, ...this._data.markers].map(c => [c.c, c]));
        try {
            this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        } catch (_e) {
            this._interface = null;
        }
        this._applyLocale();
        this._welcome = this._settings.get_boolean('onboarding-done') ? null : this._newWelcome();
        this._favorites = this._readFavorites();
        this._flags = new Map();

        this._worldInfo = null;
        this._apiKey = '';
        this._keySeq ??= 0;
        this._client = new NewsClient({ttlMinutes: this._settings.get_int('refresh-minutes'), lang: this._lang});
        this._keyReady = this._loadApiKey(false);
        // Último modelo do Gemini que funcionou com a sua chave: começa por ele.
        this._client.contextModel = this._settings.get_string('gemini-model-working') || null;
        this._modelUnsub = this._client.onModel(id => {
            if (this._settings.get_string('gemini-model-working') !== id) this._settings.set_string('gemini-model-working', id);
        });
        this._clientUnsub = this._client.onUpdate((code, key) => {
            if (code === '@mundo') return;
            this._layers.forEach(l => l.onNewsUpdated(code, key));
            if ((code === null || this._favorites.has(code)) && this._indicator?.menu.isOpen) this._rebuildFavoritesMenu();
        });
        this._background = Main.layoutManager._backgroundGroup;
        if (!this._background) {
            throw new Error('background layer not available in this GNOME version');
        }
        this._createLayers();
        if (Main.wm?.addKeybinding) {
            try {
                Main.wm.addKeybinding('globo-vivo-search', this._settings, Meta.KeyBindingFlags.NONE,
                    Shell.ActionMode.NORMAL, () => {
                        if (!this._welcome) this._layers[0]?._search?.entry.clutter_text.grab_key_focus();
                    });
                this._boundSearch = true;
            } catch (e) { logError(e, 'search shortcut'); }
        }
        this._backgroundSignal = this._background.connect('child-added', (_, child) => {
            if (isBackgroundActor(child)) this._scheduleReorder();
        });
        this._monitorSignal = Main.layoutManager.connect('monitors-changed', () => this._createLayers());

        const on = (key, fn) => this._settings.connectObject(`changed::${key}`, fn, this);
        for (const key of ['longitude', 'latitude', 'zoom'])
            on(key, () => this._layers.forEach(l => l.setView(this._settings.get_double('longitude'),
                this._settings.get_double('latitude'), this._settings.get_double('zoom'))));
        on('show-on-all-monitors', () => this._createLayers());
        on('show-graticule', () => this._layers.forEach(l => l.refresh()));
        on('show-favorite-labels', () => this._layers.forEach(l => l.refresh()));
        on('show-country-names', () => this._layers.forEach(l => l.refresh()));
        on('show-top-badges', () => this._layers.forEach(l => l.refresh()));
        on('show-extremes', () => this._layers.forEach(l => {
            l.refresh();
            l.updateCaption();
        }));
        on('show-weather', () => {
            this._layers.forEach(l => {
                if (l._country) l._loadWeather(l._country);
                l.refresh();
                l.updateCaption();
            });
            if (this._settings.get_boolean('show-weather')) this.refreshWeather(false);
            else if (this._weatherRefreshId) {
                GLib.source_remove(this._weatherRefreshId);
                this._weatherRefreshId = 0;
            }
        });
        on('show-cables', () => {
            this._layers.forEach(l => {
                if (!this._settings.get_boolean('show-cables')) l.closeCable();
                l.refresh();
            });
            this.refreshCables();
        });
        on('gemini-key-revision', () => { this._keyReady = this._loadApiKey(true); });
        on('gemini-model-working', () => { this._client.contextModel = this._settings.get_string('gemini-model-working') || null; });
        on('gemini-model', () => this._client.resetContextErrors());
        on('show-hints', () => this._layers.forEach(l => l._placeHint()));
        on('show-images', () => this._layers.forEach(l => l.refreshCountry()));
        let localeRevision = 0;
        on('language', async () => {
            const revision = ++localeRevision;
            // A tradução nova é lida sem bloquear; a interface é refeita depois.
            try { await ensureCatalog(this.path, currentLang(this._settings)); }
            catch (e) { logError(e, 'language catalog'); return; }
            if (!this._alive(token) || revision !== localeRevision) return;
            try {
                this._applyLocale();
                this._rebuildInterface();
            } catch (e) { logError(e, 'language change'); }
        });
        for (const key of ['home-country', 'home-timezone'])
            on(key, () => {
                this._applyLocale();
                this._layers.forEach(l => {
                    l.refresh();
                    l.refreshCountry();
                });
                this.refreshWorld(false);
            });
        on('units', () => this._layers.forEach(l => {
            l.refresh();
            if (l._legend) { l._toggleLegend(); l._toggleLegend(); }
            if (l._country) l._loadWeather(l._country);
            if (l._openCable) l.openCable(l._openCable);
        }));
        on('onboarding-done', () => {
            if (this._settings.get_boolean('onboarding-done') || this._welcome) return;
            this._welcome = this._newWelcome();
            this._createLayers();
        });
        if (this._interface) {
            this._interfaceSignal = this._interface.connect('changed::clock-format', () => {
                this._applyLocale();
                this._minute();
                this._layers.forEach(l => l.refreshCountry());
            });
        }
        for (const key of ['translate-headlines', 'source-bing', 'source-gdelt',
            'analysis-depth', 'disabled-sources', 'custom-sources'])
            on(key, () => {
                this._sourceOptions = null;
                this._layers.forEach(l => l.refreshCountry());
                this.refreshWorld(false);
            });
        on('favorites', () => {
            this._favorites = this._readFavorites();
            this._layers.forEach(l => {
                l._updateStar();
                l.refresh();
            });
            if (this._indicator?.menu.isOpen) this._rebuildFavoritesMenu();
        });
        on('refresh-minutes', () => {
            this._client.setTTL(this._settings.get_int('refresh-minutes'));
            this._schedulePrefetch();
            // O novo intervalo vale já (a lista ainda em dia não é buscada de novo).
            this.refreshWorld(false);
        });
        on('show-indicator', () => {
            if (this._indicator) this._indicator.visible = this._settings.get_boolean('show-indicator');
        });
        const clearRequested = async () => {
            const id = this._settings.get_int('clear-cache-request');
            if (id === this._settings.get_int('clear-cache-completed')) return;
            this._derived = this._cableData = this._worldInfo = null;
            try { await this._client.clear(); }
            catch (e) { logError(e, 'cache cleanup'); return; }
            if (!this._alive(token) || this._settings.get_int('clear-cache-request') !== id) return;
            clearPaintCaches();
            this._layers.forEach(l => {
                try {
                    if (l._openCable) l.closeCable();
                    l._clearCableHover();
                    l.refresh();
                    l.updateCaption();
                } catch (e) { logError(e, 'cache refresh'); }
            });
            if (!this._alive(token) || this._settings.get_int('clear-cache-request') !== id) return;
            this._settings.set_int('clear-cache-completed', id);
            this.refreshCables();
            this.refreshWeather(false);
            this.refreshWorld(false);
        };
        on('clear-cache-request', clearRequested);
        // A versão anterior não registrava uma confirmação. Não repita pedidos antigos.
        if (this._settings.get_int('clear-cache-completed') >= 0) clearRequested();
        on('ai-translate', () => {
            if (!this._settings.get_boolean('ai-translate')) return;
            this._layers.forEach(l => {
                if (l._lastRes?.result) l._refineShown(l._lastRes);
                const world = l._worldShown;
                if (world?.items) this.refineTranslations(world.items).then(changed => {
                    if (changed && !l._destroyed && l._worldShown === world) l._renderWorld(world);
                }).catch(() => {});
            });
        });
        on('world-perspective', () => this.refreshWorld(false));
        on('show-world-panel', () => {
            this._createLayers();
            if (this._settings.get_boolean('show-world-panel')) this.refreshWorld(false);
        });
        on('prefetch-favorites', () => {
            if (!this._settings.get_boolean('prefetch-favorites')) this._cancelAutoPrefetch();
        });
        try {
            this._netMonitor = Gio.NetworkMonitor.get_default();
            this._netSignal = this._netMonitor.connect('network-changed', () => {
                // Rede nova (ou o computador acordou): conexões antigas com o Gemini não servem mais.
                this._client?.resetAiConnections();
                if (!this._autoPrefetchAllowed()) this._cancelAutoPrefetch();
                this._scheduleNetRetry();
            });
        } catch (_e) {
            this._netMonitor = null;
        }

        this._setupIndicator();
        // Economia: com a tela bloqueada, ou um app em tela cheia cobrindo o monitor, o
        // globo não é redesenhado; ele se atualiza quando volta a ficar visível.
        // Uma janela recebeu o foco: a busca devolve o teclado (não fica "presa" no fundo).
        this._focusSignal = global.display.connect('notify::focus-window', () => {
            if (global.display.focus_window) this._layers.forEach(l => { if (l._search?.focused) l._search.reset(true); });
        });
        this._fullscreenSignal = global.display.connect('in-fullscreen-changed', () => this._catchUp());
        this._lockSignal = Main.sessionMode.connect('updated', () => this._catchUp());
        // Janelas maximizadas também escondem o globo: ao minimizar, restaurar, fechar ou
        // trocar de área de trabalho, ele se atualiza na hora (se estava parado).
        for (const signal of ['minimize', 'unminimize', 'size-changed', 'map', 'destroy', 'switch-workspace']) {
            try {
                global.window_manager.connectObject(signal, () => this._scheduleCatchUp(), this);
            } catch (_e) { /* sinal inexistente nesta versão */ }
        }
        // Iluminação solar e relógios: redesenha no início de cada minuto.
        this._scheduleMinute();
        this._schedulePrefetch(25);
        // Tempo salvo em disco aparece logo; a atualização vem depois das notícias.
        this._client.ready.then(() => {
            if (!this._alive(token)) return;
            if (this._client.weather) this._layers.forEach(l => { l.refresh(); l.updateCaption(); });
            this._weatherStart = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 6, () => {
                this._weatherStart = 0;
                this.refreshWeather(false);
                return GLib.SOURCE_REMOVE;
            });
            // Cabos: a cópia em disco aparece logo; o download (uma vez por mês) espera um pouco.
            this._cablesStart = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 10, () => {
                this._cablesStart = 0;
                this.refreshCables();
                return GLib.SOURCE_REMOVE;
            });
        }).catch(e => {
            if (!this._alive(token)) return;
            logError(e, 'weather initialization');
            this._scheduleWeather(20 * 60000);
            this.refreshCables();
        });
        this._worldTimer = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 3, () => {
            this._worldTimer = 0;
            this.refreshWorld(false);
            return GLib.SOURCE_REMOVE;
        });
    }

    // ---------- favoritos ----------
    _readFavorites() {
        return new Set(this._settings.get_strv('favorites').filter(c => this._byCode?.has(c)));
    }

    isFavorite(code) { return this._favorites?.has(code) ?? false; }

    toggleFavorite(code) {
        const list = this._settings.get_strv('favorites').filter(c => c !== code);
        const adding = !this._favorites.has(code);
        if (adding) list.push(code);
        this._settings.set_strv('favorites', list.slice(-MAX_FAVORITES));
        if (adding) {
            const country = this._byCode.get(code);
            if (country) this._client.load(country, this.newsOptions()).catch(() => {});
        }
        return adding;
    }

    showCountry(code) {
        if (this._welcome) return;
        const country = this._byCode?.get(code);
        const layer = this._layers[0];
        if (!country || !layer) return;
        layer.flyTo(country.x, country.y);
        layer.selectCountry(country);
    }

    _schedulePrefetch(firstDelay = null) {
        if (this._prefetchId) GLib.source_remove(this._prefetchId);
        this._prefetchId = 0;
        if (!this._enabled) return;
        const minutes = Math.max(10, this._settings.get_int('refresh-minutes'));
        const delay = firstDelay ?? minutes * 60;
        this._prefetchId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, delay, () => {
            this._prefetchId = 0;
            this._prefetchFavorites(false);
            this._schedulePrefetch();
            return GLib.SOURCE_REMOVE;
        });
    }

    // A busca automática respeita a opção e a conexão tarifada antes de CADA país, e é
    // cancelada assim que uma das duas muda. "Atualizar manchetes" (manual) ignora as duas.
    _autoPrefetchAllowed() {
        return this._enabled && this._settings.get_boolean('prefetch-favorites') &&
            !this._client.metered && this._client.online;
    }

    _cancelAutoPrefetch() {
        if (this._prefetching && !this._prefetchManual) this._prefetchCancellable?.cancel();
    }

    async _prefetchFavorites(manual) {
        if (this._welcome) return;
        if (!this._enabled) return;
        if (this._prefetching) {
            // Um pedido manual substitui um lote automático em andamento.
            if (!manual || this._prefetchManual) return;
            this._prefetchCancellable?.cancel();
            const before = this._startToken;
            await this._prefetchDone;
            if (!this._alive(before) || this._prefetching) return;
        }
        if (!manual && !this._autoPrefetchAllowed()) {
            // Sem rede agora: os favoritos são buscados quando ela voltar.
            this._prefetchSkipped = this._enabled && this._settings.get_boolean('prefetch-favorites') && !this._client.online;
            return;
        }
        // Tela bloqueada: ninguém abre o menu dos favoritos; busca ao desbloquear.
        if (!manual && this._sessionLocked()) {
            this._prefetchPending = true;
            return;
        }
        if (manual && !this._client.online) return;
        const run = this._startToken;
        this._prefetchSkipped = false;
        this._prefetching = true;
        this._prefetchManual = manual;
        const cancellable = new Gio.Cancellable();
        this._prefetchCancellable = cancellable;
        let finished;
        this._prefetchDone = new Promise(resolve => (finished = resolve));
        try {
            for (const code of [...this._favorites]) {
                if (cancellable.is_cancelled() || !this._enabled) break;
                if (!manual && !this._autoPrefetchAllowed()) break;
                if (!this._favorites.has(code)) continue;
                const country = this._byCode.get(code);
                if (!country) continue;
                try {
                    await this._client.load(country, this.newsOptions(), {force: manual, cancellable});
                } catch (e) {
                    if (isCancelled(e) && cancellable.is_cancelled()) break;
                }
            }
        } finally {
            finished();
            if (this._alive(run)) {
                this._prefetching = false;
                this._prefetchManual = false;
                if (this._prefetchCancellable === cancellable) this._prefetchCancellable = null;
                if (this._indicator?.menu.isOpen) this._rebuildFavoritesMenu();
            }
        }
    }

    // Horário local de um país (fuso da capital), comparado com o do usuário. Calculado com
    // o tzdata do sistema e guardado por um minuto (o painel, o globo e o menu reaproveitam).
    // No país do usuário, o horário é o do fuso dele.
    localTime(code) {
        const stamp = Math.floor(Date.now() / 60000);
        if (this._clockStamp !== stamp) {
            this._clockStamp = stamp;
            this._clockCache = new Map();
        }
        if (this._clockCache.has(code)) return this._clockCache.get(code);
        let info = null;
        try {
            const home = code === this._homeCountry;
            const zone = this._zone(home ? '@home' : code), mine = this._zone('@home');
            if (zone && mine) {
                const utc = GLib.DateTime.new_now_utc();
                const there = utc.to_timezone(zone), here = utc.to_timezone(mine);
                const day = d => d.get_year() * 1000 + d.get_day_of_year();
                info = {
                    time: formatHM(there.get_hour(), there.get_minute()),
                    diff: (there.get_utc_offset() - here.get_utc_offset()) / 60e6,
                    dayDiff: Math.sign(day(there) - day(here)),
                    city: home ? null : MULTI_ZONE_CITY[code] ?? null,
                    home,
                };
            }
        } catch (e) {
            logDebug(`local time of ${code}: ${e.message}`);
        }
        this._clockCache.set(code, info);
        return info;
    }

    _zone(code) {
        this._zones ??= new Map();
        if (this._zones.has(code)) return this._zones.get(code);
        let zone = null;
        for (const id of code === '@home' ? [this._homeZoneId, 'UTC'] : zoneCandidates(code)) {
            try { zone = GLib.TimeZone.new_identifier(id); } catch (_e) { zone = null; }
            if (zone) break;
        }
        this._zones.set(code, zone);
        return zone;
    }

    _sessionLocked() {
        return !!(Main.sessionMode.isLocked || Main.screenShield?.locked);
    }

    // O relógio de cada minuto se acerta pela hora do sistema a cada volta. Um temporizador
    // fixo de 60 s conta só o tempo acordado e não acompanha acertos do relógio: depois de
    // suspender, os horários no globo podiam passar a virar com até 59 s de atraso.
    _scheduleMinute() {
        if (this._minuteId) GLib.source_remove(this._minuteId);
        this._minuteId = 0;
        if (!this._enabled) return;
        const wait = 60000 - Date.now() % 60000 + 150; // 150 ms depois da virada do minuto
        this._minuteId = GLib.timeout_add(GLib.PRIORITY_LOW, wait, () => {
            this._minuteId = 0;
            this._scheduleMinute();
            this._minute();
            return GLib.SOURCE_REMOVE;
        });
    }

    _minute() {
        const now = Date.now();
        const gap = this._lastMinuteAt ? now - this._lastMinuteAt : 0;
        this._lastMinuteAt = now;
        const locked = this._sessionLocked();
        this._layers.forEach(l => l.minute(locked));
        // Uma vez por hora: o mapa dos cabos venceu (30 dias)? (Responde na hora se não.)
        if (!locked && ++this._cableTick % 60 === 0) this.refreshCables();
        // Mais de 2,5 min desde a última volta: o computador dormiu (ou a hora foi acertada).
        if (gap > 150000) this._afterSleep();
    }

    // Os temporizadores das atualizações contam só o tempo acordado: depois de horas
    // suspenso, as manchetes e o tempo ficariam velhos até o prazo antigo terminar. Aqui cada
    // um confere a própria idade pela hora do sistema e só busca o que de fato venceu.
    _afterSleep() {
        if (!this._enabled) return;
        this.refreshWorld(false);
        this.refreshWeather(false);
        this.refreshCables();
        this._schedulePrefetch(20);
    }

    // A rede voltou: o que ficou sem atualizar por falta dela é buscado em seguida, em vez
    // de esperar o próximo intervalo (ao ligar o computador ou desbloquear a tela, o Wi-Fi
    // costuma conectar alguns segundos depois da extensão). No máximo uma vez por minuto.
    _scheduleNetRetry() {
        if (!this._enabled || !this._client?.online || this._netRetryId) return;
        // Cabos: nunca baixados (a 1ª tentativa foi sem rede) e a camada está ligada.
        const cables = !this._cableData && this._settings.get_boolean('show-cables');
        if (!(this._worldFailed || this._weatherFailed || this._prefetchSkipped || cables || this._layers.some(l => l.needsRetry()))) return;
        const since = (Date.now() - this._lastNetRetry) / 1000;
        this._netRetryId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, since >= 60 ? 4 : Math.ceil(64 - since), () => {
            this._netRetryId = 0;
            if (!this._enabled || !this._client?.online) return GLib.SOURCE_REMOVE;
            this._lastNetRetry = Date.now();
            if (this._worldFailed) this.refreshWorld(false);
            if (this._weatherFailed) this.refreshWeather(false);
            if (this._prefetchSkipped) this._prefetchFavorites(false);
            if (!this._cableData) this.refreshCables();
            this._layers.forEach(l => l.retryIfFailed());
            return GLib.SOURCE_REMOVE;
        });
    }

    _scheduleCatchUp() {
        if (this._catchUpId || !this._enabled) return;
        this._catchUpId = GLib.timeout_add(GLib.PRIORITY_LOW, 250, () => {
            this._catchUpId = 0;
            this._catchUp();
            return GLib.SOURCE_REMOVE;
        });
    }

    _catchUp() {
        if (!this._enabled || this._sessionLocked()) return;
        this._layers.forEach(l => l.catchUp());
        if (this._cablesPending) this.refreshCables();
        // Manchetes do mundo que venceram enquanto ninguém via o globo: busca agora.
        if (this._worldPending && !this._nobodySees()) {
            this._worldPending = false;
            this.refreshWorld(false);
        }
        if (this._prefetchPending) {
            this._prefetchPending = false;
            this._prefetchFavorites(false);
        }
        if (this._weatherPending && !this._nobodySees()) {
            this._weatherPending = false;
            this.refreshWeather(false);
        }
    }

    // O globo está escondido neste monitor? Tela cheia, ou uma janela comum maximizada
    // (DING e outras janelas de área de trabalho não contam).
    monitorCovered(index) {
        try {
            if (global.display.get_monitor_in_fullscreen(index)) return true;
            const workspace = global.workspace_manager.get_active_workspace();
            for (const w of workspace.list_windows()) {
                if (w.minimized || w.get_monitor() !== index || w.get_window_type() !== Meta.WindowType.NORMAL) continue;
                if (w.is_skip_taskbar?.()) continue;
                const maximized = typeof w.is_maximized === 'function' ? w.is_maximized()
                    : w.get_maximized?.() === Meta.MaximizeFlags.BOTH;
                if (maximized && w.showing_on_its_workspace?.() !== false) return true;
            }
        } catch (_e) { /* na dúvida, desenha */ }
        return false;
    }

    // Ninguém vê o papel de parede: tela bloqueada ou todos os monitores cobertos.
    _nobodySees() {
        if (this._sessionLocked()) return true;
        return this._layers.length > 0 && this._layers.every(l => l._covered());
    }

    // ---------- manchetes do mundo ----------
    worldState() {
        return this._worldInfo;
    }

    _setWorld(info) {
        this._worldInfo = info;
        // Países das manchetes do mundo (código → posições), destacados no globo.
        const top = new Map();
        (info?.result?.items ?? []).forEach((item, i) => {
            if (!item.country) return;
            if (!top.has(item.country)) top.set(item.country, []);
            top.get(item.country).push(i + 1);
        });
        const changed = [...top].map(([c, r]) => `${c}:${r}`).join() !== [...(this._top ?? [])].map(([c, r]) => `${c}:${r}`).join();
        this._top = top;
        this._layers.forEach(l => {
            try {
                l.setWorld(info);
                if (changed) l.refresh();
            } catch (e) { logError(e, 'world panel'); }
        });
    }

    // ---------- tempo ----------
    // Derivados do tempo, calculados uma vez por atualização (e não a cada quadro): as
    // trovoadas comuns e os eventos extremos com o país de cada um.
    _weatherDerived() {
        const w = this._client?.weather;
        if (!w) return null;
        if (this._derived?.at !== w.at) {
            const polygons = this._data?.polygons ?? [];
            this._derived = {
                at: w.at, points: w.points,
                // País de cada evento, pela posição medida de perto.
                events: (w.events ?? []).map(e => ({...e, country: countryAt(e.lon, e.lat, polygons)?.c ?? null})),
            };
        }
        return this._derived;
    }

    weatherState() {
        return this._settings?.get_boolean('show-weather') ? this._weatherDerived() : null;
    }

    // Cabos submarinos (já simplificados) quando a camada está ligada.
    cableList() {
        return this._settings?.get_boolean('show-cables') ? this._cableData?.cables ?? null : null;
    }

    // Nome de um país ou território no idioma escolhido: o da base (se houver) ou o do
    // sistema (Intl), para territórios como Guam, Hong Kong ou Reunião.
    regionName(code) {
        if (!code) return null;
        const country = this._byCode?.get(code);
        if (country) return this.nameOf(country);
        try {
            return displayName('region', code) ?? null;
        } catch (_e) {
            return null;
        }
    }

    cableCountryIndex() {
        this._cableIndex ??= countryIndex([...this._data.polygons, ...this._data.markers]);
        return this._cableIndex;
    }

    cableDetail(id) {
        return this._client ? this._client.cableDetail(id) : Promise.reject(new Error('disabled'));
    }

    // O mapa dos cabos vale 30 dias: baixado com o globo visível; com dados móveis, a cópia
    // guardada serve enquanto existir.
    async refreshCables() {
        if (this._welcome) return;
        if (!this._enabled || !this._settings.get_boolean('show-cables')) return;
        if (this._nobodySees()) {
            this._cablesPending = true;
            return;
        }
        this._cablesPending = false;
        const run = this._startToken;
        let data;
        try { data = await this._client.cables({keepStale: this._client.metered}); }
        catch (e) {
            if (this._alive(run) && !isCancelled(e)) {
                this._cablesPending = true;
                logDebug(`cables unavailable: ${e.message}`);
            }
            return;
        }
        if (!this._alive(run) || !data || data === this._cableData) return;
        this._cableData = data;
        this._layers.forEach(l => l.refresh());
    }

    // Eventos extremos (legenda do canto e alertas no cartão). Trovoada comum não entra.
    extremeEvents() {
        if (!this._settings?.get_boolean('show-weather') || !this._settings.get_boolean('show-extremes')) return null;
        return this._weatherDerived()?.events.filter(e => e.type !== 'storm') ?? null;
    }

    // O que vai para o globo: os eventos extremos e as trovoadas comuns (estas fazem parte
    // do tempo, e aparecem mesmo com os eventos extremos desligados).
    mapEvents() {
        if (!this._settings?.get_boolean('show-weather')) return null;
        const all = this._weatherDerived()?.events ?? [];
        return this._settings.get_boolean('show-extremes') ? all : all.filter(e => e.type === 'storm');
    }

    // A grade vale 3 h. Com o globo escondido, a atualização espera ele aparecer.
    async refreshWeather(force = false) {
        if (this._welcome) return;
        if (!this._enabled || !this._settings.get_boolean('show-weather')) return;
        const run = this._startToken;
        if (this._weatherRefreshId) GLib.source_remove(this._weatherRefreshId);
        this._weatherRefreshId = 0;
        try { await this._client.ready; }
        catch (e) {
            if (this._alive(run)) this._scheduleWeather(20 * 60000);
            return;
        }
        if (!this._alive(run) || !this._settings.get_boolean('show-weather')) return;
        // Conexão tarifada (dados móveis): a grade vale o dobro do tempo (6 h).
        const ttl = this._client.metered ? WEATHER_TTL * 2 : WEATHER_TTL;
        const age = this._client.weather ? Date.now() - this._client.weather.at : Infinity;
        let retry = ttl - age;
        if (force || age >= ttl) {
            if (!force && this._nobodySees()) {
                this._weatherPending = true;
                return;
            }
            try {
                await this._client.loadWeather({force, maxAge: ttl});
                if (!this._alive(run)) return;
                this._weatherFailed = false;
                this._layers.forEach(l => {
                    l.refresh();
                    l.updateCaption();
                });
                retry = ttl;
            } catch (e) {
                if (!this._alive(run) || isCancelled(e)) return;
                logDebug(`weather unavailable: ${e.message}`);
                // Sem rede: tenta assim que ela voltar (ver _scheduleNetRetry).
                this._weatherFailed = ['offline', 'network', 'timeout'].includes(e.kind);
                retry = 20 * 60 * 1000; // tenta de novo em 20 min
            }
        }
        this._scheduleWeather(retry);
    }

    _scheduleWeather(retry) {
        if (!this._settings.get_boolean('show-weather')) return;
        // Duas chamadas ao mesmo tempo (uma opção mudou durante a espera): um temporizador só.
        if (this._weatherRefreshId) GLib.source_remove(this._weatherRefreshId);
        this._weatherRefreshId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, Math.max(60, Math.round(retry / 1000)), () => {
            this._weatherRefreshId = 0;
            this.refreshWeather(false);
            return GLib.SOURCE_REMOVE;
        });
    }

    topCountries() {
        return this._settings.get_boolean('show-top-badges') && this._settings.get_boolean('show-world-panel') && this._top?.size
            ? this._top : null;
    }

    // Detecção de países nas manchetes (~1.000 termos): montada só quando o top 10 precisa
    // dela, fora do caminho da ativação (que acontece a cada desbloqueio da tela).
    _matcher() {
        if (!this._match || this._matchLang !== this._lang) {
            this._match = buildCountryMatcher([...this._data.polygons, ...this._data.markers], [this._lang]);
            this._matchLang = this._lang;
        }
        return this._match;
    }

    // Intervalo das atualizações automáticas do top 10. Em conexão tarifada (dados móveis),
    // três vezes menos buscas (cada uma consulta dezenas de fontes); o botão Atualizar
    // continua imediato.
    _worldInterval() {
        const minutes = Math.max(10, this._settings.get_int('refresh-minutes'));
        return minutes * 60000 * (this._client?.metered ? 3 : 1);
    }

    // Próxima atualização automática: daqui a um intervalo ou, se a lista veio do cache
    // (afterMs = quanto falta para ela vencer), quando ela vencer.
    _scheduleWorld(afterMs = null) {
        if (this._worldRefreshId) GLib.source_remove(this._worldRefreshId);
        this._worldRefreshId = 0;
        if (!this._enabled) return;
        const interval = this._worldInterval();
        const wait = afterMs === null ? interval : clamp(afterMs + 5000, 60000, interval);
        this._worldRefreshId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, Math.round(wait / 1000), () => {
            this._worldRefreshId = 0;
            this.refreshWorld(false);
            return GLib.SOURCE_REMOVE;
        });
    }

    async refreshWorld(force) {
        if (!this._enabled || !this._settings.get_boolean('show-world-panel')) return;
        // Durante a apresentação nada é buscado: o idioma e o país ainda podem mudar.
        if (this._welcome) return;
        // Já há uma busca em andamento: as opções podem ter mudado no meio dela (idioma,
        // fontes, perspectiva). Em vez de descartar o pedido, ele é refeito quando ela acabar.
        if (this._worldLoading) {
            this._worldAgain = true;
            return;
        }
        // Atualização automática com o globo escondido: adia até alguém poder vê-lo
        // (economiza ~30 consultas de rede por intervalo enquanto a tela está bloqueada).
        if (!force && this._nobodySees()) {
            this._worldPending = true;
            return;
        }
        const run = this._startToken;
        this._worldLoading = true;
        this._worldAgain = false;
        this._worldFailed = false;
        if (this._worldRefreshId) GLib.source_remove(this._worldRefreshId);
        this._worldRefreshId = 0;
        const cancellable = new Gio.Cancellable();
        this._worldCancellable = cancellable;
        let next = null, again = false;
        try {
            this._setWorld({...(this._worldInfo ?? {}), loading: true, error: null});
            const res = await this._client.loadWorld(this._matcher(), this.newsOptions(), {force, cancellable});
            if (!this._alive(run)) return;
            this._setWorld({result: res.result, loading: false, stale: !!res.stale, error: null});
            // Sem rede (ou fontes lentas): tenta de novo quando a rede voltar.
            this._worldFailed = !!(res.stale && (res.offline || ['offline', 'timeout'].includes(res.errorKind)));
            // Lista ainda em dia, vinda do cache (ex.: logo depois de desbloquear a tela): a
            // próxima busca é quando ela vencer, e não um intervalo inteiro depois.
            if (res.cached && !res.stale) next = this._client.ttl - (Date.now() - res.result.at);
        } catch (e) {
            if (!this._alive(run)) return;
            if (isCancelled(e)) {
                // Interrompida sem ser por nós (o cache foi limpo nas preferências): o painel
                // não fica preso em "Atualizando…"; a busca é refeita.
                this._setWorld({...(this._worldInfo ?? {}), loading: false});
                again = !cancellable.is_cancelled();
            } else {
                this._setWorld({result: this._worldInfo?.result ?? null, loading: false, stale: true, error: e});
                this._worldFailed = !!e.offline || ['offline', 'timeout'].includes(e.kind);
            }
        } finally {
            if (this._alive(run)) {
                this._worldLoading = false;
                if (this._worldCancellable === cancellable) this._worldCancellable = null;
                if (again || this._worldAgain) {
                    this._worldAgain = false;
                    this._scheduleWorld();
                    this.refreshWorld(false);
                } else {
                    this._scheduleWorld(next);
                }
            }
        }
    }

    // Bandeira (PNG do projeto flag-icons) como superfície Cairo, carregada uma vez.
    // Cache LRU de 24 bandeiras (~7 MB): passar o mouse por muitos países não acumula
    // memória (as 205 juntas ocupariam ~63 MB).
    flag(code) {
        if (this._flags.has(code)) {
            const hit = this._flags.get(code);
            this._flags.delete(code);
            this._flags.set(code, hit);
            return hit;
        }
        let surface = null;
        try {
            const path = `${this.path}/flags/${code}.png`;
            if (GLib.file_test(path, GLib.FileTest.EXISTS)) surface = Cairo.ImageSurface.createFromPNG(path);
        } catch (e) {
            logDebug(`flag ${code} unavailable: ${e.message}`);
        }
        this._flags.set(code, surface);
        while (this._flags.size > 24) this._flags.delete(this._flags.keys().next().value);
        return surface;
    }

    // ---------- contexto por IA ----------
    // A chave fica no chaveiro do GNOME; é lida uma vez e de novo só quando muda.
    async _loadApiKey(changed) {
        const run = this._startToken, seq = ++this._keySeq;
        let key = '';
        try {
            ({key} = await loadKey(this._settings));
        } catch (e) {
            logDebug(`API key unavailable: ${e.message}`);
        }
        if (!this._alive(run) || seq !== this._keySeq) return;
        this._apiKey = key;
        if (changed) {
            this._client.resetContextErrors();
            this._layers.forEach(l => l.onKeyChanged());
        }
    }

    async contextFor(story) {
        const run = this._startToken, key = this._keyReady;
        await key;
        if (!this._alive(run) || key !== this._keyReady) throw new Error('context request superseded');
        return this._client.context(story, {
            lang: this.newsOptions().lang,
            revision: this._settings.get_int('gemini-key-revision'),
            grounding: this._settings.get_boolean('context-grounding'),
            apiKey: this._apiKey,
            model: this._settings.get_string('gemini-model'),
        });
    }

    // Tradução por IA (opcional): troca a tradução automática das manchetes por uma mais
    // natural. Muda os próprios itens (o resultado guardado também passa a tê-la) e responde
    // se algo mudou. Sem chave, desligada ou já feita: não pede nada.
    async refineTranslations(items, country = null) {
        const run = this._startToken, lang = this._lang;
        const active = () => this._alive(run) && this._lang === lang &&
            this._settings.get_boolean('ai-translate') && this._settings.get_boolean('translate-headlines');
        const todo = items.filter(it => it?.original && !it.refined && it.translatedFrom);
        if (!todo.length || !this._settings.get_boolean('ai-translate') || !this._settings.get_boolean('translate-headlines')) return false;
        await this._keyReady;
        if (!active() || !this._apiKey) return false;
        let out = null;
        try {
            out = await this._client.aiTranslate(todo.map(it => ({text: it.original, from: it.translatedFrom})), this._lang,
                {apiKey: this._apiKey, model: this._settings.get_string('gemini-model'), country: country ? this.nameOf(country) : ''});
        } catch (e) {
            logDebug(`AI translation: ${e.message}`);
        }
        if (!active() || !out) return false;
        let changed = false;
        todo.forEach((it, k) => {
            if (!out[k]) return;
            changed ||= out[k] !== it.title;
            it.title = out[k];
            it.refined = true;
        });
        if (out.some(Boolean)) this._client.saveRefinements();
        if (changed) for (const layer of this._layers) {
            if (todo.includes(layer._storyItem)) {
                layer._storyHeadline.text = layer._storyItem.title;
                layer._fitCard();
            }
        }
        return changed;
    }

    peekContext(story) {
        return this._client?.peekContext(story, this.newsOptions().lang, {
            revision: this._settings.get_int('gemini-key-revision'),
            grounding: this._settings.get_boolean('context-grounding'),
            model: this._settings.get_string('gemini-model'),
        }) ?? null;
    }

    // ---------- utilidades ----------
    nameOf(country) {
        return nameFor(country, this._lang);
    }

    // ---------- idioma, país e fuso ----------
    // Idioma, traduções, formatos de hora e o país/fuso do usuário. Chamado ao ativar e
    // quando alguma dessas escolhas muda.
    _applyLocale() {
        this._lang = currentLang(this._settings);
        const locale = loadTranslations(this.path, this._lang);
        setFormats(locale, this._interface?.get_string('clock-format') === '12h');
        this._homeCountry = homeCountry(this._settings);
        this._homeZoneId = homeZone(this._settings);
        this._client?.setLanguage(this._lang);
        this._zones = new Map();
        this._clockCache = new Map();
        this._clockStamp = 0;
        this._sourceOptions = null;
    }

    lang() {
        return this._lang;
    }

    home() {
        return this._homeCountry;
    }

    imagesEnabled() {
        return this._settings.get_boolean('show-images');
    }

    storyImage(story) {
        return this._client?.storyImage(story, this._lang) ?? Promise.resolve(null);
    }

    countryByCode(code) {
        return this._byCode?.get(code) ?? null;
    }

    defaultUnits(country) {
        return resolveUnits('auto', country);
    }

    units() {
        return resolveUnits(this._settings.get_string('units'), this._homeCountry);
    }

    // Novo idioma: tudo que tem texto é refeito (a coluna, o menu do painel).
    setLanguage(code) {
        const lang = supportedLang(code) ?? 'en';
        const system = currentLang({get_string: () => 'auto'});
        this._settings.set_string('language', lang === system ? 'auto' : lang);
    }

    _rebuildInterface() {
        if (!this._enabled) return;
        this._createLayers();
        if (this._indicator) {
            this._indicator.menu.disconnectObject(this);
            this._favSection?.destroy();
            this._indicator.destroy();
            this._indicator = null;
            this._favSection = null;
            this._setupIndicator();
        }
        this._layers.forEach(l => l.updateCaption());
        this.refreshWorld(false);
    }

    welcomeActive() {
        return !!this._welcome;
    }

    welcomeState() {
        return this._welcome;
    }

    _newWelcome() {
        const country = homeCountry(this._settings);
        const units = this._settings.get_string('units');
        return {step: 1, country, zone: null, units: resolveUnits(units, country), unitsAuto: units === 'auto'};
    }

    finishWelcome({openPreferences = false} = {}) {
        const state = this._welcome;
        if (!state) return;
        this._welcome = null;
        const system = systemZoneId();
        const settings = this._settings;
        settings.set_string('home-country', state.country ?? '');
        settings.set_string('home-timezone', state.zone && state.zone !== system ? state.zone : '');
        settings.set_string('units', state.unitsAuto ? 'auto' : state.units);
        settings.set_boolean('onboarding-done', true);
        this._layers.forEach(l => l.closeWelcome());
        this.centerOnHome();
        if (!this._weatherStart) this.refreshWeather(false);
        if (!this._cablesStart) this.refreshCables();
        this.refreshWorld(false);
        if (openPreferences) this.openPreferences();
    }

    centerOnHome() {
        const country = this._byCode?.get(this._homeCountry);
        this._layers.forEach(layer => (country ? layer.flyTo(country.x, country.y, 1) : layer.flyTo(0, 20, 1)));
    }

    // Escolhas de fontes das preferências, lidas uma vez (e de novo só quando mudam).
    _sources() {
        this._sourceOptions ??= {
            depth: this._settings.get_string('analysis-depth'),
            disabled: new Set(this._settings.get_strv('disabled-sources')),
            custom: parseCustomSources(this._settings.get_string('custom-sources')),
        };
        return this._sourceOptions;
    }

    newsOptions() {
        return {
            ...this._sources(),
            lang: this._lang,
            home: this._homeCountry,
            translate: this._settings.get_boolean('translate-headlines'),
            bing: this._settings.get_boolean('source-bing'),
            gdelt: this._settings.get_boolean('source-gdelt'),
            perspective: this._settings.get_string('world-perspective') === 'national' && this._homeCountry ? 'national' : 'international',
        };
    }

    saveView(lon, lat, zoom) {
        const settings = this._viewSettings;
        if (!settings) return;
        settings.delay();
        settings.set_double('longitude', wrap(lon));
        settings.set_double('latitude', clamp(lat, -80, 80));
        settings.set_double('zoom', clamp(zoom, ZOOM_MIN, ZOOM_MAX));
        settings.apply();
    }

    _scheduleReorder() {
        if (this._reorderId) return;
        this._reorderId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._reorderId = 0;
            this._keepWallpaperBelow();
            return GLib.SOURCE_REMOVE;
        });
    }

    _keepWallpaperBelow() {
        for (const child of this._background?.get_children() ?? [])
            if (isBackgroundActor(child)) this._background.set_child_below_sibling(child, null);
    }

    _createLayers() {
        if (!this._background || !this._data) return;
        const views = new Map();
        for (const layer of this._layers) {
            if (!this._welcome && layer._search) {
                const scroll = layer._card.visible ? layer._scroll : layer._worldScroll;
                views.set(layer._monitor.index, {
                    code: layer._card.visible ? layer._country?.c : null,
                    query: layer._search.entry.text, focus: layer._search.focused,
                    keyboard: global.stage.get_key_focus() === layer,
                    scroll: scroll?.vadjustment?.value ?? 0,
                });
            }
            layer.release();
            layer.destroy();
        }
        this._layers = [];
        const monitors = Main.layoutManager.monitors;
        const primary = Main.layoutManager.primaryIndex ?? 0;
        monitors.forEach((monitor, index) => {
            if (!this._settings.get_boolean('show-on-all-monitors') && index !== primary) return;
            const layer = new GlobeLayer(monitor, this, index === primary);
            this._background.add_child(layer);
            const view = views.get(monitor.index);
            if (view) {
                if (view.code && this._byCode.has(view.code)) layer.selectCountry(this._byCode.get(view.code));
                if (view.query) layer._search.entry.text = view.query;
                if (view.focus) layer._search.entry.clutter_text.grab_key_focus();
                else if (view.keyboard) layer.grab_key_focus();
                const scroll = view.code ? layer._scroll : layer._worldScroll;
                if (view.scroll && scroll?.vadjustment) {
                    const adjustment = scroll.vadjustment;
                    const id = adjustment.connect('notify::upper', () => {
                        if (adjustment.upper <= adjustment.page_size) return;
                        adjustment.disconnect(id);
                        adjustment.set_value(view.scroll);
                    });
                    layer.connect('destroy', () => {
                        if (GObject.signal_handler_is_connected(adjustment, id)) adjustment.disconnect(id);
                    });
                }
            }
            if (index === primary) this._layers.unshift(layer);
            else this._layers.push(layer);
        });
        // Caches de desenho dos monitores que não têm mais globo são soltos.
        prunePaintSlots(new Set(this._layers.map(l => l._monitor.index)));
        this._keepWallpaperBelow();
    }

    _setupIndicator() {
        this._indicator = new PanelMenu.Button(0.0, 'Globo Vivo', false);
        const gicon = Gio.FileIcon.new(Gio.File.new_for_path(`${this.path}/icons/globo-vivo-symbolic.svg`));
        this._indicator.add_child(new St.Icon({gicon, style_class: 'system-status-icon'}));
        const menu = this._indicator.menu;
        this._favSection = new PopupMenu.PopupMenuSection();
        menu.addMenuItem(this._favSection);
        const refresh = new PopupMenu.PopupMenuItem(_('Refresh favorite headlines'));
        refresh.connect('activate', () => this._prefetchFavorites(true));
        menu.addMenuItem(refresh);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const center = new PopupMenu.PopupMenuItem(this._homeCountry ? _('Center on my country') : _('Center the globe'));
        center.connect('activate', () => this.centerOnHome());
        menu.addMenuItem(center);
        const prefs = new PopupMenu.PopupMenuItem(_('Globo Vivo preferences'));
        prefs.connect('activate', () => this.openPreferences());
        menu.addMenuItem(prefs);
        menu.connectObject('open-state-changed', (_m, open) => {
            if (open) this._rebuildFavoritesMenu();
        }, this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
        this._indicator.visible = this._settings.get_boolean('show-indicator');
    }

    _rebuildFavoritesMenu() {
        if (!this._favSection) return;
        this._favSection.removeAll();
        const header = new PopupMenu.PopupMenuItem(_('Favorite headlines'), {reactive: false, can_focus: false});
        header.add_style_class_name('globo-vivo-menu-header');
        this._favSection.addMenuItem(header);
        if (!this._favorites.size) {
            const hint = new PopupMenu.PopupMenuItem(_('Right-click a country on the globe,\nor the ☆ on its card, to follow it here.'), {reactive: false, can_focus: false});
            hint.add_style_class_name('globo-vivo-menu-hint');
            this._favSection.addMenuItem(hint);
            return;
        }
        const options = this.newsOptions();
        // Mesma ordem definida nas preferências.
        const items = [...this._favorites].map(code => this._byCode.get(code)).filter(Boolean);
        for (const country of items) {
            const entry = this._client.peek(country, options)?.result ?? null;
            this._favSection.addMenuItem(new FavoriteItem(this, country, entry));
        }
    }

    openURL(url) {
        if (!/^https:\/\//i.test(url ?? '')) return;
        try {
            Gio.AppInfo.launch_default_for_uri(url, global.create_app_launch_context(0, -1));
        } catch (e) {
            logError(e, 'could not open the story');
        }
    }

    disable() {
        if (this._boundSearch) Main.wm.removeKeybinding('globo-vivo-search');
        this._boundSearch = false;
        glyphBlocks.clear();
        timeFormat = dateFormat = hmFormat = listFormat = numberFormat = null;
        this._cablesPending = false;
        this._enabled = false;
        this._startToken = null;
        // Temporizadores
        if (this._minuteId) GLib.source_remove(this._minuteId);
        this._minuteId = 0;
        if (this._netRetryId) GLib.source_remove(this._netRetryId);
        this._netRetryId = 0;
        if (this._prefetchId) GLib.source_remove(this._prefetchId);
        this._prefetchId = 0;
        if (this._worldTimer) GLib.source_remove(this._worldTimer);
        this._worldTimer = 0;
        if (this._worldRefreshId) GLib.source_remove(this._worldRefreshId);
        this._worldRefreshId = 0;
        if (this._weatherRefreshId) GLib.source_remove(this._weatherRefreshId);
        this._weatherRefreshId = 0;
        if (this._weatherStart) GLib.source_remove(this._weatherStart);
        this._weatherStart = 0;
        if (this._cablesStart) GLib.source_remove(this._cablesStart);
        this._cablesStart = 0;
        this._cableData = null;
        if (this._catchUpId) GLib.source_remove(this._catchUpId);
        this._catchUpId = 0;
        if (this._reorderId) GLib.source_remove(this._reorderId);
        this._reorderId = 0;
        // Sinais
        this._settings?.disconnectObject(this);
        global.window_manager.disconnectObject(this);
        this._indicator?.menu.disconnectObject(this);
        if (this._focusSignal) global.display.disconnect(this._focusSignal);
        this._focusSignal = 0;
        if (this._fullscreenSignal) global.display.disconnect(this._fullscreenSignal);
        this._fullscreenSignal = 0;
        if (this._lockSignal) Main.sessionMode.disconnect(this._lockSignal);
        this._lockSignal = 0;
        if (this._netSignal) this._netMonitor?.disconnect(this._netSignal);
        this._netSignal = 0;
        this._netMonitor = null;
        if (this._backgroundSignal) this._background?.disconnect(this._backgroundSignal);
        this._backgroundSignal = 0;
        if (this._monitorSignal) Main.layoutManager.disconnect(this._monitorSignal);
        this._monitorSignal = 0;
        if (this._interfaceSignal) this._interface?.disconnect(this._interfaceSignal);
        this._interfaceSignal = 0;
        this._interface = null;
        // Rede
        this._worldCancellable?.cancel();
        this._worldCancellable = null;
        this._prefetchCancellable?.cancel();
        this._prefetchCancellable = null;
        this._worldPending = this._prefetchPending = this._weatherPending = false;
        this._worldLoading = this._worldAgain = this._worldFailed = this._weatherFailed = this._prefetchSkipped = false;
        this._prefetching = this._prefetchManual = false;
        // Interface
        for (const layer of this._layers ?? []) {
            layer.release();
            layer.destroy();
        }
        this._layers = [];
        this._favSection?.destroy();
        this._favSection = null;
        this._indicator?.destroy();
        this._indicator = null;
        this._welcome = null;
        // Dados
        this._clientUnsub?.();
        this._clientUnsub = null;
        this._modelUnsub?.();
        this._modelUnsub = null;
        this._client?.destroy();
        this._client = null;
        this._flags?.clear();
        this._flags = null;
        clearPaintCaches();
        displayNames.clear();
        this._zones = this._clockCache = null;
        this._clockStamp = 0;
        this._background = null;
        this._data = null;
        this._byCode = null;
        this._favorites = null;
        // Derivados dos dados (guardavam a base de países antiga entre uma ativação e outra).
        this._match = null;
        this._matchLang = null;
        this._cableIndex = null;
        this._derived = null;
        this._top = null;
        this._worldInfo = null;
        this._sourceOptions = null;
        this._lastMinuteAt = 0;
        this._settings = null;
        this._viewSettings = null;
        this._apiKey = '';
        this._keyReady = null;
    }
}
