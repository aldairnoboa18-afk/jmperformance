// Rostros para el terminal: fotos que los clientes (o recepción) tomaron desde la app.
// El agente biométrico del gimnasio las descarga, las carga en el terminal Hikvision
// y avisa si el terminal las aceptó.
//
//  GET  /api/device-faces             (x-device-key)
//       → { ok, faces: [ { uid, no, code, name, action: 'upload'|'remove', photo, stamp } ] }   (máx. 5 por vez)
//  POST /api/device-faces             (x-device-key)
//       { uid, stamp, ok: true }                 → rostro cargado (o quitado) en el terminal
//       { uid, stamp, ok: false, error: '...' }  → el terminal no aceptó la foto (el cliente debe repetirla)
//  "stamp" (updated_at) evita marcar como lista una foto que el cliente reemplazó mientras se enviaba.
//
//  Registro en el torniquete pedido por recepción (clientes sin celular, huellas):
//  el GET también trae  enroll: { id, uid, no, code, name, kind: 'face'|'finger', finger_no } | null
//  POST { enroll: id, status: 'working'|'ok'|'error', message, photo? }  → avance / resultado
//       (photo = rostro capturado por el terminal, data:image/jpeg;base64,... se respalda en face_photos)
//       responde { ok, cancelled: true } si recepción la anuló.
const crypto = require('crypto');
const L = require('./_lib');

