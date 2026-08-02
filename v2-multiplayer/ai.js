// ====================================================================
//  AI — camada de provedor do Mestre. Duas opções, mesma interface:
//    'anthropic' → Edge Function 'dm' (chave no servidor, custa por token)
//    'ollama'    → modelo LOCAL na máquina de quem roda a engine (grátis)
//
//  A escolha é POR DISPOSITIVO (localStorage), não fica no estado da sala:
//  no V2 só o cliente do admin chama a IA, então só a máquina dele precisa
//  ter Ollama. Os outros jogadores recebem tudo pelo Supabase e não sabem
//  (nem precisam saber) qual motor gerou a narração.
// ====================================================================
const AI = (() => {
  const LS_PROVIDER = 'aiProvider';
  const LS_CRIACAO  = 'aiCreationCloud';
  const LS_URL      = 'ollamaUrl';
  const LS_MODEL    = 'ollamaModel';
  const DEF_URL     = 'http://localhost:11434';
  // 7b, apesar de rodar a ~13 tok/s contra ~59 do 3b nesta GPU. O 3b foi testado
  // e reprovado no que importa: inicia combate em 56% (o 7b, 100%) e vaza pedaços
  // da instrução dentro da narração. O streaming é o que torna o 7b tolerável —
  // o texto começa a aparecer em ~600 ms.
  const DEF_MODEL   = 'qwen2.5:7b-instruct';

  const get = (k, d) => { try { return localStorage.getItem(k) || d; } catch(e){ return d; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch(e){} };

  function provider()      { return get(LS_PROVIDER, 'anthropic') === 'ollama' ? 'ollama' : 'anthropic'; }
  function setProvider(p)  { set(LS_PROVIDER, p === 'ollama' ? 'ollama' : 'anthropic'); }
  // MOTOR HÍBRIDO: a criação de personagem exige JSON válido dentro de
  // [CHARACTER] e o modelo local só acerta ~77% das vezes (medido em
  // test-ollama-criacao.js), contra 100% dos marcadores em jogo. Como criar
  // acontece UMA vez por jogador e custa centavos, o padrão é mandar a criação
  // pra nuvem e deixar o Ollama com a partida, que é onde os tokens se acumulam.
  function creationOnCloud()      { return get(LS_CRIACAO, '1') !== '0'; }
  function setCreationOnCloud(v)  { set(LS_CRIACAO, v ? '1' : '0'); }
  function providerFor(task){
    const p = provider();
    return (p === 'ollama' && task === 'creation' && creationOnCloud()) ? 'anthropic' : p;
  }

  function ollamaUrl()     { return (get(LS_URL, DEF_URL) || DEF_URL).replace(/\/+$/, ''); }
  function setOllamaUrl(u) { set(LS_URL, (u || DEF_URL).trim()); }
  function ollamaModel()   { return get(LS_MODEL, DEF_MODEL); }
  function setOllamaModel(m){ set(LS_MODEL, m || DEF_MODEL); }

  // O system prompt do V2 vem em BLOCOS (estático cacheado + dinâmico), formato
  // da Anthropic. O Ollama quer uma string só — então achatamos.
  function flattenSystem(system){
    if (typeof system === 'string') return system;
    if (Array.isArray(system)) return system.map(b => (b && b.text) || '').filter(Boolean).join('\n\n');
    return '';
  }

  // ---------- reparo de marcadores ----------
  // Modelo local acerta o marcador, mas costuma escorregar em duas coisas:
  // põe campos a mais ([ROLL:save:SAB:12:13]) e continua narrando depois do
  // [ROLL] — às vezes já entregando o desfecho, o que estraga a rolagem.
  // O protocolo manda PARAR no marcador; aqui a gente faz valer.
  const RE_ROLL_VALIDO = /\[ROLL:[^\]\s:]+:(?:FOR|DES|CON|INT|SAB|CAR):\d+\]/i;
  // atributo por extenso ou em inglês → código de 3 letras que a engine entende.
  // FORÇA/DESTREZA/SABEDORIA… já viram FOR/DES/SAB só com as 3 primeiras letras.
  const ATTR_EN = { STR:'FOR', DEX:'DES', WIS:'SAB', CHA:'CAR' };
  const normAttr = a => { const u = (a||'').trim().toUpperCase(); return ATTR_EN[u] || u.slice(0,3); };

  function repairMarkers(txt){
    let t = (txt || '').trim();
    // modelo às vezes esquece os colchetes: ROLL:Atletismo:FOR:12 → [ROLL:...]
    t = t.replace(/(^|[^\[\w])ROLL:([^\s\]]+:[^\s\]]+:\d+)\]?/gi, (m, pre, inner) => `${pre}[ROLL:${inner}]`);
    t = t.replace(/\[ROLL:([^\]]+)\]/gi, (m, inner) => {
      const p = inner.split(':').map(s => s.trim()).filter(Boolean);
      if (p.length < 3) return m;
      const cd = (p[2] || '').replace(/\D/g, '') || '0';
      return `[ROLL:${p[0]}:${normAttr(p[1])}:${cd}]`;
    });
    const m = t.match(RE_ROLL_VALIDO);
    if (m) t = t.slice(0, t.indexOf(m[0]) + m[0].length);   // corta tudo depois do dado
    return t.trim();
  }

  // ---------- Anthropic (via Edge Function 'dm') ----------
  async function chatAnthropic({ messages, system, maxTokens, model }){
    const { data: { session } } = await supa.auth.getSession();
    if (!session) throw new Error('Sessão expirada. Entre novamente.');
    const res = await fetch(`${SUPA_URL}/functions/v1/dm`, {
      method: 'POST',
      headers: { 'Content-Type':'application/json', 'Authorization':`Bearer ${session.access_token}`, 'apikey': SUPA_KEY },
      body: JSON.stringify({ model: model || 'claude-haiku-4-5', max_tokens: maxTokens, system, messages })
    });
    if (!res.ok) { const e = await res.json().catch(()=>({})); throw new Error(e.error?.message || `HTTP ${res.status}`); }
    const data = await res.json();
    return data.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
  }

  // ---------- Ollama (local) ----------
  // Atenção: o `model` que chega aqui é o da NUVEM (ROOM.model, ex.
  // 'claude-haiku-4-5') — quem chama não sabe qual motor está ativo. Mandar
  // esse nome pro Ollama dá 404. O modelo local vem SEMPRE de ollamaModel().
  async function chatOllama({ messages, system, maxTokens, onToken }){
    const sys = flattenSystem(system);
    const msgs = (messages || []).map(m => ({
      role: m.role,
      content: typeof m.content === 'string'
        ? m.content
        : (Array.isArray(m.content) ? m.content.map(b => b.text || '').join('\n') : String(m.content || ''))
    }));
    if (sys) msgs.unshift({ role:'system', content: sys });

    let res;
    try {
      res = await fetch(`${ollamaUrl()}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type':'application/json' },
        body: JSON.stringify({
          model: ollamaModel(),
          messages: msgs,
          stream: typeof onToken === 'function',
          // O Ollama descarrega o modelo após 5 min parado. Numa mesa com pausas
          // entre turnos, isso faz CADA jogada pagar o recarregamento dos 4,7 GB.
          keep_alive: '30m',
          // temperatura BAIXA de propósito: a 0.8 o modelo local erra o formato dos
          // marcadores com frequência; a 0.25 a conformidade vai a 100% no test-ollama.js.
          // Custo: prosa um pouco menos variada. Subir daqui só medindo de novo.
          options: { num_predict: maxTokens, temperature: 0.25, top_p: 0.9 }
        })
      });
    } catch (e) {
      // erro de rede/CORS: quase sempre Ollama desligado ou OLLAMA_ORIGINS sem esta origem
      throw new Error(`Não consegui falar com o Ollama em ${ollamaUrl()}. Ele está rodando? (${e.message})`);
    }
    if (!res.ok) {
      const t = await res.text().catch(()=> '');
      throw new Error(`Ollama HTTP ${res.status}${t ? ' — ' + t.slice(0,200) : ''}`);
    }
    // Sem streaming: uma resposta JSON só.
    if (typeof onToken !== 'function'){
      const data = await res.json();
      return repairMarkers((data.message && data.message.content) || '');
    }

    // Com streaming: NDJSON, uma linha por pedaço. O reparo de marcadores só
    // faz sentido no texto COMPLETO, então durante o caminho a gente só
    // acumula e avisa quem está desenhando na tela.
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '', acc = '';
    for (;;){
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const linhas = buf.split('\n');
      buf = linhas.pop();                       // a última pode estar pela metade
      for (const l of linhas){
        const linha = l.trim();
        if (!linha) continue;
        let o; try { o = JSON.parse(linha); } catch(e){ continue; }
        const pedaco = (o.message && o.message.content) || '';
        if (pedaco){ acc += pedaco; try { onToken(acc); } catch(e){} }
      }
    }
    return repairMarkers(acc);
  }

  // ---------- diagnóstico (usado pelo painel do Mestre) ----------
  async function ollamaHealth(){
    try {
      const res = await fetch(`${ollamaUrl()}/api/tags`);
      if (!res.ok) return { ok:false, error:`HTTP ${res.status}` };
      const data = await res.json();
      return { ok:true, models: (data.models || []).map(m => m.name) };
    } catch (e) {
      return { ok:false, error: e.message };
    }
  }

  return {
    // opts.task: 'creation' (criação de personagem) ou 'play' (partida)
    chat: opts => providerFor(opts && opts.task) === 'ollama' ? chatOllama(opts) : chatAnthropic(opts),
    provider, setProvider, providerFor, creationOnCloud, setCreationOnCloud,
    ollamaUrl, setOllamaUrl, ollamaModel, setOllamaModel,
    ollamaHealth, flattenSystem, repairMarkers,
    DEF_URL, DEF_MODEL
  };
})();
