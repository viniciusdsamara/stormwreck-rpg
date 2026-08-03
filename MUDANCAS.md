# MUDANÇAS — diário de bordo

> **Para quem abre um chat novo neste projeto:** leia este arquivo primeiro. Ele
> conta **o que mudou e quando**. O `HANDOFF.md` conta **como o projeto está
> hoje** — os dois se completam e nenhum substitui o outro.

## Regra (vale para todo assistente que mexer aqui)

Toda alteração ganha uma entrada **no topo** desta lista, escrita **antes do
commit** e incluída nele. Uma entrada por sessão de trabalho, não por commit:
agrupe o que foi feito junto.

Cada entrada precisa responder quatro coisas:

1. **O que mudou** — em uma frase que se entenda daqui a seis meses.
2. **Por quê** — o problema real que motivou. Sem isso ninguém sabe se ainda vale.
3. **O que ficou pendente** — o que não foi feito, o que não foi testado, e o que
   depende do usuário. É a parte mais útil e a mais esquecida.
4. **Arquivos e commits** — pra achar o diff sem garimpar o `git log`.

Se uma decisão foi **revertida ou substituída**, não apague a entrada antiga:
escreva a nova dizendo que substitui a anterior. O histórico de tentativas que
falharam vale tanto quanto o das que deram certo — evita repetir o erro.

---

## 2026-08-03 — O dado tapava o dano

**O que mudou.** Os efeitos de combate agora ESPERAM o overlay do dado 3D sair da
frente antes de tocar.

**Por quê.** O usuário relatou que não via nada do combate imersivo. Não era bug
de desenho: o `playDiceRoll` mantém o overlay do dado sobre o mapa e só o esconde
**2,4 s depois** de assentar — e o número do dano vive 1,4 s. Ele nascia e morria
atrás do dado. Tudo funcionava e ninguém podia ver.

**Como.** `fxPlay` verifica `fxDiceBusy()` (overlay sem a classe `hide`) e, se o
dado está na frente, **retorna sem consumir os ids** — detalhe crítico, porque o
dedupe `FX_SEEN` marca como visto ANTES de desenhar, e consumir ali mataria o
efeito para sempre. Um poller de 120 ms (`fxWaitDice`) refaz o playback quando o
overlay fecha, com prazo máximo de 8 s para overlay preso não engolir o efeito.

**Efeito colateral necessário:** `FX_TTL_MS` de 5 s → **14 s**. Com 5 s o evento
expirava enquanto esperava o dado e o dano nunca aparecia. Quem entra atrasado
continua não revendo nada, porque o `fxSeedSeen` marca como visto tudo que já
estava no estado ao abrir a tela.

**Verificado** (modo teste, sequência cronometrada): dado girando → 0 números;
dano aplicado com o dado ainda cobrindo → 0 números (segurados, não consumidos);
dado assentando → 0; dado sai da frente → **1 número "6" no alvo**. Combate
simulado completo depois disso: rodada 2, arena com 9 nós, poller sem vazar,
zero erros de console.

**Descoberta à parte, que explicava o "nada mudou":** as 4 últimas salas do
usuário estavam todas na cena `chegada`, que **não tem encontro** — nunca houve
combate, logo nunca houve mapa tático. Todo o trabalho de combate só existe
dentro dele. A primeira luta da campanha é na cena `praia`.

**Arquivos:** `mp.js`.

---

## 2026-08-03 — Combate imersivo: números de dano, arena viva e foco de turno

**O que mudou.** O combate ganhou leitura visual: número flutuante em cada dano
(crítico dourado com "!", cura verde, "errou" esmaecido, ½/×2/imune), tremor do
mapa em golpe pesado, barra de HP com rastro fantasma que encolhe atrasado,
morte com token dissolvendo, faixa "⚔ Rodada N" e escurecimento de quem não está
agindo. E cada arena agora é viva: espuma e respingos na praia, fungos pulsando e
poça ondulando nas cavernas, brasas subindo das fendas de lava, sigilo de Orcus
pulsando no naufrágio, estrelas/luar/altar no observatório — derivado dos tiles
reais dos mapas, não de coordenadas chumbadas.

