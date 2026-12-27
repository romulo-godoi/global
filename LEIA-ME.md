# Globo Vivo — 4.6.3

Extensão para **GNOME Shell 50 e 51**. Desenha um globo terrestre sobre o papel de parede, **atrás das janelas**, com dia e noite em tempo real, o tempo, os eventos extremos e a manchete do dia de cada país. A descrição em inglês (para a loja) está em `README.md`.

## 4.6.3 — revisão de 27 de dezembro de 2026

- O voo usa uma área fixa durante o movimento e reaproveita a decoração em resolução reduzida quando o raio muda. Ao pousar, volta à resolução da tela. Com as animações desativadas no GNOME, a mudança é imediata.
- Super + Shift + G leva à busca. Com o campo vazio, pressione ↓ para controlar o globo. Use as setas para girar, + e − para ampliar ou reduzir, Enter para abrir o país central, F para alternar o favorito, / para pesquisar e Esc para soltar o foco. O atalho depende de estar livre na sessão.
- O leitor de RSS e Atom interrompe a leitura no limite de entradas e aproveita itens completos de feeds grandes. A consulta internacional reutiliza respostas com ETag ou Last-Modified na mesma sessão. O clima tem prazo de 60 segundos para a grade e 15 segundos para um ponto. Medições vazias não substituem a grade.
- Falhas ao iniciar desfazem a ativação. A revisão também trata cancelamentos e falhas no painel mundial, na leitura da chave e nas preferências. O cache de contexto passa a distinguir país, modelo solicitado, pesquisa e revisão da chave.
- O identificador permanece igual. O instalador preserva as configurações do usuário.

**Verificação desta versão.** Testes de lógica, simulação do Shell e da rede, compilação do esquema e instalação em pasta temporária. Os tempos de versões anteriores não medem esta atualização. Ainda falta medir a fluidez em sessão GNOME e conferir o foco com o Orca.

## 4.6.2 — revisão de estabilidade

- O arraste reutiliza os pontos projetados e mantém os cabos curtos visíveis. Os nomes dos favoritos e seus relógios reaparecem ao fim do movimento.
- O clima pode ser salvo na primeira execução. A busca detalhada de eventos alcança latitudes acima de 60°.
- A apresentação inicial adia consultas e permite rolar o conteúdo em telas baixas.
- A limpeza do cache inclui fotos, traduções, clima e cabos. Se a extensão estiver desativada, ela atende ao pedido na próxima ativação.
- A atualização usa o mesmo identificador e mantém as preferências. O instalador confere os módulos e o ícone antes de trocar a versão.

## 4.6.1: mais leve, mais esperta e correções

Nenhuma função nem aparência mudou; nenhum texto novo (as traduções são as mesmas da 4.6).

**Mais esperta com a rede e com o relógio.**
- **A rede voltou:** o que ficou sem atualizar por falta dela (top 10, tempo, favoritos, cabos e o cartão do país aberto) é buscado em segundos. Antes, só no intervalo seguinte: ao ligar o computador ou desbloquear a tela com o Wi-Fi ainda conectando, o painel ficava em "Sem atualização agora" por até 30 minutos.
- **Depois de suspender:** os temporizadores contam só o tempo acordado. Ao acordar, cada atualização confere a própria idade pela hora do sistema e busca só o que venceu. Vale para quem não bloqueia a tela ao suspender (com bloqueio, a extensão já era reiniciada).
- **Lista do cache:** quando o top 10 vem do cache ainda em dia (logo depois de desbloquear a tela), a próxima busca é quando ele vence, e não um intervalo inteiro depois (a lista chegava a ficar com o dobro da idade).
- **Dados móveis:** em conexão tarifada, o top 10 se atualiza sozinho três vezes menos (cada busca consulta dezenas de fontes). O botão Atualizar continua imediato.
- **Idioma dos pedidos:** o cabeçalho Accept-Language agora é o do idioma escolhido. Antes ia sempre "pt-BR", para qualquer usuário.

**Correções.**
- **Painel preso em "Atualizando…":** limpar o cache nas preferências durante uma busca do top 10 deixava o painel parado, com o botão Atualizar desligado, até o intervalo seguinte. Agora a busca é refeita na hora.
- **Opção mudada durante a busca:** trocar idioma, fontes, profundidade ou perspectiva enquanto o top 10 carregava era ignorado até o intervalo seguinte. Agora o top 10 é refeito assim que a busca em andamento termina.
- **Relógio de cada minuto:** depois de suspender, os horários no globo e no top 10 passavam a virar com até 59 s de atraso. Agora o relógio se acerta pela hora do sistema a cada volta.
- **Acentos em feeds que não são UTF-8:** fontes suas com RSS em ISO-8859-1, windows-1251, Shift_JIS etc. apareciam com "�" no lugar dos acentos. Agora a codificação declarada é usada, e só quando o texto não é UTF-8 válido (um cabeçalho errado do servidor nunca estraga um feed que já funcionava).
- **Dois monitores:** a terra e os cabos tinham um cache só, disputado pelos dois globos; o quadro de cada minuto era sempre redesenhado por inteiro nos dois. Agora cada monitor tem o seu.
- **Noite e nuvens na borda da tela:** com zoom, clareavam numa faixa fina no alto e à esquerda da tela.
- **Bloquear e desbloquear rápido:** uma busca interrompida pela metade não mexe mais no estado da ativação seguinte, e os dados derivados (detecção de países, eventos, índice dos cabos) são soltos ao desativar.
- **Limpeza:** a espera curta pelas fontes lentas agora acaba junto com a consulta (não sobra temporizador depois de desativar), e o tempo do mesmo ponto pedido duas vezes ao mesmo tempo vira um pedido só.

**Mais leve.** Medido fora do GNOME, com um Cairo de mentira que conta as chamadas de desenho (`testes/simulador/desenho.mjs`): é o lado JavaScript do quadro; o tempo de pintar os pixels não entra nessa conta e precisa do `gjs -m testes/desempenho.js` na sua sessão.

| Por quadro (grade, nomes, tempo e ~620 cabos ligados) | 4.6 | 4.6.1 |
|---|---|---|
| Quadro de cada minuto, chamadas ao Cairo | ~7.000 | ~2.700 |
| Quadro de cada minuto com dois monitores, chamadas ao Cairo | ~33.000 | ~2.800 |
| Arraste com a grade ligada, chamadas ao Cairo | ~15.700 | ~12.900 |
| Ranking do top 10 com 42 fontes (Node) | ~28 ms | ~21 ms |

- **Noite e crepúsculo:** as ~18 calotas da noite (144 vértices cada) iam até longitude/latitude e voltavam, com mais de uma dúzia de senos e cossenos por vértice. Agora a base das calotas é girada para a vista uma vez, e cada vértice sai de uma tabela fixa, só com multiplicações. Mesmos vértices: a sequência de desenho foi comparada chamada a chamada com a da 4.6.
- **Grade de coordenadas:** os vértices são vetores prontos (antes, ~8.300 projeções com seno e cosseno por quadro), o espaço entre eles acompanha o tamanho do globo (desvio abaixo de 0,2 px) e a grade passou a fazer parte da camada da terra: com a vista parada, não é traçada de novo.
- **Detecção de países nas manchetes:** montada só quando o top 10 precisa dela, fora da ativação (que acontece a cada desbloqueio da tela). O índice agora é pela palavra inteira, e cada título testa bem menos termos: metade do tempo, com o mesmo resultado em 150 mil títulos comparados com a 4.6.
- **Assuntos leves** (esporte, entretenimento, serviço): as ~90 palavras viraram uma expressão só; de ~24 para ~3 ms em 1.680 manchetes (Node), com o mesmo resultado em 6 mil títulos comparados.

**Testado sem o GNOME.** Um simulador novo (`testes/simulador/`) carrega a extensão inteira no Node, com um GNOME Shell de mentira e um relógio controlado: ativar, desenhar, buscar, cache limpo, opções mudadas, rede que cai e volta, suspender, bloquear e desbloquear, dois monitores e dados móveis, conferindo que nenhum temporizador sobra ao desativar. A mesma simulação, rodada na 4.6, reproduz os problemas acima. **Limite:** não substitui uma sessão real; esta versão não foi carregada num GNOME Shell de verdade (veja "Testes").

## 4.6: cabos submarinos de internet

**No globo.** As rotas dos cabos que levam a internet entre os continentes aparecem como fios finos sobre o mar, cada um num tom da sua cor original, misturado ao azul do globo. Brilham também na parte da noite.
- **Passar o mouse** sobre um cabo (no mar) mostra o nome e acende a rota inteira em âmbar, com as pontas onde ele chega à costa.
- **Clicar** abre o cartão do cabo, no lugar do cartão do país:
  - a situação: "Em operação desde 2024" ou "Previsto para o 1º trimestre de 2030";
  - a extensão (em km ou milhas, conforme as unidades) e os pontos de chegada;
  - **as empresas responsáveis**, uma por linha (sufixos como "Inc." e "S.A." ficam com a empresa);
  - quem construiu o cabo;
  - onde ele chega, país a país, com bandeira e cidades. Territórios como Guam, Hong Kong ou Reunião usam o nome do sistema no seu idioma;
  - os botões "Site do cabo" e "Abrir no mapa da TeleGeography".
