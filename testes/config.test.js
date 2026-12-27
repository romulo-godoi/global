// F01: favoritos e preferências não podem ficar presos no modo delay() do GSettings.
// Uso: GSETTINGS_BACKEND=memory gjs -m testes/config.test.js
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const tmp = GLib.dir_make_tmp('globo-vivo-schema-XXXXXX');
GLib.spawn_command_line_sync(`cp ${here}/../schemas/org.gnome.shell.extensions.globo-vivo.gschema.xml ${tmp}/`);
GLib.spawn_command_line_sync(`glib-compile-schemas ${tmp}`);
const schema = Gio.SettingsSchemaSource.new_from_directory(tmp, null, false)
    .lookup('org.gnome.shell.extensions.globo-vivo', false);
const make = () => new Gio.Settings({settings_schema: schema});
let fails = 0;
const ok = (c, m) => { if (!c) fails++; print(`${c ? 'ok' : 'FALHA'} - ${m}`); };

// Mesmo arranjo da extensão: uma instância geral e outra só para a vista.
const settings = make(), view = make(), reader = make();
view.delay(); view.set_double('zoom', 1.4); view.apply();
settings.set_strv('favorites', ['BR', 'JP']);
settings.set_string('language', 'en');
ok(reader.get_strv('favorites').join() === 'BR,JP' && !settings.has_unapplied, 'F01: favorito gravado depois de salvar a vista chega a outra instância');
ok(reader.get_string('language') === 'en' && reader.get_double('zoom') === 1.4, 'F01: idioma e zoom persistidos');
// Lógica antiga (uma instância só) — demonstra o defeito corrigido.
const legacy = make();
legacy.delay(); legacy.set_double('zoom', 1.1); legacy.apply();
legacy.set_strv('favorites', ['AR']);
ok(legacy.has_unapplied && reader.get_strv('favorites').join() === 'BR,JP', 'controle: com uma instância só, o favorito ficaria preso (defeito reproduzido)');
GLib.spawn_command_line_sync(`rm -rf ${tmp}`);
print(fails ? `${fails} falha(s)` : 'configurações: todos os testes passaram');