**Como foi feito.** Pedido do usuário: "5 agentes para desenvolver melhor o
combate". Rodaram em 3 ondas para não colidirem no mp.js: exploração (mapa do
motor FX existente com âncoras) + design (espec com valores/keyframes/orçamentos)
→ implementação em paralelo com posse exclusiva de arquivo (FX de dano no mp.js;
`arena-fx.js` novo e autocontido, API `ARENA.decorar`, CSS injetado) → verificação
no browser com combate simulado.

**Decisões de arquitetura que valem reler antes de mexer:**
- Números saem dos eventos `react`/`heal` já existentes em `st.fx` (campos NOVOS
  `amt`/`heavy` — aditivos, compatíveis com cliente antigo). Nada de evento novo.
- Efeitos de EVENTO usam o dedupe `FX_SEEN`; efeitos de ESTADO (banner de rodada,
  dim, fantasma de HP) usam "último valor visto" em variável de módulo — o SVG é
  destruído a cada render e há 6-10 renders por turno de inimigo.
- O banner sobrevive ao rebuild via `animation-delay` NEGATIVO (re-anexado com o
  tempo já decorrido). A arena idem: markup determinístico em cache (seed fixa
  por mapa) + delays negativos, senão cada render "resetava" o ciclo visual.
- Tremor no `.tac-mapwrap`, nunca no token (o token usa transform pro slide de
  movimento) nem no body.
- Camada ambiental SOB a névoa — senão fungo brilhando vazaria posição de área
  não explorada.

**Achado do verificador, corrigido:** a animação de morte era INALCANÇÁVEL — o
`tacKill` remove o token de `st.tactical.pos` no mesmo tick do emit, então o
playback nunca achava o token para dissolver. Correção: fantasma (`.fx2-ghost`,
disco + ✕ que gira, afunda e some) desenhado na posição `d.at`, que é capturada
antes do `tacKill` exatamente para isso. Verificado pelo caminho real de morte.

**Medido na verificação (browser, combate simulado completo):** 23 números
flutuantes na luta da praia (hit/crit/errou), nunca >12 simultâneos; camada da
arena na posição certa (após a grade, sob a névoa) nos 3 mapas testados;
`renderGame()` com combate + arena = **16,4 ms** em média (teto aceitável: 50);
zero erros de console; movimento por clique continua funcionando.

**Pendente / não verificável aqui:**
- **Qualidade VISUAL** — toda a evidência é DOM/console (painel oculto não
  compõe frames). Falta o usuário jogar um combate e julgar com os olhos.
- `fx2-shake-big` (sopro de dragão) não flagrado ao vivo — código e CSS conferidos.
- Celular, multiplayer com 2+ clientes e `prefers-reduced-motion` na prática.

**Arquivos:** `mp.js` (FX + emissões + gancho), `arena-fx.js` (novo),
`index.html` (script tag + carimbos `20260803f`).

---

## 2026-08-03 — Asterisco lido em voz alta e as vozes que não mudavam

**O que mudou.** Dois defeitos reportados em jogo, na primeira vez que a voz rodou
de verdade com personagens.

**1. Ele lia "asterisco".** A limpeza só desfazia `*itálico*`. Diante do
`**negrito**` que o modelo emite, sobrava um par — e o Piper lia. A lógica antiga
de contar pares existia para o contador do streaming não desalinhar; foi trocada
por **remover todo asterisco, sem olhar par**, que é mais simples e igualmente
seguro: remover um conjunto FIXO de caracteres preserva prefixos, que é a única
propriedade de que o contador precisa. Verificado nos 63 cortes de uma narração.

**2. A voz não mudava nos personagens.** Três causas empilhadas:
- **`saude()` não devolvia `voices`.** O `mp.js` fazia `setVozesPiper(h.voices)`
  com `h.voices` sempre `undefined` — catálogo vazio, todo mundo na voz do
  narrador. O sintoma não apontava pra lugar nenhum.
- **O catálogo só era buscado se o Mestre clicasse em "Testar conexão"**, e os
  outros jogadores nunca clicam nisso. Agora o `tts.js` busca sozinho, uma vez
  por endereço, no `comecar()`.
