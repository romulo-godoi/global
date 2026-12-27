// Contexto por IA (montagem do pedido e leitura das respostas). Uso: node testes/contexto.test.mjs
import './traducao.mjs';
import {GEMINI_URL, GEMINI_MODELS, modelOrder, buildPingRequest, contextKey, buildContextRequest, parseGeminiResponse, parseGeminiError, CONTEXT_MESSAGES} from '../contexto.js';
import {storyLinks} from '../sources.js';
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FALHA:', m); } else console.log('ok -', m); };
const throws = (fn) => { try { fn(); return null; } catch (e) { return e; } };

const day = Date.UTC(2026, 10, 1, 15, 0);
const story = {title: 'Câmara aprova reforma do ensino médio', original: null, source: 'g1', date: day, country: 'Brasil',
    related: ['Deputados aprovam novo ensino médio', 'Reforma passa na Câmara', '', 'Texto vai ao Senado', 'Quinta', 'Sexta']};

// Chave do cache: mesma história = mesmo contexto, seja do cartão ou do top 10.
ok(contextKey(story) === contextKey({...story, related: [], source: 'Folha'}), 'mesma manchete, mesma chave (fonte e relacionadas não contam)');
ok(contextKey(story) === contextKey({...story, title: 'CÂMARA aprova: reforma do ensino médio!'}), 'chave ignora maiúsculas, acentos e pontuação');
ok(contextKey(story, 'pt') !== contextKey(story, 'en') && contextKey(story, 'ru') !== contextKey(story, 'de'), 'chave separa os idiomas');
ok(contextKey(story) !== contextKey({...story, date: day + 86400000}), 'outro dia, outra chave');
ok(contextKey({title: 'Tradução', original: 'Original'}) === contextKey({title: 'Outra tradução', original: 'Original'}),
    'notícia traduzida: a chave vem do título original');

// Pedido
const {url, body} = buildContextRequest(story, {today: day, lang: 'pt'});
ok(url === GEMINI_URL && /gemini-3\.5-flash-lite:generateContent$/.test(url), 'modelo padrão: Gemini 3.5 Flash-Lite (o 2.5 está restrito para chaves novas)');
ok(!/key=/.test(url), 'chave nunca vai na URL');
const prompt = body.contents[0].parts[0].text;
ok(/Headline: Câmara aprova/.test(prompt) && /Country: Brasil/.test(prompt) && /Outlet: g1/.test(prompt), 'pedido leva manchete, país e veículo');
ok(/01\/11\/2026 15:00 UTC/.test(prompt), 'pedido leva a data');
ok((prompt.match(/\n- /g) ?? []).length === 5, 'manchetes relacionadas, sem vazias');
ok(/Write in Brazilian Portuguese/.test(body.systemInstruction.parts[0].text) && /170 words/.test(body.systemInstruction.parts[0].text),
    'instrução: português, curto');
