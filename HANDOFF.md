# HANDOFF — Tormenta de Stormwreck (RPG D&D 5e com Mestre IA)

> **Para o assistente que pegar este projeto:** este arquivo é o contexto completo para
> continuar o trabalho usando só este repositório. Leia tudo antes de agir. Comunique-se
> em **português do Brasil**. Há duas versões: **V1 (single-player, estável e congelada)**
> e **V2 (multiplayer, em construção)**. **NÃO altere o V1** sem o usuário pedir.
>
> **Leia o `MUDANCAS.md` antes deste arquivo.** Ele é o diário de bordo: diz o que mudou
> e quando. Este aqui diz como o projeto **está**; o diário diz como ele **chegou aqui**,
> incluindo tentativas que falharam e decisões que foram medidas. E toda sessão que
> alterar qualquer coisa **precisa acrescentar uma entrada lá**.

---

## 1. Visão geral

App web (HTML + JS vanilla, **sem build**) onde a IA (Claude) é o **Mestre** de uma campanha
de D&D 5e — "Dragons of Stormwreck Isle" — mecanicamente fiel ao Livro do Jogador (nível 1–3).

- **Repositório (público):** https://github.com/viniciusdsamara/stormwreck-rpg
- **GitHub Pages** está ligado e serve o repositório.
- **Usuário/dono:** comunica em português; prefere salvar arquivos locais em `C:\` (nunca OneDrive).
  É o **admin** do sistema (conta de e-mail bootstrapada como admin no Supabase).

### URLs (GitHub Pages)
| O quê | URL |
|---|---|
| V1 single-player (padrão) | `https://viniciusdsamara.github.io/stormwreck-rpg/` |
| V1 congelada (1 arquivo)   | `…/stormwreck-rpg/v1-offline/stormwreck-v1.html` |
| **V2 Multiplayer**         | `…/stormwreck-rpg/v2-multiplayer/` |
| Painel de admin (acesso)   | `…/stormwreck-rpg/admin.html` |

---

## 2. Estrutura de arquivos

### Raiz (V1 — single-player, NÃO MEXER sem pedido)
- `stormwreck.html` — app V1 completo (login, setup, criação, **tela de jogo de 3 colunas**, modais) + todo o CSS.
- `game.js` — engine + UI do V1 (auth, criação, dados, combate, marcadores, salvar/carregar, menu, mapa, controle de acesso).
- `rules.js` — dados + lógica pura de D&D 5e (raças, classes, magias, `buildCharacter`, motor de rolagem). **Sem DOM.**
- `campaign.js` — cenas e encontros da campanha (`CAMPAIGN`).
- `build-standalone.js` — gera `stormwreck-standalone.html` (1 arquivo). **Cuidado:** usar função no `String.replace` (senão `$$`→`$` quebra o `$`).
- `validate.js` — 33 asserções de regra; rodar no Node. Esperado: **33/33**.
- `index.html` — entrada do Pages (redireciona para `stormwreck.html`); tem botão "Jogar em grupo" → `v2-multiplayer/`.
- `admin.html` — **painel do admin** (compartilhado V1+V2): autoriza/bloqueia contas, dá/tira admin.
- `REGRAS-5e.md` — referência mecânica original (não é o livro; pode ser pública).
- `.gitignore` — exclui `livro-jogador-referencia.md` (direitos autorais), `server.js`, etc.

### `v1-offline/` — V1 **congelada** (tag git `v1-offline`). Não editar.

