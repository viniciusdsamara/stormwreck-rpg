// ====================================================================
//  TESTE DE CRIAÇÃO DE PERSONAGEM — o pedaço mais duro para um modelo local.
//
//  Não basta narrar: tem que devolver JSON válido dentro de
//  [CHARACTER]...[/CHARACTER], com nomes canônicos EM PORTUGUÊS e
//  point-buy de 27 pontos — e NÃO emitir o bloco antes da confirmação.
//
//  Usa o creationChatSystemPrompt() real do creation-mp.js (sem cópia).
//
//  Uso:  node test-ollama-criacao.js [modelo] [repeticoes]
// ====================================================================
const vm = require('vm');
const fs = require('fs');

const MODEL = process.argv[2] || 'qwen2.5:7b-instruct';
const REPS  = parseInt(process.argv[3] || '3', 10);
const URL   = process.env.OLLAMA_URL || 'http://localhost:11434';
const TEMP  = parseFloat(process.env.OLLAMA_TEMP || '0.25');

const ctx = { console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync('rules.js', 'utf8'), ctx);
vm.runInContext(fs.readFileSync('i18n.js', 'utf8'), ctx);

const cm = fs.readFileSync('creation-mp.js', 'utf8');
function fatia(de, ate){
  const a = cm.indexOf(de), b = cm.indexOf(ate, a + de.length);
  if (a < 0 || b < 0) throw new Error('não achei no creation-mp.js: ' + de);
  return cm.slice(a, b);
}
vm.runInContext(fatia('function creationChatSystemPrompt()', 'async function ccSend()'), ctx);
// a MESMA normalização que o jogo aplica em produção
vm.runInContext(fatia('function normalizeSpec(s)', '// monta o personagem a partir do JSON'), ctx);
const SYSTEM = ctx.creationChatSystemPrompt();
const normalizar = ctx.normalizeSpec;

const RULES = vm.runInContext('RULES', ctx);
const RACAS   = Object.keys(RULES.races);
const CLASSES = Object.keys(RULES.classes);
const PERICIAS= Object.keys(RULES.skills);

// point-buy 5e: custo por valor
const CUSTO = { 8:0, 9:1, 10:2, 11:3, 12:4, 13:5, 14:7, 15:9 };

// ---------- conversa roteirizada ----------
const TURNOS = [
  'Quero criar um anão guerreiro chamado Thorin. Resistente, teimoso, veterano de guerra.',
  'Pode escolher atributos, perícias e equipamento por mim, do jeito que fizer mais sentido. Aparência: barba ruiva trançada com anéis de ferro. Motivação: vingança contra dragões. Defeito: teimoso demais para recuar.',
  'Está perfeito, confirmado. Pode fechar a ficha agora.'
];

