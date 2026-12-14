// ════════════════════════════════════════════════════════════════
//  Navidad JMPERFORMANCE (sitio web y app)
//  · Nieve cayendo en toda la pantalla (no estorba: no se puede tocar).
//  · Papá Noel se asoma por un costado cada cierto tiempo, saluda con regalos y se va.
//  · Cada 15 segundos pasa volando el trineo con el reno por la parte de arriba.
//  Dibujos propios (SVG), sin imágenes de internet.
//  Activo del 1 de diciembre al 6 de enero; se apaga solo.
//  "Reducir movimiento" del celular: sin nieve ni animaciones.
//  Apagar en un equipo: ?sin-navidad · volver a activar o forzar: ?con-navidad
// ════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  const q = location.search;
  try {
    if (/[?&]sin-navidad\b/.test(q)) localStorage.setItem('jmp_navidad', 'off');
    if (/[?&]con-navidad\b/.test(q)) localStorage.removeItem('jmp_navidad');
    if (localStorage.getItem('jmp_navidad') === 'off') return;
  } catch (_) {}
  const now = new Date(), M = now.getMonth() + 1, D = now.getDate();
  const forced = /[?&]con-navidad\b/.test(q);
  if (!forced && !(M === 12 || (M === 1 && D <= 6))) return;
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const MSGS = ['¡Jo, jo, jo! Felices fiestas', '¡Navidad fuerte! 💪', '¿Ya hiciste tus series de hoy?', 'Este año, el regalo eres tú 🎁', 'Nos vemos en el gym 🎄']
    .concat(M === 12 && D <= 19 ? ['Preventa hasta el 19 de diciembre'] : []);

  const st = document.createElement('style');
  st.textContent = `
  .xm-snow{position:fixed;inset:0;pointer-events:none;z-index:95}
  .xm-santa{position:fixed;right:0;bottom:12vh;z-index:96;width:190px;transform:translateX(115%) rotate(-8deg);transform-origin:100% 100%;
    transition:transform .9s cubic-bezier(.25,1.4,.4,1);cursor:pointer;background:none;border:0;padding:0;-webkit-tap-highlight-color:transparent;
    filter:drop-shadow(0 10px 18px rgba(0,0,0,.5))}
  .xm-santa.in{transform:translateX(38%) rotate(-12deg)}
  .xm-santa svg{display:block;width:100%;height:auto}
  .xm-santa .xm-arm{transform-origin:62px 132px;animation:xmWave .7s ease-in-out infinite alternate}
  @keyframes xmWave{from{transform:rotate(-14deg)}to{transform:rotate(16deg)}}
  .xm-bubble{position:fixed;right:120px;bottom:calc(12vh + 220px);z-index:97;max-width:210px;font-family:'Oswald',sans-serif;letter-spacing:1px;
    font-size:.86rem;color:#1a1a1a;background:#fff;border-radius:14px;padding:.55rem .85rem;box-shadow:0 10px 26px rgba(0,0,0,.4);
    opacity:0;transform:translateY(8px) scale(.9);transition:opacity .3s,transform .4s cubic-bezier(.2,1.4,.4,1);pointer-events:none}
  .xm-bubble.show{opacity:1;transform:none}
  .xm-bubble::after{content:'';position:absolute;right:26px;bottom:-7px;width:14px;height:14px;background:#fff;transform:rotate(45deg)}
  .xm-sleigh{position:fixed;top:6px;left:0;z-index:2000;width:300px;pointer-events:none;transform:translateX(110vw);filter:drop-shadow(0 8px 14px rgba(0,0,0,.45))}
  .xm-sleigh.fly{animation:xmFly 10s linear forwards}
  .xm-sleigh svg{display:block;width:100%;height:auto;animation:xmBob 1.1s ease-in-out infinite alternate}
  @keyframes xmFly{0%{transform:translate(105vw,18px)}50%{transform:translate(calc(50vw - 150px),0)}100%{transform:translate(-340px,22px)}}
  @keyframes xmBob{from{transform:translateY(-6px) rotate(-2deg)}to{transform:translateY(6px) rotate(2deg)}}
  .xm-sleigh .xm-legs{transform-origin:60px 70px;animation:xmRun .35s ease-in-out infinite alternate}
  @keyframes xmRun{from{transform:rotate(-12deg)}to{transform:rotate(12deg)}}
  @media (max-width:640px){.xm-santa{width:140px;bottom:14vh}.xm-bubble{right:84px;bottom:calc(14vh + 165px);font-size:.78rem;max-width:180px}.xm-sleigh{width:220px}}
  `;
  document.head.appendChild(st);

  // ─── dibujos ───
  const O = '#3a1d12';   // contorno estilo caricatura
  const SANTA = `<svg viewBox="0 0 200 250" aria-hidden="true">
    <ellipse cx="100" cy="242" rx="62" ry="7" fill="rgba(0,0,0,.25)"/>
    <!-- botas y pantalón -->
    <rect x="66" y="200" width="30" height="30" rx="6" fill="#c81d25" stroke="${O}" stroke-width="3"/>
    <rect x="104" y="200" width="30" height="30" rx="6" fill="#c81d25" stroke="${O}" stroke-width="3"/>
    <path d="M60 226 h40 v12 h-44 q-2-12 4-12z" fill="#1d1d1f" stroke="${O}" stroke-width="3"/>
    <path d="M100 226 h40 q6 0 4 12 h-44z" fill="#1d1d1f" stroke="${O}" stroke-width="3"/>
    <!-- abrigo -->
    <path d="M50 150 Q48 112 100 110 Q152 112 150 150 L156 204 Q100 214 44 204 Z" fill="#e0262d" stroke="${O}" stroke-width="3"/>
    <rect x="42" y="196" width="116" height="16" rx="8" fill="#fff" stroke="${O}" stroke-width="3"/>
    <rect x="92" y="112" width="16" height="86" fill="#fff" stroke="${O}" stroke-width="2.5"/>
    <!-- cinturón -->
    <rect x="46" y="164" width="108" height="15" fill="#1d1d1f" stroke="${O}" stroke-width="3"/>
    <rect x="86" y="160" width="28" height="23" rx="3" fill="#f5c542" stroke="${O}" stroke-width="3"/>
    <rect x="94" y="166" width="12" height="11" rx="1.5" fill="#1d1d1f"/>
    <!-- brazo con regalos -->
    <path d="M146 130 Q168 150 160 176" fill="none" stroke="${O}" stroke-width="25" stroke-linecap="round"/>
    <path d="M146 130 Q168 150 160 176" fill="none" stroke="#e0262d" stroke-width="19" stroke-linecap="round"/>
    <g>
      <rect x="132" y="160" width="46" height="36" rx="3" fill="#1fa34a" stroke="${O}" stroke-width="3"/>
      <rect x="151" y="160" width="9" height="36" fill="#f5c542"/><rect x="132" y="174" width="46" height="8" fill="#f5c542"/>
      <rect x="138" y="128" width="36" height="32" rx="3" fill="#e0262d" stroke="${O}" stroke-width="3"/>
      <rect x="152" y="128" width="8" height="32" fill="#f5c542"/>
      <path d="M156 128 q-12-14-16-2 q6 4 16 2 q12-14 16-2 q-6 4-16 2z" fill="#f5c542" stroke="${O}" stroke-width="2.5"/>
      <circle cx="144" cy="138" r="2.5" fill="#fff"/><circle cx="168" cy="150" r="2.5" fill="#fff"/><circle cx="146" cy="152" r="2" fill="#fff"/>
    </g>
    <circle cx="160" cy="182" r="10" fill="#b3121b" stroke="${O}" stroke-width="3"/>
    <!-- brazo que saluda -->
    <g class="xm-arm">
      <path d="M62 132 Q40 118 34 88" fill="none" stroke="${O}" stroke-width="25" stroke-linecap="round"/>
      <path d="M62 132 Q40 118 34 88" fill="none" stroke="#e0262d" stroke-width="19" stroke-linecap="round"/>
      <rect x="22" y="88" width="24" height="10" rx="5" fill="#fff" stroke="${O}" stroke-width="2.5"/>
      <ellipse cx="33" cy="76" rx="13" ry="14" fill="#b3121b" stroke="${O}" stroke-width="3"/>
      <ellipse cx="22" cy="80" rx="5" ry="7" fill="#b3121b" stroke="${O}" stroke-width="2.5"/>
    </g>
    <!-- cara -->
    <circle cx="100" cy="84" r="33" fill="#f8cdb0" stroke="${O}" stroke-width="3"/>
    <circle cx="80" cy="92" r="7" fill="#f4a3a3" opacity=".8"/><circle cx="120" cy="92" r="7" fill="#f4a3a3" opacity=".8"/>
    <!-- barba -->
    <path d="M64 88 Q58 150 100 156 Q142 150 136 88 Q126 110 100 108 Q74 110 64 88Z" fill="#fff" stroke="${O}" stroke-width="3"/>
    <path d="M100 104 q-8-8-20-6 q-6 6 2 10 q10 2 18-4z M100 104 q8-8 20-6 q6 6-2 10 q-10 2-18-4z" fill="#fff" stroke="${O}" stroke-width="2.5"/>
    <ellipse cx="100" cy="96" rx="8" ry="7" fill="#f28b8b" stroke="${O}" stroke-width="2.5"/>
    <ellipse cx="88" cy="80" rx="4.2" ry="5.2" fill="#2a1a14"/><ellipse cx="112" cy="80" rx="4.2" ry="5.2" fill="#2a1a14"/>
    <circle cx="89.5" cy="78" r="1.5" fill="#fff"/><circle cx="113.5" cy="78" r="1.5" fill="#fff"/>
    <path d="M80 70 q8-6 15 0 M105 70 q7-6 15 0" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/>
    <!-- gorro -->
    <path d="M66 62 Q64 18 110 16 Q150 18 166 58 Q172 76 162 92 L150 70 Q138 44 116 50 Q120 60 134 62 Z" fill="#e0262d" stroke="${O}" stroke-width="3"/>
    <rect x="60" y="54" width="84" height="20" rx="10" fill="#fff" stroke="${O}" stroke-width="3"/>
    <circle cx="163" cy="96" r="12" fill="#fff" stroke="${O}" stroke-width="3"/>
  </svg>`;

  const SLEIGH = `<svg viewBox="0 0 300 130" aria-hidden="true">
    <!-- reno -->
    <g>
      <path d="M74 40 l-6-22 M68 30 l-10-4 M74 40 l8-24 M80 28 l10-6" stroke="#6b3e1f" stroke-width="5" stroke-linecap="round" fill="none"/>
      <g class="xm-legs"><path d="M48 70 l-14 22 M62 72 l-6 24 M88 70 l10 22 M100 66 l18 16" stroke="#8a5a2b" stroke-width="7" stroke-linecap="round" fill="none"/></g>
      <ellipse cx="78" cy="62" rx="34" ry="16" fill="#a8703a" stroke="${O}" stroke-width="3"/>
      <path d="M48 56 q-14-14-4-26 q12-6 22 4 q4 10-4 18z" fill="#a8703a" stroke="${O}" stroke-width="3"/>
      <ellipse cx="38" cy="36" rx="14" ry="11" fill="#a8703a" stroke="${O}" stroke-width="3"/>
      <circle cx="25" cy="38" r="6" fill="#e0262d" stroke="${O}" stroke-width="2.5"/><circle cx="23" cy="36" r="1.6" fill="#fff"/>
      <circle cx="40" cy="32" r="3.4" fill="#2a1a14"/><circle cx="41" cy="31" r="1.2" fill="#fff"/>
      <path d="M50 28 q8-6 10 2 q-6 2-10-2z" fill="#a8703a" stroke="${O}" stroke-width="2"/>
      <path d="M50 56 q10 6 18 0" stroke="#e0262d" stroke-width="5" fill="none" stroke-linecap="round"/>
      <circle cx="59" cy="62" r="4.5" fill="#f5c542" stroke="${O}" stroke-width="2"/>
    </g>
    <!-- riendas -->
    <path d="M64 60 Q130 90 196 66" stroke="#6b3e1f" stroke-width="2.5" fill="none"/>
    <!-- trineo -->
    <path d="M150 112 H276 q14 0 14-12 M156 112 q-14 0-14-10" stroke="#f5c542" stroke-width="5" fill="none" stroke-linecap="round"/>
    <path d="M170 100 v12 M260 100 v12" stroke="#f5c542" stroke-width="4"/>
    <path d="M160 70 Q170 104 200 102 H262 Q286 100 288 60 Q290 44 276 42 Q266 46 268 60 Q262 78 238 76 H190 Q176 74 172 62 Z" fill="#138a3f" stroke="${O}" stroke-width="3"/>
    <path d="M168 66 Q180 92 204 92 H258" stroke="#f5c542" stroke-width="3.5" fill="none"/>
    <!-- Papá Noel en el trineo -->
    <path d="M206 76 Q204 46 228 44 Q252 46 250 76z" fill="#e0262d" stroke="${O}" stroke-width="3"/>
    <circle cx="228" cy="38" r="15" fill="#f8cdb0" stroke="${O}" stroke-width="2.5"/>
    <path d="M214 40 Q212 66 228 68 Q244 66 242 40 Q236 50 228 49 Q220 50 214 40z" fill="#fff" stroke="${O}" stroke-width="2.5"/>
    <circle cx="223" cy="34" r="2" fill="#2a1a14"/><ellipse cx="217" cy="42" rx="4" ry="3.5" fill="#f28b8b" stroke="${O}" stroke-width="1.5"/>
    <path d="M212 30 Q214 8 236 10 Q254 14 256 34 L246 30 Q240 20 230 22 Z" fill="#e0262d" stroke="${O}" stroke-width="2.5"/>
    <rect x="210" y="25" width="36" height="9" rx="4.5" fill="#fff" stroke="${O}" stroke-width="2"/>
    <circle cx="258" cy="36" r="6" fill="#fff" stroke="${O}" stroke-width="2"/>
    <path d="M210 60 Q200 64 196 66" stroke="#e0262d" stroke-width="9" stroke-linecap="round"/>
    <circle cx="196" cy="66" r="5" fill="#b3121b" stroke="${O}" stroke-width="2"/>
    <!-- regalos -->
    <rect x="252" y="48" width="22" height="20" rx="2" fill="#f5c542" stroke="${O}" stroke-width="2.5"/><rect x="261" y="48" width="5" height="20" fill="#e0262d"/>
  </svg>`;

  // ─── nieve en toda la pantalla ───
  function snow() {
    const cv = document.createElement('canvas');
    cv.className = 'xm-snow'; cv.setAttribute('aria-hidden', 'true');
    document.body.appendChild(cv);
    const ctx = cv.getContext('2d'), dpr = Math.min(devicePixelRatio || 1, 2);
    let W = 0, H = 0, fl = [], raf = 0, last = 0;
    function size() {
      W = innerWidth; H = innerHeight;
      cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.round(Math.min(110, Math.max(35, W * H / 14000)));
      fl = Array.from({ length: n }, () => ({ x: Math.random() * W, y: Math.random() * H, r: .8 + Math.random() * 2.6, s: .35 + Math.random() * .9, d: Math.random() * 6.28, o: .45 + Math.random() * .5 }));
    }
    function frame(t) {
      raf = requestAnimationFrame(frame);
      if (t - last < 33) return;   // ~30 cuadros por segundo: liviano en celulares
      last = t;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#fff';
      for (const f of fl) {
        f.y += f.s * (1 + f.r * .25); f.d += .015; f.x += Math.sin(f.d) * .45;
        if (f.y > H + 4) { f.y = -4; f.x = Math.random() * W; }
        if (f.x > W + 4) f.x = -4; else if (f.x < -4) f.x = W + 4;
        ctx.globalAlpha = f.o; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    size();
    let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(size, 200); });
    document.addEventListener('visibilitychange', () => { cancelAnimationFrame(raf); raf = 0; if (!document.hidden) raf = requestAnimationFrame(frame); });
    raf = requestAnimationFrame(frame);
  }

  // ─── Papá Noel que se asoma ───
  function santa() {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'xm-santa'; b.setAttribute('aria-label', 'Papá Noel: felices fiestas');
    b.innerHTML = SANTA;
    const bub = document.createElement('div'); bub.className = 'xm-bubble'; bub.setAttribute('role', 'status');
    document.body.append(b, bub);
    let hideT = 0;
    const say = () => { bub.textContent = MSGS[Math.floor(Math.random() * MSGS.length)]; bub.classList.add('show'); };
    const hide = () => { b.classList.remove('in'); bub.classList.remove('show'); };
    const show = () => {
      if (document.hidden || document.querySelector('.modal:not(.hidden)')) return schedule(15e3);   // no interrumpir un formulario abierto
      b.classList.add('in'); setTimeout(say, 700);
      clearTimeout(hideT); hideT = setTimeout(() => { hide(); schedule(); }, 6500);
    };
    function schedule(ms) { setTimeout(show, ms || 45e3 + Math.random() * 45e3); }   // cada 45 a 90 segundos
    b.addEventListener('click', () => { say(); clearTimeout(hideT); hideT = setTimeout(() => { hide(); schedule(); }, 3500); });
    schedule(6e3);
  }

  // ─── trineo volando ───
  function sleigh() {
    const s = document.createElement('div');
    s.className = 'xm-sleigh'; s.innerHTML = SLEIGH;
    document.body.appendChild(s);
    const fly = () => {
      if (!document.hidden) { s.classList.remove('fly'); void s.offsetWidth; s.classList.add('fly'); }
      setTimeout(fly, 15e3);   // cada 15 segundos
    };
    setTimeout(fly, 3e3);
  }

  function init() { snow(); santa(); sleigh(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