### `v2-multiplayer/` — V2 multiplayer (EM CONSTRUÇÃO)
- `index.html` — lobby (hub/sala/pendente) **+ a tela de jogo copiada do V1** (3 colunas). Lobby e criação têm CSS próprio; a tela de jogo usa o CSS do V1 portado.
- `mp.js` — camada multiplayer: lobby, criar/entrar em sala, roster ao vivo (Realtime), início da partida, **sincronização do estado**, **engine no admin**, ações dos jogadores, render da tela de jogo no estilo V1.
- `creation-mp.js` — criação de personagem (guiada + conversa com a IA), portada do V1, devolve a ficha via callback.
- `ai.js` — **motor da IA**: `AI.chat()` despacha entre **Anthropic** (Edge Function `dm`) e **Ollama** (local). Também tem `repairMarkers()`, que conserta a saída de modelos locais. Único ponto de saída para a IA no V2.
- `test-ollama.js` — mede se um modelo local consegue seguir o protocolo de marcadores. Roda no Node: `node test-ollama.js [modelo] [repetições]`.
- `tts.js` — **voz do Mestre**: motores `navegador` (Web Speech) e `piper`, preferência por dispositivo. Fala frase a frase durante o streaming. Ver `VOZ.md`.
- `piper-server.js` — servidor de voz local (roda na máquina do Mestre, como o Ollama). Sintetiza uma vez e serve a mesa toda. `--mock` sobe um bipe pra testar sem o Piper instalado.
- `iniciar-mesa.js` / `iniciar-mesa.bat` — sobe voz + túnel `cloudflared` e copia a URL pronta pro painel do Mestre.
- `voz-teste.html` — ferramenta de decisão: fala um trecho real da campanha com todas as vozes do aparelho, marcando quais são neurais. Abra no Chrome, no Edge e no celular — o catálogo muda em cada um.
- `VOZ.md` — instalação e operação da narração falada.
- `rules.js`, `campaign.js`, `game.js` — **cópias** do V1 (reaproveitadas; `game.js` foi copiado mas a V2 usa principalmente rules/campaign + mp.js/creation-mp.js). Atenção: o `index.html` do V2 **não carrega** o `game.js`.
- `serve.js` — servidor estático de dev (porta 5180).
- `README.md` — decisões e plano das fases.

---

## 3. Backend (Supabase) — projeto `qyqvnokqkukhecnpykds` ("stormwreck-rpg", região sa-east-1)

- **Chave publishable** (anon) já está **hardcoded no código** (`SUPA_KEY`) — é pública, ok.
- **Chave da Anthropic** = **segredo do servidor** `ANTHROPIC_API_KEY` (nos secrets da Edge Function). NUNCA vai pro cliente. Não temos acesso a ela no chat; se precisar, o usuário gerencia no painel do Supabase.

### Edge Function `dm` (v6) — proxy seguro da Anthropic
- `verify_jwt: true`. Recebe `{model, max_tokens, system, messages}`, repassa para a Anthropic com a chave do servidor.
- **Controle de custo:** consulta `public.access` — só conta com `allowed=true` consegue chamar (senão 403). CORS libera `viniciusdsamara.github.io` e `localhost:5179/5180`.

### Tabelas (schema public, todas com RLS)
- `saves` — saves do V1 (`user_id`, `slot`, `data` jsonb).
- `access` — **controle de acesso**: `user_id`, `email`, `allowed` (bool), `is_admin` (bool). Trigger `handle_new_user` insere novo cadastro como **pendente** (`allowed=false`). Dono bootstrapado como `allowed=true, is_admin=true`.
- `rooms` — salas V2: `id`, `code` (convite), `host_id`, `admin_plays`, `model`, `gm_mode`, `status` (`lobby`/`playing`/`ended`), `scene_id`, `turn_owner`, `state` (jsonb com o jogo), `max_players`.
- `room_members` — membros: `room_id`, `user_id`, `display_name`, `role` (`admin`/`player`), `sheet` (jsonb da ficha), `ready`, `online`.
- `room_actions` — fila de ações dos jogadores (a engine do admin consome): `room_id`, `user_id`, `display_name`, `text`, `processed`.

### Funções SECURITY DEFINER (evitam recursão de RLS) + RPC
- `is_room_member(uuid)`, `is_room_admin(uuid)`, `am_i_allowed()`, `is_app_admin()`.
- `join_room(p_code, p_name)` — entra na sala pelo código (insere membership).
- Realtime habilitado em `rooms`, `room_members`, `room_actions`.

