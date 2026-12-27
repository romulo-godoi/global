// Registro discreto: erros inesperados aparecem no diário do sistema uma vez por tipo (não
// repetem a cada minuto); o resto só com GLOBO_VIVO_DEBUG=1 no ambiente da sessão.
import GLib from 'gi://GLib';

let debug = null;
const reported = new Set();

export function debugEnabled() {
    debug ??= GLib.getenv('GLOBO_VIVO_DEBUG') === '1';
    return debug;
}

// Erro de verdade (algo que não deveria acontecer), registrado uma vez por contexto.
export function logError(error, context) {
    if (reported.has(context) && !debugEnabled()) return;
    reported.add(context);
    console.error(error, `Globo Vivo: ${context}`);
}

// Detalhes para diagnóstico (fonte fora do ar, sem rede…): só no modo de depuração.
export function logDebug(message) {
    if (debugEnabled()) console.debug(`Globo Vivo: ${message}`);
}
