// Horário local de cada país, comparado com o do usuário (o fuso escolhido na
// apresentação, ou o do sistema). Módulo puro (testável com Node); o cálculo com os fusos
// reais fica em extension.js (GLib.TimeZone), que acompanha horário de verão pelo tzdata.
import {_, N_, fmt} from './i18n.js';

// Fuso da capital (ou da sede de governo) de cada país, no padrão IANA.
// Alternativas separadas por "|" cobrem nomes antigos do tzdata (ex.: Kyiv/Kiev).
export const COUNTRY_TZ = {
    AD: 'Europe/Andorra', AE: 'Asia/Dubai', AF: 'Asia/Kabul', AG: 'America/Antigua', AL: 'Europe/Tirane',
    AM: 'Asia/Yerevan', AO: 'Africa/Luanda', AR: 'America/Argentina/Buenos_Aires', AT: 'Europe/Vienna',
    AU: 'Australia/Sydney', AZ: 'Asia/Baku', BA: 'Europe/Sarajevo', BB: 'America/Barbados', BD: 'Asia/Dhaka',
    BE: 'Europe/Brussels', BF: 'Africa/Ouagadougou', BG: 'Europe/Sofia', BH: 'Asia/Bahrain', BI: 'Africa/Bujumbura',
    BJ: 'Africa/Porto-Novo', BN: 'Asia/Brunei', BO: 'America/La_Paz', BR: 'America/Sao_Paulo', BS: 'America/Nassau',
    BT: 'Asia/Thimphu', BW: 'Africa/Gaborone', BY: 'Europe/Minsk', BZ: 'America/Belize', CA: 'America/Toronto',
    CD: 'Africa/Kinshasa', CF: 'Africa/Bangui', CG: 'Africa/Brazzaville', CH: 'Europe/Zurich', CI: 'Africa/Abidjan',
    CL: 'America/Santiago', CM: 'Africa/Douala', CN: 'Asia/Shanghai', CO: 'America/Bogota', CR: 'America/Costa_Rica',
    CU: 'America/Havana', CV: 'Atlantic/Cape_Verde', CY: 'Asia/Nicosia', CZ: 'Europe/Prague', DE: 'Europe/Berlin',
    DJ: 'Africa/Djibouti', DK: 'Europe/Copenhagen', DM: 'America/Dominica', DO: 'America/Santo_Domingo',
    DZ: 'Africa/Algiers', EC: 'America/Guayaquil', EE: 'Europe/Tallinn', EG: 'Africa/Cairo', EH: 'Africa/El_Aaiun',
    ER: 'Africa/Asmara', ES: 'Europe/Madrid', ET: 'Africa/Addis_Ababa', FI: 'Europe/Helsinki', FJ: 'Pacific/Fiji',
    FK: 'Atlantic/Stanley', FM: 'Pacific/Pohnpei', FR: 'Europe/Paris', GA: 'Africa/Libreville', GB: 'Europe/London',
    GD: 'America/Grenada', GE: 'Asia/Tbilisi', GH: 'Africa/Accra', GL: 'America/Nuuk|America/Godthab',
    GM: 'Africa/Banjul', GN: 'Africa/Conakry', GQ: 'Africa/Malabo', GR: 'Europe/Athens', GT: 'America/Guatemala',
    GW: 'Africa/Bissau', GY: 'America/Guyana', HN: 'America/Tegucigalpa', HR: 'Europe/Zagreb',
    HT: 'America/Port-au-Prince', HU: 'Europe/Budapest', ID: 'Asia/Jakarta', IE: 'Europe/Dublin',
    IL: 'Asia/Jerusalem', IN: 'Asia/Kolkata|Asia/Calcutta', IQ: 'Asia/Baghdad', IR: 'Asia/Tehran',
    IS: 'Atlantic/Reykjavik', IT: 'Europe/Rome', JM: 'America/Jamaica', JO: 'Asia/Amman', JP: 'Asia/Tokyo',
    KE: 'Africa/Nairobi', KG: 'Asia/Bishkek', KH: 'Asia/Phnom_Penh', KI: 'Pacific/Tarawa', KM: 'Indian/Comoro',
    KN: 'America/St_Kitts', KP: 'Asia/Pyongyang', KR: 'Asia/Seoul', KW: 'Asia/Kuwait', KZ: 'Asia/Almaty',
    LA: 'Asia/Vientiane', LB: 'Asia/Beirut', LC: 'America/St_Lucia', LI: 'Europe/Vaduz', LK: 'Asia/Colombo',
    LR: 'Africa/Monrovia', LS: 'Africa/Maseru', LT: 'Europe/Vilnius', LU: 'Europe/Luxembourg', LV: 'Europe/Riga',
    LY: 'Africa/Tripoli', MA: 'Africa/Casablanca', MC: 'Europe/Monaco', MD: 'Europe/Chisinau',
    ME: 'Europe/Podgorica', MG: 'Indian/Antananarivo', MH: 'Pacific/Majuro', MK: 'Europe/Skopje',
    ML: 'Africa/Bamako', MM: 'Asia/Yangon|Asia/Rangoon', MN: 'Asia/Ulaanbaatar', MR: 'Africa/Nouakchott',
    MT: 'Europe/Malta', MU: 'Indian/Mauritius', MV: 'Indian/Maldives', MW: 'Africa/Blantyre',
    MX: 'America/Mexico_City', MY: 'Asia/Kuala_Lumpur', MZ: 'Africa/Maputo', NA: 'Africa/Windhoek',
    NC: 'Pacific/Noumea', NE: 'Africa/Niamey', NG: 'Africa/Lagos', NI: 'America/Managua', NL: 'Europe/Amsterdam',
    NO: 'Europe/Oslo', NP: 'Asia/Kathmandu|Asia/Katmandu', NR: 'Pacific/Nauru', NZ: 'Pacific/Auckland',
    OM: 'Asia/Muscat', PA: 'America/Panama', PE: 'America/Lima', PG: 'Pacific/Port_Moresby', PH: 'Asia/Manila',
    PK: 'Asia/Karachi', PL: 'Europe/Warsaw', PR: 'America/Puerto_Rico', PS: 'Asia/Gaza', PT: 'Europe/Lisbon',
    PW: 'Pacific/Palau', PY: 'America/Asuncion', QA: 'Asia/Qatar', RO: 'Europe/Bucharest', RS: 'Europe/Belgrade',
    RU: 'Europe/Moscow', RW: 'Africa/Kigali', SA: 'Asia/Riyadh', SB: 'Pacific/Guadalcanal', SC: 'Indian/Mahe',
    SD: 'Africa/Khartoum', SE: 'Europe/Stockholm', SG: 'Asia/Singapore', SI: 'Europe/Ljubljana',
    SK: 'Europe/Bratislava', SL: 'Africa/Freetown', SM: 'Europe/San_Marino', SN: 'Africa/Dakar',
    SO: 'Africa/Mogadishu', SR: 'America/Paramaribo', SS: 'Africa/Juba', ST: 'Africa/Sao_Tome',
    SV: 'America/El_Salvador', SY: 'Asia/Damascus', SZ: 'Africa/Mbabane', TD: 'Africa/Ndjamena',
    TF: 'Indian/Kerguelen', TG: 'Africa/Lome', TH: 'Asia/Bangkok', TJ: 'Asia/Dushanbe', TL: 'Asia/Dili',
    TM: 'Asia/Ashgabat', TN: 'Africa/Tunis', TO: 'Pacific/Tongatapu', TR: 'Europe/Istanbul',
    TT: 'America/Port_of_Spain', TV: 'Pacific/Funafuti', TW: 'Asia/Taipei', TZ: 'Africa/Dar_es_Salaam',
    UA: 'Europe/Kyiv|Europe/Kiev', UG: 'Africa/Kampala', US: 'America/New_York', UY: 'America/Montevideo',
    UZ: 'Asia/Tashkent', VA: 'Europe/Vatican', VC: 'America/St_Vincent', VE: 'America/Caracas',
    VN: 'Asia/Ho_Chi_Minh|Asia/Saigon', VU: 'Pacific/Efate', WS: 'Pacific/Apia', XK: 'Europe/Belgrade',
    XN: 'Asia/Famagusta|Asia/Nicosia', XS: 'Africa/Mogadishu', YE: 'Asia/Aden', ZA: 'Africa/Johannesburg',
    ZM: 'Africa/Lusaka', ZW: 'Africa/Harare',
    // AQ (Antártida): sem fuso único; o horário não é mostrado.
};

