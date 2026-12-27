// Leitor de RSS/Atom tolerante, sem dependências. O texto vai para St.Label como
// texto puro (nunca markup), então só é preciso decodificar entidades e remover tags.

const ENTITIES = {__proto__: null, ...{"AElig": "Æ", "Aacute": "Á", "Acirc": "Â", "Agrave": "À", "Aring": "Å", "Atilde": "Ã", "Auml": "Ä", "Ccedil": "Ç", "ETH": "Ð", "Eacute": "É", "Ecirc": "Ê", "Egrave": "È", "Euml": "Ë", "Iacute": "Í", "Icirc": "Î", "Igrave": "Ì", "Iuml": "Ï", "Ntilde": "Ñ", "Oacute": "Ó", "Ocirc": "Ô", "Ograve": "Ò", "Oslash": "Ø", "Otilde": "Õ", "Ouml": "Ö", "THORN": "Þ", "Uacute": "Ú", "Ucirc": "Û", "Ugrave": "Ù", "Uuml": "Ü", "Yacute": "Ý", "aacute": "á", "acirc": "â", "acute": "´", "aelig": "æ", "agrave": "à", "aring": "å", "atilde": "ã", "auml": "ä", "brvbar": "¦", "ccedil": "ç", "cedil": "¸", "cent": "¢", "copy": "©", "curren": "¤", "deg": "°", "divide": "÷", "eacute": "é", "ecirc": "ê", "egrave": "è", "eth": "ð", "euml": "ë", "euro": "€", "frac12": "½", "frac14": "¼", "frac34": "¾", "iacute": "í", "icirc": "î", "iexcl": "¡", "igrave": "ì", "iquest": "¿", "iuml": "ï", "laquo": "«", "macr": "¯", "micro": "µ", "middot": "·", "not": "¬", "ntilde": "ñ", "oacute": "ó", "ocirc": "ô", "ograve": "ò", "ordf": "ª", "ordm": "º", "oslash": "ø", "otilde": "õ", "ouml": "ö", "para": "¶", "plusmn": "±", "pound": "£", "raquo": "»", "reg": "®", "sect": "§", "shy": "", "sup1": "¹", "sup2": "²", "sup3": "³", "szlig": "ß", "thorn": "þ", "times": "×", "uacute": "ú", "ucirc": "û", "ugrave": "ù", "uml": "¨", "uuml": "ü", "yacute": "ý", "yen": "¥", "yuml": "ÿ"},
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
    hellip: '…', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”'};

// Decodificação em passada única (evita o erro de decodificar "&amp;lt;" duas vezes).
export function decodeEntities(text) {
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name) => {
        if (name[0] === '#') {
            const cp = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
            return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
        }
        return ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? match;
    });
}

function unwrapCdata(text) {
    const parts = [];
    let last = 0;
    for (const m of text.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)) {
        parts.push(decodeEntities(text.slice(last, m.index)), m[1]);
        last = m.index + m[0].length;
    }
    parts.push(decodeEntities(text.slice(last)));
    return parts.join('');
}

export function stripTags(text) {
    // Apenas tags HTML reais (um título como "a <b> c" não deve perder texto).
    return text.replace(/<!--[\s\S]*?-->|<\/?(?:a|b|i|u|em|strong|span|font|br|p|div|img|ol|ul|li|small|sup|sub|mark|cite|q|abbr|time)(?:\s[^>]*)?\/?>/gi, ' ');
}

export function cleanText(text, max = 320) {
    return stripTags(text).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, ' ')
        .replace(/\s+/g, ' ').trim().slice(0, max);
}

const tags = new Map(), attrs = new Map();
function getTag(xml, tag) {
    if (!tags.has(tag)) tags.set(tag, new RegExp(`<${tag}(?:\\s[^>]*)?(?<!/)>([\\s\\S]*?)<\\/${tag}>`, 'i'));
    return unwrapCdata(xml.match(tags.get(tag))?.[1] ?? '').trim();
}

function getAttr(xml, tag, attr) {
    const key = tag + ':' + attr;
    if (!attrs.has(key)) attrs.set(key, new RegExp(`<${tag}(?:\\s[^>]*?)?\\s${attr}\\s*=\\s*["']([^"']*)["']`, 'i'));
    return decodeEntities(xml.match(attrs.get(key))?.[1] ?? '');
}

