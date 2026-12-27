// Compatibilidade com o GNOME Shell 50 e 51: nada removido no 51 pode aparecer no código da
// extensão. Uso: node testes/compat.test.mjs
import fs from 'node:fs';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FALHA:', m); } else console.log('ok -', m); };
const dir = new URL('../', import.meta.url);
const files = fs.readdirSync(dir).filter(f => f.endsWith('.js'));
const code = Object.fromEntries(files.map(f => [f, fs.readFileSync(new URL(f, dir), 'utf8').replace(/^\s*\/\/.*$/gm, '')]));
const find = re => Object.entries(code).filter(([, text]) => re.test(text)).map(([f]) => f);

const meta = JSON.parse(fs.readFileSync(new URL('metadata.json', dir), 'utf8'));
ok(meta['shell-version'].join() === '50,51', `metadata: GNOME ${meta['shell-version'].join(' e ')}`);
const removed = [
    [/\bvertical\s*:/, 'propriedade "vertical" do St (removida no 51; use orientation)'],
    [/Clutter\.get_default_backend\(/, 'Clutter.get_default_backend() (removida no 51)'],
    [/Shell\.GLSLEffect/, 'Shell.GLSLEffect (removido no 51)'],
    [/pointerWatcher/, 'ui/pointerWatcher.js (removido no 51)'],
    [/\.(?:open|close)\((?:true|false|BoxPointer|PopupAnimation)/, 'PopupMenu.open/close com animação (no 51 recebe um objeto)'],
    [/async\s+disable\s*\(/, 'disable() assíncrono (erro no 51)'],
    [/St\.ButtonMask\.(?:ONE|TWO|THREE)\b/, 'St.ButtonMask antigo (obsoleto no 51)'],
    [/makeProxyWrapper/, 'Gio.DBus.makeProxyWrapper (mudou no 51)'],
];
for (const [re, what] of removed) {
    const where = find(re);
    ok(!where.length, `sem ${what}${where.length ? ': ' + where.join(', ') : ''}`);
}
ok(!find(/^import .*gi:\/\/(?:Gtk|Gdk|Adw)\b/m).filter(f => !/^prefs/.test(f)).length, 'GTK/Adw só nas preferências');
ok(!find(/^import GdkPixbuf/m).length, 'GdkPixbuf carregado só quando preciso (sem ele, as fotos ficam desligadas)');

console.log(fails ? `\n${fails} falha(s)` : '\ncompatibilidade: todos os testes passaram');
process.exit(fails ? 1 : 0);