// Países com vários fusos: o horário mostrado é o da capital, dita explicitamente.
// (Nomes em inglês, traduzidos na hora de mostrar.)
export const MULTI_ZONE_CITY = {
    US: N_('Washington'), BR: N_('Brasília'), RU: N_('Moscow'), CA: N_('Ottawa'), AU: N_('Canberra'),
    MX: N_('Mexico City'), ID: N_('Jakarta'), KZ: N_('Astana'), CD: N_('Kinshasa'), MN: N_('Ulaanbaatar'),
    CL: N_('Santiago'), EC: N_('Quito'), PT: N_('Lisbon'), ES: N_('Madrid'), FR: N_('Paris'), KI: N_('Tarawa'),
    FM: N_('Palikir'), NZ: N_('Wellington'), GL: N_('Nuuk'),
};

export function zoneCandidates(code) {
    return (COUNTRY_TZ[code] ?? '').split('|').filter(Boolean);
}

// zone.tab do tzdata (/usr/share/zoneinfo/zone.tab): país, coordenadas, fuso, comentário.
// → {byCountry: Map(país → [{zone, comment}]), countryOf: Map(fuso → país)}
export function parseZoneTab(text) {
    const byCountry = new Map(), countryOf = new Map();
    for (const line of String(text ?? '').split('\n')) {
        if (!line || line.startsWith('#')) continue;
        const [codes, , zone, comment = ''] = line.split('\t');
        if (!zone) continue;
        // zone1970.tab junta países que compartilham o fuso: "AE,OM,RE".
        for (const cc of codes.split(',')) {
            if (!/^[A-Z]{2}$/.test(cc)) continue;
            if (!byCountry.has(cc)) byCountry.set(cc, []);
            byCountry.get(cc).push({zone, comment: comment.trim()});
            if (!countryOf.has(zone)) countryOf.set(zone, cc);
        }
    }
    return {byCountry, countryOf};
}

