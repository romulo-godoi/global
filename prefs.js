import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Soup from 'gi://Soup?version=3.0';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {loadKey, saveKey, clearKey, cleanKey, looksLikeKey} from './chave.js';
import {GEMINI_MODELS, modelOrder, modelLabel, buildPingRequest, parseGeminiError} from './contexto.js';
import {sourcesPage} from './prefsFontes.js';
import {_, fmt, LANGUAGES, intlLocale, systemLang} from './i18n.js';
import {currentLang, loadTranslations, prepareLocale, ensureCatalog, detectedCountry, homeCountry, homeZone, countryZones, offsetMinutes,
    systemZoneId, systemLanguageNames} from './locale.js';
import {formatOffset, zoneCity} from './timezones.js';
import {nameFor} from './sources.js';
import {logError} from './log.js';
import {resolveUnits} from './clima.js';

function flag(code) {
    if (!/^[A-Z]{2}$/.test(code) || code === 'XN' || code === 'XS') return '';
    return String.fromCodePoint(...[...code].map(ch => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

// Sinais das páginas das preferências: registrados aqui e desligados juntos quando as
// páginas são refeitas (troca de idioma) ou a janela fecha.
export class SignalScope {
    constructor(settings) {
        this._settings = settings;
        this._ids = [];
        this._cleanups = [];
    }

    on(signal, fn) {
        this._ids.push(this._settings.connect(signal, fn));
    }

    onDispose(fn) {
        this._cleanups.push(fn);
    }

    dispose() {
        for (const id of this._ids) this._settings.disconnect(id);
        this._ids = [];
        for (const fn of this._cleanups.splice(0)) {
            try { fn(); } catch (_e) { /* página já fechada */ }
        }
    }
}

function switchRow(settings, key, title, subtitle) {
    const row = new Adw.SwitchRow({title, subtitle});
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

// ComboRow de valores fixos: values[i] ↔ labels[i], gravado como texto em key.
function choiceRow(scope, settings, key, {title, subtitle, values, labels}) {
    const row = new Adw.ComboRow({title, subtitle});
    let updating = false;
    const sync = () => {
        updating = true;
        row.selected = Math.max(0, values.indexOf(settings.get_string(key)));
        updating = false;
    };
    const rebuild = () => {
        updating = true;
        row.model = Gtk.StringList.new(typeof labels === 'function' ? labels() : labels);
        sync();
    };
    rebuild();
    scope.on(`changed::${key}`, sync);
    if (typeof labels === 'function') scope.on('changed::home-country', rebuild);
    row.connect('notify::selected', () => {
        if (updating) return;
        const value = values[row.selected];
        if (value !== undefined && settings.get_string(key) !== value) settings.set_string(key, value);
    });
    return row;
}

export default class GlobePreferences extends ExtensionPreferences {
    // Base de países, lida uma vez sem bloquear (em fillPreferencesWindow).
    async _readCountries() {
        try {
            const bytes = await new Promise((resolve, reject) => Gio.File.new_for_path(`${this.path}/countries.json`)
                .load_contents_async(null, (file, res) => {
                    try { resolve(file.load_contents_finish(res)[1]); } catch (e) { reject(e); }
                }));
            const data = JSON.parse(new TextDecoder().decode(bytes));
            return [...data.polygons, ...data.markers];
        } catch (e) {
            logError(e, 'countries unavailable in the preferences');
            return [];
        }
    }

    _loadCountries(lang) {
        const locale = intlLocale(lang);
        return this._allCountries
            .filter(c => c.c !== 'AQ')
            .map(c => ({code: c.c, name: nameFor(c, lang)}))
            .sort((a, b) => a.name.localeCompare(b.name, locale));
    }

    // Centro do país (para "Centralizar no meu país").
    _countryPoint(code) {
        const c = code ? this._allCountries.find(x => x.c === code) : null;
        return c ? {x: c.x, y: c.y} : null;
    }

    async fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;
        window.set_default_size(700, 760);
        window.set_search_enabled(true);
        this._pages = [];
        this._scope = null;
        let alive = true, revision = 0;
        const initial = Promise.all([this._readCountries(), prepareLocale(this.path, currentLang(settings))]);
        const rebuild = async () => {
            const current = ++revision;
            const [countries] = await initial;
            if (!alive || current !== revision) return;
            await ensureCatalog(this.path, currentLang(settings));
            if (!alive || current !== revision) return;
            this._allCountries = countries;
            this._scope?.dispose();
            for (const page of this._pages) window.remove(page);
            this._buildPages(window, settings);
        };
        const languageSignal = settings.connect('changed::language', rebuild);
        window.connect('close-request', () => {
            alive = false;
            settings.disconnect(languageSignal);
            this._scope?.dispose();
            this._scope = null;
            return false;
        });
        await rebuild();
    }

    _buildPages(window, settings) {
        this._scope = new SignalScope(settings);
        this._lang = currentLang(settings);
        loadTranslations(this.path, this._lang);
        this._countries = this._loadCountries(this._lang);
        this._pages = [
            this._generalPage(settings),
            this._globePage(settings),
            this._newsPage(settings),
            sourcesPage(settings, this._allCountries, this._scope),
            this._favoritesPage(settings),
        ];
        for (const page of this._pages) window.add(page);
    }

    // Idioma, país, fuso e unidades: o que a apresentação pergunta, e mais.
    _generalPage(settings) {
        const page = new Adw.PreferencesPage({title: _('General'), icon_name: 'preferences-desktop-locale-symbolic'});
        const you = new Adw.PreferencesGroup({
            title: _('You'),
            description: _('Your language, country and time zone decide the headlines, the country names, the times shown and the weather units.'),
        });
        page.add(you);

        const system = systemLang(systemLanguageNames());
        const codes = Object.keys(LANGUAGES);
        you.add(choiceRow(this._scope, settings, 'language', {
            title: _('Language'),
            subtitle: _('Interface, headlines, country names and AI context.'),
            values: ['auto', ...codes],
            labels: [fmt(_('Automatic (system: {language})'), {language: LANGUAGES[system].native}),
                ...codes.map(code => `${LANGUAGES[code].flag}  ${LANGUAGES[code].native}`)],
        }));

        const countries = this._countries;
        const detected = detectedCountry();
        const detectedName = countries.find(c => c.code === detected)?.name;
        const countryValues = ['', ...countries.map(c => c.code)];
        const country = choiceRow(this._scope, settings, 'home-country', {
            title: _('Country'),
            subtitle: _('Used for local headlines, your time and the weather units.'),
            values: countryValues,
            labels: [detectedName ? fmt(_('Automatic ({country})'), {country: detectedName}) : _('Automatic (not detected)'),
                ...countries.map(c => `${flag(c.code)}  ${c.name}`.trim())],
        });
        country.enable_search = true;
        country.expression = Gtk.PropertyExpression.new(Gtk.StringObject, null, 'string');
        you.add(country);

        // Fusos do país escolhido; refeito quando o país muda.
        const zone = new Adw.ComboRow({title: _('Time zone'), enable_search: true,
            expression: Gtk.PropertyExpression.new(Gtk.StringObject, null, 'string')});
        let zoneValues = [];
        let filling = false;
        const fillZones = () => {
            filling = true;
            const code = homeCountry(settings);
            const systemZone = systemZoneId();
            const zones = code ? countryZones(code) : [];
            const label = ({zone: id, comment}) => {
                const offset = formatOffset(offsetMinutes(id));
                return `${offset ? `${offset} · ` : ''}${zoneCity(id)}${comment ? ` (${comment})` : ''}`;
            };
            zoneValues = ['', ...zones.map(z => z.zone)];
            const automatic = fmt(_('Automatic ({zone})'), {zone: zoneCity(homeZone({get_string: k => (k === 'home-timezone' ? '' : settings.get_string(k))}))});
            zone.model = Gtk.StringList.new([automatic, ...zones.map(label)]);
            zone.selected = Math.max(0, zoneValues.indexOf(settings.get_string('home-timezone')));
            zone.subtitle = systemZone ? fmt(_('Automatic uses the system time zone ({zone}) when it is in your country.'), {zone: zoneCity(systemZone)}) : '';
            zone.sensitive = zones.length > 1 || !!settings.get_string('home-timezone');
            filling = false;
        };
        zone.connect('notify::selected', () => {
            if (filling) return;
            const value = zoneValues[zone.selected] ?? '';
            if (settings.get_string('home-timezone') !== value) settings.set_string('home-timezone', value);
        });
        fillZones();
        this._scope.on('changed::home-country', () => {
            // Outro país: o fuso escolhido do país anterior não vale mais.
            const chosen = settings.get_string('home-timezone');
            if (chosen && !countryZones(homeCountry(settings)).some(z => z.zone === chosen)) settings.set_string('home-timezone', '');
            fillZones();
        });
        this._scope.on('changed::home-timezone', fillZones);
        you.add(zone);

        const autoUnits = () => resolveUnits('auto', homeCountry(settings)) === 'imperial' ? _('Imperial') : _('Metric');
        you.add(choiceRow(this._scope, settings, 'units', {
            title: _('Units'),
            subtitle: _('Temperature and wind speed in the weather.'),
            values: ['auto', 'metric', 'imperial'],
            labels: () => [fmt(_('Automatic ({units})'), {units: autoUnits()}), _('Metric (°C, km/h)'), _('Imperial (°F, mph)')],
        }));
        // Sem marcação: o "&" de "Date & Time" (e de traduções) seria lido como entidade.
        const clock = new Adw.ActionRow({use_markup: false, title: _('Clock format')});
        clock.subtitle = _('12 or 24 hours, as set in GNOME Settings (Date & Time).');
        clock.add_prefix(new Gtk.Image({icon_name: 'preferences-system-time-symbolic'}));
        you.add(clock);

        const intro = new Adw.PreferencesGroup({title: _('Introduction')});
        page.add(intro);
        const again = new Adw.ActionRow({use_markup: false, title: _('Show the introduction again'),
            subtitle: _('Choose the language, country and time zone again, next to the globe.')});
        const againButton = new Gtk.Button({label: _('Show'), valign: Gtk.Align.CENTER});
        againButton.connect('clicked', () => {
            settings.set_boolean('onboarding-done', false);
            againButton.sensitive = false;
        });
        again.add_suffix(againButton);
        again.activatable_widget = againButton;
        intro.add(again);
        return page;
    }

    _globePage(settings) {
        const page = new Adw.PreferencesPage({title: _('Globe'), icon_name: 'applications-internet-symbolic'});
        const view = new Adw.PreferencesGroup({
            title: _('The Earth in real time'),
            description: _('The lighting follows the real position of the Sun (an astronomical calculation, not a satellite image).'),
        });
        page.add(view);
        const reset = new Adw.ActionRow({use_markup: false, title: _('Center on my country'), subtitle: _('Restore the initial view and zoom.')});
        const resetButton = new Gtk.Button({label: _('Center'), valign: Gtk.Align.CENTER, css_classes: ['suggested-action']});
        resetButton.connect('clicked', () => {
            // Instância própria para o lote: delay() não pode afetar os outros controles.
            this._viewSettings ??= this.getSettings();
            const view = this._viewSettings;
            const home = this._countryPoint(homeCountry(settings));
            view.delay();
            view.set_double('longitude', home ? home.x : 0);
            view.set_double('latitude', home ? home.y : 20);
            view.set_double('zoom', 1.0);
            view.apply();
        });
        reset.add_prefix(new Gtk.Image({icon_name: 'mark-location-symbolic'}));
        reset.add_suffix(resetButton);
        reset.activatable_widget = resetButton;
        view.add(reset);
        view.add(switchRow(settings, 'show-world-panel', _('World headlines next to the globe'),
            _('The 10 most important stories of the day, with the country of each one. Hidden on narrow screens.')));
        const homeName = () => this._countries.find(c => c.code === homeCountry(settings))?.name;
        view.add(choiceRow(this._scope, settings, 'world-perspective', {
            title: _('Perspective of the world headlines'),
            subtitle: _('International: the stories featured by the most sources, from the most regions (BBC, Al Jazeera, DW, NPR, South China Morning Post, The Hindu, MercoPress and more). National: the World section of Google News for your country.'),
            values: ['international', 'national'],
            labels: () => [_('International (many sources)'),
                homeName() ? fmt(_('National (Google News, {country})'), {country: homeName()}) : _('National (Google News)')],
        }));
        view.add(switchRow(settings, 'show-graticule', _('Latitude and longitude lines'), _('A discreet geographic grid over the planet.')));
        view.add(switchRow(settings, 'show-weather', _('Weather on the globe'),
            _('Clouds, rain (teal), snow and storms (lightning) right now, from Open-Meteo, which combines the models of national weather services. Updated every 3 hours, only while the globe is visible. The country card shows the temperature and the forecast for the day.')));
        const extremes = switchRow(settings, 'show-extremes', _('Extreme events'),
            _('Tropical cyclones (hurricanes, typhoons), severe storms, strong winds, blizzards, intense rain, extreme heat and cold, detected in the current Open-Meteo conditions, in the same request as the weather. Hover over an icon for details. These are not official warnings.'));
        settings.bind('show-weather', extremes, 'sensitive', Gio.SettingsBindFlags.GET);
        view.add(extremes);
        view.add(switchRow(settings, 'show-cables', _('Submarine internet cables'),
            _('The routes of the cables that carry the internet between continents, from the TeleGeography Submarine Cable Map (downloaded once a month, about 750 KB). Click a cable to see the companies that own it, where it lands and since when it works.')));
        view.add(switchRow(settings, 'show-top-badges', _('Highlight the countries of the world headlines'),
            _('A lighter tone, an amber outline and the top 10 position over the country. Hovering over a headline takes the globe there.')));
        view.add(switchRow(settings, 'show-country-names', _('Country names on the globe'),
            _('Discreet labels, as in an atlas, on the countries where the name fits. The flag still appears on hover.')));
        view.add(switchRow(settings, 'show-favorite-labels', _('Favorite names on the globe'), _('Highlights your favorite countries with a golden outline and their name.')));
        view.add(switchRow(settings, 'show-hints', _('Usage tip at the bottom'), _('A short text explaining how to rotate, click and add favorites.')));
        view.add(switchRow(settings, 'show-on-all-monitors', _('Show on every monitor'), _('By default, the globe is only on the primary monitor.')));

        const desktop = new Adw.PreferencesGroup({title: _('GNOME integration')});
        page.add(desktop);
        desktop.add(switchRow(settings, 'show-indicator', _('Icon in the top bar'), _('Favorite headlines, centering the globe and preferences.')));
        const info = new Adw.ActionRow({
            title: _('Light on resources'),
            subtitle: _('No constant animation: it redraws every minute and while you rotate the globe, in a simplified mode.'),
        });
        info.add_prefix(new Gtk.Image({icon_name: 'battery-good-symbolic'}));
        desktop.add(info);
        const caveat = new Adw.PreferencesGroup({
            title: _('Compatibility'),
            description: _('Globo Vivo stays behind the windows. Icon extensions that cover the whole desktop (such as DING) can block clicks on the globe.'),
        });
        page.add(caveat);
        return page;
    }

    _newsPage(settings) {
        const page = new Adw.PreferencesPage({title: _('News'), icon_name: 'x-office-document-symbolic'});
        const news = new Adw.PreferencesGroup({
            title: _('Headlines'),
            description: _('News is checked when you click a country (and, if enabled, for your favorites). It is saved for use without a connection.'),
        });
        page.add(news);
        news.add(switchRow(settings, 'show-images', _('Story photos'),
            _('Shown when the source provides one. Downloaded only when you open a story, reduced and kept in a small cache.')));
        news.add(switchRow(settings, 'translate-headlines', _('Translate headlines'),
            _('When the main headline of a country is in another language, shows the translation and the original title.')));
        const minutes = Adw.SpinRow.new_with_range(10, 240, 5);
        minutes.title = _('Refresh every (minutes)');
        minutes.subtitle = _('How long a headline is considered current before checking again.');
        minutes.value = settings.get_int('refresh-minutes');
        minutes.connect('notify::value', () => settings.set_int('refresh-minutes', Math.round(minutes.value)));
        this._scope.on('changed::refresh-minutes', () => { minutes.value = settings.get_int('refresh-minutes'); });
        news.add(minutes);

        page.add(this._contextGroup(settings));

        const cache = new Adw.PreferencesGroup({title: _('Cache')});
        page.add(cache);
        const clear = new Adw.ActionRow({use_markup: false, title: _('Clear saved headlines and contexts'),
            subtitle: _('Forces a new check in every country. AI contexts will be generated again when requested.')});
        const clearButton = new Gtk.Button({label: _('Clear'), valign: Gtk.Align.CENTER});
        let clearTimer = 0;
        const resetClear = label => {
            if (clearTimer) GLib.source_remove(clearTimer);
            clearTimer = 0;
            clearButton.sensitive = true;
            clearButton.label = label;
        };
        this._scope.onDispose(() => { if (clearTimer) GLib.source_remove(clearTimer); });
        clearButton.connect('clicked', () => {
            const id = settings.get_int('clear-cache-request');
            if (settings.get_int('clear-cache-completed') < 0) settings.set_int('clear-cache-completed', id);
            clearButton.sensitive = false;
            clearButton.label = '…';
            clearTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
                clearTimer = 0;
                resetClear(_('Clear'));
                return GLib.SOURCE_REMOVE;
            });
            settings.set_int('clear-cache-request', id + 1);
        });
        this._scope.on('changed::clear-cache-completed', () => {
            if (settings.get_int('clear-cache-completed') === settings.get_int('clear-cache-request'))
                resetClear(_('Cleared'));
        });
        clear.add_suffix(clearButton);
        cache.add(clear);
        return page;
    }

    // Contexto por IA: chave (no chaveiro do GNOME), modelo, verificação real e privacidade.
    _contextGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('AI context'),
            description: _('The Context button, on the country card and in the world headlines, explains the background of a story using a Gemini Flash-Lite model, from Google. Only the headline (and other headlines on the same subject), their summaries, the country, the outlet and the date are sent, and only when you ask. Each context is saved for 24 hours: the same story is never requested twice.'),
        });
        const entry = new Adw.PasswordEntryRow({title: _('Gemini API key'), show_apply_button: true});
        const status = new Adw.ActionRow({use_markup: false, title: _('No key saved'), subtitle: _('Without a key, the Context button explains how to enable it.')});
        const statusIcon = new Gtk.Image({icon_name: 'dialog-password-symbolic'});
        status.add_prefix(statusIcon);
        const check = new Gtk.Button({label: _('Verify'), valign: Gtk.Align.CENTER, sensitive: false});
        const remove = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'],
            tooltip_text: _('Delete the key'), sensitive: false});
        remove.update_property([Gtk.AccessibleProperty.LABEL], [remove.tooltip_text]);
        status.add_suffix(check);
        status.add_suffix(remove);
        let current = {key: '', where: null};
        let alive = true;
        const describe = (title, subtitle, icon = 'dialog-password-symbolic') => {
            if (!alive) return;
            status.title = title;
            status.subtitle = subtitle;
            statusIcon.icon_name = icon;
        };
        const show = () => {
            check.sensitive = remove.sensitive = !!current.key;
            if (!current.key) {
                describe(_('No key saved'), _('Without a key, the Context button explains how to enable it.'));
                return;
            }
            const end = current.key.slice(-4);
            describe(fmt(_('Key saved (ends in {end})'), {end}), current.where === 'keyring'
                ? _('Stored in the GNOME keyring, encrypted with your session password.')
                : _('The GNOME keyring is not available: the key was saved in the settings, without encryption.'),
            current.where === 'keyring' ? 'channel-secure-symbolic' : 'dialog-warning-symbolic');
        };
        let revision = 0, probe = null;
        const cancelProbe = () => {
            revision++;
            probe?.cancel();
            probe = null;
        };
        loadKey(settings).then(found => {
            if (alive && !revision) { current = found; show(); }
        }).catch(() => { if (alive && !revision) show(); });
        entry.connect('apply', async () => {
            const key = cleanKey(entry.text);
            entry.text = '';
            if (!key) return;
            cancelProbe();
            const seq = revision;
            const where = await saveKey(settings, key);
            if (!alive || seq !== revision) return;
            current = {key, where};
            show();
            if (!looksLikeKey(key))
                describe(_('Key saved, but the format looks odd'),
                    _('Google AI Studio keys usually start with "AIza". Use Verify to test it.'), 'dialog-warning-symbolic');
        });
        remove.connect('clicked', async () => {
            cancelProbe();
            const seq = revision;
            try { await clearKey(settings); }
            catch (e) {
                if (alive && seq === revision)
                    describe(_('Could not delete the key'), e.message, 'dialog-warning-symbolic');
                return;
            }
            if (!alive || seq !== revision) return;
            current = {key: '', where: null};
            show();
        });
        check.connect('clicked', async () => {
            check.sensitive = false;
            describe(_('Verifying…'), _('Asking Gemini for a short answer (uses 1 request of the quota).'));
            cancelProbe();
            const seq = revision;
            probe = new Gio.Cancellable();
            const verdict = await this._verifyKey(current.key, settings, probe);
            if (!alive || seq !== revision) return;
            probe = null;
            check.sensitive = !!current.key;
            describe(verdict.title, verdict.subtitle, verdict.ok ? 'emblem-ok-symbolic' : 'dialog-warning-symbolic');
        });
        this._scope.onDispose(() => { alive = false; cancelProbe(); });
        group.add(entry);
        group.add(status);
        const link = new Adw.ActionRow({use_markup: false, title: _('Create a key'),
            subtitle: _('In Google AI Studio, with a Google account. There is a free tier, with usage limits.')});
        link.add_suffix(new Gtk.LinkButton({label: 'aistudio.google.com', uri: 'https://aistudio.google.com/apikey',
            valign: Gtk.Align.CENTER}));
        group.add(link);
        // Modelo: automático escolhe o 1º disponível para a chave (a família 2.5 está restrita
        // a quem já a usava; chaves novas recebem "404").
        const ids = ['auto', ...GEMINI_MODELS.map(m => m.id)];
        const model = new Adw.ComboRow({
            title: _('Model'),
            model: Gtk.StringList.new([_('Automatic (recommended)'), ...GEMINI_MODELS.map(m => m.label)]),
        });
        const describeModel = () => {
            const working = settings.get_string('gemini-model-working');
            model.subtitle = working
                ? fmt(_('In use: {model}. If a model is not available for your key, the next one is used.'), {model: modelLabel(working)})
                : _('Tries 3.5 Flash-Lite, then 3.1 Flash-Lite, 3.8 Flash and 2.5 Flash-Lite, and remembers the first one that answers.');
        };
        model.selected = Math.max(0, ids.indexOf(settings.get_string('gemini-model')));
        this._scope.on('changed::gemini-model', () => {
            model.selected = Math.max(0, ids.indexOf(settings.get_string('gemini-model')));
        });
        model.connect('notify::selected', () => settings.set_string('gemini-model', ids[model.selected] ?? 'auto'));
        describeModel();
        this._scope.on('changed::gemini-model-working', describeModel);
        group.add(model);
        group.add(switchRow(settings, 'ai-translate', _('Translate headlines with AI'),
            _('Rewrites translated headlines the way a newsroom in your language would write them. One request for the top 10 and one for each country you open; each headline is translated only once.')));
        group.add(switchRow(settings, 'context-grounding', _('Google Search (paid)'),
            _('Off (default): the context relies on the headlines and summaries Globo Vivo already collected from several outlets, at no cost. On: Gemini also searches Google; on 3.x models this is billed separately and requires active billing. Without it, the extension notices the refusal and asks again without the search.')));
        return group;
    }

    // Verificação de verdade: pede uma resposta curta (generateContent). Conferir só a
    // lista de modelos não basta: a chave pode listar um modelo e mesmo assim receber
    // "404" ao usá-lo. Tenta os modelos em ordem e guarda o primeiro que responder.
    async _verifyKey(key, settings, cancellable) {
        if (!key) return {ok: false, title: _('No key saved'), subtitle: ''};
        const session = new Soup.Session({timeout: 20, user_agent: `GloboVivo/${this.metadata['version-name'] ?? '4'} (GNOME Shell extension)`});
        try {
            return await this._probeModels(session, key, settings, cancellable);
        } finally {
            session.abort();
        }
    }

    async _probeModels(session, key, settings, cancellable) {
        const post = async (url, body) => {
            const message = Soup.Message.new('POST', url);
            message.get_request_headers().append('x-goog-api-key', key);
            message.set_request_body_from_bytes('application/json', new GLib.Bytes(new TextEncoder().encode(JSON.stringify(body))));
            const bytes = await new Promise((resolve, reject) => session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable,
                (src, res) => { try { resolve(src.send_and_read_finish(res)); } catch (e) { reject(e); } }));
            return {status: message.status_code, text: new TextDecoder().decode(bytes.get_data() ?? new Uint8Array())};
        };
        const unavailable = [];
        for (const id of modelOrder(settings.get_string('gemini-model'))) {
            let res;
            try {
                let {url, body} = buildPingRequest(id);
                res = await post(url, body);
                // Modelo que não aceita o ajuste de raciocínio: tenta sem ele.
                if (res.status === 400 && parseGeminiError(400, res.text).kind === 'config') {
                    ({url, body} = buildPingRequest(id, false));
                    res = await post(url, body);
                }
            } catch (e) {
                return {ok: false, title: _('Could not verify'), subtitle: fmt(_('No answer from Google ({error}).'), {error: e.message})};
            }
            if (cancellable.is_cancelled()) return null;
            if (res.status === 200) {
                settings.set_string('gemini-model-working', id);
                const subtitle = unavailable.length
                    ? fmt(_('Working with {model} ({unavailable} not available for this key).'), {model: modelLabel(id), unavailable: unavailable.join(', ')})
                    : fmt(_('Working with {model}.'), {model: modelLabel(id)});
                return {ok: true, title: _('Valid key'), subtitle};
            }
            const kind = parseGeminiError(res.status, res.text).kind;
            if (kind === 'model') {
                unavailable.push(modelLabel(id));
                continue;
            }
            if (kind === 'rate')
                return {ok: true, title: _('Valid key, but at the usage limit'), subtitle: fmt(_('{model}: wait a few minutes before asking for contexts.'), {model: modelLabel(id)})};
            if (kind === 'key')
                return {ok: false, title: _('Key refused by Google'), subtitle: _('Check that you copied the whole key and that the Gemini API is enabled in the project.')};
            return {ok: false, title: _('Could not verify'), subtitle: fmt(_('Google answered with code {status}. Try again later.'), {status: res.status})};
        }
        return {ok: false, title: _('No model available for this key'),
            subtitle: fmt(_('Tested: {models}. Check the project in Google AI Studio.'), {models: unavailable.join(', ')})};
    }

    _favoritesPage(settings) {
        const page = new Adw.PreferencesPage({title: _('Favorites'), icon_name: 'starred-symbolic'});
        const countries = this._countries;
        const byCode = new Map(countries.map(c => [c.code, c]));

        const add = new Adw.PreferencesGroup({
            title: _('Add a country'),
            description: _('Favorites stand out on the globe and have the headline of the day in the top bar menu. On the globe, right-click a country to add or remove it.'),
        });
        page.add(add);
        const picker = new Adw.ComboRow({
            title: _('Country'),
            model: Gtk.StringList.new(countries.map(c => `${flag(c.code)}  ${c.name}`.trim())),
            enable_search: true,
            expression: Gtk.PropertyExpression.new(Gtk.StringObject, null, 'string'),
        });
        const addButton = new Gtk.Button({icon_name: 'list-add-symbolic', valign: Gtk.Align.CENTER,
            tooltip_text: _('Add to favorites'), css_classes: ['suggested-action']});
        addButton.update_property([Gtk.AccessibleProperty.LABEL], [addButton.tooltip_text]);
        addButton.connect('clicked', () => {
            const country = countries[picker.selected];
            if (!country) return;
            const list = settings.get_strv('favorites').filter(c => c !== country.code);
            list.push(country.code);
            settings.set_strv('favorites', list.slice(-40));
        });
        picker.add_suffix(addButton);
        add.add(picker);
        add.add(switchRow(settings, 'prefetch-favorites', _('Fetch favorite headlines automatically'),
            _('In the background, at the refresh interval. Paused on metered connections.')));

        const list = new Adw.PreferencesGroup({title: _('Your favorites')});
        page.add(list);
        const clearAll = new Gtk.Button({label: _('Remove all'), valign: Gtk.Align.CENTER, css_classes: ['flat']});
        clearAll.connect('clicked', () => settings.set_strv('favorites', []));
        list.set_header_suffix(clearAll);
        let rows = [];
        const rebuild = () => {
            for (const row of rows) list.remove(row);
            rows = [];
            const favorites = settings.get_strv('favorites').filter(c => byCode.has(c));
            clearAll.sensitive = favorites.length > 0;
            if (!favorites.length) {
                const empty = new Adw.ActionRow({use_markup: false, title: _('No favorites yet'), subtitle: _('Pick a country above or right-click it on the globe.')});
                list.add(empty);
                rows.push(empty);
                return;
            }
            favorites.forEach((code, index) => {
                const c = byCode.get(code);
                const row = new Adw.ActionRow({use_markup: false, title: `${flag(code)}  ${c.name}`.trim(), subtitle: code});
                const move = (delta) => {
                    const arr = settings.get_strv('favorites').filter(x => byCode.has(x));
                    const i = arr.indexOf(code), j = i + delta;
                    if (i < 0 || j < 0 || j >= arr.length) return;
                    [arr[i], arr[j]] = [arr[j], arr[i]];
                    settings.set_strv('favorites', arr);
                };
                const up = new Gtk.Button({icon_name: 'go-up-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'],
                    tooltip_text: _('Move up'), sensitive: index > 0});
                up.update_property([Gtk.AccessibleProperty.LABEL], [up.tooltip_text]);
                up.connect('clicked', () => move(-1));
                const down = new Gtk.Button({icon_name: 'go-down-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'],
                    tooltip_text: _('Move down'), sensitive: index < favorites.length - 1});
                down.update_property([Gtk.AccessibleProperty.LABEL], [down.tooltip_text]);
                down.connect('clicked', () => move(1));
                const remove = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER,
                    css_classes: ['flat'], tooltip_text: _('Remove')});
                remove.update_property([Gtk.AccessibleProperty.LABEL], [remove.tooltip_text]);
                remove.connect('clicked', () => settings.set_strv('favorites',
                    settings.get_strv('favorites').filter(x => x !== code)));
                row.add_suffix(up);
                row.add_suffix(down);
                row.add_suffix(remove);
                list.add(row);
                rows.push(row);
            });
        };
        rebuild();
        this._scope.on('changed::favorites', rebuild);
        return page;
    }
}
