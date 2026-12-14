// ════════════════════════════════════════════════════════════════
//  Tema navideño de JMPERFORMANCE (sitio web y app)
//  Se activa solo del 1 de diciembre al 6 de enero y se apaga por sí mismo.
//  · Guirnalda de luces cálidas arriba de la pantalla
//  · Nieve suave: en la portada del sitio y en la pantalla de ingreso de la app
//    (no en el panel de trabajo, para no distraer a recepción)
//  · Saludo "Felices fiestas"
//  Respeta "reducir movimiento" del celular: sin animaciones, solo luces quietas.
//  Para apagarlo en un equipo: abrir la página con ?sin-navidad (se recuerda).
// ════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  try {
    if (/[?&]sin-navidad\b/.test(location.search)) localStorage.setItem('jmp_navidad', 'off');
    if (/[?&]con-navidad\b/.test(location.search)) localStorage.removeItem('jmp_navidad');
    if (localStorage.getItem('jmp_navidad') === 'off') return;
  } catch (_) {}
  const d = new Date(), m = d.getMonth() + 1, day = d.getDate();
  const forced = /[?&]con-navidad\b/.test(location.search);
  if (!forced && !(m === 12 || (m === 1 && day <= 6))) return;

  const still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isPortal = /portal/.test(location.pathname);

  // ─── estilos ───
  const css = `
  .xmas-lights{position:fixed;top:0;left:0;right:0;height:26px;pointer-events:none;z-index:60;overflow:hidden}
  .xmas-lights svg{position:absolute;top:0;left:0;width:100%;height:26px}
  .xmas-bulb{transform-box:fill-box;transform-origin:center top}
  ${still ? '' : `.xmas-bulb{animation:xmasTw 3.2s ease-in-out infinite}
  @keyframes xmasTw{0%,100%{opacity:1}50%{opacity:.35}}`}
  .xmas-snow{position:absolute;inset:0;pointer-events:none;z-index:1}
  .xmas-snow.fixed{position:fixed;z-index:0}
  .xmas-greet{display:inline-flex;align-items:center;gap:.55rem;font-family:'Oswald',sans-serif;letter-spacing:3px;text-transform:uppercase;
    font-size:.78rem;color:#E2C97E;border:1px solid rgba(201,168,76,.45);background:rgba(10,10,10,.55);padding:.45rem 1rem;border-radius:999px;
    backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);margin:0 auto .9rem;white-space:nowrap}
  .xmas-greet i{color:#C9A84C;font-size:.85em}
  .xmas-greet b{font-weight:500;color:#f0f0f0;letter-spacing:1.5px}
  .xmas-greet-wrap{text-align:center}
  @media (max-width:520px){.xmas-greet{font-size:.68rem;letter-spacing:2px;padding:.4rem .8rem}}
  `;
  const st = document.createElement('style');
  st.id = 'xmas-style';
  st.textContent = css;
  document.head.appendChild(st);

  // ─── guirnalda de luces (cable dorado con focos cálidos) ───
  function lights() {
    if (document.querySelector('.xmas-lights')) return;
    const w = Math.max(window.innerWidth, 320), gap = w < 600 ? 34 : 46, n = Math.ceil(w / gap) + 1;
    const colors = ['#E2C97E', '#e5484d', '#E2C97E', '#3fb950', '#f0b54a'];
    let path = 'M0 4', bulbs = '';
    for (let i = 0; i < n; i++) {
      const x0 = i * gap, x1 = x0 + gap;
      path += ` Q${x0 + gap / 2} 13 ${x1} 4`;
      const cx = x0 + gap / 2, cy = 8.6, c = colors[i % colors.length];
      bulbs += `<g class="xmas-bulb" style="animation-delay:${((i * 0.37) % 3.2).toFixed(2)}s">
        <rect x="${cx - 1.6}" y="${cy - 1}" width="3.2" height="2.6" rx=".6" fill="#3a3220"/>
        <ellipse cx="${cx}" cy="${cy + 5.2}" rx="3.1" ry="4.4" fill="${c}"/>
        <ellipse cx="${cx}" cy="${cy + 5.2}" rx="7" ry="8" fill="${c}" opacity=".18"/></g>`;
    }
    const box = document.createElement('div');
    box.className = 'xmas-lights';
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML = `<svg viewBox="0 0 ${w} 26" preserveAspectRatio="none"><path d="${path}" fill="none" stroke="#6b5a2e" stroke-width="1.2"/>${bulbs}</svg>`;
    document.body.appendChild(box);
  }

  // ─── nieve suave en un canvas ───
  function snow(host, fixed, visible) {
    if (still) return;
    const cv = document.createElement('canvas');
    cv.className = 'xmas-snow' + (fixed ? ' fixed' : '');
    cv.setAttribute('aria-hidden', 'true');
    host.appendChild(cv);
    const ctx = cv.getContext('2d');
    let W = 0, H = 0, flakes = [], raf = 0, last = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    function size() {
      const r = fixed ? { width: innerWidth, height: innerHeight } : host.getBoundingClientRect();
      W = r.width; H = r.height;
      cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.round(Math.min(70, Math.max(18, W * H / 22000)));
      flakes = Array.from({ length: n }, () => ({ x: Math.random() * W, y: Math.random() * H, r: .7 + Math.random() * 2.1, s: .25 + Math.random() * .6, d: Math.random() * 6.28, o: .35 + Math.random() * .5 }));
    }
    function frame(t) {
      raf = requestAnimationFrame(frame);
      if (t - last < 33) return;   // ~30 fps: suave y liviano en celulares
      last = t;
      if (visible && !visible()) { ctx.clearRect(0, 0, W, H); return; }
      ctx.clearRect(0, 0, W, H);
      for (const f of flakes) {
        f.y += f.s; f.d += .012; f.x += Math.sin(f.d) * .35;
        if (f.y > H + 4) { f.y = -4; f.x = Math.random() * W; }
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283);
        ctx.fillStyle = `rgba(240,232,210,${f.o})`; ctx.fill();
      }
    }
    size();
    addEventListener('resize', size);
    document.addEventListener('visibilitychange', () => { cancelAnimationFrame(raf); if (!document.hidden) raf = requestAnimationFrame(frame); });
    raf = requestAnimationFrame(frame);
  }

  function greet() {
    const g = document.createElement('div');
    g.className = 'xmas-greet';
    g.innerHTML = '<i class="fa-solid fa-star"></i> Felices fiestas <i class="fa-solid fa-star"></i>';
    return g;
  }

  function init() {
    lights();
    let t; addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => { const l = document.querySelector('.xmas-lights'); if (l) l.remove(); lights(); }, 250); });
    if (isPortal) {
      // nieve solo detrás de la pantalla de ingreso / registro
      const bg = document.getElementById('authBg');
      const authVisible = () => (bg ? !bg.classList.contains('hidden') : [...document.querySelectorAll('.auth-box')].some((b) => b.offsetParent !== null));
      snow(document.body, true, authVisible);
      document.querySelectorAll('.auth-box').forEach((b) => {
        const w = document.createElement('div'); w.className = 'xmas-greet-wrap'; w.appendChild(greet());
        b.insertBefore(w, b.firstChild);
      });
    } else {
      const hero = document.querySelector('.hero');
      if (hero) {
        snow(hero, false);
        const content = hero.querySelector('.hero-content');
        if (content) {
          const w = document.createElement('div'); w.className = 'xmas-greet-wrap';
          const g = greet(); g.innerHTML = '<i class="fa-solid fa-star"></i> Felices fiestas <b>· JMPERFORMANCE</b> <i class="fa-solid fa-star"></i>';
          w.appendChild(g); content.insertBefore(w, content.firstChild);
        }
      }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
