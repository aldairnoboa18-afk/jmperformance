// Utilidades compartidas por las funciones del servidor.
// (En Vercel, los archivos de /api que empiezan con "_" no se publican como endpoints.)
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://mqxlteaneroqxduxqdit.supabase.co';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Planes (deben coincidir con los de index.html y portal.html)
const PLANS = [
  { id: 'm1', name: 'Membresía — 1 Mes', months: 1, price: 35 },
  { id: 'm2', name: 'Membresía — 2 Meses', months: 2, price: 60 },
  { id: 'm3', name: 'Membresía — Trimestral', months: 3, price: 81 },
  { id: 'p1', name: 'Preventa — 1 mes', months: 1, price: 25 },
  { id: 'p2', name: 'Preventa — 2 meses', months: 2, price: 45 },
  { id: 'p3', name: 'Preventa — 3 meses', months: 3, price: 60 },
  { id: 'p6', name: 'Preventa — 6 meses', months: 6, price: 110 },
  { id: 'p12', name: 'Preventa — 12 meses', months: 12, price: 210 },
  // Plan especial por visitas: 25 ingresos (1 por día) dentro de 60 días
  { id: 'f60', name: 'FLEX 60 — 25 visitas', months: 0, days: 60, visits: 25, price: 50 },
  // Plan de horario reducido: lunes a sábado de 10:00 a 14:00
  { id: 'o1', name: 'OFF-PEAK — 1 mes', months: 1, price: 25, offpeak: true },
];
// Horario OFF-PEAK (hora de Ecuador). También en portal.html, en el terminal (agente) y en 013_offpeak.sql
const OFFPEAK = { days: [1, 2, 3, 4, 5, 6], from: '10:00', to: '14:00', label: 'Lunes a sábado, 10:00 a 14:00' };   // 1 = lunes … 7 = domingo
// Inauguración: viernes 11/12/2026 a las 17:30. Toda membresía comprada antes empieza a contar ese día
// (nadie pierde días con el gimnasio cerrado). También en portal.html y terminos.html.
const OPENING_DAY = '2026-12-11';
const fromOpening = (d) => (d < OPENING_DAY ? OPENING_DAY : d);
const PREVENTA_END = '2026-12-11';   // fin original de la cuenta regresiva (la preventa ahora la apaga el propietario: 031_preventa_interruptor.sql)
// ¿Sigue la preventa? La apaga el propietario desde la app (Resumen → Preventa). Si no se puede leer, sigue activa.
async function preventaActive() {
  try {
    const [r] = await adminJson('/rest/v1/app_settings?select=value&key=eq.preventa');
    return !r || !r.value || r.value.active !== false;
  } catch (e) { return true; }
}
const planOnSale = (p, preventa) => !!p && (p.id[0] !== 'p' || !!preventa);
const findPlan = (v) => PLANS.find((p) => p.id === v || p.name.toLowerCase() === String(v || '').toLowerCase());

// Recargo por pago con tarjeta, en % (Vercel → PAYPHONE_RECARGO_PCT). 0 si no está configurado.
function surchargePct() {
  const v = parseFloat(String(process.env.PAYPHONE_RECARGO_PCT || '0').replace(',', '.'));
  return Number.isFinite(v) && v >= 0 && v < 50 ? v : 0;
}
function quote(plan) {
  const base = Math.round(plan.price * 100);
  const surcharge = Math.round((base * surchargePct()) / 100);
  return { base, surcharge, total: base + surcharge }; // centavos
}

function admin(path, init = {}) {
  return fetch(SUPABASE_URL + path, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: 'Bearer ' + SERVICE_KEY,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
}
async function adminJson(path, init) {
  const r = await admin(path, init);
  let j = null;
  try { j = await r.json(); } catch (_) {}
  if (!r.ok) {
    const msg = (j && (j.msg || j.message || j.error_description || j.error)) || 'Error ' + r.status;
    const e = new Error(msg); e.status = r.status; throw e;
  }
  return j;
}

// Usuario dueño del token de sesión (o null)
async function userFromRequest(req) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const r = await fetch(SUPABASE_URL + '/auth/v1/user', { headers: { apikey: SERVICE_KEY, Authorization: 'Bearer ' + token } });
  return r.ok ? r.json() : null;
}
async function getProfile(filter) {
  const rows = await adminJson('/rest/v1/profiles?select=*&' + filter);
  return rows[0] || null;
}

// Fechas en hora de Ecuador (UTC-5, sin horario de verano)
const todayEC = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
function addMonths(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  const r = new Date(Date.UTC(y, m - 1 + n, Math.min(d, last)));
  return r.toISOString().slice(0, 10);
}

