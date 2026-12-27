// Ícones do tempo no cartão do país, desenhados com Cairo (nítidos em qualquer escala e
// com a paleta do globo: sol âmbar, lua de pergaminho, nuvens azuladas). Sem St/Clutter.
import Cairo from 'cairo';

const TAU = Math.PI * 2;

const SUN = [1.0, .78, .36];
const SUN_CORE = [1.0, .88, .55];
const MOON = [.95, .90, .78];
const CLOUD = [.87, .92, .97];
const CLOUD_DARK = [.56, .64, .75];
const RAIN = [.45, .74, 1.0];
const SNOW = [.96, .98, 1.0];
const BOLT = [1.0, .83, .32];
const FOG = [.74, .81, .89];
const LINE = [.66, .78, .87];
const WARM = [1.0, .66, .42];
const COLD = [.48, .76, 1.0];

function rgba(cr, c, a = 1) {
    cr.setSourceRGBA(c[0], c[1], c[2], a);
}

// Nuvem: base arredondada e três bolhas, preenchida com um leve degradê de cima para baixo.
function cloud(cr, cx, cy, w, color = CLOUD, alpha = 1) {
    cr.newPath();
    const h = w * .24;
    const left = cx - w / 2 + h / 2, right = cx + w / 2 - h / 2, base = cy + w * .1;
    cr.arc(left, base, h / 2, Math.PI / 2, Math.PI * 1.5);
    cr.arc(right, base, h / 2, -Math.PI / 2, Math.PI / 2);
    cr.closePath();
    for (const [dx, dy, r] of [[-.22, .02, .19], [.02, -.1, .26], [.25, .03, .17]]) {
        cr.newSubPath();
        cr.arc(cx + dx * w, cy + dy * w, r * w, 0, TAU);
    }
    const g = new Cairo.LinearGradient(0, cy - w * .38, 0, base + h / 2);
    g.addColorStopRGBA(0, Math.min(1, color[0] + .06), Math.min(1, color[1] + .05), Math.min(1, color[2] + .03), alpha);
    g.addColorStopRGBA(1, color[0] * .88, color[1] * .9, color[2] * .94, alpha);
    cr.setSource(g);
    cr.fill();
}

function sun(cr, cx, cy, r, rays = true) {
    if (rays) {
        rgba(cr, SUN, .95);
        cr.setLineWidth(r * .26);
        cr.setLineCap(Cairo.LineCap.ROUND);
        for (let i = 0; i < 8; i++) {
            const a = i * TAU / 8 + TAU / 16;
            cr.moveTo(cx + Math.cos(a) * r * 1.42, cy + Math.sin(a) * r * 1.42);
            cr.lineTo(cx + Math.cos(a) * r * 1.85, cy + Math.sin(a) * r * 1.85);
        }
        cr.stroke();
    }
    const g = new Cairo.RadialGradient(cx - r * .3, cy - r * .3, r * .1, cx, cy, r);
    g.addColorStopRGBA(0, SUN_CORE[0], SUN_CORE[1], SUN_CORE[2], 1);
    g.addColorStopRGBA(1, SUN[0], SUN[1], SUN[2], 1);
    cr.setSource(g);
    cr.newPath();
    cr.arc(cx, cy, r, 0, TAU);
    cr.fill();
}

// Lua crescente: um disco menos outro disco deslocado (num grupo, para recortar só a lua).
function moon(cr, cx, cy, r) {
    cr.pushGroup();
    rgba(cr, MOON);
    cr.newPath();
    cr.arc(cx, cy, r, 0, TAU);
    cr.fill();
    cr.setOperator(Cairo.Operator.CLEAR);
    cr.newPath();
    cr.arc(cx + r * .55, cy - r * .38, r * .86, 0, TAU);
    cr.fill();
    cr.setOperator(Cairo.Operator.OVER);
    cr.popGroupToSource();
    cr.paint();
}

function drops(cr, cx, top, w, n, color = RAIN, len = .17) {
    rgba(cr, color);
    cr.setLineWidth(w * .055);
    cr.setLineCap(Cairo.LineCap.ROUND);
    for (let i = 0; i < n; i++) {
        const x = cx + (i - (n - 1) / 2) * w * (n > 3 ? .17 : .22);
        const y = top + (i % 2) * w * .06;
        cr.moveTo(x, y);
        cr.lineTo(x - w * .06, y + w * len);
    }
    cr.stroke();
}

