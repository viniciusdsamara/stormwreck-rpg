# CLAUDE.md — Mestre de RPG com IA (projeto existente)

> **Leia este arquivo inteiro antes de tocar em qualquer código.**
> Este projeto **já está construído e funcional**. Seu trabalho é entender,
> validar e evoluir — **nunca reconstruir do zero**.

---

## ⚠ ANTES DE QUALQUER COISA: LEIA O DIÁRIO E ESCREVA NELE

Este arquivo descreve o projeto, mas **está sempre atrás do que já foi feito**.
Três arquivos, três papéis — leia os três antes de agir:

| Arquivo | Responde |
|---|---|
| **`MUDANCAS.md`** | **o que mudou e quando** — leia primeiro, do topo pra baixo |
| `HANDOFF.md` | como o projeto está hoje (arquitetura, backend, fases) |
| `CLAUDE.md` (este) | princípios e decisões que não se reabrem |

**Obrigação de toda sessão que alterar qualquer coisa:** acrescentar uma entrada
no topo do `MUDANCAS.md`, **antes do commit e dentro dele**. Uma entrada por
sessão, não por commit. O formato e as quatro perguntas que ela precisa responder
(o que mudou, por quê, o que ficou pendente, arquivos e commits) estão no próprio
`MUDANCAS.md`.

Isso não é burocracia: as decisões caras deste projeto foram **medidas**, e sem o
registro o próximo chat refaz a medição ou, pior, desfaz a decisão sem saber que
ela custou. Vários itens do diário existem exatamente porque uma tentativa óbvia
já falhou.

---

## O QUE É ESTE PROJETO

App web (HTML + JS vanilla, sem build, sem framework) onde se joga uma campanha
de **D&D 5e** com a **IA atuando como Mestre (DM)**. Campanha:
**Dragons of Stormwreck Isle** (set oficial introdutório do D&D 5e).

**Hoje são duas versões, e é importante não confundir:**

| | **V1** (raiz + `v1-offline/`) | **V2** (`v2-multiplayer/`) |
|---|---|---|
| Jogadores | 2, mesmo computador | vários, cada um no seu aparelho |
| Estado | localStorage | Supabase (`rooms.state`, Realtime) |
| Chamada à IA | direto do browser | Edge Function `dm`, ou Ollama local |
| Situação | **estável e congelada** | em construção — é onde o trabalho acontece |

**NÃO altere a V1** (`stormwreck.html`, `game.js`, `rules.js`, `campaign.js` da
raiz e a pasta `v1-offline/`) sem o usuário pedir explicitamente. Salvo pedido em
contrário, "mexer no projeto" significa mexer na V2.

Princípio que define toda a arquitetura:

> **A história, as regras e os encontros ficam em arquivos de dados locais.
> A IA NÃO inventa a campanha — ela só narra a cena atual dentro de trilhos
> pré-definidos.** Isso permite usar um modelo barato (Claude Haiku 4.5) sem
> perder consistência, e mantém o custo em centavos por sessão.

---

## ARQUIVOS DO PROJETO

**V1 — raiz (congelada, não mexer sem pedido):**
```
stormwreck.html   → estrutura + CSS (3 telas: setup, criação, jogo)
rules.js          → regras D&D: raças, classes, cálculos (mod, HP, AC)
campaign.js       → A CAMPANHA em cenas + encontros (o "roteiro")
game.js           → motor: estado, dados, telas, chamada à API
validate.js       → 33 asserções de regra; `node validate.js` deve dar 33/33
```
Carregados nesta ordem dentro do HTML: `rules.js` → `campaign.js` → `game.js`.

Há também `stormwreck-standalone.html` (os 3 scripts embutidos inline), usada pra
rodar com duplo clique — abrir `file://` às vezes bloqueia scripts externos por
CORS. **É GERADA; regenere com `node build-standalone.js` ao mexer na V1.**

**V2 — `v2-multiplayer/` (onde o trabalho acontece):**
```
index.html        → lobby + tela de jogo (3 colunas, portada da V1)
mp.js             → camada multiplayer: sala, estado, engine do admin, render
creation-mp.js    → criação de personagem (guiada + conversa com a IA)
ai.js             → motor da IA: Anthropic (Edge Function) ou Ollama local
tts.js            → voz do Mestre: navegador ou Piper (ver VOZ.md)
piper-server.js   → servidor de voz local + iniciar-mesa.js/.bat (túnel)
rules.js/campaign.js → cópias da V1, reaproveitadas
```

