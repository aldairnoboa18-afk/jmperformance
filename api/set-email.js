// Da acceso a la app a un cliente que se registró sin correo:
// reemplaza su usuario interno (@sin-correo…) por su correo real y le pone una contraseña.
// Solo el personal (recepción, propietario, admin). También corrige el correo mal escrito de un cliente (nunca del personal).
//
//  POST /api/set-email   Authorization: Bearer <sesión del personal>
//       { "member_id": "...", "email": "cliente@gmail.com", "password": "JMP123456" }
//  POST /api/set-email { "member_id": "...", "change": true, "email": "correcto@gmail.com" }
//       → corrige el correo mal escrito de un CLIENTE que ya tiene acceso (queda anotado en email_changes).
//  POST /api/set-email { "member_id": "...", "reset": true, "password": "JMP123456" }
//       → cambia la contraseña de un CLIENTE que ya tiene correo. Personal (recepción, propietario, admin); nunca cuentas del personal.
const L = require('./_lib');

const STAFF = ['empleado', 'propietario', 'admin'];
const NO_EMAIL_DOMAIN = '@sin-correo.jmperformancecoca.com';   // también en create-user.js y portal.html

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!L.SERVICE_KEY) return res.status(500).json({ error: 'Falta configurar SUPABASE_SERVICE_ROLE_KEY en Vercel' });
  try {
    const user = await L.userFromRequest(req);
    if (!user) return res.status(401).json({ error: 'Debes iniciar sesión' });
    const caller = await L.getProfile('id=eq.' + user.id);
    if (!caller || !caller.active || !STAFF.includes(caller.role)) return res.status(403).json({ error: 'No tienes permiso' });

    const b = req.body || {};
    if (b.reset) {   // cambiar la contraseña de un cliente (recepción, propietario, admin; nunca cuentas del personal)
      const pw = String(b.password || '');
      if (pw.length < 6) return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
      const c = await L.getProfile('id=eq.' + encodeURIComponent(String(b.member_id || '')));
      if (!c || c.role !== 'cliente') return res.status(404).json({ error: 'Cliente no encontrado' });
      if (String(c.email || '').endsWith(NO_EMAIL_DOMAIN)) return res.status(409).json({ error: 'Este cliente aún no tiene acceso a la app: usa "Dar acceso a la app"' });
      const r = await L.admin('/auth/v1/admin/users/' + c.id, { method: 'PUT', body: JSON.stringify({ password: pw }) });
      if (!r.ok) { let j = {}; try { j = await r.json(); } catch (_) {} return res.status(400).json({ error: j.msg || j.message || 'No se pudo cambiar la contraseña' }); }
      return res.status(200).json({ ok: true, email: c.email, code: c.code });
    }
    if (b.change) {   // corregir el correo (mal escrito) de un CLIENTE que ya tiene acceso; nunca cuentas del personal
      const email = String(b.email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.endsWith(NO_EMAIL_DOMAIN)) return res.status(400).json({ error: 'Correo no válido' });
      const c = await L.getProfile('id=eq.' + encodeURIComponent(String(b.member_id || '')));
      if (!c || c.role !== 'cliente') return res.status(404).json({ error: 'Cliente no encontrado' });
      const old = String(c.email || '');
      if (old.endsWith(NO_EMAIL_DOMAIN)) return res.status(409).json({ error: 'Este cliente aún no tiene acceso a la app: usa "Dar acceso a la app"' });
      if (old.toLowerCase() === email) return res.status(400).json({ error: 'Es el mismo correo que ya tiene' });
      const taken = await L.getProfile('email=eq.' + encodeURIComponent(email));
      if (taken) return res.status(409).json({ error: 'Ese correo ya pertenece a otra cuenta (' + taken.code + ')' });
      const r = await L.admin('/auth/v1/admin/users/' + c.id, { method: 'PUT', body: JSON.stringify({ email, email_confirm: true }) });
      if (!r.ok) {
        let j = {}; try { j = await r.json(); } catch (_) {}
        const msg = j.msg || j.message || j.error_description || 'No se pudo cambiar el correo';
        return res.status(/already|registered|exists/i.test(msg) ? 409 : 400).json({ error: /already|registered|exists/i.test(msg) ? 'Ese correo ya pertenece a otra cuenta' : msg });
      }
      const p = await L.admin('/rest/v1/profiles?id=eq.' + c.id, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ email }) });
      if (!p.ok) {   // deshacer para no dejar la cuenta a medias
        await L.admin('/auth/v1/admin/users/' + c.id, { method: 'PUT', body: JSON.stringify({ email: old, email_confirm: true }) });
        return res.status(500).json({ error: 'Falta ejecutar 044_cambiar_correo.sql en Supabase' });
      }
      await L.admin('/rest/v1/email_changes', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ member_id: c.id, old_email: old, new_email: email, changed_by: caller.id }) }).catch(() => {});
      return res.status(200).json({ ok: true, email, old, code: c.code });
    }
    const email = String(b.email || '').trim().toLowerCase(), password = String(b.password || '');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.endsWith(NO_EMAIL_DOMAIN)) return res.status(400).json({ error: 'Correo no válido' });
    if (password.length < 6) return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });

    const m = await L.getProfile('id=eq.' + encodeURIComponent(String(b.member_id || '')));
    if (!m || m.role !== 'cliente') return res.status(404).json({ error: 'Cliente no encontrado' });
    if (!String(m.email || '').endsWith(NO_EMAIL_DOMAIN)) return res.status(409).json({ error: 'Este cliente ya tiene correo. Si olvidó su contraseña, que use "¿Olvidaste tu contraseña?".' });
    const taken = await L.getProfile('email=eq.' + encodeURIComponent(email));
    if (taken) return res.status(409).json({ error: 'Ese correo ya pertenece a otra cuenta (' + taken.code + ')' });

    // 1) acceso: correo y contraseña en la cuenta (ya confirmada)
    const r = await L.admin('/auth/v1/admin/users/' + m.id, { method: 'PUT', body: JSON.stringify({ email, password, email_confirm: true }) });
    if (!r.ok) {
      let j = {}; try { j = await r.json(); } catch (_) {}
      const msg = j.msg || j.message || j.error_description || 'No se pudo actualizar el acceso';
      return res.status(/already|registered|exists/i.test(msg) ? 409 : 400).json({ error: /already|registered|exists/i.test(msg) ? 'Ese correo ya pertenece a otra cuenta' : msg });
    }
    // 2) perfil: mismo correo (lo permite 017_correo_clientes.sql solo para usuarios internos)
    const p = await L.admin('/rest/v1/profiles?id=eq.' + m.id, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ email }) });
    if (!p.ok) {
      // deshacer el cambio de acceso para no dejar la cuenta a medias
      await L.admin('/auth/v1/admin/users/' + m.id, { method: 'PUT', body: JSON.stringify({ email: m.email }) });
      return res.status(500).json({ error: 'Falta ejecutar 017_correo_clientes.sql en Supabase' });
    }
    return res.status(200).json({ ok: true, email, code: m.code });
  } catch (e) {
    return res.status(500).json({ error: 'Error del servidor: ' + e.message });
  }
};
