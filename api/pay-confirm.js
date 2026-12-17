// Confirma un pago con PayPhone y activa la membresía.
// Se llama desde pago.html cuando PayPhone devuelve al cliente (?id=...&clientTransactionId=...).
// IMPORTANTE: PayPhone reversa el cobro si no se confirma dentro de 5 minutos.
const crypto = require('crypto');
const L = require('./_lib');

const CONFIRM_URL = process.env.PAYPHONE_CONFIRM_URL || 'https://pay.payphonetodoesposible.com/api/button/V2/Confirm';

const patchOrder = (id, data) =>
  L.admin('/rest/v1/orders?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(data) });

function summary(order, extra) {
  const plan = L.findPlan(order.plan) || {};
  return { status: order.status, orderId: order.id, plan: plan.name, amount: order.amount_cents / 100, name: order.full_name, email: order.email, ...extra };
}
// Consulta repetida de una orden ya procesada: solo el primer nombre y el correo oculto (no revelar datos con solo el código)
function brief(order, extra) {
  const s = summary(order, extra), e = String(s.email || '');
  s.name = String(s.name || '').split(' ')[0];
  s.email = e ? e.slice(0, 2) + '•••' + e.slice(e.indexOf('@')) : null;
  return s;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!process.env.PAYPHONE_TOKEN || !L.SERVICE_KEY) return res.status(503).json({ error: 'Pagos con tarjeta no activados' });

  const b = req.body || {};
  const orderId = String(b.clientTransactionId || '');
  const ppId = parseInt(b.id, 10);
  if (!/^[A-Z0-9]{6,20}$/.test(orderId)) return res.status(400).json({ error: 'Orden no válida' });

  try {
    const [order] = await L.adminJson('/rest/v1/orders?select=*&id=eq.' + orderId);
    if (!order) return res.status(404).json({ error: 'Orden no encontrada' });
    if (order.status === 'paid' && order.kind === 'cobro') return res.status(200).json(brief(order, { cobro: true }));
    if (order.status === 'paid') {
      const m = order.member_id ? await L.getProfile('id=eq.' + order.member_id) : null;
      return res.status(200).json(brief(order, { end_date: m && m.end_date }));
    }
    if (['canceled', 'error'].includes(order.status)) return res.status(200).json(brief(order, { error: order.error }));
    if (b.cancelado || !Number.isFinite(ppId)) {
      await patchOrder(orderId, { status: 'canceled', error: 'Cancelado por el cliente' });
      return res.status(200).json(summary({ ...order, status: 'canceled' }));
    }

    // Bloquear la orden para que no se procese dos veces
    const locked = await L.adminJson('/rest/v1/orders?id=eq.' + orderId + '&status=eq.pending', {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ status: 'processing' }),
    });
    if (!locked.length) return res.status(202).json({ status: 'processing' });

    // 1. Confirmar con PayPhone
    const r = await fetch(CONFIRM_URL, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.PAYPHONE_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: ppId, clientTxId: orderId }),
    });
    let t = {};
    try { t = await r.json(); } catch (_) {}
    const approved = r.ok && (t.statusCode === 3 || t.transactionStatus === 'Approved');
    const pp = { payphone_id: String(ppId), payphone_status: String(t.transactionStatus || t.statusCode || r.status), payphone_auth: t.authorizationCode || null };

    if (!approved) {
      const msg = t.message || (t.statusCode === 2 ? 'Pago cancelado o rechazado' : 'PayPhone no aprobó el pago');
      await patchOrder(orderId, { ...pp, status: t.statusCode === 2 ? 'canceled' : 'error', error: msg });
      return res.status(200).json(summary({ ...order, status: t.statusCode === 2 ? 'canceled' : 'error' }, { error: msg }));
    }
    if (Number(t.amount) !== order.amount_cents || (t.clientTransactionId && t.clientTransactionId !== orderId)) {
      const msg = `Monto o referencia no coinciden (PayPhone: ${t.amount}, orden: ${order.amount_cents})`;
      await patchOrder(orderId, { ...pp, status: 'error', error: msg });
      return res.status(200).json(summary({ ...order, status: 'error' }, { error: 'El pago no coincide con la orden. Contáctanos por WhatsApp con el código ' + orderId }));
    }

    // 2a. Cobro de recepción (054): solo se marca pagado; recepción lo registra en el portal
    if (order.kind === 'cobro') {
      await patchOrder(orderId, { ...pp, status: 'paid', paid_at: new Date().toISOString(), error: null });
      return res.status(200).json(summary({ ...order, status: 'paid' }, { cobro: true }));
    }

    // 2. Pago aprobado → buscar o crear la cuenta del cliente
    try {
      const plan = L.findPlan(order.plan);
      let member = order.member_id ? await L.getProfile('id=eq.' + order.member_id) : null;
      if (!member && order.email) member = await L.getProfile('email=eq.' + encodeURIComponent(order.email));
      // ya estaba registrado con otro correo (p. ej. lo inscribió recepción): se usa su cuenta por la cédula
      const ced = String(order.cedula || '').replace(/\D/g, '');
      if (!member && ced.length >= 10) member = await L.getProfile('role=eq.cliente&cedula=eq.' + encodeURIComponent(ced));
      let newAccount = false;
      if (!member) {
        const created = await L.adminJson('/auth/v1/admin/users', {
          method: 'POST',
          body: JSON.stringify({
            email: order.email,
            password: crypto.randomBytes(24).toString('base64url'),
            email_confirm: true,
            user_metadata: { full_name: order.full_name, phone: order.phone, cedula: order.cedula },
          }),
        });
        member = await L.getProfile('id=eq.' + created.id);
        newAccount = true;
      }

      // 3. Extender la membresía (mensual o FLEX 60, misma regla que recepción)
      const today = L.todayEC();
      const per = L.planPeriod(plan, member, today);
      const end = per.end_date;
      const patch = (body) => L.admin('/rest/v1/profiles?id=eq.' + member.id, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(body) });
      let pr = await patch({ plan: plan.id, ...per });
      if (!pr.ok && pr.status === 400 && !plan.visits && !plan.offpeak) pr = await patch({ plan: plan.id, start_date: per.start_date, end_date: per.end_date });   // falta 011/013 en Supabase
      if (!pr.ok) throw new Error('No se pudo actualizar la membresía (' + pr.status + ')');

      // 4. Registrar el pago (aparece en Pagos y Reportes)
      //    Ingreso = precio del plan (lo que recibe el gimnasio). El recargo es la comisión de PayPhone:
      //    se anota en la nota, pero no cuenta como ingreso.
      const recargo = order.surcharge_cents
        ? ` · pagó $${(order.amount_cents / 100).toFixed(2)} con tarjeta (recargo $${(order.surcharge_cents / 100).toFixed(2)} de PayPhone)` : '';
      await L.adminJson('/rest/v1/payments', {
        method: 'POST', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          member_id: member.id, amount: (order.base_cents || order.amount_cents) / 100, plan: plan.id, method: 'PayPhone',
          paid_on: today, note: (newAccount || !member.end_date ? 'Inscripción' : 'Renovación') + recargo,
        }),
      });

      // 5. Cuenta nueva → enlace de un solo uso para crear su contraseña
      let setPasswordUrl = null;
      if (newAccount) {
        try {
          const link = await L.adminJson('/auth/v1/admin/generate_link', {
            method: 'POST',
            body: JSON.stringify({ type: 'recovery', email: order.email, redirect_to: L.siteOrigin(req) + '/portal.html' }),
          });
          setPasswordUrl = link.action_link || (link.properties && link.properties.action_link) || null;
        } catch (_) { /* el cliente puede usar "¿Olvidaste tu contraseña?" */ }
      }

      await patchOrder(orderId, { ...pp, status: 'paid', member_id: member.id, paid_at: new Date().toISOString(), error: null });
      return res.status(200).json(summary({ ...order, status: 'paid' }, { end_date: end, newAccount, setPasswordUrl }));
    } catch (e) {
      await patchOrder(orderId, { ...pp, status: 'error', error: 'Pago aprobado pero no se activó: ' + e.message });
      return res.status(200).json(summary({ ...order, status: 'error' }, {
        approved: true,
        error: 'Tu pago fue aprobado, pero hubo un problema al activar tu membresía. Escríbenos por WhatsApp con el código ' + orderId + ' y lo resolvemos de inmediato.',
      }));
    }
  } catch (e) {
    return res.status(500).json({ error: 'Error del servidor: ' + e.message });
  }
};
