// ====================================================================
//  PIPER-SERVER — dá voz ao Mestre. Roda na MÁQUINA DE QUEM MESTRA,
//  do mesmo jeito que o Ollama: um servidor local, grátis, sem nuvem.
//
//  Por que existe em vez de cada aparelho sintetizar sozinho: celular não
//  roda Piper (falta CPU e o binário), e a página do jogo é HTTPS — ela
//  não pode chamar http://192.168.x.x (mixed content). Então a máquina do
//  Mestre sintetiza uma vez e SERVE o áudio pra mesa inteira, publicada
//  por um túnel HTTPS (cloudflared). Ver iniciar-mesa.js.
//
//  Uso:
//    node piper-server.js                  → precisa do Piper instalado
//    node piper-server.js --mock           → sem Piper, gera bipe (só p/ testar)
//    node piper-server.js --host 0.0.0.0   → expõe na LAN (modo sem túnel)
//
//  Rotas:
//    GET  /health                → { ok, engine, voice, format, ... }
//    GET  /speak?text=…&k=token  → áudio (wav ou mp3). Range suportado.
//    POST /speak  { text }       → idem, para textos longos
// ====================================================================
'use strict';
const http = require('http');
const fs   = require('fs');
const path = require('path');
const os   = require('os');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

// ---------------- configuração ----------------
const argv = process.argv.slice(2);
const opt = (nome, padrao) => {
  const i = argv.indexOf('--' + nome);
  return i >= 0 && argv[i+1] && !argv[i+1].startsWith('--') ? argv[i+1] : padrao;
};
const flag = nome => argv.includes('--' + nome);

const CFG = {
  port:  parseInt(opt('port', '5190'), 10),
  host:  opt('host', '127.0.0.1'),
  // Binário do Piper. Release oficial: piper.exe (Windows) / piper (Linux, macOS).
  bin:   opt('piper', process.env.PIPER_BIN || (process.platform === 'win32' ? 'piper\\piper.exe' : 'piper/piper')),
  // Modelo de voz .onnx (o .onnx.json tem que estar do lado, mesmo nome).
  voice: opt('voice', process.env.PIPER_VOICE || 'vozes/pt_BR-faber-medium.onnx'),
  cache: opt('cache', path.join(__dirname, '.cache-voz')),
  mock:  flag('mock'),
  // Piper aceita comprimento por fonema; >1 = mais devagar. 1.0 é o natural.
  length: parseFloat(opt('length', '1.0')),
  maxChars: 1200,          // trava de segurança: frase maior que isso é recusada
  timeoutMs: 30000
};

// Token: impede que quem topar com a URL do túnel gaste sua CPU à toa. Fica
// num arquivo pra ser o MESMO entre reinícios — assim a URL colada no painel
// do Mestre continua valendo na sessão seguinte.
const TOKEN_FILE = path.join(__dirname, '.piper-token');
function lerOuCriarToken(){
  try { const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); if (t) return t; } catch(e){}
  const t = crypto.randomBytes(9).toString('base64url');
  try { fs.writeFileSync(TOKEN_FILE, t + '\n'); } catch(e){}
  return t;
}
const TOKEN = process.env.PIPER_TOKEN || lerOuCriarToken();

// ---------------- formato de saída ----------------
// O Piper cospe WAV 22 kHz mono = ~44 KB/s. Numa narração de 1 min são 2,6 MB
// POR JOGADOR, saindo pelo upload doméstico. Se houver ffmpeg no PATH a gente
// encoda em MP3 64 kbps (~8 KB/s, 5x menor) e o túnel agradece. Sem ffmpeg
// funciona igual, só mais pesado — não vale forçar mais uma instalação.
function temFfmpeg(){
  try { return spawnSync('ffmpeg', ['-version'], { stdio:'ignore' }).status === 0; }
  catch(e){ return false; }
}
const FFMPEG = temFfmpeg();
const FMT = FFMPEG ? { ext:'mp3', mime:'audio/mpeg' } : { ext:'wav', mime:'audio/wav' };

// ---------------- catálogo de vozes ----------------
// Cada .onnx em vozes/ é uma voz. O cliente pede uma pelo NOME CURTO
// ("pt_BR-cadu-medium"); o nome é conferido contra esta lista e nunca vira
// caminho direto — senão `?v=../../algo` viraria leitura de arquivo arbitrário.
const DIR_VOZES = path.join(__dirname, 'vozes');
function catalogoVozes(){
  try {
    return fs.readdirSync(DIR_VOZES)
      .filter(f => f.endsWith('.onnx'))
      .map(f => f.replace(/\.onnx$/, ''))
      .filter(n => fs.existsSync(path.join(DIR_VOZES, n + '.onnx.json')))   // sem o .json o Piper não roda
      .sort();
  } catch(e){ return []; }
}
const VOZES = catalogoVozes();
const VOZ_PADRAO = path.basename(CFG.voice).replace(/\.onnx$/, '');

