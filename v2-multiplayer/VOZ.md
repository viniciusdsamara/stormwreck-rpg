# Voz do Mestre — narração falada

A IA escreve a narração; esta camada faz **falar em voz alta**, de graça, sem
mandar nada pra nuvem paga. Dois motores, escolhidos por aparelho:

| Motor | Onde roda | Qualidade | Custo |
|---|---|---|---|
| **navegador** | qualquer aparelho, sem instalar nada | varia muito — boa no Edge do PC e no Android, robótica no Chrome do Windows | zero |
| **piper** | servidor na máquina do Mestre | voz neural pt-BR de verdade | zero (CPU da sua máquina) |

---

## Por que o Piper precisa de servidor e túnel

Duas restrições que não dá pra contornar:

1. **Celular não roda Piper.** Falta CPU e falta o binário. Quem tem celular na
   mesa só pode *receber* o áudio pronto.
2. **A página do jogo é HTTPS** (GitHub Pages) e o navegador proíbe HTTPS chamar
   HTTP. O `localhost` é a única exceção da regra — o que salva a **sua** máquina
   e não salva as dos outros. Um IP de LAN (`192.168.x.x`) **não** tem essa
   isenção: mesma casa, mesmo roteador, continua bloqueado.

Daí o desenho: sua máquina sintetiza **uma vez** e serve o áudio pra mesa
inteira, publicada por um túnel HTTPS. O túnel conecta *de saída*, então não tem
porta pra abrir no roteador nem IP fixo pra configurar.

---

## Instalação (uma vez na vida)

### 1. Piper
Baixe o release do seu sistema em
<https://github.com/rhasspy/piper/releases> e descompacte dentro de
`v2-multiplayer/`, de modo a ficar `v2-multiplayer/piper/piper.exe`
(no Linux/macOS, `v2-multiplayer/piper/piper`).

### 2. A voz em português
Baixe os **dois** arquivos de `pt_BR-faber-medium` (o `.onnx` e o
`.onnx.json`, mesmo nome) em
<https://huggingface.co/rhasspy/piper-voices/tree/main/pt/pt_BR/faber/medium>
e ponha em `v2-multiplayer/vozes/`.

Deve ficar assim:

```
v2-multiplayer/
  piper/piper.exe
  vozes/pt_BR-faber-medium.onnx
  vozes/pt_BR-faber-medium.onnx.json
```

> Ambas as pastas estão no `.gitignore` — são binários, não vão pro repositório.

### 3. cloudflared (o túnel)
Baixe em <https://github.com/cloudflare/cloudflared/releases> e deixe o
executável no PATH. **Não precisa de conta nem de domínio** — o modo
*quick tunnel* é anônimo e grátis.

### 4. ffmpeg (opcional, recomendado)
Se existir no PATH, o áudio sai em MP3 (~480 KB por minuto) em vez de WAV
(~2,6 MB por minuto). Sem ele funciona igual, só pesa 5x mais no seu upload.

---

## Toda sessão

Duplo clique em **`iniciar-mesa.bat`** (ou `node iniciar-mesa.js`). Ele:

1. confere se o Ollama está de pé;
2. sobe o servidor de voz em `localhost:5190`;
3. abre o túnel HTTPS;
4. junta a URL com o token e **copia pro Ctrl+V**.

Depois, no jogo: **🗣️ na barra de cima → cole em "Servidor de voz" → Testar
conexão → Usar na mesa toda**. Pronto — os outros jogadores só precisam tocar no
🗣️ deles. Nenhum aparelho configura endereço nenhum: ele viaja no `rooms.state`.

**Deixe a janela preta aberta durante a partida.** Fechar encerra a voz.

> A URL do túnel muda a cada vez que você sobe a mesa — é o preço do túnel
> grátis. Pra URL fixa seria preciso conta Cloudflare + domínio próprio.

---

## Sem túnel

```bash
node iniciar-mesa.js --sem-tunel
```

A voz vale só na sua máquina (`localhost`). Serve pra jogar sozinho, pra testar,
ou pra mesa onde só você precisa ouvir.

## Sem Piper instalado

```bash
node piper-server.js --mock
```

Sobe um **bipe** no lugar da voz. Não serve pra jogar, serve pra confirmar que
túnel, token, cache e o cliente estão de pé antes de baixar 60 MB de binário.

---

## Escolher a voz antes de instalar

`voz-teste.html` (abra no navegador, ou pelo Pages pra testar no celular) fala um
trecho real da campanha com todas as vozes que **aquele aparelho** tem, e marca
quais são neurais. Vale abrir no Chrome, no Edge e no celular — o catálogo muda
em cada um. A mesma página toca o Piper lado a lado, pra comparação A/B honesta.

---

## Detalhes de implementação que custaram caro

**Range requests não são opcionais.** O Safari do iPhone/iPad pede
`Range: bytes=0-1` antes de tocar e desiste se a resposta vier `200` em vez de
`206`. Sem isso, celular Apple não toca nada.

**Cache por hash + dedupe de pedidos em voo.** Três aparelhos pedem a mesma
narração ao mesmo tempo; o servidor sintetiza **uma vez** e serve os três. É o
que faz a mesa inteira caber numa CPU.

**O saneamento do texto tem que ser estável durante o streaming.** Como a voz sai
frase a frase enquanto o modelo ainda escreve, um contador marca o que já foi
falado. Se o texto limpo mudar de tamanho no começo, o contador desalinha e a
narração é falada duas vezes — foi o que aconteceu com o `*` de itálico, que é
caractere comum até o par fechar. A regra: durante o streaming, **cortar** no
abridor pendente (`[` sem `]`, `*` ímpar) em vez de deixá-lo passar.

**Voz nunca trava partida.** Piper fora do ar cai pro navegador; autoplay
bloqueado cala a boca; nada estoura pra fora. A partida segue igual, muda.