- Clicar num país troca o cabo pelo país. Fechar o cabo volta ao top 10.
- Nova opção nas preferências: **Cabos submarinos de internet** (ligada por padrão).

**De onde vêm os dados.** Do Submarine Cable Map da TeleGeography (submarinecablemap.com), o mapa de referência do setor. Os dados **não vão dentro da extensão**: são lidos do mapa público da TeleGeography, como o próprio site faz, e o cartão dá o crédito.
- **As rotas:** cerca de 750 KB, baixados uma vez por mês, só com o globo visível. São simplificadas (cerca de 1/3 dos pontos, sem mudar a forma), cortadas certinho em ±180° e guardadas em `cables.json`. Sem rede, vale a cópia guardada, mesmo antiga; com dados móveis, ela não é atualizada.
- **As empresas de cada cabo:** só ao clicar, guardadas por 30 dias em `cable-details.json` (até 300 cabos).
- **Atenção:** a TeleGeography oferece os dados brutos completos só sob licença paga, e permite usar o mapa público com crédito. Antes de publicar, vale ler os termos ou escrever para eles. Se preferirem que a extensão não use o mapa público, a opção pode vir desligada ou ser removida.

**Leve.** As rotas viram vetores uma vez só e são agrupadas por cor (um traço por cor, não um por cabo).
- Com a vista parada (o quadro de cada minuto, o mouse passando), os cabos ficam numa camada pronta e são só copiados.
- Ao girar ou voar, um traço só, com a metade dos pontos.
- Medido com cerca de 620 cabos: cerca de +9 ms por quadro no giro, cerca de +40 ms uma vez quando a vista para, nada a mais no quadro do minuto, e 0,02 ms para achar o cabo sob o mouse.

## 4.5.1: tradução de manchetes em chinês e japonês

**O bug.** Na 4.5, as manchetes da China e do Japão (e às vezes da Coreia) apareciam sem tradução. O filtro novo de traduções ruins descartava traduções "longas demais" em relação ao original (mais de 3,2 vezes). Só que um ideograma diz o que três ou quatro letras dizem: "首相、20兆円規模の経済対策を表明" (17 caracteres) vira "Primeiro-ministro anuncia pacote econômico de 20 trilhões de ienes" (66). A tradução certa era jogada fora.

**A correção.**
- No filtro, cada ideograma (chinês, japonês) vale 3,5 letras, cada sílaba coreana vale 2,5, e o tailandês, o laosiano, o khmer e o birmanês valem 1,5.
- Manchetes japonesas escritas só com ideogramas (sem kana) eram marcadas como chinês. Agora vale o idioma da fonte ou o detectado pelo tradutor, quando combina com a escrita. O cirílico segue a mesma regra (ucraniano, búlgaro…).
- As manchetes guardadas sem tradução pela 4.5 são descartadas (cache versão 6) e buscadas de novo.

**Sistemas sem fonte para o alfabeto.** Sem fontes de chinês e japonês, esses textos viram caixinhas. O cartão agora confere, pelo Pango, se o sistema tem fonte para aquelas letras e, quando não tem, mostra no lugar das caixinhas:
- no "Original": um aviso;
- no nome do veículo: o endereço do site (news.yahoo.co.jp em vez de "Yahoo!ニュース");
- numa manchete que não pôde ser traduzida: um aviso.

Para ver os originais, instale as fontes Noto CJK:
- `sudo apt install fonts-noto-cjk` (Debian/Ubuntu);
- `sudo dnf install google-noto-sans-cjk-fonts` (Fedora);
- `sudo pacman -S noto-fonts-cjk` (Arch).

## 4.5: Geórgia, países no top 10, fotos, traduções e tempo com ícones

**A Geórgia agora é a Geórgia.** As buscas por "Geórgia" traziam quase só o estado americano (em novembro de 2026, a eleição para governador). Agora:
- as buscas incluem Tbilisi e excluem termos do estado (EUA, Atlanta, governadora…);
- manchetes que citam o estado americano são descartadas, e as que só dizem "Geórgia", sem mais nada, valem menos (e saem se forem da mesma história de uma descartada);
- a Geórgia ganhou imprensa nacional (Civil Georgia, InterPressNews, Agenda.ge, Georgia Today, 1TV, Netgazeti, BM.ge), buscada em inglês;
- a mesma regra vale para outros nomes com duplo sentido: Jordânia × Michael Jordan, Chade × pessoas chamadas Chad, Níger × delta do Níger, Guiné × Guiné-Bissau/Equatorial/Nova Guiné, Sudão × Sudão do Sul, Irlanda × Irlanda do Norte, México × Novo México, Índia × Indiana, Líbano × cidades americanas, Samoa × Samoa Americana, Congo × Congo;
- os nomes passaram a valer só como palavra inteira ("Níger" não casa mais com "Nigéria", "Omã" com "woman").
Também ganharam imprensa nacional Armênia, Azerbaijão, Jordânia e Líbano.

**Menos notícias "Mundo" no top 10.** Um novo arquivo, `lugares.js`, reúne cidades, regiões, capitais e gentílicos de mais de 140 países (Kharkiv, Darfur, Kerala, Goma, Hokkaido, El Fasher…). Chefes de governo (Trump, Putin, Lula…) valem só quando a manchete não cita nenhum lugar: "Trump ameaça a Venezuela" vai para a Venezuela. Quando nenhuma versão da história cita um lugar no título, o resumo decide. Foram corrigidos termos que marcavam o país errado: "serviço" virava Sérvia, "suicídio" virava Suíça, "Francesca" virava França e "latino-americano" virava EUA.

**Mais fotos.** A busca da foto no Bing agora tenta três formas, parando na primeira que der certo:
1. a manchete original, no idioma e no país dela (por exemplo, georgiano na Geórgia);
2. a tradução, no seu idioma;
3. as palavras-chave, em inglês.

Ela compara o resultado com todas as versões da história, não só com a manchete. Quando o resultado parecido não traz foto, a foto é lida da página do artigo. Também são tentados até três links diretos da história.

**Traduções mais naturais.**
- Antes de traduzir: manchetes em CAIXA ALTA e no estilo inglês "Title Case" viram frase comum, para o tradutor não confundir palavras com nomes.
- O idioma de origem é detectado em cada manchete. A que já está no seu idioma não é "traduzida".
- Quando o tradutor junta ou perde linhas, cada manchete é refeita sozinha.
- Avisos do serviço e traduções absurdas são descartados.
- Depois: aspas e pontuação do idioma (« » em francês, „ “ em alemão), primeira letra maiúscula e sem ponto final.
- As traduções ficam guardadas por 14 dias (`translations.json` no cache): a mesma manchete não é traduzida de novo.

**Tradução por IA (opcional).** Com a chave do Gemini, uma nova opção, **Traduzir manchetes com IA** (ligada por padrão), reescreve as manchetes traduzidas como uma redação do seu idioma escreveria:
- a tradução automática aparece primeiro e é trocada quando a da IA chega;
- é um pedido para o top 10 e um por país aberto, e cada manchete é pedida uma vez só;
- o cartão avisa "tradução por IA".

**Tempo com ícones.** O tempo no cartão do país deixou de ser uma frase:
- um ícone grande da condição (sol, lua, parcialmente nublado, nublado, neblina, garoa, chuva, chuva forte, chuva congelante, neve, trovoada, granizo), a temperatura e a condição;
- embaixo, sensação, vento, chance de chuva e mínima–máxima, cada uma com o seu símbolo;
- os alertas de eventos extremos com o mesmo símbolo do globo.

Em telas pequenas, as informações ficam em duas linhas. A frase completa continua disponível para leitores de tela.

**Outros:** o cache deixou de criar a pasta de forma síncrona (regra da loja); um aviso de marcação nas preferências ("Date & Time") foi corrigido.

## 4.4: eventos extremos mais exatos e com legenda

**Ícones no lugar certo.** Antes, cada evento aparecia no ponto da grade de 10° onde foi detectado, a até ~700 km de onde de fato acontecia. Agora:
- cada evento encontrado na grade ganha uma **amostra fina** (5×5 pontos, a cada 2,2°) em volta; o ícone vai para o ponto de maior intensidade (o mais quente, a rajada mais forte, a chuva mais forte…), e o **círculo sombreado** mostra a área onde o evento foi medido (achatado perto da borda do globo, como o terreno);
- os ciclones tropicais ganham uma **segunda amostra a cada 0,6°**, que acha o olho pela menor pressão;
- uma trovoada que, de perto, tem granizo ou atmosfera muito instável vira **tempestade severa**; eventos repetidos próximos são unidos;
- se a amostra fina falhar ou o evento não aparecer nela, o ícone fica **esmaecido** e a dica avisa "Localização aproximada (grade de 10°)", em vez de fingir precisão;
- são no máximo 12 amostras finas e 4 de ciclones por atualização (a cada 3 horas), o que mantém o uso do Open-Meteo bem abaixo do limite gratuito.

