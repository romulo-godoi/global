// Tradução de manchetes: preparo do texto antes do tradutor e acabamento depois, para a
// manchete traduzida soar como uma manchete escrita no idioma. Módulo puro, testável com Node.

// Palavras comuns do inglês que, em manchetes no estilo "Title Case", aparecem com
// maiúscula sem ser nomes próprios. Em minúsculas, o tradutor não as toma por nomes.
const EN_COMMON = new Set(`a about above across after again against ahead all almost alone along also amid among an and another
any are around as at away back bad be been before behind being below best better between big bill bills both but by call calls
can case cases change cut cuts close could crisis day days deal deals death deaths despite did do does down during each early
end ends even ever every fall falls far fear fears few fight fights final fire first five for four free from front full gets
give gives go goes good got great group growth half has have he head heads help her here high his hit hits home how if in
into is it its just key kill kills killed know last late law laws lead leads least left less like likely live long look
looks lost low major make makes man many may men more most move moves much must near new news next night no not now of off
on once one only open or other our out over own part past people plan plans power president probe push rate rates record
report reports rise rises risk rule rules run runs said says season second see seen set sets she should show shows since
six so some soon start state states still stop strike strikes such take takes talks tax ten than that the their them then
there these they third this those three through to today top toward towards trade two under until up us use vote votes
war was way we week were what when where which while who why will win wins with without woman women world would year years
yet you agree agrees agreed ceasefire impose imposes tariff tariffs warn warns warned slam slams vow vows urge urges face faces
seek seeks eye eyes back backs block blocks approve approves approved reject rejects rejected announce announces announced launch
launches unveil unveils spark sparks trigger triggers threaten threatens threat threats accuse accuses accused arrest arrests
arrested charge charges charged sue sues ban bans delay delays extend extends resume resumes suspend suspends sign signs signed
meet meets visit visits summit election elections poll polls protest protests protesters attack attacks troops army military
police court judge ruling trial government minister ministers prime leader leaders party parliament congress senate budget
economy inflation prices price oil gas market markets stocks bank banks aid storm hurricane flood floods earthquake quake
wildfire wildfires heat drought climate rain snow children kids family families dead injured missing rescue hospital
virus outbreak vaccine school schools students workers jobs union hostages hostage peace nuclear missile missiles drone
drones border migrants refugees plane crash train ship boat says said tells told calls called plans planned seeks sought
claims claim win won lose loses lost fails failed hits hit kills killed dies died rises rose falls fell surges surge drops
drop amid among against official officials sources source talks deal deals talks agreement agreements rally rallies
crackdown investigation investigations scandal reform reforms law lawmakers bill vote voters city capital country nation
national region regional north south east west northern southern eastern western new old over under`.split(/\s+/).filter(Boolean));

// Siglas mantidas em maiúsculas quando a manchete inteira vem em caixa alta.
const ACRONYMS = new Set(`EUA EUA. ONU UE EU US USA UK NATO OTAN OMS WHO FMI IMF PIB GDP STF STJ PF PT PL PSDB MDB PSOL FBI CIA NASA IA AI
UN COP G7 G20 BRICS OPEP OPEC ONG NGO CEO PM MP IDF RSF UNICEF UNESCO FIFA UEFA NBA NFL F1 CNN BBC TV URSS FARC PCC MST SUS INSS
IBGE BC BCE ECB FED OEA OAS UNRWA AIEA IAEA DNA HIV COVID TSE CPI ENEM`.split(/\s+/));

// Aspas de cada idioma (abre, fecha).
const QUOTES = {pt: ['“', '”'], en: ['“', '”'], es: ['«', '»'], fr: ['« ', ' »'], de: ['„', '“'], ru: ['«', '»']};

function isLetter(ch) {
    return /\p{L}/u.test(ch ?? '');
}

// Idioma pela escrita, quando ela não deixa dúvida (cirílico → russo; ucraniano e búlgaro
// também usam cirílico, por isso o tradutor ainda detecta). Latim → null (indefinido).
export function scriptLang(text) {
    const t = String(text ?? '');
    if (/\p{Script=Georgian}/u.test(t)) return 'ka';
    if (/\p{Script=Arabic}/u.test(t)) return 'ar';
    if (/\p{Script=Hebrew}/u.test(t)) return 'he';
    if (/\p{Script=Hangul}/u.test(t)) return 'ko';
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(t)) return 'ja';
    if (/\p{Script=Han}/u.test(t)) return 'zh';
    if (/\p{Script=Thai}/u.test(t)) return 'th';
    if (/\p{Script=Greek}/u.test(t)) return 'el';
    if (/\p{Script=Armenian}/u.test(t)) return 'hy';
    if (/\p{Script=Devanagari}/u.test(t)) return 'hi';
    if (/\p{Script=Cyrillic}/u.test(t)) return 'ru';
    return null;
}

// Manchete em CAIXA ALTA (mais de 70% das letras) → só a primeira maiúscula, mantendo
// siglas curtas (EUA, ONU, NATO).
function unshout(text) {
    const letters = [...text].filter(isLetter);
    const upper = letters.filter(ch => ch === ch.toUpperCase() && ch !== ch.toLowerCase());
    if (letters.length < 12 || upper.length / letters.length < .7) return text;
    const lowered = text.replace(/\p{L}[\p{L}\d]*/gu, w => (ACRONYMS.has(w) ? w : w.toLowerCase()));
    return lowered.replace(/^(\P{L}*)(\p{L})/u, (_m, pre, ch) => pre + ch.toUpperCase());
}

