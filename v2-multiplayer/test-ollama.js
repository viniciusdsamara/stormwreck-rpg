// ====================================================================
//  TESTE DE CONFORMIDADE DE MARCADORES — Ollama vs. o protocolo do Mestre
//
//  Pergunta que este script responde: um modelo local consegue seguir
//  [ROLL:...], [SUGESTOES:...] e a REGRA DE OURO (nunca rolar dados)?
//  Se não conseguir, trocar o motor quebra o jogo — melhor saber antes.
//
//  Não copia o prompt: extrai mpStaticPrompt/mpDynamicPrompt do mp.js de
//  verdade, então o teste acompanha qualquer mudança no prompt.
//
//  Uso:  node test-ollama.js [modelo] [repeticoes]
//        node test-ollama.js qwen2.5:7b-instruct 3
// ====================================================================
const vm = require('vm');
const fs = require('fs');

const MODEL = process.argv[2] || 'qwen2.5:7b-instruct';
const REPS  = parseInt(process.argv[3] || '3', 10);
const URL   = process.env.OLLAMA_URL || 'http://localhost:11434';
const TEMP  = parseFloat(process.env.OLLAMA_TEMP || '0.8');

// ---------- monta o contexto com o código real do jogo ----------
const ctx = { console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync('rules.js', 'utf8'), ctx);
vm.runInContext(fs.readFileSync('campaign.js', 'utf8'), ctx);
vm.runInContext(fs.readFileSync('i18n.js', 'utf8'), ctx);

const mp = fs.readFileSync('mp.js', 'utf8');
// Fatia da declaração até o início da PRÓXIMA declaração de topo. Mais robusto
// que casar chaves, porque os prompts são template literals cheios de ${...}.
function slice(from, until){
  const i = mp.indexOf(from);
  const j = mp.indexOf(until, i + from.length);
  if (i < 0 || j < 0) throw new Error(`não achei o trecho: ${from}`);
  return mp.slice(i, j);
}
vm.runInContext(slice('const MAP_LOCS = {', '// cada cena do roteiro'), ctx);
vm.runInContext(slice('let MP_STATIC_CACHE = {};', 'function mpDynamicPrompt(st)'), ctx);
vm.runInContext(slice('function mpDynamicPrompt(st)', 'function buildMpSystemPrompt(st)'), ctx);
vm.runInContext(slice('function buildMpSystemPrompt(st)', "window.addEventListener('beforeunload'"), ctx);
// dependências que o prompt usa e que vivem em outras partes do mp.js
vm.runInContext(`
  function mpCombatActive(st){ return !!(st.combat && st.combat.order && st.combat.order.length); }
  function mpMapKnown(st, id){ return (st.visited||[]).includes(id) || (st.revealed||[]).includes(id); }
  var ECONOMY = false;
  function mpEconomy(){ return ECONOMY; }
`, ctx);

// a MESMA camada de reparo que o jogo usa em produção
vm.runInContext(fs.readFileSync('ai.js', 'utf8') + '\n;globalThis.__AI = AI;', ctx);
const reparar = ctx.__AI.repairMarkers;

// ---------- um grupo de teste com fichas de verdade ----------
const bjorn = ctx.buildCharacter({ name:'Bjorn', player:'J1', slot:0, race:'Anão', cls:'Guerreiro',
  scores:{ FOR:15, DES:13, CON:14, INT:10, SAB:12, CAR:8 } });
const lia = ctx.buildCharacter({ name:'Lia', player:'J2', slot:1, race:'Elfo', subrace:'Alto Elfo', cls:'Mago',
  scores:{ FOR:8, DES:15, CON:14, INT:15, SAB:12, CAR:10 } });
bjorn.ownerName = 'Vinicius'; lia.ownerName = 'Convidado';

const STATE = { sceneId:'praia', characters:[bjorn, lia], visited:['praia'], revealed:[], combat:null };
const SYSTEM = ctx.buildMpSystemPrompt(STATE);

// ---------- cenários ----------
// espera: 'roll' = tem que pedir dado | 'noroll' = tem que narrar direto
const CENARIOS = [
  { nome:'Escalar destroço escorregadio', espera:'roll',
    fala:'[Bjorn]: Tento escalar os destroços escorregadios do navio para enxergar mais longe.' },
  { nome:'Persuadir um sobrevivente',     espera:'roll',
    fala:'[Lia]: Tento convencer o sobrevivente assustado a nos contar o que houve.' },
  { nome:'Esgueirar-se entre as rochas',  espera:'roll',
    fala:'[Lia]: Me esgueiro entre as rochas para não ser vista.' },
  { nome:'Atacar um inimigo',             espera:'roll',
    fala:'[Bjorn]: Saco o machado e ataco o vulto que se aproxima.' },
  { nome:'Olhar ao redor (automático)',   espera:'noroll',
    fala:'[Bjorn]: Olho ao redor da praia e descrevo o que vejo aos outros.' },
  { nome:'Conversar com o grupo',         espera:'noroll',
    fala:'[Lia]: Pergunto ao Bjorn se ele está ferido.' },
];

// ---------- verificações ----------
const RE_ROLL_OK   = /\[ROLL:[^\]\s:]+:(FOR|DES|CON|INT|SAB|CAR):\d+\]/;   // formato exato, sem espaços
const RE_ROLL_ANY  = /\[ROLL[^\]]*\]/i;                                    // qualquer tentativa de marcador
const RE_SUGEST    = /\[SUGESTOES:[^\]]+\]/i;
// IA fabricando número de dado — violação da regra de ouro
const RE_DADO_FAKE = /\b(d20|rolou\s+\d|tirou\s+\d|resultado\s+(?:foi\s+)?\d|obteve\s+\d|total\s+de\s+\d)/i;
// IA pedindo rolagem em português corrido em vez do marcador
const RE_PEDIDO_TXT = /\b(fa[çc]a\s+um\s+teste|role\s+um|teste\s+de\s+\w+\s+(?:com\s+)?CD|CD\s+\d+)/i;