**Tudo tem legenda.** As trovoadas comuns (o raio) agora são eventos como os outros, com dica ao passar o mouse ("Trovoadas: rajadas de…", com o país) e contagem no resumo. Um novo botão **Legenda dos ícones**, ao lado do resumo do tempo, abre um painel com cada ícone desenhado igual ao do globo e o critério de cada evento nas suas unidades (ex.: furacão com ventos de 100 km/h ou mais, calor extremo a partir de 40 °C), além da área atingida, do ícone esmaecido e das nuvens, chuva e neve. Traduzido nos seis idiomas.

## 4.3: GNOME 51

A extensão agora declara compatibilidade com o **GNOME Shell 50 e 51** (o mesmo pacote serve para os dois). Conferido contra o guia oficial de mudanças do GNOME 51:
- nada do que foi removido no 51 é usado: a propriedade `vertical` do St (a extensão já usa `orientation`), `Clutter.get_default_backend()`, `Shell.GLSLEffect`, `ui/pointerWatcher.js`, nem `PopupMenu.open/close` com o argumento antigo de animação; o `disable()` continua síncrono;
- mais resistente a mudanças internas: o papel de parede do GNOME é reconhecido mesmo que o tipo `Meta.BackgroundActor` deixe de ser exposto, e a biblioteca de imagens (GdkPixbuf) só é carregada quando a primeira foto é pedida. Se o sistema não a tiver, só as fotos ficam desligadas;
- o aviso de compatibilidade nas preferências não cita mais uma versão específica;
- novo teste `testes/compat.test.mjs`, que falha se algo removido no 51 voltar ao código.

Os eventos de mouse do globo e o teclado da busca ainda usam os sinais de evento (`button-press-event`, `key-press-event`…), que o GNOME 51 marcou como obsoletos mas mantém funcionando. A troca pelos novos controladores do Clutter fica para quando houver um GNOME 51 para testar o arraste e o zoom de verdade.

## 4.2.1: dentro das regras da loja

Correções dos avisos da verificação automática da loja (Shexli), sem mudar o que a extensão faz:
- **Nenhuma leitura de arquivo síncrona no Shell:** o mapa, as traduções e os dados de fuso (zone.tab, /etc/localtime) são lidos sem bloquear ao ativar; o globo aparece assim que ficam prontos. As fotos são gravadas, listadas e apagadas sem bloquear (um índice da pasta é lido uma vez). As preferências também leem tudo de forma assíncrona.
- **Registro discreto:** erros inesperados aparecem no diário uma vez cada; detalhes de diagnóstico (fontes fora do ar, tempo, chaveiro) só com `GLOBO_VIVO_DEBUG=1`.
- **Desativar limpa tudo de forma explícita:** cada temporizador é removido pelo nome; os sinais usam `connectObject`/`disconnectObject`; cada camada tem um `release()` que solta temporizadores, pedidos, contexto, fotos, busca e apresentação antes de ser destruída; o menu e a seção de favoritos são destruídos.
- **Preferências sem `run_dispose`:** os sinais de cada página ficam registrados e são desligados juntos ao trocar o idioma ou fechar a janela.
- Removida uma propriedade de estilo que o GNOME não entende (`background-position: center`).

## Novidades da 4.2: fotos que aparecem de verdade e busca de países

**Por que as fotos não apareciam na 4.1:** a maior parte das manchetes vem do Google Notícias, cujo feed não traz foto nem o endereço do artigo. Além disso, a BBC manda no feed uma miniatura de 240 px, pequena demais e recusada, e algumas redações (NPR, DW) põem a foto em lugares que a 4.1 não lia.

Agora a foto da notícia aberta é procurada nesta ordem, parando na primeira que der certo:
1. **no feed**, agora também no content:encoded (NPR), em etiquetas como dwsyn:imageURL (DW) e com a miniatura da BBC trocada pela de 976 px;
2. **na página do artigo** (a foto de destaque, og:image), nos 2 primeiros links diretos da história. Só o começo da página (o `<head>`) é lido;
3. **numa busca da manchete no Bing Notícias**, usando a foto do resultado que for a mesma história. É o que resolve as notícias que só vieram do Google.

Continua leve: nada é procurado por mostrar listas, só ao abrir uma notícia. O resultado fica guardado por história, então abrir de novo não consulta nada, e "esta notícia não tem foto" também é lembrado (a não ser que a falha tenha sido de rede). WebP só é pedido se o sistema souber abrir (o leitor de WebP é um pacote à parte).

**Busca de países:** uma barra no topo da coluna, acima das manchetes do mundo (em telas estreitas, no canto direito).
- Aceita o nome no seu idioma, em inglês, o nome nativo (日本, Deutschland), a sigla (JP, DE), apelidos (EUA, Holanda) e até capitais (Moscou → Rússia), sem diferenciar acentos.
- Mostra até 6 países enquanto você digita. Enter (ou clique) gira o globo até o país e abre o cartão; as setas escolhem outro resultado; Esc limpa.
- Depois de escolher, o teclado volta para as janelas. Clicar no globo ou numa janela também devolve o teclado.
- Durante a apresentação, a barra fica escondida.

## Novidades da 4.1: fotos das notícias e contexto por IA que não trava

**Fotos.** A notícia aberta (no cartão do país ou no top 10) mostra a foto da história, quando alguma fonte traz uma. Ela vem do próprio feed (media:content, miniatura do Bing, imagem do GDELT ou a primeira foto da descrição); se a manchete escolhida não tem foto, vale a de outra versão da mesma história.

Leve no uso de recursos:
- **nada é baixado por mostrar listas**: só a notícia que você abre tem a foto pedida;
- o tamanho é lido do cabeçalho do arquivo antes de decodificar; ícones, logotipos, SVG e o que não é foto são recusados sem gastar memória;
- a foto é decodificada já reduzida (no máximo 720 px, nunca ampliada), fora da linha principal, e guardada em JPEG no disco. Abrir de novo usa o disco;
- no máximo 80 fotos guardadas (~4 MB); as mais antigas saem;
- uma foto que falhou não é tentada de novo; a foto só aparece depois de pronta, sem empurrar o texto;
- dá para desligar em Preferências → Notícias → **Fotos das notícias**.

**Contexto por IA que ficava "demorando demais".** Depois de horas de uso (ou de suspender o computador, ou trocar de rede), os pedidos ao Gemini ficavam presos numa conexão antiga que já não funcionava, e todos esgotavam o prazo. "Verificar" funcionava porque abria uma conexão nova, em outro processo. Agora:
- o Gemini tem conexões próprias, que fecham depois de 20 s paradas: o próximo pedido sempre abre uma nova;
- sem o limite de 12 s de silêncio das buscas de notícias (o modelo pode levar mais que isso para começar a responder);
- se a 1ª tentativa não responde em 22 s, a conexão é descartada e o pedido é repetido uma vez por uma conexão nova;
- quando a rede muda (ou o computador acorda), as conexões com o Gemini são descartadas.

**Correção:** no cartão, o que entrava depois do último ajuste de altura (como a foto) podia esconder as outras manchetes no fim. Agora o cartão se reajusta sempre que o conteúdo muda de altura.

## 4.0.1: ajustes finos

- **Apresentação em telas menores:** sem a coluna das manchetes (telas estreitas), o globo encolhe ao lado do cartão, para o país continuar clicável. Quando o cartão não cabe na altura (monitor baixo, ou a Rússia com 11 fusos), ele fica compacto. O cartão também passou a ter sempre a altura certa: antes, o rodapé podia ficar para fora.
- **Botões medidos de verdade:** os botões de idioma, fuso e unidades se arrumam em linhas pela largura real.
- **Textos longos (alemão, russo, francês):**
  - a legenda do canto quebra linha em vez de invadir o globo;
  - nas manchetes do mundo, nomes de país longos quebram em duas linhas e o "há 3 h" não é mais cortado;
  - o botão Atualizar do cartão virou ↻, para os três botões caberem.
- **Perspectiva nacional em outro idioma:** quem lê em inglês e mora no Brasil vê a editoria Mundo do Brasil, traduzida (antes, recebia a dos EUA).
- Preferências: ao trocar o idioma, as páginas antigas são descartadas na hora (os sinais delas não ficam ativos).

## Novidades da 4.0: pronta para a loja, em seis idiomas

**Começa neutra.** Na primeira vez, uma apresentação na coluna ao lado do globo pergunta:

1. **Idioma**: português, inglês, espanhol, francês, alemão ou russo. Vem marcado o do sistema (inglês quando o do sistema não é um desses). Trocar o idioma refaz tudo na hora.
2. **Onde você está**: o país vem do fuso do sistema (ou do idioma, como pt_BR → Brasil). Para mudar, **clique no país no globo**. Se o país tem mais de um fuso, aparecem botões agrupados pelo horário ("UTC−03:00 · Sao Paulo, Belem…"); o do sistema vem marcado. Também dá para escolher as unidades (°C e km/h, ou °F e mph; os EUA e poucos outros começam em °F).
3. **Tudo pronto**: dicas de uso e um atalho para as preferências.

