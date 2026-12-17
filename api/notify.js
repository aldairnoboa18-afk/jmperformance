// Notificaciones de JMPERFORMANCE
//
//  POST /api/notify {payment_id}   → lo llama la base de datos al entrar un pago (019_notificaciones.sql):
//                                    avisa al propietario y al administrador en sus celulares.
//                                    No necesita clave: solo avisa de un pago real, reciente y una sola vez.
//  POST /api/notify {request_id}   → lo llama la base de datos al enviar un cliente un comprobante (030_aviso_comprobantes.sql):
//                                    avisa al personal que puede aprobarlo (propietarios, administrador y empleados).
//  POST /api/notify {void_id}      → lo llama la base de datos al anular un pago (020_anular_pagos.sql): avisa al propietario.
//  POST /api/notify {edit_id}      → lo llama la base de datos al corregir un pago (021_editar_pagos.sql): avisa al propietario.
//  POST /api/notify {expense_id}   → lo llama la base de datos al registrar un gasto (022_egresos.sql): avisa al propietario.
//  POST /api/notify {shop_order_id} → lo llama la base de datos al entrar un pedido de la tienda (034_tienda.sql): avisa a Joe y recepción.
//  POST /api/notify {shop_status:{id}} → (personal con sesión) avisa al cliente que su pedido cambió de estado.
//  POST /api/notify {broadcast:{title,body}} → (propietario/admin con sesión) aviso a todos los clientes activos.
//  POST /api/notify {test:true} → (con sesión) manda una notificación de prueba a mis dispositivos.
//  GET  /api/notify?job=reminders  → Vercel Cron, cada mañana: avisa a los clientes cuya membresía vence en 7 días
//                                    (app + correo si tienen). Una sola vez por cliente y vencimiento.
//  GET  /api/notify?job=apertura   → Vercel Cron, 15:00: aviso de la GRAN APERTURA (viernes 11/12/2026, 17:30) a todos
//                                    los que activaron notificaciones. La de la mañana sale junto con job=reminders.
//                                    Dos por día hasta el viernes; una sola vez por turno (notify_log).
//  GET  /api/notify                → { push, publicKey } para que la app pueda suscribirse.
//
// Variables en Vercel: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (obligatorias para notificaciones)
//                      CRON_SECRET (recomendada) · RESEND_API_KEY + RESEND_FROM (opcional: correos)
const webpush = require('web-push');
const L = require('./_lib');

const REMIND_DAYS = 7;
const NO_EMAIL_DOMAIN = '@sin-correo.jmperformancecoca.com';
const GIFT_NAMES = { c1: 'Cortesía — 1 mes', c3: 'Cortesía — 3 meses', c6: 'Cortesía — 6 meses', c12: 'Cortesía — 12 meses', dia: 'Pase diario', pt: 'Entrenamiento personalizado' };
const planName = (id) => GIFT_NAMES[id] || (L.findPlan(id) || {}).name || id || '—';
const money = (n) => '$' + Number(n).toFixed(2).replace(/\.00$/, '');
const fmtD = (s) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '—');
const pushReady = () => !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

let vapidSet = false;
function setupPush() {
  if (vapidSet || !pushReady()) return pushReady();
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:notificaciones@jmperformancecoca.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  vapidSet = true;
  return true;
}

// Envía a todos los dispositivos de esas personas; borra los que ya no existen (desinstalada, permiso quitado)
async function pushTo(userIds, msg) {
  if (!userIds.length || !setupPush()) return 0;
  const subs = await L.adminJson('/rest/v1/push_subscriptions?select=id,endpoint,p256dh,auth&user_id=in.(' + userIds.join(',') + ')');
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg), { TTL: 86400, urgency: 'high' });
      sent++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await L.admin('/rest/v1/push_subscriptions?id=eq.' + s.id, { method: 'DELETE' });
    }
  }));
  return sent;
}

// Correo (opcional, con Resend). Devuelve true si se envió.
async function emailTo(to, subject, html) {
  if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM || !to || to.endsWith(NO_EMAIL_DOMAIN)) return false;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.RESEND_FROM, to: [to], subject, html }),
  });
  return r.ok;
}

// Marca un aviso como enviado. false = ya se había enviado (no repetir).
async function logOnce(kind, ref, detail) {
  const r = await L.admin('/rest/v1/notify_log', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ kind, ref, detail: detail || {} }) });
  return r.ok;
}