- **Sem preferência salva, a voz padrão do servidor ficava no sorteio** dos
  personagens — e um deles saía idêntico ao narrador (Korr caiu em `faber`).
  Entrou `vozNarradorEfetiva()`: sem preferência, vale a padrão do `/health`, e
  ela sai do sorteio.

**Também corrigido:** `setElenco()` zerava a memória de "quem falou por último" a
cada chamada — e o `mp.js` chama a cada `renderGame`. Agora só zera quando o
elenco muda de fato, senão um «Sim.» solto perdia o dono.

**Pendente.** Continua sem teste em partida real com vários NPCs conversando.

**Arquivos:** `tts.js`.

---

## 2026-08-03 — Vozes por personagem e prosódia por contexto

**O que mudou.** Cada personagem fala com a própria voz, e o ritmo muda entre
combate e cena normal.

**Por quê.** Pedido do usuário: "quero vozes para os outros personagens" e "um
pouco mais de emoção".

**Sobre "emoção": não dá, e é bom deixar registrado pra ninguém tentar de novo.**
O Piper é TTS rápido e *plano* — não tem tag de emoção nem controle de sentimento.
Só existem três botões: `length_scale` (ritmo), `noise_w` (variação) e
`sentence_silence` (pausa). Foram gerados áudios de comparação e o usuário ouviu:
melhora, tira parte do robótico, mas **não é atuação**. Emoção de verdade exigiria
outra classe de modelo (XTTS, F5-TTS), pesada demais pra esta máquina, ainda mais
com o Ollama disputando. O que entrou foram três presets: `normal`, `combate`
(mais seco e rápido) e `solene` (mais lento e grave).

**Atribuição de voz: por ASPAS, não por marcador novo.** A alternativa era pedir
`[VOZ:Fulano]` ao modelo, e já está medido neste diário que marcador novo não é
seguido de forma confiável. As aspas já estão no texto e não custam nada ao
modelo. O `tts.js` quebra a frase em narração (fora das aspas) e fala (dentro), e
descobre o dono da fala procurando um nome do elenco — que o `mp.js` monta a
partir dos NPCs da cena e dos personagens.

**Dois defeitos achados no próprio teste, antes de ir pro ar:**
- **Colisão de vozes.** A primeira versão escolhia a voz por hash do nome; com só
  3 vozes fora a do narrador, `Sabast` e `Korr` caíam na mesma. Passou a usar a
  **posição no elenco** — quem está na mesma cena sai sempre diferente enquanto
  houver voz sobrando.
- **Narração roubada.** Em *"O vento uiva. «Fujam!» A areia se abre"*, o trecho
  curto bloqueava a divisão e a frase INTEIRA saía na voz do personagem. Agora,
  quando não dá pra dividir, só usa a voz do personagem se a fala for a maior
  parte da frase (≥60%); senão é do narrador.

**Servidor.** `/speak` passou a aceitar `v` (voz), `ls`, `nw` e `ss`; `/health`
publica o catálogo. O nome da voz é conferido contra a lista de `.onnx` presentes
e **nunca vira caminho direto** — testado com 8 casos, incluindo `../../` e
caminho absoluto: tudo cai na voz padrão. A chave do cache inclui voz e prosódia.

**Vozes instaladas:** as quatro pt-BR do catálogo oficial — `faber` (narrador
padrão), `cadu`, `jeff` e `edresson`.

**Pendente / a saber.**
- **A detecção de ffmpeg depende do PATH de quem inicia o servidor.** Subindo por
  um shell sem ffmpeg no PATH, ele serve WAV silenciosamente (5× mais pesado).
  Pelo `iniciar-mesa.bat` normal ele acha. Vale um aviso mais gritante no log.
- A heurística de aspas **erra em diálogo ambíguo** — quando não acha nome, cai no
  último que apareceu, e na dúvida no narrador. Não foi medida em jogo real.
- Falta ouvir em partida de verdade com vários NPCs falando.

**Arquivos:** `tts.js`, `piper-server.js`, `mp.js`, `index.html`.

---

## 2026-08-03 — O Piper saiu do papel: instalado, ouvido e medido