// Fuso do usuário: o escolhido (se válido); senão o do sistema, se for do país dele;
// senão o da capital; senão o primeiro do país. Sem país: o do sistema.
export function homeZoneId({chosen, system, country, zones = [], valid = () => true}) {
    if (chosen && valid(chosen)) return chosen;
    if (system && (!country || zones.includes(system))) return system;
    for (const id of [...zoneCandidates(country), ...zones])
        if (valid(id)) return id;
    return system || 'UTC';
}

// "UTC−03:00", "UTC+05:30", "UTC".
export function formatOffset(minutes) {
    if (!Number.isFinite(minutes)) return '';
    if (!minutes) return 'UTC';
    const abs = Math.abs(Math.round(minutes));
    return `UTC${minutes > 0 ? '+' : '−'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

// Fusos agrupados pelo horário atual (um botão por horário diferente, como "UTC−05:00 ·
// New York, Detroit…"). zones: [{zone}], offsetOf(zone) → minutos. O representante de cada grupo é o
// primeiro de preferred (fuso do sistema, capital) que estiver nele; senão o primeiro listado.
export function groupZones(zones, offsetOf, preferred = []) {
    const groups = new Map();
    for (const {zone} of zones) {
        const offset = offsetOf(zone);
        if (offset === null || offset === undefined) continue;
        if (!groups.has(offset)) groups.set(offset, []);
        groups.get(offset).push(zone);
    }
    return [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([offset, ids]) => {
        const zone = preferred.find(id => ids.includes(id)) ?? ids[0];
        // Duas cidades ajudam a reconhecer o horário ("Adak, Honolulu"); mais que isso, "…".
        const cities = [zone, ...ids.filter(id => id !== zone)].map(zoneCity);
        const names = cities.slice(0, 2).join(', ') + (cities.length > 2 ? '…' : '');
        return {offset, zone, zones: ids, label: `${formatOffset(offset)} · ${names}`,
            short: `${formatOffset(offset)} · ${cities[0]}`};
    });
}

// "America/Argentina/Buenos_Aires" → "Buenos Aires".
export function zoneCity(zone) {
    return String(zone ?? '').split('/').pop().replace(/_/g, ' ');
}

function hm(totalMinutes) {
    const h = Math.floor(totalMinutes / 60), m = totalMinutes % 60;
    if (!h) return fmt(_('{m} min'), {m});
    return m ? fmt(_('{h} h {m}'), {h, m: String(m).padStart(2, '0')}) : fmt(_('{h} h'), {h});
}

// Diferença (minutos) em relação ao horário do usuário: "12 h ahead of you".
export function describeDifference(diffMinutes) {
    const d = Math.round(diffMinutes);
    if (d === 0) return _('same time as you');
    return fmt(d > 0 ? _('{difference} ahead of you') : _('{difference} behind you'), {difference: hm(Math.abs(d))});
}

// Diferença curta, para espaços pequenos: "+12 h", "−3 h 30", "=".
export function shortDifference(diffMinutes) {
    const d = Math.round(diffMinutes);
    if (d === 0) return '=';
    return `${d > 0 ? '+' : '−'}${hm(Math.abs(d))}`;
}

export function dayWord(dayDiff) {
    if (dayDiff > 0) return _('tomorrow');
    if (dayDiff < 0) return _('yesterday');
    return '';
}

// Frase do cartão: "In Tokyo it is 03:14 (tomorrow), 12 h ahead of you."
// info: {time, diff, dayDiff, city?, home?}
export function clockSentence(info) {
    if (!info) return '';
    if (info.home) return fmt(_('Your time: {time}.'), {time: info.time});
    const values = {time: info.time, day: dayWord(info.dayDiff), difference: describeDifference(info.diff),
        city: info.city ? _(info.city) : ''};
    if (info.city) return fmt(values.day ? _('In {city} it is {time} ({day}), {difference}.') : _('In {city} it is {time}, {difference}.'), values);
    return fmt(values.day ? _('It is {time} there ({day}), {difference}.') : _('It is {time} there, {difference}.'), values);
}
