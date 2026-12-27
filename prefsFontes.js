// Preferências → Fontes: profundidade da análise, fontes do mundo e da imprensa de cada
// país (liga/desliga), suas fontes (feeds RSS) e um teste de todas as fontes.
// Roda no processo das preferências (GTK 4 + libadwaita), não no Shell.
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Soup from 'gi://Soup?version=3.0';
import {decodeBody, parseFeed, cleanText} from './rssParser.js';
import {MAX_CUSTOM, WORLD_SOURCES, REGIONS, NATIONAL_PRESS, DEPTHS, pressId, parseCustomSources,
    customId, validFeedUrl, worldSources} from './fontes.js';
import {buildPlan, nameFor} from './sources.js';
import {_, ngettext, fmt, intlLocale} from './i18n.js';
import {currentLang} from './locale.js';

const DEPTH_KEYS = ['quick', 'balanced', 'thorough'];
const tierNote = tier => ({1: '', 2: _('Used in the balanced and thorough analysis.'), 3: _('Only in the thorough analysis.')})[tier] ?? '';
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) GloboVivoGNOME/4 (preferences)';

function flag(code) {
    if (!/^[A-Z]{2}$/.test(code)) return '';
    return String.fromCodePoint(...[...code].map(ch => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

function kindOf(source) {
    if (source.id.startsWith('g-')) return _('Google News edition (editorial selection of the country).');
    if (source.alt) return _('The newsroom’s own RSS; if it fails, the same newsroom through Google search.');
    return _('Through Google News search (the newsroom’s site).');
}

function ago(ms) {
    const minutes = Math.round((Date.now() - ms) / 60000);
    if (minutes < 60) return fmt(_('{n} min'), {n: Math.max(1, minutes)});
    if (minutes < 48 * 60) return fmt(_('{n} h'), {n: Math.round(minutes / 60)});
    const days = Math.round(minutes / 1440);
    return fmt(ngettext('{n} day', '{n} days', days), {n: days});
}

// ---------- rede (só para testar fontes) ----------
class Tester {
    constructor() {
        this.session = new Soup.Session({timeout: 15, user_agent: USER_AGENT, max_conns_per_host: 2, max_conns: 8});
        this.cancellable = new Gio.Cancellable();
        this._google = Promise.resolve();
    }

    // Google Notícias: um pedido a cada 350 ms, para não ser limitado durante o teste.
    async _turn(url) {
        if (!/^https:\/\/news\.google\.com\//.test(url)) return;
        const slot = this._google.then(() => new Promise(resolve => {
            if (this.cancellable.is_cancelled()) return resolve();
            this._resume = resolve;
            this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 350, () => {
                this._timer = 0;
                this._resume = null;
                resolve();
                return GLib.SOURCE_REMOVE;
            });
        }));
        this._google = slot;
        await slot;
    }

    async get(url) {
        await this._turn(url);
        if (this.cancellable.is_cancelled()) throw new Error(_('cancelled'));
        const message = Soup.Message.new('GET', url);
        if (!message) throw new Error(_('invalid address'));
        const bytes = await new Promise((resolve, reject) => this.session.send_and_read_async(message, GLib.PRIORITY_DEFAULT,
            this.cancellable, (s, res) => { try { resolve(s.send_and_read_finish(res)); } catch (e) { reject(e); } }));
        const status = message.status_code;
        if (status !== 200) throw new Error(`HTTP ${status}`);
        const data = bytes.get_data();
        if (data && data.length > 2 * 1024 * 1024) throw new Error(_('response too large'));
        return decodeBody(data ?? new Uint8Array(), message.get_response_headers().get_one('Content-Type') ?? '');
    }

    // {ok, count, fresh, newest, title, message}
    async check(url) {
        try {
            const text = await this.get(url);
            const items = parseFeed(text, 100);
            const dates = items.map(i => i.date).filter(Boolean);
            const newest = dates.length ? Math.max(...dates) : 0;
            const fresh = items.filter(i => i.date && Date.now() - i.date < 24 * 3600000).length;
            const title = cleanText((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1] ?? '').replace(/<!\[CDATA\[|\]\]>/g, ''), 60);
            if (!items.length) return {ok: false, count: 0, title, message: _('it answered, but it is not a news feed')};
            let message;
            if (fresh) message = fmt(ngettext('{n} story from the last 24 h, the newest {age} ago', '{n} stories from the last 24 h, the newest {age} ago', fresh), {n: fresh, age: ago(newest)});
            else if (newest) message = fmt(ngettext('{n} story, none from the last 24 h (the newest {age} ago)', '{n} stories, none from the last 24 h (the newest {age} ago)', items.length), {n: items.length, age: ago(newest)});
            else message = fmt(ngettext('{n} story, none from the last 24 h', '{n} stories, none from the last 24 h', items.length), {n: items.length});
            return {ok: fresh > 0, count: items.length, fresh, newest, title, message};
        } catch (e) {
            return {ok: false, count: 0, message: fmt(_('failed: {error}'), {error: e.message.replace(/^.*?: /, '')})};
        }
    }

    stop() {
        this.cancellable.cancel();
        this.session.abort();
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
        this._resume?.();
        this._resume = null;
    }
}

export function sourcesPage(settings, allCountries, scope) {
    const page = new Adw.PreferencesPage({title: _('Sources'), icon_name: 'network-workgroup-symbolic'});
    const lang = currentLang(settings);
    const disabled = () => new Set(settings.get_strv('disabled-sources'));
    const setEnabled = (id, on) => {
        const set = disabled();
        if (set.has(id) === !on) return;
        if (on) set.delete(id);
        else set.add(id);
        settings.set_strv('disabled-sources', [...set].sort());
    };
    const rowsById = new Map();

    // ---------- profundidade ----------
    const how = new Adw.PreferencesGroup({
        title: _('How headlines are chosen'),
        description: _('Each story is grouped across the sources. The winner is the one featured by the most different outlets, from the most places, while fresh; sports, entertainment and service stories lose points. More sources make the choice more reliable, but checking takes a little longer.'),
    });
    page.add(how);
    const depth = new Adw.ComboRow({
        title: _('Depth of the analysis'),
        model: Gtk.StringList.new(DEPTH_KEYS.map(k => _(DEPTHS[k].label))),
    });
    const describeDepth = () => {
        const key = DEPTH_KEYS[depth.selected] ?? 'balanced';
        const n = worldSources({depth: key, disabled: disabled()}).length;
        depth.subtitle = fmt({
            quick: _('World: {n} sources. Countries: only the main sources (Google editions and national press). The fastest and lightest.'),
            balanced: _('World: {n} sources. Countries: the main ones and, when there is no consensus, Google, Bing and GDELT searches.'),
            thorough: _('World: {n} sources. Countries: every source, always, at the same time. The most reliable and the slowest.'),
        }[key], {n});
    };
    depth.selected = Math.max(0, DEPTH_KEYS.indexOf(settings.get_string('analysis-depth')));
    depth.connect('notify::selected', () => {
        settings.set_string('analysis-depth', DEPTH_KEYS[depth.selected] ?? 'balanced');
        describeDepth();
    });
    describeDepth();
    scope.on('changed::analysis-depth', () => {
        depth.selected = Math.max(0, DEPTH_KEYS.indexOf(settings.get_string('analysis-depth')));
    });
    const switches = new Map();
    scope.on('changed::disabled-sources', () => {
        const off = disabled();
        for (const [id, row] of switches) row.active = !off.has(id);
        describeDepth();
    });
    how.add(depth);

    // ---------- fontes gerais ----------
    const general = new Adw.PreferencesGroup({title: _('General searches'), description: _('Used for the headline of each country.')});
    page.add(general);
    const google = new Adw.ActionRow({use_markup: false, title: _('Google News'), subtitle: _('Always on: national editions, the National section and searches.')});
    google.add_prefix(new Gtk.Image({icon_name: 'network-wireless-symbolic'}));
    general.add(google);
    for (const [key, title, subtitle] of [
        ['source-bing', _('Bing News'), _('Search in the country’s own market and in your language.')],
        ['source-gdelt', 'GDELT', _('Articles published by outlets based in the country. Useful for small countries.')],
    ]) {
        const row = new Adw.SwitchRow({use_markup: false, title, subtitle});
        settings.bind(key, row, 'active', 0);
        general.add(row);
    }

    // ---------- mundo ----------
    const world = new Adw.PreferencesGroup({
        title: _('World headlines'),
        description: fmt(_('{n} sources in English, from {regions} regions. Sources from the same region count less and less (the 2nd one is worth 60% of the 1st): many sources from a single place do not decide the top 10.'),
            {n: WORLD_SOURCES.length, regions: REGIONS.length}),
    });
    page.add(world);
    for (const region of REGIONS) {
        const list = WORLD_SOURCES.filter(s => s.region === region);
        const expander = new Adw.ExpanderRow({use_markup: false, title: _(region)});
        const count = () => {
            const off = disabled();
            expander.subtitle = fmt(_('{on} of {total} on'), {on: list.filter(s => !off.has(s.id)).length, total: list.length});
        };
        for (const source of list) {
            const row = new Adw.SwitchRow({use_markup: false, title: source.name, subtitle: [kindOf(source), tierNote(source.tier)].filter(Boolean).join(' ')});
            switches.set(source.id, row);
            row.active = !disabled().has(source.id);
            row.connect('notify::active', () => {
                setEnabled(source.id, row.active);
                count();
            });
            rowsById.set(source.id, {row, base: row.subtitle});
            expander.add_row(row);
        }
        count();
        world.add(expander);
    }

    // ---------- imprensa de cada país ----------
    const press = new Adw.PreferencesGroup({
        title: _('Press of each country'),
        description: fmt(_('The main outlets of {n} countries, checked together in a single Google News search. When several of them run the same story, it rises in the choice of the country’s headline.'),
            {n: Object.keys(NATIONAL_PRESS).length}),
    });
    page.add(press);
    const locale = intlLocale(lang);
    const countries = new Map(allCountries.map(c => [c.c, c]));
    const names = new Map([...countries].map(([c, v]) => [c, nameFor(v, lang)]));
    const codes = Object.keys(NATIONAL_PRESS).sort((a, b) => (names.get(a) ?? a).localeCompare(names.get(b) ?? b, locale));
    for (const cc of codes) {
        const outlets = NATIONAL_PRESS[cc];
        const expander = new Adw.ExpanderRow({use_markup: false, title: `${flag(cc)}  ${names.get(cc) ?? cc}`});
        const count = () => {
            const off = disabled();
            const on = outlets.filter(([d]) => !off.has(pressId(cc, d)));
            expander.subtitle = on.length ? on.map(([, n]) => n).join(', ') : _('No outlet on');
        };
        for (const [domain, name] of outlets) {
            const row = new Adw.SwitchRow({use_markup: false, title: name, subtitle: domain});
            switches.set(pressId(cc, domain), row);
            row.active = !disabled().has(pressId(cc, domain));
            row.connect('notify::active', () => {
                setEnabled(pressId(cc, domain), row.active);
                count();
            });
            expander.add_row(row);
        }
        count();
        rowsById.set(`press:${cc}`, {row: expander, base: null, count});
        press.add(expander);
    }

    // ---------- suas fontes ----------
    page.add(customGroup(settings, names, locale, scope));

    // ---------- teste ----------
    page.add(testGroup(settings, rowsById, countries, lang, scope));
    return page;
}

function customGroup(settings, names, locale, scope) {
    const group = new Adw.PreferencesGroup({
        title: _('Your sources'),
        description: _('Add the RSS or Atom feed of a newspaper you follow. For a country, it takes part in choosing that country’s headline; for the world, it votes in the top 10 (preferably a feed in English, the language used to compare the world headlines).'),
    });
    const url = new Adw.EntryRow({title: _('Feed address (https://…)')});
    const name = new Adw.EntryRow({title: _('Name (optional)')});
    const targets = [['@mundo', `🌐  ${_('World headlines')}`],
        ...[...names].filter(([c]) => c !== 'AQ').sort((a, b) => a[1].localeCompare(b[1], locale)).map(([c, n]) => [c, `${flag(c)}  ${n}`])];
    const target = new Adw.ComboRow({
        title: _('For'),
        model: Gtk.StringList.new(targets.map(t => t[1])),
        enable_search: true,
        expression: Gtk.PropertyExpression.new(Gtk.StringObject, null, 'string'),
    });
    const status = new Adw.ActionRow({use_markup: false, title: _('The feed is tested before it is added.'), visible: true});
    const add = new Gtk.Button({label: _('Test and add'), valign: Gtk.Align.CENTER, css_classes: ['suggested-action']});
    status.add_suffix(add);
    group.add(url);
    group.add(name);
    group.add(target);
    group.add(status);

    let rows = [];
    const read = () => parseCustomSources(settings.get_string('custom-sources'));
    const save = list => settings.set_string('custom-sources',
        JSON.stringify(list.map(({url: u, name: n, country}) => ({url: u, name: n, country}))));
    const rebuild = () => {
        for (const r of rows) group.remove(r);
        rows = [];
        for (const source of read()) {
            const where = source.country === '@mundo' ? _('World headlines') : names.get(source.country) ?? source.country;
            const row = new Adw.ActionRow({use_markup: false, title: source.name, subtitle: `${where}, ${source.url}`, subtitle_lines: 2});
            const remove = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'],
                tooltip_text: _('Remove this source')});
            remove.update_property([Gtk.AccessibleProperty.LABEL], [remove.tooltip_text]);
            remove.connect('clicked', () => save(read().filter(s => !(s.id === source.id && s.country === source.country))));
            row.add_suffix(remove);
            group.add(row);
            rows.push(row);
        }
    };
    rebuild();
    scope.on('changed::custom-sources', rebuild);

    let tester = null;
    const full = () => {
        if (read().length < MAX_CUSTOM) return false;
        status.title = `${MAX_CUSTOM}/${MAX_CUSTOM}`;
        return true;
    };
    add.connect('clicked', async () => {
        if (full()) return;
        const address = url.text.trim();
        if (!validFeedUrl(address)) {
            status.title = _('Use a full address starting with https://');
            return;
        }
        const country = targets[target.selected]?.[0] ?? '@mundo';
        if (read().some(s => s.id === customId(address) && s.country === country)) {
            status.title = _('This source is already on the list.');
            return;
        }
        add.sensitive = false;
        status.title = _('Testing the feed…');
        tester ??= new Tester();
        const result = await tester.check(address);
        if (tester.cancellable.is_cancelled()) return;
        add.sensitive = true;
        if (full()) return;
        if (!result.count) {
            status.title = fmt(_('Not added: {reason}.'), {reason: result.message});
            return;
        }
        save([...read(), {url: address, name: name.text.trim() || result.title || '', country}]);
        status.title = fmt(_('Added: {result}.'), {result: result.message});
        url.text = '';
        name.text = '';
    });
    scope.onDispose(() => tester?.stop());
    return group;
}