> Há um MCP do Supabase disponível neste ambiente (apply_migration, deploy_edge_function,
> execute_sql, get_advisors, etc.). Em outro dispositivo pode não haver — nesse caso, mudanças
> de banco/função precisam ser feitas pelo painel do Supabase ou CLI.

---

## 4. Arquitetura do MULTIPLAYER (V2) — decisões já tomadas com o usuário

- **Admin configurável por sala:** ao criar, escolhe entrar como **jogador-admin** (joga + controla) ou **Mestre puro** (só controla).
- **Cada jogador cria o próprio personagem** (guiada ou conversando com a IA) — salvo em `room_members.sheet`.
- **Tempo real:** todos assinam a sala via Realtime; o estado vive em `rooms.state`.
- **Admin é a engine:** SÓ o cliente do admin chama a IA / roda a lógica e grava `rooms.state`.
  Jogadores **enviam ações** para `room_actions` e **renderizam** a partir do estado compartilhado.
- **Convite por link:** a sala gera link `?sala=CODIGO`; quem abre entra direto após login. Sem o link/código não entra.
- **Controle de vez:** rodízio entre os personagens (índice `turnIndex`); só o jogador da vez digita.

### Importante sobre APARÊNCIA (pedido explícito do usuário)
- **Lobby e criação de personagem:** manter como estão (o usuário aprovou). NÃO trocar pela do V1.
- **Tela de jogo (o "chat"):** deve ser **idêntica à do V1** (layout de 3 colunas, cards de ficha
  com HP/mini-atributos, narrativa em balões DM/jogador, topbar, painel de rolagens). Já foi portada.

---

## 5. Status das fases (multiplayer)

- **M1 — Salas + lobby:** ✅ feito (tabelas, RLS, Realtime, criar/entrar, roster, papel configurável, convite por link).
- **M2 — Criação de personagem no lobby:** ✅ feito (guiada + conversa com IA; salva em `room_members.sheet`).
- **M3 — Estado compartilhado:** ✅ feito (admin inicia; `rooms.state`; todos entram via Realtime).
- **M4 — Engine do admin + ações em tempo real:** ✅ construído (fila `room_actions`; admin roda a IA; passa a vez).
- **Tela de jogo no estilo V1:** ✅ feito (layout 3 colunas portado do V1).
- **M5 — Painel de controles do admin durante a partida:** ✅ feito (`#gmCtrlBtn` na topbar abre o modal com modelo da IA, motor da IA, modo econômico, idioma, pular vez e encerrar partida).
- **M6 — Polimento:** ⏳ pendente. Inclui: **espelhar os cards de rolagem para os jogadores** (hoje a engine roda no admin e só ele vê os roll-cards animados; jogadores veem o resultado já narrado no texto), reconexão, admin ausente (pausa), salvar/retomar sala, mobile, desativar cadastro público (opcional).

---

## 5b. Motor da IA: Anthropic ou Ollama local

O V2 tem **um único ponto de saída** para a IA: `callClaudeMp` (em `creation-mp.js`), que apenas
delega para `AI.chat()` no `ai.js`. Quem escolhe o motor é o `ai.js`:

- **`anthropic`** (padrão) — Edge Function `dm`, chave no servidor, custa por token.
- **`ollama`** — modelo local na máquina de quem roda a engine. Grátis.

A escolha fica em **localStorage, por dispositivo** — não no estado da sala. Motivo: no V2 só o
cliente do admin chama a IA, então só a máquina dele precisa ter Ollama; os outros jogadores
recebem tudo pelo Supabase e não mudam nada. O seletor está no painel do Mestre, com campo de
endereço, campo de modelo e um botão que testa a conexão e lista os modelos instalados.