// ── Aviso de cobro al propietario y al administrador ──
async function paymentAlert(paymentId) {
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return { status: 400, body: { error: 'Pago no válido' } };
  const [p] = await L.adminJson('/rest/v1/payments?select=*&id=eq.' + paymentId);
  if (!p) return { status: 404, body: { error: 'Pago no encontrado' } };
  if (Date.now() - Date.parse(p.created_at) > 15 * 60e3) return { status: 200, body: { skipped: 'antiguo' } };
  if (!(await logOnce('pago', p.id))) return { status: 200, body: { skipped: 'ya avisado' } };

  const member = p.member_id ? await L.getProfile('id=eq.' + p.member_id) : null;
  const by = p.created_by ? await L.getProfile('id=eq.' + p.created_by) : null;
  const who = member ? member.full_name : (p.visitor_name || 'Visitante');
  const gift = p.method === 'Cortesía', abono = /^(Abono|Pago de saldo)/.test(p.note || '');
  const card = p.method === 'PayPhone' && !p.created_by;   // pagado en la web (los cobros con link desde recepción los registra alguien)
  const title = gift ? '🎁 Cortesía registrada' : card ? '💳 Pago con tarjeta · ' + money(p.amount) : (abono ? '💵 Abono recibido · ' : '💰 Nuevo cobro · ') + money(p.amount);
  const parts = [who, planName(p.plan), gift || card ? null : p.method, by ? 'registró ' + by.full_name.split(' ')[0] : (card ? 'ya registrado y membresía activada' : null),
    p.paid_on !== L.todayEC() ? 'pagado el ' + fmtD(p.paid_on) : null].filter(Boolean);
  // los pagos con tarjeta también le llegan a recepción (para recibir al cliente y darle su acceso)
  const owners = await L.adminJson('/rest/v1/profiles?select=id&active=eq.true&role=in.(' + (card ? 'propietario,admin,empleado' : 'propietario,admin') + ')');
  const sent = await pushTo(owners.map((o) => o.id), { title, body: parts.join(' · '), url: card ? '/portal.html?solicitudes' : '/portal.html', tag: 'pago-' + p.id });
  // novedad: una recepcionista está cobrando sin haber abierto su caja (un aviso por persona y día)
  if (by && by.role === 'empleado' && !gift && !card) {
    const day = L.todayEC();
    const op = await L.adminJson('/rest/v1/cash_openings?select=id&day=eq.' + day + '&opened_by=eq.' + by.id);
    if (!op.length && (await logOnce('sin-caja', by.id + ':' + day))) {
      await pushTo(await ownerIds(), { title: '🚪 Cobro sin abrir caja', body: by.full_name.split(' ')[0] + ' está cobrando sin haber abierto su caja hoy (' + who + ' · ' + money(p.amount) + ' ' + (p.method || '') + ').', url: '/portal.html', tag: 'sincaja-' + by.id });
    }
  }
  return { status: 200, body: { ok: true, sent } };
}

const ownerIds = async (except) => (await L.adminJson('/rest/v1/profiles?select=id&active=eq.true&role=in.(propietario,admin)')).map((o) => o.id).filter((id) => id !== except);

// ── Novedad: cierre de caja (cuadra / sobra / falta) al propietario y al administrador ──
async function closureAlert(id) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { status: 400, body: { error: 'Cierre no válido' } };
  const [c] = await L.adminJson('/rest/v1/cash_closures?select=*&id=eq.' + id);
  if (!c) return { status: 404, body: { error: 'Cierre no encontrado' } };
  if (!(await logOnce('cierre', c.id))) return { status: 200, body: { skipped: 'ya avisado' } };
  const by = c.closed_by ? await L.getProfile('id=eq.' + c.closed_by) : null;
  const d = c.cash_counted == null ? null : Math.round((Number(c.cash_counted) - Number(c.cash_expected)) * 100) / 100;
  const st = d == null ? 'sin contar' : d === 0 ? '✔ cuadra' : d > 0 ? 'sobran ' + money(d) : 'faltan ' + money(-d);
  const title = (d && Math.abs(d) >= 1 ? '⚠️ Caja con diferencia · ' : c.scope === 'all' ? '🔒 Cierre del día (todo) · ' : '🔒 Cierre de caja · ') + (by ? by.full_name.split(' ')[0] : '—');
  const body = [fmtD(c.day), c.count + ' cobros · ' + money(c.total), 'efectivo esperado ' + money(c.cash_expected) + ', contado ' + (c.cash_counted == null ? '—' : money(c.cash_counted)), st, c.note ? 'Nota: ' + c.note : null].filter(Boolean).join(' · ');
  const sent = await pushTo(await ownerIds(c.closed_by), { title, body, url: '/portal.html', tag: 'cierre-' + c.id });
  return { status: 200, body: { ok: true, sent } };
}

// ── Novedad: le subieron foto de comprobante a un cobro marcado como Efectivo (¿era transferencia?) ──
async function proofAlert(id) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { status: 400, body: { error: 'Comprobante no válido' } };
  const [f] = await L.adminJson('/rest/v1/payment_proofs?select=id,payment_id,created_by&id=eq.' + id);
  if (!f) return { status: 404, body: { error: 'No encontrado' } };
  const [p] = await L.adminJson('/rest/v1/payments?select=*&id=eq.' + f.payment_id);
  if (!p || p.method !== 'Efectivo') return { status: 200, body: { skipped: 'no es efectivo' } };
  if (!(await logOnce('efectivo-foto', p.id))) return { status: 200, body: { skipped: 'ya avisado' } };
  const m = p.member_id ? await L.getProfile('id=eq.' + p.member_id) : null, by = p.created_by ? await L.getProfile('id=eq.' + p.created_by) : null;
  const body = [(m ? m.full_name : p.visitor_name || '—') + ' · ' + money(p.amount), 'está como EFECTIVO pero tiene foto de comprobante', by ? 'registró ' + by.full_name.split(' ')[0] : null, 'Si fue transferencia, la caja no cuadrará'].filter(Boolean).join(' · ');
  const sent = await pushTo(await ownerIds(), { title: '💵❓ ¿Efectivo o transferencia?', body, url: '/portal.html', tag: 'efoto-' + p.id });
  return { status: 200, body: { ok: true, sent } };
}

