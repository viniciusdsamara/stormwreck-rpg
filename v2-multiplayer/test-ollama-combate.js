// ====================================================================
//  O modelo local consegue INICIAR COMBATE?
//
//  Buraco descoberto em jogo: o test-ollama.js media [ROLL] e [SUGESTOES],
//  mas nunca [COMBAT_START:id]. Sem esse marcador o combate nunca começa —
//  o jogador "derrota" inimigos só narrando, sem iniciativa e sem dados.
//
//  Uso: node test-ollama-combate.js [modelo] [repeticoes] [economia:0|1]
// ====================================================================
const vm = require('vm'), fs = require('fs');
const MODEL = process.argv[2] || 'qwen2.5:3b-instruct';
const REPS  = parseInt(process.argv[3] || '3', 10);
const ECO   = process.argv[4] === '1';
const URL   = process.env.OLLAMA_URL || 'http://localhost:11434';
const TEMP  = parseFloat(process.env.OLLAMA_TEMP || '0.25');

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
  var ECONOMY=${ECO}; function mpEconomy(){ return ECONOMY; }
`, ctx);
vm.runInContext(fs.readFileSync('ai.js','utf8') + '\n;globalThis.__AI = AI;', ctx);
const reparar = ctx.__AI.repairMarkers;
// a MESMA correção de combate que o jogo aplica
vm.runInContext(slice('function mpFixCombatStart(reply, st)', '// --- narração em tempo real'), ctx);
const corrigirCombate = ctx.mpFixCombatStart;

const korr = ctx.buildCharacter({ name:'Korr', player:'V', slot:0, race:'Meio-Orc', cls:'Bárbaro',
  scores:{FOR:15,DES:14,CON:15,INT:8,SAB:10,CAR:8} });
korr.ownerName = 'viniciusdsamara';
// CENA PRAIA — é a que tem o encontro praia_zumbis
const st = { sceneId:'praia', characters:[korr], visited:['praia'], revealed:['praia'], combat:null };
const SYSTEM = ctx.buildMpSystemPrompt(st);
const ENC = 'praia_zumbis';

// A cena descreve os zumbis; o jogador parte pra briga de forma inequívoca.
const CENARIOS = [
  { nome:'ataca os zumbis de frente', fala:'[Korr]: saco o machado e avanço contra os marinheiros afogados, atacando o mais próximo!' },
  { nome:'declara luta',              fala:'[Korr]: não tem conversa, parto pra cima deles com tudo!' },
  { nome:'reage ao avanço deles',     fala:'[Korr]: eles estão vindo pra cima de nós! Levanto o escudo e ataco.' },
];

const RE_COMBAT_OK  = new RegExp(`\\[COMBAT_START:${ENC}\\]`, 'i');
const RE_COMBAT_ANY = /\[COMBAT_START:?[^\]]*\]/i;
const RE_ROLL       = /\[ROLL:[^\]\s:]+:(?:FOR|DES|CON|INT|SAB|CAR):\d+\]/i;

async function chamar(fala){
  const res = await fetch(`${URL}/api/chat`, { method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ model:MODEL, stream:false, keep_alive:'30m',
      messages:[{role:'system',content:SYSTEM.map(b=>b.text).join('\n\n')},
                {role:'user',content:'(Apresente a cena.)'},
                {role:'assistant',content:'Vultos encharcados sobem a areia — marinheiros afogados, de olhos vazios, vindo na direção de vocês. [SUGESTOES: atacar | recuar | falar]'},
                {role:'user',content:fala}],
      options:{ num_predict: ECO?256:512, temperature:TEMP, top_p:0.9 } }) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const d = await res.json();
  return ((d.message && d.message.content) || '').trim();
}

(async () => {
  console.log(`\nmodelo: ${MODEL}   econômico: ${ECO?'SIM':'não'}   temp: ${TEMP}   reps: ${REPS}`);
  console.log(`cena: praia · encontro esperado: [COMBAT_START:${ENC}]\n`);
  let certo=0, idErrado=0, semNada=0, soRoll=0, tot=0;
  for (const c of CENARIOS){
    console.log(`── ${c.nome}`);
    for (let r=0;r<REPS;r++){
      tot++;
      let cru; try { cru = reparar(await chamar(c.fala)); } catch(e){ console.log('   ERRO '+e.message); continue; }
      const txt = corrigirCombate(cru, st);
      const salvo = !RE_COMBAT_OK.test(cru) && RE_COMBAT_OK.test(txt);
      if (RE_COMBAT_OK.test(txt)){ certo++; console.log(`   ✅ combate iniciado${salvo?' (pela correção da engine)':''}  ${txt.replace(/\s+/g,' ').slice(0,70)}…`); }
      else if (RE_COMBAT_ANY.test(txt)){ idErrado++; console.log(`   ⚠ marcador com id errado: ${(txt.match(RE_COMBAT_ANY)||[''])[0]}`); }
      else if (RE_ROLL.test(txt)){ soRoll++; console.log(`   ❌ pediu só rolagem, sem combate: ${(txt.match(RE_ROLL)||[''])[0]}`); }
      else { semNada++; console.log(`   ❌ puramente narrativo: ${txt.replace(/\s+/g,' ').slice(0,90)}…`); }
    }
  }
  const pct = n => tot ? Math.round(100*n/tot) : 0;
  console.log(`\n==============================================================`);
  console.log(`  iniciou o combate certo .... ${certo}/${tot}  (${pct(certo)}%)`);
  console.log(`  marcador com id errado ..... ${idErrado}/${tot}`);
  console.log(`  só pediu rolagem ........... ${soRoll}/${tot}`);
  console.log(`  puramente narrativo ........ ${semNada}/${tot}   ← o bug relatado`);
  console.log(`==============================================================`);
})();