### Por que existe o `repairMarkers()`
Modelos locais pequenos **não seguem o protocolo de marcadores de forma confiável**. Medido com
`qwen2.5:7b-instruct` (temp 0.25) via `test-ollama.js`: só **17%** das respostas saem perfeitas.
Os erros recorrentes são quatro — colchetes faltando, atributo por extenso (`Força`) ou em inglês
(`DEX`), campo a mais (`[ROLL:save:SAB:12:13]`) e, o pior, **continuar narrando depois do `[ROLL]`**,
às vezes já entregando o desfecho antes do dado (viola a regra de ouro).

Com o reparo aplicado: **18/18 sem nenhuma falha grave**. Restam falhas leves — pede rolagem em
ações triviais e quase nunca emite `[SUGESTOES:...]`.

> A temperatura do Ollama é **0.25 de propósito**. A 0.8 o formato desanda. Se subir, meça de novo.

### Criação de personagem: mais frágil que o jogo (medido)
`test-ollama-criacao.js` roda a conversa de criação inteira e valida o JSON contra as regras
(raça/classe canônicas, point-buy de 27, perícias existentes). Com `qwen2.5:7b-instruct`, em 13
tentativas: **~77% de fichas válidas** — contra 100% dos marcadores em jogo. Os erros:

- raça com sub-raça grudada (`"Anão Conquistador"`) e perícias como objetos em vez de strings →
  resolvidos por `normalizeSpec()` (em `creation-mp.js`, aplicado logo após o `JSON.parse`);
- às vezes **não emite o bloco** mesmo após a confirmação → o jogador precisa pedir de novo;
- **emite o bloco cedo**, antes da confirmação (frequente). Não é grave: o botão "Concluir
  personagem" só aparece, e a UI já pede que o jogador revise antes de clicar.

> `normalizeSpec()` existe porque o `buildFromSpec` é defensivo **em silêncio**: raça inválida vira
> "Humano" sem avisar. O jogador pedia um anão e recebia um humano.

**Resolvido com motor híbrido (padrão ligado).** `AI.chat()` recebe `task: 'creation' | 'play'` e
`AI.providerFor(task)` decide:

| motor escolhido | criação | partida |
|---|---|---|
| `anthropic` | Anthropic | Anthropic |
| `ollama` + "criar na nuvem" ✅ (padrão) | **Anthropic** | Ollama |
| `ollama` + "criar na nuvem" ❌ | Ollama | Ollama |

O toggle fica no painel do Mestre, junto do seletor de motor. Lembre que a criação roda no cliente
**de cada jogador**, não no do admin — como a preferência é por dispositivo, os outros jogadores já
usam a nuvem de qualquer forma; o ajuste vale para a criação do próprio Mestre.

### Rodar do GitHub Pages: funciona (confirmado ao vivo em 02/08/2026)
Por padrão o Ollama só aceita origens `localhost`, então a página publicada leva **403**. Na máquina
do admin, defina a variável de usuário e reinicie o Ollama:

```
OLLAMA_ORIGINS=https://viniciusdsamara.github.io,http://localhost:5180,http://localhost:5179
```

Confirmado com preflight: a origem do Pages passa a responder 204 com `Access-Control-Allow-Origin`,
e uma origem qualquer continua levando 403 (não vira liberação geral).

O **Private Network Access** do Chrome (página HTTPS pública chamando endereço local) **não bloqueou**
— a chamada chegou ao Ollama a partir do site publicado. O Ollama não envia
`Access-Control-Allow-Private-Network`, mas na prática o Chrome deixou passar.

> Se o ícone da bandeja não subir o servidor, rode `ollama serve` direto.

### O combate não começava — e por que não era culpa do prompt
Sintoma em jogo: o jogador "derrotava" inimigos só narrando, sem iniciativa e sem dados. Causa: o
Mestre pedia `[ROLL:ataque]` em vez de `[COMBAT_START:id]`, e sem combate iniciado não há iniciativa
nem HP de inimigo. Medido em `test-ollama-combate.js` (cena `praia`, encontro `praia_zumbis`):