function caminhoDaVoz(nome){
  if (!nome || !VOZES.includes(nome)) return CFG.voice;    // desconhecida → a padrão
  return path.join(DIR_VOZES, nome + '.onnx');
}
// Prosódia: o Piper não tem emoção, só estes três botões. Faixas limitadas de
// propósito — fora delas a voz vira caricatura ou fica ininteligível.
const noIntervalo = (v, min, max, padrao) => {
  const n = parseFloat(v);
  return isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao;
};

// ---------------- cache em disco ----------------
// Chave = hash do texto + voz + prosódia. Três jogadores pedindo a mesma
// narração = uma síntese só. É isso que faz a mesa inteira caber numa CPU.
try { fs.mkdirSync(CFG.cache, { recursive: true }); } catch(e){}
const chave = (txt, o) => crypto.createHash('sha1')
  .update(`${o.voz}|${o.ls}|${o.nw}|${o.ss}|${FMT.ext}|${txt}`).digest('hex');
const arquivoDe = k => path.join(CFG.cache, k + '.' + FMT.ext);

// Requisições iguais chegando juntas (os 3 aparelhos ao mesmo tempo) esperam
// a MESMA síntese em vez de disparar três processos do Piper.
const emVoo = new Map();

// ---------------- síntese ----------------
function sintetizarMock(texto, destino){
  // WAV 22050 Hz mono 16-bit com um zumbido modulado — não é voz, é só pra
  // exercitar cache, Range, CORS e o cliente sem o Piper instalado.
  const sr = 22050;
  const dur = Math.min(20, Math.max(0.6, texto.length / 14));   // ~14 chars/s de fala
  const n = Math.floor(sr * dur);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n*2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr*2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n*2, 40);
  for (let i = 0; i < n; i++){
    const t = i / sr;
    const f = 120 + 40 * Math.sin(2*Math.PI*3.1*t);          // entoação falsa
    const env = Math.min(1, t*8) * Math.min(1, (dur-t)*8);
    const s = Math.sin(2*Math.PI*f*t) * 0.22 * env;
    buf.writeInt16LE(Math.max(-32767, Math.min(32767, s * 32767)), 44 + i*2);
  }
  fs.writeFileSync(destino, buf);
}

function rodar(cmd, args, entrada){
  return new Promise((ok, falha) => {
    const p = spawn(cmd, args, { stdio: ['pipe','ignore','pipe'] });
    let erro = '';
    const t = setTimeout(() => { p.kill(); falha(new Error('tempo esgotado')); }, CFG.timeoutMs);
    p.stderr.on('data', d => { erro += d.toString(); });
    p.on('error', e => { clearTimeout(t); falha(new Error(`${cmd}: ${e.message}`)); });
    p.on('close', c => {
      clearTimeout(t);
      c === 0 ? ok() : falha(new Error(`${cmd} saiu com ${c}${erro ? ' — ' + erro.trim().slice(-300) : ''}`));
    });
    if (entrada != null){ p.stdin.write(entrada); }
    p.stdin.end();
  });
}

async function sintetizar(texto, opts){
  const o = opts || { voz: VOZ_PADRAO, ls: CFG.length, nw: 0.8, ss: 0.2 };
  const k = chave(texto, o);
  const destino = arquivoDe(k);
  if (fs.existsSync(destino)) return { destino, cache: true };
  if (emVoo.has(k)) { await emVoo.get(k); return { destino, cache: true }; }

  const tarefa = (async () => {
    const tmpWav = path.join(os.tmpdir(), `piper-${k}.wav`);
    if (CFG.mock) sintetizarMock(texto, tmpWav);
    else await rodar(CFG.bin, ['--model', caminhoDaVoz(o.voz),
                               '--length_scale', String(o.ls),
                               '--noise_w', String(o.nw),
                               '--sentence_silence', String(o.ss),
                               '--output_file', tmpWav], texto);
    if (FMT.ext === 'mp3'){
      await rodar('ffmpeg', ['-y','-loglevel','error','-i', tmpWav, '-b:a','64k','-ac','1', destino]);
      try { fs.unlinkSync(tmpWav); } catch(e){}
    } else {
      fs.renameSync(tmpWav, destino);
    }
  })();

  emVoo.set(k, tarefa);
  try { await tarefa; } finally { emVoo.delete(k); }
  return { destino, cache: false };
}

