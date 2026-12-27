// Idiomas, país e unidades: catálogos, plurais, nomes dos países, buscas por idioma e
// reconhecimento de países nas manchetes. Uso: node testes/idiomas.test.mjs
import fs from 'node:fs';
import {useLanguage} from './traducao.mjs';
import {_, ngettext, fmt, LANGUAGES, resolveLang, systemLang, localeCountry, parseMo, supportedLang} from '../i18n.js';
import {nameFor, buildCountryMatcher, buildPlan, worldPlan, searchEdition, bingMarket} from '../sources.js';
import {resolveUnits, temperature, speed, weatherSentence, eventLabel} from '../clima.js';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FALHA:', m); } else console.log('ok -', m); };
const data = JSON.parse(fs.readFileSync(new URL('../countries.json', import.meta.url)));
const all = [...data.polygons, ...data.markers];
const byCode = new Map(all.map(c => [c.c, c]));

// Escolha do idioma
ok(resolveLang('auto', ['pt_BR.UTF-8', 'pt_BR', 'pt', 'C']) === 'pt', 'auto: idioma do sistema');
ok(resolveLang('auto', ['ja_JP.UTF-8', 'ja', 'C']) === 'en' && resolveLang('', []) === 'en', 'auto sem idioma suportado: inglês');
ok(resolveLang('ru', ['pt_BR']) === 'ru' && resolveLang('pt-BR', []) === 'pt', 'escolha explícita (e o valor antigo pt-BR) vale');
ok(systemLang(['de_AT.UTF-8', 'de_AT', 'de']) === 'de' && supportedLang('fr_CA') === 'fr', 'variantes regionais caem no idioma base');
ok(localeCountry(['pt_BR.UTF-8', 'pt']) === 'BR' && localeCountry(['C']) === null, 'país sugerido pelo idioma do sistema');
ok(Object.keys(LANGUAGES).join() === 'pt,en,es,fr,de,ru', 'seis idiomas');

// Catálogos: todos completos, com os mesmos marcadores do inglês
const template = fs.readFileSync(new URL('../po/globo-vivo.pot', import.meta.url), 'utf8');
const ids = new Set([...template.matchAll(/^msgid "(.+)"$/gm)].map(m => m[1]));
for (const lang of ['pt', 'es', 'fr', 'de', 'ru']) {
    const dir = lang === 'pt' ? 'pt_BR' : lang;
    const catalog = parseMo(new Uint8Array(fs.readFileSync(new URL(`../locale/${dir}/LC_MESSAGES/globo-vivo.mo`, import.meta.url))));
    const marks = t => [...new Set(t.match(/\{\w+\}/g) ?? [])].sort().join();
    const bad = [...catalog].filter(([id, forms]) => !forms[0] || (forms.length === 1 && marks(forms[0]) !== marks(id)));
    ok(catalog.size >= ids.size - 1 && !bad.length, `${lang}: ${catalog.size} textos traduzidos, marcadores conferidos${bad.length ? `: ${bad.map(b => b[0]).join(' | ')}` : ''}`);
}

// Plurais
useLanguage('ru');
const days = n => fmt(ngettext('{n} day', '{n} days', n), {n});
ok([1, 2, 5, 11, 21, 22, 25].map(days).join(', ') === '1 день, 2 дня, 5 дней, 11 дней, 21 день, 22 дня, 25 дней', 'russo: três formas de plural');
useLanguage('fr');
ok(days(0) === '0 jour' && days(1) === '1 jour' && days(2) === '2 jours', 'francês: 0 e 1 no singular');
useLanguage('en');
ok(days(1) === '1 day' && _('Refresh') === 'Refresh', 'inglês: os textos do código');
useLanguage('es');
ok(_('World headlines') === 'Titulares del mundo', 'espanhol');
useLanguage('pt');