function sameKey(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const UUID = /^[0-9a-f-]{36}$/i;
const ENROLL_MAX_MIN = 4;   // si nadie se registra en 4 minutos, la solicitud vence

async function nextEnroll() {
  const json = { 'Content-Type': 'application/json' };
  try {
    const old = new Date(Date.now() - ENROLL_MAX_MIN * 60e3).toISOString();
    await L.admin('/rest/v1/enroll_requests?status=in.(pending,working)&created_at=lt.' + old, { method: 'PATCH', headers: json,
      body: JSON.stringify({ status: 'error', message: 'Venció: nadie se registró en el torniquete a tiempo. Vuelva a intentarlo.', updated_at: new Date().toISOString() }) });
    const rows = await L.adminJson('/rest/v1/enroll_requests?select=id,member_id,kind,finger_no&status=in.(pending,working)&order=created_at&limit=1');
    if (!rows.length) return null;
    const r = rows[0];
    const p = (await L.adminJson('/rest/v1/profiles?select=code,full_name&id=eq.' + r.member_id))[0];
    const mt = p && /^JMP0*(\d+)$/i.exec(String(p.code || '').trim());
    if (!mt) {
      await L.admin('/rest/v1/enroll_requests?id=eq.' + r.id, { method: 'PATCH', headers: json, body: JSON.stringify({ status: 'error', message: 'La persona no tiene código JMP', updated_at: new Date().toISOString() }) });
      return null;
    }
    return { id: r.id, uid: r.member_id, no: mt[1], code: p.code, name: p.full_name || p.code, kind: r.kind, finger_no: r.finger_no };
  } catch (e) {
    if (/enroll_requests/.test(e.message)) return null;   // falta 024_registro_torniquete.sql
    throw e;
  }
}

async function updateEnroll(b) {
  const id = Number(b.enroll);
  if (!Number.isInteger(id) || !['working', 'ok', 'error'].includes(b.status)) return { status: 400, body: { ok: false, error: 'Datos no válidos' } };
  const cur = (await L.adminJson('/rest/v1/enroll_requests?select=member_id,kind,status,created_by&id=eq.' + id))[0];
  if (!cur) return { status: 200, body: { ok: true, cancelled: true } };
  if (!['pending', 'working'].includes(cur.status)) return { status: 200, body: { ok: true, cancelled: cur.status === 'cancel' } };
  const now = new Date().toISOString(), json = { 'Content-Type': 'application/json' };
  await L.admin('/rest/v1/enroll_requests?id=eq.' + id, { method: 'PATCH', headers: json,
    body: JSON.stringify({ status: b.status, message: String(b.message || '').slice(0, 300), updated_at: now }) });
  // rostro capturado por el terminal → respaldo en face_photos (queda "Listo", no se vuelve a enviar)
  if (b.status === 'ok' && cur.kind === 'face') {
    const photo = /^data:image\/jpeg;base64,/.test(String(b.photo || '')) && String(b.photo).length <= 400000 ? String(b.photo) : '';
    await L.admin('/rest/v1/face_photos?on_conflict=member_id', { method: 'POST', headers: { ...json, Prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify({ member_id: cur.member_id, photo, status: 'ok', error: '', consent_at: now, consent_by: cur.created_by, sent_at: now, updated_at: now }) });
  }
  return { status: 200, body: { ok: true } };
}

module.exports = async (req, res) => {
  if (!process.env.DEVICE_KEY || !L.SERVICE_KEY) return res.status(503).json({ ok: false, error: 'Integración de equipos no configurada (falta DEVICE_KEY)' });
  if (!sameKey(req.headers['x-device-key'], process.env.DEVICE_KEY)) return res.status(401).json({ ok: false, error: 'Clave del equipo no válida' });
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const rows = await L.adminJson('/rest/v1/face_photos?select=member_id,photo,status,updated_at&status=in.(pending,remove)&order=updated_at&limit=5');
      const enroll = await nextEnroll();
      if (!rows.length) return res.status(200).json({ ok: true, faces: [], enroll });
      const ids = rows.map((r) => r.member_id).join(',');
      const people = await L.adminJson('/rest/v1/profiles?select=id,code,full_name&id=in.(' + ids + ')');
      const byId = Object.fromEntries(people.map((p) => [p.id, p]));
      const faces = [];
      for (const r of rows) {
        const p = byId[r.member_id], mt = p && /^JMP0*(\d+)$/i.exec(String(p.code || '').trim());
        if (!mt) {   // sin código no se puede cargar en el terminal
          await L.admin('/rest/v1/face_photos?member_id=eq.' + r.member_id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'error', error: 'La persona no tiene código JMP', sent_at: new Date().toISOString() }) });
          continue;
        }
        faces.push({ uid: r.member_id, no: mt[1], code: p.code, name: p.full_name || p.code, action: r.status === 'remove' ? 'remove' : 'upload', photo: r.status === 'remove' ? '' : r.photo, stamp: r.updated_at });
      }
      return res.status(200).json({ ok: true, faces, enroll });
    }
    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      if (b.enroll !== undefined) { const r = await updateEnroll(b); return res.status(r.status).json(r.body); }
      if (!UUID.test(String(b.uid || '')) || !b.stamp) return res.status(400).json({ ok: false, error: 'Faltan uid / stamp' });
      const cur = await L.adminJson('/rest/v1/face_photos?select=status,updated_at&member_id=eq.' + b.uid);
      if (!cur.length) return res.status(200).json({ ok: true, skipped: 'no existe' });
      if (Date.parse(cur[0].updated_at) !== Date.parse(b.stamp)) return res.status(200).json({ ok: true, skipped: 'foto reemplazada' });
      const where = '/rest/v1/face_photos?member_id=eq.' + b.uid;
      if (cur[0].status === 'remove') {   // ya se quitó del terminal → se borra el registro
        if (b.ok) {
          await L.admin(where, { method: 'DELETE' });
          await L.admin('/rest/v1/enroll_requests?kind=eq.finger&status=eq.ok&member_id=eq.' + b.uid, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'cancel', message: 'Borrada (retiró la autorización)', updated_at: new Date().toISOString() }) });
        }
        return res.status(200).json({ ok: true });
      }
      const patch = b.ok ? { status: 'ok', error: '', sent_at: new Date().toISOString() }
        : { status: 'error', error: String(b.error || 'El terminal no aceptó la foto').slice(0, 200), sent_at: new Date().toISOString() };
      await L.admin(where, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      return res.status(200).json({ ok: true });
    }
    return res.status(405).json({ ok: false, error: 'Método no permitido' });
  } catch (e) {
    if (/face_photos/.test(e.message)) return res.status(200).json({ ok: true, faces: [], note: 'Falta ejecutar 023_rostros.sql' });
    return res.status(500).json({ ok: false, error: 'Error del servidor: ' + e.message });
  }
};
