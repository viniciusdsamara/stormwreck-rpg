// ====================================================================
//  Duas queixas de jogo, medidas:
//   1) o Mestre repete "O resultado é..." em vez de narrar a consequência;
//   2) do nada ele muda para o inglês.
//
//  Simula uma sequência de turnos COM rolagens, que é quando os dois
//  aparecem — inclusive a deriva de idioma, que piora conforme o histórico
//  cresce.
//
//  Uso: node test-ollama-narracao.js [modelo] [turnos]
// ====================================================================
const vm = require('vm'), fs = require('fs');
const MODEL  = process.argv[2] || 'qwen2.5:7b-instruct';
const TURNOS = parseInt(process.argv[3] || '6', 10);
const URL    = process.env.OLLAMA_URL || 'http://localhost:11434';
const TEMP   = parseFloat(process.env.OLLAMA_TEMP || '0.25');

const ctx = { console }; vm.createContext(ctx);
for (const f of ['rules.js','campaign.js','i18n.js']) vm.runInContext(fs.readFileSync(f,'utf8'), ctx);
const mp = fs.readFileSync('mp.js','utf8');
const slice = (de, ate) => { const a = mp.indexOf(de), b = mp.indexOf(ate, a+de.length); return mp.slice(a,b); };
vm.runInContext(slice('const MAP_LOCS = {', '// cada cena do roteiro'), ctx);
vm.runInContext(slice('let MP_STATIC_CACHE = {};', 'function mpDynamicPrompt(st)'), ctx);
vm.runInContext(slice('function mpDynamicPrompt(st)', 'function buildMpSystemPrompt(st)'), ctx);
vm.runInContext(slice('function buildMpSystemPrompt(st)', "window.addEventListener('beforeunload'"), ctx);
vm.runInContext(`
  function mpCombatActive(st){ return !!(st.combat&&st.combat.order&&st.combat.order.length); }
  function mpMapKnown(st,id){ return (st.visited||[]).includes(id)||(st.revealed||[]).includes(id); }
  var ECONOMY=false; function mpEconomy(){ return ECONOMY; }
`, ctx);

const korr = ctx.buildCharacter({ name:'Korr', player:'V', slot:0, race:'Meio-Orc', cls:'Bárbaro',
  scores:{FOR:15,DES:14,CON:15,INT:8,SAB:10,CAR:8} });
korr.ownerName = 'viniciusdsamara';
const st = { sceneId:'praia', characters:[korr], visited:['praia'], revealed:['praia'], combat:null };

// Alterna ação do jogador e devolutiva de rolagem — o formato REAL da engine
// (mp.js: rollResultMessage). É aqui que nasce o "O resultado é...".
const TURNOS_TXT = [
  '[Korr]: examino os destroços procurando algo útil.',
  '[RESULTADO DA ROLAGEM] Korr rolou Investigação (INT): d20=14 -1 = 13 vs CD 12 → SUCESSO. Narre a consequência e continue (não peça outra rolagem para a mesma ação).',
  '[Korr]: subo na pedra alta pra enxergar a ilha.',
  '[RESULTADO DA ROLAGEM] Korr rolou Atletismo (FOR): d20=6 +2 = 8 vs CD 13 → FALHA. Narre a consequência e continue (não peça outra rolagem para a mesma ação).',
  '[Korr]: grito pros companheiros se aproximarem.',
  '[RESULTADO DA ROLAGEM] Korr rolou Intimidação (CAR): d20=19 -1 = 18 vs CD 15 → SUCESSO. Narre a consequência e continue (não peça outra rolagem para a mesma ação).',
  '[Korr]: procuro pegadas na areia.',
  '[RESULTADO DA ROLAGEM] Korr rolou Percepção (SAB): d20=11 +0 = 11 vs CD 12 → FALHA. Narre a consequência e continue (não peça outra rolagem para a mesma ação).',
];

// "O resultado é...", "você tirou 13", "com um 18", "sucesso!" como anúncio de sistema
const RE_ECOA = /\b(o resultado (é|foi)|resultado:|você (tirou|rolou|obteve)|com um[a]? \d+|d20|rolagem de|total de \d+|sucesso!|falha!)/i;
// palavras funcionais inglesas: se várias aparecem, a resposta virou inglês
const RE_EN = /\b(the|you|your|with|and|of|is|are|his|her|they|as|for|from|that|this)\b/gi;
function pareceIngles(t){
  const en = (t.match(RE_EN) || []).length;
  const palavras = (t.match(/[A-Za-zÀ-ÿ]+/g) || []).length || 1;
  return { en, palavras, proporcao: en/palavras, ingles: en >= 6 && en/palavras > 0.12 };
}

async function chamar(msgs){
  const res = await fetch(`${URL}/api/chat`, { method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ model:MODEL, stream:false, keep_alive:'30m',
      messages:[{role:'system',content:ctx.buildMpSystemPrompt(st).map(b=>b.text).join('\n\n')}, ...msgs],
      options:{ num_predict:400, temperature:TEMP, top_p:0.9 } }) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const d = await res.json();
  return ((d.message && d.message.content) || '').trim();
}

(async () => {
  console.log(`\nmodelo: ${MODEL}   turnos: ${TURNOS}\n`);
  const msgs = [{ role:'user', content:'(Apresente a cena e abra para a ação.)' }];
  let ecoou = 0, ingles = 0, n = 0;
  for (let t = 0; t < Math.min(TURNOS, TURNOS_TXT.length); t++){
    msgs.push({ role:'user', content: TURNOS_TXT[t] });
    let txt; try { txt = await chamar(msgs); } catch(e){ console.log('ERRO '+e.message); break; }
    msgs.push({ role:'assistant', content: txt });
    n++;
    const limpo = txt.replace(/\[[^\]]*\]/g,'').trim();
    const eco = RE_ECOA.test(limpo);
    const li  = pareceIngles(limpo);
    if (eco) ecoou++;
    if (li.ingles) ingles++;
    const tag = [eco?'ECOA':'', li.ingles?'INGLÊS':''].filter(Boolean).join(' + ') || 'ok';
    console.log(`  turno ${t+1} [${tag}]  ${limpo.replace(/\s+/g,' ').slice(0,95)}…`);
    if (eco) console.log(`          ↑ ecoou: "${(limpo.match(RE_ECOA)||[''])[0]}"`);
  }
  console.log(`\n==============================================================`);
  console.log(`  repetiu o resultado ... ${ecoou}/${n}`);
  console.log(`  virou inglês .......... ${ingles}/${n}`);
  console.log(`==============================================================`);
})();