// Nomes dos países
const de = byCode.get('DE'), jp = byCode.get('JP'), us = byCode.get('US');
ok(nameFor(de, 'pt') === 'Alemanha' && nameFor(de, 'en') === 'Germany' && nameFor(de, 'de') === 'Deutschland', 'nomes: pt, en e o nome nativo');
ok(nameFor(jp, 'fr') === 'Japon' && nameFor(jp, 'es') === 'Japón' && nameFor(jp, 'ru') === 'Япония', 'nomes pelo CLDR (fr, es, ru)');
ok(nameFor(us, 'ru') === 'Соединенные Штаты' || nameFor(us, 'ru') === 'США', `nome russo dos EUA: ${nameFor(us, 'ru')}`);

// Buscas no idioma escolhido e no país do usuário
ok(searchEdition('de', 'AT')[0] === 'AT' && searchEdition('de', 'BR')[0] === 'DE', 'Google Notícias: edição do seu país quando fala o idioma');
ok(bingMarket('es', 'MX')[0] === 'es-MX' && bingMarket('fr', 'US')[0] === 'fr-FR', 'Bing: mercado do idioma e do país');
const plan = buildPlan(byCode.get('JP'), {lang: 'ru', home: 'RU'});
ok(plan.some(st => /hl=ru/.test(st.url)), 'manchete do Japão buscada também em russo');
const world = worldPlan({lang: 'fr', home: 'CA'});
ok(/gl=CA/.test(world[0].url) && /hl=fr/.test(world[0].url) && world.some(st => st.id === 'world-en'), 'mundo: edição francesa do Canadá e reserva em inglês');

const nat = worldPlan({lang: 'en', home: 'BR', perspective: 'national'});
ok(nat[0].id === 'world-home' && /gl=BR/.test(nat[0].url) && nat[0].lang === 'pt', 'nacional em outro idioma: a edição do seu país (traduzida)');
ok(worldPlan({lang: 'pt', home: 'BR', perspective: 'national'})[0].id === 'world', 'nacional no idioma do país: a edição de sempre');
ok(worldPlan({lang: 'en', home: 'BR'})[0].id === 'world', 'internacional: reserva no seu idioma');

// Países reconhecidos nas manchetes em outros idiomas
const match = {};
for (const lang of ['de', 'fr', 'es', 'ru']) match[lang] = buildCountryMatcher(all, [lang]);
ok(match.de('Russlands Armee rückt vor') === 'RU' && match.de('Wahlen in Frankreich') === 'FR', 'alemão: genitivo e nome alemão');
ok(match.fr('Le Japon frappé par un séisme') === 'JP' && match.es('Elecciones en Alemania') === 'DE', 'francês e espanhol');
ok(match.ru('Выборы в Германии') === 'DE' && match.ru('Удар по Украине') === 'UA' && match.ru('Санкции США') === 'US', 'russo: casos e sigla');
ok(buildCountryMatcher(all)('Brasil vence a Argentina') === 'BR', 'sem idioma a mais: continua como antes');

// Unidades
ok(resolveUnits('auto', 'US') === 'imperial' && resolveUnits('auto', 'BR') === 'metric' && resolveUnits('metric', 'US') === 'metric', 'unidades: auto pelo país, escolha vale');
ok(temperature(30, 'imperial') === '86 °F' && temperature(30) === '30 °C', 'temperatura');
useLanguage('en');
ok(speed(100, 'imperial') === '62 mph' && speed(100) === '100 km/h', 'velocidade');
ok(eventLabel({type: 'wind', gust: 120}, 'imperial') === 'Windstorm: gusts of 75 mph', 'evento em unidades imperiais');
ok(weatherSentence({temp: 20, code: 0, isDay: true, feels: 20, wind: 5, min: 10, max: 25, rainChance: 0}, 'imperial') ===
    'Now: 68 °F, clear sky. Today: 50 to 77 °F.', 'frase do tempo em °F');
useLanguage('pt');

console.log(fails ? `\n${fails} falha(s)` : '\nidiomas: todos os testes passaram');
process.exit(fails ? 1 : 0);