**O que mudou.** Nenhuma linha de código da voz. O que mudou é que ela **existe de
verdade** nesta máquina, e os números que faltavam foram medidos. A branch também
recebeu o `master` por merge.

**Por quê.** A entrada anterior deixou três pendências, todas do tipo "só o usuário
resolve": Piper nunca instalado, túnel nunca levantado, voz nunca escolhida. A
primeira caiu.

**Instalado (Windows, via winget e download direto):**

| O quê | Versão / origem |
|---|---|
| Piper | `piper_windows_amd64.zip` 2023.11.14-2 → `v2-multiplayer/piper/` |
| Voz | `pt_BR-faber-medium` (63 MB) do HuggingFace → `v2-multiplayer/vozes/` |
| cloudflared | 2026.7.3 |
| ffmpeg | 8.1.2 |

**Medido com a voz real** (antes só existia o `--mock`):

- **Real-time factor 0,048** — 5,77 s de áudio em 0,28 s de CPU. ~20× mais rápido
  que tempo real. Latência de voz não é problema, e a decisão de deixar a GPU de
  fora se confirma.
- `/health` responde `engine: piper`, `format: mp3` — o ffmpeg foi detectado.
- Uma frase = **36,8 KB de MP3 para 4,5 s** (~490 KB/min), como o `VOZ.md` previa.
- **Cache confere:** 640 ms na 1ª chamada, **2 ms** na repetição, e os dois
  downloads são byte a byte idênticos.
- Token errado → **403**. `Range: bytes=0-1` → **206** (o que o Safari do iPhone
  exige).

**Merge do master na branch.** Conflito único e trivial — o bloco de tags de
script, porque as duas linhas mexeram nos carimbos de cache. Resolvido unificando
**todos** os arquivos em `20260803b`. Carimbos diferentes entre arquivos fazem o
navegador servir um misto de cache novo e velho; isso já custou um "a mudança não
apareceu" no dia anterior. `mp.js` mesclou sozinho. `validate.js` 33/33.