Nada é buscado na internet durante a apresentação. Depois, o globo vai até o seu país. Ela pode ser mostrada de novo em Preferências → Geral.

**O que deixou de ser fixo no Brasil:**
- **Horários** comparados com o **seu** fuso, não mais com Brasília. No seu país aparece "Seu horário: 14:03". O formato 12 ou 24 horas segue as Configurações do GNOME (Data e hora).
- **Idioma** de tudo: interface, manchetes (buscas, edições do Google Notícias e mercado do Bing no seu idioma e no seu país), nomes dos países (dados do Unicode) e contexto por IA.
- **Perspectiva nacional** das manchetes do mundo: a editoria Mundo do Google Notícias do **seu** país (antes, só do Brasil).
- **Vista inicial** neutra (Atlântico) até a apresentação terminar; o menu agora tem **Centralizar no meu país**.
- **Unidades** do tempo e dos eventos extremos: métricas ou imperiais.
- As manchetes do mundo também reconhecem os países escritos em alemão, francês, espanhol e russo (com os casos do russo: "в Германии", "по Украине").

**Preferências → Geral** (nova): idioma (automático ou um dos seis), país (com busca), fuso (só os do seu país, com o deslocamento UTC), unidades e "Mostrar a apresentação de novo". Trocar o idioma refaz a janela traduzida.

**Para a loja (extensions.gnome.org):**
- textos do código em inglês, com gettext; traduções completas em `po/` (427 textos cada) e compiladas em `locale/`;
- identificador novo: **`globo-vivo@romulogodoi`** (o antigo, `globo-vivo@local.extensions`, não serve para a loja). O `instalar.sh` remove a pasta antiga; configurações, favoritos e a chave do Gemini continuam, porque não dependem do identificador;
- licença **GPL-2.0 ou posterior** (`LICENSE`), descrição em inglês com a lista dos serviços usados, sem o endereço de exemplo;
- dois pacotes: o da loja (só o que a extensão usa, sem schema compilado) e o de sempre, com testes e instalador.

**Testes:** novo `testes/idiomas.test.mjs` (catálogos completos e com os mesmos marcadores, plurais do russo e do francês, nomes dos países, buscas por idioma e país, unidades). Os testes antigos carregam a tradução em português para continuar conferindo as frases.

Extensão pessoal para **GNOME Shell 50** (openSUSE Tumbleweed). Desenha um globo terrestre sobre o papel de parede, **atrás das janelas**, com dia e noite em tempo real e a manchete do dia de cada país. Sem Electron, WebKit, serviços de sistema, API paga ou conta.

## Novidades da 3.1: eventos extremos no globo

Ícones sobre o planeta mostram os eventos extremos **de agora**, detectados nas mesmas condições do Open-Meteo usadas para as nuvens e a chuva:

| Ícone | Evento | Critério |
|---|---|---|
| Espiral magenta | Ciclone tropical: **furacão** (Atlântico e Pacífico Nordeste), **tufão** (Pacífico Noroeste) ou **ciclone** (Índico e Pacífico Sul) | vento ≥ 100 km/h ou pressão ≤ 985 hPa |
| Espiral laranja | Tempestade tropical | vento ≥ 55 km/h e pressão ≤ 1003 hPa |
| Triângulo âmbar com raio | Tempestades severas (risco de granizo, rajadas e tornados) | trovoada com granizo, ou trovoada com energia convectiva (CAPE) ≥ 2.500 J/kg |
| Três linhas onduladas | Ventania | rajadas ≥ 90 km/h |
| Floco de neve | Nevasca | neve com rajadas ≥ 60 km/h |
| Gota verde-azulada | Chuva intensa | ≥ 8 mm por hora |
| Sol vermelho | Calor extremo | ≥ 40 °C |
| Floco azul | Frio extremo | ≤ −35 °C |

- **Passe o mouse no ícone** para ver os números ("Furacão: ventos de 160 km/h, rajadas de 210 km/h, pressão de 952 hPa") e o país.
- A legenda no canto resume o que está acontecendo ("1 furacão, 1 área de tempestades severas").
- O cartão de um país atingido mostra um **alerta** acima do tempo.
- Liga e desliga em Preferências → Globo → **Eventos extremos**.

**Como os ciclones são achados:** um ciclone tropical tem ~500 km, menos que o espaço entre os pontos da grade (10°). Onde a grade mostra pressão bem abaixo da média da mesma latitude, entre 5° e 40°, a extensão pede uma **amostra fina** em volta (5 × 5 pontos, a cada 2°). Isso acontece em no máximo 6 lugares. A amostra localiza o centro (a menor pressão) e mede o vento. Os modelos globais suavizam os ciclones, por isso os limites ficam um pouco abaixo dos oficiais.

**Limites honestos:**
- não são alertas oficiais, e os ciclones não vêm com nome: o Open-Meteo dá previsões numéricas, não boletins;
- **tornados** não aparecem nos modelos globais (são pequenos demais). O ícone de tempestades severas indica as **condições favoráveis** a eles;
- para furacões com nome e categoria oficial, a fonte certa seria o GDACS (ONU e Comissão Europeia), que pode ser acrescentado.

**Leve no uso de recursos:**
- **nenhum pedido a mais na maior parte do tempo:** rajadas, pressão e energia convectiva vêm no mesmo pedido das nuvens. Com até 10 variáveis, o pedido conta como uma chamada. A amostra fina só acontece quando há suspeita de ciclone (≤ 150 pontos, um ou dois pedidos);
- os eventos, o país de cada um e a lista de trovoadas são calculados **uma vez por atualização**, não a cada quadro;
- os ícones são desenhados uma vez e depois só copiados (de ~1 ms para ~0,05 ms cada). No máximo 24 ícones; eventos vizinhos do mesmo tipo viram um só, e a ventania ou a chuva de um ciclone ficam dentro do próprio ciclone;
- em **conexão tarifada** (dados móveis), o tempo é atualizado a cada 6 h em vez de 3 h;
- com o tempo desligado, nada é pedido.

## Novidades da 3.0: tempo no globo, zoom maior, top 10 no mapa e notícias mais rápidas

**Tempo no globo (Open-Meteo).** Nuvens, chuva, neve e tempestades de agora sobre o planeta:
- **nuvens** em tufos brancos translúcidos;
- **chuva** em verde-azulado, como no radar (azul sumiria no oceano);
- **neve** em branco-azulado;
- **tempestades** com um pequeno raio âmbar, visível também à noite.