function dots(cr, cx, top, w, n, color, r = .045) {
    rgba(cr, color);
    for (let i = 0; i < n; i++) {
        const x = cx + (i - (n - 1) / 2) * w * .2;
        const y = top + (i % 2) * w * .09 + w * .03;
        cr.newPath();
        cr.arc(x, y, w * r, 0, TAU);
        cr.fill();
    }
}

function flake(cr, x, y, r) {
    rgba(cr, SNOW);
    cr.setLineWidth(r * .38);
    cr.setLineCap(Cairo.LineCap.ROUND);
    for (let i = 0; i < 3; i++) {
        const a = i * Math.PI / 3 + Math.PI / 2;
        cr.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        cr.lineTo(x - Math.cos(a) * r, y - Math.sin(a) * r);
    }
    cr.stroke();
}

function bolt(cr, cx, top, w) {
    rgba(cr, BOLT);
    cr.newPath();
    cr.moveTo(cx + w * .04, top);
    cr.lineTo(cx - w * .13, top + w * .2);
    cr.lineTo(cx - w * .01, top + w * .2);
    cr.lineTo(cx - w * .08, top + w * .37);
    cr.lineTo(cx + w * .14, top + w * .13);
    cr.lineTo(cx + w * .02, top + w * .13);
    cr.lineTo(cx + w * .1, top);
    cr.closePath();
    cr.fill();
}

// Ícone do tempo agora. icon: ver skyIcon() em clima.js. (cx, cy) = centro; size = lado.
export function drawSkyIcon(cr, icon, cx, cy, size) {
    const w = size;
    cr.save();
    switch (icon) {
    case 'sun':
        sun(cr, cx, cy, w * .22);
        break;
    case 'moon':
        moon(cr, cx, cy, w * .3);
        break;
    case 'partly-day':
        sun(cr, cx - w * .14, cy - w * .14, w * .15);
        cloud(cr, cx + w * .06, cy + w * .08, w * .66);
        break;
    case 'partly-night':
        moon(cr, cx - w * .12, cy - w * .14, w * .19);
        cloud(cr, cx + w * .06, cy + w * .08, w * .66);
        break;
    case 'overcast':
        cloud(cr, cx + w * .12, cy - w * .1, w * .56, CLOUD_DARK);
        cloud(cr, cx - w * .04, cy + w * .06, w * .72);
        break;
    case 'fog':
        cloud(cr, cx, cy - w * .12, w * .62, CLOUD, .85);
        rgba(cr, FOG);
        cr.setLineWidth(w * .055);
        cr.setLineCap(Cairo.LineCap.ROUND);
        for (const [y, a, b] of [[.18, -.3, .26], [.29, -.22, .32], [.4, -.32, .18]]) {
            cr.moveTo(cx + a * w, cy + y * w);
            cr.lineTo(cx + b * w, cy + y * w);
        }
        cr.stroke();
        break;
    case 'drizzle':
        cloud(cr, cx, cy - w * .1, w * .72);
        dots(cr, cx, cy + w * .2, w, 3, RAIN, .038);
        break;
    case 'rain':
        cloud(cr, cx, cy - w * .1, w * .72);
        drops(cr, cx + w * .03, cy + w * .19, w, 3);
        break;
    case 'heavy-rain':
        cloud(cr, cx, cy - w * .1, w * .74, CLOUD_DARK);
        drops(cr, cx + w * .03, cy + w * .17, w, 5, RAIN, .21);
        break;
    case 'freezing':
        cloud(cr, cx, cy - w * .1, w * .72);
        drops(cr, cx - w * .08, cy + w * .19, w, 2);
        flake(cr, cx + w * .2, cy + w * .3, w * .06);
        break;
    case 'snow':
        cloud(cr, cx, cy - w * .1, w * .72);
        flake(cr, cx - w * .17, cy + w * .25, w * .065);
        flake(cr, cx + w * .02, cy + w * .34, w * .065);
        flake(cr, cx + w * .2, cy + w * .25, w * .065);
        break;
    case 'storm':
        cloud(cr, cx, cy - w * .12, w * .74, CLOUD_DARK);
        bolt(cr, cx, cy + w * .08, w);
        drops(cr, cx - w * .24, cy + w * .18, w, 1);
        drops(cr, cx + w * .3, cy + w * .18, w, 1);
        break;
    case 'hail':
        cloud(cr, cx, cy - w * .12, w * .74, CLOUD_DARK);
        bolt(cr, cx - w * .1, cy + w * .08, w);
        dots(cr, cx + w * .16, cy + w * .2, w, 2, SNOW, .05);
        break;
    default:
        cloud(cr, cx, cy, w * .76);
    }
    cr.restore();
}