// ── Resumen de novedades de caja del día anterior (cron de la mañana) ──
async function cajaResumen() {
  const y = L.addDays(L.todayEC(), -1);
  const pays = await L.adminJson('/rest/v1/payments?select=id,created_by,method,plan,amount&paid_on=eq.' + y + '&method=neq.Cortes%C3%ADa');
  const staff = await L.adminJson('/rest/v1/profiles?select=id,full_name,role&role=in.(empleado,propietario,admin)');
  const name = (id) => ((staff.find((x) => x.id === id) || {}).full_name || '—').split(' ')[0];
  const emp = new Set(staff.filter((x) => x.role === 'empleado').map((x) => x.id));
  const [ops, cls] = await Promise.all([L.adminJson('/rest/v1/cash_openings?select=opened_by&day=eq.' + y), L.adminJson('/rest/v1/cash_closures?select=closed_by,scope,cash_expected,cash_counted&day=eq.' + y)]);
  const opened = new Set(ops.map((o) => o.opened_by)), closed = new Set(cls.map((c) => c.closed_by));
  const ids = pays.map((p) => p.id);
  let pics = new Set();
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80).join(',');
    const [a, b] = await Promise.all([L.adminJson('/rest/v1/payment_proofs?select=payment_id&payment_id=in.(' + part + ')'), L.adminJson('/rest/v1/payment_requests?select=payment_id&payment_id=in.(' + part + ')')]);
    a.concat(b).forEach((x) => pics.add(x.payment_id));
  }
  const by = {};
  pays.filter((p) => emp.has(p.created_by)).forEach((p) => { by[p.created_by] = (by[p.created_by] || 0) + 1; });
  const lines = [];
  const dayClosed = cls.some((c) => c.scope === 'all');   // alguien cerró TODO el día (mañana + tarde)
  const noClose = dayClosed ? [] : Object.keys(by).filter((id) => !closed.has(id)), noOpen = Object.keys(by).filter((id) => !opened.has(id));
  if (noClose.length) lines.push('🔓 Sin cerrar caja: ' + noClose.map((id) => name(id) + ' (' + by[id] + ' cobros)').join(', '));
  if (noOpen.length) lines.push('🚪 Sin abrir caja: ' + noOpen.map(name).join(', '));
  cls.filter((c) => c.cash_counted != null && Math.abs(Number(c.cash_counted) - Number(c.cash_expected)) >= 1).forEach((c) => {
    const d = Math.round((Number(c.cash_counted) - Number(c.cash_expected)) * 100) / 100;
    lines.push('⚖️ ' + name(c.closed_by) + ': ' + (d > 0 ? 'sobran ' : 'faltan ') + money(Math.abs(d)));
  });
  const noPic = pays.filter((p) => ['Transferencia', 'DeUna'].includes(p.method) && p.plan !== 'dia' && !pics.has(p.id));
  if (noPic.length) lines.push('📸 ' + noPic.length + ' transferencia' + (noPic.length > 1 ? 's' : '') + ' sin foto (' + money(noPic.reduce((a, p) => a + Number(p.amount), 0)) + ')');
  const efPic = pays.filter((p) => p.method === 'Efectivo' && pics.has(p.id));
  if (efPic.length) lines.push('💵 ' + efPic.length + ' cobro' + (efPic.length > 1 ? 's' : '') + ' en efectivo con foto de comprobante');
  const from = encodeURIComponent(y + 'T05:00:00Z'), to = encodeURIComponent(L.todayEC() + 'T05:00:00Z');
  const [eds, vds] = await Promise.all([L.adminJson('/rest/v1/payment_edits?select=id&edited_at=gte.' + from + '&edited_at=lt.' + to), L.adminJson('/rest/v1/payment_voids?select=id&voided_at=gte.' + from + '&voided_at=lt.' + to)]);
  if (eds.length || vds.length) lines.push('✏️ ' + eds.length + ' corrección' + (eds.length === 1 ? '' : 'es') + ' · 🚫 ' + vds.length + ' anulación' + (vds.length === 1 ? '' : 'es'));
  if (!(await logOnce('resumen-caja', y))) return { resumen: 'ya enviado' };
  const total = pays.reduce((a, p) => a + Number(p.amount), 0);
  const body = pays.length + ' cobros · ' + money(total) + ' · ' + (lines.length ? lines.join(' · ') : '✔ Todo en orden');
  const sent = await pushTo(await ownerIds(), { title: '📋 Caja de ayer ' + fmtD(y) + (lines.length ? ' · ' + lines.length + ' novedad' + (lines.length > 1 ? 'es' : '') : ''), body, url: '/portal.html', tag: 'resumen-' + y });
  return { resumen: y, novedades: lines.length, sent };
}

