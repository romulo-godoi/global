// Chave da API no chaveiro do GNOME (com reserva nas configurações). Uso:
//   GSETTINGS_BACKEND=memory dbus-run-session -- gjs -m testes/chave.test.js
// Com um gnome-keyring desbloqueado na sessão, testa o chaveiro; sem ele, a reserva.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
const dir = GLib.path_get_dirname(GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]));
const {loadKey, saveKey, clearKey, looksLikeKey} = await import(`file://${dir}/chave.js`);
const src = Gio.SettingsSchemaSource.new_from_directory(`${dir}/schemas`, Gio.SettingsSchemaSource.get_default(), false);
const settings = new Gio.Settings({settings_schema: src.lookup('org.gnome.shell.extensions.globo-vivo', false)});
const ok = (c, m) => { if (!c) { print('FALHOU: ' + m); imports.system.exit(1); } };
await clearKey(settings);
ok((await loadKey(settings)).key === '', 'vazio');
const where = await saveKey(settings, ' AIzaSyTESTE_1234567890abcdefghijklmn \n');
print(`ok - gravada em: ${where === 'keyring' ? 'chaveiro do GNOME' : 'configurações (reserva)'}`);
const got = await loadKey(settings);
ok(got.key === 'AIzaSyTESTE_1234567890abcdefghijklmn', 'lida ' + got.key);
ok(got.where === where, 'onde');
if (where === 'keyring') ok(settings.get_string('gemini-api-key') === '', 'sem texto puro');
const rev = settings.get_int('gemini-key-revision');
await clearKey(settings);
ok((await loadKey(settings)).key === '', 'apagada');
ok(settings.get_int('gemini-key-revision') === rev + 1, 'revisão');
ok(looksLikeKey('AIzaSyTESTE_1234567890abcdefghijklmn') && !looksLikeKey('abc'), 'formato');
print('chave: todos os testes passaram');
