// Catálogo de fontes do Globo Vivo (módulo puro, testado com Node).
//
// - Manchetes do mundo: redações e edições do Google Notícias de 7 regiões, em inglês
//   (língua comum, para comparar títulos sem traduzir). Cada fonte tem um nível:
//   1 = essencial, 2 = equilibrada (padrão), 3 = só na análise completa.
//   Fontes com RSS próprio têm uma reserva ("alt"): a mesma redação pela busca do Google
//   Notícias (site:), usada quando o RSS falha ou está pausado.
// - Imprensa de cada país: os principais veículos nacionais, consultados numa busca só
//   do Google Notícias (site:a OR site:b …): várias redações por um único pedido.
// - Suas fontes: feeds RSS adicionados nas preferências (para um país ou para o mundo).

import {N_} from './i18n.js';

const SEARCH_EDITION = {en: ['US', 'en', 'en-US'], gb: ['GB', 'en', 'en-GB']};

function newsSearch(query, [cc, ceid, hl], window = '1d') {
    const q = encodeURIComponent(`${query} when:${window}`);
    return `https://news.google.com/rss/search?q=${q}&hl=${hl}&gl=${cc}&ceid=${cc}:${ceid}`;
}

// Mesma redação pela busca do Google Notícias (ordem por relevância, não editorial).
export function siteSearch(domains, edition = SEARCH_EDITION.en, window = '1d') {
    const list = Array.isArray(domains) ? domains : [domains];
    return newsSearch(list.map(d => `site:${d}`).join(' OR '), edition, window);
}

const googleWorld = (cc, hl) =>
    `https://news.google.com/rss/headlines/section/topic/WORLD?hl=${hl}&gl=${cc}&ceid=${cc}:en`;

// Regiões (em inglês no código; traduzidas na hora de mostrar).
export const REGIONS = [N_('Europe'), N_('North America'), N_('Latin America'), N_('Middle East'), N_('Africa'), N_('Asia'), N_('Oceania')];

