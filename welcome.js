// Apresentação do Globo Vivo: na primeira vez (e quando pedida nas preferências), escolhe
// o idioma, o país e o fuso do usuário, ali mesmo na coluna ao lado do globo. O país pode
// ser escolhido clicando nele no globo. Nada é buscado na internet até o fim.
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';

import {_, fmt, LANGUAGES} from './i18n.js';
import {groupZones, zoneCandidates} from './timezones.js';
import {flagEmoji} from './sources.js';
import {countryZones, offsetMinutes, systemZoneId} from './locale.js';

const STEPS = 3;

// Texto com quebra de linha. A largura é fixa: sem ela, a altura pedida pelo cartão é a
// do texto numa linha só e o rodapé fica para fora.
function text(content, style, width) {
    const actor = new St.Label({text: content, style_class: style, x_align: Clutter.ActorAlign.START});
    actor.clutter_text.line_wrap = true;
    actor.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    actor.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    if (width) actor.width = width;
    return actor;
}

// Botões-pílula lado a lado, quebrando linha quando não cabem. Antes de estar no palco a
// largura é estimada pelo texto; depois (box.reflow), medida de verdade.
const PILL_GAP = 6;

function pills(items, maxWidth, onPick) {
    const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true, style_class: 'globo-vivo-pills'});
    const buttons = items.map(item => {
        const button = new St.Button({style_class: 'globo-vivo-quiet-button globo-vivo-pill globo-vivo-welcome-pill',
            label: item.label, toggle_mode: true, checked: !!item.checked, can_focus: true,
            accessible_name: item.accessible ?? item.label});
        button.connect('clicked', () => onPick(item.value));
        return button;
    });
    const layout = measure => {
        // Mede antes de tirar os botões das linhas: fora do palco o tema não existe.
        const widths = buttons.map((button, i) => measure(button, items[i]));
        for (const row of box.get_children()) {
            for (const button of row.get_children()) row.remove_child(button);
            row.destroy();
        }
        let row = null, used = 0;
        buttons.forEach((button, i) => {
            const width = widths[i];
            if (!row || used + width > maxWidth) {
                row = new St.BoxLayout({style_class: 'globo-vivo-pill-row'});
                box.add_child(row);
                used = 0;
            }
            row.add_child(button);
            used += width + PILL_GAP;
        });
    };
    const estimate = (button, item) => item.label.length * 6.4 + 30;
    layout(estimate);
    box.reflow = () => layout((button, item) => (button.get_stage() ? button.get_preferred_width(-1)[1] : estimate(button, item)));
    return box;
}

export class Welcome {
    // ext: a extensão (estado da apresentação, nomes, bandeiras); width: largura do cartão.
    constructor(ext, {width, maxHeight = 0, onCountryShown}) {
        this._ext = ext;
        this._width = width;
        this._maxHeight = maxHeight;
        this._optional = [];
        this._flows = [];
        this._onCountryShown = onCountryShown;
        this.actor = new St.BoxLayout({style_class: 'globo-vivo-card globo-vivo-welcome',
            orientation: Clutter.Orientation.VERTICAL, reactive: true, width});
        // Na criação o cartão ainda não está no palco (sem tema, a medida sai errada).
        this.actor.connect('destroy', () => {
            if (this._fitId) GLib.source_remove(this._fitId);
            this._fitId = 0;
        });
        this.actor.connect('notify::mapped', () => {
            if (this.actor.mapped) this._fit();
        });
        this._render();
    }

    get state() {
        return this._ext.welcomeState();
    }

    // Clique num país do globo durante a apresentação.
    pickCountry(code) {
        const state = this.state;
        if (state.step !== 2 || !code || code === 'AQ') return false;
        state.country = code;
        state.zone = null;
        if (state.unitsAuto) state.units = this._ext.defaultUnits(code);
        this._render();
        return true;
    }

    destroy() {
        if (this._fitId) GLib.source_remove(this._fitId);
        this._fitId = 0;
        this.actor.destroy();
    }