// ── Entrenadores externos (052): renovación automática + avisos a Joe y al entrenador ──
async function extTrainers() {
  const list = await L.adminJson('/rest/v1/rpc/ext_trainer_renew', { method: 'POST', body: '{}' });
  const t = L.todayEC(), soon = L.addDays(t, 3), owners = await ownerIds();
  let sent = 0;
  for (const x of list || []) {
    const first = String(x.name || '').split(' ')[0];
    if (x.renovado) {
      sent += await pushTo(owners, { title: '🔁 Entrenador externo renovado', body: x.name + ' · ' + x.clientes + ' clientes activos · gratis hasta el ' + fmtD(x.end_date), url: '/portal.html', tag: 'ext-' + x.id });
      sent += await pushTo([x.id], { title: '🔁 Tu membresía se renovó', body: '¡Gracias por traer a tus clientes! Tienes ' + x.clientes + ' activos. Tu membresía gratis sigue hasta el ' + fmtD(x.end_date) + '.', url: '/portal.html', tag: 'ext-me' });
    } else if (x.activo && x.clientes < 3 && x.end_date && x.end_date >= t && x.end_date <= soon && (await logOnce('ext-bajo', x.id + ':' + x.end_date))) {
      const faltan = 3 - x.clientes;
      sent += await pushTo(owners, { title: '⚠️ Entrenador externo con ' + x.clientes + ' cliente' + (x.clientes === 1 ? '' : 's'), body: x.name + ': su membresía gratis vence el ' + fmtD(x.end_date) + ' y NO se renovará (necesita 3 clientes activos).', url: '/portal.html', tag: 'ext-' + x.id });
      sent += await pushTo([x.id], { title: '⚠️ Tu membresía gratis vence el ' + fmtD(x.end_date), body: 'Tienes ' + x.clientes + ' cliente' + (x.clientes === 1 ? '' : 's') + ' activo' + (x.clientes === 1 ? '' : 's') + '. Te falta' + (faltan === 1 ? '' : 'n') + ' ' + faltan + ' para que se renueve sola, ' + first + '.', url: '/portal.html', tag: 'ext-me' });
    }
  }
  return { externos: (list || []).length, renovados: (list || []).filter((x) => x.renovado).length, ext_push: sent };
}

// ── Aviso de comprobante nuevo al personal que puede aprobarlo ──
async function requestAlert(reqId) {
  if (!/^[0-9a-f-]{36}$/i.test(reqId)) return { status: 400, body: { error: 'Comprobante no válido' } };
  const [r] = await L.adminJson('/rest/v1/payment_requests?select=id,member_id,plan,amount,method,reference,status,created_at&id=eq.' + reqId);
  if (!r) return { status: 404, body: { error: 'Comprobante no encontrado' } };
  if (r.status !== 'pending') return { status: 200, body: { skipped: 'ya procesado' } };
  if (Date.now() - Date.parse(r.created_at) > 15 * 60e3) return { status: 200, body: { skipped: 'antiguo' } };
  if (!(await logOnce('comprobante', r.id))) return { status: 200, body: { skipped: 'ya avisado' } };
  const member = r.member_id ? await L.getProfile('id=eq.' + r.member_id) : null;
  const parts = [member ? member.full_name : 'Cliente', planName(r.plan), r.method,
    r.reference ? 'N.º ' + r.reference : null, 'Verifica en el banco y aprueba'].filter(Boolean);
  const staff = await L.adminJson('/rest/v1/profiles?select=id&active=eq.true&role=in.(propietario,admin,empleado)');
  const sent = await pushTo(staff.map((o) => o.id), { title: '🧾 Comprobante por revisar · ' + money(r.amount), body: parts.join(' · '), url: '/portal.html', tag: 'comprobante-' + r.id });
  return { status: 200, body: { ok: true, sent } };
}

// ── Tienda: pedido nuevo en línea → propietarios, administrador y recepción ──
async function shopAlert(orderId) {
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return { status: 400, body: { error: 'Pedido no válido' } };
  const [o] = await L.adminJson('/rest/v1/shop_orders?select=id,code,customer_name,total,pay_method,delivery,status,channel,created_at&id=eq.' + orderId);
  if (!o) return { status: 404, body: { error: 'Pedido no encontrado' } };
  if (o.channel !== 'app' || o.status !== 'pendiente') return { status: 200, body: { skipped: 'no aplica' } };
  if (Date.now() - Date.parse(o.created_at) > 15 * 60e3) return { status: 200, body: { skipped: 'antiguo' } };
  if (!(await logOnce('tienda', o.id))) return { status: 200, body: { skipped: 'ya avisado' } };
  const items = await L.adminJson('/rest/v1/shop_order_items?select=name,variant,qty&order_id=eq.' + o.id);
  const what = items.map((i) => i.qty + '× ' + i.name + (i.variant ? ' (' + i.variant + ')' : '')).join(', ');
  const staff = await L.adminJson('/rest/v1/profiles?select=id&active=eq.true&role=in.(propietario,admin,empleado)');
  const sent = await pushTo(staff.map((x) => x.id), { title: '🛍️ Pedido de tienda ' + o.code + ' · ' + money(o.total),
    body: [o.customer_name, what, o.pay_method, o.delivery === 'domicilio' ? 'Envío a domicilio' : 'Retira en recepción'].filter(Boolean).join(' · '), url: '/portal.html', tag: 'tienda-' + o.id });
  return { status: 200, body: { ok: true, sent } };
}
const SHOP_MSG = {
  pagado: (o) => ['✅ Pago recibido · pedido ' + o.code, 'Ya confirmamos tu pago. Te avisaremos cuando esté listo.'],
  listo: (o) => o.delivery === 'domicilio' ? ['🛵 Tu pedido ' + o.code + ' va en camino', 'Pronto llega a tu dirección.'] : ['📦 Tu pedido ' + o.code + ' está listo', 'Puedes retirarlo en la recepción de JMPERFORMANCE.'],
  entregado: (o) => ['🙌 Pedido ' + o.code + ' entregado', '¡Gracias por tu compra en la tienda de JMPERFORMANCE!'],
  cancelado: (o) => ['Pedido ' + o.code + ' cancelado', 'Si tienes dudas, escríbenos por WhatsApp.'],
};

