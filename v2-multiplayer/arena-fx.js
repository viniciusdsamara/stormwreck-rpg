// ====================================================================
//  arena-fx.js — ARENA VIVA: camada ambiental animada do mapa tático (V2).
//
//  O QUÊ: cada cena ganha um punhado de efeitos de clima — espuma e respingos
//  na praia, fungos pulsando e poça ondulando na caverna, brasas subindo na
//  tumba, sigilo de Orcus e poeira no naufrágio, estrelas e luar no
//  observatório — mais o realce pulsante dos tiles de hazard. Tudo é SVG +
//  CSS keyframes usando SÓ transform/opacity: zero JS por frame, zero rede,
//  zero estado compartilhado.
//
//  CONTRATO COM O mp.js (quem chama, quando):
//  - renderTactical() reconstrói o SVG INTEIRO por innerHTML a cada render;
//    depois de fxPlay(st) ele chama ARENA.decorar(svgEl, st.sceneId, st).
//  - decorar() insere a <g class="arn-layer"> entre a grade (g.tac-grid) e a
//    névoa — a névoa COBRE a camada de propósito: fungo/hazard brilhando
//    através da névoa vazaria posição de área não explorada.
//    pointer-events:none — cliques em tiles/tokens atravessam a camada.
//  - Como o SVG morre a cada render, o markup vem pronto do ARN_CACHE
//    (string determinística: seeds mulberry32 FIXAS por mapa) e TODA animação
//    em loop leva animation-delay NEGATIVO fixo (fração do período): o ciclo
//    "continua" de onde estaria em vez de recomeçar do zero a cada rebuild.
//  - Nenhuma dependência dura do mp.js: TAC_CELL e TACTICAL_MAPS_RAW são
//    lidos em runtime com guards (este script carrega ANTES do mp.js).
//    Sem eles, o arquivo degrada pra "nada" — nunca quebra o render.
//  - window.ARENA._build é exposto SÓ pra teste em Node (script de
//    verificação sem browser); produção usa apenas ARENA.decorar.
// ====================================================================
(function(){
  'use strict';

  const ARN_NS = 'http://www.w3.org/2000/svg';

  // Orçamento de performance (§C2 da spec): máximo de nós ANIMADOS por mapa.
  // Contagem real por receita (documentada no topo de cada uma): praia 9,
  // cavernas 8, sharruth 9, naufragio 8, observatorio 12 — teto da spec: 14.
  // A constante fica em 16 de propósito: é o limite DURO, com folga — se uma
  // receita futura estourar, o build() avisa no console em vez de deixar o
  // mobile degradar em silêncio.
  const ARN_MAX_ANIM = 16;

  // Classes que carregam animação. 1 elemento com uma delas = 1 nó animado.
  // Os <rect> dentro de .arn-hazard NÃO contam: a animação é do grupo.
  const ARN_ANIMADAS = ['arn-hazard','arn-foam','arn-splash','arn-fung','arn-ripple',
                        'arn-ember','arn-sigil','arn-dust','arn-star','arn-beam','arn-altar'];

  const ARN_CACHE = {};   // mapId → string SVG pronta (determinística)

  function arnReduce(){ return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }

  // TAC_CELL vem do mp.js (48px por casa no viewBox); guard porque este
  // arquivo carrega antes dele e não pode depender da ordem.
  function arnCell(){ return (typeof TAC_CELL !== 'undefined') ? TAC_CELL : 48; }

  // mulberry32 — PRNG determinístico barato. Seed fixa por mapa = mesmo
  // desenho em todo cliente e em todo render (pré-requisito do ARN_CACHE).
  function arnRand(seed){ return function(){ seed|=0; seed=(seed+0x6D2B79F5)|0;
    let t=Math.imul(seed^(seed>>>15),1|seed); t=(t+Math.imul(t^(t>>>7),61|t))^t;
    return ((t^(t>>>14))>>>0)/4294967296; }; }

  // Tiles-fonte (raw) de um dado type — a fonte da verdade é o legend do
  // mapa em TACTICAL_MAPS_RAW; nada de coordenada de hazard copiada à mão.
  function arnCells(mapId, types){
    const m=(typeof TACTICAL_MAPS_RAW!=='undefined') && TACTICAL_MAPS_RAW[mapId]; const out=[];
    if(!m) return out;
    for(let y=0;y<m.h;y++){ const row=[...m.cells[y]];
      for(let x=0;x<m.w;x++){ const lg=m.legend[row[x]]; if(lg && types.includes(lg.type)) out.push([x,y]); } }
    return out;
  }

  // Coordenadas: tile-fonte (x,y) vira bloco 2×2 (TAC_SCALE=2) →
  // centro em px = (v*2+1)*CELL. A fórmula vale pra x E pra y.
  function arnCx(v){ return (v*2+1)*arnCell(); }
  function arnRect(x,y,cls,fill){ const C=arnCell();
    return `<rect x="${x*2*C}" y="${y*2*C}" width="${2*C}" height="${2*C}" fill="${fill}" class="${cls||''}"/>`; }
  // Números curtos e estáveis no markup (2 casas): determinismo + string menor.
  function arnN(v){ return String(Math.round(v*100)/100); }

  // Agrupa células por vizinhança Chebyshev ≤ 1. A ordem de varredura
  // row-major do arnCells torna o resultado determinístico. Usado pelos
  // fungos da caverna — derivar do legend em vez de copiar coordenadas.
  function arnClusters(cells){
    const grupos=[];
    for(const c of cells){
      const perto=grupos.filter(g=>g.some(p=>Math.max(Math.abs(p[0]-c[0]),Math.abs(p[1]-c[1]))<=1));
      if(!perto.length){ grupos.push([c]); continue; }
      perto[0].push(c);
      for(let i=1;i<perto.length;i++){            // c pode unir dois grupos num só
        perto[0].push(...perto[i]);
        grupos.splice(grupos.indexOf(perto[i]),1);
      }
    }
    return grupos;
  }

  // ---------------- PRAIA — 6 espuma + 3 respingos = 9 nós animados ----------------
  // (sem hazard: mar e penhasco são só impassáveis, não ferem — §B1 da spec)
  function buildPraia(C){
    let s='';
    // Espuma na linha de surf (y=2 no raw). Os x são FIXADOS pela spec
    // ({1,3,6,8,10,11}): pulam 4–5, onde está o casco do Próspero (tiles P).
    // y = topo da linha de surf + 6px, pra espuma "lamber" a borda da areia.
    // Delays −0..−3.0s = período 3.6s repartido → as strips nunca sobem juntas.
    const fx=[1,3,6,8,10,11], fdel=[0,0.6,1.2,1.8,2.4,3.0];
    for(let i=0;i<fx.length;i++){
      s+=`<rect class="arn-foam" x="${fx[i]*2*C}" y="${4*C+6}" width="${arnN(2*C*1.4)}" height="6" rx="3"`+
         ` fill="#dfe8ec" style="animation-delay:-${fdel[i]}s"/>`;
    }
    // Respingo ocasional: 3 grupos em x={2,7,10} (fixados pela spec), 2 gotas
    // cada; animação no GRUPO = 1 nó animado por respingo. Delays −0/−2.3/−4.6
    // ≈ período 7s dividido em 3. Offsets das gotas (−5/+6px, +4/+7px):
    // escolha nossa — assimétrico de propósito, par alinhado parecia "olhos".
    const sx=[2,7,10], sdel=[0,2.3,4.6];
    for(let i=0;i<sx.length;i++){
      const cx=arnCx(sx[i]), y=4*C;               // y px = 2*2*C (topo do surf)
      s+=`<g class="arn-splash" style="animation-delay:-${sdel[i]}s">`+
         `<circle cx="${cx-5}" cy="${y+4}" r="2.5" fill="#eef4f6"/>`+
         `<circle cx="${cx+6}" cy="${y+7}" r="2.5" fill="#eef4f6"/></g>`;
    }
    return s;
  }

  // ------------- CAVERNAS — 5 fungos + 3 anéis de poça = 8 nós animados -------------
  // (sem hazard — §B1 da spec)
  function buildCavernas(C){
    let s='';
    // Fungos: tiles type 'fungus' derivados do legend e agrupados por
    // vizinhança (Chebyshev ≤ 1) — nos dados atuais dá exatamente os 5
    // aglomerados que a spec pede. Animação no GRUPO (halo + núcleo = 1 nó).
    // Delays −0..−3.2s = período 4s repartido em 5 fases.
    const cls=arnClusters(arnCells('cavernas',['fungus']));
    const fdel=[0,0.8,1.6,2.4,3.2];
    for(let i=0;i<cls.length;i++){
      const g=cls[i];
      let cx=0, cy=0;                              // centro = média dos centros px
      for(const t of g){ cx+=arnCx(t[0]); cy+=arnCx(t[1]); }
      cx/=g.length; cy/=g.length;
      s+=`<g class="arn-fung" style="animation-delay:-${fdel[i%fdel.length]}s">`+
         `<circle cx="${arnN(cx)}" cy="${arnN(cy)}" r="${arnN(0.85*2*C)}" fill="rgba(69,214,184,.16)"/>`+
         `<circle cx="${arnN(cx)}" cy="${arnN(cy)}" r="9" fill="rgba(69,214,184,.5)"/></g>`;
    }
    // Ondulação da poça grande (raw x4..8, y1..4): 2 anéis. Centros nos tiles
    // (6,2) e (7,3) — escolha nossa dentro da poça ('~' e 'o' reais no mapa),
    // deslocados entre si pra que os anéis não nasçam concêntricos.
    s+=`<circle class="arn-ripple" cx="${13*C}" cy="${5*C}" r="12" fill="none" stroke="#7fd4c8"`+
       ` stroke-width="1.5" style="animation-delay:-0s"/>`;
    s+=`<circle class="arn-ripple" cx="${15*C}" cy="${7*C}" r="12" fill="none" stroke="#7fd4c8"`+
       ` stroke-width="1.5" style="animation-delay:-1.8s"/>`;
    // Poça pequena (tile (6,6) — meio da fileira '~' de y=6): 1 anel mais
    // lento (4.5s). Delay −2.2s ≈ meia volta, fora de fase com a poça grande.
    s+=`<circle class="arn-ripple" cx="${13*C}" cy="${13*C}" r="12" fill="none" stroke="#7fd4c8"`+
       ` stroke-width="1.5" style="animation-duration:4.5s;animation-delay:-2.2s"/>`;
    return s;
  }

  // ------------- SHARRUTH — 1 hazard (grupo) + 8 brasas = 9 nós animados -------------
  function buildSharruth(C){
    let s='';
    const lava=arnCells('sharruth',['lava_fissure']);    // 12 tiles no raw atual
    if(lava.length){
      // Hazard: 1 rect por tile de lava, animação só no GRUPO (1 nó animado).
      // Delay −1.4s = metade do período de 2.8s — fase estável entre rebuilds.
      s+='<g class="arn-hazard" style="animation-delay:-1.4s">'+
         lava.map(t=>arnRect(t[0],t[1],'','rgba(255,90,40,.16)')).join('')+'</g>';
      // Brasas: 8 sobre as fendas. Com 12 tiles e 8 brasas, pegamos os índices
      // floor(i*n/8) → espalha pelas três fendas em vez de encher só a
      // primeira. Jitter ±20px e fase (delay = fração do período) via
      // arnRand(53) — 53 é o seed do bg deste mapa; reuso proposital (1 seed
      // fixa por mapa, fácil de achar). Metade das brasas deriva à esquerda
      // (classe 'l'), durações 2.6/3.0/3.4s alternadas pra quebrar o compasso.
      const rng=arnRand(53), durs=[2.6,3.0,3.4];
      for(let i=0;i<8;i++){
        const t=lava[Math.floor(i*lava.length/8)];
        const jx=(rng()*2-1)*20, jy=(rng()*2-1)*20;
        const dur=durs[i%3], del=rng()*dur;
        s+=`<circle class="arn-ember${i%2?' l':''}" cx="${arnN(arnCx(t[0])+jx)}" cy="${arnN(arnCx(t[1])+jy)}"`+
           ` r="2.5" fill="#ff7a2e" style="animation-duration:${dur}s;animation-delay:-${arnN(del)}s"/>`;
      }
    }
    return s;
  }

  // ---------- NAUFRAGIO — 1 hazard + 1 sigilo + 6 poeira = 8 nós animados ----------
  function buildNaufragio(C){
    let s='';
    // Hazard: fenda do porão + sigilo (os dois têm hazard:true no legend).
    const haz=arnCells('naufragio',['hold_gap','orcus_sigil']);
    if(haz.length){
      s+='<g class="arn-hazard" style="animation-delay:-1.4s">'+
         haz.map(t=>arnRect(t[0],t[1],'','rgba(196,72,90,.14)')).join('')+'</g>';
    }
    // Sigilo de Orcus: posição derivada do legend (tile 'O'; hoje (10,1)).
    // Animação no GRUPO (anel + miolo = 1 nó). Delay −1.3s = meio período.
    const sg=arnCells('naufragio',['orcus_sigil'])[0];
    if(sg){
      const cx=arnCx(sg[0]), cy=arnCx(sg[1]);
      s+=`<g class="arn-sigil" style="animation-delay:-1.3s">`+
         `<circle cx="${cx}" cy="${cy}" r="34" fill="none" stroke="#ff3b4e" stroke-width="2"/>`+
         `<circle cx="${cx}" cy="${cy}" r="22" fill="rgba(255,59,78,.18)"/></g>`;
    }
    // Poeira: 6 motas à deriva sobre o convés central (retângulo raw x2..8,
    // y2..5, fixado pela spec → px [4C,18C]×[4C,12C]). Posição, período
    // (7–9s) e fase via arnRand(38) (seed do bg deste mapa).
    const rng=arnRand(38);
    for(let i=0;i<6;i++){
      const px=4*C+rng()*14*C, py=4*C+rng()*8*C;   // 7×4 tiles → 14C×8C px
      const dur=7+rng()*2, del=rng()*dur;
      s+=`<circle class="arn-dust" cx="${arnN(px)}" cy="${arnN(py)}" r="1.8" fill="#cbb98f"`+
         ` style="animation-duration:${arnN(dur)}s;animation-delay:-${arnN(del)}s"/>`;
    }
    return s;
  }

  // ------ OBSERVATORIO — 1 hazard + 8 estrelas + 2 feixes + 1 altar = 12 nós ------
  function buildObservatorio(C){
    let s='';
    const sky=arnCells('observatorio',['sky_edge']); // 9 tiles: abertura (y0) + beiradas (x0/x12)
    if(sky.length){
      s+='<g class="arn-hazard" style="animation-delay:-1.4s">'+
         sky.map(t=>arnRect(t[0],t[1],'','rgba(159,208,255,.12)')).join('')+'</g>';
      // Estrelas: 8 sobre os 9 tiles de céu — floor(i*9/8) dá os 8 primeiros
      // na varredura (sobra o (12,5); sem prejuízo, a beirada direita ainda
      // ganha estrela do (12,4)). Jitter ±14px, período 2.2–3.8s e fase via
      // arnRand(96) (seed do bg deste mapa).
      const rng=arnRand(96);
      for(let i=0;i<8;i++){
        const t=sky[Math.floor(i*sky.length/8)];
        const jx=(rng()*2-1)*14, jy=(rng()*2-1)*14;
        const dur=2.2+rng()*1.6, del=rng()*dur;
        s+=`<circle class="arn-star" cx="${arnN(arnCx(t[0])+jx)}" cy="${arnN(arnCx(t[1])+jy)}" r="1.6"`+
           ` fill="#dfe8ff" style="animation-duration:${arnN(dur)}s;animation-delay:-${arnN(del)}s"/>`;
      }
    }
    // Feixes de luar: 2 trapézios da abertura do teto (tiles 5..7 de y0 →
    // topo em px x∈[10C,16C]) até o piso (linhas raw 4–7 → px y∈[8C,16C]).
    // A spec fixa origem e destino, não os vértices; geometria escolhida por
    // nós: feixe A cai inclinado à ESQUERDA até y=13C, feixe B à DIREITA até
    // y=10C — comprimentos e ângulos diferentes pra não parecer espelho.
    // Delays 0/−3.5s = meio período de 7s entre um e outro.
    s+=`<polygon class="arn-beam" fill="#bcd4ff" style="animation-delay:-0s" points="`+
       `${10*C},0 ${12*C},0 ${arnN(8.6*C)},${13*C} ${arnN(6.2*C)},${13*C}"/>`;
    s+=`<polygon class="arn-beam" fill="#bcd4ff" style="animation-delay:-3.5s" points="`+
       `${arnN(13.6*C)},0 ${arnN(15.6*C)},0 ${19*C},${10*C} ${arnN(16.6*C)},${10*C}"/>`;
    // Altar: posição derivada do legend (tile 'A'; hoje (6,6)). Brilho
    // dourado respirando. Delay −2s = meio período de 4s.
    const alt=arnCells('observatorio',['altar'])[0];
    if(alt){
      s+=`<circle class="arn-altar" cx="${arnCx(alt[0])}" cy="${arnCx(alt[1])}" r="30"`+
         ` fill="rgba(217,196,138,.18)" style="animation-delay:-2s"/>`;
    }
    return s;
  }

  // Monta (uma única vez por mapa — o resultado entra no ARN_CACHE) a string
  // SVG da camada ambiental. mapId desconhecido → '' (cena sem receita).
  function build(mapId){
    const C=arnCell();
    let html='';
    if(mapId==='praia')             html=buildPraia(C);
    else if(mapId==='cavernas')     html=buildCavernas(C);
    else if(mapId==='sharruth')     html=buildSharruth(C);
    else if(mapId==='naufragio')    html=buildNaufragio(C);
    else if(mapId==='observatorio') html=buildObservatorio(C);
    else return '';
    // Guarda do orçamento (§C2): conta os nós animados no markup gerado.
    // Roda uma vez por mapa (cacheado). Estourar isto = bug de receita.
    if(html){
      const n=(html.match(/class="[^"]*"/g)||[])
        .filter(c=>ARN_ANIMADAS.some(a=>c.indexOf(a)>=0)).length;
      if(n>ARN_MAX_ANIM && typeof console!=='undefined')
        console.warn('[arena-fx] '+mapId+': '+n+' nós animados > ARN_MAX_ANIM='+ARN_MAX_ANIM);
    }
    return html;
  }

  // Ponto de entrada — chamado pelo mp.js a cada renderTactical, depois de
  // fxPlay. `st` fica na assinatura por contrato (efeitos futuros dependentes
  // de estado, ex.: hazard mais forte em rodada avançada); hoje não é usado.
  function decorar(svgEl, mapId, st){
    if(!svgEl || arnReduce()) return;                    // reduced-motion: nem insere
    if(svgEl.querySelector('g.arn-layer')) return;       // idempotente no MESMO svg
    const html = ARN_CACHE[mapId] || (ARN_CACHE[mapId] = build(mapId));
    if(!html) return;
    const layer=document.createElementNS(ARN_NS,'g');
    layer.setAttribute('class','arn-layer');
    layer.setAttribute('pointer-events','none');
    layer.innerHTML=html;
    // DEPOIS da grade, ANTES da névoa (a névoa precisa cobrir os efeitos).
    const grid=svgEl.querySelector('g.tac-grid');
    if(grid && grid.nextSibling) svgEl.insertBefore(layer, grid.nextSibling);
    else svgEl.insertBefore(layer, svgEl.lastElementChild);
    return layer;
  }

  window.ARENA = { decorar, _build: build };   // _build: só pra teste em Node

  // ---- CSS da camada (§B1–B6 + reduced-motion §C1) ----
  // Injetado pelo próprio arquivo num <style id="arn-style"> — o <style> do
  // index.html não é tocado. O bloco de prefers-reduced-motion é cinto e
  // suspensório: decorar() já nem insere a camada, mas se a preferência mudar
  // no meio da sessão o CSS congela o que já estiver na tela.
  (function(){
    if(typeof document==='undefined' || document.getElementById('arn-style')) return;
    const s=document.createElement('style'); s.id='arn-style';
    s.textContent = `
/* arena-fx — hazards pulsando (animação no grupo, 1 nó por mapa) */
.arn-hazard{ animation:arnHaz 2.8s ease-in-out infinite alternate; }
@keyframes arnHaz{ from{opacity:.35;} to{opacity:.85;} }
/* praia — espuma na linha de surf + respingo ocasional */
.arn-foam{ animation:arnFoam 3.6s ease-in-out infinite alternate; }
@keyframes arnFoam{ from{opacity:.12; transform:translateY(0);} to{opacity:.45; transform:translateY(3px);} }
.arn-splash{ opacity:0; animation:arnSplash 7s cubic-bezier(.2,.7,.3,1) infinite; }
@keyframes arnSplash{ 0%,88%,100%{opacity:0; transform:translateY(0);}
  90%{opacity:.8; transform:translateY(-4px);} 96%{opacity:.4; transform:translateY(-11px);} }
/* cavernas — fungos pulsando + ondulação da poça */
.arn-fung{ animation:arnFung 4s ease-in-out infinite alternate; }
@keyframes arnFung{ from{opacity:.35;} to{opacity:1;} }
.arn-ripple{ opacity:0; transform-box:fill-box; transform-origin:center; animation:arnRipple 3.6s ease-out infinite; }
@keyframes arnRipple{ 0%{opacity:.35; transform:scale(.35);} 70%{opacity:.12;} 100%{opacity:0; transform:scale(1);} }
/* sharruth — brasas subindo (metade deriva à esquerda, classe l) */
.arn-ember{ opacity:0; animation:arnEmber 3s linear infinite; }
.arn-ember.l{ animation-name:arnEmberL; }
@keyframes arnEmber{ 0%{opacity:0; transform:translate(0,0);} 12%{opacity:.9;}
  80%{opacity:.35;} 100%{opacity:0; transform:translate(8px,-60px);} }
@keyframes arnEmberL{ 0%{opacity:0; transform:translate(0,0);} 12%{opacity:.9;}
  80%{opacity:.35;} 100%{opacity:0; transform:translate(-8px,-60px);} }
/* naufragio — sigilo de Orcus + poeira à deriva */
.arn-sigil{ transform-box:fill-box; transform-origin:center; animation:arnSigil 2.6s ease-in-out infinite alternate; }
@keyframes arnSigil{ from{opacity:.35; transform:scale(1);} to{opacity:.9; transform:scale(1.12);} }
.arn-dust{ opacity:0; animation:arnDust 8s linear infinite; }
@keyframes arnDust{ 0%{opacity:0; transform:translate(0,0);} 15%{opacity:.35;}
  85%{opacity:.15;} 100%{opacity:0; transform:translate(18px,-10px);} }
/* observatorio — estrelas + feixes de luar + brilho do altar */
.arn-star{ animation:arnStar 3s ease-in-out infinite alternate; }
@keyframes arnStar{ from{opacity:.15;} to{opacity:.9;} }
.arn-beam{ animation:arnBeam 7s ease-in-out infinite alternate; }
@keyframes arnBeam{ from{opacity:.04;} to{opacity:.10;} }
.arn-altar{ animation:arnAltar 4s ease-in-out infinite alternate; }
@keyframes arnAltar{ from{opacity:.35;} to{opacity:.8;} }
/* reduced-motion: congela SÓ as classes arn- (lista do index.html é explícita
   e não é nossa pra editar — §C1) */
@media (prefers-reduced-motion: reduce){
  .arn-layer *{ animation:none !important; }
}`;
    (document.head||document.documentElement).appendChild(s);
  })();
})();