| | Ollama 3b | Ollama 7b | **Haiku 4.5** |
|---|---|---|---|
| Prompt original | 0/9 | 0/9 | — |
| Prompt reforçado | 0/9 | 0/9 | — |
| Modelo sozinho | 0/9 | 0/9 | **7/9 (78%)** |
| **Com `mpFixCombatStart()`** | 5/9 (56%) | 6/6 (100%) | **9/9 (100%)** |

> **O Haiku também precisa da correção** (erra 2 em 9). Ela não é muleta para modelo local: sem ela,
> na nuvem, uma briga em cada cinco começaria sem iniciativa e sem HP de inimigo. Teste do Haiku só
> roda no browser com sessão logada (a Edge Function exige JWT) — ver o snippet de console no
> histórico do projeto.

Duas lições:
- **Endurecer o prompt não resolveu**, nos dois modelos. Pior: escrever *"NÃO pode conter
  [ROLL:ataque]"* fez o modelo obedecer ao pé da letra e trocar por `[ROLL:Atletismo]` — uma saída
  lateral pior que o problema. A instrução voltou a ser **positiva** ("abra com [COMBAT_START:id]").
- A garantia real é `mpFixCombatStart()`: pedir rolagem de **ataque** fora de combate, numa cena que
  **tem** encontro, só pode significar que a luta começou. Aplica-se a qualquer motor — a nuvem
  também escorrega nisso. Não toca em cena sem encontro, combate já ativo, nem rolagem de perícia.

> Foi assim que se descobriu que o **3b não serve**: 56% de combate e prosa que vaza pedaços da
> instrução ("Bastidores não permitidos aqui") dentro da narração. Voltou-se ao 7b.

### Armadilha do `rooms.state`: `NOT NULL DEFAULT '{}'`
A coluna nasce com um **objeto vazio**, não `null` — e `{}` é *truthy* em JS. Isso causou o bug de
"criar sala e precisar dar F5 para o jogo abrir": no `refreshRoom`, a proteção que impede o Mestre de
reler o próprio estado testava só `ROOM.state`, então disparava na transição **lobby → jogo** e
sobrescrevia o estado recém-criado pelo `{}` do lobby. A tela de jogo abria vazia (sem ficha, sem
narrativa, título "—") e só o F5 resolvia, porque aí `ROOM` começava indefinido.

A decisão virou a função `mpKeepLocalState(atual, doBanco)`, testável: só preserva o estado local se
o cliente **já estava** em `playing` **e** o estado local tem personagens. Ao mexer nela, lembre que
a intenção original continua válida — durante a partida o admin não pode reler `rooms.state` do
banco, senão um snapshot velho (ex.: `busy:true`) ressuscita e trava a mesa.

### Modo econômico: desligado por padrão no Ollama
Ele encurta a narração para gastar menos token **pago**. No motor local o token é grátis, então
economizar ali só entregava narrativa pobre à toa — era metade da queixa de "narrativa fraca".
`mpEconomy()` agora decide pelo motor, e a escolha explícita do Mestre continua tendo prioridade.

### Velocidade do motor local (medido em 02/08/2026, RX 6600 XT 8 GB)
O gargalo é a **geração**, não o carregamento (156 ms) nem o prompt (78 ms com modelo quente):

| Modelo | Velocidade | Conformidade de marcadores |
|---|---|---|
| `qwen2.5:7b-instruct` | 13 tok/s | 100% sem falha grave |
| `qwen2.5:3b-instruct` (padrão) | **59 tok/s** | 94% sem falha grave |

O 7b é 4,5× mais lento que o 3b — muito além dos 2,5× de diferença de tamanho. O `ollama ps` diz
"100% GPU", mas o suporte AMD para gfx1032 não é oficial e claramente não rende. Uma resposta de
250 tokens levava ~20 s.