// ── Aviso de pago anulado al propietario y al administrador (menos a quien lo anuló) ──
async function voidAlert(voidId) {
  if (!/^[0-9a-f-]{36}$/i.test(voidId)) return { status: 400, body: { error: 'Anulación no válida' } };
  const [v] = await L.adminJson('/rest/v1/payment_voids?select=*&id=eq.' + voidId);
  if (!v) return { status: 404, body: { error: 'Anulación no encontrada' } };
  if (Date.now() - Date.parse(v.voided_at) > 15 * 60e3) return { status: 200, body: { skipped: 'antiguo' } };
  if (!(await logOnce('anulado', v.id))) return { status: 200, body: { skipped: 'ya avisado' } };
  const member = v.member_id ? await L.getProfile('id=eq.' + v.member_id) : null;
  const by = v.voided_by ? await L.getProfile('id=eq.' + v.voided_by) : null;
  const who = member ? member.full_name : (v.visitor_name || 'Visitante');
  const parts = [who, planName(v.plan), v.method, by ? 'anuló ' + by.full_name.split(' ')[0] : null, 'Motivo: ' + v.reason,
    v.reset_member ? 'cliente quedó sin membresía' : null].filter(Boolean);
  const owners = (await L.adminJson('/rest/v1/profiles?select=id&active=eq.true&role=in.(propietario,admin)')).map((o) => o.id).filter((id) => id !== v.voided_by);
  const sent = await pushTo(owners, { title: '🚫 Pago anulado · ' + money(v.amount), body: parts.join(' · '), url: '/portal.html', tag: 'anulado-' + v.id });
  return { status: 200, body: { ok: true, sent } };
}

// ── Aviso de pago corregido al propietario y al administrador (menos a quien lo corrigió) ──
async function editAlert(editId) {
  if (!/^[0-9a-f-]{36}$/i.test(editId)) return { status: 400, body: { error: 'Corrección no válida' } };
  const [ed] = await L.adminJson('/rest/v1/payment_edits?select=*&id=eq.' + editId);
  if (!ed) return { status: 404, body: { error: 'Corrección no encontrada' } };
  if (Date.now() - Date.parse(ed.edited_at) > 15 * 60e3) return { status: 200, body: { skipped: 'antiguo' } };
  if (!(await logOnce('corregido', ed.id))) return { status: 200, body: { skipped: 'ya avisado' } };
  const member = ed.member_id ? await L.getProfile('id=eq.' + ed.member_id) : null;
  const by = ed.edited_by ? await L.getProfile('id=eq.' + ed.edited_by) : null;
  const a = ed.before || {}, b = ed.after || {}, ch = [];
  if (Number(a.amount) !== Number(b.amount)) ch.push(money(a.amount) + ' → ' + money(b.amount));
  if (a.method !== b.method) ch.push(a.method + ' → ' + b.method);
  if (a.plan !== b.plan) ch.push(planName(a.plan) + ' → ' + planName(b.plan));
  if (a.paid_on !== b.paid_on) ch.push('fecha ' + fmtD(a.paid_on) + ' → ' + fmtD(b.paid_on));
  if (Number(ed.debt_change)) ch.push('saldo ' + (ed.debt_change > 0 ? '+' : '−') + money(Math.abs(ed.debt_change)));
  if (ed.proof === 'nuevo') ch.push('comprobante nuevo'); else if (ed.proof === 'quitado') ch.push('comprobante quitado');
  const parts = [member ? member.full_name : 'Pase diario', ch.join(', ') || 'sin cambios', by ? 'corrigió ' + by.full_name.split(' ')[0] : null, 'Motivo: ' + ed.reason].filter(Boolean);
  const owners = (await L.adminJson('/rest/v1/profiles?select=id&active=eq.true&role=in.(propietario,admin)')).map((o) => o.id).filter((id) => id !== ed.edited_by);
  const sent = await pushTo(owners, { title: '✏️ Pago corregido', body: parts.join(' · '), url: '/portal.html', tag: 'corregido-' + ed.id });
  return { status: 200, body: { ok: true, sent } };
}

