// ─── SHOWROOM de la tienda JMPERFORMANCE ───
// Un cuarto con un riel de perchas (ropa) y repisas (suplementos, accesorios…). Se desliza de lado;
// el producto del centro se agranda. Lo usan tienda.html (web) y portal.html (app).
//   Showroom.render(el, products, { canEdit, onOpen(p), onEdit(p), title, subtitle, emptyText })
//   products: [{id,name,category,price,sale_price,stock,variants,images,active}]
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => '$' + Number(n).toFixed(2);
  const price = (p) => (p.sale_price != null && +p.sale_price < +p.price ? +p.sale_price : +p.price);
  const stock = (p) => ((p.variants || []).length ? p.variants.reduce((s, v) => s + (+v.stock || 0), 0) : +p.stock || 0);
  // la ropa cuelga de perchas; lo demás va en repisa
  const HANG = /ropa|prenda|camis|polo|buzo|hood|sudad|chompa|chaquet|short|legg|licra|pantal|top|bvd|gorra|medias|calcet/i;
  const isHang = (p) => HANG.test(p.category || '') || HANG.test(p.name || '') && !/suplem|prote|creat|whey|bcaa|pre.?entreno/i.test((p.category || '') + ' ' + (p.name || ''));
  const iconFor = (p) => (isHang(p) ? 'fa-shirt' : /suplem|prote|creat|whey|vitam|bcaa|entreno/i.test((p.category || '') + (p.name || '')) ? 'fa-jar jar' : 'fa-bottle-water');
  const HOOK = '<svg class="sr-hook" viewBox="0 0 56 42" aria-hidden="true"><path d="M28 15v-4.5a5.2 5.2 0 1 1 5.2-5.2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M28 15 4.6 35.4c-1.7 1.5-.8 3.6 1.5 3.6h43.8c2.3 0 3.2-2.1 1.5-3.6Z" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/></svg>';
  const reduce = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function itemHTML(p, hang, canEdit) {
    const img = (p.images || [])[0], st = stock(p), sale = price(p) < +p.price;
    const badge = !p.active ? '<span class="sr-badge off">Oculto</span>' : st <= 0 ? '<span class="sr-badge out">Agotado</span>' : sale ? '<span class="sr-badge">Oferta</span>' : '';
    const pic = `<span class="sr-pic">${img ? `<img src="${esc(img)}" alt="${esc(p.name)}" loading="lazy" draggable="false">` : `<span class="sr-ph ${iconFor(p).includes('jar') ? 'jar' : ''}"><i class="fa-solid ${iconFor(p).split(' ')[0]}"></i></span>`}</span>`;
    const tag = `<span class="sr-tag${sale ? ' sale' : ''}">${money(price(p))}${sale ? `<s>${money(p.price)}</s>` : ''}</span>`;
    const edit = canEdit ? `<span class="sr-edit" role="button" tabindex="0" data-sredit="${esc(p.id)}" title="Editar producto" aria-label="Editar ${esc(p.name)}"><i class="fa-solid fa-pen"></i></span>` : '';
    return `<button type="button" class="sr-item" data-srid="${esc(p.id)}" aria-label="${esc(p.name)}, ${money(price(p))}">${edit}${badge}${hang ? `<span class="sr-swing">${HOOK}${pic}${tag}</span>` : `${pic}${tag}`}</button>`;
  }
  function rowHTML(list, hang, label, canEdit) {
    return `<div class="sr-row ${hang ? 'sr-hang' : 'sr-stand'}">${label ? `<span class="sr-label">${esc(label)}</span>` : ''}${hang ? '<span class="sr-rail"></span>' : '<span class="sr-shelf"></span>'}
      <button type="button" class="sr-nav prev" aria-label="Anterior"><i class="fa-solid fa-chevron-left"></i></button>
      <div class="sr-track">${list.map((p) => itemHTML(p, hang, canEdit)).join('')}</div>
      <button type="button" class="sr-nav next" aria-label="Siguiente"><i class="fa-solid fa-chevron-right"></i></button>
      <div class="sr-focus" aria-live="polite"></div></div>`;
  }

  function wireRow(row, byId) {
    const track = row.querySelector('.sr-track'), focus = row.querySelector('.sr-focus'), items = [...track.children];
    let raf = 0, cur = null;
    const update = () => {
      raf = 0;
      const mid = track.scrollLeft + track.clientWidth / 2, half = Math.max(track.clientWidth / 2, 1);
      let best = null, bd = 1e9;
      items.forEach((it) => {
        const c = it.offsetLeft + it.offsetWidth / 2, d = Math.abs(c - mid), k = Math.min(d / half, 1);
        if (d < bd) { bd = d; best = it; }
        it.style.transform = `scale(${(1.1 - k * 0.3).toFixed(3)})`;
        it.style.opacity = (1 - k * 0.5).toFixed(2);
        it.style.zIndex = String(100 - Math.round(k * 50));
      });
      if (best !== cur) {
        items.forEach((it) => it.classList.toggle('is-center', it === best));
        cur = best;
        const p = best && byId[best.dataset.srid];
        focus.innerHTML = p ? `<strong>${esc(p.name)}</strong><small>${esc(p.category || '')}${(p.variants || []).length ? ' · ' + esc(p.variants.map((v) => v.label).join(', ')) : ''} · toca para ver</small>` : '';
      }
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    track.addEventListener('scroll', onScroll, { passive: true });
    const go = (dir) => { const w = (items[0] && items[0].offsetWidth) || 160; track.scrollBy({ left: dir * (w + 16), behavior: reduce() ? 'auto' : 'smooth' }); };
    row.querySelector('.prev').onclick = () => go(-1);
    row.querySelector('.next').onclick = () => go(1);
    track.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') { e.preventDefault(); go(1); } if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); } });
    // arrastrar con el mouse (en el celular ya se desliza con el dedo)
    let down = null, moved = false;
    track.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' || e.button !== 0) return; down = { x: e.clientX, l: track.scrollLeft, id: e.pointerId }; moved = false; });
    track.addEventListener('pointermove', (e) => { if (!down) return; const dx = e.clientX - down.x; if (Math.abs(dx) > 5) { if (!moved) { try { track.setPointerCapture(down.id); } catch (_) {} } moved = true; track.style.scrollSnapType = 'none'; track.scrollLeft = down.l - dx; } });
    const up = () => { if (!down) return; down = null; track.style.scrollSnapType = ''; if (moved) { track.dataset.drag = '1'; setTimeout(() => delete track.dataset.drag, 60); } };
    track.addEventListener('pointerup', up); track.addEventListener('pointercancel', up);
    // empieza con el producto del medio al centro (como una vitrina)
    const start = items[Math.floor((items.length - 1) / 2)];
    requestAnimationFrame(() => { if (start) track.scrollLeft = start.offsetLeft + start.offsetWidth / 2 - track.clientWidth / 2; update(); });
    return { track, update: onScroll, isCenter: (it) => it === cur };
  }

  function render(el, products, opts) {
    opts = opts || {};
    const all = (products || []).slice(), byId = {};
    all.forEach((p) => (byId[p.id] = p));
    const cats = [...new Set(all.map((p) => p.category || 'Otros'))].sort((a, b) => a.localeCompare(b, 'es'));
    let cat = el.dataset.srCat || '';
    if (cat && !cats.includes(cat)) cat = '';
    const list = all.filter((p) => !cat || (p.category || 'Otros') === cat);
    const hang = list.filter(isHang), stand = list.filter((p) => !isHang(p));
    const head = `<div class="sr-head"><span class="sr-mark" aria-hidden="true"></span><h2>${esc(opts.title || 'JMPERFORMANCE')}</h2>${opts.subtitle ? `<p>${esc(opts.subtitle)}</p>` : ''}</div>`;
    const rows = !list.length
      ? `<div class="sr-empty"><i class="fa-solid fa-store"></i>${esc(opts.emptyText || 'Muy pronto: productos de la tienda JMPERFORMANCE')}</div>`
      : (hang.length ? rowHTML(hang, true, stand.length ? 'Ropa' : '', opts.canEdit) : '') + (stand.length ? rowHTML(stand, false, hang.length ? 'Repisa' : '', opts.canEdit) : '');
    const pills = cats.length > 1 ? `<div class="sr-cats"><div role="tablist" aria-label="Categorías">${['', ...cats].map((c) => `<button type="button" role="tab" aria-selected="${c === cat}" class="${c === cat ? 'active' : ''}" data-srcat="${esc(c)}">${esc(c || 'Todo')}</button>`).join('')}</div></div>` : '<div style="height:1.2rem"></div>';
    el.classList.add('sr');
    el.innerHTML = head + rows + pills;
    const wired = [...el.querySelectorAll('.sr-row')].map((r) => wireRow(r, byId));
    el._srRows = wired;
    if (!el._srResize) { el._srResize = () => (el._srRows || []).forEach((w) => w.update()); window.addEventListener('resize', el._srResize); }
    el.onclick = (e) => {
      const c = e.target.closest('[data-srcat]');
      if (c) { el.dataset.srCat = c.dataset.srcat; render(el, products, opts); return; }
      const ed = e.target.closest('[data-sredit]');
      if (ed) { e.stopPropagation(); if (opts.onEdit) opts.onEdit(byId[ed.dataset.sredit]); return; }
      const it = e.target.closest('.sr-item');
      if (!it) return;
      const w = wired.find((x) => x.track.contains(it));
      if (w && w.track.dataset.drag) return;
      if (w && !w.isCenter(it)) { w.track.scrollTo({ left: it.offsetLeft + it.offsetWidth / 2 - w.track.clientWidth / 2, behavior: reduce() ? 'auto' : 'smooth' }); return; }
      if (opts.onOpen) opts.onOpen(byId[it.dataset.srid]);
    };
    el.onkeydown = (e) => { const ed = e.target.closest('[data-sredit]'); if (ed && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); if (opts.onEdit) opts.onEdit(byId[ed.dataset.sredit]); } };
  }
  window.Showroom = { render, price, stock };
})();