// "Israel And Hamas Agree To New Talks" → "Israel and Hamas agree to new talks": só palavras
// comuns perdem a maiúscula; nomes próprios ficam como estão.
function sentenceCase(text) {
    const words = text.split(/\s+/);
    const long = words.filter(w => /^\p{L}{4,}/u.test(w));
    const capped = long.filter(w => /^\p{Lu}/u.test(w));
    if (long.length < 4 || capped.length / long.length < .75) return text;
    return words.map((w, i) => {
        if (i === 0) return w;
        const m = /^(\p{Lu})(\p{Ll}+)(\P{L}*)$/u.exec(w);
        if (!m) return w;
        const lower = (m[1] + m[2]).toLowerCase();
        // Depois de dois-pontos, o que vem é começo de frase.
        if (/[:—–]$/.test(words[i - 1])) return w;
        return EN_COMMON.has(lower) ? lower + m[3] : w;
    }).join(' ');
}

// Texto que vai para o tradutor.
export function prepareHeadline(text, from = 'auto') {
    let t = String(text ?? '').replace(/\s+/g, ' ').trim();
    t = unshout(t);
    if (from === 'en' || (from === 'auto' && !scriptLang(t))) t = sentenceCase(t);
    return t;
}

// Acabamento da tradução: espaços, aspas do idioma, primeira letra maiúscula, sem ponto
// final quando o original não tinha (manchetes não terminam em ponto).
export function polishTranslation(text, original, to = 'pt') {
    let t = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!t) return t;
    // Espaços antes de pontuação que o tradutor às vezes deixa ("Brasil , diz"); o francês
    // pede espaço antes de : ; ! ?
    t = to === 'fr'
        ? t.replace(/\s+([,.)])/g, '$1').replace(/\s*([:;!?])(?=\s|$)/g, ' $1')
        : t.replace(/\s+([,.;:!?)])/g, '$1');
    t = t.replace(/([(«„“])\s+/g, '$1').replace(/\s+([»”])/g, '$1');
    // Aspas retas → as do idioma.
    const [open, close] = QUOTES[to] ?? QUOTES.en;
    let inside = false;
    t = t.replace(/"/g, () => {
        inside = !inside;
        return inside ? open : close;
    });
    if (to === 'fr') t = t.replace(/«\s*/g, '« ').replace(/\s*»/g, ' »');
    if (!/[.!?…]\s*$/.test(original ?? '') && /[^.]\.$/.test(t)) t = t.slice(0, -1);
    t = t.replace(/^(\P{L}*)(\p{Ll})/u, (_m, pre, ch) => pre + ch.toUpperCase());
    return t;
}

// A tradução serve? Descarta vazias, avisos dos serviços, as que voltaram iguais e as de
// tamanho absurdo (sinal de texto trocado ou cortado).
export function acceptable(text, original) {
    const t = String(text ?? '').trim();
    const o = String(original ?? '').trim();
    if (!t || /MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID LANGUAGE PAIR|PLEASE SELECT TWO DISTINCT LANGUAGES/i.test(t)) return false;
    if (t.toLowerCase() === o.toLowerCase()) return false;
    const ratio = textWeight(t) / Math.max(1, textWeight(o));
    return ratio > .3 && ratio < 3.2;
}

// Tamanho de um texto em "letras latinas": um ideograma (chinês, japonês) ou uma sílaba
// coreana diz o que três ou quatro letras dizem. Sem esse peso, a tradução de uma manchete
// japonesa de 17 caracteres (66 em português) parecia absurda e era descartada.
export function textWeight(text) {
    let weight = 0;
    for (const ch of String(text ?? '')) {
        if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)) weight += 3.5;
        else if (/\p{Script=Hangul}/u.test(ch)) weight += 2.5;
        else if (/[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(ch)) weight += 1.5;
        else weight += 1;
    }
    return weight;
}

// Idioma de origem de uma manchete: a escrita decide quando é exclusiva de um idioma
// (kana → japonês, hangul → coreano). Ideogramas sem kana podem ser japonês ou chinês, e o
// cirílico serve a vários idiomas: aí vale o idioma declarado pela fonte ou o detectado
// pelo tradutor, se for compatível com a escrita.
const SCRIPT_FAMILY = {zh: ['zh', 'ja', 'zh-CN', 'zh-TW'], ru: ['ru', 'uk', 'bg', 'sr', 'mk', 'be', 'kk', 'ky', 'mn', 'tg']};
export function sourceLanguage(text, declared = null, detected = null) {
    const script = scriptLang(text);
    const fits = lang => lang && (!script || (SCRIPT_FAMILY[script] ?? [script]).some(l => l === lang || l.split('-')[0] === lang.split('-')[0]));
    if (script && !SCRIPT_FAMILY[script]) return script;
    if (fits(declared)) return declared;
    if (fits(detected)) return detected;
    return script ?? declared ?? detected ?? null;
}
