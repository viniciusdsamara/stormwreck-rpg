// ====================================================================
//  TTS — a voz do Mestre. Mesma ideia do ai.js: uma interface, motores
//  trocáveis, escolha POR DISPOSITIVO no localStorage.
//
//    'off'      → mudo
//    'navegador'→ Web Speech API (grátis, sem instalar, qualquer aparelho)
//    'piper'    → servidor de voz na máquina do Mestre (piper-server.js)
//
//  Diferença importante em relação ao ai.js: o ENDEREÇO do Piper não é por
//  dispositivo. O Mestre cola a URL do túnel uma vez e ela viaja no
//  rooms.state pra mesa inteira — celular nenhum configura nada. Um
//  override local existe só pra máquina do próprio Mestre (localhost).
//
//  Regra que vale acima de tudo: VOZ NUNCA TRAVA A PARTIDA. Qualquer erro
//  aqui degrada em silêncio — cai pro navegador, ou fica mudo, mas nunca
//  estoura pra fora nem bloqueia a narração.
// ====================================================================
const TTS = (() => {
  const LS_ON     = 'ttsOn';        // ligado neste aparelho
  const LS_ENGINE = 'ttsEngine';    // 'auto' | 'navegador' | 'piper' | 'off'
  const LS_VOICE  = 'ttsVoice';     // voiceURI do Web Speech
  const LS_RATE   = 'ttsRate';
  const LS_VOZ_NARR = 'ttsVozNarrador';   // voz do narrador (as dos personagens saem dela)
  const LS_URL    = 'ttsPiperUrl';  // override local (a máquina do Mestre usa localhost)

  const get = (k, d) => { try { return localStorage.getItem(k) || d; } catch(e){ return d; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch(e){} };

  const temWebSpeech = typeof window !== 'undefined' && 'speechSynthesis' in window;

  // ---------------- preferências ----------------
  function ligado()      { return get(LS_ON, '0') === '1'; }
  function setLigado(v)  { set(LS_ON, v ? '1' : '0'); if (!v) parar(); else destravar(); }
  function motorPref()   { return get(LS_ENGINE, 'auto'); }
  function setMotorPref(m){ set(LS_ENGINE, m || 'auto'); }
  function rate()        { const r = parseFloat(get(LS_RATE, '1')); return isFinite(r) ? r : 1; }
  function setRate(r)    { set(LS_RATE, String(r || 1)); }
  function vozNav()      { return get(LS_VOICE, ''); }
  function setVozNav(v)  { set(LS_VOICE, v || ''); }

  // Endereço do Piper: override local > o que veio da sala. O Mestre põe
  // http://localhost:5190?k=… no override e não depende do túnel pra si mesmo.
  let URL_SALA = '';
  function setEnderecoSala(u){ URL_SALA = (u || '').trim(); }
  function enderecoSala(){ return URL_SALA; }
  function urlLocal()    { return get(LS_URL, ''); }
  function setUrlLocal(u){ set(LS_URL, (u || '').trim()); }
  function endereco()    { return (urlLocal() || URL_SALA || '').trim(); }

  // A URL colada é uma coisa só: "https://algo.trycloudflare.com?k=token".
  // Separar aqui evita dois campos no painel e dois cliques de Ctrl+V.
  function partes(){
    const bruta = endereco();
    if (!bruta) return null;
    try {
      const u = new URL(bruta);
      const k = u.searchParams.get('k') || '';
      return { base: u.origin + u.pathname.replace(/\/+$/, ''), token: k };
    } catch(e){ return null; }
  }

  // motor efetivo: 'auto' usa Piper se houver endereço, senão navegador
  function motor(){
    if (!ligado()) return 'off';
    const p = motorPref();
    if (p === 'off') return 'off';
    if (p === 'piper') return partes() ? 'piper' : 'off';
    if (p === 'navegador') return temWebSpeech ? 'navegador' : 'off';
    return partes() ? 'piper' : (temWebSpeech ? 'navegador' : 'off');
  }

  // ---------------- texto → frases ----------------
  // Tira o que não se fala: marcadores do protocolo ([ROLL:…], [COMBAT_START:…])
  // e o asterisco de itálico do fmtNarr. Sem isto a voz lê "colchete ROLL dois
  // pontos Atletismo" em voz alta.
  //
  // O REQUISITO DIFÍCIL é o streaming: como a gente avança um contador de
  // caracteres já falados, o começo do texto limpo NÃO PODE mudar quando chega
  // mais texto. Um `*` de itálico ainda sem par ilustra o problema — enquanto
  // aberto ele é um caractere comum, e no instante em que fecha o par some,
  // o texto encolhe e o contador passa a apontar pro lugar errado. Medido: a
  // narração era falada duas vezes.
  //
  // Solução: durante o streaming, CORTAR no abridor pendente (`[` sem `]`,
  // `*` ímpar) em vez de deixá-lo passar. Assim nada que já foi falado pode
  // ser reescrito depois — e, de brinde, a voz não lê texto que ainda pode
  // vir a ser marcação. Sem colapsar espaços nem dar trim aqui, que também
  // deslocariam o começo; isso fica por conta de cada frase, no cortar().
  function limpar(t, final){
    let s = (t || '').replace(/\[[^\]]*\]/g, ' ');       // marcador completo
    if (final) s = s.replace(/\[[^\]]*$/, ' ');          // marcador truncado no fim
    else { const i = s.indexOf('['); if (i >= 0) s = s.slice(0, i); }
    // Todo asterisco fora, sem olhar par. A versão antiga só desfazia *itálico*
    // e, diante do **negrito** que o modelo emite, sobrava um par — que era LIDO
    // EM VOZ ALTA ("asterisco uiva asterisco"). Tirar todos é mais simples e
    // igualmente seguro para o contador do streaming: remover um conjunto FIXO
    // de caracteres preserva prefixos, que é a única propriedade exigida aqui.
    return s.replace(/\*/g, '');
  }
  // versão de uso avulso (painel, testes): limpa e arruma os espaços
  function sanitize(t){ return limpar(t, true).replace(/\s+/g, ' ').trim(); }

  const MIN_FRASE = 30;   // abaixo disso a frase é colada na seguinte

  // Corta em frases COMPLETAS e diz quantos caracteres foram consumidos — é o
  // "quantos" que permite o modo streaming não repetir nem pular nada.
  //   finalizando=false → segura a última frase em dois casos: se for curta
  //   (o pedaço seguinte ainda pode se juntar a ela) e se ela terminar
  //   exatamente no fim do que chegou (pode faltar a aspa de fechamento, como
  //   em `dragão."`, ou a frase pode nem ter acabado).
  function cortar(t, finalizando){
    const re = /[^.!?…]+[.!?…]+["»']?/g;
    const arruma = f => f.replace(/\s+/g, ' ').trim();
    const prontas = [], fins = [];
    let m;
    while ((m = re.exec(t))){
      const f = arruma(m[0]);
      if (!f) continue;
      if (!finalizando && re.lastIndex >= t.length) break;   // pode estar incompleta
      if (prontas.length && prontas[prontas.length-1].length < MIN_FRASE){
        prontas[prontas.length-1] += ' ' + f;
        fins[fins.length-1] = re.lastIndex;
      } else {
        prontas.push(f); fins.push(re.lastIndex);
      }
    }
    if (finalizando){
      // o rabo sem pontuação também é falado — senão o fim da narração some
      const sobra = arruma(t.slice(fins.length ? fins[fins.length-1] : 0));
      if (sobra){
        if (prontas.length && prontas[prontas.length-1].length < MIN_FRASE) prontas[prontas.length-1] += ' ' + sobra;
        else prontas.push(sobra);
        return { prontas, usados: t.length };
      }
      return { prontas, usados: fins.length ? fins[fins.length-1] : 0 };
    }
    // ainda transmitindo: a última frase curta espera companhia
    if (prontas.length && prontas[prontas.length-1].length < MIN_FRASE){
      prontas.pop(); fins.pop();
    }
    return { prontas, usados: fins.length ? fins[fins.length-1] : 0 };
  }

  // ---------------- elenco: quem fala com qual voz ----------------
  // Atribuição por ASPAS, não por marcador novo no prompt. Medido neste projeto:
  // marcador novo não é seguido de forma confiável ([COMBAT_START] deu 0/9 no
  // modelo local e 7/9 no Haiku). Aspas já estão no texto e não custam nada ao
  // modelo. O preço é errar em diálogo ambíguo — e aí cai na voz do narrador,
  // que é o comportamento de hoje.
  let ELENCO = [];          // nomes conhecidos (NPCs da cena + personagens)
  let VOZES_PIPER = [];     // catálogo do servidor (/health)
  let ULTIMO_NOME = null;   // quem falou por último, p/ "Fulano range os dentes. «...»"
  let CLIMA = 'normal';
  let VOZ_SERVIDOR = '';    // voz padrão anunciada pelo /health do servidor

  // Só zera a memória de "quem falou por último" quando o elenco MUDA de fato.
  // O mp.js chama isto a cada renderGame — zerar sempre apagaria o contexto que
  // faz «Sim.» solto continuar na voz de quem estava falando.
  function setElenco(nomes){
    const novo = (nomes || []).filter(n => n && n.length > 2);
    if (novo.join('|') === ELENCO.join('|')) return;
    ELENCO = novo; ULTIMO_NOME = null;
  }
  function setVozesPiper(l, padraoServidor){
    VOZES_PIPER = Array.isArray(l) ? l : [];
    if (padraoServidor) VOZ_SERVIDOR = padraoServidor;
  }
  // Qual voz é, de fato, a do narrador. Sem preferência salva vale a padrão do
  // servidor — senão ela fica NO SORTEIO dos personagens e um deles acaba
  // falando exatamente igual ao narrador (aconteceu: Korr saiu em faber).
  function vozNarradorEfetiva(){ return vozNarrador() || VOZ_SERVIDOR || ''; }

  // Busca o catálogo sozinho, uma vez por endereço. Antes dependia do Mestre
  // clicar em "Testar conexão" — e os OUTROS jogadores nunca clicam nisso, então
  // para eles o elenco inteiro saía na voz do narrador.
  let catalogoDe = null;
  function garantirCatalogo(){
    const p = partes();
    if (!p || catalogoDe === p.base) return;
    catalogoDe = p.base;
    fetch(p.base + '/health')
      .then(r => r.ok ? r.json() : null)
      .then(j => { if (j && j.voices) setVozesPiper(j.voices, j.voice); })
      .catch(() => { catalogoDe = null; });   // deu ruim: tenta de novo na próxima
  }
  function setClima(c){ CLIMA = PROSODIA[c] ? c : 'normal'; }
  function clima(){ return CLIMA; }
  function vozesPiper(){ return VOZES_PIPER.slice(); }
  function vozNarrador(){ return get(LS_VOZ_NARR, ''); }        // '' = a padrão do servidor
  function setVozNarrador(v){ set(LS_VOZ_NARR, v || ''); }

  // Piper não tem emoção; tem ritmo, variação e pausa. É o teto do que dá.
  const PROSODIA = {
    normal:  { ls: 1.00, nw: 0.90, ss: 0.25 },
    combate: { ls: 0.88, nw: 0.95, ss: 0.10 },   // mais seco e rápido
    solene:  { ls: 1.12, nw: 0.75, ss: 0.40 }    // mais lento e grave
  };

  // Voz do personagem. Usa a POSIÇÃO dele no elenco, não o hash do nome: com só
  // 3 vozes fora a do narrador, o hash colide muito — medido, Sabast e Korr
  // caíam na mesma voz, e dois personagens idênticos na mesma cena derrotam o
  // propósito. Por posição, quem está na cena junto sai sempre diferente
  // enquanto houver voz sobrando. Fora do elenco, cai no hash.
  function vozDe(nome){
    const narr = vozNarradorEfetiva();
    const pool = VOZES_PIPER.filter(v => v !== narr);
    if (!nome || !pool.length) return narr;
    const i = ELENCO.indexOf(nome);
    if (i >= 0) return pool[i % pool.length];
    let h = 0;
    for (let k = 0; k < nome.length; k++) h = (h * 31 + nome.charCodeAt(k)) >>> 0;
    return pool[h % pool.length];
  }

  const ASPAS_ABRE = '"“«‘';
  const ASPAS_FECHA = '"”»’';
  const RE_TRECHO = new RegExp(`[${ASPAS_ABRE}]([^${ASPAS_FECHA}]+)[${ASPAS_FECHA}]`, 'g');
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function nomeNaFrase(f){
    for (const n of ELENCO){
      try { if (new RegExp(`\\b${escRe(n)}\\b`, 'i').test(f)) return n; } catch(e){}
    }
    return null;
  }

  // Quebra a frase em narração (fora das aspas) e fala (dentro), cada uma com
  // sua voz. Pedaço muito curto não vira áudio próprio — viraria uma requisição
  // por sílaba e a emenda ficaria picotada.
  const MIN_TRECHO = 12;
  function trechosComVoz(frase){
    const achado = nomeNaFrase(frase);
    if (achado) ULTIMO_NOME = achado;
    const narr = vozNarradorEfetiva();

    const partes = [];
    let i = 0, m;
    RE_TRECHO.lastIndex = 0;
    while ((m = RE_TRECHO.exec(frase))){
      const antes = frase.slice(i, m.index).trim();
      if (antes) partes.push({ txt: antes, fala: false });
      const dentro = m[1].trim();
      if (dentro) partes.push({ txt: dentro, fala: true });
      i = RE_TRECHO.lastIndex;
    }
    const resto = frase.slice(i).trim();
    if (resto) partes.push({ txt: resto, fala: false });

    const temFala = partes.some(p => p.fala);
    // Sem aspas, ou com algum pedaço curto demais pra virar áudio próprio:
    // vai tudo numa voz só. E aí a voz é a do NARRADOR, a menos que a frase
    // seja majoritariamente fala — senão um "«Fujam!»" no meio faz a narração
    // inteira sair na voz do personagem, que foi o que aconteceu no teste.
    if (!temFala || partes.some(p => p.txt.length < MIN_TRECHO)){
      const nFala = partes.filter(p => p.fala).reduce((s,p) => s + p.txt.length, 0);
      const predomina = temFala && nFala >= 0.6 * frase.length;
      const quem = predomina ? (achado || ULTIMO_NOME) : null;
      return [{ txt: frase, voz: quem ? vozDe(quem) : narr }];
    }
    const quem = achado || ULTIMO_NOME;
    return partes.map(p => ({ txt: p.txt, voz: (p.fala && quem) ? vozDe(quem) : narr }));
  }

  // ---------------- fila de reprodução ----------------
  let FILA = [], tocando = false, audioAtual = null, seq = 0;

  function enfileirar(frase){
    if (!frase) return;
    const pros = PROSODIA[CLIMA] || PROSODIA.normal;
    for (const t of trechosComVoz(frase)) FILA.push({ texto: t.txt, voz: t.voz, pros, seq });
    if (!tocando) proxima();
  }

  function proxima(){
    const item = FILA.shift();
    if (!item){ tocando = false; audioAtual = null; return; }
    if (item.seq !== seq){ return proxima(); }        // narração antiga: descarta
    tocando = true;
    const m = motor();
    if (m === 'piper')          tocarPiper(item);
    else if (m === 'navegador') tocarNavegador(item.texto);
    else { tocando = false; FILA = []; }
  }

  function urlDaFala(item){
    const p = partes(); if (!p) return null;
    const pr = item.pros || PROSODIA.normal;
    let u = `${p.base}/speak?k=${encodeURIComponent(p.token)}&text=${encodeURIComponent(item.texto)}`
          + `&ls=${pr.ls}&nw=${pr.nw}&ss=${pr.ss}`;
    if (item.voz) u += `&v=${encodeURIComponent(item.voz)}`;   // vazia = padrão do servidor
    return u;
  }

  function tocarPiper(item){
    const texto = item.texto;
    const url = urlDaFala(item);
    if (!url) return degradar(texto);
    const a = new Audio(url);
    a.preload = 'auto';
    a.playbackRate = rate();
    audioAtual = a;
    let caiu = false;
    const seguir = () => { if (caiu) return; caiu = true; audioAtual = null; proxima(); };
    a.onended = seguir;
    a.onerror = () => {
      if (caiu) return; caiu = true; audioAtual = null;
      // Piper fora do ar no meio da mesa: não trava nem cala a partida,
      // continua pelo navegador.
      degradar(texto);
    };
    // Pré-carrega a próxima enquanto esta toca — o Piper sintetiza em paralelo
    // e a emenda entre frases fica sem buraco.
    if (FILA.length && FILA[0].seq === seq){
      const u2 = urlDaFala(FILA[0]);
      if (u2){ const pre = new Audio(); pre.preload = 'auto'; pre.src = u2; }
    }
    const pr = a.play();
    if (pr && pr.catch) pr.catch(() => {
      // autoplay bloqueado (iOS antes do primeiro toque) — cala a boca em vez
      // de empilhar erro no console a cada frase
      if (caiu) return; caiu = true; audioAtual = null; FILA = []; tocando = false;
    });
  }

  function tocarNavegador(texto){
    if (!temWebSpeech){ tocando = false; FILA = []; return; }
    const u = new SpeechSynthesisUtterance(texto);
    const vid = vozNav();
    if (vid){
      const v = (window.speechSynthesis.getVoices() || []).find(x => x.voiceURI === vid);
      if (v){ u.voice = v; u.lang = v.lang; }
    }
    if (!u.lang) u.lang = 'pt-BR';
    u.rate = rate();
    let caiu = false;
    const seguir = () => { if (caiu) return; caiu = true; proxima(); };
    u.onend = seguir; u.onerror = seguir;
    try { window.speechSynthesis.speak(u); } catch(e){ seguir(); }
  }

  // Piper falhou nesta frase: fala pelo navegador e segue a fila.
  function degradar(texto){
    if (temWebSpeech) tocarNavegador(texto);
    else proxima();
  }

  // ---------------- API ----------------
  let consumidos = 0;        // chars da narração atual já enfileirados
  let ultimoAcumulado = '';  // último texto recebido por alimentar()

  // Nova narração começando: invalida o que ainda estava na fila da anterior.
  function comecar(){
    seq++; FILA = []; consumidos = 0; ultimoAcumulado = '';
    garantirCatalogo();          // sem catálogo, todo personagem sai na voz do narrador
    pararAudio();
  }

  // Streaming: recebe o texto ACUMULADO e enfileira só as frases novas que já
  // fecharam. É isto que faz a voz começar antes de o modelo terminar.
  function alimentar(textoAcumulado){
    if (motor() === 'off') return;
    ultimoAcumulado = textoAcumulado || '';
    const s = limpar(ultimoAcumulado, false);
    if (s.length < consumidos) consumidos = 0;     // texto encolheu: recomeça
    const resto = s.slice(consumidos);
    if (!resto) return;
    const { prontas, usados } = cortar(resto, false);
    if (!prontas.length) return;
    consumidos += usados;
    prontas.forEach(enfileirar);
  }

  // Fim da narração (ou fala que chegou pronta, sem streaming): enfileira o
  // que sobrou, inclusive o rabo sem pontuação final.
  function falar(textoCompleto){
    if (motor() === 'off') return;
    const s = limpar(textoCompleto || '', true);
    if (s.length < consumidos) consumidos = 0;
    const resto = s.slice(consumidos);
    if (!resto) return;
    const { prontas, usados } = cortar(resto, true);
    if (!prontas.length) return;
    consumidos += usados;
    prontas.forEach(enfileirar);
  }

  // Fecha a narração que veio por streaming, usando o ÚLTIMO texto alimentado.
  //
  // Existe em vez de simplesmente chamar falar(respostaFinal) porque a resposta
  // final não é idêntica ao que foi transmitido: o mpFixCombatStart reescreve o
  // texto (tira [ROLL:ataque], acrescenta [COMBAT_START:…] e colapsa espaços).
  // Se essa diferença cair ANTES do ponto já falado, o contador desalinha e a
  // narração se repete — o mesmo bug que o `*` de itálico causava.
  // O `reserva` cobre o caminho da NUVEM: a Anthropic ignora o onToken, então
  // nada foi alimentado e a fala inteira chega de uma vez só no fim.
  function finalizar(reserva){
    if (motor() === 'off') return;
    if (ultimoAcumulado) falar(ultimoAcumulado);
    else if (reserva){ comecar(); falar(reserva); }
  }

  // Fala avulsa, fora do fluxo da narração (teste do painel, por exemplo).
  function falarAgora(texto){
    comecar();
    falar(texto);
  }

  function pararAudio(){
    if (audioAtual){ try { audioAtual.pause(); } catch(e){} audioAtual = null; }
    if (temWebSpeech){ try { window.speechSynthesis.cancel(); } catch(e){} }
  }
  function parar(){ seq++; FILA = []; tocando = false; consumidos = 0; pararAudio(); }

  // iOS/Chrome só tocam áudio depois de um toque do usuário. O botão 🔊 é esse
  // toque — aproveitamos ele pra "destravar" os dois motores de uma vez.
  function destravar(){
    try {
      const a = new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQAAAAA=');
      a.volume = 0; const p = a.play(); if (p && p.catch) p.catch(()=>{});
    } catch(e){}
    if (temWebSpeech){
      try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; window.speechSynthesis.speak(u); } catch(e){}
    }
  }

  // ---------------- diagnóstico (painel do Mestre) ----------------
  async function saude(url){
    const alvo = (url || '').trim() || endereco();
    if (!alvo) return { ok:false, error:'sem endereço' };
    let base, token;
    try { const u = new URL(alvo); base = u.origin + u.pathname.replace(/\/+$/, ''); token = u.searchParams.get('k') || ''; }
    catch(e){ return { ok:false, error:'URL inválida' }; }
    try {
      const r = await fetch(base + '/health');
      if (!r.ok) return { ok:false, error:`HTTP ${r.status}` };
      const j = await r.json();
      // /health não exige token; então testa uma fala curta pra validar o token
      const t = await fetch(`${base}/speak?k=${encodeURIComponent(token)}&text=teste`);
      if (t.status === 403) return { ok:false, error:'token inválido (falta o ?k=… na URL?)' };
      if (!t.ok) return { ok:false, error:`síntese HTTP ${t.status}` };
      // `voices` é o catálogo — sem ele o elenco inteiro sai na voz do narrador.
      // Já foi esquecido aqui uma vez e o sintoma foi "a voz não muda".
      setVozesPiper(j.voices || [], j.voice);
      return { ok:true, engine:j.engine, voice:j.voice, format:j.format, voices:j.voices || [] };
    } catch(e){
      return { ok:false, error:`não respondeu (${e.message})` };
    }
  }

  function vozesNavegador(){
    if (!temWebSpeech) return [];
    return (window.speechSynthesis.getVoices() || []).filter(v => /^pt/i.test(v.lang || ''));
  }

  return {
    ligado, setLigado, motorPref, setMotorPref, motor,
    rate, setRate, vozNav, setVozNav, vozesNavegador,
    setEnderecoSala, enderecoSala, urlLocal, setUrlLocal, endereco,
    comecar, alimentar, falar, finalizar, falarAgora, parar, destravar, saude,
    sanitize, limpar, cortar, temWebSpeech, MIN_FRASE,
    // elenco / vozes por personagem / prosódia
    setElenco, setVozesPiper, vozesPiper, setClima, clima,
    vozNarrador, setVozNarrador, vozNarradorEfetiva, vozDe, trechosComVoz, PROSODIA
  };
})();

// deixa o Node testar as funções puras (cortar/sanitize) sem navegador
if (typeof module !== 'undefined' && module.exports) module.exports = TTS;
