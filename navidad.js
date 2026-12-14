// ════════════════════════════════════════════════════════════════
//  Navidad JMPERFORMANCE — "Navidad fuerte"
//  Adornos navideños que son PESAS: kettlebells y discos metálicos (dorado, rojo,
//  esmeralda y acero) colgando de hilos. Se balancean con física real al bajar por
//  la página, al pasar el mouse cerca y al tocarlos (y sueltan un mensaje).
//  · Sitio web: cuelgan sobre la portada.
//  · App: cuelgan en la pantalla de ingreso (no en el panel de trabajo de recepción).
//  Activo del 1 de diciembre al 6 de enero; se apaga solo.
//  "Reducir movimiento" del celular: quedan quietos (tocar igual muestra el mensaje).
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
  if (!/[?&]con-navidad\b/.test(q) && !(M === 12 || (M === 1 && D <= 6))) return;

  const still = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const isPortal = /portal/.test(location.pathname);
  const preventa = M === 12 && D <= 19;

  const MSGS = [
    'Ho, ho, ho… ¡y 3 series más!',
    'Navidad fuerte 💪',
    'Este año, el regalo eres tú',
    'Entrena. Celebra. Repite.',
    'Tu mejor versión llega en 2027',
    'Las pesas también se cuelgan en el árbol',
  ].concat(preventa ? ['Preventa hasta el 19 de diciembre'] : []);

  // metales: [brillo, medio, sombra]
  const METALS = {
    gold: ['#fff4cf', '#E2C97E', '#7d5f18'],
    red: ['#ffd0cc', '#d4312b', '#560c0a'],
    emerald: ['#d4ffe6', '#21a35a', '#073a20'],
    steel: ['#ffffff', '#9aa0a6', '#25282c'],
  };

  // ─── estilos ───
  const st = document.createElement('style');
  st.textContent = `
  .xo-layer{position:absolute;left:0;right:0;top:0;height:0;z-index:3;pointer-events:none}
  .xo-layer.fixed{position:fixed;z-index:5}
  .xo{position:absolute;top:0;width:0;transform-origin:0 0;will-change:transform}
  .xo-string{position:absolute;left:-.5px;top:0;width:1px;background:linear-gradient(#C9A84C00,#C9A84Ccc 30%,#C9A84C)}
  .xo-btn{position:absolute;left:0;transform:translateX(-50%);background:none;border:0;padding:0;cursor:pointer;pointer-events:auto;
    filter:drop-shadow(0 6px 10px rgba(0,0,0,.55));-webkit-tap-highlight-color:transparent}
  .xo-btn:focus-visible{outline:2px solid #E2C97E;outline-offset:4px;border-radius:50%}
  .xo-btn svg{display:block}
  .xo-glint{animation:${still ? 'none' : 'xoGlint 5.5s ease-in-out infinite'}}
  @keyframes xoGlint{0%,70%,100%{opacity:0}80%{opacity:.85}}
  .xo-msg{position:absolute;left:0;transform:translate(-50%,8px) scale(.92);opacity:0;white-space:nowrap;pointer-events:none;
    font-family:'Oswald',sans-serif;letter-spacing:1.5px;text-transform:uppercase;font-size:.74rem;color:#0a0a0a;
    background:linear-gradient(135deg,#f3dc95,#C9A84C);padding:.45rem .8rem;border-radius:8px;box-shadow:0 10px 24px rgba(0,0,0,.45);
    transition:opacity .25s,transform .35s cubic-bezier(.2,.9,.3,1.3)}
  .xo-msg.show{opacity:1;transform:translate(-50%,0) scale(1)}
  .xo-msg::before{content:'';position:absolute;left:50%;top:-5px;width:10px;height:10px;background:#efd78c;transform:translateX(-50%) rotate(45deg)}
  .xmas-tag{display:inline-flex;align-items:center;gap:.6rem;margin:0 auto 1rem;font-family:'Oswald',sans-serif;text-transform:uppercase;
    letter-spacing:4px;font-size:.74rem;color:#E2C97E}
  .xmas-tag::before,.xmas-tag::after{content:'';width:28px;height:1px;background:linear-gradient(90deg,transparent,#C9A84C)}
  .xmas-tag::after{transform:scaleX(-1)}
  .xmas-tag-wrap{text-align:center}
  @media (max-width:520px){.xmas-tag{letter-spacing:2.5px;font-size:.66rem}.xmas-tag::before,.xmas-tag::after{width:16px}}
  `;
  document.head.appendChild(st);

  // ─── dibujos de las pesas ───
  let gid = 0;
  function grad(c) {
    const id = 'xg' + (++gid);
    return { id, def: `<radialGradient id="${id}" cx="34%" cy="30%" r="78%"><stop offset="0" stop-color="${c[0]}"/><stop offset=".28" stop-color="${c[1]}"/><stop offset="1" stop-color="${c[2]}"/></radialGradient>` };
  }
  const cap = (g, x, y) => `<rect x="${x - 4}" y="${y}" width="8" height="5" rx="1.5" fill="url(#${g})"/><circle cx="${x}" cy="${y - 1.5}" r="2.2" fill="none" stroke="#C9A84C" stroke-width="1"/>`;
  function kettlebell(metal, s) {
    const g = grad(METALS[metal]);
    return { h: 70 * s, svg: `<svg width="${60 * s}" height="${70 * s}" viewBox="0 0 60 70"><defs>${g.def}</defs>${cap(g.id, 30, 2)}
      <path d="M17 33 C13 10, 47 10, 43 33" fill="none" stroke="url(#${g.id})" stroke-width="7.5" stroke-linecap="round"/>
      <ellipse cx="30" cy="47" rx="21" ry="20" fill="url(#${g.id})"/>
      <rect x="20" y="63" width="20" height="3.5" rx="1.5" fill="${METALS[metal][2]}"/>
      <text x="30" y="51" text-anchor="middle" font-family="Oswald,Arial Narrow,sans-serif" font-size="10" letter-spacing="1" fill="rgba(0,0,0,.38)">JMP</text>
      <ellipse class="xo-glint" cx="22" cy="38" rx="4" ry="7" fill="#fff" opacity="0" transform="rotate(25 22 38)"/></svg>` };
  }
  function plate(metal, s, kg) {
    const g = grad(METALS[metal]);
    return { h: 66 * s, svg: `<svg width="${60 * s}" height="${66 * s}" viewBox="0 0 60 66"><defs>${g.def}</defs>${cap(g.id, 30, 2)}
      <circle cx="30" cy="37" r="27" fill="url(#${g.id})"/>
      <circle cx="30" cy="37" r="20" fill="none" stroke="rgba(0,0,0,.28)" stroke-width="1.4"/>
      <circle cx="30" cy="37" r="23.5" fill="none" stroke="rgba(255,255,255,.18)" stroke-width=".8"/>
      <circle cx="30" cy="37" r="6.5" fill="#0a0a0a" stroke="${METALS[metal][2]}" stroke-width="2"/>
      <text x="30" y="24" text-anchor="middle" font-family="Oswald,Arial Narrow,sans-serif" font-size="7" fill="rgba(0,0,0,.42)">${kg} KG</text>
      <text x="30" y="56" text-anchor="middle" font-family="Oswald,Arial Narrow,sans-serif" font-size="5.5" letter-spacing="1.2" fill="rgba(0,0,0,.36)">JMPERFORMANCE</text>
      <ellipse class="xo-glint" cx="19" cy="27" rx="3.5" ry="8" fill="#fff" opacity="0" transform="rotate(40 19 27)"/></svg>` };
  }
  function dumbbell(metal, s) {
    const g = grad(METALS[metal]);
    return { h: 46 * s, svg: `<svg width="${64 * s}" height="${46 * s}" viewBox="0 0 64 46"><defs>${g.def}</defs>${cap(g.id, 32, 2)}
      <rect x="14" y="24" width="36" height="5" rx="2" fill="#2b2b2b"/>
      <rect x="4" y="13" width="11" height="27" rx="3" fill="url(#${g.id})"/><rect x="49" y="13" width="11" height="27" rx="3" fill="url(#${g.id})"/>
      <rect x="0" y="18" width="5" height="17" rx="2" fill="url(#${g.id})"/><rect x="59" y="18" width="5" height="17" rx="2" fill="url(#${g.id})"/>
      <path d="M32 7 L32 24" stroke="#C9A84C" stroke-width="1"/></svg>` };
  }

  // ─── un adorno colgando, con física de péndulo ───
  const items = [];
  function hang(layer, x, len, art, label) {
    const el = document.createElement('div');
    el.className = 'xo';
    el.style.left = x + 'px';
    el.innerHTML = `<div class="xo-string" style="height:${len}px"></div><button type="button" class="xo-btn" style="top:${len - 2}px" aria-label="${label}">${art.svg}</button><div class="xo-msg" style="top:${len + art.h + 10}px"></div>`;
    layer.appendChild(el);
    const it = { el, x, len, th: still ? (Math.random() - .5) * .08 : (Math.random() - .5) * .5, w: 0, k: 9.8 / Math.max(60, len + art.h / 2) * 26 };
    const msg = el.querySelector('.xo-msg');
    el.querySelector('.xo-btn').addEventListener('click', () => {
      it.w += (Math.random() < .5 ? -1 : 1) * 3.2;
      msg.textContent = MSGS[Math.floor(Math.random() * MSGS.length)];
      msg.classList.add('show'); clearTimeout(it.t); it.t = setTimeout(() => msg.classList.remove('show'), 2600);
      wake();
    });
    items.push(it);
    if (still) el.style.transform = `rotate(${it.th}rad)`;
    return it;
  }

  let raf = 0, lastT = 0, idle = 0;
  function step(t) {
    const dt = Math.min(.05, (t - (lastT || t)) / 1000); lastT = t;
    let moving = false;
    for (const it of items) {
      it.w += (-it.k * Math.sin(it.th) - 1.1 * it.w) * dt;   // gravedad + roce del aire
      it.th += it.w * dt;
      if (Math.abs(it.w) > .002 || Math.abs(it.th) > .004) moving = true;
      it.el.style.transform = `rotate(${it.th}rad)`;
    }
    idle = moving ? 0 : idle + 1;
    raf = idle > 30 ? 0 : requestAnimationFrame(step);   // se duerme cuando todo está quieto
  }
  function wake() { if (still) return; if (!raf) { lastT = 0; raf = requestAnimationFrame(step); } }
  function push(v) { if (still) return; for (const it of items) it.w += v * (.6 + Math.random() * .8); wake(); }

  // avoid: en la app los adornos no deben tapar el formulario de ingreso (van a los costados y más cortos)
  function build(layer, width, avoid) {
    layer.innerHTML = ''; items.length = 0;
    const narrow = width < 640, n = narrow ? (avoid ? 4 : 5) : width < 1100 ? 7 : 9, s = narrow ? (avoid ? .6 : .72) : 1;
    const kinds = ['kb', 'plate', 'kb', 'db', 'plate', 'kb', 'plate', 'db', 'kb'];
    const metals = ['gold', 'red', 'emerald', 'steel', 'gold', 'red', 'gold', 'emerald', 'red'];
    const kgs = [20, 10, 25, 5, 15];
    for (let i = 0; i < n; i++) {
      let x = width * (i + .5) / n + (Math.random() - .5) * width / n * .35;
      if (avoid) {   // repartir solo en los costados (fuera de la columna del formulario)
        const side = i % 2 ? 1 : -1, j = Math.floor(i / 2), per = Math.ceil(n / 2);
        const band = narrow ? .5 : .28;   // ancho de cada costado (fracción de la pantalla)
        x = side < 0 ? width * band * (j + .5) / per : width - width * band * (j + .5) / per;
      }
      // los del centro más cortos para no tapar el logo y el título
      const center = Math.abs(x / width - .5) < .2;
      const len = avoid && narrow ? 14 + Math.random() * 26 : (narrow ? 34 : 50) + Math.random() * (center ? 30 : narrow ? 70 : 130);
      const k = kinds[i % kinds.length], mt = metals[i % metals.length];
      const art = k === 'kb' ? kettlebell(mt, s) : k === 'plate' ? plate(mt, s, kgs[i % kgs.length]) : dumbbell(mt, s);
      hang(layer, x, len, art, k === 'kb' ? 'Adorno kettlebell' : k === 'plate' ? 'Adorno disco de pesas' : 'Adorno mancuerna');
    }
    push(.8);
  }

  function tag(text) {
    const w = document.createElement('div'); w.className = 'xmas-tag-wrap';
    w.innerHTML = `<span class="xmas-tag">${text}</span>`;
    return w;
  }

  function init() {
    let host, layer, fixed = false, visible = () => true;
    if (isPortal) {
      host = document.body; fixed = true;
      const bg = document.getElementById('authBg');
      visible = () => (bg ? !bg.classList.contains('hidden') : true);
      document.querySelectorAll('#loginForm,#recoveryForm').forEach((b) => b.insertBefore(tag('Navidad fuerte · Felices fiestas'), b.firstChild));
    } else {
      host = document.querySelector('.hero');
      if (!host) return;
      const c = host.querySelector('.hero-content');
      if (c) c.insertBefore(tag('Entrena · Celebra · Repite'), c.firstChild);
    }
    layer = document.createElement('div');
    layer.className = 'xo-layer' + (fixed ? ' fixed' : '');
    layer.setAttribute('aria-label', 'Adornos navideños');
    host.appendChild(layer);
    // en la portada del sitio cuelgan debajo de la barra de navegación
    const nav = !isPortal && document.querySelector('.nav');
    const place = () => { layer.style.top = nav ? nav.getBoundingClientRect().height + 'px' : '0'; };
    place();
    build(layer, host === document.body ? innerWidth : host.clientWidth, isPortal);
    let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { place(); build(layer, host === document.body ? innerWidth : host.clientWidth, isPortal); }, 300); });

    // portal: mostrar solo en la pantalla de ingreso
    if (isPortal) { const sync = () => { layer.style.display = visible() ? '' : 'none'; }; sync(); setInterval(sync, 800); }

    // se mecen al bajar por la página y cuando el mouse pasa cerca
    let lastY = scrollY;
    addEventListener('scroll', () => { const dy = scrollY - lastY; lastY = scrollY; if (Math.abs(dy) > 2) push(Math.max(-1.4, Math.min(1.4, dy * .02))); }, { passive: true });
    let lastX = null;
    addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      if (lastX !== null) {
        const dx = e.clientX - lastX, r = layer.getBoundingClientRect();
        for (const it of items) {
          const ox = r.left + it.x, near = Math.abs(e.clientX - ox) < 60 && e.clientY - r.top < it.len + 90 && e.clientY > r.top - 10;
          if (near) { it.w += dx * .012; wake(); }
        }
      }
      lastX = e.clientX;
    }, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden && raf) { cancelAnimationFrame(raf); raf = 0; } });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
