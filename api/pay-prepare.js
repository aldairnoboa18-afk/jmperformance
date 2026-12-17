// Inicia un pago con PayPhone (botón por redirección).
//  GET  → { enabled, surchargePct, plans } para mostrar precios.
//  POST → crea la orden y devuelve la URL de PayPhone a donde redirigir al cliente.
// Variables en Vercel: PAYPHONE_TOKEN, PAYPHONE_STORE_ID, (opcional) PAYPHONE_RECARGO_PCT
const L = require('./_lib');
const crypto = require('crypto');
// código de orden difícil de adivinar (6 caracteres aleatorios criptográficos)
const rnd6 = () => Array.from({ length: 6 }, () => '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'[crypto.randomInt(36)]).join('');

const PREPARE_URL = process.env.PAYPHONE_PREPARE_URL || 'https://pay.payphonetodoesposible.com/api/button/Prepare';
const enabled = () => !!(process.env.PAYPHONE_TOKEN && process.env.PAYPHONE_STORE_ID && L.SERVICE_KEY);

function phoneE164(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('593')) return '+' + d;
  if (d.startsWith('0')) d = d.slice(1);
  return d.length === 9 ? '+593' + d : '';
}

// ── Cobro con tarjeta desde RECEPCIÓN (054): monto libre (p. ej. la mitad del plan), sin datáfono ──
//    No toca la membresía: recepción registra el cobro (pago en 2 formas) y la orden se enlaza a ese pago.
async function cobroRecepcion(req, res, b) {
  const user = await L.userFromRequest(req);
  const staff = user ? await L.getProfile('id=eq.' + user.id) : null;
  if (!staff || !['empleado', 'propietario', 'admin'].includes(staff.role)) return res.status(403).json({ error: 'Solo recepción puede generar cobros' });
  const base = Math.round((parseFloat(String(b.amount || '').replace(',', '.')) || 0) * 100);
  if (base < 100 || base > 100000) return res.status(400).json({ error: 'Monto no válido (entre $1 y $1000)' });
  const conRecargo = b.recargo !== false;
  const surcharge = conRecargo ? Math.round(base * L.surchargePct() / 100) : 0, total = base + surcharge;
  const member = b.member_id && /^[0-9a-f-]{36}$/i.test(b.member_id) ? await L.getProfile('id=eq.' + b.member_id) : null;
  const name = String((member && member.full_name) || b.name || 'Cliente').trim().slice(0, 80);
  const realEmail = member && member.email && member.email.indexOf('@sin-correo.') < 0 ? member.email : null;
  const id = 'R' + Date.now().toString(36).toUpperCase() + rnd6();
  await L.adminJson('/rest/v1/orders', {
    method: 'POST', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ id, kind: 'cobro', plan: String(b.plan || 'cobro').slice(0, 8), base_cents: base, surcharge_cents: surcharge, amount_cents: total,
      full_name: name, email: realEmail, phone: (member && member.phone) || null, cedula: (member && member.cedula) || null,
      member_id: member ? member.id : null, created_by: staff.id, status: 'pending' }),
  });
  const origin = L.siteOrigin(req);
  const r = await fetch(PREPARE_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + process.env.PAYPHONE_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: total, amountWithoutTax: total, currency: 'USD', clientTransactionId: id, storeId: process.env.PAYPHONE_STORE_ID,
      reference: ('JMPERFORMANCE · ' + name).slice(0, 100), responseUrl: origin + '/pago.html',
      cancellationUrl: origin + '/pago.html?cancelado=1&clientTransactionId=' + id, lang: 'es' }),
  });
  let j = {};
  try { j = await r.json(); } catch (_) {}
  if (!r.ok || !j.payWithCard) {
    const msg = j.message || j.Message || ('PayPhone respondió ' + r.status);
    await L.admin('/rest/v1/orders?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ status: 'error', error: 'Prepare: ' + msg }) });
    return res.status(502).json({ error: 'No se pudo generar el cobro: ' + msg });
  }
  await L.admin('/rest/v1/orders?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ payphone_payment_id: String(j.paymentId || '') }) });
  return res.status(200).json({ orderId: id, url: j.payWithCard, base: base / 100, surcharge: surcharge / 100, total: total / 100 });
}

module.exports = async (req, res) => {
  if (req.method === 'GET') {
    return res.status(200).json({
      enabled: enabled(),
      surchargePct: L.surchargePct(),
      plans: L.PLANS.filter((p) => L.planOnSale(p, L.todayEC())).map((p) => ({ id: p.id, name: p.name, months: p.months, days: p.days || null, visits: p.visits || null, ...L.quote(p) })),
    });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!enabled()) return res.status(503).json({ error: 'El pago con tarjeta aún no está activado. Usa transferencia por ahora.' });

  try {
    const b = req.body || {};
    if (b.cobro) return await cobroRecepcion(req, res, b);
    const plan = L.findPlan(b.plan);
    if (!plan) return res.status(400).json({ error: 'Plan no válido' });
    if (!L.planOnSale(plan, L.todayEC())) return res.status(400).json({ error: plan && plan.disabled ? 'Ese plan no está disponible por ahora. Elige otro.' : 'La preventa terminó el sábado 19/12. Elige uno de los planes vigentes.' });

    // ¿Cliente con sesión (renovación desde el portal) o cliente nuevo?
    let member = null;
    const user = await L.userFromRequest(req);
    if (user) member = await L.getProfile('id=eq.' + user.id);

    const data = member
      ? { full_name: member.full_name, email: member.email, phone: member.phone, cedula: member.cedula }
      : {
          full_name: String(b.full_name || '').trim(),
          email: String(b.email || '').trim().toLowerCase(),
          phone: String(b.phone || '').trim(),
          cedula: String(b.cedula || '').replace(/\D/g, ''),
        };
    if (!member) {
      if (data.full_name.length < 3) return res.status(400).json({ error: 'Escribe tu nombre completo' });
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email)) return res.status(400).json({ error: 'Correo no válido' });
      if (!phoneE164(data.phone)) return res.status(400).json({ error: 'Teléfono no válido (ej: 0991234567)' });
      if (!/^\d{10}(\d{3})?$/.test(data.cedula)) return res.status(400).json({ error: 'Cédula no válida (10 dígitos) o RUC (13)' });
    }

    const q = L.quote(plan);
    const id = 'J' + Date.now().toString(36).toUpperCase() + rnd6(); // 15 caracteres
    await L.adminJson('/rest/v1/orders', {
      method: 'POST', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        id, plan: plan.id, base_cents: q.base, surcharge_cents: q.surcharge, amount_cents: q.total,
        full_name: data.full_name, email: data.email, phone: data.phone, cedula: data.cedula,
        member_id: member ? member.id : null, status: 'pending',
      }),
    });

    const origin = L.siteOrigin(req);
    const body = {
      amount: q.total,
      amountWithoutTax: q.total,
      currency: 'USD',
      clientTransactionId: id,
      storeId: process.env.PAYPHONE_STORE_ID,
      reference: (plan.name + ' · ' + data.full_name).slice(0, 100),
      responseUrl: origin + '/pago.html',
      cancellationUrl: origin + '/pago.html?cancelado=1&clientTransactionId=' + id,
      email: data.email || undefined,
      phoneNumber: phoneE164(data.phone) || undefined,
      documentId: data.cedula || undefined,
      lang: 'es',
    };
    const r = await fetch(PREPARE_URL, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.PAYPHONE_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    let j = {};
    try { j = await r.json(); } catch (_) {}
    if (!r.ok || !j.payWithCard) {
      const msg = j.message || j.Message || ('PayPhone respondió ' + r.status);
      await L.admin('/rest/v1/orders?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ status: 'error', error: 'Prepare: ' + msg }) });
      return res.status(502).json({ error: 'No se pudo iniciar el pago: ' + msg });
    }
    await L.admin('/rest/v1/orders?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ payphone_payment_id: String(j.paymentId || '') }) });
    return res.status(200).json({ orderId: id, url: j.payWithCard, payphoneUrl: j.payWithPayPhone || null });
  } catch (e) {
    return res.status(500).json({ error: 'Error del servidor: ' + e.message });
  }
};