function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// Fechas y visitas que deja una compra. MISMA regla que planPeriod() en portal.html.
//  · Mensual: si tiene membresía vigente se extiende desde su vencimiento (y pasa a ser sin límite de visitas).
//  · FLEX 60 con FLEX vigente: empieza hoy, 60 días, 25 visitas + las que le quedaban.
//  · FLEX 60 con mensual vigente: el FLEX empieza al día siguiente de que venza la mensual.
//  · FLEX 60 sin membresía: empieza hoy (o en `start`), 60 días, 25 visitas.
//  · OFF-PEAK con OFF-PEAK vigente: se extiende 1 mes desde su vencimiento.
//  · OFF-PEAK con otra membresía vigente: el horario reducido empieza al día siguiente de que venza (hours_from).
function planPeriod(plan, m, t, start) {
  m = m || {};
  const active = !!(m.end_date && m.end_date >= t);
  const r = periodCore(plan, m, t, start, active);
  return { ...r, hours_from: r.hours_from || null };
}
function periodCore(plan, m, t, start, active) {
  if (plan.offpeak) {
    if (active && m.plan === plan.id && m.hours_from)
      return { start_date: m.start_date || t, end_date: addMonths(m.end_date, plan.months), visits_limit: null, visits_from: null, hours_from: m.hours_from };
    if (active)
      return { start_date: m.start_date || t, end_date: addMonths(m.end_date, plan.months), visits_limit: null, visits_from: null, hours_from: addDays(m.end_date, 1) };
    const s = fromOpening(start || t);
    return { start_date: s, end_date: addMonths(s, plan.months), visits_limit: null, visits_from: null, hours_from: s };
  }
  if (plan.visits) {
    if (active && m.visits_limit != null) {
      if (m.visits_from && m.visits_from > t)   // FLEX que aún no empieza (sigue en su mensual): se acumula
        return { start_date: m.start_date || t, end_date: addDays(m.end_date, plan.days), visits_limit: m.visits_limit + plan.visits, visits_from: m.visits_from };
      const left = Math.max(0, m.visits_limit - (m.visits_used || 0));
      return { start_date: t, end_date: addDays(t, plan.days), visits_limit: plan.visits + left, visits_from: t };
    }
    if (active) {
      const from = addDays(m.end_date, 1);
      return { start_date: m.start_date || t, end_date: addDays(from, plan.days), visits_limit: plan.visits, visits_from: from };
    }
    const s = fromOpening(start || t);
    return { start_date: s, end_date: addDays(s, plan.days), visits_limit: plan.visits, visits_from: s };
  }
  if (active) return { start_date: m.start_date || t, end_date: addMonths(m.end_date, plan.months), visits_limit: null, visits_from: null };
  const s = fromOpening(start || t);
  return { start_date: s, end_date: addMonths(s, plan.months), visits_limit: null, visits_from: null };
}

// Hora de Ecuador de un instante: { date: 'YYYY-MM-DD', hm: 'HH:MM', dow: 1..7 (lunes..domingo) }
function ecClock(ms) {
  const d = new Date(ms - 5 * 3600e3);
  return { date: d.toISOString().slice(0, 10), hm: d.toISOString().slice(11, 16), dow: d.getUTCDay() || 7 };
}
// ¿El horario OFF-PEAK le impide entrar en ese instante? (false si no es OFF-PEAK o aún no aplica)
function offpeakBlocked(m, ms) {
  if (!m || m.plan !== 'o1' || !m.hours_from) return false;
  const c = ecClock(ms);
  if (c.date < m.hours_from || (m.end_date && c.date > m.end_date)) return false;
  return !OFFPEAK.days.includes(c.dow) || c.hm < OFFPEAK.from || c.hm > OFFPEAK.to;
}

// Abonos: saldo pendiente vencido (no pagó dentro de los 15 días) → no puede entrar
const DEBT_DAYS = 7;   // plazo para pagar el saldo (también en portal.html)
function debtBlocked(m, t) {
  return !!(m && Number(m.balance_due) > 0 && m.balance_due_by && t > m.balance_due_by);
}

// ¿Un cliente FLEX ya no puede entrar en la fecha t? (usó todas sus visitas y no vino ese mismo día)
function flexBlocked(m, t) {
  if (!m || m.visits_limit == null || !m.visits_from || t < m.visits_from || !m.end_date || t > m.end_date) return false;
  return (m.visits_used || 0) >= m.visits_limit && m.visits_last !== t;
}

const siteOrigin = (req) => process.env.SITE_URL || 'https://' + req.headers.host;

module.exports = { SERVICE_KEY, PLANS, OFFPEAK, PREVENTA_END, preventaActive, planOnSale, findPlan, surchargePct, quote, admin, adminJson, userFromRequest, getProfile, todayEC, addMonths, addDays, planPeriod, flexBlocked, debtBlocked, DEBT_DAYS, ecClock, offpeakBlocked, siteOrigin };
