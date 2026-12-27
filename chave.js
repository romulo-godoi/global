// Chave da API do Gemini: guardada no chaveiro do GNOME (libsecret), criptografada com a
// senha da sessão. Sem libsecret (ou sem chaveiro), fica nas configurações (dconf), sem
// criptografia, e as preferências avisam. Usado pelas preferências e pela extensão.
// Só importa Gio/GLib: roda tanto no processo do Shell quanto no das preferências.

import {logDebug} from './log.js';

const SCHEMA_NAME = 'org.gnome.shell.extensions.globo-vivo.Gemini';
const ATTRIBUTES = {service: 'gemini'};
const FALLBACK_KEY = 'gemini-api-key';
const REVISION_KEY = 'gemini-key-revision';

let secretLib; // undefined: ainda não tentado; null: indisponível
let schema = null;

async function secret() {
    if (secretLib === undefined) {
        try {
            secretLib = (await import('gi://Secret?version=1')).default;
            schema = secretLib.Schema.new(SCHEMA_NAME, secretLib.SchemaFlags.NONE,
                {service: secretLib.SchemaAttributeType.STRING});
        } catch (e) {
            logDebug(`keyring unavailable (${e.message}); the key stays in the settings`);
            secretLib = null;
        }
    }
    return secretLib;
}

function call(start, finish) {
    return new Promise((resolve, reject) => {
        start((_source, res) => {
            try { resolve(finish(res)); } catch (e) { reject(e); }
        });
    });
}

export function cleanKey(text) {
    return String(text ?? '').replace(/\s+/g, '');
}

// Formato das chaves do Google AI Studio (ex.: "AIza…", 39 caracteres). Só um aviso: a
// verificação de verdade é a da API.
export function looksLikeKey(key) {
    return /^[A-Za-z0-9_-]{30,}$/.test(key);
}

// {key, where: 'keyring' | 'settings' | null}
export async function loadKey(settings) {
    const Secret = await secret();
    if (Secret) {
        try {
            const key = await call(cb => Secret.password_lookup(schema, ATTRIBUTES, null, cb),
                res => Secret.password_lookup_finish(res));
            if (key) return {key: cleanKey(key), where: 'keyring'};
        } catch (e) {
            logDebug(`could not read the keyring: ${e.message}`);
        }
    }
    const fallback = cleanKey(settings.get_string(FALLBACK_KEY));
    return {key: fallback, where: fallback ? 'settings' : null};
}

function bump(settings) {
    settings.set_int(REVISION_KEY, (settings.get_int(REVISION_KEY) + 1) % 1000000);
}

// Retorna onde a chave ficou: 'keyring' ou 'settings'.
export async function saveKey(settings, key) {
    key = cleanKey(key);
    if (!key) {
        await clearKey(settings);
        return null;
    }
    const Secret = await secret();
    let where = 'settings';
    if (Secret) {
        try {
            const ok = await call(cb => Secret.password_store(schema, ATTRIBUTES, Secret.COLLECTION_DEFAULT,
                'Globo Vivo: Gemini API key', key, null, cb), res => Secret.password_store_finish(res));
            if (ok) where = 'keyring';
        } catch (e) {
            logDebug(`could not write to the keyring: ${e.message}`);
        }
    }
    // Nunca deixa uma cópia em texto puro quando o chaveiro aceitou a chave.
    settings.set_string(FALLBACK_KEY, where === 'settings' ? key : '');
    bump(settings);
    return where;
}

export async function clearKey(settings) {
    const Secret = await secret();
    if (Secret) {
        try {
            const removed = await call(cb => Secret.password_clear(schema, ATTRIBUTES, null, cb), res => Secret.password_clear_finish(res));
            if (!removed && await call(cb => Secret.password_lookup(schema, ATTRIBUTES, null, cb),
                res => Secret.password_lookup_finish(res))) throw new Error('key still stored');
        } catch (e) {
            logDebug(`could not clear the keyring: ${e.message}`);
            throw e;
        }
    }
    settings.set_string(FALLBACK_KEY, '');
    bump(settings);
}