Três medidas tomadas:
1. **Padrão passou para o 3b.** Troca-se no campo "Modelo local" do painel, sem deploy.
2. **`keep_alive: '30m'`** — o Ollama descarregava o modelo após 5 min parado, e cada jogada depois
   de uma pausa pagava o recarregamento dos 4,7 GB.
3. **Streaming** — `AI.chat({onToken})` usa NDJSON do Ollama; o texto aparece em ~600 ms em vez de
   esperar a geração inteira. `dmStreamShow()` desenha o parcial escondendo marcadores, inclusive os
   ainda pela metade (`[ROLL:Percep`). Quando o texto final chega, `STREAMED_DONE` impede que ele
   seja re-digitado — senão sumiria e voltaria devagar.

> O streaming vale só para o cliente do **Mestre**. Os outros jogadores continuam recebendo o texto
> quando ele é salvo em `rooms.state` — transmitir parcial para o banco seria escrita demais.
> A nuvem não transmite: `chatAnthropic` ignora `onToken`.

#### Duas armadilhas do streaming (custaram um bug cada)
1. **`revealedCount` é a contabilidade de "já mostrei esta fala"**, e quem a atualiza é o
   `startTyping()` **ao terminar** a animação. Pular a animação sem atualizar o `revealedCount` faz o
   render seguinte considerar a fala nova — ele limpa o balão e digita tudo de novo. Como há um ciclo
   de atualização a cada poucos segundos, o texto ficava apagando e voltando. Por isso o
   `renderNarrative` agora **marca `revealedCount = hist.length`** quando a fala é a que acabou de ser
   transmitida, em vez de só desligar o `animate`.
2. **`renderNarrative` reconstrói o `innerHTML` inteiro**, então apaga o balão de transmissão no meio
   do caminho. Daí o par `dmStreamShow` (guarda em `STREAM_TXT`) / `dmStreamDraw` (desenha) — o render
   chama o `dmStreamDraw` no fim para recompor o balão.

### Armadilha: o `model` que chega no adaptador é o da NUVEM
`callClaudeMp` passa sempre `model: ROOM.model` (ex. `claude-haiku-4-5`) — quem chama não sabe qual
motor está ativo. Se o caminho do Ollama usar esse valor, ele responde
`404 model 'claude-haiku-4-5' not found`. O modelo local vem **sempre** de `AI.ollamaModel()`.
Ao testar o adaptador, chame por `callClaudeMp` e não por `AI.chat()` direto — chamando direto sem
`model` o bug não aparece.

---

---

## 5c. Voz do Mestre (narração falada)

Detalhe completo em `v2-multiplayer/VOZ.md`. O essencial pra quem pega o projeto:

**Por que existe servidor + túnel, e não "cada aparelho fala sozinho".** Celular não
roda Piper (falta CPU e binário), e a página é HTTPS — não pode chamar `http://`.
O `localhost` é a única exceção da regra, o que salva a máquina do Mestre e não salva
as dos outros; **IP de LAN não tem essa isenção**, mesma casa ou não. Então a máquina
do Mestre sintetiza uma vez e serve a mesa, publicada por `cloudflared`. O túnel
conecta de saída: nada de porta no roteador.

**O endereço não é por dispositivo.** Diferente da escolha de motor da IA, a URL do
servidor de voz viaja no `rooms.state` (`st.voiceUrl`) — o Mestre cola uma vez e
nenhum jogador configura nada. Existe um override local (`ttsPiperUrl`) só pra máquina
do próprio Mestre usar `localhost` sem depender do túnel.

**Três armadilhas já pagas, não repetir:**
1. **Range requests.** O Safari do iPhone pede `Range: bytes=0-1` antes de tocar e
   desiste se vier `200` em vez de `206`. Com celular na mesa, é requisito.
2. **Saneamento estável no streaming.** A voz sai frase a frase e um contador marca o
   que já foi falado; se o texto limpo mudar de tamanho no começo, o contador desalinha
   e a narração é falada **duas vezes**. Foi o que o `*` de itálico causou — ele é
   caractere comum até o par fechar, e aí some. A regra: durante o streaming, CORTAR no
   abridor pendente (`[` sem `]`, `*` ímpar) em vez de deixá-lo passar. Coberto por
   teste (72 combinações de tamanho de pedaço × 8 narrações).