**O túnel subiu — e o lançador estava quebrado.** Na primeira tentativa o
`iniciar-mesa.js` morreu com `'C:\Program' não é reconhecido como um comando`.
Causa: `spawn(..., { shell: true })` no Windows manda **uma linha só** pro
`cmd.exe`, que quebra no primeiro espaço — e o node mora em
`C:\Program Files\nodejs\`. Corrigido pondo aspas no comando e nos argumentos
quando há espaço. Era um bug invisível em qualquer máquina cujo node estivesse
num caminho sem espaço; só apareceu rodando de verdade aqui.

Com ele de pé, o túnel foi verificado de fora: `/health` 200, `/speak` **200 com
`audio/mpeg`, 37 KB em 0,89 s** (ida à internet + síntese + volta), `Range` 206 e
token errado 403. Um `.bat` de duplo clique agora sobe voz + túnel e copia a URL.

**A armadilha do interruptor.** Em jogo a voz não saiu, com servidor certo e teste
verde. Causa: `ligado()` vem `'0'` por padrão e `motor()` devolve `'off'` quando
não está ligado — e `alimentar`/`falar`/`finalizar` **desistem em silêncio** nesse
caso. O botão "Testar conexão" verifica o servidor e guarda a URL, mas **não liga
a narração**; dava para testar com sucesso, compartilhar com a mesa e não ouvir
nada, sem pista nenhuma do motivo. Agora, quando o teste passa e a narração está
desligada, a nota avisa em vez de dar só o ✅. Verificado no navegador: com a
narração ligada, a frase vai pro `/speak` e volta `206`.

**Pendente.**
- **A voz ainda não foi escolhida.** O `pt_BR-faber-medium` foi instalado por ser
  o que o `VOZ.md` indica; a `voz-teste.html` compara alternativas e ninguém rodou.
- **A integração em jogo não foi ouvida.** Servidor e síntese estão provados
  isoladamente; falta uma partida real com o 🗣️ ligado.
- A branch **ainda não foi para o `master`**, então a `voz-teste.html` não abre no
  celular pela URL do Pages.

**Arquivos:** `piper/` e `vozes/` (ignorados pelo git), `v2-multiplayer/index.html`
(carimbos), `v2-multiplayer/mp.js` (BUILD), `MUDANCAS.md`.

---

## 2026-08-03 — Este diário passa a existir

**O que mudou.** Criado o `MUDANCAS.md` e amarrado no `CLAUDE.md` (que todo chat
carrega sozinho ao abrir o projeto) e no `HANDOFF.md`.

**Por quê.** O `HANDOFF.md` descreve o **estado** do projeto, não a **história**.
Um chat novo não tinha como saber o que havia mudado, quando, nem — o que mais
importa — o que já tinha sido tentado e falhado. O registro tem que estar no
`CLAUDE.md` porque é o único arquivo lido automaticamente; um diário que ninguém
é obrigado a abrir não serve.

**No mesmo movimento, o `CLAUDE.md` foi desencalhado.** Ele ainda descrevia o
projeto como era antes do multiplayer, e uma seção chegava a atrapalhar: a
"SUA PRIMEIRA TAREFA NESTA SESSÃO" mandava validar um Elfo Mago e um Anão
Guerreiro no Node e **parar e esperar**. Um chat novo obedecia isso mesmo quando
o pedido era da V2 — rodava a validação da V1 e travava sem fazer o que foi
pedido. Trocada por "COMO COMEÇAR UMA SESSÃO", que aponta pro diário e diz
explicitamente que não há ritual de entrada.

Outras defasagens corrigidas no mesmo arquivo:
- "duas pessoas no mesmo computador" era a V1; agora há uma tabela V1 × V2 e a
  regra de que "mexer no projeto" significa mexer na V2.
- A lista de arquivos só tinha a V1. A tabela de decisões dizia que a chamada
  era direto do browser — verdade na V1, falso na V2, onde passa pela Edge
  Function com a chave no servidor. Faltavam Ollama, voz e os 3 modos de idioma.
- A lista de marcadores não tinha os da V2 (`[SUGESTOES]`, `[CHARACTER]`,
  `[HIT]`, `[DANO]`, `[CONDICAO]`, `[REMOVER_CONDICAO]`, `[REVELAR_LOCAL]`) nem
  o aviso de que modelo local não segue o protocolo sozinho.
- O roadmap listava como pendente três coisas **já feitas**: tracker de
  iniciativa, prompt caching e modo 3+ personagens.
- "ANTES DE COMEÇAR" mandava rodar `git init` num repositório que já está
  publicado no GitHub há meses.

Acrescentada também a fronteira entre o que o assistente consegue testar (lógica
no Node, servidores locais) e o que só o usuário testa (IA de verdade,
multiplayer com 2 contas, Piper, túnel, celular) — com a instrução de declarar a
diferença em vez de dar como pronto.

**Pendente / a conferir.** O histórico anterior a hoje foi **reconstruído a
partir das mensagens de commit**, não de anotações da época — está fiel ao que
foi feito, mas pode ter perdido decisões discutidas em conversa e nunca
commitadas. Se você lembrar de alguma, acrescente.

**Arquivos:** `MUDANCAS.md` (novo), `CLAUDE.md` (revisão geral), `HANDOFF.md`.

---

## 2026-08-03 — Narração falada: a voz do Mestre

**O que mudou.** O Mestre agora **fala**. Camada de voz completa: servidor local
de síntese, motor trocável, painel por aparelho e lançador que sobe a mesa
inteira num duplo clique.

**Por quê.** A campanha era só texto e o usuário queria voz sem custo por uso.
Descartada a nuvem paga; o alvo era rodar local na máquina dele (RX 6600 XT +
Ryzen 5 7000). Ficou decidido que a **GPU não entra** — gfx1032 não tem ROCm
oficial (é o mesmo motivo do 7B rodar a 13 tok/s) e o Piper roda em CPU de sobra.

**As duas restrições que definiram a arquitetura** (não reabrir sem ler isto):

1. **Celular não roda Piper** — falta CPU e falta binário. Só pode receber áudio
   pronto.
2. **A página é HTTPS e não pode chamar `http://`.** O `localhost` é a única
   exceção da regra — salva a máquina do Mestre, não as dos outros. **IP de LAN
   não tem essa isenção**, mesma casa ou não. Foi por isso que "cada aparelho
   chama o Piper pela rede" foi descartado, e por isso entrou o túnel.