// Testa as fontes ligadas do mundo, a imprensa dos favoritos e as suas fontes. Os
// resultados aparecem nas próprias linhas (subtítulo) e num resumo.
function testGroup(settings, rowsById, countries, lang, scope) {
    const group = new Adw.PreferencesGroup({
        title: _('Diagnostics'),
        description: _('Checks whether each source is answering, with news from today. In the extension, a source that fails 3 times in a row is paused for a few hours (newsrooms with RSS switch to Google search).'),
    });
    const summary = new Adw.ActionRow({use_markup: false, title: _('Test the sources'), subtitle: _('World headlines that are on, the press of your favorites and your sources.'),
        subtitle_lines: 6});
    const run = new Gtk.Button({label: _('Test now'), valign: Gtk.Align.CENTER});
    summary.add_suffix(run);
    group.add(summary);
    let tester = null;
    scope.onDispose(() => tester?.stop());
    run.connect('clicked', async () => {
        run.sensitive = false;
        tester?.stop();
        tester = new Tester();
        const off = new Set(settings.get_strv('disabled-sources'));
        const jobs = [];
        for (const source of WORLD_SOURCES.filter(s => !off.has(s.id))) {
            jobs.push({label: source.name, id: source.id, run: async t => {
                const direct = await t.check(source.url);
                if (direct.ok || !source.alt) return direct;
                const alt = await t.check(source.alt);
                return {...alt, message: fmt(_('own RSS {direct}; through Google search: {alt}'), {direct: direct.message, alt: alt.message}), warn: alt.ok};
            }});
        }
        // A mesma busca que a extensão faz para a imprensa de cada país favorito.
        for (const cc of settings.get_strv('favorites').filter(c => NATIONAL_PRESS[c] && countries.has(c))) {
            const stage = buildPlan(countries.get(cc), {lang, disabled: off}).find(st => st.id === 'press');
            if (!stage) continue;
            const country = countries.get(cc);
            jobs.push({label: fmt(_('Press: {country}'), {country: nameFor(country, lang)}), id: `press:${cc}`, run: t => t.check(stage.url)});
        }
        for (const source of parseCustomSources(settings.get_string('custom-sources')))
            jobs.push({label: source.name, id: null, run: t => t.check(source.url)});
        let done = 0;
        const problems = [], warnings = [];
        summary.subtitle = fmt(ngettext('Testing {n} source…', 'Testing {n} sources…', jobs.length), {n: jobs.length});
        const worker = async () => {
            while (jobs.length && !tester.cancellable.is_cancelled()) {
                const job = jobs.shift();
                const result = await job.run(tester);
                if (tester.cancellable.is_cancelled()) return;
                done++;
                if (!result.ok) problems.push(`${job.label} (${result.message})`);
                else if (result.warn) warnings.push(job.label);
                const target = job.id ? rowsById.get(job.id) : null;
                if (target?.base !== undefined && target.base !== null) {
                    target.row.subtitle = fmt(result.ok ? (result.warn ? _('Using the fallback: {result}.') : _('Answered: {result}.')) : _('Problem: {result}.'),
                        {result: result.message});
                } else if (target) {
                    target.row.subtitle = fmt(result.ok ? _('Answered: {result}.') : _('Problem: {result}.'), {result: result.message});
                }
                summary.subtitle = fmt(ngettext('{n} source tested…', '{n} sources tested…', done), {n: done});
            }
        };
        const total = jobs.length;
        await Promise.all(Array.from({length: 6}, worker));
        if (tester.cancellable.is_cancelled()) return;
        run.sensitive = true;
        run.label = _('Test again');
        summary.title = problems.length
            ? fmt(_('{ok} of {total} sources answering'), {ok: total - problems.length, total})
            : fmt(ngettext('{n} source answering', 'All {n} sources answering', total), {n: total});
        summary.subtitle = [
            warnings.length ? fmt(_('Through the fallback (Google search): {sources}.'), {sources: warnings.join(', ')}) : '',
            problems.length ? fmt(_('With problems: {sources}.'), {sources: problems.join('; ')}) : _('No problems found.'),
        ].filter(Boolean).join('\n');
    });
    return group;
}