// ---------------- HTTP ----------------
function cors(res){
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}
const json = (res, code, obj) => {
  cors(res);
  res.writeHead(code, { 'Content-Type':'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
};

// Servir com Range NÃO é luxo: o Safari do iPhone/iPad pede `Range: bytes=0-1`
// antes de tocar e, se a resposta vier 200 em vez de 206, ele desiste do áudio.
// Como tem celular na mesa, isto é obrigatório.
function servirArquivo(req, res, arquivo, mime){
  let st; try { st = fs.statSync(arquivo); } catch(e){ return json(res, 500, { error:'áudio sumiu do cache' }); }
  cors(res);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'public, max-age=86400');

  const range = req.headers.range;
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (m){
    let ini = m[1] === '' ? null : parseInt(m[1], 10);
    let fim = m[2] === '' ? null : parseInt(m[2], 10);
    if (ini === null && fim === null) return json(res, 416, { error:'range inválido' });
    if (ini === null){ ini = Math.max(0, st.size - fim); fim = st.size - 1; }   // bytes=-500
    if (fim === null || fim >= st.size) fim = st.size - 1;
    if (ini > fim || ini >= st.size){
      res.setHeader('Content-Range', `bytes */${st.size}`);
      return json(res, 416, { error:'range fora do arquivo' });
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${ini}-${fim}/${st.size}`,
      'Content-Length': fim - ini + 1
    });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(arquivo, { start: ini, end: fim }).pipe(res);
  }

  res.writeHead(200, { 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(arquivo).pipe(res);
}

function corpo(req){
  return new Promise(ok => {
    let b = '';
    req.on('data', d => { b += d; if (b.length > 1e6) req.destroy(); });
    req.on('end', () => ok(b));
  });
}

const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const rota = u.pathname.replace(/\/+$/, '') || '/';

  if (req.method === 'OPTIONS'){ cors(res); res.writeHead(204); return res.end(); }

  if (rota === '/health' || rota === '/'){
    return json(res, 200, {
      ok: true,
      engine: CFG.mock ? 'mock' : 'piper',
      voice: VOZ_PADRAO,
      voices: VOZES,             // o cliente monta o elenco a partir daqui
      format: FMT.ext,
      ffmpeg: FFMPEG,
      // o cliente checa isto pra avisar "token errado" em vez de "servidor mudo"
      auth: true
    });
  }

  if (rota === '/speak'){
    let texto = u.searchParams.get('text') || '';
    let token = u.searchParams.get('k') || '';
    if (req.method === 'POST'){
      const b = await corpo(req);
      try { const j = JSON.parse(b); texto = j.text || texto; token = j.k || token; }
      catch(e){ return json(res, 400, { error:'JSON inválido' }); }
    }
    if (token !== TOKEN) return json(res, 403, { error:'token inválido' });
    texto = String(texto).trim();
    if (!texto) return json(res, 400, { error:'sem texto' });
    if (texto.length > CFG.maxChars) return json(res, 413, { error:`texto acima de ${CFG.maxChars} caracteres` });

    // voz e prosódia por fala: é o que dá timbre próprio a cada personagem e
    // ritmo diferente entre combate e cena solene.
    const o = {
      voz: u.searchParams.get('v') || VOZ_PADRAO,
      ls:  noIntervalo(u.searchParams.get('ls'), 0.7, 1.4, CFG.length),
      nw:  noIntervalo(u.searchParams.get('nw'), 0.3, 1.2, 0.8),
      ss:  noIntervalo(u.searchParams.get('ss'), 0.0, 0.8, 0.2)
    };

    try {
      const t0 = Date.now();
      const { destino, cache } = await sintetizar(texto, o);
      // loga a voz RESOLVIDA (nome inválido cai na padrão) — senão o log mente
      const vozUsada = VOZES.includes(o.voz) ? o.voz : `${VOZ_PADRAO} (pediram "${o.voz}")`;
      if (!cache) log(`síntese ${Date.now()-t0}ms · ${vozUsada} · ${texto.length} chars · ${texto.slice(0,40)}…`);
      return servirArquivo(req, res, destino, FMT.mime);
    } catch (e){
      log('ERRO ' + e.message);
      return json(res, 500, { error: e.message });
    }
  }

  json(res, 404, { error:'rota desconhecida' });
});

function log(m){ console.log(`[voz] ${m}`); }

// ---------------- checagem de partida ----------------
function conferirInstalacao(){
  if (CFG.mock){ log('MODO SIMULADO — bipe no lugar da voz. Só para testar o encanamento.'); return true; }
  if (!fs.existsSync(CFG.voice)){
    console.error(`\n[voz] Não achei a voz em: ${path.resolve(CFG.voice)}`);
    console.error(`[voz] Baixe pt_BR-faber-medium (.onnx e .onnx.json) e ponha lá,`);
    console.error(`[voz] ou aponte com --voice caminho/da/voz.onnx`);
    console.error(`[voz] Para testar sem o Piper: node piper-server.js --mock\n`);
    return false;
  }
  return true;
}

if (require.main === module){
  if (!conferirInstalacao()) process.exit(1);
  srv.listen(CFG.port, CFG.host, () => {
    log(`ouvindo em http://${CFG.host}:${CFG.port}`);
    log(`motor: ${CFG.mock ? 'simulado' : 'piper'} · voz: ${path.basename(CFG.voice)} · formato: ${FMT.ext}`
        + (FFMPEG ? '' : ' (sem ffmpeg — áudio 5x mais pesado, funciona igual)'));
    log(`token: ${TOKEN}`);
    log(`cole no painel do Mestre:  http://localhost:${CFG.port}?k=${TOKEN}`);
  });
}

module.exports = { srv, CFG, TOKEN, FMT, sintetizar };