Resultado: a máquina do Mestre sintetiza **uma vez** e serve a mesa toda, via
túnel `cloudflared` (conexão de saída — sem porta no roteador). Isso dispensou a
alternativa que estava na mesa antes: gerar MP3 e subir pro Supabase Storage.

**Três armadilhas pagas, documentadas pra não voltarem:**

- **Range requests não são opcionais.** O Safari do iPhone pede
  `Range: bytes=0-1` antes de tocar e desiste se vier `200` em vez de `206`.
- **O saneamento do texto tem que ser estável durante o streaming.** A voz sai
  frase a frase e um contador marca o que já foi falado; se o texto limpo mudar
  de tamanho no começo, o contador desalinha e **a narração é falada duas
  vezes**. Causa encontrada: o `*` de itálico é caractere comum até o par
  fechar, e aí some. Correção: durante o streaming, **cortar** no abridor
  pendente (`[` sem `]`, `*` ímpar) em vez de deixá-lo passar.
- **`TTS.finalizar()`, nunca `TTS.falar(resposta)`** no cliente do Mestre. A
  resposta final não é igual ao que foi transmitido — o `mpFixCombatStart`
  reescreve o texto — e a diferença desalinha o mesmo contador.

**Verificado aqui:** cache (5 pedidos simultâneos do mesmo texto = 1 síntese),
Range 206, CORS, token, streaming frase a frase nos dois clientes (Mestre e
jogador), e degradação com o servidor fora do ar (cai pro navegador sem travar).
O corte em frases foi testado em 72 combinações (8 narrações × 9 tamanhos de
pedaço, de 1 a 999 caracteres). `validate.js` 33/33. V1 intocada.

**Pendente:**
- **Ninguém ouviu o Piper de verdade** — aqui só rodou o modo `--mock` (bipe).
  Falta o usuário instalar o binário e a voz `pt_BR-faber-medium`.
- **O túnel nunca subiu de verdade**; só o caminho `--sem-tunel` foi exercitado.
  Se algo furar, o suspeito é o `cloudflared` (versão/PATH), não a lógica.
- **Falta escolher a voz** na `voz-teste.html` — e no celular ela só abre pela
  URL do Pages, que serve o `master`; a branch ainda não foi mesclada.

**Arquivos:** `v2-multiplayer/` — novos `tts.js`, `piper-server.js`,
`iniciar-mesa.js`, `iniciar-mesa.bat`, `voz-teste.html`, `VOZ.md`; alterados
`mp.js`, `index.html`. Raiz: `HANDOFF.md` (seção 5c), `.gitignore`.
**Commits:** `086f513`, `db76fe6`, `7b3b4b7`.

---

## 2026-08-02 — Motor de IA local (Ollama), streaming e o combate que não começava

**O que mudou.** O Mestre passou a poder rodar num modelo **local e grátis**, com
a narração aparecendo em tempo real.

**Por quê.** Cada sessão custava tokens da Anthropic. Com Ollama na máquina do
Mestre o custo vai a zero — e como só o cliente do admin chama a IA, só a máquina
dele precisa do modelo.

**Decisões medidas (não reabrir sem medir de novo):**
- **Motor híbrido:** criação de personagem na nuvem, partida no Ollama. A criação
  exige JSON válido e o modelo local só acerta ~77%; em jogo, os marcadores saem
  100%. Criar acontece uma vez por jogador e custa centavos.
- **Temperatura 0.25**, não 0.8. A 0.8 o modelo local erra o formato dos
  marcadores com frequência; a 0.25 a conformidade vai a 100%.
- **Modelo padrão `qwen2.5:7b-instruct`**, apesar do 3b ser 4,5x mais rápido
  (59 contra 13 tok/s). O 3b foi reprovado no que importa: inicia combate em 56%
  contra 100% do 7b, e vaza pedaços da instrução dentro da narração.
