// Tempo no globo (Open-Meteo). Módulo puro: grade de pontos, endereços, leitura das
// respostas e descrições (traduzidas pelo gettext). A rede fica em news.js; o desenho, em painter.js.
//
// Open-Meteo: API aberta, sem chave, com dados dos serviços meteorológicos nacionais
// (ECMWF, NOAA, DWD e outros). Gratuita para uso não comercial: até 10.000 chamadas por
// dia. O Globo Vivo pede ~400 pontos a cada 3 horas (mais até ~550 nas amostras finas dos
// eventos), e só com o globo visível; em conexão tarifada, a cada 6 horas.

import {_, N_, fmt, ngettext} from './i18n.js';

export const WEATHER_API = 'https://api.open-meteo.com/v1/forecast';
export const WEATHER_TTL = 3 * 3600 * 1000;      // grade do globo
export const POINT_TTL = 3600 * 1000;            // tempo do país aberto no cartão
export const GRID_STEP = 10;                     // graus

// Grade quase uniforme sobre a esfera: linhas a cada 10° de latitude (de -70 a 70) e, em
// cada linha, colunas proporcionais ao cosseno (menos pontos perto dos polos).
export function weatherGrid(step = GRID_STEP) {
    const points = [];
    let row = 0;
    for (let lat = -70; lat <= 70; lat += step, row++) {
        const cols = Math.max(6, Math.round(360 / step * Math.cos(lat * Math.PI / 180)));
        const offset = row % 2 ? 180 / cols : 0; // linhas alternadas, como tijolos
        for (let i = 0; i < cols; i++) {
            const lon = ((i * 360 / cols + offset + 180) % 360) - 180;
            points.push({lat, lon: Math.round(lon * 10) / 10});
        }
    }
    return points;
}

export function chunks(list, size = 100) {
    const out = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
}

// Um pedido para vários pontos (latitudes e longitudes separadas por vírgula).
export function gridURL(points) {
    const lat = points.map(p => p.lat.toFixed(1)).join(','), lon = points.map(p => p.lon.toFixed(1)).join(',');
    return `${WEATHER_API}?latitude=${lat}&longitude=${lon}` +
        `&current=${GRID_VARS}&timezone=GMT`;
}

// Variáveis da grade. Os sinais de eventos extremos (rajadas, pressão, energia convectiva)
// vêm no mesmo pedido: até 10 variáveis, cada pedido conta como uma chamada só.
const GRID_VARS = 'cloud_cover,precipitation,weather_code,temperature_2m,wind_speed_10m,wind_gusts_10m,pressure_msl,cape';