O campo é desenhado por baixo dos nomes dos países e com transparência, para não esconder o mapa. Os dados vêm do [Open-Meteo](https://open-meteo.com), uma API aberta e sem chave que reúne os modelos de serviços meteorológicos nacionais (ECMWF, NOAA, DWD e outros):
- a grade tem ~400 pontos, a cada 10° de latitude, com menos pontos perto dos polos;
- é atualizada a cada 3 horas, só com o globo visível, e fica guardada em disco;
- no máximo ~3.200 pontos por dia, dentro do uso gratuito, que é de 10.000 chamadas.

O cartão do país mostra o tempo de agora e a previsão do dia, por exemplo "Agora: 24 °C, parcialmente nublado. Hoje: de 18 a 29 °C, 40% de chance de chuva.". Em países grandes, o ponto é a região central. A legenda no canto informa a hora dos dados. Liga e desliga em Preferências → Globo → **Tempo no globo**.

**Países do top 10 no mapa.** Os países das manchetes do mundo ficam com um tom mais claro e um contorno âmbar, e recebem um selo com a posição no top 10 ("3", ou "1, 4" quando aparecem em mais de uma). O selo continua visível à noite. **Passar o mouse numa manchete** destaca o país na hora e, depois de uma pausa curta, gira o globo até ele, mostrando a bandeira. A pausa evita que o globo gire a cada linha cruzada. Opção em Preferências → Globo.

**Zoom até 6×** (antes, 2,2×). Acima de 1,3×, a roda do mouse aproxima **em direção ao cursor**: o lugar apontado fica sob o mouse. Para o zoom alto não pesar:
- as superfícies auxiliares (oceano, atmosfera, terra, noite e tempo) cobrem só a parte visível da tela;
- a noite usa mais faixas e menos resolução, para não aparecer em listras;
- os pontos dos países pequenos e os nomes crescem só até um limite.

No zoom 6×, o quadro do minuto leva ~18 ms. Os contornos são do Natural Earth 1:110 m: em zoom alto, as costas aparecem simplificadas.

**Notícias do país mais rápidas, mesmo na análise completa.** Antes, a escolha só saía depois que **todas** as fontes respondiam. O GDELT e o Bing às vezes levavam 10 segundos. Agora a busca é progressiva:
1. todas as fontes saem juntas;
2. quando as **fontes principais** (edição e editoria Nacional do Google, imprensa nacional e as suas fontes) respondem e já há consenso forte, a manchete aparece na hora, com o aviso "Confirmando com mais fontes…";
3. as fontes de confirmação ganham um prazo curto: 1,8 s na análise equilibrada e 2,5 s na completa. As que não chegarem a tempo são canceladas, e o cartão informa ("2 lentas não foram esperadas");
4. sem consenso nas principais, a extensão espera todas as fontes, como antes. As fontes secundárias têm prazo próprio de 7 s.

Num teste com GDELT e Bing levando 3 s, a manchete saiu em ~150 ms.

## 2.9.2: ajustes de desempenho

Nenhuma função ou aparência mudou. Medições numa tela de 1200 px com globo de 432 px de raio (o quadro é desenhado pelo processador):

| | Antes | Agora |
|---|---|---|
| Redesenho de cada minuto (só o Sol anda) | ~69 ms | ~15 ms |
| Quadro completo (depois de girar ou dar zoom) | ~66 ms | ~41 ms |
| Ativação: preparar a detecção de países nas manchetes | ~190 ms | ~15 ms |
| Ranking do top 10 com 42 fontes | ~250 ms | ~40 ms |

**Como:**
- **Terra em cache:** países, fronteiras, destaques e nomes são desenhados uma vez numa superfície própria e só copiados enquanto a vista não muda. O redesenho de cada minuto (o mais frequente, 1.440 por dia) refaz só a noite e a linha do crepúsculo. A superfície é reaproveitada entre quadros do mesmo tamanho, sem alocar memória nova.
- **Fronteiras:** o traço fino (0,6 px) das fronteiras, sozinho a parte mais cara do quadro, usa o antialias rápido do Cairo. Ficou de ~33 para ~7 ms, sem diferença visível.
- **Detecção de países:** as ~1.000 expressões só são montadas quando usadas, e cada manchete testa só os nomes que começam como alguma das palavras dela.
- **Agrupamento de histórias:** um índice de palavras limita a comparação às histórias com palavras em comum.

**Nada de trabalho quando ninguém vê o globo:**
- antes, só a tela cheia e a tela bloqueada pausavam o redesenho; agora uma **janela maximizada** no monitor também pausa. Janelas de área de trabalho, como o DING, não contam;
- ao minimizar, restaurar ou fechar a janela, ou trocar de área de trabalho, o globo se atualiza na hora;
- a atualização automática das **manchetes do mundo** (~30 consultas de rede) espera até o globo ficar visível, e a dos **favoritos** espera o desbloqueio da tela. O botão Atualizar continua imediato.

## Correção da 2.9.1: contexto por IA com chaves novas

**O problema:** com uma chave criada agora, o botão Contexto mostrava "O serviço do Gemini não respondeu corretamente", e o painel da API registrava **404 NotFound**. O Google restringiu a família **Gemini 2.5** a quem já a usava antes. Ela não foi descontinuada, mas chaves e projetos novos recebem 404, mesmo com o modelo aparecendo na lista. Por isso o antigo botão **Verificar**, que só consultava a lista de modelos, dizia "Chave válida".

**O que mudou:**
- **Modelo automático:** a extensão tenta, nesta ordem, Gemini **3.5 Flash-Lite** (recomendado pelo Google para projetos novos), 3.1 Flash-Lite, **3.8 Flash** e 2.5 Flash-Lite. O primeiro que responder é lembrado, e os pedidos seguintes vão direto a ele. Um modelo que responde 404 não é tentado de novo na sessão.
- **Preferências → Notícias → Contexto por IA → Modelo:** "Automático (recomendado)" ou um modelo fixo. O subtítulo mostra o modelo em uso.
- **Verificar agora testa de verdade:** pede ao Gemini uma resposta de uma palavra (gasta 1 pedido da cota) e informa qual modelo funcionou com a sua chave.
- Nos modelos 3.x, o raciocínio fica no nível mínimo e a temperatura no padrão recomendado pelo Google. Se um modelo recusar o ajuste de raciocínio, o pedido é repetido sem ele.
- A nota abaixo do texto diz qual modelo gerou o contexto.

**Sem Pesquisa Google paga:** nos modelos 3.x, a Pesquisa Google integrada é cobrada à parte e exige faturamento ativo. Agora o contexto se apoia no que o próprio Globo Vivo já coletou:
- a manchete, o veículo, a data e o **resumo** da notícia, quando a fonte traz um;
- **até 8 versões da mesma história em outros veículos**, com o nome de cada um e o resumo, quando houver.

O modelo usa esse material para os fatos de hoje e o conhecimento geral só para os antecedentes, avisando quando algo for mais recente do que ele sabe. A nota diz em quantas versões o texto se baseou. A **Pesquisa Google (paga)** continua disponível como opção, desligada por padrão. Se ela for ligada sem faturamento, a extensão percebe a recusa e repete o pedido sem a pesquisa.

## Novidades da 2.9: mais fontes, e escolhidas por você

As manchetes agora saem de muito mais fontes, e uma nova aba **Fontes** nas preferências mostra e controla todas elas.

**Manchetes do mundo: 42 fontes, 7 regiões** (antes, 16). Entraram, entre outras, The Guardian, The New York Times, Reuters, Associated Press, CBC, Buenos Aires Times, Mexico News Daily, The National (Emirados), Haaretz, Africanews, News24, CNA, The Japan Times, ABC da Austrália e RNZ.
- **Retorno decrescente por região:** a 2ª fonte da mesma região vale 60% da 1ª, a 3ª, 36%, e assim por diante. Cinco jornais americanos falando da mesma lei não superam uma história destacada na Europa, na África e na Ásia.
- O top 10 dá preferência às histórias citadas por **3 ou mais fontes**, depois às citadas por 2.
- **Esporte, entretenimento e serviço perdem pontos**, como já acontecia na manchete de cada país. Uma final de Copa do Mundo coberta por todos ainda pode entrar.

**Manchete de cada país: imprensa nacional.** Para 60 países, os principais veículos (no Brasil: g1, Folha, Estadão, O Globo, CNN Brasil, Agência Brasil, Valor e UOL) são consultados **numa busca só** do Google Notícias, na edição do próprio país. Quando vários deles dão a mesma história, ela sobe na escolha, mesmo que não seja o 1º item de uma edição. O cartão mostra quantas fontes foram comparadas ("Comparadas 9 fontes."). Angola e Moçambique estão entre os países incluídos.

**Profundidade da análise** (Preferências → Fontes):

| | Mundo | País |
|---|---|---|
| Rápida | 15 fontes essenciais | Só as fontes principais (edições do Google e imprensa nacional) |
| Equilibrada (padrão) | 31 fontes | As principais; buscas no Google, Bing e GDELT se não houver consenso |
| Completa | 42 fontes | Todas as fontes, sempre, ao mesmo tempo |

**Liga e desliga:** cada fonte do mundo (por região) e cada veículo da imprensa de cada país tem a sua chave.

**Suas fontes:** cole o endereço do feed RSS ou Atom de um jornal e escolha se ele vale para um país ou para as manchetes do mundo. O feed é testado antes de entrar. Para o mundo, prefira feeds em inglês, a língua usada para comparar as manchetes.

**Diagnóstico:** o botão **Testar agora** confere cada fonte do mundo, a imprensa dos seus favoritos e as suas fontes. O resultado aparece em cada linha ("40 notícias das últimas 24 h, a mais recente há 20 min" ou "falhou: HTTP 403").

**Fontes que caem não atrapalham:**
- uma fonte que falha **3 vezes seguidas** fica pausada por 2 horas (o dobro a cada nova série, até 24 h). Falta de internet no computador não conta;
- as redações com RSS próprio (BBC, Guardian, NYT, DW e outras) têm reserva: se o RSS falhar ou estiver pausado, a mesma redação é lida pela busca do Google Notícias;
- **Limpar manchetes e contextos salvos** também reativa as fontes pausadas.

**Desempenho:** com 42 fontes, o agrupamento das histórias usa um índice de palavras, e a detecção do país de cada manchete também. O ranking completo do mundo leva cerca de 40 ms (antes da otimização, 250 ms com as mesmas fontes). A consulta só acontece no intervalo de atualização.

As manchetes salvas pela versão anterior são descartadas uma vez, para que a nova escolha apareça logo.

## Novidades da 2.8: contexto por IA, nomes no globo e o dia de cada país

**Contexto por IA (Gemini 2.5 Flash-Lite).** O cartão do país ganhou o botão **Contexto**, ao lado de **Ler notícia**. Ele abre, dentro do cartão, uma explicação curta da notícia: o que aconteceu, os antecedentes, por que importa e o que observar. Clicar numa das **manchetes do mundo** agora abre a notícia na própria coluna, com o contexto gerado na hora, a bandeira, o horário do país e o botão **Ver no globo**. Abaixo do texto ficam os links:
- **Fontes da notícia:** os veículos que publicaram a mesma história (até 6);
- **Sites consultados pela IA:** as páginas que o Gemini usou na Pesquisa Google;
- **Pesquisas no Google:** os termos que ele pesquisou, que abrem a mesma busca no navegador.

**Para ativar:** crie uma chave no [Google AI Studio](https://aistudio.google.com/apikey) e cole em **Preferências → Notícias → Contexto por IA**. O botão **Verificar** confere a chave sem gastar a cota. A chave fica no **chaveiro do GNOME**, criptografada com a senha da sessão. Se o chaveiro não estiver disponível, ela fica nas configurações sem criptografia, e as preferências avisam.

**Poucos pedidos à API:**
- nada é pedido sem um clique (no cartão) ou sem abrir a notícia (no top 10);
- a mesma notícia gera um contexto só, seja pelo cartão, seja pelo top 10, e ele fica salvo por 24 horas, também em disco;
- dois pedidos ao mesmo tempo para a mesma notícia viram um;
- uma chave recusada não é reenviada até você trocá-la;
- quando a API avisa que o limite foi atingido, nada é pedido até o fim da espera indicada (mínimo de 30 s);
- se a sua conta não puder usar a Pesquisa Google, a extensão passa a pedir sem ela, sem insistir;
- respostas curtas (até 170 palavras) e sem a etapa de "raciocínio" do modelo.

**Privacidade:** são enviados só o título da notícia (e de até 4 manchetes sobre o mesmo assunto), o país, o veículo e a data. No nível gratuito da API, os termos do Google permitem usar o que é enviado e as respostas para melhorar os produtos dele, com possível revisão humana. A opção **Pesquisar na web** pode ser desligada: o contexto fica mais pobre em fatos recentes, e a nota abaixo do texto avisa isso.

**O dia de cada país.** Ao lado do horário, o top 10, os rótulos dos favoritos no globo e o menu da barra superior agora mostram **amanhã** ou **ontem** quando o país já está, ou ainda está, em outro dia em relação a Brasília.

**Nomes dos países no globo.** Rótulos em serifa sépia, como num atlas, nos países em que o nome cabe; os longos quebram em duas linhas ("República / Centro-Africana"). Os maiores escolhem o lugar primeiro e nenhum rótulo encosta em outro. Perto da borda do planeta eles esmaecem e, à noite, escurecem junto com a terra. Ao passar o mouse, a bandeira continua cobrindo o território. Dá para desligar em **Preferências → Globo**. Custo medido: cerca de 3 ms a mais por quadro completo; nada muda durante o arraste.

## Novidades da 2.7: manchete do país por consenso

Antes, a manchete de um país era quase sempre o 1º item da edição nacional do Google Notícias. Essa lista mistura esporte e entretenimento: no Brasil, chegou a ser "Escalação do Vasco…". Agora o país passa pela mesma análise do top 10 do mundo.

**Como a manchete do dia é escolhida:**
1. **Fontes em paralelo:** a edição nacional e a editoria **Nacional** do Google Notícias (política, economia, sociedade), no seu idioma e no idioma do país. Para países sem edição própria, entram buscas no Google e no Bing com a imprensa local.
2. **Agrupamento:** as versões da mesma história são reunidas entre as fontes e os veículos.
3. **Pontuação de cada história:**
   - destaque em cada fonte (posição na lista);
   - **quantos veículos diferentes** publicaram a história;
   - cobertura indicada pelo Google;
   - frescor;
   - imprensa local.
4. **Assuntos leves perdem pontos:** esporte, entretenimento e serviços (loteria, horóscopo, receitas, "onde assistir"). A detecção usa o site (ex.: ge.globo.com), a seção do endereço (/esporte/, /loterias/) e palavras do título (escalação, rodada, Mega-Sena, placares como "Flamengo x Palmeiras"). Esses assuntos não são proibidos: um evento enorme, como uma final de Copa do Mundo coberta por todos, ainda pode ser a manchete.
5. **Fontes extras só quando preciso:** se o consenso das primeiras fontes for fraco, Bing, GDELT e buscas adicionais são consultados. Só então, se nada for das últimas 24 horas, entram os últimos 7 dias.

O cartão mostra o tamanho do consenso: "Folha de S.Paulo e mais 4 veículos, via Google Notícias (Nacional, Brasil)". As manchetes salvas pela versão anterior são descartadas uma vez, para que a nova escolha apareça logo.

## Novidades da 2.6: manchetes do mundo por consenso internacional

As 10 manchetes do mundo deixaram de depender da editoria Mundo do Google Notícias Brasil. Agora elas resultam do **consenso entre 16 fontes de 7 regiões**:

| Região | Fontes |
|---|---|
| Europa | BBC (Reino Unido), DW (Alemanha), France 24 (França), Google Notícias Reino Unido |
| Oriente Médio | Al Jazeera (Catar) |
| América do Norte | NPR, Google Notícias EUA e Canadá |
| América Latina | MercoPress |
| Ásia | South China Morning Post (Hong Kong), The Hindu (Índia), Google Notícias Índia e Singapura |
| África | Google Notícias África do Sul e Nigéria |
| Oceania | Google Notícias Austrália |

**Como o top 10 é montado:**
1. **Coleta:** todas as fontes são consultadas ao mesmo tempo, com até 30 manchetes das últimas 36 horas de cada uma. A fonte que falha ou demora não vota, e as demais seguem normalmente.
2. **Agrupamento:** as versões da mesma história são reunidas, mesmo com títulos diferentes ("Gaza ceasefire talks resume in Doha" = "Mediators restart Gaza ceasefire talks"). O critério são palavras-chave em comum; palavras que aparecem em assuntos demais (como "president") não contam. Histórias parecidas sobre lugares diferentes não se misturam (Israel × Líbano não vira Israel × Gaza).
3. **Pontuação de cada história:**
   - **quantas fontes a destacaram,** valendo mais quanto mais alto ela aparece em cada uma; as redações diretas pesam um pouco mais que as edições do Google, que repetem agências;
   - **de quantas regiões diferentes vêm essas fontes:** é o critério que mais pesa contra o viés de um único país;
   - **frescor:** bônus para as últimas 6 e 24 horas;
   - o tamanho da cobertura que o Google indica.
4. **Seleção:** entram primeiro as histórias citadas por 2 ou mais fontes. Cada país tem no máximo 3 histórias no top 10, para um assunto nacional não ocupar a lista inteira.
5. **Título exibido:** o mais típico entre as versões, ou seja, o mais parecido com os demais, preferindo as redações diretas. Ele é traduzido para o português, e o país é detectado no título original.

**Na lista:** cada manchete mostra quem a destacou ("BBC e mais 5 fontes em 4 regiões"). O cabeçalho informa quantas fontes e regiões responderam.

**Preferências:** a opção "Perspectiva das manchetes do mundo" permite voltar à visão do Google Notícias Brasil. Ela também é usada automaticamente como reserva, se menos de 5 histórias puderem ser montadas pelas fontes internacionais.

## Novidades da 2.5

**Horário local dos países, comparado com o de Brasília**, só onde interessa:
- **Cartão do país aberto:** "Lá são 03:14 (amanhã), 12 h à frente de Brasília." Em países com vários fusos, vale o da capital, citada na frase ("Em Washington são 13:14, 2 h atrás de Brasília."). Para o Brasil: "Em Brasília são 15:14."
- **Favoritos:** o horário aparece em âmbar ao lado do nome no globo e no menu da barra superior.
- **Manchetes do mundo:** o horário aparece embaixo da bandeira e do nome do país.

Os fusos vêm do banco de fusos do próprio sistema (tzdata), então horário de verão e mudanças oficiais de fuso são acompanhados automaticamente. A Antártida, sem fuso único, não mostra horário. O cálculo é feito uma vez por minuto e reaproveitado pelo globo, pelo cartão, pelo menu e pela lista.

## Novidades da 2.4 (manutenção de desempenho)

Nenhuma função mudou. O desenho novo foi comparado pixel a pixel com o anterior: a diferença média ficou abaixo de 1/255, e só 0,05% dos pixels mudam um pouco, na borda suave da noite.

Medições numa tela de teste de 1200×1200 (`gjs -m testes/desempenho.js`):

| | 2.3 | 2.4 |
|---|---|---|
| Quadro completo (minuto, fim do giro) | 108 ms | 68 ms |
| Quadro durante o arraste | 57 ms | 21–26 ms |
| Achar o país sob o cursor | 48 µs | 4 µs |

O que foi feito, com base na medição (projetar os países custava só 1,5 ms; o grosso eram gradientes recalculados pixel a pixel):
- **Atmosfera, oceano e volume** eram ~36 ms de gradientes por quadro. Agora são desenhados uma vez por tamanho do globo e só copiados; no máximo dois tamanhos ficam guardados.
- **Noite:** desenhada em meia resolução (um quarto durante o arraste) e ampliada com suavização. É um campo suave, então não muda o visual, e custa uma fração dos pixels.
- **Brilho do Sol:** pintado só no círculo dele, não no disco inteiro.
- **Geometria pré-calculada:**
  - cada vértice vira um vetor 3D uma única vez, e projetar passa a ser uma multiplicação por matriz, sem seno e cosseno a cada quadro;
  - países inteiros atrás do planeta são descartados antes de qualquer cálculo;
  - o teste do mouse olha primeiro a caixa de cada país.
- **Bandeiras:** um cache com as 24 mais recentes (~7 MB), em vez de guardar todas (até ~63 MB).
- **Sem trabalho invisível:** com a tela bloqueada, ou um aplicativo em tela cheia cobrindo o monitor, o globo não é redesenhado; ele se atualiza quando volta a aparecer.
- **A cada minuto só os textos de tempo ("há 5 min") mudam.** A lista do mundo e o cartão não são mais recriados.
- **Mouse:** mover o mouse dentro do mesmo país não recalcula nada. A camada de destaque só é redesenhada quando há algo a destacar.
- **Ao desativar,** todos os caches de desenho são liberados.

## Novidades da 2.3

- **Manchetes do mundo ao lado do globo.** Uma coluna mostra as 10 notícias internacionais mais importantes do dia. Ao lado de cada uma aparecem a bandeira e o nome do país de que ela trata, ou "Mundo" quando a notícia não é sobre um país só.
  - Clicar na manchete abre a notícia. Clicar no país gira o globo até ele e abre o cartão. Passar o mouse sobre a manchete destaca o país no globo.
  - As manchetes vêm da editoria Mundo do Google Notícias, ordenadas pela importância editorial e por quantos veículos tratam do mesmo assunto. Se ela falhar, a extensão usa a versão em inglês (traduzida) e o Bing.
  - Ao abrir um país, o cartão ocupa o lugar da lista; ao fechar, a lista volta.
  - A coluna pode ser desligada nas preferências e fica oculta em telas com menos de 1100 px de largura.
- **Cada país com a sua cor.** Seis tons claros de atlas (sálvia, areia, rosa-argila, lilás, menta e damasco), distribuídos de modo que **dois vizinhos nunca tenham a mesma cor**.
- **Bandeira no território.** Ao passar o mouse, a bandeira do país preenche o território dele, e o nome aparece no centro. Países pequenos ganham um disco com a bandeira. O país aberto no cartão mantém a bandeira. As bandeiras são do projeto [flag-icons](https://github.com/lipis/flag-icons), sob licença MIT; a licença está em `flags/`.
- **Zoom fluido.** Durante o giro da roda do mouse, o globo é ampliado direto pela placa de vídeo e só é redesenhado em alta definição quando a roda para. Também foi corrigido um defeito antigo: cada clique da roda era contado duas vezes (o GNOME envia o evento normal e uma cópia "suave"), o que fazia o zoom pular.
- O destaque do mouse fica numa camada própria. Passar o mouse não redesenha mais o globo inteiro.

## Novidades da 2.2 (visual)

Identidade de **atlas noturno**:
- **Mapa:** continentes cor de pergaminho com fronteiras em sépia, sobre um oceano azul profundo. A noite tinge a terra de azul-ardósia.
- **Destaque principal:** a **linha do crepúsculo**, um fio âmbar que mostra onde o Sol está nascendo ou se pondo neste minuto. O âmbar é o único destaque da interface: favoritos, país selecionado, botão "Ler notícia" e o indicador de notícia de hoje.
- **Legenda viva no canto:** "Sol a pino agora:" seguido do país ou oceano onde o Sol está no zênite, atualizada a cada minuto.
- **Cartão:**
  - nome do país e manchetes na serifada do sistema, como num jornal;
  - situação da manchete numa frase, com um ponto colorido: âmbar = últimas 24 h, areia = ontem, cinza = mais antiga, vermelho = problema;
  - título original das traduções destacado por um filete;
  - entrada suave ao abrir (o GNOME a desliga se "reduzir animações" estiver ativo).
- **Dica sobre o globo:** uma etiqueta de pergaminho, como um rótulo de atlas.
- **Menu dos favoritos:** manchete em serifada, hora à direita e botão "Ler".
- **Textos:** sem caixa alta.

## Novidades da 2.1 (correções da auditoria externa)

Os 12 itens do relatório técnico foram conferidos, todos procediam e foram corrigidos. Cada critério de aceite virou um teste na pasta `testes/`.

| Item | Correção |
|---|---|
| F01 | A vista (giro/zoom) é gravada por uma instância própria de configurações. Favoritos, idioma e demais opções voltam a ser gravados na hora, também depois de "Centralizar" nas preferências. |
| F02 | O instalador extrai e valida o pacote numa pasta temporária (integridade do ZIP, UUID, arquivos obrigatórios, schema). Só então troca a versão, guardando a anterior até o fim; qualquer falha a restaura. |
| F03 | Cada cartão/lote tem a própria assinatura da consulta compartilhada. Fechar um cartão não derruba a busca de outro monitor; o download só para quando ninguém mais espera por ele. |
| F04 | Cancelar durante a tradução não devolve sucesso, não grava no cache e não avisa a interface. |
| F05 | Limpar o cache invalida consultas e gravações anteriores (geração do cache). Gravações em disco são em fila e assíncronas. |
| F06 | Política de tempo explícita: **manchete de hoje = últimas 24 horas**. Só ela encerra a busca. Reserva de até **7 dias**, sinalizada; nada mais antigo é aceito. Itens sem data não encerram a busca. O cartão mostra "HOJE", "ONTEM" ou a data, no fuso do computador. |
| F07 | Prazo total de 35 s para todas as fontes, esperas e tradução; cada download tem prazo próprio (até 12 s). Esgotado o prazo, nenhuma fonte nova é iniciada. |
| F08 | A busca automática dos favoritos confere a opção e a conexão tarifada antes de cada país, e é cancelada quando uma delas muda. "Atualizar manchetes" (manual) continua disponível. |
| F09 | A identidade do cache inclui as fontes habilitadas (Bing/GDELT). |
| F10 | O cartão aberto recebe a manchete nova da busca automática, e "há X min" avança sozinho. |
| F11 | Mensagens distintas: sem conexão, tempo esgotado, limite de consultas (HTTP 429), fontes indisponíveis e nenhuma notícia. |
| F12 | Repetições (mesma URL ou mesmo título no mesmo veículo) são removidas antes do ranking; o "consenso" conta só veículos diferentes. |
| Cartão | Em telas baixas (ex.: 1366×768) o cartão para antes da borda e o conteúdo excedente rola. |

Os testes também revelaram um defeito que o relatório não citava: respostas **HTTP 429** faziam o Soup lançar uma exceção ("429 is not a valid value for enumeration Status") em vez de indicar o limite de consultas. Corrigido.

## Novidades da 2.0

**Países favoritos**
- Clique com o **botão direito** em um país para favoritar (ou remover). No cartão de notícias, use a **☆**.
- Favoritos ganham contorno dourado e o nome escrito no globo.
- O ícone da barra superior mostra **as manchetes de todos os favoritos**. Clicar no país gira o globo até ele e abre o cartão; o botão **Abrir** vai direto para a notícia.
- Nas preferências (aba **Favoritos**): adicionar com busca, reordenar e remover.
- As manchetes dos favoritos são buscadas em segundo plano no intervalo configurado (pausado em conexões tarifadas, como dados móveis).

**Manchete do dia de cada país, com várias fontes**

A extensão percorre as fontes abaixo e para assim que encontra uma manchete confiável **das últimas 24 horas**:

1. **Edição nacional do Google Notícias no seu idioma** (Brasil, Portugal, EUA, Reino Unido, Índia, Nigéria, Quênia, África do Sul etc.): é a manchete principal do país.
2. **Edição nacional no idioma do país** (Alemanha, Japão, Argentina, França, Coreia, Rússia e cerca de 45 outras), **traduzida** para português ou inglês. O cartão mostra também o título original.
3. **Buscas no Google Notícias** pelo nome do país, no seu idioma e no idioma local.
4. **Bing Notícias** (no mercado do próprio país) e **GDELT** (veículos sediados no país), úteis para países pequenos.
5. Se não houver nada das últimas 24 horas, a notícia mais recente dos **últimos 7 dias**, sinalizada como tal. Nada mais antigo é exibido.

Nas buscas, a escolha não é simplesmente "o primeiro resultado": a extensão favorece **a imprensa local** (sites com o domínio do país, como `.mn` ou `.ao`), **a história repetida por vários veículos** (o assunto principal do dia), menções ao país no título e o frescor da notícia.

O cartão também mostra **outras manchetes** do dia (clicáveis) e de onde veio cada resultado.

**Mais estável**
- Manchetes guardadas em disco (`~/.cache/globo-vivo/`): reabrir um país é instantâneo e, **sem internet**, o cartão mostra a última manchete salva, com o horário.
- Consultas repetidas ao mesmo país são reaproveitadas; trocar de país cancela a busca anterior; o GDELT respeita o limite de 1 consulta a cada 5 s.
- Tradução pelo Google Tradutor, com o MyMemory como reserva. Se ambos falharem, a manchete aparece no idioma original.

**Globo**
- Passar o mouse destaca o país e mostra o nome com a bandeira.
- Zoom pela roda do mouse **e pelo touchpad** (de 0,65× a 2,2×).
- Dia e noite com crepúsculo suave e brilho no ponto onde o Sol está a pino.
- Países grandes na borda do globo (Rússia, Canadá, Antártida) não perdem mais pedaços, e sumiu a "costura" do meridiano 180°.
- Giro mais leve: durante o arraste, o globo é redesenhado em modo simplificado.

## Bugs corrigidos da 1.0

- **A extensão não chegava a funcionar.** A classe do globo herdava de `St.Widget` sem `GObject.registerClass`, e o GJS recusa criar o objeto ("Tried to construct an object without a GType").
- `event.get_source()` não existe mais no GNOME 45+, então cliques e arrastes falhariam. Agora usa `global.stage.get_event_actor()`.
- Arraste "preso": soltar o botão fora do globo deixava o globo girando ao mover o mouse. Agora há captura do ponteiro e verificação do botão.
- Para países sem edição própria, a busca usava o nome em inglês da base cartográfica ("Dem. Rep. Congo", "Bosnia and Herz.", "W. Sahara"…) entre aspas, inclusive na edição em português. Por isso quase nunca encontrava notícia. Agora usa nomes em português, inglês e no idioma local.
- Entidades XML decodificadas duas vezes (`&amp;lt;` virava `<`).
- Lesoto era clicável como se fosse África do Sul (o "buraco" do mapa era pintado como território sul-africano).
- Polígonos cortados por cordas retas na borda do globo; faixas de noite em "ladrilhos" de 8° com emendas visíveis.
- O zoom gravava no dconf a cada movimento da roda. Agora a gravação acontece uma vez, ao terminar.
- Com dois monitores, clicar em um cancelava a busca do outro.
- Touchpad não dava zoom (rolagem suave ignorada).

## Instalar ou atualizar

1. Salve `globo-vivo-gnome50-51-v4.6.3.zip` em **Downloads**.
2. Extraia só o instalador e rode-o (ele valida o pacote antes de mexer na versão instalada):

```bash
cd "$(xdg-user-dir DOWNLOAD)"
unzip -o globo-vivo-gnome50-51-v4.6.3.zip instalar.sh -d globo-vivo-instalador
bash globo-vivo-instalador/instalar.sh "$(xdg-user-dir DOWNLOAD)/globo-vivo-gnome50-51-v4.6.3.zip"
```

3. **Encerre a sessão e entre novamente** (Wayland).
4. Ative e configure:

```bash
gnome-extensions enable globo-vivo@romulogodoi
gnome-extensions prefs globo-vivo@romulogodoi
```

Seus ajustes e favoritos são mantidos (ficam no dconf). A 2.8 guarda a chave do Gemini no chaveiro do GNOME pela biblioteca libsecret (no openSUSE, pacote `typelib-1_0-Secret-1`). Sem ela, a extensão funciona do mesmo jeito e guarda a chave nas configurações, com aviso nas preferências. As manchetes salvas da 2.0 são descartadas uma vez, porque o formato do cache mudou.

## Como usar

| Ação | Resultado |
|---|---|
| Arrastar com o botão esquerdo | Gira o globo |
| Roda do mouse / dois dedos no touchpad | Zoom |
| Passar o mouse sobre um país | Bandeira no território e nome do país |
| Clique em um país | Cartão com a manchete do dia |
| Clique numa manchete do mundo | Abre a notícia na coluna, com o contexto por IA e as fontes |
| **Contexto** no cartão | Explica a notícia (clique de novo para fechar) |
| Clique no país ao lado da manchete | Gira o globo até ele e abre o cartão |
| Botão direito em um país | Favoritar / remover dos favoritos |
| ☆ no cartão | Favoritar / remover |
| Ícone do globo na barra superior | Manchetes dos favoritos, centralizar, preferências |

Se você usa **Desktop Icons NG (DING)** ou outra extensão que cobre a área de trabalho, os cliques podem não chegar ao globo.

## Diagnóstico

```bash
gnome-extensions info globo-vivo@romulogodoi
journalctl --user -b --no-pager | grep -i 'Globo Vivo' | tail -30
```

Quando nenhuma fonte responde, o diário registra o motivo de cada uma (ex.: `HTTP 429`, sem conexão).

## Testes

A pasta `testes/` acompanha o pacote:

```bash
cd ~/.local/share/gnome-shell/extensions/globo-vivo@romulogodoi
node testes/geo.test.mjs           # recorte dos países, noite, Sol, Lesoto
node testes/fusos.test.mjs         # horário local de cada país × Brasília
node testes/noticias.test.mjs      # leitura de feeds, ranking, F04, F06, F07, F11, F12
node testes/contexto.test.mjs      # pedido ao Gemini, respostas, erros, links das fontes
node testes/fontes.test.mjs        # catálogo, imprensa nacional, suas fontes, profundidade, reservas, top 10 por região, resultado progressivo
node testes/clima.test.mjs         # tempo e eventos extremos: grade, ciclones, limites, textos
gjs -m testes/cliente.test.js      # rede real com servidor local: F03, F04, F05, F07, F09, F11, cache, pausa de fontes, contexto por IA
GSETTINGS_BACKEND=memory gjs -m testes/chave.test.js    # chave no chaveiro do GNOME
GSETTINGS_BACKEND=memory gjs -m testes/config.test.js   # F01
bash testes/instalador.test.sh     # F02 (usa um HOME temporário)
gjs -m testes/desempenho.js        # tempo de desenho por quadro
# Sem GJS nem GNOME (só Node), com um GNOME Shell de mentira:
node --import ./testes/simulador/loader.mjs testes/simulador/revisao463.test.mjs
node --import ./testes/simulador/loader.mjs testes/simulador/ciclo.test.mjs    # ciclo de vida: ativar, buscar, rede, suspender, desativar
node --import ./testes/simulador/loader.mjs testes/simulador/cliente.test.mjs  # news.js com servidor de mentira: codificação, idioma, pedidos
node --import ./testes/simulador/loader.mjs testes/simulador/desenho.mjs       # lado JavaScript do desenho (chamadas ao Cairo por quadro)
```

Além disso, a extensão foi carregada num **GNOME Shell real sem tela** (GNOME 46, monitores virtuais de 1920×1080 e 1366×768). Na 2.8, com o Gemini simulado: notícia do top 10 sem chave (nenhum pedido), chave adicionada nas preferências (o contexto aparece sozinho), reabrir sem novo pedido, botão Contexto no cartão, limite de uso, Ver no globo, "amanhã" no top 10 e no menu, nomes no globo e a bandeira ao passar o mouse. Testes das versões anteriores:
- passar o mouse, clicar, botão direito, arrastar, zoom e menu de favoritos;
- F01 ao vivo, F08, F10 e o cartão com conteúdo máximo;
- desativar e reativar, sem nenhum erro no diário.

Em versões anteriores, a tela de preferências também foi testada: adicionar, reordenar e remover favoritos, gravar após "Centralizar", salvar e apagar a chave do Gemini no chaveiro e, na aba Fontes, profundidade, chaves de cada fonte e suas fontes.

Limitações: o ambiente de teste não acessa os sites de notícias nem a API do Gemini (as respostas da API foram simuladas no formato documentado; confira um contexto real na sua sessão). Por isso, as respostas foram simuladas no formato real de cada fonte, e só o download via Soup foi exercitado de verdade, contra um servidor local. Vale conferir na sua sessão GNOME 50:
- Brasil e Japão;
- um país sem edição própria;
- o comportamento sem internet.

## Dados, licença e limitações

- Contornos: **Natural Earth** 1:110 m (domínio público). Fronteiras disputadas seguem a base, sem posicionamento sobre soberania.
- Manchetes: Google Notícias RSS, Bing Notícias RSS, GDELT e os feeds RSS públicos das redações listadas na aba Fontes, para uso pessoal e não comercial. Os nomes dos veículos servem só para identificá-los; endereços de RSS mudam de tempos em tempos, e o diagnóstico mostra quando isso acontece. A extensão não tem endosso dessas empresas, e a disponibilidade depende delas.
- Tradução: endpoint público do Google Tradutor (o mesmo usado por várias extensões) e MyMemory. Só os títulos das manchetes são enviados.
- Tempo: [Open-Meteo](https://open-meteo.com) (CC BY 4.0), uso gratuito não comercial.
- Contexto: API do Gemini, com a sua chave e sob os termos do Google. O texto é gerado por IA e pode conter erros; as fontes ficam logo abaixo para conferir. Os termos pedem que respostas embasadas na Pesquisa Google venham com as sugestões de pesquisa: como o GNOME Shell não desenha o HTML pronto que a API envia, elas aparecem como links para a mesma busca.
- A extensão usa `Main.layoutManager._backgroundGroup`, uma API interna do GNOME que pode mudar em versões futuras.
