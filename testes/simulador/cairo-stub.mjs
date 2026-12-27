// Cairo falso para medir/registrar o lado JS do desenho fora do GNOME.
export const state = {log: null, ctxSeq: 0, calls: 0};
const R = v => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : Array.isArray(v) ? v.map(R) : typeof v === 'object' && v ? (v.__id ?? '[obj]') : v);
class Surface {
    constructor(_f, w, h) { this.w = w; this.h = h; this.scale = 1; this.__id = `surf${w}x${h}`; }
    getWidth() { return this.w; } getHeight() { return this.h; }
    setDeviceScale(s) { this.scale = s; } getDeviceScale() { return [this.scale, this.scale]; }
    flush() {}
}
class Gradient { constructor(...a) { this.a = a; this.__id = 'grad'; if (state.log) state.log.push(['newGradient', ...a.map(R)]); }
    addColorStopRGBA(...a) { if (state.log) state.log.push(['stop', ...a.map(R)]); } addColorStopRGB(...a) { if (state.log) state.log.push(['stop', ...a.map(R)]); } }
const methods = ['save', 'restore', 'translate', 'scale', 'rotate', 'moveTo', 'lineTo', 'curveTo', 'closePath', 'newPath', 'newSubPath', 'arc',
    'rectangle', 'clip', 'fill', 'fillPreserve', 'stroke', 'strokePreserve', 'paint', 'paintWithAlpha', 'setSource', 'setSourceRGBA', 'setSourceRGB',
    'setSourceSurface', 'setLineWidth', 'setLineCap', 'setLineJoin', 'setDash', 'setOperator', 'setFillRule', 'setAntialias', 'selectFontFace',
    'setFontSize', 'showText', 'pushGroup', 'popGroupToSource'];
class Context {
    constructor(surface) { this.surface = surface; this.id = state.ctxSeq++; this.font = 10; }
    getTarget() { return this.surface; }
    getSource() { return {setFilter() {}}; }
    textExtents(t) { return {xAdvance: String(t).length * .6 * this.font}; }
    $dispose() {}
}
for (const m of methods) Context.prototype[m] = function (...a) {
    state.calls++;
    if (m === 'setFontSize') this.font = a[0];
    if (state.log) state.log.push([m, ...a.map(R)]);
};
const en = names => Object.fromEntries(names.map((n, i) => [n, i]));
export default {
    Context, ImageSurface: Surface, RadialGradient: Gradient,
    Format: en(['ARGB32']), Operator: en(['CLEAR', 'SOURCE', 'OVER']), FillRule: en(['WINDING', 'EVEN_ODD']),
    LineJoin: en(['MITER', 'ROUND', 'BEVEL']), LineCap: en(['BUTT', 'ROUND', 'SQUARE']), Antialias: en(['DEFAULT', 'NONE', 'GRAY']),
    Filter: en(['FAST', 'GOOD', 'BEST', 'NEAREST', 'BILINEAR']), FontSlant: en(['NORMAL']), FontWeight: en(['NORMAL', 'BOLD']),
};