- **`keep_alive: 30m`** — o Ollama descarrega o modelo após 5 min parado, e numa
  mesa com pausas cada jogada pagava o recarregamento de 4,7 GB.

**O combate que nunca começava.** Dava pra "derrotar" inimigos só narrando, sem
iniciativa nem dados: o Mestre pedia `[ROLL:ataque]` em vez de
`[COMBAT_START:id]` — 0/9 no 3b **e** no 7b. Endurecer o prompt não resolveu, e
escrever "NÃO pode conter [ROLL:ataque]" piorou (o modelo trocou por
`[ROLL:Atletismo]`, uma saída lateral pior). A garantia virou **código**:
`mpFixCombatStart()` converte pedido de ataque fora de combate, em cena que tem
encontro, no `COMBAT_START` certo. Vale pra qualquer motor. 7b foi a 6/6.

**Armadilha registrada:** o `model` que chega no adaptador é o da **nuvem**
(`ROOM.model`) — quem chama não sabe qual motor está ativo. Mandar esse nome pro
Ollama dá `404 model not found`. O modelo local vem **sempre** de
`AI.ollamaModel()`. Passou despercebido porque o teste chamava `AI.chat()`
direto, sem o campo `model`.

**De quebra:** ficou provado que o Private Network Access do Chrome **não**
bloqueia — a página HTTPS do Pages fala com o servidor local. O 404 vinha do
próprio Ollama.

**Pendente:** o modo econômico agora decide pelo motor (no Ollama o token é
grátis, então narração pobre era desperdício), mas a escolha explícita do Mestre
continua mandando.

**Arquivos:** `v2-multiplayer/ai.js` (novo), `mp.js`, `index.html`,
`creation-mp.js`, `test-ollama*.js`.
**Commits:** `b91dac8` → `0b588c3` (11 commits).

---

## 2026-06-28 — Modo econômico, perfil do personagem e campanha canônica

**O que mudou.** Modo econômico (gasta o mínimo de IA durante a jogatina); o
Mestre passou a acessar defeitos e motivações do personagem na narrativa; e a
campanha ganhou elementos canônicos de Stormwreck Isle. Mapa tático com
fit-to-screen.

**Por quê.** O output do Haiku custa 5x a entrada — encurtar a narração e o
histórico, e deixar o turno dos inimigos ser narrado pelo sistema, corta a maior
parte do gasto.

**Commits:** `1249123`, `c8bf84d`, `967b93f`, `30972c4`, `b193998`.

---

## 2026-06-27 — Combate tático: a grande safra

**O que mudou.** 39 commits construindo o combate tático em tabuleiro. Em blocos:

- **Pipeline de dano (P0):** caminho único, com resistências, imunidades e
  fraquezas dos monstros.
- **Condições (P1a):** passaram a afetar ataques de verdade — vantagem,
  desvantagem, crítico automático — e a ter duração, em vez de valerem pra
  sempre.
- **Reações (P1b):** ataques de oportunidade.
- **Habilidades de classe (P1c):** resolvidas por código no tabuleiro.
- **Concentração, buffs/debuffs (P2)** e **áreas de efeito com fogo amigo (P3).**
- **Apresentação:** dados 3D com a forma de cada tipo, intro de iniciativa, card
  de "de quem é a vez", telegrafia de movimento/ataque, inimigo emergindo da
  névoa, movimento passo a passo na grade.
- **i18n:** três modos de idioma (pt / pt-en / en) numa camada de exibição.
- **Mobile:** UI de combate consertada em telas estreitas.

**A caça mais longa: a trava do alt+tab.** Sete commits atrás da mesma falha —
trocar de janela travava a partida. Passaram por suspeitos errados (overlay de
dados prendendo o clique, `engineBusy`, `saveState` pendurando, o Mestre relendo
o próprio estado). **A causa real, confirmada por diagnóstico:** `refreshRoom`
zerava `MEMBERS`. Fica registrado porque o sintoma é genérico e convida a
reincidir nos mesmos becos.

**Commits:** `b47d59e` → `baca556` (39 commits).

---

## Antes disso

V1 single-player, congelada na tag `v1-offline`. Não é tocada sem pedido
explícito — ver `CLAUDE.md`.