Detalhe completo de cada arquivo, do backend e do Supabase: **`HANDOFF.md`**.

---

## DECISÕES JÁ TOMADAS (não reabrir)

| Tema | Valor |
|---|---|
| Plataforma | HTML + JS vanilla, **sem build**, sem framework |
| Modelo de IA | `claude-haiku-4-5` (opção: `claude-sonnet-4-6`) |
| API na V1 | Anthropic Messages API direto do browser (`anthropic-dangerous-direct-browser-access: true`) |
| API na V2 | Edge Function `dm` do Supabase — **a chave fica no servidor, nunca no cliente** |
| Motor alternativo | Ollama local (grátis). Só a máquina do admin precisa dele |
| Jogadores | V1: 2 no mesmo dispositivo. V2: vários, um aparelho cada |
| Engine na V2 | **o cliente do admin é autoritativo** — só ele chama a IA, rola dados e grava |
| Criação | Guiada: raça → classe → atributos (4d6 drop lowest) |
| Idioma | PT-BR; na V2 há 3 modos (`pt` / `pt-en` / `en`) |
| Campanha | Stormwreck Isle, em cenas |
| Dados | **Rolados pelo código, NUNCA pela IA** |
| Voz | Piper local servido pela máquina do Mestre; nunca trava a partida |

---

## REGRA DE OURO (não violar)

**A IA nunca rola dados e nunca decide resultados incertos.**

Fluxo de uma ação que exige teste:

```
jogador descreve ação
  → IA pede rolagem com marcador [ROLL:tipo:ATRIBUTO:CD] e PARA
  → o CÓDIGO rola o d20 + modificadores corretos (justo)
  → o CÓDIGO mostra a carta de resultado (com CD e sucesso/falha)
  → o CÓDIGO devolve o número à IA
  → a IA narra a CONSEQUÊNCIA
```

Marcadores que o código intercepta (e remove do texto antes de exibir):

- `[ROLL:Atletismo:FOR:12]` — teste (tipo : atributo : CD; CD 0 = sem alvo)
- `[ROLL:save:DES:14]` — saving throw
- `[ROLL:ataque:DES:0]` — ataque (compara com AC do alvo)
- `[COMBAT_START:id_encontro]` — inicia combate definido em `campaign.js`
- `[SCENE_COMPLETE]` — cena cumprida; o código faz a transição

Só na V2, além dos acima: `[SUGESTOES:a|b|c]`, `[CHARACTER]` (JSON da ficha na
criação), `[HIT]`, `[DANO]`, `[CONDICAO]`, `[REMOVER_CONDICAO]`,
`[REVELAR_LOCAL]`.

**Modelo local não segue o protocolo sozinho.** Medido: só ~17% das respostas do
`qwen2.5:7b` saem perfeitas. Por isso existem duas redes de proteção no
`v2-multiplayer/` — `AI.repairMarkers()` (conserta o formato) e
`mpFixCombatStart()` (converte pedido de ataque fora de combate no
`COMBAT_START` certo). **Endurecer o prompt já foi tentado e não resolve** — ver
`MUDANCAS.md`, entrada de 2026-08-02.

---

## COMO OS MÓDULOS SE CONECTAM

> Esta seção descreve a **V1**. O `rules.js` e o `campaign.js` valem igual na V2
> (são cópias), mas o `game.js` **não** — a V2 não o carrega; quem faz o papel
> dele é o `mp.js` + `creation-mp.js`. Ver `HANDOFF.md`.

**rules.js expõe:** `RULES` (abilities, races, classes, xpTable),
`abilityMod()`, `fmtMod()`, `computeCA()`, `buildCharacter()`.
Objeto personagem: `{name, player, slot, race, cls, level, xp, prof,
abilities, maxHp, hp, ca, speed, darkvision, saves, traits, features,
spellSlots, conditions, inventory}`.

**campaign.js expõe:** `CAMPAIGN` com `title`, `premise`, `dmRules[]`,
`scenes{}` (cada cena: chapter, location, level, summary, readAloud,
objectives, npcs, combat?, possibleRolls, next, levelUp?, ending?),
`encounters{}` (cada encontro: name, enemies[{id,name,hp,ca,mod,dmg,xp,traits}],
tactics, xpTotal, negotiable?).

Fluxo de cenas (validado — preservar):
```
chegada → praia[⚔zumbis] → claustro → cavernas[⚔polvo-fungo] →
sharruth[⚔fume-drakes] → claustro_volta(→nv2) →
naufragio[⚔undead](→nv3) → observatorio[⚔dragão] → epilogo
```