function num(v, fallback) {
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

// Resposta: lista de estruturas (vários pontos) ou uma só (um ponto).
export function parseGrid(text, points) {
    const json = JSON.parse(text);
    const list = Array.isArray(json) ? json : [json];
    if (list.length !== points.length) throw new Error(`resposta com ${list.length} pontos, esperados ${points.length}`);
    return list.map((entry, i) => {
        const c = entry?.current ?? {};
        if (![c.cloud_cover, c.precipitation, c.weather_code, c.temperature_2m, c.wind_speed_10m,
            c.wind_gusts_10m, c.pressure_msl, c.cape].some(Number.isFinite))
            throw new Error('Open-Meteo: missing measurements');
        return {
            lat: points[i].lat, lon: points[i].lon,
            cloud: num(c.cloud_cover, 0), precip: num(c.precipitation, 0), code: num(c.weather_code, 0),
            temp: num(c.temperature_2m, null), wind: num(c.wind_speed_10m, null), gust: num(c.wind_gusts_10m, null),
            pressure: num(c.pressure_msl, null), cape: num(c.cape, null),
        };
    });
}

// ======================================================================
// Eventos extremos, a partir das condições de agora (Open-Meteo não tem um feed de
// alertas): os mesmos sinais que os meteorologistas olham, com limites conservadores.
// ======================================================================
// Ciclones tropicais têm ~500 km, menos que o espaço entre pontos da grade (10°). Por isso,
// onde a grade mostra pressão anormalmente baixa nos trópicos, uma amostra fina (5×5
// pontos a cada 2°) localiza o centro e mede a força. Só para os casos suspeitos (até 6).
export const MAX_HOTSPOTS = 6;

export const EVENT_TYPES = {
    cyclone: {rank: 9}, tropical: {rank: 7}, severe: {rank: 6}, wind: {rank: 5},
    blizzard: {rank: 5}, rain: {rank: 4}, heat: {rank: 4}, cold: {rank: 3}, storm: {rank: 2},
};

// Limites de cada evento (os mesmos na grade e na amostra fina). Unidades métricas.
export const LIMITS = {
    cycloneWind: 100, cyclonePressure: 985, tropicalWind: 55, tropicalPressure: 1003,
    severeCape: 2500, windGust: 90, blizzardGust: 60, rain: 8, heat: 40, cold: -35,
};

// Nome do ciclone tropical conforme a bacia: furacão (Atlântico, Pacífico Nordeste e
// Central), tufão (Pacífico Noroeste) ou ciclone (Índico e Pacífico Sul).
export function cycloneBasin(lat, lon) {
    if (lat > 0 && lon < -20) return 'hurricane';
    if (lat > 0 && lon >= 100 && lon <= 180) return 'typhoon';
    return 'cyclone';
}

export function cycloneName(lat, lon) {
    return {hurricane: _('Hurricane'), typhoon: _('Typhoon'), cyclone: _('Cyclone')}[cycloneBasin(lat, lon)];
}

function median(values) {
    const v = values.filter(x => x !== null).sort((a, b) => a - b);
    return v.length ? v[Math.floor(v.length / 2)] : null;
}

// Pontos da grade com sinais de ciclone tropical: pressão bem abaixo da mediana da
// mesma latitude, entre 5° e 40°, com nuvens ou vento forte.
export function cycloneHotspots(points, max = MAX_HOTSPOTS) {
    const byLat = new Map();
    for (const p of points) {
        if (!byLat.has(p.lat)) byLat.set(p.lat, []);
        byLat.get(p.lat).push(p.pressure);
    }
    const ref = new Map([...byLat].map(([lat, list]) => [lat, median(list)]));
    const out = [];
    for (const p of points) {
        const a = Math.abs(p.lat);
        if (a < 5 || a > 40 || p.pressure === null || ref.get(p.lat) === null) continue;
        const deficit = ref.get(p.lat) - p.pressure;
        if (deficit >= 5 || (deficit >= 3 && (p.gust ?? 0) >= 60) || (p.pressure <= 1000 && (p.cloud ?? 0) >= 60))
            out.push({lat: p.lat, lon: p.lon, deficit});
    }
    return out.sort((a, b) => b.deficit - a.deficit).slice(0, max);
}

// Amostra fina em volta de um ponto suspeito.
export function refineGrid(center, step = 2, size = 5) {
    const half = (size - 1) / 2, out = [], seen = new Set();
    for (let i = -half; i <= half; i++) {
        for (let j = -half; j <= half; j++) {
            const lat = Math.max(-85, Math.min(85, center.lat + i * step));
            const lon = (((center.lon + j * step) + 540) % 360) - 180;
            const key = `${lat.toFixed(1)}|${lon.toFixed(1)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({lat, lon: Math.round(lon * 10) / 10});
        }
    }
    return out;
}

export function refineURL(points) {
    const lat = points.map(p => p.lat.toFixed(1)).join(','), lon = points.map(p => p.lon.toFixed(1)).join(',');
    return `${WEATHER_API}?latitude=${lat}&longitude=${lon}&current=pressure_msl,wind_speed_10m,wind_gusts_10m&timezone=GMT`;
}

export function parseRefine(text, points) {
    const json = JSON.parse(text);
    const list = Array.isArray(json) ? json : [json];
    if (list.length !== points.length) throw new Error(`resposta com ${list.length} pontos, esperados ${points.length}`);
    return list.map((entry, i) => ({...points[i], pressure: num(entry?.current?.pressure_msl, null),
        wind: num(entry?.current?.wind_speed_10m, null), gust: num(entry?.current?.wind_gusts_10m, null)}));
}

// Classifica a amostra fina. Os modelos globais suavizam os ciclones (a força real
// costuma ser maior), então os limites são um pouco abaixo dos oficiais: ciclone
// tropical com vento ≥ 100 km/h ou pressão ≤ 985 hPa; tempestade tropical com vento
// ≥ 55 km/h e pressão ≤ 1003 hPa.
export function classifyCyclone(samples) {
    const valid = samples.filter(s => s.pressure !== null);
    if (!valid.length) return null;
    const center = valid.reduce((a, b) => (b.pressure < a.pressure ? b : a));
    const wind = Math.max(0, ...samples.map(s => s.wind ?? 0));
    const gust = Math.max(0, ...samples.map(s => s.gust ?? 0));
    let type = null;
    if (wind >= LIMITS.cycloneWind || center.pressure <= LIMITS.cyclonePressure) type = 'cyclone';
    else if (wind >= LIMITS.tropicalWind && center.pressure <= LIMITS.tropicalPressure) type = 'tropical';
    if (!type) return null;
    return {type, lat: center.lat, lon: center.lon, pressure: Math.round(center.pressure), wind: Math.round(wind),
        gust: Math.round(gust), intensity: (1015 - center.pressure) + wind / 4, refined: true};
}

// Eventos visíveis direto na grade.
export function gridEvents(points) {
    return points.flatMap(p => eventsAt(p));
}

// Eventos num ponto (da grade ou da amostra fina). Trovoada comum (código 95 sem
// granizo e sem energia convectiva alta) também vira ícone, com legenda própria.
export function eventsAt(p) {
    const out = [];
    const snow = (p.code >= 71 && p.code <= 77) || p.code === 85 || p.code === 86;
    const gust = p.gust ?? 0, cape = p.cape ?? 0;
    if (p.code === 96 || p.code === 99 || (p.code === 95 && cape >= LIMITS.severeCape))
        out.push({type: 'severe', lat: p.lat, lon: p.lon, cape: Math.round(cape), gust: Math.round(gust), hail: p.code !== 95,
            intensity: cape / 500 + gust / 30 + (p.code !== 95 ? 2 : 0)});
    else if (p.code === 95)
        out.push({type: 'storm', lat: p.lat, lon: p.lon, gust: Math.round(gust), cape: Math.round(cape),
            intensity: cape / 500 + gust / 40 + (p.precip ?? 0) / 4});
    if (snow && gust >= LIMITS.blizzardGust)
        out.push({type: 'blizzard', lat: p.lat, lon: p.lon, gust: Math.round(gust), intensity: gust / 20});
    else if (gust >= LIMITS.windGust)
        out.push({type: 'wind', lat: p.lat, lon: p.lon, gust: Math.round(gust), intensity: gust / 25});
    if ((p.precip ?? 0) >= LIMITS.rain && !snow)
        out.push({type: 'rain', lat: p.lat, lon: p.lon, precip: Math.round(p.precip * 10) / 10, intensity: p.precip / 3});
    if (p.temp !== null && p.temp !== undefined && p.temp >= LIMITS.heat)
        out.push({type: 'heat', lat: p.lat, lon: p.lon, temp: Math.round(p.temp), intensity: p.temp - 35});
    else if (p.temp !== null && p.temp !== undefined && p.temp <= LIMITS.cold)
        out.push({type: 'cold', lat: p.lat, lon: p.lon, temp: Math.round(p.temp), intensity: -30 - p.temp});
    return out;
}

// ---------- posição exata ----------
// A grade tem 10° (~1.100 km): um evento detectado nela pode estar a centenas de km do
// ponto. Para os eventos que aparecem no globo, uma amostra fina em volta (5×5 pontos a
// cada 2,2°, cobrindo a célula da grade) mede onde ele de fato está: o ícone vai para o
// ponto mais intenso, e a área atingida é a dos pontos que passam do limite.
export const MAX_LOCATE = 12;
export const LOCATE_STEP = 2.2;

export function locateGrid(event) {
    return refineGrid(event, LOCATE_STEP, 5);
}

const LOCATE_VARS = 'weather_code,precipitation,temperature_2m,wind_gusts_10m,cape';

export function locateURL(points) {
    const lat = points.map(p => p.lat.toFixed(1)).join(','), lon = points.map(p => p.lon.toFixed(1)).join(',');
    return `${WEATHER_API}?latitude=${lat}&longitude=${lon}&current=${LOCATE_VARS}&timezone=GMT`;
}

export function parseLocate(text, points) {
    const json = JSON.parse(text);
    const list = Array.isArray(json) ? json : [json];
    if (list.length !== points.length) throw new Error(`resposta com ${list.length} pontos, esperados ${points.length}`);
    return list.map((entry, i) => {
        const c = entry?.current ?? {};
        if (![c.cloud_cover, c.precipitation, c.weather_code, c.temperature_2m, c.wind_speed_10m,
            c.wind_gusts_10m, c.pressure_msl, c.cape].some(Number.isFinite))
            throw new Error('Open-Meteo: missing measurements');
        return {...points[i], code: num(c.weather_code, 0), precip: num(c.precipitation, 0), temp: num(c.temperature_2m, null),
            gust: num(c.wind_gusts_10m, null), cape: num(c.cape, null)};
    });
}

// Quais eventos ganham a amostra fina: os mais importantes, até MAX_LOCATE (os ciclones
// já têm a sua). O resto fica na posição da grade, marcado como aproximado.
export function locateTargets(events, max = MAX_LOCATE) {
    return events.filter(e => !e.refined).slice(0, max);
}

// Reposiciona um evento pela amostra fina. Sem nenhum ponto que passe do limite (o
// evento mudou entre os pedidos), fica na grade, aproximado.
export function locateEvent(event, samples) {
    const hits = samples.map(s => eventsAt(s).find(e => e.type === event.type ||
        (event.type === 'severe' && e.type === 'storm') || (event.type === 'storm' && e.type === 'severe'))).filter(Boolean);
    // Trovoada que, de perto, tem granizo ou energia convectiva alta passa a severa.
    const severe = hits.filter(e => e.type === 'severe');
    const same = hits.filter(e => e.type === event.type);
    const pool = event.type === 'storm' && severe.length ? severe : same.length ? same : hits;
    if (!pool.length) return {...event, approx: true};
    const best = pool.reduce((a, b) => (b.intensity > a.intensity ? b : a));
    // Área atingida: até onde vão os pontos acima do limite, a partir do mais intenso.
    const extent = Math.max(...pool.map(e => arc(e, best)));
    const {lat, lon, ...values} = best;
    return {...event, ...values, type: best.type, lat, lon, radius: Math.round(Math.max(1.2, extent + LOCATE_STEP / 2) * 10) / 10,
        located: true, approx: false};
}

// Ciclones: depois da 1ª amostra (2°), uma 2ª bem fina (0,6°) em volta do centro achado.
export const CYCLONE_FINE_STEP = .6;

export function cycloneFineGrid(cyclone) {
    return refineGrid(cyclone, CYCLONE_FINE_STEP, 5);
}

export function refineCyclone(cyclone, samples) {
    const valid = samples.filter(s => s.pressure !== null);
    if (!valid.length) return cyclone;
    const center = valid.reduce((a, b) => (b.pressure < a.pressure ? b : a));
    if (center.pressure > cyclone.pressure + 2) return cyclone; // amostra estranha: fica a anterior
    return {...cyclone, lat: center.lat, lon: center.lon, pressure: Math.round(Math.min(cyclone.pressure, center.pressure)),
        wind: Math.max(cyclone.wind, Math.round(Math.max(0, ...samples.map(s => s.wind ?? 0)))),
        gust: Math.max(cyclone.gust, Math.round(Math.max(0, ...samples.map(s => s.gust ?? 0)))), located: true, radius: 2.5};
}

function arc(a, b) {
    const r = Math.PI / 180;
    const c = Math.sin(a.lat * r) * Math.sin(b.lat * r) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.cos((a.lon - b.lon) * r);
    return Math.acos(Math.max(-1, Math.min(1, c))) / r;
}

// Junta eventos do mesmo tipo a menos de 12° (fica o mais intenso), ciclones primeiro
// (uma ventania perto de um ciclone é o próprio ciclone), e limita a lista aos 24 mais fortes.
export function mergeEvents(events, max = 24, radius = 12) {
    const sorted = [...events].sort((a, b) => EVENT_TYPES[b.type].rank - EVENT_TYPES[a.type].rank || b.intensity - a.intensity);
    const kept = [];
    for (const e of sorted) {
        const cyclonic = e.type === 'cyclone' || e.type === 'tropical';
        // Trovoada comum perto de tempestade severa (ou de ciclone) é a mesma área.
        if (kept.some(k => arc(k, e) < radius && (k.type === e.type ||
            ((k.type === 'cyclone' || k.type === 'tropical') && (cyclonic || ['wind', 'rain', 'storm', 'severe'].includes(e.type))) ||
            (k.type === 'severe' && e.type === 'storm')))) continue;
        kept.push(e);
        if (kept.length >= max) break;
    }
    return kept;
}

// Texto curto (dica ao passar o mouse e alerta no cartão).
export function eventLabel(e, units = 'metric') {
    const v = {
        wind: e.wind !== undefined ? speed(e.wind, units) : '', gust: e.gust !== undefined ? speed(e.gust, units) : '',
        pressure: e.pressure, rate: e.precip !== undefined ? rainRate(e.precip, units) : '',
        temperature: e.temp !== undefined ? temperature(e.temp, units) : '',
    };
    switch (e.type) {
    case 'cyclone': return fmt(_('{name}: winds of {wind}, gusts of {gust}, pressure {pressure} hPa'), {...v, name: cycloneName(e.lat, e.lon)});
    case 'tropical': return fmt(_('Tropical storm: winds of {wind}, pressure {pressure} hPa'), v);
    case 'severe': return e.hail ? _('Severe thunderstorms with hail: very unstable atmosphere, risk of strong gusts and tornadoes')
        : _('Severe thunderstorms: very unstable atmosphere, risk of strong gusts and tornadoes');
    case 'wind': return fmt(_('Windstorm: gusts of {gust}'), v);
    case 'blizzard': return fmt(_('Blizzard: snow with gusts of {gust}'), v);
    case 'rain': return fmt(_('Intense rain: {rate}'), v);
    case 'heat': return fmt(_('Extreme heat: {temperature}'), v);
    case 'cold': return fmt(_('Extreme cold: {temperature}'), v);
    case 'storm': return e.gust >= 40 ? fmt(_('Thunderstorms: gusts of {gust}'), v) : _('Thunderstorms');
    default: return _('Extreme event');
    }
}

// Dica completa ao passar o mouse: o evento e, se a posição não pôde ser medida de perto,
// o aviso de que ela é aproximada.
export function eventTooltip(e, units = 'metric') {
    const text = eventLabel(e, units);
    return e.approx ? `${text}\n${_('Approximate location (10° grid)')}` : text;
}

// Resumo para a legenda: "1 hurricane, 2 areas of severe thunderstorms".
export function eventsSummary(events) {
    if (!events?.length) return '';
    const counts = new Map();
    for (const e of events) {
        const key = e.type === 'cyclone' ? cycloneBasin(e.lat, e.lon) : e.type;
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const phrase = (key, n) => {
        switch (key) {
        case 'hurricane': return ngettext('{n} hurricane', '{n} hurricanes', n);
        case 'typhoon': return ngettext('{n} typhoon', '{n} typhoons', n);
        case 'cyclone': return ngettext('{n} cyclone', '{n} cyclones', n);
        case 'tropical': return ngettext('{n} tropical storm', '{n} tropical storms', n);
        case 'severe': return ngettext('{n} area of severe thunderstorms', '{n} areas of severe thunderstorms', n);
        case 'wind': return ngettext('{n} windstorm', '{n} windstorms', n);
        case 'blizzard': return ngettext('{n} blizzard', '{n} blizzards', n);
        case 'rain': return ngettext('{n} area of intense rain', '{n} areas of intense rain', n);
        case 'storm': return ngettext('{n} area of thunderstorms', '{n} areas of thunderstorms', n);
        case 'heat': return ngettext('extreme heat in {n} region', 'extreme heat in {n} regions', n);
        default: return ngettext('extreme cold in {n} region', 'extreme cold in {n} regions', n);
        }
    };
    return [...counts].map(([key, n]) => fmt(phrase(key, n), {n})).join(', ');
}

export function pointURL(lat, lon) {
    return `${WEATHER_API}?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}` +
        '&current=temperature_2m,apparent_temperature,weather_code,cloud_cover,precipitation,wind_speed_10m,is_day' +
        '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1';
}

export function parsePoint(text) {
    const json = JSON.parse(text);
    const c = json?.current ?? {}, d = json?.daily ?? {};
    if (typeof c.temperature_2m !== 'number') throw new Error('resposta sem temperatura');
    return {
        temp: c.temperature_2m, feels: num(c.apparent_temperature, null), code: num(c.weather_code, 0),
        cloud: num(c.cloud_cover, null), precip: num(c.precipitation, 0), wind: num(c.wind_speed_10m, null),
        isDay: c.is_day !== 0,
        max: num(d.temperature_2m_max?.[0], null), min: num(d.temperature_2m_min?.[0], null),
        rainChance: num(d.precipitation_probability_max?.[0], null),
    };
}

// Códigos WMO de tempo presente (em inglês; traduzidos na hora de mostrar).
const WMO = {
    0: N_('clear sky'), 1: N_('mainly clear'), 2: N_('partly cloudy'), 3: N_('overcast'),
    45: N_('fog'), 48: N_('freezing fog'),
    51: N_('light drizzle'), 53: N_('drizzle'), 55: N_('heavy drizzle'), 56: N_('freezing drizzle'), 57: N_('heavy freezing drizzle'),
    61: N_('light rain'), 63: N_('rain'), 65: N_('heavy rain'), 66: N_('freezing rain'), 67: N_('heavy freezing rain'),
    71: N_('light snow'), 73: N_('snow'), 75: N_('heavy snow'), 77: N_('snow grains'),
    80: N_('rain showers'), 81: N_('heavy rain showers'), 82: N_('violent rain showers'),
    85: N_('snow showers'), 86: N_('heavy snow showers'),
    95: N_('thunderstorms'), 96: N_('thunderstorms with hail'), 99: N_('severe thunderstorms with hail'),
};

export function describeWeather(code, isDay = true) {
    if (code === 0 && !isDay) return _('clear sky (night)');
    return WMO[code] ? _(WMO[code]) : _('unknown weather');
}

// Categoria para o desenho: nuvem, chuva, neve ou tempestade.
export function weatherKind(code) {
    if (code >= 95) return 'storm';
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
    if (code === 45 || code === 48) return 'fog';
    return 'cloud';
}

// ---------- unidades ----------
// O Open-Meteo responde em °C e km/h; a conversão é feita só na hora de mostrar.
// units: 'metric' (padrão) ou 'imperial' (°F, mph).
// Países que usam Fahrenheit e milhas no dia a dia.
const IMPERIAL = new Set(['US', 'LR', 'MM', 'PR', 'GU', 'VI', 'AS', 'MP', 'BS', 'BZ', 'KY', 'PW', 'FM', 'MH']);

// 'auto' segue o país do usuário.
export function resolveUnits(setting, country) {
    if (setting === 'metric' || setting === 'imperial') return setting;
    return IMPERIAL.has(country) ? 'imperial' : 'metric';
}

export function temperature(celsius, units = 'metric') {
    return units === 'imperial' ? `${Math.round(celsius * 9 / 5 + 32)} °F` : `${Math.round(celsius)} °C`;
}

function tempNumber(celsius, units) {
    return units === 'imperial' ? Math.round(celsius * 9 / 5 + 32) : Math.round(celsius);
}

export function speed(kmh, units = 'metric') {
    return units === 'imperial' ? fmt(_('{n} mph'), {n: Math.round(kmh / 1.609)}) : fmt(_('{n} km/h'), {n: Math.round(kmh)});
}

export function rainRate(mm, units = 'metric') {
    return units === 'imperial' ? fmt(_('{n} in per hour'), {n: (mm / 25.4).toFixed(2)})
        : fmt(_('{n} mm per hour'), {n: String(Math.round(mm * 10) / 10)});
}

// "Now: 24 °C, partly cloudy, wind 18 km/h. Today: 18 to 29 °C, 40% chance of rain."
export function weatherSentence(w, units = 'metric') {
    if (!w) return '';
    const now = [temperature(w.temp, units), describeWeather(w.code, w.isDay)];
    if (w.feels !== null && Math.abs(w.feels - w.temp) >= 3) now.push(fmt(_('feels like {temperature}'), {temperature: temperature(w.feels, units)}));
    if (w.wind !== null && w.wind >= 15) now.push(fmt(_('wind {speed}'), {speed: speed(w.wind, units)}));
    let text = fmt(_('Now: {conditions}.'), {conditions: now.join(', ')});
    const today = [];
    if (w.min !== null && w.max !== null)
        today.push(fmt(_('{min} to {max}'), {min: tempNumber(w.min, units), max: temperature(w.max, units)}));
    if (w.rainChance !== null && w.rainChance >= 20) today.push(fmt(_('{n}% chance of rain'), {n: Math.round(w.rainChance)}));
    if (today.length) text += ` ${fmt(_('Today: {forecast}.'), {forecast: today.join(', ')})}`;
    return text;
}

// Ícone do tempo agora (desenhado em icones.js) a partir do código WMO.
export function skyIcon(code, isDay = true) {
    if (code === 96 || code === 99) return 'hail';
    if (code >= 95) return 'storm';
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
    if (code === 56 || code === 57 || code === 66 || code === 67) return 'freezing';
    if (code === 65 || code === 81 || code === 82) return 'heavy-rain';
    if ((code >= 61 && code <= 63) || code === 80) return 'rain';
    if (code >= 51 && code <= 55) return 'drizzle';
    if (code === 45 || code === 48) return 'fog';
    if (code === 3) return 'overcast';
    if (code === 1 || code === 2) return isDay ? 'partly-day' : 'partly-night';
    if (code === 0) return isDay ? 'sun' : 'moon';
    return 'cloud';
}

// O tempo do cartão do país em partes, para ícones: o ícone grande, a temperatura, a
// condição e as informações (cada uma com o seu ícone). Também a frase inteira, para
// leitores de tela.
export function weatherPanel(w, units = 'metric') {
    if (!w) return null;
    const condition = describeWeather(w.code, w.isDay);
    const stats = [];
    if (w.feels !== null && w.feels !== undefined)
        stats.push({icon: 'feels', value: temperature(w.feels, units), label: _('Feels like')});
    if (w.wind !== null && w.wind !== undefined)
        stats.push({icon: 'wind', value: speed(w.wind, units), label: _('Wind')});
    if (w.rainChance !== null && w.rainChance !== undefined)
        // Translators: short label under the chance of rain (e.g. "60%"), next to an umbrella icon.
        stats.push({icon: 'rain', value: `${Math.round(w.rainChance)}%`, label: _('Chance of rain')});
    if (w.min !== null && w.max !== null && w.min !== undefined && w.max !== undefined)
        stats.push({icon: 'range', value: `${tempNumber(w.min, units)}–${temperature(w.max, units)}`,
            label: _('Today')});
    return {icon: skyIcon(w.code, w.isDay), temp: temperature(w.temp, units),
        condition: condition.charAt(0).toUpperCase() + condition.slice(1), stats, sentence: weatherSentence(w, units)};
}

// Legenda dos ícones (painel "Legenda" no canto): nome e critério de cada símbolo, com os
// limites nas unidades escolhidas. kind: 'event' (ícone), 'area', 'approx' ou 'weather'.
export function legendRows(units = 'metric') {
    const L = LIMITS;
    return [
        {kind: 'event', type: 'cyclone', name: _('Hurricane, typhoon or cyclone'),
            text: fmt(_('Tropical cyclone: winds of {wind} or more, or pressure of {pressure} hPa or less. The name depends on the ocean.'),
                {wind: speed(L.cycloneWind, units), pressure: L.cyclonePressure})},
        {kind: 'event', type: 'tropical', name: _('Tropical storm'),
            text: fmt(_('Winds of {wind} or more and pressure of {pressure} hPa or less'), {wind: speed(L.tropicalWind, units), pressure: L.tropicalPressure})},
        {kind: 'event', type: 'severe', name: _('Severe thunderstorms'),
            text: _('Hail, or a very unstable atmosphere: risk of strong gusts and tornadoes')},
        {kind: 'event', type: 'storm', name: _('Thunderstorms'), text: _('Ordinary thunderstorms happening now')},
        {kind: 'event', type: 'wind', name: _('Windstorm'), text: fmt(_('Gusts of {gust} or more'), {gust: speed(L.windGust, units)})},
        {kind: 'event', type: 'blizzard', name: _('Blizzard'), text: fmt(_('Snow with gusts of {gust} or more'), {gust: speed(L.blizzardGust, units)})},
        {kind: 'event', type: 'rain', name: _('Intense rain'), text: fmt(_('{rate} or more'), {rate: rainRate(L.rain, units)})},
        {kind: 'event', type: 'heat', name: _('Extreme heat'), text: fmt(_('{temperature} or more'), {temperature: temperature(L.heat, units)})},
        {kind: 'event', type: 'cold', name: _('Extreme cold'), text: fmt(_('{temperature} or less'), {temperature: temperature(L.cold, units)})},
        {kind: 'area', type: 'heat', name: _('Affected area'), text: _('The shaded circle around an icon shows where the event was measured.')},
        {kind: 'approx', type: 'wind', name: _('Faded icon'), text: _('Approximate location: the event is shown at the nearest point of the 10° grid.')},
        {kind: 'weather', type: 'cloud', name: _('Clouds'), text: _('Cloud cover right now')},
        {kind: 'weather', type: 'rain', name: _('Rain'), text: _('Rain or drizzle right now')},
        {kind: 'weather', type: 'snow', name: _('Snow'), text: _('Snow right now')},
    ];
}
