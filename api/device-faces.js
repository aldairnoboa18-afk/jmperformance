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
const crypto = require('crypto');
const L = require('./_lib');

function sameKey(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const UUID = /^[0-9a-f-]{36}$/i;

module.exports = async (req, res) => {
  if (!process.env.DEVICE_KEY || !L.SERVICE_KEY) return res.status(503).json({ ok: false, error: 'Integración de equipos no configurada (falta DEVICE_KEY)' });
  if (!sameKey(req.headers['x-device-key'], process.env.DEVICE_KEY)) return res.status(401).json({ ok: false, error: 'Clave del equipo no válida' });
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const rows = await L.adminJson('/rest/v1/face_photos?select=member_id,photo,status,updated_at&status=in.(pending,remove)&order=updated_at&limit=5');
      if (!rows.length) return res.status(200).json({ ok: true, faces: [] });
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
      return res.status(200).json({ ok: true, faces });
    }
    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      if (!UUID.test(String(b.uid || '')) || !b.stamp) return res.status(400).json({ ok: false, error: 'Faltan uid / stamp' });
      const cur = await L.adminJson('/rest/v1/face_photos?select=status,updated_at&member_id=eq.' + b.uid);
      if (!cur.length) return res.status(200).json({ ok: true, skipped: 'no existe' });
      if (Date.parse(cur[0].updated_at) !== Date.parse(b.stamp)) return res.status(200).json({ ok: true, skipped: 'foto reemplazada' });
      const where = '/rest/v1/face_photos?member_id=eq.' + b.uid;
      if (cur[0].status === 'remove') {   // ya se quitó del terminal → se borra el registro
        if (b.ok) await L.admin(where, { method: 'DELETE' });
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
