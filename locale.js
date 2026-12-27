// Idioma, país e fuso do usuário. Só importa GLib/Gio: roda tanto no processo do Shell
// quanto no das preferências. As regras (puras, testadas com Node) ficam em i18n.js e
// timezones.js; aqui só se lê o sistema (idioma da sessão, fuso, tzdata, catálogos).
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {resolveLang, localeCountry, catalogDir, parseMo, useCatalog, intlLocale} from './i18n.js';
import {parseZoneTab, homeZoneId, zoneCandidates} from './timezones.js';
import {logDebug} from './log.js';

export function systemLanguageNames() {
    try {
        return GLib.get_language_names();
    } catch (_e) {
        return [];
    }
}

// Idioma em uso: o escolhido nas preferências ou, em 'auto', o do sistema (ou inglês).
export function currentLang(settings) {
    return resolveLang(settings.get_string('language'), systemLanguageNames());
}

// Leitura assíncrona de um arquivo (nada de leitura síncrona no processo do Shell).
function readBytes(path) {
    return new Promise((resolve, reject) => Gio.File.new_for_path(path).load_contents_async(null, (file, res) => {
        try {
            resolve(file.load_contents_finish(res)[1]);
        } catch (e) {
            reject(e);
        }
    }));
}

// Catálogos de tradução já lidos (idioma → Map, ou null para inglês e para os que faltam).
const catalogs = new Map();

// Lê o catálogo do idioma, uma vez. Chamado antes de montar a interface.
export async function ensureCatalog(extensionPath, lang) {
    if (lang === 'en' || catalogs.has(lang)) return;
    try {
        const bytes = await readBytes(`${extensionPath}/locale/${catalogDir(lang)}/LC_MESSAGES/globo-vivo.mo`);
        catalogs.set(lang, parseMo(bytes));
    } catch (e) {
        logDebug(`translation for "${lang}" not found (${e.message})`);
        catalogs.set(lang, null);
    }
}

// Usa a tradução do idioma (já lida por ensureCatalog). Retorna o locale para Intl.
export function loadTranslations(extensionPath, lang) {
    useCatalog(lang === 'en' ? null : catalogs.get(lang) ?? null, lang);
    return intlLocale(lang);
}

let zoneTab = parseZoneTab('');
let linkedZone = null;
let prepared = null;

// Tudo o que vem de arquivos do sistema (zone.tab do tzdata, o link /etc/localtime) e o
// catálogo do idioma, lidos uma vez, sem bloquear. Depois, as funções abaixo são síncronas.
export function prepareLocale(extensionPath, lang) {
    prepared ??= (async () => {
        for (const path of ['/usr/share/zoneinfo/zone.tab', '/usr/share/zoneinfo/zone1970.tab']) {
            try {
                const table = parseZoneTab(new TextDecoder().decode(await readBytes(path)));
                if (table.byCountry.size) {
                    zoneTab = table;
                    break;
                }
            } catch (_e) {
                // tenta o próximo
            }
        }
        linkedZone = await new Promise(resolve => Gio.File.new_for_path('/etc/localtime').query_info_async(
            'standard::symlink-target', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT, null, (file, res) => {
                try {
                    const target = file.query_info_finish(res).get_symlink_target() ?? '';
                    resolve(validZone(/zoneinfo\/(.+)$/.exec(target)?.[1]));
                } catch (_e) {
                    resolve(null);
                }
            }));
    })();
    return Promise.all([prepared, ensureCatalog(extensionPath, lang)]);
}

function validZone(id) {
    return /^[A-Za-z]+\/[A-Za-z0-9_+\-/]+$/.test(id ?? '') ? id : null;
}

// País → fusos (zone.tab do tzdata). Vazio antes de prepareLocale ou sem o arquivo.
export function zoneTable() {
    return zoneTab;
}

// Fuso configurado no sistema ("America/Sao_Paulo"), ou null.
export function systemZoneId() {
    try {
        const id = validZone(GLib.TimeZone.new_local().get_identifier());
        if (id) return id;
    } catch (_e) {
        // segue para o link /etc/localtime
    }
    return linkedZone;
}

// País sugerido: o do fuso do sistema; senão o do idioma do sistema (pt_BR → BR).
export function detectedCountry() {
    const zone = systemZoneId();
    return zoneTable().countryOf.get(zone) ?? localeCountry(systemLanguageNames()) ?? null;
}

// País do usuário: o escolhido ou o detectado.
export function homeCountry(settings) {
    const chosen = settings.get_string('home-country');
    return /^[A-Z]{2}$/.test(chosen) ? chosen : detectedCountry();
}

// Fusos do país ([{zone, comment}]), do zone.tab ou, sem ele, só o da capital.
export function countryZones(code) {
    const zones = zoneTable().byCountry.get(code);
    if (zones?.length) return zones;
    return zoneCandidates(code).slice(0, 1).map(zone => ({zone, comment: ''}));
}

// Fuso do usuário: o escolhido; senão o do sistema; senão o da capital do país.
export function homeZone(settings) {
    const country = homeCountry(settings);
    return homeZoneId({
        chosen: settings.get_string('home-timezone'),
        system: systemZoneId(),
        country,
        zones: countryZones(country).map(z => z.zone),
        valid: id => {
            try {
                return !!GLib.TimeZone.new_identifier(id);
            } catch (_e) {
                return false;
            }
        },
    });
}

// Diferença do fuso para o UTC agora, em minutos.
export function offsetMinutes(zoneId) {
    try {
        const zone = GLib.TimeZone.new_identifier(zoneId);
        if (!zone) return null;
        return GLib.DateTime.new_now_utc().to_timezone(zone).get_utc_offset() / 60e6;
    } catch (_e) {
        return null;
    }
}