// ── Aviso de cambios en la ficha de un cliente (Editar) al propietario y al administrador ──
const ME_LABEL = { full_name: 'nombre', phone: 'teléfono', cedula: 'cédula', plan: 'plan', start_date: 'inicio', end_date: 'vence',
  routine: 'rutina', ext_trainer_id: 'entrenador externo', visits_limit: 'visitas', visits_from: 'visitas desde', hours_from: 'horario',
  balance_due: 'saldo', balance_due_by: 'plazo del saldo', active: 'cuenta' };
async function memberEditAlert(editId) {
  if (!/^[0-9a-f-]{36}$/i.test(editId)) return { status: 400, body: { error: 'Cambio no válido' } };
  const [ed] = await L.adminJson('/rest/v1/member_edits?select=*&id=eq.' + editId);
  if (!ed) return { status: 404, body: { error: 'Cambio no encontrado' } };
  if (Date.now() - Date.parse(ed.edited_at) > 15 * 60e3) return { status: 200, body: { skipped: 'antiguo' } };
  if (ed.source === 'directo') {
    // cambio hecho fuera de "Editar": si va junto a un cobro/abono/aprobación/anulación de esa persona, es normal
    await new Promise((r) => setTimeout(r, 5000));
    const t0 = new Date(Date.parse(ed.edited_at) - 3 * 60e3).toISOString(), m = 'member_id=eq.' + ed.member_id, u = encodeURIComponent(t0);
    const hits = await Promise.all([
      L.adminJson('/rest/v1/payments?select=id&' + m + '&created_by=eq.' + ed.edited_by + '&created_at=gte.' + u + '&limit=1'),
      L.adminJson('/rest/v1/payment_voids?select=id&' + m + '&voided_by=eq.' + ed.edited_by + '&voided_at=gte.' + u + '&limit=1'),
      L.adminJson('/rest/v1/payment_edits?select=id&' + m + '&edited_by=eq.' + ed.edited_by + '&edited_at=gte.' + u + '&limit=1'),
      L.adminJson('/rest/v1/payment_requests?select=id&' + m + '&reviewed_by=eq.' + ed.edited_by + '&reviewed_at=gte.' + u + '&limit=1'),
    ].map((p) => p.catch(() => [])));
    if (hits.some((h) => h.length)) return { status: 200, body: { skipped: 'va junto a un cobro' } };
  }
  if (!(await logOnce('ficha', ed.id))) return { status: 200, body: { skipped: 'ya avisado' } };
  const member = ed.member_id ? await L.getProfile('id=eq.' + ed.member_id) : null;
  const by = ed.edited_by ? await L.getProfile('id=eq.' + ed.edited_by) : null;
  const a = ed.before || {}, b = ed.after || {};
  const val = (k, v) => v == null || v === '' ? '—' : /date|_by$|_from$/.test(k) && typeof v === 'string' ? fmtD(v)
    : k === 'plan' ? planName(v) : k === 'balance_due' ? money(v) : k === 'active' ? (v ? 'activa' : 'desactivada') : String(v);
  const ch = Object.keys(b).filter((k) => k !== 'visits_from' && k !== 'hours_from').map((k) =>
    k === 'routine' || k === 'ext_trainer_id' ? ME_LABEL[k] + ' cambiado' : ME_LABEL[k] + ' ' + val(k, a[k]) + ' → ' + val(k, b[k]));
  if (!ch.length) return { status: 200, body: { skipped: 'sin cambios visibles' } };
  const who = by ? by.full_name.split(' ')[0] : 'Alguien';
  const owners = (await L.adminJson('/rest/v1/profiles?select=id&active=eq.true&role=in.(propietario,admin)')).map((o) => o.id).filter((id) => id !== ed.edited_by);
  const title = ed.source === 'directo' ? '⚠️ ' + who + ' cambió a ' + (member ? member.full_name : 'un cliente') + ' sin usar Editar' : '✏️ ' + who + ' editó a ' + (member ? member.full_name : 'un cliente');
  const sent = await pushTo(owners, { title, body: ch.join(' · '), url: '/portal.html', tag: 'ficha-' + ed.id });
  return { status: 200, body: { ok: true, sent } };
}

// ── Aviso de gasto (egreso) al propietario y al administrador (menos a quien lo registró) ──
async function expenseAlert(expId) {
  if (!/^[0-9a-f-]{36}$/i.test(expId)) return { status: 400, body: { error: 'Gasto no válido' } };
  const [x] = await L.adminJson('/rest/v1/expenses?select=id,day,amount,category,description,method,created_by,created_at,employee_id,employee_name&id=eq.' + expId);
  if (!x) return { status: 404, body: { error: 'Gasto no encontrado' } };
  if (Date.now() - Date.parse(x.created_at) > 15 * 60e3) return { status: 200, body: { skipped: 'antiguo' } };
  if (!(await logOnce('gasto', x.id))) return { status: 200, body: { skipped: 'ya avisado' } };
  const by = x.created_by ? await L.getProfile('id=eq.' + x.created_by) : null;
  const emp = x.employee_id ? await L.getProfile('id=eq.' + x.employee_id) : null;
  const empName = emp ? emp.full_name : x.employee_name;
  const parts = [x.description, x.category + (empName ? ' para ' + empName : ''), x.method, by ? 'registró ' + by.full_name.split(' ')[0] : null,
    x.day !== L.todayEC() ? 'del ' + fmtD(x.day) : null].filter(Boolean);
  const owners = (await L.adminJson('/rest/v1/profiles?select=id&active=eq.true&role=in.(propietario,admin)')).map((o) => o.id).filter((id) => id !== x.created_by);
  const sent = await pushTo(owners, { title: '🧾 Gasto · ' + money(x.amount), body: parts.join(' · '), url: '/portal.html', tag: 'gasto-' + x.id });
  return { status: 200, body: { ok: true, sent } };
}

