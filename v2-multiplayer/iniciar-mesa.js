// ====================================================================
//  INICIAR-MESA — sobe a mesa inteira com um comando e devolve a URL
//  pronta pra colar no painel do Mestre.
//
//  Faz três coisas, nesta ordem:
//    1. servidor de voz (piper-server.js) em localhost:5190
//    2. túnel cloudflared, que dá HTTPS a esse servidor
//    3. junta a URL do túnel com o token e copia pro Ctrl+V
//
//  Por que o túnel: a página do jogo é HTTPS (GitHub Pages) e não pode
//  chamar http://. O localhost é a única exceção da regra — vale pra sua
//  máquina, não pros outros aparelhos. O cloudflared resolve isso sem
//  abrir porta no roteador: quem conecta de saída é a sua máquina.
//
//  Uso:  node iniciar-mesa.js  [--mock] [--sem-tunel] [--sem-ollama]
// ====================================================================
'use strict';
const { spawn, spawnSync } = require('child_process');
const path = require('path');

const argv = process.argv.slice(2);
const flag = n => argv.includes('--' + n);
const PORTA = 5190;
const filhos = [];

const cor = { off:'\x1b[0m', laranja:'\x1b[38;5;208m', cinza:'\x1b[90m', verde:'\x1b[32m', vermelho:'\x1b[31m' };
const log  = m => console.log(`${cor.laranja}▸${cor.off} ${m}`);
const fraco= m => console.log(`${cor.cinza}  ${m}${cor.off}`);
const bom  = m => console.log(`${cor.verde}✔${cor.off} ${m}`);
const ruim = m => console.log(`${cor.vermelho}✖${cor.off} ${m}`);

function existe(cmd){
  const q = process.platform === 'win32' ? 'where' : 'which';
  try { return spawnSync(q, [cmd], { stdio:'ignore' }).status === 0; } catch(e){ return false; }
}

function subir(nome, cmd, args, aoSair){
  const win = process.platform === 'win32';
  // Com shell:true no Windows tudo vira UMA LINHA pro cmd.exe, que quebra no
  // primeiro espaço. E o node costuma morar em "C:\Program Files\nodejs\" —
  // dava "'C:\Program' não é reconhecido como um comando". Aspas resolvem.
  const aspas = s => (win && /\s/.test(s) && !/^".*"$/.test(s)) ? `"${s}"` : s;
  const p = spawn(aspas(cmd), win ? args.map(aspas) : args,
                  { cwd: __dirname, stdio: ['ignore','pipe','pipe'], shell: win });
  filhos.push(p);
  p.on('error', e => ruim(`${nome}: ${e.message}`));
  if (aoSair) p.on('close', c => aoSair(c));
  return p;
}

// ---------------- 1. Ollama ----------------
// Só confere; se já estiver rodando como serviço (o normal no Windows), não
// sobe nada. Não é fatal — o Mestre pode estar usando a nuvem.
function conferirOllama(){
  if (flag('sem-ollama')) return;
  const http = require('http');
  const req = http.get('http://127.0.0.1:11434/api/tags', res => {
    res.resume();
    bom('Ollama respondendo em 11434');
  });
  req.on('error', () => {
    fraco('Ollama não respondeu em 11434 — se for jogar com o modelo local, abra ele antes.');
  });
  req.setTimeout(1500, () => req.destroy());
}

// ---------------- 2. servidor de voz ----------------
function subirVoz(){
  return new Promise(ok => {
    const args = ['piper-server.js', '--port', String(PORTA)];
    if (flag('mock')) args.push('--mock');
    const p = subir('voz', process.execPath, args, c => {
      // `encerrando` filtra o falso alarme: quem matou o processo fomos nós,
      // no Ctrl+C, e aí o código vem null.
      if (c !== 0 && !encerrando){ ruim(`servidor de voz encerrou (código ${c})`); encerrar(1); }
    });
    let token = null;
    const ler = buf => {
      const t = buf.toString();
      process.stdout.write(t.replace(/^/gm, `${cor.cinza}  ${cor.off}`));
      const m = /token:\s*(\S+)/.exec(t);
      if (m && !token){ token = m[1]; ok(token); }
    };
    p.stdout.on('data', ler);
    p.stderr.on('data', ler);
    setTimeout(() => { if (!token) ok(null); }, 8000);
  });
}

