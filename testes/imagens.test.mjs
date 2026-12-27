// Imagens das notícias: endereço no feed e tamanho lido do cabeçalho. Uso: node testes/imagens.test.mjs
import fs from 'node:fs';
import {parseFeed, itemImage, imageSize, safeImage, pageImage, biggerImage} from '../rssParser.js';
import {parseGdelt, imageOf, directLinks, matchImage, imageSearchURL, imageSearchPlan} from '../sources.js';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FALHA:', m); } else console.log('ok -', m); };
const item = (inner, desc = '') => `<item><title>Manchete de teste longa</title><link>https://a.com/x</link>${inner}${desc ? `<description><![CDATA[${desc}]]></description>` : ''}</item>`;
const one = xml => parseFeed(`<rss><channel>${xml}</channel></rss>`)[0]?.image ?? null;

ok(one(item('<media:content url="https://i.com/p.jpg" width="90" medium="image"/><media:content url="https://i.com/g.jpg" width="1200" medium="image"/>')) === 'https://i.com/g.jpg',
    'media:content: a maior, ignorando miniaturas');
ok(one(item('<media:thumbnail url="https://i.com/t.jpg" width="640" height="360"/>')) === 'https://i.com/t.jpg', 'media:thumbnail');
ok(one(item('<enclosure url="https://i.com/e.png" type="image/png" length="1"/>')) === 'https://i.com/e.png', 'enclosure de imagem');
ok(one(item('<enclosure url="https://i.com/a.mp3" type="audio/mpeg"/>')) === null, 'enclosure de áudio não é imagem');
ok(/^https:\/\/www\.bing\.com\/th\?id=OVFT\.x&pid=News&w=720&h=405&c=7$/.test(one(item('<News:Image>http://www.bing.com/th?id=OVFT.x&amp;pid=News</News:Image>'))),
    'Bing: miniatura pedida em 720×405, por https');
ok(one(item('', '<img src="https://t.com/pixel.gif" width="1" height="1"><img src="https://i.com/foto.jpg" />texto')) === 'https://i.com/foto.jpg',
    '<img> da descrição, pulando pixel de rastreamento');
ok(one(item('<media:content url="https://i.com/logo.svg" medium="image"/>')) === null, 'SVG recusado');
ok(one(item('<media:content url="https://v.com/clip.mp4" medium="video"/>')) === null, 'vídeo não é imagem');
ok(one(item('')) === null, 'sem imagem: nada');
ok(safeImage('//cdn.com/a.jpg') === 'https://cdn.com/a.jpg' && safeImage('data:image/png;base64,xx') === '' && safeImage('javascript:alert(1)') === '',
    'endereços: protocolo implícito vira https; data: e javascript: recusados');
const gd = parseGdelt(JSON.stringify({articles: [{title: 'Título GDELT', url: 'https://x.com/a', seendate: '20261102T120000Z',
    domain: 'x.com', socialimage: 'https://x.com/s.jpg'}]}));
ok(gd[0].image === 'https://x.com/s.jpg', 'GDELT: socialimage');
ok(imageOf([{title: 'a'}, {title: 'b', image: 'https://b.com/i.jpg'}], {title: 'a'}) === 'https://b.com/i.jpg', 'sem imagem na manchete: a de outra versão da história');
ok(itemImage('<media:content url="https://i.com/a.jpg"/>') === 'https://i.com/a.jpg', 'media:content sem tipo, com extensão de foto');

// BBC: a miniatura de 240 px do feed vira a de 976 px
ok(one(item('<media:thumbnail width="240" height="135" url="https://ichef.bbci.co.uk/ace/standard/240/cpsprodpb/a/b.jpg"/>')) ===
    'https://ichef.bbci.co.uk/ace/standard/976/cpsprodpb/a/b.jpg', 'BBC: miniatura ampliada pelo próprio servidor');
ok(biggerImage('https://exemplo.com/240/x.jpg') === 'https://exemplo.com/240/x.jpg', 'outros endereços ficam como estão');
ok(one(item('<content:encoded><![CDATA[<p><img src="https://npr.org/foto.jpg" alt=""></p>]]></content:encoded>')) === 'https://npr.org/foto.jpg',
    'foto no content:encoded (NPR)');
ok(one(item('<dwsyn:imageURL>https://static.dw.com/image/1_6.jpg</dwsyn:imageURL>')) === 'https://static.dw.com/image/1_6.jpg', 'outros nomes de etiqueta de imagem (DW)');

// Foto de destaque da página do artigo
const page = `<html><head><meta charset="utf-8"><meta name="twitter:image" content="https://site.com/tw.jpg">
<meta content="https://site.com/og.jpg?a=1&amp;b=2" property="og:image"></head><body><meta property="og:image" content="https://x.com/corpo.jpg"></body>`;
ok(pageImage(page, 'https://site.com/noticia') === 'https://site.com/og.jpg?a=1&b=2', 'og:image (atributos em qualquer ordem), só do <head>');
ok(pageImage('<head><meta property="og:image" content="/img/capa.jpg"></head>', 'https://jornal.com.br/a/b') === 'https://jornal.com.br/img/capa.jpg',
    'og:image relativo');