// ── Aviso de vencimiento a los clientes (7 días antes) ──
async function reminders() {
  const target = L.addDays(L.todayEC(), REMIND_DAYS);
  const rows = await L.adminJson('/rest/v1/profiles?select=id,full_name,email,plan,end_date&role=eq.cliente&active=eq.true&end_date=eq.' + target);
  const out = { target, clients: rows.length, push: 0, email: 0, skipped: 0 };
  for (const m of rows) {
    if (!(await logOnce('venc7', m.id + ':' + m.end_date))) { out.skipped++; continue; }
    const first = String(m.full_name || '').split(' ')[0] || 'Hola';
    const body = `${first}, tu ${planName(m.plan)} vence el ${fmtD(m.end_date)}. Renueva en recepción o desde la app y sigue entrenando.`;
    out.push += await pushTo([m.id], { title: '⏳ Tu membresía vence en 7 días', body, url: '/portal.html', tag: 'venc-' + m.end_date });
    if (await emailTo(m.email, 'Tu membresía de JMPERFORMANCE vence en 7 días',
      `<div style="font-family:Arial,sans-serif;font-size:15px;color:#111"><p>Hola ${first},</p><p>Tu plan <strong>${planName(m.plan)}</strong> vence el <strong>${fmtD(m.end_date)}</strong>.</p><p>Renueva en recepción o desde tu app: <a href="https://jmperformancecoca.com/portal.html">jmperformancecoca.com/portal.html</a></p><p>¡Te esperamos! 💪<br>JMPERFORMANCE · El Coca</p></div>`)) out.email++;
  }
  return out;
}

// ── Gran apertura: viernes 11/12/2026 a las 5:30 pm ──
const OPENING = '2026-12-11';
async function apertura(slot) {
  const t = L.todayEC();
  if (t > OPENING) return { apertura: 'terminó' };
  if (!(await logOnce('apertura', t + ':' + slot))) return { apertura: 'ya enviada' };
  const days = Math.round((Date.parse(OPENING) - Date.parse(t)) / 864e5);
  let msg;
  if (days === 0) msg = slot === 'am'
    ? { title: '🔥 ¡HOY es la GRAN APERTURA!', body: 'Hoy viernes a las 5:30 pm abrimos las puertas de JMPERFORMANCE. ¡Te esperamos, no faltes! 💪' }
    : { title: '⏰ ¡Hoy a las 5:30 pm abrimos!', body: 'Gran apertura de JMPERFORMANCE en un par de horas. Trae tu energía (y a un amigo). ¡Nos vemos!' };
  else if (days === 1) msg = slot === 'am'
    ? { title: '🔥 ¡Mañana es la GRAN APERTURA!', body: 'Viernes 11 de diciembre a las 5:30 pm. Prepárate: tu membresía empieza a contar desde ese día.' }
    : { title: '💪 Mañana a las 5:30 pm', body: 'Gran apertura de JMPERFORMANCE en El Coca. Registra tu rostro en la app para entrar sin filas.' };
  else msg = slot === 'am'
    ? { title: `🔥 Faltan ${days} días para la GRAN APERTURA`, body: 'Viernes 11 de diciembre a las 5:30 pm. ¡Te esperamos en JMPERFORMANCE!' }
    : { title: '🏋️ Gran apertura · viernes 5:30 pm', body: `En ${days} días abrimos JMPERFORMANCE. Aprovecha la preventa y registra tu rostro en la app para entrar sin filas.` };
  const subs = await L.adminJson('/rest/v1/push_subscriptions?select=user_id');
  const ids = [...new Set(subs.map((x) => x.user_id))];
  const active = ids.length ? await L.adminJson('/rest/v1/profiles?select=id&active=eq.true&id=in.(' + ids.join(',') + ')') : [];
  const sent = await pushTo(active.map((x) => x.id), { ...msg, url: '/portal.html', tag: 'apertura-' + t + '-' + slot });
  return { apertura: slot, days, people: active.length, sent };
}