    _render() {
        this.actor.destroy_all_children();
        this._body = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'globo-vivo-welcome-body'});
        this._scroll = new St.ScrollView({hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true, x_expand: true});
        if (typeof this._scroll.set_child === 'function') this._scroll.set_child(this._body);
        else this._scroll.add_actor(this._body);
        this.actor.add_child(this._scroll);
        this._optional = [];
        this._flows = [];
        const state = this.state;
        if (state.step === 1) this._language();
        else if (state.step === 2) this._place();
        else this._ready();
        this._fit();
    }

    // A camada de fundo do Shell não refaz o layout dos filhos quando o conteúdo muda (o
    // cartão ficaria com a altura do passo anterior): a altura é medida e aplicada aqui,
    // agora e de novo depois que o tema estiliza os textos novos.
    _fit() {
        // Se não couber na tela (monitor baixo, ou a Rússia com 11 fusos), fica compacto:
        // menos espaço entre as partes e sem os textos de apoio.
        const apply = () => {
            if (!this.actor.get_stage()) return;
            this.actor.remove_style_class_name('compact');
            this._optional.forEach(a => a.show());
            this._flows.forEach(f => f.reflow());
            this.actor.height = -1;
            const bodyHeight = () => Math.ceil(this._body.get_preferred_height(this._width - 52)[1]);
            this._scroll.height = bodyHeight();
            let [, natural] = this.actor.get_preferred_height(this._width);
            if (this._maxHeight && natural > this._maxHeight) {
                this.actor.add_style_class_name('compact');
                this._optional.forEach(a => a.hide());
                this._flows.forEach(f => f.reflow());
                this._scroll.height = bodyHeight();
                [, natural] = this.actor.get_preferred_height(this._width);
            }
            if (this._maxHeight && natural > this._maxHeight) {
                this._scroll.height = Math.max(1, Math.floor(this._scroll.height - natural + this._maxHeight));
                natural = this._maxHeight;
            }
            this.actor.height = Math.ceil(natural);
        };
        apply();
        if (this._fitId) GLib.source_remove(this._fitId);
        this._fitId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._fitId = 0;
            apply();
            return GLib.SOURCE_REMOVE;
        });
    }

    _pills(items, maxWidth, onPick) {
        const flow = pills(items, maxWidth, onPick);
        this._flows.push(flow);
        this._body.add_child(flow);
    }

    _text(content, style, optional = false) {
        const actor = text(content, style, this._width - 52);
        this._body.add_child(actor);
        if (optional) this._optional.push(actor);
        return actor;
    }

    _title(content) {
        this._text(content, 'globo-vivo-welcome-title');
    }

    _section(content, note = '') {
        this._text(content, 'globo-vivo-welcome-section');
        if (note) this._text(note, 'globo-vivo-welcome-note', true);
    }

    _footer(buttons) {
        const row = new St.BoxLayout({style_class: 'globo-vivo-welcome-footer', x_expand: true});
        const step = new St.Label({text: fmt(_('Step {n} of {total}'), {n: this.state.step, total: STEPS}),
            style_class: 'globo-vivo-welcome-step', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        row.add_child(step);
        for (const {label, main, action} of buttons) {
            const button = new St.Button({style_class: main ? 'globo-vivo-main-button' : 'globo-vivo-quiet-button',
                label, can_focus: true});
            button.connect('clicked', action);
            row.add_child(button);
        }
        this.actor.add_child(row);
    }

    _go(step) {
        this.state.step = step;
        this._render();
        if (step === 2 && this.state.country) this._onCountryShown?.(this.state.country);
    }

    _language() {
        this._title(_('Welcome to Globo Vivo'));
        this._text(_('A live globe on your desktop: day and night, the weather and the main headline of every country.'),
            'globo-vivo-welcome-lead', true);
        this._section(_('Language'), _('Used for the interface, the headlines, the country names and the AI context.'));
        const current = this._ext.lang();
        const items = Object.entries(LANGUAGES).map(([code, info]) => ({
            value: code, label: `${info.flag}  ${info.native}`, checked: code === current, accessible: info.native}));
        this._pills(items, this._width - 52, code => {
            if (code !== this._ext.lang()) this._ext.setLanguage(code); // reconstrói a coluna no novo idioma
            else this._render();
        });
        this._footer([{label: _('Continue'), main: true, action: () => this._go(2)}]);
    }

    _place() {
        const state = this.state, ext = this._ext;
        this._title(_('Where are you?'));
        this._text(_('Your country is used for local headlines, your time and the weather units. To change it, click it on the globe.'),
            'globo-vivo-welcome-lead');
        const country = state.country ? ext.countryByCode(state.country) : null;
        const flag = country ? flagEmoji(country.c) : '';
        this._text(country ? `${flag ? `${flag}  ` : ''}${ext.nameOf(country)}` : _('Click your country on the globe.'),
            country ? 'globo-vivo-welcome-country' : 'globo-vivo-welcome-note');

        if (country) {
            const system = systemZoneId();
            const groups = groupZones(countryZones(country.c), offsetMinutes, [system, ...zoneCandidates(country.c)]);
            if (groups.length > 1) {
                const chosen = state.zone ?? groups.find(g => g.zones.includes(system))?.zone ??
                    groups.find(g => zoneCandidates(country.c).some(z => g.zones.includes(z)))?.zone ?? groups[0].zone;
                state.zone = chosen;
                this._section(_('Time zone'), _('Your country has more than one. Pick the time you live by.'));
                // Muitos horários (a Rússia tem 11): só uma cidade por botão, para caber.
                const many = groups.length > 6;
                this._pills(groups.map(g => ({value: g.zone, label: many ? g.short : g.label, checked: g.zones.includes(chosen)})),
                    this._width - 52, zone => {
                        state.zone = zone;
                        this._render();
                    });
            } else {
                state.zone = groups[0]?.zone ?? null;
            }
        }

        this._section(_('Units'));
        const units = [
            {value: 'metric', label: _('Metric (°C, km/h)'), checked: state.units === 'metric'},
            {value: 'imperial', label: _('Imperial (°F, mph)'), checked: state.units === 'imperial'},
        ];
        this._pills(units, this._width - 52, value => {
            state.units = value;
            state.unitsAuto = false;
            this._render();
        });
        this._footer([
            {label: _('Back'), action: () => this._go(1)},
            {label: _('Continue'), main: true, action: () => this._go(3)},
        ]);
    }

    _ready() {
        this._title(_('All set'));
        for (const tip of [
            _('Click a country to read its main headline. Right-click to add it to your favorites.'),
            _('The top 10 stories of the world are next to the globe. Hover over one to see where it happened.'),
            _('Context explains a story with AI. It needs a free Gemini key, added in the preferences.'),
            _('You can change the language, country and sources at any time in the preferences.'),
        ])
            this._text(`•  ${tip}`, 'globo-vivo-welcome-tip');
        this._footer([
            {label: _('Back'), action: () => this._go(2)},
            {label: _('Preferences'), action: () => this._ext.finishWelcome({openPreferences: true})},
            {label: _('Start'), main: true, action: () => this._ext.finishWelcome()},
        ]);
    }
}