**game.js faz:** estado global `STATE`; dados (`d20`, `rollExpr`,
`rollAbility`); telas (setup→criação→jogo); `buildSystemPrompt()` (monta
prompt enxuto = dmRules + cena atual + fichas; **só a cena atual entra**);
`askDM()` (envia ~12 últimas msgs); `processDMReply()` (intercepta marcadores,
rola, devolve à IA); `callClaude()` (fetch à API); salvar/carregar via
localStorage.

---

## COMO COMEÇAR UMA SESSÃO

> Esta seção substituiu uma antiga ("SUA PRIMEIRA TAREFA"), da época em que só
> existia a V1: ela mandava validar um Elfo Mago e um Anão Guerreiro no Node e
> **parar e esperar**. Um chat novo obedecia isso mesmo quando o pedido era da
> V2, e travava. Se você veio atrás dela, é aqui.

1. **Leia `MUDANCAS.md`** (o que mudou e quando), depois **`HANDOFF.md`** (como
   está hoje). Este arquivo dá os princípios; aqueles dão o estado.
2. **Faça o que o usuário pediu.** Não há ritual de entrada obrigatório: não peça
   permissão pra começar nem devolva um resumo do que leu, a menos que ele peça.
3. **Antes de commitar**, rode `node validate.js` — tem que dar **33/33**. Se
   mexeu na V1, regenere o standalone (`node build-standalone.js`).
4. **Escreva a entrada no `MUDANCAS.md`** e inclua no commit.

**Regras que valem sempre:**

- Não refatore, não "melhore" e não reescreva o que não foi pedido. Se algo
  parecer melhorável, **anote e pergunte** em vez de mudar.
- **NÃO altere a V1** sem pedido explícito.
- Português do Brasil em tudo que é visível e nas conversas.
- Não reproduza o conteúdo do Livro do Jogador (direitos autorais) — use
  `REGRAS-5e.md` como referência mecânica.
- Decisões caras aqui foram **medidas**. Antes de reabrir uma, procure no
  `MUDANCAS.md` se ela já foi testada e por que ficou assim.

---

## COMO REGERAR O STANDALONE (quando eu pedir)

Crie `stormwreck-standalone.html` a partir de `stormwreck.html`, substituindo
as 3 tags `<script src="...">` pelos conteúdos inline de `rules.js`,
`campaign.js` e `game.js`, nesta ordem. Valide depois: DOCTYPE presente,
`</html>` no fim, número de `<script>` igual a `</script>`, e que
`const RULES`, `const CAMPAIGN` e `initSetup();` aparecem no arquivo.

---

## O QUE VOCÊ TESTA E O QUE SÓ O USUÁRIO TESTA

Você testa no Node toda a **lógica**: personagem, dados, fluxo de cenas, corte de
texto, camadas HTTP. Dá pra ir longe — servidores locais sobem aqui, e o
`piper-server.js --mock` existe justamente pra exercitar o encanamento sem o
binário instalado.

**O que só o usuário consegue testar** (e por isso deve ser declarado como
pendente em vez de dado como pronto):
- narração de verdade da IA, que exige a chave dele ou o Ollama na máquina dele;
- o fluxo multiplayer com 2+ contas logadas;
- a voz do Piper e o túnel `cloudflared`;
- qualquer coisa em celular/tablet.

Seja explícito sobre essa fronteira ao reportar. "Verificado" e "não pude
verificar" são coisas diferentes e o `MUDANCAS.md` cobra as duas.

---

## ROADMAP (só quando o usuário pedir)

Feito desde que esta lista foi escrita: **tracker de iniciativa** (barra de
combate espelhada a todos), **prompt caching** (`MP_STATIC_CACHE`, bloco estático
chaveado por idioma) e **modo 3+ personagens** (a V2 nasceu multiplayer).

Em aberto:
- Migrar para **Lost Mine of Phandelver**: escrever novo `campaign.js` no mesmo
  formato — a engine não muda.
- Inventário e magias clicáveis na ficha.
- **M6 — polimento da V2:** espelhar os cards de rolagem para os jogadores
  (hoje só o admin vê a animação), reconexão, admin ausente, salvar/retomar
  sala, mobile. Ver `HANDOFF.md`.

---

## PONTOS DE RETORNO

O repositório já está sob git e publicado em
`github.com/viniciusdsamara/stormwreck-rpg`. A V1 estável tem a tag
**`v1-offline`**. Commite a cada passo estável, com mensagem em português — se um
ajuste quebrar algo, dá pra voltar com um comando.
