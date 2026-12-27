// Contexto da notícia por IA (Gemini, modelos Flash-Lite). Módulo puro: monta a requisição,
// interpreta a resposta e os erros. A rede, o cache e a chave ficam em news.js/extension.js.

import {_, LANGUAGES} from './i18n.js';

// Modelos em ordem de preferência. O Google restringiu a família 2.5 a quem já a usava
// antes (ela não foi descontinuada, mas chaves novas recebem "404 NOT_FOUND", mesmo com o
// modelo aparecendo na lista) e recomenda o 3.5 Flash-Lite ou o 3.8 Flash para projetos novos. Por isso a escolha é automática: o primeiro modelo que responder é lembrado.
// A família 3 controla o raciocínio por nível ("minimal" = o mais leve); a 2.5, por orçamento.
export const GEMINI_MODELS = [
    {id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', thinking: {thinkingLevel: 'minimal'}},
    {id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', thinking: {thinkingLevel: 'minimal'}},
    // Recomendado pelo Google para projetos novos, junto com o 3.5 Flash-Lite. Mais pesado:
    // o nível mínimo de raciocínio dele é "low".
    {id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', thinking: {thinkingLevel: 'low'}},
    {id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', thinking: {thinkingBudget: 0}, temperature: .3},
];
export const GEMINI_MODEL = GEMINI_MODELS[0].id;
export const geminiURL = (model = GEMINI_MODEL) =>
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
export const GEMINI_URL = geminiURL();

export function modelInfo(id) {
    return GEMINI_MODELS.find(m => m.id === id) ?? {id, label: id, thinking: null};
}

export function modelLabel(id) {
    return modelInfo(id).label;
}

// Ordem de tentativa: o modelo escolhido nas preferências (ou o último que funcionou)
// primeiro, depois os demais, sem os que já responderam "não disponível".
export function modelOrder(preferred, unavailable = new Set()) {
    const ids = GEMINI_MODELS.map(m => m.id);
    const first = preferred && preferred !== 'auto' ? [preferred] : [];
    return [...new Set([...first, ...ids])].filter(id => !unavailable.has(id));
}

function fold(text) {
    return String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// Identidade do contexto: a mesma história (mesmo título) gera um contexto só, seja aberta
// pelo cartão do país, seja pelo top 10. O dia entra na chave: amanhã a história pode ter mudado.
export function contextKey(story, lang = 'en', {grounding = false, model = 'auto', revision = 0} = {}) {
    const day = new Date(story.date || Date.now()).toISOString().slice(0, 10);
    return `${LANGUAGES[lang] ? lang : 'en'}|${day}|${JSON.stringify([story.country ?? '', grounding, model, revision])}|${fold(story.original || story.title).slice(0, 160)}`;
}

function clip(text, max) {
    const t = String(text).replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function dateLabel(ms) {
    if (!ms) return 'unknown';
    const d = new Date(ms);
    return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()} ` +
        `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}

// story: {title, original?, source?, date?, country? (nome), summary?, links?: [{name}],
//         related?: [título | {title, source?, summary?}]}
// O material vem do próprio Globo Vivo: as versões da mesma história que ele coletou em
// vários veículos, com os resumos. Assim o contexto se apoia em fatos de hoje sem depender
// da Pesquisa Google (que não é gratuita nos modelos 3.x).
export function buildContextRequest(story, {lang = 'en', grounding = false, today = Date.now(), model = GEMINI_MODEL,
    thinking = true} = {}) {
    // Instruções em inglês (as que os modelos seguem melhor), com o idioma da resposta.
    const language = LANGUAGES[lang]?.english ?? 'English';
    const system = 'You explain news to a curious, well-informed reader. ' +
        `Write in ${language}, in 2 or 3 short paragraphs (170 words max), with no headings, lists or markdown. ` +
        'Cover what happened, the background that helps understand it, why it matters and what to watch next. ' +
        'For what happened, rely on the material provided: headlines and summaries from several outlets, collected now. ' +
        'Use your general knowledge only for background, and say so when something is newer than what you know. ' +
        'Be factual and balanced; on political topics present the positions of each side without taking one. ' +
        'Do not invent names, numbers or dates that are not in the material or in your reliable knowledge.';
    const lines = [
        `Headline: ${story.title}`,
        story.original && story.original !== story.title ? `Original title: ${story.original}` : '',
        story.country ? `Country: ${story.country}` : '',
        story.source ? `Outlet: ${story.source}` : '',
        story.summary ? `Summary: ${clip(story.summary, 400)}` : '',
        `Published: ${dateLabel(story.date)}`,
        `Today: ${dateLabel(today)}`,
    ];
    // Versões da mesma história em outros veículos (até 8, no máximo ~2.400 caracteres).
    const related = [];
    let budget = 2400;
    for (const r of (story.related ?? []).slice(0, 8)) {
        const item = typeof r === 'string' ? {title: r} : r;
        if (!item?.title) continue;
        let line = `${item.title}${item.source ? ` (${item.source})` : ''}`;
        if (item.summary) line += ` Summary: ${clip(item.summary, 300)}`;
        if (line.length > budget) break;
        budget -= line.length;
        related.push(line);
    }
    if (related.length)
        lines.push(`The same story in other outlets:\n- ${related.join('\n- ')}`);
    const body = {
        systemInstruction: {parts: [{text: system}]},
        contents: [{role: 'user', parts: [{text: lines.filter(Boolean).join('\n')}]}],
        generationConfig: modelConfig(model, thinking, 700),
    };
    // Pesquisa no Google para embasar fatos recentes (o modelo conhece o mundo só até a data de corte).
    if (grounding) body.tools = [{google_search: {}}];
    return {url: geminiURL(model), body};
}

// Raciocínio no mínimo: resposta direta, menos tokens e mais rápida. A família 3 pede a
// temperatura padrão (1.0); só a 2.5 recebe temperatura baixa.
function modelConfig(model, thinking, maxOutputTokens) {
    const info = modelInfo(model);
    const config = {maxOutputTokens};
    if (info.temperature !== undefined) config.temperature = info.temperature;
    if (thinking && info.thinking) config.thinkingConfig = {...info.thinking};
    return config;
}

// Pedido mínimo para conferir chave e modelo nas preferências (gasta 1 pedido da cota).
export function buildPingRequest(model = GEMINI_MODEL, thinking = true) {
    return {url: geminiURL(model), body: {
        contents: [{role: 'user', parts: [{text: 'Responda apenas: ok'}]}],
        generationConfig: modelConfig(model, thinking, 16),
    }};
}

export function parseGeminiResponse(text) {
    const json = JSON.parse(text);
    const candidate = json?.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    const answer = parts.map(p => (typeof p.text === 'string' ? p.text : '')).join('').trim()
        .replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#+\s*/gm, '').replace(/\n{3,}/g, '\n\n');
    if (!answer) {
        const reason = candidate?.finishReason ?? json?.promptFeedback?.blockReason ?? 'sem resposta';
        const e = new Error(`no text from the AI (${reason})`);
        e.kind = 'blocked';
        throw e;
    }
    const sources = [];
    const seen = new Set();
    for (const chunk of candidate?.groundingMetadata?.groundingChunks ?? []) {
        const uri = chunk?.web?.uri, title = chunk?.web?.title;
        if (!uri || !/^https:\/\//.test(uri) || seen.has(title || uri)) continue;
        seen.add(title || uri);
        sources.push({name: title || uri, link: uri});
        if (sources.length >= 5) break;
    }
    // Sugestões de pesquisa: os termos de uso pedem que as respostas embasadas na Pesquisa
    // Google venham acompanhadas delas. O Shell não desenha o HTML pronto (searchEntryPoint),
    // então elas viram links para a mesma pesquisa no Google.
    const queries = [...new Set((candidate?.groundingMetadata?.webSearchQueries ?? [])
        .filter(q => typeof q === 'string' && q.trim()).map(q => q.trim()))].slice(0, 4);
    return {text: answer, sources, queries, grounded: sources.length > 0 || queries.length > 0};
}

// Erros da API em categorias que decidem o que fazer depois (sem repetir pedidos inúteis).
export function parseGeminiError(status, text) {
    let message = '', retryMs = 0, reason = '';
    try {
        const json = JSON.parse(text);
        message = json?.error?.message ?? '';
        reason = json?.error?.status ?? '';
        for (const d of json?.error?.details ?? []) {
            if (typeof d?.retryDelay === 'string') retryMs = Math.round(parseFloat(d.retryDelay) * 1000) || 0;
            if (d?.reason) reason = `${reason} ${d.reason}`;
        }
    } catch (_e) { /* corpo não-JSON */ }
    const lower = `${message} ${reason}`.toLowerCase();
    let kind = 'server';
    // Pesquisa Google indisponível para a conta (ex.: sem faturamento nos modelos 3.x):
    // vem antes de "limite" e "chave", para a extensão só repetir o pedido sem a pesquisa.
    // ("billing" também aparece no aviso comum de cota estourada: aí é limite, não pesquisa.)
    if (/google_search|grounding|search tool|search is not/.test(lower) || (/billing/.test(lower) && !/quota/.test(lower))) kind = 'grounding';
    else if (status === 429 || /resource_exhausted|quota/.test(lower)) kind = 'rate';
    else if (/api key|api_key|permission_denied|unauthenticated/.test(lower) || status === 401 || status === 403) kind = 'key';
    // Modelo inexistente ou restrito para esta chave (ex.: família 2.5 para chaves novas).
    else if (status === 404 || /not_found|is not found|no longer available|not supported for generatecontent/.test(lower)) kind = 'model';
    else if (status === 400 && /thinking/.test(lower)) kind = 'config';
    else if (status === 400 && /search|grounding|tool/.test(lower)) kind = 'grounding';
    else if (status === 400) kind = 'request';
    const e = new Error(message || `HTTP ${status}`);
    e.kind = kind;
    e.retryMs = kind === 'rate' ? Math.max(retryMs, 30000) : 0;
    return e;
}

export const CONTEXT_MESSAGES = {
    get nokey() { return _('To see the context, add a Gemini API key in the Globo Vivo preferences.'); },
    get key() { return _('The Gemini API key was refused. Check the key in the preferences.'); },
    get rate() { return _('The Gemini API usage limit was reached. Try again in a moment.'); },
    get blocked() { return _('The AI did not generate a context for this story.'); },
    get offline() { return _('No internet connection.'); },
    get timeout() { return _('The AI took too long to answer. Try again.'); },
    get server() { return _('The Gemini service did not respond properly right now.'); },
    get request() { return _('The request to Gemini was refused.'); },
    get model() { return _('No Gemini model is available for this key. Check the project in Google AI Studio or choose another model in the preferences.'); },
}

// ---------- tradução de manchetes por IA ----------
// Um pedido para várias manchetes (o top 10 inteiro, ou a manchete do país e as outras).
// O tradutor automático já deu uma versão; a IA reescreve como uma redação escreveria no
// idioma: natural, fiel, sem acrescentar nada. Resposta em JSON (uma lista, na mesma ordem).
// items: [{text, from}] (from: código do idioma ou 'auto').
export function buildTranslateRequest(items, {to = 'pt', model = GEMINI_MODEL, thinking = true, country = ''} = {}) {
    const language = LANGUAGES[to]?.english ?? 'English';
    const system = `You translate news headlines into ${language}, the way a professional ${language}-language newsroom would write them. ` +
        'Keep the meaning, names, numbers and tone exactly; do not add, explain or soften anything. ' +
        `Use natural ${language} headline style (sentence case, present tense for recent events, no final period), ` +
        `the usual ${language} names for countries, cities, leaders and institutions, and the ${language} punctuation and quotation marks. ` +
        'If a headline is already in that language, return it unchanged. ' +
        'Answer only with a JSON array of strings, one per headline, in the same order.';
    const lines = items.map((it, i) => `${i + 1}. [${it.from || 'auto'}] ${String(it.text).replace(/\s+/g, ' ').trim()}`);
    const body = {
        systemInstruction: {parts: [{text: system}]},
        contents: [{role: 'user', parts: [{text: `${country ? `Country: ${country}\n` : ''}Headlines:\n${lines.join('\n')}`}]}],
        generationConfig: {...modelConfig(model, thinking, 120 + 90 * items.length), responseMimeType: 'application/json'},
    };
    return {url: geminiURL(model), body};
}

// → lista de traduções (null onde a resposta não serve), ou erro se nada veio.
export function parseTranslateResponse(text, count) {
    const {text: answer} = parseGeminiResponse(text);
    let list;
    try {
        list = JSON.parse(answer.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch (_e) {
        list = null;
    }
    if (Array.isArray(list) && list.every(x => typeof x === 'object' && x)) list = list.map(x => x.translation ?? x.text ?? x.title ?? null);
    if (!Array.isArray(list) || list.length !== count) {
        const e = new Error('unexpected translation answer');
        e.kind = 'request';
        throw e;
    }
    return list.map(x => (typeof x === 'string' && x.trim() ? x.replace(/\s+/g, ' ').trim() : null));
}