function atomLink(block) {
    let fallback = '';
    for (const [tag] of block.matchAll(/<link\s[^>]*>/gi)) {
        const rel = getAttr(tag, 'link', 'rel').toLowerCase();
        const href = getAttr(tag, 'link', 'href');
        if (!href) continue;
        if (rel === 'alternate') return href;
        if (!rel) fallback ||= href;
    }
    return fallback;
}

// Links de redirecionamento (Bing, agregadores) apontam para o artigo em ?url=.
export function unwrapLink(link) {
    if (!link) return '';
    const m = link.match(/^https?:\/\/(?:www\.)?bing\.com\/news\/apiclick\.aspx\?(.*)$/i);
    if (m) {
        for (const pair of m[1].split('&')) {
            const [k, v] = pair.split('=');
            if (k.toLowerCase() === 'url' && v) {
                try { return decodeURIComponent(v); } catch (_e) { return ''; }
            }
        }
    }
    return link;
}

export function safeLink(link) {
    let url = unwrapLink(link.trim());
    if (/^http:\/\//i.test(url)) url = `https://${url.slice(7)}`;
    return /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i.test(url) ? url : '';
}

export function hostOf(url) {
    return (url.match(/^https?:\/\/([^/?#:]+)/i)?.[1] ?? '').toLowerCase().replace(/^www\./, '');
}

// Endereço de imagem aceitável: https (http vira https), sem SVG nem dados embutidos.
export function safeImage(url) {
    let u = decodeEntities(String(url ?? '').trim());
    if (u.startsWith('//')) u = `https:${u}`;
    if (/^http:\/\//i.test(u)) u = `https://${u.slice(7)}`;
    if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?\//i.test(u) || u.length > 1000) return '';
    if (/\.svgz?(?:[?#]|$)/i.test(u) || /[\s"'<>]/.test(u)) return '';
    return u;
}

function attrsOf(tag) {
    const out = {};
    for (const m of tag.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)) out[m[1].toLowerCase()] = m[2];
    return out;
}

// Imagem da notícia, quando o feed traz uma: media:content / media:thumbnail (a maior),
// enclosure de imagem, News:Image (Bing) ou a primeira <img> da descrição. Ícones e
// pixels de rastreamento (largura ou altura < 100) são ignorados.
export function itemImage(block, description = '') {
    const found = [];
    for (const m of block.matchAll(/<media:(content|thumbnail)\s([^>]*?)\/?>/gi)) {
        const a = attrsOf(m[2]);
        if (a.medium && a.medium !== 'image') continue;
        if (a.type && !/^image\//i.test(a.type)) continue;
        if (!a.medium && !a.type && m[1].toLowerCase() === 'content' && !/\.(jpe?g|png|webp|gif)(?:[?#]|$)/i.test(a.url ?? '')) continue;
        const w = parseInt(a.width ?? '0', 10) || 0, h = parseInt(a.height ?? '0', 10) || 0;
        if ((w && w < 100) || (h && h < 100)) continue;
        found.push({url: a.url, w});
    }
    for (const m of block.matchAll(/<enclosure\s([^>]*?)\/?>/gi)) {
        const a = attrsOf(m[1]);
        if (/^image\//i.test(a.type ?? '')) found.push({url: a.url, w: 0});
    }
    const bing = getTag(block, 'News:Image');
    if (bing) found.push({url: /bing\.com\/th\?/i.test(bing) && !/[?&]w=/.test(bing) ? `${bing}&w=720&h=405&c=7` : bing, w: 0});
    if (!found.length && description) {
        for (const m of description.matchAll(/<img\s([^>]*?)\/?>/gi)) {
            const a = attrsOf(m[1]);
            const w = parseInt(a.width ?? '0', 10) || 0, h = parseInt(a.height ?? '0', 10) || 0;
            if ((w && w < 100) || (h && h < 100)) continue;
            found.push({url: a.src, w});
            break;
        }
    }
    // Outros nomes usados por algumas redações (ex.: <dwsyn:imageURL>, <image>https://…</image>).
    if (!found.length) {
        const m = /<([\w-]+:)?image(?:url)?(?:\s[^>]*)?>\s*(?:<!\[CDATA\[)?\s*(https?:\/\/[^<\s\]]+)/i.exec(block);
        if (m) found.push({url: m[2], w: 0});
    }
    found.sort((x, y) => y.w - x.w);
    for (const f of found) {
        const url = safeImage(biggerImage(f.url));
        if (url) return url;
    }
    return null;
}

// Miniaturas que o próprio servidor entrega maiores (a BBC manda 240 px no feed).
export function biggerImage(url) {
    return String(url ?? '')
        .replace(/^(https?:\/\/ichef\.bbci\.co\.uk\/(?:ace\/standard|news))\/\d{2,3}\//i, '$1/976/');
}

// Imagem de destaque de uma página (og:image / twitter:image / image_src), lida só do
// <head>. Endereços relativos são resolvidos pela página.
export function pageImage(html, pageUrl) {
    const head = String(html ?? '').slice(0, 400000).split(/<\/head>/i)[0];
    const metas = [...head.matchAll(/<(meta|link)\s([^>]+)>/gi)].map(m => ({tag: m[1].toLowerCase(), a: attrsOf(m[2])}));
    const pick = names => {
        for (const name of names) {
            const meta = metas.find(({tag, a}) => tag === 'meta' && (a.property ?? a.name ?? '').toLowerCase() === name && a.content);
            if (meta) return meta.a.content;
        }
        return null;
    };
    let url = pick(['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']) ??
        metas.find(({tag, a}) => tag === 'link' && (a.rel ?? '').toLowerCase() === 'image_src' && a.href)?.a.href ?? null;
    if (!url) return null;
    url = decodeEntities(url.trim());
    if (url.startsWith('/') && !url.startsWith('//')) {
        const origin = /^(https?:\/\/[^/]+)/i.exec(pageUrl ?? '')?.[1];
        url = origin ? origin + url : '';
    }
    return safeImage(url) || null;
}

// ---------- codificação do texto ----------
// Quase tudo na web é UTF-8, mas alguns feeds (jornais mais antigos, sites em russo,
// japonês ou chinês) ainda usam ISO-8859-1, windows-1251, Shift_JIS, GBK… Lidos como
// UTF-8, os acentos viravam "�". A codificação declarada só é usada quando o texto NÃO é
// UTF-8 válido: um cabeçalho errado do servidor nunca estraga um feed que já funcionava.
function declaredCharset(bytes, contentType) {
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
    let head = '';
    const n = Math.min(bytes.length, 1024);
    for (let i = 0; i < n; i++) head += String.fromCharCode(bytes[i] & 0x7f);
    // O que o próprio arquivo declara vale mais que o cabeçalho HTTP (que o servidor
    // costuma preencher com um padrão, sem olhar o conteúdo).
    return (/^\s*<\?xml[^>]*\sencoding\s*=\s*["']([\w.:-]+)["']/i.exec(head)?.[1] ??
        /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1] ??
        /charset\s*=\s*["']?([\w.:-]+)/i.exec(String(contentType ?? ''))?.[1] ?? '').toLowerCase();
}

// bytes (Uint8Array) → texto. contentType: o cabeçalho Content-Type da resposta, se houver.
const utf8Decoder = new TextDecoder('utf-8');
export function decodeBody(bytes, contentType = '') {
    const text = utf8Decoder.decode(bytes);
    // Caminho comum: UTF-8 válido (nenhum caractere de substituição).
    if (!text.includes('\ufffd')) return text;
    const charset = declaredCharset(bytes, contentType);
    if (!charset || charset === 'utf-8' || charset === 'utf8') return text;
    try {
        return new TextDecoder(charset).decode(bytes);
    } catch (_e) {
        return text; // codificação desconhecida neste sistema: fica como estava
    }
}

// "Manchete - Fonte" (formato do Google Notícias) → "Manchete".
export function stripSourceSuffix(title, source) {
    if (!source) return title;
    for (const sep of [' - ', ' – ', ' — ', ' | ']) {
        const suffix = sep + source;
        if (title.endsWith(suffix) && title.length > suffix.length + 2)
            return title.slice(0, -suffix.length).trim();
    }
    return title;
}

function parseDate(text) {
    if (!text) return 0;
    const t = Date.parse(text);
    return Number.isFinite(t) ? t : 0;
}

function normalizeForCompare(text) {
    return String(text).toLowerCase().replace(/\s+/g, ' ').trim();
}

// Devolve todas as entradas válidas do feed, na ordem editorial original.
export function parseFeed(xml, limit = 40) {
    if (typeof xml !== 'string' || !xml.length) return [];
    const isAtom = !/<item[\s>]/i.test(xml) && /<entry[\s>]/i.test(xml);
    // Uma passagem. Uma nova abertura descarta uma entrada anterior incompleta.
    const tags = isAtom ? /<(\/?)entry(?=[\s>])/gi : /<(\/?)item(?=[\s>])/gi;
    const out = [];
    let start = -1, count = 0, tag;
    while (count < limit && (tag = tags.exec(xml))) {
        if (!tag[1]) {
            start = tags.lastIndex;
            continue;
        }
        if (start < 0 || xml[tags.lastIndex] !== '>') continue;
        const candidate = xml.slice(start, tag.index);
        start = -1;
        const end = candidate.indexOf('>');
        if (end < 0) continue;
        count++;
        // Ignora o restante de artigos integrais enormes, inclusive HTML malformado.
        const block = candidate.slice(end + 1, end + 1 + 65536);
        const source = cleanText(getTag(block, 'source') || getTag(block, 'News:Source') ||
            getTag(block, 'dc:creator') || getTag(block, 'name'), 90);
        let sourceUrl = getAttr(block, 'source', 'url');
        const rawTitle = cleanText(getTag(block, 'title'), 400);
        const title = stripSourceSuffix(rawTitle, source).slice(0, 320);
        const link = safeLink(isAtom ? atomLink(block) || getTag(block, 'link') : getTag(block, 'link'));
        if (!title || !link) continue;
        const description = getTag(block, 'description') || getTag(block, 'summary');
        // No Google Notícias, a descrição traz a lista de veículos que cobrem a mesma história.
        const cluster = (description.match(/<li[\s>]/gi) ?? []).length;
        const date = parseDate(getTag(block, 'pubDate') || getTag(block, 'published') ||
            getTag(block, 'updated') || getTag(block, 'dc:date'));
        if (!sourceUrl && !/news\.google\.com/i.test(link)) sourceUrl = link;
        const item = {title, link, source, host: hostOf(sourceUrl), date, cluster};
        const image = itemImage(block, description || getTag(block, 'content:encoded'));
        if (image) item.image = image;
        // Resumo da notícia (feeds das redações, Bing, Atom): vira material para o contexto
        // por IA. A descrição do Google Notícias é só a lista de links, e é ignorada.
        if (!cluster) {
            const summary = cleanText(description, 400);
            if (summary.length >= 40 && normalizeForCompare(summary) !== normalizeForCompare(title) &&
                !normalizeForCompare(summary).startsWith(normalizeForCompare(title).slice(0, 60) + ' ' + normalizeForCompare(source)))
                item.summary = summary;
        }
        out.push(item);
    }
    return out;
}

// Compatibilidade com a versão 1: a primeira manchete recente.
export function parseRSS(xml) {
    const entries = parseFeed(xml, 30);
    const now = Date.now();
    return entries.find(e => e.date && e.date <= now + 3600000 && e.date >= now - 36 * 3600000) ??
        entries[0] ?? null;
}

// Tamanho (largura, altura) de uma imagem JPEG, PNG, GIF ou WebP, lido do cabeçalho, sem
// decodificar. → {type, width, height} ou null (formato não aceito ou dados truncados).
export function imageSize(b) {
    if (!b || b.length < 30) return null;
    const u16 = i => (b[i] << 8) | b[i + 1], le16 = i => b[i] | (b[i + 1] << 8);
    const u32 = i => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
    const le24 = i => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)
        return {type: 'png', width: u32(16), height: u32(20)};
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46)
        return {type: 'gif', width: le16(6), height: le16(8)};
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
        const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
        if (chunk === 'VP8X') return {type: 'webp', width: le24(24) + 1, height: le24(27) + 1};
        if (chunk === 'VP8 ') return {type: 'webp', width: le16(26) & 0x3fff, height: le16(28) & 0x3fff};
        if (chunk === 'VP8L') {
            const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
            return {type: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1};
        }
        return null;
    }
    if (b[0] === 0xff && b[1] === 0xd8) {
        // Percorre os blocos até o SOF (início do quadro), que traz as dimensões.
        let i = 2;
        while (i + 9 < b.length) {
            if (b[i] !== 0xff) { i++; continue; }
            const marker = b[i + 1];
            if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
            if (marker === 0xff) { i++; continue; }
            if (marker === 0xda || marker === 0xd9) break;
            const length = u16(i + 2);
            if (length < 2) break;
            if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
                return {type: 'jpeg', width: u16(i + 7), height: u16(i + 5)};
            i += 2 + length;
        }
    }
    return null;
}
