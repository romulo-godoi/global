// Tradução das manchetes: preparo, acabamento, filtros e o pedido de tradução por IA.
// Uso: node testes/traduz.test.mjs
import './traducao.mjs';
import {prepareHeadline, polishTranslation, acceptable, scriptLang, sourceLanguage, textWeight} from '../traduz.js';
import {buildTranslateRequest, parseTranslateResponse} from '../contexto.js';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FALHA:', m); } else console.log('ok -', m); };

// Antes de traduzir
ok(prepareHeadline('Israel And Hamas Agree To New Ceasefire Talks In Cairo', 'en') === 'Israel and Hamas agree to new ceasefire talks in Cairo',
    'Title Case vira frase comum, nomes próprios ficam');
ok(prepareHeadline('Trump Says US Will Impose Tariffs On Brazil') === 'Trump says US will impose tariffs on Brazil', 'siglas e nomes mantidos');
ok(prepareHeadline('BREAKING: FIRE DESTROYS HISTORIC MUSEUM, SAYS UN') === 'Breaking: fire destroys historic museum, says UN', 'caixa alta vira frase, siglas ficam');
ok(prepareHeadline('Lula diz que vai ao Japão em março') === 'Lula diz que vai ao Japão em março', 'manchete normal não muda');
ok(prepareHeadline('Global Markets: Stocks Fall As Oil Rises', 'en') === 'Global markets: Stocks fall as oil rises', 'depois de dois-pontos, começo de frase');

// Depois
ok(polishTranslation('Israel e Hamas concordam com novas negociações , diz "fonte" .', 'Israel and Hamas agree', 'pt') ===
    'Israel e Hamas concordam com novas negociações, diz “fonte”', 'pt: espaços, aspas curvas, sem ponto final');
ok(polishTranslation('Israël et le Hamas: "accord"', 'x', 'fr') === 'Israël et le Hamas : « accord »', 'fr: espaço antes de dois-pontos e aspas « »');
ok(polishTranslation('"Wir sind bereit", sagt Merz', 'x', 'de') === '„Wir sind bereit“, sagt Merz', 'de: aspas „ “');
ok(polishTranslation('trump fala sobre a Venezuela', 'Trump talks about Venezuela', 'pt') === 'Trump fala sobre a Venezuela', 'primeira letra maiúscula');
ok(polishTranslation('Termina a greve.', 'Strike ends!', 'pt') === 'Termina a greve.', 'mantém o ponto quando o original terminava em pontuação');

// Filtros
ok(!acceptable('MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY', 'Hello world'), 'aviso do MyMemory descartado');
ok(!acceptable('Hello world', 'hello world') && !acceptable('', 'x') && !acceptable('Sim', 'A very long headline about something important'),
    'igual, vazia ou curta demais: descartada');
ok(acceptable('Olá, mundo', 'Hello, world'), 'tradução normal aceita');
// Chinês e japonês: poucos caracteres dizem muito (o bug da 4.5: a tradução era descartada)
ok(acceptable('Primeiro-ministro anuncia pacote econômico de 20 trilhões de ienes', '首相、20兆円規模の経済対策を表明'), 'japonês → português aceito');
ok(acceptable('Xi Jinping e Trump se reúnem em Busan e discutem tarifas e terras raras', '习近平同特朗普在釜山会晤'), 'chinês curto → português longo aceito');
ok(acceptable('Ceasefire talks resume in Seoul', '서울에서 휴전 협상 재개'), 'coreano aceito');
ok(!acceptable('Sim', '首相、20兆円規模の経済対策を表明する方針を固めた'), 'tradução curta demais ainda é descartada');
ok(textWeight('東京') === 7 && textWeight('abc') === 3, 'peso dos ideogramas');
// Idioma de origem
ok(sourceLanguage('首相が経済対策を表明', null, 'zh') === 'ja', 'kana: japonês, mesmo se o tradutor disser chinês');
ok(sourceLanguage('首相表明経済対策', 'ja') === 'ja' && sourceLanguage('首相表明经济对策', 'zh-CN') === 'zh-CN', 'só ideogramas: vale o idioma da fonte');
ok(sourceLanguage('首相表明経済対策', 'en', 'ja') === 'ja', 'idioma declarado incompatível com a escrita: vale o detectado');
ok(sourceLanguage('Выборы в Украине', 'uk') === 'uk' && sourceLanguage('Выборы', 'en') === 'ru', 'cirílico: ucraniano declarado ou russo');
ok(sourceLanguage('Hello', 'en', 'fr') === 'en' && sourceLanguage('Hello', null, 'fr') === 'fr', 'escrita latina: declarado, senão detectado');
ok(scriptLang('Выборы в Грузии') === 'ru' && scriptLang('საქართველო') === 'ka' && scriptLang('東京') === 'zh' && scriptLang('東京で地震が発生') === 'ja' &&
    scriptLang('Hello') === null, 'idioma pela escrita');

// Pedido à IA
const {url, body} = buildTranslateRequest([{text: 'Baku-Tbilisi trains increase', from: 'en'}, {text: 'Выборы в Грузии', from: 'ru'}],
    {to: 'pt', model: 'gemini-3.5-flash-lite', country: 'Geórgia'});
const prompt = body.contents[0].parts[0].text;
ok(/gemini-3\.5-flash-lite:generateContent$/.test(url) && body.generationConfig.responseMimeType === 'application/json' &&
    /Portuguese/.test(body.systemInstruction.parts[0].text), 'pedido em JSON, com o idioma de destino');
ok(/1\. \[en\] Baku-Tbilisi/.test(prompt) && /2\. \[ru\]/.test(prompt) && /Country: Geórgia/.test(prompt), 'manchetes numeradas, com o idioma e o país');
const answer = JSON.stringify({candidates: [{content: {parts: [{text: '["Mais trens entre Baku e Tbilisi", "Eleições na Geórgia"]'}]}}]});
const parsed = parseTranslateResponse(answer, 2);
ok(parsed[0] === 'Mais trens entre Baku e Tbilisi' && parsed[1] === 'Eleições na Geórgia', 'resposta lida na mesma ordem');
let threw = false;
try { parseTranslateResponse(JSON.stringify({candidates: [{content: {parts: [{text: '["só uma"]'}]}}]}), 2); } catch (e) { threw = e.kind === 'request'; }
ok(threw, 'resposta com número errado de manchetes: recusada (fica a tradução automática)');
const fenced = parseTranslateResponse(JSON.stringify({candidates: [{content: {parts: [{text: '```json\n["Um", ""]\n```'}]}}]}), 2);
ok(fenced[0] === 'Um' && fenced[1] === null, 'aceita a resposta entre ``` e ignora itens vazios');

console.log(fails ? `\n${fails} falha(s)` : '\ntradução: todos os testes passaram');
process.exit(fails ? 1 : 0);