ok(pageImage('<head><link rel="image_src" href="https://j.com/i.png"></head>', 'https://j.com/') === 'https://j.com/i.png', 'link image_src');
ok(pageImage('<head><title>sem foto</title></head>', 'https://j.com/') === null, 'página sem foto');

// Links diretos e busca da foto pela manchete
const story = {title: 'Câmara aprova reforma do ensino médio', link: 'https://news.google.com/rss/articles/CBMi',
    links: [{name: 'g1', link: 'https://news.google.com/rss/articles/X'}, {name: 'Folha', link: 'https://folha.uol.com.br/a'},
        {name: 'Bing', link: 'https://www.bing.com/news/apiclick.aspx?x'}, {name: 'Estadão', link: 'https://estadao.com.br/b'}], lang: 'pt'};
ok(directLinks(story).join() === 'https://folha.uol.com.br/a,https://estadao.com.br/b', 'links diretos: sem Google Notícias nem Bing');
ok(/bing\.com\/news\/search\?q=C%C3%A2mara%20aprova/.test(imageSearchURL(story)) && /cc=BR/.test(imageSearchURL(story)), 'busca no Bing pela manchete, no mercado do idioma');
ok(/q=Primer%20ministro/.test(imageSearchURL({title: 'Primeiro-ministro', original: 'Primer ministro anuncia', translatedFrom: 'es'})),
    'notícia traduzida: busca pelo título original');
const found = matchImage(story, [{title: 'Outra notícia sobre futebol', image: 'https://x/1.jpg'},
    {title: 'Câmara aprova a reforma do ensino médio; texto vai ao Senado', image: 'https://x/2.jpg', link: 'https://g1.globo.com/c'}]);
ok(found?.image === 'https://x/2.jpg' && found.link === 'https://g1.globo.com/c', 'Bing: a foto do resultado que é a mesma história');
ok(matchImage(story, [{title: 'Outra notícia sobre futebol', image: 'https://x/1.jpg'}]) === null, 'nenhum resultado parecido: sem foto');

// Tamanho pelo cabeçalho (nada é decodificado)
const read = name => new Uint8Array(fs.readFileSync(new URL(`./amostras/${name}`, import.meta.url)));
const sizes = ['amostra.jpeg', 'amostra.webp', 'amostra.gif'].map(n => imageSize(read(n)));
ok(sizes[0]?.type === 'jpeg' && sizes[0].width === 1280 && sizes[0].height === 720, `JPEG: ${JSON.stringify(sizes[0])}`);
ok(sizes[1]?.type === 'webp' && sizes[1].width === 1000 && sizes[1].height === 600, `WebP: ${JSON.stringify(sizes[1])}`);
ok(sizes[2]?.type === 'gif' && sizes[2].width === 640 && sizes[2].height === 360, `GIF: ${JSON.stringify(sizes[2])}`);
ok(imageSize(new TextEncoder().encode('<html><body>não é imagem</body></html>')) === null && imageSize(new Uint8Array(4)) === null,
    'HTML ou dados curtos: não é imagem');

// Plano de busca da foto: original no idioma e país dele, tradução no seu idioma, palavras-chave
const geo = {title: 'Trens entre Baku e Tbilisi ficam mais baratos', original: 'Baku-Tbilisi train services increase and fares drop',
    translatedFrom: 'en', cc: 'GE', related: [{title: 'Azerbaijan Railways adds Baku-Tbilisi trains'}]};
const plan = imageSearchPlan(geo, 'pt');
ok(plan.length === 3 && /q=Baku-Tbilisi%20train/.test(plan[0].url) && /setlang=pt/.test(plan[1].url) && /cc=BR/.test(plan[1].url) && plan[2].loose,
    `foto: três buscas (${plan.map(p => decodeURIComponent(p.url.split('q=')[1].split('&')[0])).join(' | ')})`);
const ka = imageSearchPlan({title: 'Parlamento aprova lei', original: 'პარლამენტმა კანონი მიიღო', translatedFrom: 'ka', cc: 'GE'}, 'pt');
ok(/setlang=ka/.test(ka[0].url) && /cc=GE/.test(ka[0].url) && ka.length === 2, 'idioma sem mercado do Bing: busca no idioma e no país da notícia, sem palavras-chave');
const viaVariant = matchImage(geo, [{title: 'Azerbaijan Railways adds more Baku-Tbilisi trains from today', link: 'https://georgiatoday.ge/x'}], plan[0].titles);
ok(viaVariant && viaVariant.image === null && viaVariant.link === 'https://georgiatoday.ge/x', 'resultado sem foto, parecido com outra versão: lê a foto da página do artigo');

console.log(fails ? `\n${fails} falha(s)` : '\nimagens: todos os testes passaram');
process.exit(fails ? 1 : 0);
