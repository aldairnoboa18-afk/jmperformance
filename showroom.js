// ─── PERCHA de la tienda JMPERFORMANCE (réplica del mueble real del gimnasio) ───
// Mueble de piedra con letras SHOP, 4 columnas × 4 repisas con LED para suplementos y 2 nichos altos
// con riel (ropa) y repisa abajo (accesorios). Arriba el letrero "DISCIPLINA CREA GRANDEZA".
// En el celular se ve la percha entera y al tocar una columna se acerca.
// Lo usan tienda.html (web) y portal.html (app).
//   Showroom.render(el, products, { canEdit, onOpen(p), onEdit(p), subtitle, emptyText, query, searchBox })
//   products: [{id,name,category,price,sale_price,stock,variants,images,active, shelf_col?, shelf_row?}]
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => '$' + Number(n).toFixed(2);
  const price = (p) => (p.sale_price != null && +p.sale_price < +p.price ? +p.sale_price : +p.price);
  const stock = (p) => ((p.variants || []).length ? p.variants.reduce((s, v) => s + (+v.stock || 0), 0) : +p.stock || 0);
  const txt = (p) => ((p.category || '') + ' ' + (p.name || '')).toLowerCase();
  const SUPL = /suplem|prote|whey|\biso|creat|bcaa|amino|pre.?entr|gain|ganad|mass|vitam|omega|quem|carnit|glutam|col[aá]g|barra|cafe[ií]na/i;
  const HANG = /ropa|prenda|camis|polo|buzo|hood|sudad|chompa|chaquet|short|legg|licra|pantal|\btop\b|bvd|gorra|medias|calcet/i;
  const isHang = (p) => !SUPL.test(txt(p)) && HANG.test(txt(p));
  const isSupl = (p) => SUPL.test(txt(p));
  // orden de las columnas como en la percha: proteínas, iso, ganadores, creatinas, pre/aminos, lo demás
  const RANK = [/whey|prote/, /\biso/, /gain|ganad|mass/, /creat/, /pre.?entr|amino|bcaa|glutam/];
  const rank = (p) => { const t = txt(p); const i = RANK.findIndex((r) => r.test(t)); return i < 0 ? RANK.length : i; };
  const reduce = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const HOOK = '<svg class="sr-hook" viewBox="0 0 56 42" aria-hidden="true"><path d="M28 15v-4.5a5.2 5.2 0 1 1 5.2-5.2" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M28 15 4.6 35.4c-1.7 1.5-.8 3.6 1.5 3.6h43.8c2.3 0 3.2-2.1 1.5-3.6Z" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linejoin="round"/></svg>';
  // medidas del mueble (px sin escalar)
  const UW = 1000, TOP = 92, ROWH = 106, ROWS = 4, CAB = 118, BASE = 14, UH = TOP + ROWH * ROWS + CAB + BASE;

  // reparte los productos en los cubículos
  function place(list) {
    const cells = Array.from({ length: 4 }, () => Array.from({ length: ROWS }, () => []));
    const niche = [{ hang: [], shelf: [] }, { hang: [], shelf: [] }];
    const fixed = list.filter((p) => +p.shelf_col >= 1 && +p.shelf_col <= 6 && +p.shelf_row >= 1 && +p.shelf_row <= ROWS);
    const free = list.filter((p) => !fixed.includes(p));
    fixed.forEach((p) => {
      const c = +p.shelf_col - 1, r = +p.shelf_row - 1;
      if (c < 4) cells[c][r].push(p); else (isHang(p) ? niche[c - 4].hang : niche[c - 4].shelf).push(p);
    });
    const clothes = free.filter(isHang), acc = free.filter((p) => !isHang(p) && !isSupl(p));
    const supl = free.filter((p) => !isHang(p) && isSupl(p)).sort((a, b) => rank(a) - rank(b) || (a.category || '').localeCompare(b.category || '', 'es'));
    clothes.forEach((p, i) => niche[i < Math.ceil(clothes.length / 2) ? 0 : 1].hang.push(p));
    const accCap = 4, overflow = [];
    acc.forEach((p, i) => (i < accCap * 2 ? niche[i < Math.min(accCap, Math.ceil(acc.length / 2)) ? 0 : 1].shelf : overflow).push(p));
    const rest = supl.concat(overflow);
    const cap = Math.max(3, Math.ceil(rest.length / 16));
    // con pocas categorías, cada una va en su propia columna (como en la percha real)
    const groups = [];
    rest.forEach((p) => { const g = rank(p); const last = groups[groups.length - 1]; if (last && last.g === g) last.items.push(p); else groups.push({ g, items: [p] }); });
    const fill = (c, items) => { let r = 0; items.forEach((p) => { while (r < ROWS - 1 && cells[c][r].length >= cap) r++; cells[c][r].push(p); }); };
    if (groups.length <= 4 && groups.every((g) => g.items.length <= cap * ROWS)) groups.forEach((g, c) => fill(c, g.items));
    else {
      let k = 0;
      for (let c = 0; c < 4 && k < rest.length; c++) for (let r = 0; r < ROWS && k < rest.length; r++) {
        while (cells[c][r].length < cap && k < rest.length) cells[c][r].push(rest[k++]);
      }
      while (k < rest.length) cells[3][ROWS - 1].push(rest[k++]);
    }
    return { cells, niche };
  }

  function picHTML(p) {
    const img = (p.images || [])[0];
    const icon = isHang(p) ? 'fa-shirt' : isSupl(p) ? 'fa-jar' : 'fa-bottle-water';
    return img ? `<img src="${esc(img)}" alt="" loading="lazy" draggable="false">` : `<i class="fa-solid ${icon}" aria-hidden="true"></i>`;
  }
  function prodHTML(p, kind, canEdit) {
    const st = stock(p), sale = price(p) < +p.price;
    const cls = ['sr-p', kind, !p.active ? 'is-off' : '', st <= 0 ? 'is-out' : '', sale ? 'is-sale' : ''].filter(Boolean).join(' ');
    const flag = !p.active ? 'Oculto' : st <= 0 ? 'Agotado' : sale ? 'Oferta' : '';
    const edit = canEdit ? `<span class="sr-edit" role="button" tabindex="0" data-sredit="${esc(p.id)}" title="Editar" aria-label="Editar ${esc(p.name)}"><i class="fa-solid fa-pen"></i></span>` : '';
    const label = `${p.name}, ${money(price(p))}${flag ? ', ' + flag : ''}`;
    const inner = kind === 'hang'
      ? `<span class="sr-swing">${HOOK}<span class="sr-img">${picHTML(p)}</span></span>`
      : `<span class="sr-img">${picHTML(p)}</span>`;
    return `<button type="button" class="${cls}" data-srid="${esc(p.id)}" data-cat="${esc(p.category || 'Otros')}" aria-label="${esc(label)}">${edit}${inner}<span class="sr-price">${money(price(p))}</span>${flag ? `<span class="sr-flag">${flag}</span>` : ''}</button>`;
  }
  function cellHTML(items, r, canEdit) {
    return `<div class="sr-cell" style="--r:${r}"><span class="sr-led"></span><div class="sr-row">${items.map((p) => prodHTML(p, 'stand', canEdit)).join('')}</div><span class="sr-board"></span></div>`;
  }
  function nicheHTML(n, canEdit) {
    const k = n.hang.length;
    return `<div class="sr-niche"><span class="sr-led"></span><span class="sr-rail"></span>
      <div class="sr-hangs" style="--n:${Math.max(k, 1)};--w:${k <= 1 ? 128 : Math.max(72, Math.min(128, Math.round(255 / k)))}px">${n.hang.map((p) => prodHTML(p, 'hang', canEdit)).join('')}</div>
      <div class="sr-cell sr-low" style="--r:3"><div class="sr-row">${n.shelf.map((p) => prodHTML(p, 'stand', canEdit)).join('')}</div><span class="sr-board"></span></div></div>`;
  }
  function unitHTML(pl, canEdit) {
    const cols = pl.cells.map((col, c) => `<div class="sr-col" data-col="${c}">${col.map((items, r) => cellHTML(items, r, canEdit)).join('')}</div>`).join('')
      + pl.niche.map((n, i) => `<div class="sr-col sr-tall" data-col="${4 + i}">${nicheHTML(n, canEdit)}</div>`).join('');
    return `<div class="sr-unit" style="width:${UW}px;height:${UH}px">
      <div class="sr-top" style="height:${TOP}px"><span class="sr-shop" aria-hidden="true">SHOP</span></div>
      <div class="sr-body" style="height:${ROWH * ROWS}px;--rowh:${ROWH}px">${cols}</div>
      <div class="sr-cab" style="height:${CAB}px"><span></span><span></span><span></span><span></span></div>
      <div class="sr-base" style="height:${BASE}px"></div></div>`;
  }

  function render(el, products, opts) {
    opts = opts || {};
    const all = (products || []).slice(), byId = {};
    all.forEach((p) => (byId[p.id] = p));
    const cats = [...new Set(all.map((p) => p.category || 'Otros'))].sort((a, b) => a.localeCompare(b, 'es'));
    let cat = el.dataset.srCat || '';
    if (cat && !cats.includes(cat)) cat = '';
    el.classList.add('sr');
    const sign = '<div class="sr-sign" aria-hidden="true"><span>DISCIPLINA</span><span>CREA</span><span>GRANDEZA</span></div>';
    if (!all.length) {
      el.innerHTML = `${sign}<div class="sr-empty"><i class="fa-solid fa-store"></i>${esc(opts.emptyText || 'Muy pronto: productos de la tienda JMPERFORMANCE')}</div>`;
      el.classList.add('lit');
      return;
    }
    const chips = cats.length > 1 ? `<div class="sr-chips" role="toolbar" aria-label="Categorías">${['', ...cats].map((c) => `<button type="button" aria-pressed="${c === cat}" data-srcat="${esc(c)}">${esc(c || 'Todo')}</button>`).join('')}</div>` : '';
    const search = opts.searchBox ? `<label class="sr-search"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" placeholder="Buscar en la percha" aria-label="Buscar producto" value="${esc(el.dataset.srQ || '')}"></label>` : '';
    el.innerHTML = `${sign}<div class="sr-tools">${search}${chips}</div>
      <div class="sr-view" tabindex="-1">${unitHTML(place(all), opts.canEdit)}</div>
      <div class="sr-bar"><button type="button" class="sr-back" hidden><i class="fa-solid fa-chevron-left"></i> Toda la percha</button>
        <p class="sr-focus" aria-live="polite"></p><span class="sr-arrows" hidden><button type="button" class="sr-pv" aria-label="Columna anterior"><i class="fa-solid fa-chevron-left"></i></button><button type="button" class="sr-nx" aria-label="Columna siguiente"><i class="fa-solid fa-chevron-right"></i></button></span></div>`;

    const view = el.querySelector('.sr-view'), unit = el.querySelector('.sr-unit'), focus = el.querySelector('.sr-focus');
    const back = el.querySelector('.sr-back'), arrows = el.querySelector('.sr-arrows');
    const hint = opts.subtitle || 'Toca un producto para verlo';
    let zoom = -1, base = 1;
    const small = () => base < 0.75;
    const layout = () => {
      const W = view.clientWidth || UW;
      base = Math.min(1.1, W / UW);
      let s = base, tx = (W - UW * base) / 2, h = UH * base;
      if (zoom >= 0) {
        const col = unit.querySelector(`[data-col="${zoom}"]`);
        const cw = col.offsetWidth, cl = col.offsetLeft + unit.querySelector('.sr-body').offsetLeft;
        s = Math.min(2.2, W / (cw * 1.35));
        tx = Math.max(Math.min(W / 2 - (cl + cw / 2) * s, 0), W - UW * s);
        h = (TOP + ROWH * ROWS + 22) * s;
      }
      unit.style.transform = `translate(${tx.toFixed(1)}px,0) scale(${s.toFixed(4)})`;
      view.style.height = h.toFixed(0) + 'px';
      el.classList.toggle('is-small', small());
      el.classList.toggle('is-zoom', zoom >= 0);
      back.hidden = zoom < 0; arrows.hidden = zoom < 0;
      if (zoom < 0) focus.textContent = small() ? 'Toca una columna para acercarte' : hint;
    };
    const setZoom = (c) => { zoom = c; layout(); if (c >= 0) focus.textContent = hint; };
    back.onclick = () => setZoom(-1);
    el.querySelector('.sr-pv').onclick = () => setZoom((zoom + 5) % 6);
    el.querySelector('.sr-nx').onclick = () => setZoom((zoom + 1) % 6);

    // filtros y búsqueda: lo que coincide se queda encendido, lo demás se apaga
    const apply = () => {
      const q = (el.dataset.srQ || opts.query || '').trim().toLowerCase();
      unit.querySelectorAll('.sr-p').forEach((b) => {
        const p = byId[b.dataset.srid];
        const okCat = !cat || (p.category || 'Otros') === cat;
        const okQ = !q || [p.name, p.category, p.description].join(' ').toLowerCase().includes(q);
        b.classList.toggle('dim', !(okCat && okQ));
        b.classList.toggle('hit', !!q && okCat && okQ);
      });
      unit.querySelectorAll('.sr-cell,.sr-niche').forEach((c) => {
        const ps = [...c.querySelectorAll('.sr-p')];
        c.classList.toggle('off', (!!cat || !!q) && !ps.some((b) => !b.classList.contains('dim')));
      });
      el.querySelectorAll('[data-srcat]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.srcat === cat)));
    };
    apply();
    const inp = el.querySelector('.sr-search input');
    if (inp) inp.oninput = () => { el.dataset.srQ = inp.value; apply(); };

    // al pasar el mouse o enfocar, el nombre aparece abajo
    const show = (b) => { const p = b && byId[b.dataset.srid]; if (p) focus.innerHTML = `<strong>${esc(p.name)}</strong> · ${money(price(p))}${stock(p) <= 0 ? ' · Agotado' : ''}`; };
    unit.addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse') show(e.target.closest('.sr-p')); });
    unit.addEventListener('focusin', (e) => show(e.target.closest('.sr-p')));

    // deslizar entre columnas cuando está acercada
    let sx = null;
    view.addEventListener('touchstart', (e) => { sx = zoom >= 0 ? e.touches[0].clientX : null; }, { passive: true });
    view.addEventListener('touchend', (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 50) { view.dataset.swiped = '1'; setTimeout(() => delete view.dataset.swiped, 80); setZoom((zoom + (dx < 0 ? 1 : 5)) % 6); } });

    el.onclick = (e) => {
      const c = e.target.closest('[data-srcat]');
      if (c) { cat = c.dataset.srcat; el.dataset.srCat = cat; apply(); return; }
      if (view.dataset.swiped) return;
      const ed = e.target.closest('[data-sredit]');
      if (ed) { e.stopPropagation(); if (opts.onEdit) opts.onEdit(byId[ed.dataset.sredit]); return; }
      const col = e.target.closest('.sr-col');
      if (col && small() && zoom < 0) { setZoom(+col.dataset.col); return; }
      const b = e.target.closest('.sr-p');
      if (b && opts.onOpen) opts.onOpen(byId[b.dataset.srid]);
    };
    el.onkeydown = (e) => {
      const ed = e.target.closest('[data-sredit]');
      if (ed && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); if (opts.onEdit) opts.onEdit(byId[ed.dataset.sredit]); }
      if (e.key === 'Escape' && zoom >= 0) setZoom(-1);
    };

    layout();
    if (el._srRO) el._srRO.disconnect();
    if (window.ResizeObserver) { el._srRO = new ResizeObserver(() => layout()); el._srRO.observe(view); }
    else if (!el._srResize) { el._srResize = () => el._srLayout && el._srLayout(); window.addEventListener('resize', el._srResize); }
    el._srLayout = layout;
    // se enciende la primera vez que se ve (letrero, letras SHOP y LED de arriba hacia abajo)
    if (!el._srLit) {
      el._srLit = true;
      const on = () => { if (el.classList.contains('lit')) return; el.classList.add('lit'); setTimeout(() => el.classList.add('ready'), 2400); };
      if (reduce() || !window.IntersectionObserver) on();
      else { const io = new IntersectionObserver((en) => { if (en.some((x) => x.isIntersecting)) { io.disconnect(); requestAnimationFrame(on); } }, { threshold: 0.2 }); io.observe(el); setTimeout(() => { io.disconnect(); on(); }, 2500); }
    }
  }
  window.Showroom = { render, price, stock };
})();