for (const [lang, name] of [['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['ru', 'Russian']])
    ok(new RegExp(`Write in ${name}`).test(buildContextRequest(story, {lang}).body.systemInstruction.parts[0].text), `resposta em ${name}`);
ok(/without taking one/.test(body.systemInstruction.parts[0].text), 'instrução: equilíbrio em temas políticos');
ok(body.generationConfig.thinkingConfig.thinkingLevel === 'minimal' && body.generationConfig.temperature === undefined &&
    body.generationConfig.maxOutputTokens <= 800, 'família 3: raciocínio mínimo, temperatura padrão, saída limitada');
const old = buildContextRequest(story, {model: 'gemini-2.5-flash-lite'}).body.generationConfig;
ok(old.thinkingConfig.thinkingBudget === 0 && old.temperature === .3, 'família 2.5: orçamento de raciocínio 0');
ok(!buildContextRequest(story, {thinking: false}).body.generationConfig.thinkingConfig, 'sem o ajuste de raciocínio, se o modelo recusar');
ok(modelOrder('auto').join() === GEMINI_MODELS.map(m => m.id).join() && modelOrder('gemini-2.5-flash-lite')[0] === 'gemini-2.5-flash-lite' &&
    !modelOrder('auto', new Set(['gemini-3.5-flash-lite'])).includes('gemini-3.5-flash-lite'), 'ordem dos modelos: escolhido primeiro, indisponíveis fora');
ok(buildPingRequest('gemini-3.1-flash-lite').body.generationConfig.maxOutputTokens <= 16 && !buildPingRequest().body.tools, 'verificação: pedido mínimo, sem pesquisa');
ok(!body.tools, 'Pesquisa Google desligada por padrão (paga nos modelos 3.x)');
ok(buildContextRequest(story, {grounding: true}).body.tools?.[0]?.google_search, 'Pesquisa Google opcional');
const rich = buildContextRequest({...story, summary: 'A proposta unifica tributos sobre consumo.',
    related: [{title: 'Reforma passa na Câmara', source: 'Folha', summary: 'Texto teve 382 votos a favor.'}, 'Título antigo em texto']},
    {today: day}).body.contents[0].parts[0].text;
ok(/Summary: A proposta unifica/.test(rich) && /Reforma passa na Câmara \(Folha\) Summary: Texto teve 382 votos/.test(rich) &&
    /- Título antigo em texto/.test(rich), 'material coletado (resumos e versões de outros veículos) vai no pedido');
ok(/rely on the material provided/.test(body.systemInstruction.parts[0].text) && /only for background/.test(body.systemInstruction.parts[0].text), 'instrução: fatos do material coletado, conhecimento só para antecedentes');
ok(/^You explain/.test(buildContextRequest(story, {lang: 'en'}).body.systemInstruction.parts[0].text), 'inglês quando o idioma é inglês');

// Resposta
const res = parseGeminiResponse(JSON.stringify({candidates: [{content: {parts: [{text: '**Contexto:** primeiro.\n\n\n\nSegundo.'}]},
    groundingMetadata: {groundingChunks: [
        {web: {uri: 'https://vertexaisearch.cloud.google.com/a', title: 'bbc.com'}},
        {web: {uri: 'https://vertexaisearch.cloud.google.com/b', title: 'bbc.com'}},
        {web: {uri: 'http://inseguro.com', title: 'inseguro.com'}},
        {web: {uri: 'https://vertexaisearch.cloud.google.com/c', title: 'g1.globo.com'}}]}}]}));
ok(res.text === 'Contexto: primeiro.\n\nSegundo.', `markdown removido: ${JSON.stringify(res.text)}`);
ok(res.grounded && res.sources.map(s => s.name).join() === 'bbc.com,g1.globo.com', 'fontes da pesquisa: só https, sem repetir');
const withQueries = parseGeminiResponse(JSON.stringify({candidates: [{content: {parts: [{text: 'x'}]},
    groundingMetadata: {webSearchQueries: ['reforma ensino médio Câmara', 'reforma ensino médio Câmara', ' ', 'Senado ensino médio'],
        searchEntryPoint: {renderedContent: '<div>…</div>'}}}]}));
ok(withQueries.queries.join('|') === 'reforma ensino médio Câmara|Senado ensino médio', 'sugestões de pesquisa, sem repetir');
const plain = parseGeminiResponse(JSON.stringify({candidates: [{content: {parts: [{text: 'Só texto.'}]}}]}));
ok(!plain.grounded && plain.sources.length === 0, 'sem pesquisa: sem fontes');
const blocked = throws(() => parseGeminiResponse(JSON.stringify({candidates: [{finishReason: 'SAFETY'}]})));
ok(blocked?.kind === 'blocked' && /SAFETY/.test(blocked.message), 'resposta vazia: "blocked"');
ok(throws(() => parseGeminiResponse(JSON.stringify({promptFeedback: {blockReason: 'OTHER'}})))?.kind === 'blocked', 'pedido bloqueado: "blocked"');

// Erros
const err = (status, error) => parseGeminiError(status, JSON.stringify({error}));
ok(err(400, {status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.'}).kind === 'key', '400 chave inválida → key');
ok(err(403, {status: 'PERMISSION_DENIED', message: 'Generative Language API has not been used'}).kind === 'key', '403 → key');
const rate = err(429, {status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded', details: [{retryDelay: '12s'}]});
ok(rate.kind === 'rate' && rate.retryMs === 30000, 'limite → rate, espera mínima de 30 s');
ok(err(429, {status: 'RESOURCE_EXHAUSTED', details: [{retryDelay: '57.5s'}]}).retryMs === 57500, 'espera indicada pela API');
ok(err(400, {status: 'INVALID_ARGUMENT', message: 'Search Grounding is not supported for this model'}).kind === 'grounding', 'sem pesquisa → grounding');
ok(err(400, {status: 'INVALID_ARGUMENT', message: 'contents is empty'}).kind === 'request', 'pedido inválido → request');
ok(err(400, {status: 'FAILED_PRECONDITION', message: 'Grounding with Google Search requires billing to be enabled'}).kind === 'grounding', 'pesquisa paga sem faturamento → grounding (repete sem ela)');
ok(err(429, {status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota, please check your plan and billing details.'}).kind === 'rate', 'cota estourada continua sendo limite');
ok(err(404, {code: 404, status: 'NOT_FOUND', message: 'models/gemini-2.5-flash-lite is not found for API version v1beta, or is not supported for generateContent.'}).kind === 'model',
    '404 NOT_FOUND → modelo indisponível (tenta o próximo)');
ok(err(400, {status: 'INVALID_ARGUMENT', message: 'Unknown name "thinkingLevel" at generation_config.thinking_config'}).kind === 'config', 'parâmetro de raciocínio recusado → config');
ok(parseGeminiError(503, 'Service Unavailable').kind === 'server', 'corpo não-JSON → server');
ok(['nokey', 'key', 'rate', 'blocked', 'offline', 'timeout', 'server', 'request'].every(k => CONTEXT_MESSAGES[k]), 'mensagem para cada erro');

// Links das fontes da notícia
const rep = {outlet: 'g1', link: 'https://g1.globo.com/a'};
const members = [rep, {outlet: 'Folha', link: 'https://folha.uol.com.br/b'}, {outlet: 'g1', link: 'https://g1.globo.com/c'},
    {outlet: 'Estadão', link: 'http://inseguro.com/d'}, ...'abcdefgh'.split('').map(x => ({outlet: `V${x}`, link: `https://${x}.com/`}))];
const links = storyLinks(members, rep);
ok(links[0].name === 'g1' && links[0].link === rep.link, 'a fonte principal vem primeiro');
ok(new Set(links.map(l => l.name)).size === links.length, 'um link por veículo');
ok(links.length <= 6 && links.every(l => l.link.startsWith('https://')), 'no máximo 6, só https');

console.log(fails ? `${fails} falha(s)` : 'contexto: todos os testes passaram');
process.exit(fails ? 1 : 0);