// Ícones pequenos das informações do tempo (sensação, vento, chance de chuva, mín./máx.).
export function drawStatIcon(cr, kind, cx, cy, size) {
    const s = size;
    cr.save();
    cr.setLineCap(Cairo.LineCap.ROUND);
    cr.setLineJoin(Cairo.LineJoin.ROUND);
    switch (kind) {
    case 'feels': {
        // Termômetro: haste com contorno e bulbo âmbar.
        cr.setLineWidth(s * .1);
        rgba(cr, LINE);
        const top = cy - s * .38, bulb = cy + s * .22;
        cr.newPath();
        cr.arc(cx, top + s * .1, s * .1, Math.PI, 0);
        cr.lineTo(cx + s * .1, bulb - s * .08);
        cr.stroke();
        cr.moveTo(cx - s * .1, top + s * .1);
        cr.lineTo(cx - s * .1, bulb - s * .08);
        cr.stroke();
        rgba(cr, WARM);
        cr.newPath();
        cr.arc(cx, bulb, s * .18, 0, TAU);
        cr.fill();
        cr.setLineWidth(s * .09);
        cr.moveTo(cx, bulb);
        cr.lineTo(cx, top + s * .2);
        cr.stroke();
        break;
    }
    case 'wind': {
        // Duas rajadas que terminam em espiral (uma para cima, outra para baixo) e uma curta.
        rgba(cr, LINE);
        cr.setLineWidth(s * .09);
        const r = s * .12;
        cr.newPath();
        cr.moveTo(cx - s * .42, cy - s * .12);
        cr.lineTo(cx + s * .18, cy - s * .12);
        cr.arcNegative(cx + s * .18, cy - s * .12 - r, r, Math.PI / 2, -Math.PI * .8);
        cr.stroke();
        cr.newPath();
        cr.moveTo(cx - s * .42, cy + s * .1);
        cr.lineTo(cx + s * .24, cy + s * .1);
        cr.arc(cx + s * .24, cy + s * .1 + r, r, -Math.PI / 2, Math.PI * .8);
        cr.stroke();
        cr.newPath();
        cr.moveTo(cx - s * .3, cy - s * .01);
        cr.lineTo(cx + s * .02, cy - s * .01);
        cr.stroke();
        break;
    }
    case 'rain': {
        // Guarda-chuva: copa azul e cabo.
        rgba(cr, RAIN);
        cr.newPath();
        cr.arc(cx, cy - s * .02, s * .4, Math.PI, 0);
        const n = 3, step = s * .8 / n;
        for (let i = n; i > 0; i--) cr.arcNegative(cx - s * .4 + step * (i - .5), cy - s * .02, step / 2, 0, Math.PI);
        cr.closePath();
        cr.fill();
        rgba(cr, LINE);
        cr.setLineWidth(s * .08);
        cr.moveTo(cx, cy - s * .02);
        cr.lineTo(cx, cy + s * .3);
        cr.arc(cx - s * .09, cy + s * .3, s * .09, 0, Math.PI);
        cr.stroke();
        break;
    }
    case 'range':
        // Máxima (âmbar, para cima) e mínima (azul, para baixo).
        cr.setLineWidth(s * .1);
        rgba(cr, WARM);
        cr.moveTo(cx - s * .17, cy + s * .34);
        cr.lineTo(cx - s * .17, cy - s * .32);
        cr.moveTo(cx - s * .35, cy - s * .14);
        cr.lineTo(cx - s * .17, cy - s * .34);
        cr.lineTo(cx + s * .01, cy - s * .14);
        cr.stroke();
        rgba(cr, COLD);
        cr.moveTo(cx + s * .19, cy - s * .34);
        cr.lineTo(cx + s * .19, cy + s * .32);
        cr.moveTo(cx + s * .01, cy + s * .14);
        cr.lineTo(cx + s * .19, cy + s * .34);
        cr.lineTo(cx + s * .37, cy + s * .14);
        cr.stroke();
        break;
    default:
        break;
    }
    cr.restore();
}