3. **`TTS.finalizar()` em vez de `TTS.falar(reply)`** no cliente do Mestre. A resposta
   final não é igual ao que foi transmitido — o `mpFixCombatStart` reescreve o texto —
   e essa diferença desalinha o mesmo contador.

**Voz nunca trava partida:** Piper fora do ar cai pro navegador, autoplay bloqueado
cala a boca, nada estoura pra fora.

---

### O que AINDA NÃO foi testado ao vivo
Tudo do V2 foi verificado por sintaxe + render no preview, mas **o fluxo multiplayer com 2 contas
logadas (criar sala → entrar pelo link → criar personagens → iniciar → agir em tempo real) ainda
não foi testado de ponta a ponta pelo usuário.** Esse é o teste-chave pendente. A conta
`dorta333@hotmail.com` existe e está **pendente** (bloqueada) — autorizar no `admin.html` se quiser usá-la como 2º jogador.

**A voz também.** Toda a camada foi validada no Node contra o servidor em modo simulado
(fila, streaming frase a frase, Range, cache, dedupe, degradação com o servidor fora do
ar). Mas **ninguém ouviu o Piper de verdade ainda** — falta o usuário instalar o binário
e a voz `pt_BR-faber-medium`, e falta escolher a voz na `voz-teste.html`. O túnel
`cloudflared` também nunca subiu de verdade: só o caminho `--sem-tunel` foi exercitado.

---

## 6. Ferramentas de dev e fluxo de trabalho

- **Node portátil (nesta máquina):** `C:\Users\vinicius.samara\Downloads\node-v24.16.0-win-x64\node.exe`
  (em outro dispositivo, use o `node` disponível). Usado para:
  - `node validate.js` → deve dar **33/33**.
  - `node build-standalone.js` → regenera `stormwreck-standalone.html` (só após mexer no V1).
  - `node -c arquivo.js` → checagem de sintaxe.
- **Preview no chat (esta máquina):** servidor "rpg" serve a raiz em `localhost:5179`; abrir o V2 em
  `localhost:5179/v2-multiplayer/index.html`. Sem login real não dá pra testar o fluxo completo.
- **Git:** commitar e dar push a cada passo estável. Mensagens em português, terminando com a linha
  `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.

### Convenções
1. Português do Brasil em tudo que é visível e nas conversas.
2. **NÃO modificar o V1** (`stormwreck.html`, `game.js`, `rules.js`, `campaign.js` da raiz e a pasta `v1-offline/`) a menos que o usuário peça explicitamente.
3. Não reproduzir o conteúdo do Livro do Jogador (direitos autorais) — usar regras como mecânica/`REGRAS-5e.md`.
4. Modelo de IA padrão: `claude-haiku-4-5` (barato); opção `claude-sonnet-4-6` (mais rico).

---

## 7. Como retomar num chat novo (em qualquer dispositivo)

1. Garanta acesso ao repositório (clonar ou abrir no Claude Code / claude.ai apontando para ele).
2. Diga ao assistente: **"Leia o HANDOFF.md e continue o multiplayer de onde paramos."**
3. O próximo passo planejado é a **Fase M5** (controles do admin na tela de jogo) — ou, se preferir,
   primeiro **testar o multiplayer ao vivo com 2 contas** e depois decidir entre M5 e o polimento da M6
   (espelhar rolagens para os jogadores).
4. Sempre rodar `node validate.js` (33/33) e regenerar o standalone se mexer no V1; commitar + push a cada passo.

> Observação: se o novo ambiente **não** tiver o MCP do Supabase, alterações de banco/Edge Function
> terão que ser feitas pelo painel do Supabase. Todo o resto (HTML/JS) é editável direto no repositório.