// ---------------- 3. túnel ----------------
function subirTunel(){
  return new Promise(ok => {
    if (!existe('cloudflared')){
      ruim('cloudflared não encontrado no PATH.');
      fraco('Baixe em https://github.com/cloudflare/cloudflared/releases e ponha o .exe no PATH,');
      fraco('ou rode com --sem-tunel para jogar só nesta máquina / na LAN.');
      return ok(null);
    }
    const p = subir('túnel', 'cloudflared',
      ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORTA}`]);
    let achou = false;
    const ler = buf => {
      const t = buf.toString();
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(t);
      if (m && !achou){ achou = true; ok(m[0]); }
    };
    p.stdout.on('data', ler);
    p.stderr.on('data', ler);       // o cloudflared imprime a URL no stderr
    setTimeout(() => { if (!achou) ok(null); }, 25000);
  });
}

// ---------------- área de transferência ----------------
function copiar(texto){
  try {
    const [cmd, args] = process.platform === 'win32' ? ['clip', []]
      : process.platform === 'darwin' ? ['pbcopy', []]
      : ['xclip', ['-selection','clipboard']];
    const p = spawnSync(cmd, args, { input: texto });
    return p.status === 0;
  } catch(e){ return false; }
}

// ---------------- encerramento ----------------
let encerrando = false;
function encerrar(code){
  if (encerrando) return;
  encerrando = true;
  console.log('');
  log('encerrando a mesa…');
  for (const p of filhos){ try { p.kill(); } catch(e){} }
  setTimeout(() => process.exit(code || 0), 300);
}
process.on('SIGINT', () => encerrar(0));
process.on('SIGTERM', () => encerrar(0));

// ---------------- roteiro ----------------
(async () => {
  console.log(`\n${cor.laranja}  TORMENTA DE STORMWRECK — mesa do Mestre${cor.off}\n`);

  conferirOllama();

  log('subindo o servidor de voz…');
  const token = await subirVoz();
  if (!token){ ruim('o servidor de voz não subiu. Veja o erro acima.'); return encerrar(1); }
  bom(`voz pronta em http://localhost:${PORTA}`);

  let url = `http://localhost:${PORTA}?k=${token}`;
  if (!flag('sem-tunel')){
    log('abrindo o túnel HTTPS (uns 5-15 segundos)…');
    const tunel = await subirTunel();
    if (tunel){ url = `${tunel}?k=${token}`; bom('túnel no ar'); }
    else { ruim('o túnel não subiu — seguindo só com o endereço local.'); }
  }

  const copiou = copiar(url);
  console.log('');
  console.log(`${cor.laranja}  ┌────────────────────────────────────────────────────────┐${cor.off}`);
  console.log(`${cor.laranja}  │${cor.off}  Cole isto no painel do Mestre, em "Servidor de voz":  ${cor.laranja}│${cor.off}`);
  console.log(`${cor.laranja}  └────────────────────────────────────────────────────────┘${cor.off}`);
  console.log(`\n  ${url}\n`);
  if (copiou) bom('já copiado — é só dar Ctrl+V');
  else fraco('(não consegui copiar automaticamente; copie a linha acima)');
  console.log('');
  fraco('Deixe esta janela aberta durante a partida. Ctrl+C encerra tudo.');
  if (!flag('sem-tunel')) fraco('A URL do túnel muda a cada vez que você sobe a mesa — é o preço do túnel grátis.');
})();