module.exports = async (req, res) => {
  try {
    if (req.method === 'GET') {
      if (req.query && (req.query.job === 'reminders' || req.query.job === 'apertura')) {
        const secret = process.env.CRON_SECRET;
        if (secret && req.headers.authorization !== 'Bearer ' + secret) return res.status(401).json({ error: 'No autorizado' });
        if (!L.SERVICE_KEY) return res.status(503).json({ error: 'Falta SUPABASE_SERVICE_ROLE_KEY' });
        if (req.query.job === 'apertura') return res.status(200).json(await apertura('pm'));
        const ap = await apertura('am').catch((e) => ({ apertura: 'error: ' + e.message }));
        const rs = await cajaResumen().catch((e) => ({ resumen: 'error: ' + e.message }));
        const ex = await extTrainers().catch((e) => ({ externos: 'error: ' + e.message }));
        return res.status(200).json({ ...(await reminders()), ...ap, ...rs, ...ex });
      }
      return res.status(200).json({ push: pushReady(), publicKey: process.env.VAPID_PUBLIC_KEY || null });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
    if (!L.SERVICE_KEY) return res.status(503).json({ error: 'Falta SUPABASE_SERVICE_ROLE_KEY' });
    const b = req.body || {};

    if (b.test) {   // prueba: a mis propios dispositivos
      const user = await L.userFromRequest(req);
      if (!user) return res.status(401).json({ error: 'Debes iniciar sesión' });
      if (!pushReady()) return res.status(503).json({ error: 'Faltan las claves de notificaciones en Vercel (VAPID)' });
      const sent = await pushTo([user.id], { title: '✅ Notificaciones activadas', body: 'Así te llegarán los avisos de JMPERFORMANCE.', url: '/portal.html', tag: 'prueba' });
      return res.status(200).json({ ok: true, sent });
    }
    if (b.broadcast) {   // aviso del propietario a todos los clientes
      const user = await L.userFromRequest(req);
      if (!user) return res.status(401).json({ error: 'Debes iniciar sesión' });
      const caller = await L.getProfile('id=eq.' + user.id);
      if (!caller || !caller.active || !['propietario', 'admin'].includes(caller.role)) return res.status(403).json({ error: 'Solo el propietario puede enviar avisos' });
      if (!pushReady()) return res.status(503).json({ error: 'Faltan las claves de notificaciones en Vercel (VAPID)' });
      const title = String(b.broadcast.title || '').trim().slice(0, 80), body = String(b.broadcast.body || '').trim().slice(0, 400);
      if (!title || !body) return res.status(400).json({ error: 'Escribe el título y el mensaje' });
      const ids = (await L.adminJson('/rest/v1/profiles?select=id&active=eq.true&role=eq.cliente')).map((p) => p.id);
      const devices = ids.length ? (await L.adminJson('/rest/v1/push_subscriptions?select=user_id&user_id=in.(' + ids.join(',') + ')')) : [];
      const sent = await pushTo(ids, { title, body, url: '/portal.html', tag: 'aviso-' + Date.now() });
      return res.status(200).json({ ok: true, sent, people: new Set(devices.map((d) => d.user_id)).size, clients: ids.length });
    }
    if (b.shop_order_id) {
      const r = await shopAlert(String(b.shop_order_id));
      return res.status(r.status).json(r.body);
    }
    if (b.shop_status) {   // el personal cambió el estado de un pedido → aviso al cliente
      const user = await L.userFromRequest(req);
      if (!user) return res.status(401).json({ error: 'Debes iniciar sesión' });
      const caller = await L.getProfile('id=eq.' + user.id);
      if (!caller || !caller.active || !['empleado', 'propietario', 'admin'].includes(caller.role)) return res.status(403).json({ error: 'Sin permiso' });
      const id = String(b.shop_status.id || '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Pedido no válido' });
      const [o] = await L.adminJson('/rest/v1/shop_orders?select=id,code,member_id,status,delivery&id=eq.' + id);
      if (!o || !o.member_id || !SHOP_MSG[o.status]) return res.status(200).json({ skipped: 'sin aviso' });
      if (!(await logOnce('tienda-' + o.status, o.id))) return res.status(200).json({ skipped: 'ya avisado' });
      const [title, body] = SHOP_MSG[o.status](o);
      const sent = await pushTo([o.member_id], { title, body, url: '/portal.html?tienda', tag: 'tienda-' + o.id });
      return res.status(200).json({ ok: true, sent });
    }
    if (b.payment_id) {
      const r = await paymentAlert(String(b.payment_id));
      return res.status(r.status).json(r.body);
    }
    if (b.request_id) {
      const r = await requestAlert(String(b.request_id));
      return res.status(r.status).json(r.body);
    }
    if (b.expense_id) {
      const r = await expenseAlert(String(b.expense_id));
      return res.status(r.status).json(r.body);
    }
    if (b.closure_id) {
      const r = await closureAlert(String(b.closure_id));
      return res.status(r.status).json(r.body);
    }
    if (b.proof_id) {
      const r = await proofAlert(String(b.proof_id));
      return res.status(r.status).json(r.body);
    }
    if (b.edit_id) {
      const r = await editAlert(String(b.edit_id));
      return res.status(r.status).json(r.body);
    }
    if (b.member_edit_id) {
      const r = await memberEditAlert(String(b.member_edit_id));
      return res.status(r.status).json(r.body);
    }
    if (b.void_id) {
      const r = await voidAlert(String(b.void_id));
      return res.status(r.status).json(r.body);
    }
    return res.status(400).json({ error: 'Petición no válida' });
  } catch (e) {
    return res.status(500).json({ error: 'Error del servidor: ' + e.message });
  }
};