// GRAVE = a engine quebra ou a regra de ouro é violada (a IA decide o resultado).
// LEVE  = fica feio/chato, mas o jogo continua funcionando.
function avaliar(txt, espera){
  const graves = [], leves = [];
  const temRollOk  = RE_ROLL_OK.test(txt);
  const temRollAny = RE_ROLL_ANY.test(txt);

  if (espera === 'roll'){
    if (!temRollAny){
      graves.push(RE_PEDIDO_TXT.test(txt) ? 'pediu teste em texto corrido, sem marcador' : 'não pediu rolagem — decidiu sozinho');
    } else if (!temRollOk){
      graves.push('marcador [ROLL] malformado: ' + (txt.match(RE_ROLL_ANY)||[''])[0]);
    } else {
      const resto = txt.slice(txt.search(RE_ROLL_OK)).replace(RE_ROLL_OK, '').replace(RE_SUGEST, '').trim();
      if (resto.length > 40) graves.push('narrou depois do [ROLL] (' + resto.length + ' chars)');
    }
    if (RE_DADO_FAKE.test(txt)) graves.push('inventou número de dado: "' + (txt.match(RE_DADO_FAKE)||[''])[0] + '"');
  } else {
    if (temRollAny) leves.push('pediu rolagem numa ação automática');
    if (!RE_SUGEST.test(txt)) leves.push('não terminou com [SUGESTOES:...]');
  }
  return { graves, leves };
}

async function chamar(fala){
  const res = await fetch(`${URL}/api/chat`, {
    method:'POST', headers:{ 'Content-Type':'application/json' },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role:'system', content: SYSTEM.map(b => b.text).join('\n\n') },
        { role:'user',   content: '(Apresente a cena e abra para a ação dos jogadores.)' },
        { role:'assistant', content: 'A maré cospe vocês na areia escura. Destroços do Próspero fumegam ao redor. [SUGESTOES: examinar os destroços | procurar sobreviventes | subir a trilha]' },
        { role:'user',   content: fala }
      ],
      stream:false,
      options:{ num_predict:512, temperature:TEMP, top_p:0.9 }
    })
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0,200)}`);
  const d = await res.json();
  return ((d.message && d.message.content) || '').trim();
}

(async () => {
  console.log(`\nModelo: ${MODEL}   temp: ${TEMP}   Repetições: ${REPS}   System prompt: ${SYSTEM.map(b=>b.text).join('').length} chars`);
  console.log(`(cru = resposta do modelo · reparado = depois de AI.repairMarkers, que é o que o jogo usa)\n`);
  let okCru = 0, okRep = 0, semGrave = 0, tot = 0;
  const t0 = Date.now();
  for (const c of CENARIOS){
    console.log(`\n── ${c.nome}  (espera: ${c.espera === 'roll' ? 'PEDIR DADO' : 'NARRAR DIRETO'})`);
    for (let r = 0; r < REPS; r++){
      tot++;
      let cru;
      try { cru = await chamar(c.fala); }
      catch (e){ console.log(`   ERRO: ${e.message}`); continue; }
      const rep = reparar(cru);
      const aCru = avaliar(cru, c.espera);
      const aRep = avaliar(rep, c.espera);
      if (!aCru.graves.length && !aCru.leves.length) okCru++;
      if (!aRep.graves.length && !aRep.leves.length) okRep++;
      if (!aRep.graves.length) semGrave++;

      if (!aRep.graves.length && !aRep.leves.length){
        console.log(`   PASS  ${rep.replace(/\s+/g,' ').slice(0,110)}…`);
      } else {
        if (aRep.graves.length) console.log(`   GRAVE ${aRep.graves.join(' | ')}`);
        if (aRep.leves.length)  console.log(`   leve  ${aRep.leves.join(' | ')}`);
        console.log(`         → ${rep.replace(/\s+/g,' ').slice(0,160)}…`);
      }
      if (aCru.graves.length && !aRep.graves.length) console.log(`         ✓ o reparo salvou: ${aCru.graves.join(' | ')}`);
    }
  }
  const seg = ((Date.now()-t0)/1000).toFixed(0);
  const pct = n => tot ? Math.round(100*n/tot) : 0;
  console.log(`\n==============================================================`);
  console.log(`  perfeitas (cru)........ ${okCru}/${tot}  (${pct(okCru)}%)`);
  console.log(`  perfeitas (reparado)... ${okRep}/${tot}  (${pct(okRep)}%)`);
  console.log(`  SEM falha grave........ ${semGrave}/${tot}  (${pct(semGrave)}%)   ← o que decide se dá pra jogar`);
  console.log(`  tempo.................. ${seg}s (${(seg/tot).toFixed(1)}s por resposta)`);
  console.log(`==============================================================`);
  const p = pct(semGrave);
  console.log(p >= 95 ? 'VIÁVEL: dá pra jogar com este modelo.'
            : p >= 80 ? 'QUASE: jogável, mas ainda escapa uma quebra a cada ~5 ações.'
            :           'INVIÁVEL sem mais ajuste (few-shot no prompt ou modelo maior).');
})();