// weight: 1 = redação com RSS em ordem editorial; .7 = edição do Google (agrega outros
// veículos); .75 = redação pela busca do Google (ordem por relevância).
const G = .7, S = .75;
export const WORLD_SOURCES = [
    // Europa
    {id: 'bbc', name: 'BBC', region: 'Europe', weight: 1, tier: 1, url: 'https://feeds.bbci.co.uk/news/world/rss.xml', alt: siteSearch('bbc.com', SEARCH_EDITION.gb)},
    {id: 'guardian', name: 'The Guardian', region: 'Europe', weight: 1, tier: 1, url: 'https://www.theguardian.com/world/rss', alt: siteSearch('theguardian.com', SEARCH_EDITION.gb)},
    {id: 'dw', name: 'DW', region: 'Europe', weight: 1, tier: 1, url: 'https://rss.dw.com/rdf/rss-en-top', alt: siteSearch('dw.com')},
    {id: 'f24', name: 'France 24', region: 'Europe', weight: 1, tier: 1, url: 'https://www.france24.com/en/rss', alt: siteSearch('france24.com')},
    {id: 'g-gb', name: 'Google News UK', region: 'Europe', weight: G, tier: 1, url: googleWorld('GB', 'en-GB')},
    {id: 'reuters', name: 'Reuters', region: 'Europe', weight: S, tier: 2, url: siteSearch('reuters.com')},
    {id: 'euronews', name: 'Euronews', region: 'Europe', weight: S, tier: 3, url: siteSearch('euronews.com', SEARCH_EDITION.gb)},
    // América do Norte
    {id: 'npr', name: 'NPR', region: 'North America', weight: 1, tier: 1, url: 'https://feeds.npr.org/1004/rss.xml', alt: siteSearch('npr.org')},
    {id: 'g-us', name: 'Google News US', region: 'North America', weight: G, tier: 1, url: googleWorld('US', 'en-US')},
    {id: 'nyt', name: 'The New York Times', region: 'North America', weight: 1, tier: 2, url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', alt: siteSearch('nytimes.com')},
    {id: 'ap', name: 'Associated Press', region: 'North America', weight: S, tier: 2, url: siteSearch('apnews.com')},
    {id: 'cbc', name: 'CBC', region: 'North America', weight: 1, tier: 2, url: 'https://rss.cbc.ca/lineup/world.xml', alt: siteSearch('cbc.ca')},
    {id: 'g-ca', name: 'Google News Canada', region: 'North America', weight: G, tier: 2, url: googleWorld('CA', 'en-CA')},
    {id: 'wapo', name: 'The Washington Post', region: 'North America', weight: S, tier: 3, url: siteSearch('washingtonpost.com')},
    // América Latina
    {id: 'merco', name: 'MercoPress', region: 'Latin America', weight: 1, tier: 1, url: 'https://en.mercopress.com/rss/', alt: siteSearch('en.mercopress.com')},
    {id: 'batimes', name: 'Buenos Aires Times', region: 'Latin America', weight: 1, tier: 2, url: 'https://www.batimes.com.ar/feed', alt: siteSearch('batimes.com.ar')},
    {id: 'mexnews', name: 'Mexico News Daily', region: 'Latin America', weight: S, tier: 2, url: siteSearch('mexiconewsdaily.com')},
    {id: 'riotimes', name: 'The Rio Times', region: 'Latin America', weight: S, tier: 3, url: siteSearch('riotimesonline.com')},
    {id: 'ticotimes', name: 'The Tico Times', region: 'Latin America', weight: S, tier: 3, url: siteSearch('ticotimes.net')},
    // Oriente Médio
    {id: 'aj', name: 'Al Jazeera', region: 'Middle East', weight: 1, tier: 1, url: 'https://www.aljazeera.com/xml/rss/all.xml', alt: siteSearch('aljazeera.com')},
    {id: 'national', name: 'The National (UAE)', region: 'Middle East', weight: S, tier: 2, url: siteSearch('thenationalnews.com')},
    {id: 'haaretz', name: 'Haaretz', region: 'Middle East', weight: S, tier: 2, url: siteSearch('haaretz.com')},
    {id: 'arabnews', name: 'Arab News', region: 'Middle East', weight: S, tier: 3, url: siteSearch('arabnews.com')},
    {id: 'sabah', name: 'Daily Sabah (Turkey)', region: 'Middle East', weight: S, tier: 3, url: siteSearch('dailysabah.com')},
    // África
    {id: 'africanews', name: 'Africanews', region: 'Africa', weight: 1, tier: 1, url: 'https://www.africanews.com/feed/rss', alt: siteSearch('africanews.com')},
    {id: 'g-za', name: 'Google News South Africa', region: 'Africa', weight: G, tier: 1, url: googleWorld('ZA', 'en-ZA')},
    {id: 'g-ng', name: 'Google News Nigeria', region: 'Africa', weight: G, tier: 2, url: googleWorld('NG', 'en-NG')},
    {id: 'news24', name: 'News24', region: 'Africa', weight: S, tier: 2, url: siteSearch('news24.com')},
    {id: 'nation', name: 'Nation (Kenya)', region: 'Africa', weight: S, tier: 3, url: siteSearch('nation.africa')},
    {id: 'premium', name: 'Premium Times (Nigeria)', region: 'Africa', weight: S, tier: 3, url: siteSearch('premiumtimesng.com')},
    // Ásia
    {id: 'scmp', name: 'South China Morning Post', region: 'Asia', weight: 1, tier: 1, url: 'https://www.scmp.com/rss/91/feed', alt: siteSearch('scmp.com')},
    {id: 'hindu', name: 'The Hindu', region: 'Asia', weight: 1, tier: 1, url: 'https://www.thehindu.com/news/international/feeder/default.rss', alt: siteSearch('thehindu.com')},
    {id: 'g-in', name: 'Google News India', region: 'Asia', weight: G, tier: 1, url: googleWorld('IN', 'en-IN')},
    {id: 'g-sg', name: 'Google News Singapore', region: 'Asia', weight: G, tier: 2, url: googleWorld('SG', 'en-SG')},
    {id: 'cna', name: 'CNA (Singapore)', region: 'Asia', weight: S, tier: 2, url: siteSearch('channelnewsasia.com')},
    {id: 'japantimes', name: 'The Japan Times', region: 'Asia', weight: S, tier: 2, url: siteSearch('japantimes.co.jp')},
    {id: 'koreaherald', name: 'The Korea Herald', region: 'Asia', weight: S, tier: 3, url: siteSearch('koreaherald.com')},
    {id: 'toi', name: 'The Times of India', region: 'Asia', weight: S, tier: 3, url: siteSearch('timesofindia.indiatimes.com')},
    // Oceania
    {id: 'g-au', name: 'Google News Australia', region: 'Oceania', weight: G, tier: 1, url: googleWorld('AU', 'en-AU')},
    {id: 'abc-au', name: 'ABC (Australia)', region: 'Oceania', weight: S, tier: 2, url: siteSearch('abc.net.au')},
    {id: 'rnz', name: 'RNZ (New Zealand)', region: 'Oceania', weight: 1, tier: 2, url: 'https://www.rnz.co.nz/rss/world.xml', alt: siteSearch('rnz.co.nz')},
    {id: 'nzherald', name: 'NZ Herald', region: 'Oceania', weight: S, tier: 3, url: siteSearch('nzherald.co.nz')},
];

// Profundidade da análise: quantas fontes consultar.
export const DEPTHS = {
    quick: {tier: 1, label: N_('Quick')},
    balanced: {tier: 2, label: N_('Balanced')},
    thorough: {tier: 3, label: N_('Thorough')},
};

export function depthOf(options = {}) {
    return DEPTHS[options.depth] ? options.depth : 'balanced';
}

// Principais veículos de cada país: [domínio, nome]. Domínios mudam pouco (ao contrário
// dos endereços de RSS), e a busca do Google Notícias os reúne num pedido só.
export const NATIONAL_PRESS = {
    // América do Sul e Central
    BR: [['g1.globo.com', 'g1'], ['folha.uol.com.br', 'Folha de S.Paulo'], ['estadao.com.br', 'Estadão'], ['oglobo.globo.com', 'O Globo'],
        ['cnnbrasil.com.br', 'CNN Brasil'], ['agenciabrasil.ebc.com.br', 'Agência Brasil'], ['valor.globo.com', 'Valor Econômico'], ['uol.com.br', 'UOL']],
    AR: [['clarin.com', 'Clarín'], ['lanacion.com.ar', 'La Nación'], ['infobae.com', 'Infobae'], ['pagina12.com.ar', 'Página/12'], ['perfil.com', 'Perfil']],
    CL: [['emol.com', 'El Mercurio'], ['latercera.com', 'La Tercera'], ['biobiochile.cl', 'BioBioChile'], ['cooperativa.cl', 'Cooperativa']],
    CO: [['eltiempo.com', 'El Tiempo'], ['elespectador.com', 'El Espectador'], ['semana.com', 'Semana']],
    PE: [['elcomercio.pe', 'El Comercio'], ['larepublica.pe', 'La República'], ['rpp.pe', 'RPP']],
    UY: [['elpais.com.uy', 'El País'], ['elobservador.com.uy', 'El Observador'], ['montevideo.com.uy', 'Montevideo Portal']],
    PY: [['abc.com.py', 'ABC Color'], ['ultimahora.com', 'Última Hora'], ['lanacion.com.py', 'La Nación']],
    BO: [['eldeber.com.bo', 'El Deber'], ['la-razon.com', 'La Razón'], ['opinion.com.bo', 'Opinión']],
    EC: [['elcomercio.com', 'El Comercio'], ['eluniverso.com', 'El Universo'], ['primicias.ec', 'Primicias']],
    VE: [['efectococuyo.com', 'Efecto Cocuyo'], ['elnacional.com', 'El Nacional'], ['ultimasnoticias.com.ve', 'Últimas Noticias']],
    MX: [['eluniversal.com.mx', 'El Universal'], ['milenio.com', 'Milenio'], ['jornada.com.mx', 'La Jornada'], ['proceso.com.mx', 'Proceso'],
        ['excelsior.com.mx', 'Excélsior'], ['elfinanciero.com.mx', 'El Financiero']],
    CU: [['granma.cu', 'Granma'], ['cubadebate.cu', 'Cubadebate'], ['14ymedio.com', '14ymedio']],
    // América do Norte
    US: [['apnews.com', 'Associated Press'], ['nytimes.com', 'The New York Times'], ['washingtonpost.com', 'The Washington Post'],
        ['npr.org', 'NPR'], ['wsj.com', 'The Wall Street Journal'], ['cnn.com', 'CNN'], ['usatoday.com', 'USA Today'], ['foxnews.com', 'Fox News']],
    CA: [['cbc.ca', 'CBC'], ['theglobeandmail.com', 'The Globe and Mail'], ['thestar.com', 'Toronto Star'], ['nationalpost.com', 'National Post'],
        ['lapresse.ca', 'La Presse'], ['radio-canada.ca', 'Radio-Canada']],
    // Europa
    PT: [['publico.pt', 'Público'], ['expresso.pt', 'Expresso'], ['rtp.pt', 'RTP'], ['observador.pt', 'Observador'], ['dn.pt', 'Diário de Notícias'],
        ['jn.pt', 'Jornal de Notícias'], ['sicnoticias.pt', 'SIC Notícias']],
    GB: [['bbc.co.uk', 'BBC'], ['theguardian.com', 'The Guardian'], ['thetimes.com', 'The Times'], ['telegraph.co.uk', 'The Telegraph'],
        ['independent.co.uk', 'The Independent'], ['ft.com', 'Financial Times'], ['news.sky.com', 'Sky News']],
    IE: [['irishtimes.com', 'The Irish Times'], ['rte.ie', 'RTÉ'], ['independent.ie', 'Irish Independent']],
    FR: [['lemonde.fr', 'Le Monde'], ['lefigaro.fr', 'Le Figaro'], ['liberation.fr', 'Libération'], ['francetvinfo.fr', 'franceinfo'],
        ['lesechos.fr', 'Les Echos'], ['leparisien.fr', 'Le Parisien']],
    DE: [['spiegel.de', 'Der Spiegel'], ['faz.net', 'FAZ'], ['sueddeutsche.de', 'Süddeutsche Zeitung'], ['zeit.de', 'Die Zeit'],
        ['tagesschau.de', 'Tagesschau'], ['welt.de', 'Die Welt'], ['handelsblatt.com', 'Handelsblatt']],
    ES: [['elpais.com', 'El País'], ['elmundo.es', 'El Mundo'], ['abc.es', 'ABC'], ['lavanguardia.com', 'La Vanguardia'], ['rtve.es', 'RTVE'],
        ['eldiario.es', 'elDiario.es']],
    IT: [['corriere.it', 'Corriere della Sera'], ['repubblica.it', 'la Repubblica'], ['lastampa.it', 'La Stampa'], ['ilsole24ore.com', 'Il Sole 24 Ore'],
        ['ansa.it', 'ANSA'], ['rainews.it', 'RaiNews']],
    NL: [['nos.nl', 'NOS'], ['nrc.nl', 'NRC'], ['volkskrant.nl', 'de Volkskrant'], ['telegraaf.nl', 'De Telegraaf']],
    BE: [['lesoir.be', 'Le Soir'], ['standaard.be', 'De Standaard'], ['rtbf.be', 'RTBF'], ['vrt.be', 'VRT']],
    CH: [['nzz.ch', 'NZZ'], ['srf.ch', 'SRF'], ['letemps.ch', 'Le Temps'], ['tagesanzeiger.ch', 'Tages-Anzeiger']],
    AT: [['derstandard.at', 'Der Standard'], ['diepresse.com', 'Die Presse'], ['orf.at', 'ORF']],
    PL: [['wyborcza.pl', 'Gazeta Wyborcza'], ['rp.pl', 'Rzeczpospolita'], ['tvn24.pl', 'TVN24'], ['onet.pl', 'Onet']],
    SE: [['dn.se', 'Dagens Nyheter'], ['svd.se', 'Svenska Dagbladet'], ['svt.se', 'SVT']],
    NO: [['nrk.no', 'NRK'], ['aftenposten.no', 'Aftenposten'], ['vg.no', 'VG']],
    DK: [['dr.dk', 'DR'], ['politiken.dk', 'Politiken'], ['berlingske.dk', 'Berlingske']],
    FI: [['yle.fi', 'Yle'], ['hs.fi', 'Helsingin Sanomat']],
    GR: [['ekathimerini.com', 'Kathimerini'], ['kathimerini.gr', 'Καθημερινή'], ['naftemporiki.gr', 'Naftemporiki']],
    UA: [['pravda.com.ua', 'Ukrainska Pravda'], ['kyivindependent.com', 'The Kyiv Independent'], ['ukrinform.ua', 'Ukrinform'], ['suspilne.media', 'Suspilne']],
    RU: [['tass.ru', 'TASS'], ['kommersant.ru', 'Kommersant'], ['rbc.ru', 'RBC'], ['interfax.ru', 'Interfax'], ['meduza.io', 'Meduza']],
    GE: [['civil.ge', 'Civil Georgia'], ['interpressnews.ge', 'InterPressNews'], ['agenda.ge', 'Agenda.ge'], ['georgiatoday.ge', 'Georgia Today'],
        ['1tv.ge', '1TV'], ['netgazeti.ge', 'Netgazeti'], ['bm.ge', 'Business Media Georgia']],
    AM: [['armenpress.am', 'Armenpress'], ['news.am', 'News.am'], ['azatutyun.am', 'Azatutyun']],
    AZ: [['apa.az', 'APA'], ['report.az', 'Report.az'], ['trend.az', 'Trend']],
    TR: [['hurriyet.com.tr', 'Hürriyet'], ['sozcu.com.tr', 'Sözcü'], ['aa.com.tr', 'Anadolu'], ['cumhuriyet.com.tr', 'Cumhuriyet'], ['dailysabah.com', 'Daily Sabah']],
    // Oriente Médio e África
    IL: [['haaretz.co.il', 'Haaretz'], ['ynet.co.il', 'Ynet'], ['timesofisrael.com', 'The Times of Israel'], ['maariv.co.il', 'Maariv']],
    PS: [['wafa.ps', 'WAFA'], ['alquds.com', 'Al-Quds']],
    IR: [['irna.ir', 'IRNA'], ['tehrantimes.com', 'Tehran Times'], ['iranintl.com', 'Iran International']],
    SA: [['arabnews.com', 'Arab News'], ['okaz.com.sa', 'Okaz'], ['spa.gov.sa', 'SPA']],
    AE: [['thenationalnews.com', 'The National'], ['gulfnews.com', 'Gulf News'], ['khaleejtimes.com', 'Khaleej Times']],
    JO: [['jordantimes.com', 'The Jordan Times'], ['petra.gov.jo', 'Petra'], ['ammonnews.net', 'Ammon News'], ['royanews.tv', 'Roya News']],
    LB: [['lorientlejour.com', "L'Orient-Le Jour"], ['naharnet.com', 'Naharnet'], ['annahar.com', 'Annahar'], ['lbcgroup.tv', 'LBCI']],
    EG: [['ahram.org.eg', 'Al-Ahram'], ['youm7.com', 'Youm7'], ['masrawy.com', 'Masrawy']],
    ZA: [['news24.com', 'News24'], ['iol.co.za', 'IOL'], ['timeslive.co.za', 'TimesLIVE'], ['dailymaverick.co.za', 'Daily Maverick']],
    NG: [['punchng.com', 'Punch'], ['premiumtimesng.com', 'Premium Times'], ['vanguardngr.com', 'Vanguard'], ['guardian.ng', 'The Guardian Nigeria']],
    KE: [['nation.africa', 'Nation'], ['standardmedia.co.ke', 'The Standard'], ['the-star.co.ke', 'The Star']],
    AO: [['jornaldeangola.ao', 'Jornal de Angola'], ['novojornal.co.ao', 'Novo Jornal'], ['angop.ao', 'ANGOP']],
    MZ: [['opais.co.mz', 'O País'], ['jornalnoticias.co.mz', 'Notícias'], ['cartamz.com', 'Carta de Moçambique']],
    // Ásia e Oceania
    JP: [['nhk.or.jp', 'NHK'], ['asahi.com', 'Asahi Shimbun'], ['yomiuri.co.jp', 'Yomiuri Shimbun'], ['mainichi.jp', 'Mainichi'], ['nikkei.com', 'Nikkei'],
        ['japantimes.co.jp', 'The Japan Times']],
    CN: [['xinhuanet.com', 'Xinhua'], ['chinadaily.com.cn', 'China Daily'], ['scmp.com', 'South China Morning Post'], ['caixinglobal.com', 'Caixin'],
        ['globaltimes.cn', 'Global Times']],
    TW: [['taipeitimes.com', 'Taipei Times'], ['focustaiwan.tw', 'Focus Taiwan'], ['udn.com', 'United Daily News'], ['ltn.com.tw', 'Liberty Times']],
    KR: [['yna.co.kr', 'Yonhap'], ['chosun.com', 'Chosun Ilbo'], ['hani.co.kr', 'Hankyoreh'], ['joongang.co.kr', 'JoongAng'], ['koreaherald.com', 'The Korea Herald']],
    IN: [['thehindu.com', 'The Hindu'], ['indianexpress.com', 'The Indian Express'], ['hindustantimes.com', 'Hindustan Times'],
        ['timesofindia.indiatimes.com', 'The Times of India'], ['ndtv.com', 'NDTV']],
    PK: [['dawn.com', 'Dawn'], ['geo.tv', 'Geo News'], ['tribune.com.pk', 'The Express Tribune']],
    BD: [['thedailystar.net', 'The Daily Star'], ['prothomalo.com', 'Prothom Alo']],
    ID: [['kompas.com', 'Kompas'], ['tempo.co', 'Tempo'], ['detik.com', 'detikcom'], ['thejakartapost.com', 'The Jakarta Post']],
    PH: [['inquirer.net', 'Inquirer'], ['philstar.com', 'Philstar'], ['rappler.com', 'Rappler']],
    VN: [['vnexpress.net', 'VnExpress'], ['tuoitre.vn', 'Tuổi Trẻ']],
    TH: [['bangkokpost.com', 'Bangkok Post'], ['thairath.co.th', 'Thairath'], ['nationthailand.com', 'The Nation']],
    MY: [['thestar.com.my', 'The Star'], ['malaysiakini.com', 'Malaysiakini'], ['nst.com.my', 'New Straits Times']],
    SG: [['straitstimes.com', 'The Straits Times'], ['channelnewsasia.com', 'CNA'], ['todayonline.com', 'TODAY']],
    AU: [['abc.net.au', 'ABC'], ['smh.com.au', 'The Sydney Morning Herald'], ['theaustralian.com.au', 'The Australian'], ['news.com.au', 'news.com.au']],
    NZ: [['rnz.co.nz', 'RNZ'], ['nzherald.co.nz', 'NZ Herald'], ['stuff.co.nz', 'Stuff']],
};

export const pressId = (cc, domain) => `press:${cc}:${domain}`;

// Veículos nacionais habilitados de um país (domínios).
export function pressFor(cc, disabled = new Set()) {
    return (NATIONAL_PRESS[cc] ?? []).filter(([domain]) => !disabled.has(pressId(cc, domain))).map(([domain]) => domain);
}

export function pressName(cc, host) {
    const h = String(host ?? '').toLowerCase().replace(/^www\./, '');
    return (NATIONAL_PRESS[cc] ?? []).find(([d]) => h === d || h.endsWith(`.${d}`))?.[1] ?? null;
}

export function isPressHost(host, domains) {
    const h = String(host ?? '').toLowerCase().replace(/^www\./, '');
    return !!h && domains.some(d => h === d || h.endsWith(`.${d}`) || d.endsWith(`.${h}`));
}

// Fontes do mundo para a profundidade escolhida, sem as desligadas, mais as suas.
export function worldSources(options = {}) {
    const tier = DEPTHS[depthOf(options)].tier;
    const disabled = options.disabled ?? new Set();
    const list = WORLD_SOURCES.filter(s => s.tier <= tier && !disabled.has(s.id));
    for (const c of customSources(options.custom, '@mundo'))
        list.push({id: c.id, name: c.name, region: null, weight: .9, tier: 1, url: c.url, custom: true});
    return list;
}

// ---------- suas fontes ----------
export const MAX_CUSTOM = 40;

export function customId(url) {
    let h = 5381;
    for (const ch of String(url)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
    return `custom:${h.toString(36)}`;
}

export function validFeedUrl(url) {
    return /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(\/[^\s]*)?$/i.test(String(url ?? '').trim());
}

// Texto JSON das preferências → lista validada [{id, name, url, country}].
export function parseCustomSources(text) {
    let list;
    try { list = JSON.parse(text || '[]'); } catch (_e) { return []; }
    if (!Array.isArray(list)) return [];
    const out = [], seen = new Set();
    for (const s of list) {
        const url = String(s?.url ?? '').trim();
        const country = String(s?.country ?? '');
        if (!validFeedUrl(url) || !(country === '@mundo' || /^[A-Z]{2}$/.test(country))) continue;
        const id = customId(url);
        if (seen.has(`${id}|${country}`)) continue;
        seen.add(`${id}|${country}`);
        out.push({id, url, country, name: String(s?.name ?? '').trim().slice(0, 60) || hostName(url)});
        if (out.length >= MAX_CUSTOM) break;
    }
    return out;
}

export function customSources(list, country) {
    return (list ?? []).filter(s => s.country === country);
}

function hostName(url) {
    return /^https:\/\/(?:www\.)?([^/:?#]+)/i.exec(url)?.[1] ?? url;
}

// Assinatura curta das escolhas de fontes: entra na chave do cache, para que mudar as
// fontes nas preferências gere uma nova consulta (e não reaproveite o resultado antigo).
export function sourcesTag(options = {}) {
    const parts = [depthOf(options), [...(options.disabled ?? [])].sort().join(','),
        (options.custom ?? []).map(c => `${c.country}>${c.id}`).sort().join(',')];
    let h = 5381;
    for (const ch of parts.join('|')) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
    return h.toString(36);
}