async function chamar(messages){
  const res = await fetch(`${URL}/api/chat`, {
    method:'POST', headers:{ 'Content-Type':'application/json' },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role:'system', content: SYSTEM }, ...messages],
      stream:false,
      options:{ num_predict:700, temperature:TEMP, top_p:0.9 }
    })
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0,200)}`);
  const d = await res.json();
  return ((d.message && d.message.content) || '').trim();
}

// ---------- validação da ficha ----------
function validarSpec(spec){
  const erros = [];
  if (!spec.name || !String(spec.name).trim()) erros.push('sem nome');
  if (!RACAS.includes(spec.race)) erros.push(`raça inválida: ${JSON.stringify(spec.race)}`);
  if (!CLASSES.includes(spec.cls)) erros.push(`classe inválida: ${JSON.stringify(spec.cls)}`);

  const b = spec.base || {};
  const attrs = ['FOR','DES','CON','INT','SAB','CAR'];
  const faltando = attrs.filter(a => typeof b[a] !== 'number');
  if (faltando.length) erros.push(`atributos faltando: ${faltando.join(',')}`);
  else {
    const fora = attrs.filter(a => b[a] < 8 || b[a] > 15);
    if (fora.length) erros.push(`fora de 8-15: ${fora.map(a=>`${a}=${b[a]}`).join(',')}`);
    else {
      const total = attrs.reduce((s,a) => s + CUSTO[b[a]], 0);
      if (total > 27) erros.push(`point-buy estourado: ${total}/27`);
    }
  }
  const sk = Array.isArray(spec.skills) ? spec.skills : [];
  const skRuins = sk.filter(s => !PERICIAS.includes(s));
  if (skRuins.length) erros.push(`perícias inválidas: ${skRuins.join(', ')}`);
  if (!spec.profile || typeof spec.profile !== 'object') erros.push('sem bloco profile');
  return erros;
}

(async () => {
  console.log(`\nModelo: ${MODEL}   temp: ${TEMP}   Repetições: ${REPS}`);
  console.log(`System prompt: ${SYSTEM.length} chars · ${RACAS.length} raças, ${CLASSES.length} classes\n`);

  let emitiu = 0, jsonOk = 0, fichaOk = 0, fichaCruOk = 0, prematuro = 0;
  const t0 = Date.now();

  for (let r = 0; r < REPS; r++){
    console.log(`\n════ tentativa ${r+1} ════`);
    const hist = [];
    let reply = '';
    let abortou = false;

    for (let t = 0; t < TURNOS.length; t++){
      hist.push({ role:'user', content: TURNOS[t] });
      try { reply = await chamar(hist); }
      catch(e){ console.log(`  ERRO: ${e.message}`); abortou = true; break; }
      hist.push({ role:'assistant', content: reply });

      const temBloco = /\[CHARACTER\]/.test(reply);
      if (t < TURNOS.length - 1 && temBloco){
        prematuro++;
        console.log(`  turno ${t+1}: ⚠ emitiu [CHARACTER] ANTES da confirmação`);
      } else {
        console.log(`  turno ${t+1}: ${reply.replace(/\s+/g,' ').slice(0,90)}…`);
      }
    }
    if (abortou) continue;

    const m = reply.match(/\[CHARACTER\]([\s\S]*?)\[\/CHARACTER\]/);
    if (!m){
      console.log(`  ❌ NÃO emitiu o bloco [CHARACTER] nem após confirmação → jogador fica travado`);
      continue;
    }
    emitiu++;

    let spec;
    try { spec = JSON.parse(m[1].trim()); }
    catch(e){
      console.log(`  ❌ JSON inválido: ${e.message}`);
      console.log(`     → ${m[1].trim().slice(0,140)}…`);
      continue;
    }
    jsonOk++;

    const errosCru = validarSpec(JSON.parse(m[1].trim()));
    const erros = validarSpec(normalizar(spec));
    if (!errosCru.length) fichaCruOk++;
    if (!erros.length){
      fichaOk++;
      const b = spec.base;
      console.log(`  ✅ ficha válida: ${spec.name}, ${spec.race}${spec.subrace?'/'+spec.subrace:''} ${spec.cls} · ` +
                  `FOR${b.FOR} DES${b.DES} CON${b.CON} INT${b.INT} SAB${b.SAB} CAR${b.CAR}`);
      if (errosCru.length) console.log(`     ✓ a normalização salvou: ${errosCru.join(' | ')}`);
    } else {
      console.log(`  ⚠ bloco veio, mas a ficha tem problema: ${erros.join(' | ')}`);
    }
  }

  const seg = ((Date.now()-t0)/1000).toFixed(0);
  const pct = n => REPS ? Math.round(100*n/REPS) : 0;
  console.log(`\n==============================================================`);
  console.log(`  emitiu [CHARACTER]..... ${emitiu}/${REPS}  (${pct(emitiu)}%)`);
  console.log(`  JSON parseável......... ${jsonOk}/${REPS}  (${pct(jsonOk)}%)`);
  console.log(`  ficha válida (cru)..... ${fichaCruOk}/${REPS}  (${pct(fichaCruOk)}%)`);
  console.log(`  ficha VÁLIDA (normaliz) ${fichaOk}/${REPS}  (${pct(fichaOk)}%)   ← o que importa`);
  console.log(`  emissões prematuras.... ${prematuro}`);
  console.log(`  tempo.................. ${seg}s`);
  console.log(`==============================================================`);
})();
