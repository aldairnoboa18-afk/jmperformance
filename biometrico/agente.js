#!/usr/bin/env node
// ════════════════════════════════════════════════════════════════
//  JMPerformance — Agente biométrico (Hikvision DS-K1T342MFWX)
//  Corre en una PC / Raspberry Pi dentro de la red del gimnasio y hace dos cosas:
//   1) SINCRONIZA (cada 10 s): copia de la web al terminal cada cliente con su vigencia
//      (el terminal solo abre el torniquete dentro de esas fechas).
//   2) ASISTENCIAS: lee los ingresos del terminal (rostro / huella) y los envía
//      a la web. Si no hay internet, los guarda y los reenvía después.
//   4) PASE DIARIO: cuando recepción cobra un pase diario (o pulsa "Abrir torniquete" en la app),
//      el agente lo abre en 1-2 s. Cada apertura queda anotada en la web.
//   3) ROSTROS: carga en el terminal las fotos que los clientes (o recepción) tomaron
//      desde la app, y avisa a la web si el terminal las aceptó.
//  Ningún rostro ni huella sale del terminal hacia la web: solo viaja el número del cliente.
//
//  Uso:   node agente.js            → funciona sin parar
//         node agente.js --probar   → revisa la conexión con el terminal y con la web y termina
//         node agente.js --foto 2 foto.jpg → prueba: carga esa foto como rostro del ID 2 y termina
//         node agente.js --abrir   → prueba: abre el torniquete una vez y termina
//  Requiere Node.js 18 o superior. Sin dependencias.
// ════════════════════════════════════════════════════════════════
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = __dirname;
const CONFIG_FILE = path.join(DIR, 'config.json');
const STATE_FILE = path.join(DIR, 'estado.json');
const LOG_FILE = path.join(DIR, 'agente.log');

// Eventos de "acceso concedido" del terminal (major 5 = control de acceso)
//   75 (0x4b) rostro reconocido · 38 (0x26) huella reconocida · 1 tarjeta válida
const PASS_MINORS = { 75: 'facial', 38: 'huella', 1: 'qr' };   // 1 = "tarjeta" válida = QR de la app

// ─── configuración ───
function loadConfig() {
  if (!fs.existsSync(CONFIG_FILE)) {
    console.error('Falta config.json. Copia config.ejemplo.json como config.json y complétalo.');
    process.exit(1);
  }
  const c = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  const need = ['terminal_ip', 'terminal_usuario', 'terminal_clave', 'sitio', 'clave_equipo'];
  const miss = need.filter((k) => !c[k] || String(c[k]).includes('PON_AQUI'));
  if (miss.length) { console.error('Completa en config.json: ' + miss.join(', ')); process.exit(1); }
  return {
    ip: String(c.terminal_ip).replace(/^https?:\/\//, '').replace(/\/+$/, ''),
    user: c.terminal_usuario,
    pass: c.terminal_clave,
    https: !!c.terminal_https,
    site: String(c.sitio).replace(/\/+$/, ''),
    key: c.clave_equipo,
    // cada cuántos segundos se revisan cambios en la web (mínimo 5). Acepta también el antiguo "sincronizar_cada_min".
    syncSec: Math.max(5, Number(c.sincronizar_cada_seg) || (Number(c.sincronizar_cada_min) || 0) * 60 || 10),
    pollSec: Math.max(2, Number(c.revisar_ingresos_cada_seg) || 5),
    door: String(c.puerta || 1),
    // Supabase (aperturas del torniquete): dirección y clave pública de la app (las mismas de config.js del sitio)
    supaUrl: String(c.supabase_url || 'https://mqxlteaneroqxduxqdit.supabase.co').replace(/\/+$/, ''),
    supaAnon: c.supabase_anon || 'sb_publishable_ZSpSenu_CVOsdugARGQDNg_IM0l2T5M',
    cards: !!c.contar_tarjetas,
  };
}

// ─── registro ───
function log(...a) {
  const line = new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' }) + '  ' + a.join(' ');
  console.log(line);
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 5e6) fs.renameSync(LOG_FILE, LOG_FILE + '.1');
    fs.appendFileSync(LOG_FILE, line + '\n');
  } catch (_) {}
}

// ─── estado (se guarda en disco para sobrevivir reinicios) ───
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (_) { return {}; }
}
function saveState(s) {
  const tmp = STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(s, null, 1));
  fs.renameSync(tmp, STATE_FILE);
}

// ─── fechas en hora de Ecuador (UTC-5) ───
const ecIso = (ms) => new Date(ms - 5 * 3600e3).toISOString().slice(0, 19) + '-05:00';

// ════════════════════════════════════════════════════════════════
//  Cliente ISAPI con autenticación Digest (la que usan los equipos Hikvision)
// ════════════════════════════════════════════════════════════════
function makeDevice(cfg) {
  const base = (cfg.https ? 'https://' : 'http://') + cfg.ip;
  let challenge = null, nc = 0;

  function parseChallenge(h) {
    const out = {};
    for (const m of String(h || '').replace(/^Digest\s+/i, '').matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)) out[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : m[3];
    return out.nonce ? out : null;
  }
  function authHeader(method, uri) {
    const c = challenge, alg = (c.algorithm || 'MD5').toUpperCase();
    const H = (s) => crypto.createHash(alg.startsWith('SHA-256') ? 'sha256' : 'md5').update(s).digest('hex');
    const cnonce = crypto.randomBytes(8).toString('hex'), ncs = (++nc).toString(16).padStart(8, '0');
    let ha1 = H(`${cfg.user}:${c.realm}:${cfg.pass}`);
    if (alg.endsWith('-SESS')) ha1 = H(`${ha1}:${c.nonce}:${cnonce}`);
    const ha2 = H(`${method}:${uri}`);
    const qop = c.qop ? (c.qop.split(',').map((s) => s.trim()).includes('auth') ? 'auth' : c.qop.split(',')[0].trim()) : null;
    const response = qop ? H(`${ha1}:${c.nonce}:${ncs}:${cnonce}:${qop}:${ha2}`) : H(`${ha1}:${c.nonce}:${ha2}`);
    let h = `Digest username="${cfg.user}", realm="${c.realm}", nonce="${c.nonce}", uri="${uri}", algorithm=${c.algorithm || 'MD5'}, response="${response}"`;
    if (qop) h += `, qop=${qop}, nc=${ncs}, cnonce="${cnonce}"`;
    if (c.opaque) h += `, opaque="${c.opaque}"`;
    return h;
  }

  async function request(method, uri, body) {
    const init = { method, headers: {}, signal: AbortSignal.timeout((body && body.timeout) || 20000) };
    if (body && body.xml) { init.body = body.xml; init.headers['Content-Type'] = 'application/xml'; }   // captura de rostro/huella
    else if (body && body.raw) { init.body = body.raw; init.headers['Content-Type'] = body.type; }   // multipart (fotos)
    else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
    for (let attempt = 0; attempt < 2; attempt++) {
      if (challenge) init.headers.Authorization = authHeader(method, uri);
      const r = await fetch(base + uri, init);
      if (r.status === 401 && attempt === 0) {
        const c = parseChallenge(r.headers.get('www-authenticate'));
        if (!c) throw new Error('El terminal pidió una autenticación desconocida');
        challenge = c; nc = 0;
        continue;
      }
      const buf = Buffer.from(await r.arrayBuffer()), text = buf.toString('utf8');
      let json = null;
      try { json = JSON.parse(text); } catch (_) {}
      if (r.status === 401) throw new Error('Usuario o contraseña del terminal incorrectos');
      return { status: r.status, ok: r.ok, json, text, buf };
    }
  }
  return { request, base };
}

// ════════════════════════════════════════════════════════════════
//  Web (jmperformancecoca.com)
// ════════════════════════════════════════════════════════════════
async function site(cfg, method, p, body) {
  const r = await fetch(cfg.site + p, {
    method,
    headers: { 'x-device-key': cfg.key, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  let json = null;
  try { json = await r.json(); } catch (_) {}
  return { status: r.status, ok: r.ok, json };
}

// ════════════════════════════════════════════════════════════════
//  1) Sincronizar clientes y vigencias → terminal
// ════════════════════════════════════════════════════════════════
// Nombre de hasta 32 bytes (límite del terminal) sin cortar una letra con tilde
function shortName(s) {
  let out = '';
  for (const ch of String(s)) { if (Buffer.byteLength(out + ch) > 32) break; out += ch; }
  return out.trim();
}
function userInfo(cfg, m) {
  const v = m.valid ? { begin: m.begin, end: m.end } : { begin: '2020-01-01', end: '2020-01-01' };   // bloqueado = vigencia en el pasado
  return {
    UserInfo: {
      employeeNo: m.no,
      name: shortName(m.name),
      userType: 'normal',
      Valid: { enable: true, beginTime: v.begin + 'T00:00:00', endTime: v.end + 'T23:59:59', timeType: 'local' },
      doorRight: cfg.door,
      // plantilla 1 = acceso todo el día · plantilla 2 = OFF-PEAK (lunes a sábado 10:00–14:00)
      RightPlan: [{ doorNo: Number(cfg.door), planTemplateNo: m.valid && m.schedule === 'offpeak' ? String(OFFPEAK_TEMPLATE) : '1' }],
    },
  };
}
// ─── Horario OFF-PEAK en el terminal (plantilla 2 → horario semanal 2) ───
// Mismo horario que api/_lib.js (OFFPEAK) y 013_offpeak.sql: lunes a sábado, 10:00 a 14:00.
const OFFPEAK_TEMPLATE = 2, OFFPEAK_WEEKPLAN = 2;
const OFFPEAK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ALL_DAYS = [...OFFPEAK_DAYS, 'Sunday'];
async function ensureOffpeakSchedule(dev) {
  const WeekPlanCfg = [];
  for (const week of ALL_DAYS) for (let id = 1; id <= 8; id++) {
    const on = id === 1 && OFFPEAK_DAYS.includes(week);
    WeekPlanCfg.push({ week, id, enable: on, TimeSegment: on ? { beginTime: '10:00:00', endTime: '14:00:00' } : { beginTime: '00:00:00', endTime: '00:00:00' } });
  }
  let r = await dev.request('PUT', `/ISAPI/AccessControl/UserRightWeekPlanCfg/${OFFPEAK_WEEKPLAN}?format=json`, { UserRightWeekPlanCfg: { enable: true, WeekPlanCfg } });
  if (!isOk(r)) throw new Error('horario semanal: ' + errOf(r));
  r = await dev.request('PUT', `/ISAPI/AccessControl/UserRightPlanTemplate/${OFFPEAK_TEMPLATE}?format=json`, { UserRightPlanTemplate: { enable: true, templateName: 'OFF-PEAK', weekPlanNo: OFFPEAK_WEEKPLAN, holidayGroupNo: '' } });
  if (!isOk(r)) throw new Error('plantilla: ' + errOf(r));
}

const isOk = (r) => r.ok && (!r.json || r.json.statusCode === undefined || r.json.statusCode === 1);
const errOf = (r) => (r.json && (r.json.subStatusCode || r.json.errorMsg || r.json.statusString))
  || ((/<subStatusCode>([^<]+)</.exec(r.text || '') || /<statusString>([^<]+)</.exec(r.text || '') || [])[1]) || 'HTTP ' + r.status;

// QR de la app = "tarjeta" del terminal. Se reemplaza cualquier tarjeta anterior de la persona.
async function pushCard(dev, m) {
  if (!m.card) return;
  const del = await dev.request('PUT', '/ISAPI/AccessControl/CardInfo/Delete?format=json', { CardInfoDelCond: { EmployeeNoList: [{ employeeNo: String(m.no) }] } });
  if (!isOk(del) && del.status !== 404) throw new Error('no se pudo cambiar el QR: ' + errOf(del));
  const r = await dev.request('PUT', '/ISAPI/AccessControl/CardInfo/SetUp?format=json', { CardInfo: { employeeNo: String(m.no), cardNo: m.card, cardType: 'normalCard' } });
  if (!isOk(r)) throw new Error('no se pudo cargar el QR: ' + errOf(r));
}
async function pushUser(dev, cfg, m) {
  await pushUserInfo(dev, cfg, m);
  await pushCard(dev, m);
}
async function pushUserInfo(dev, cfg, m) {
  const body = userInfo(cfg, m);
  // SetUp crea o actualiza; los firmwares que no lo tienen usan Modify / Record
  let r = await dev.request('PUT', '/ISAPI/AccessControl/UserInfo/SetUp?format=json', body);
  if (isOk(r)) return;
  if (r.status === 404 || /notSupport|invalidOperation/i.test(errOf(r))) {
    r = await dev.request('PUT', '/ISAPI/AccessControl/UserInfo/Modify?format=json', body);
    if (isOk(r)) return;
    r = await dev.request('POST', '/ISAPI/AccessControl/UserInfo/Record?format=json', body);
    if (isOk(r)) return;
  }
  throw new Error(errOf(r));
}

// Todas las personas cargadas en el terminal: { employeeNo: nombre }
async function listDeviceUsers(dev) {
  const out = {}, searchID = crypto.randomUUID();
  for (let pos = 0, page = 0; page < 200; page++) {
    const r = await dev.request('POST', '/ISAPI/AccessControl/UserInfo/Search?format=json', { UserInfoSearchCond: { searchID, searchResultPosition: pos, maxResults: 30 } });
    const s = r.json && r.json.UserInfoSearch;
    if (!r.ok || !s) throw new Error('No se pudo leer la lista del terminal: ' + errOf(r));
    const list = s.UserInfo || [];
    for (const u of list) out[String(u.employeeNo)] = u.name || '';
    pos += list.length;
    if (s.responseStatusStrg !== 'MORE' || !list.length) break;
  }
  return out;
}
// Borra a la persona del terminal (con su rostro y huella)
async function deleteUser(dev, no) {
  const r = await dev.request('PUT', '/ISAPI/AccessControl/UserInfo/Delete?format=json', { UserInfoDelCond: { EmployeeNoList: [{ employeeNo: String(no) }] } });
  if (!isOk(r)) throw new Error(errOf(r));
}
const normName = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

async function syncMembers(dev, cfg, state) {
  const r = await site(cfg, 'GET', '/api/device-members');
  if (!r.ok || !r.json || !r.json.ok || !Array.isArray(r.json.members)) throw new Error('La web respondió: ' + ((r.json && r.json.error) || 'HTTP ' + r.status));
  state.synced = state.synced || {};
  state.owner = state.owner || {};   // employeeNo → id de la cuenta en la web
  const members = r.json.members, wanted = new Map(members.map((m) => [m.no, m]));
  // Una vez al día se reenvía todo (por si alguien cambió algo a mano en el terminal)
  const today = r.json.today;
  if (state.fullSyncDay !== today) { state.synced = {}; state.fullSyncDay = today; runtime.scheduleOk = false; }
  // El horario OFF-PEAK se (re)carga en el terminal al iniciar y una vez al día
  if (!runtime.scheduleOk) {
    try { await ensureOffpeakSchedule(dev); runtime.scheduleOk = true; runtime.scheduleErr = ''; log('Terminal: horario OFF-PEAK listo (lunes a sábado 10:00–14:00)'); }
    catch (e) {   // sin conexión con el terminal: se reintenta cada ciclo, pero el error se anota una sola vez
      if (runtime.scheduleErr !== e.message) log('ERROR al cargar el horario OFF-PEAK en el terminal: ' + e.message + ' (se reintentará)');
      runtime.scheduleErr = e.message;
    }
  }

  // ── Limpieza: al iniciar y cada 10 min se revisa la lista completa del terminal ──
  let onDevice = null;
  if (!state.lastCleanMs || Date.now() - state.lastCleanMs > 10 * 60e3 || !runtime.cleanedOnce) {
    onDevice = await listDeviceUsers(dev);
    runtime.cleanedOnce = true;
    state.lastCleanMs = Date.now();
  }
  // Quien está en el terminal (o se cargó antes) pero ya no existe en la web → se borra.
  // Protección: si la web devolviera la lista vacía por un error, no se borra a nadie.
  const known = new Set([...Object.keys(state.synced), ...Object.keys(state.owner), ...(onDevice ? Object.keys(onDevice) : [])]);
  for (const no of known) {
    if (wanted.has(no) || !members.length) continue;
    try {
      if (!onDevice || no in onDevice) await deleteUser(dev, no);
      log(`Terminal ✕ ID ${no}${onDevice && onDevice[no] ? ' ' + onDevice[no] : ''}: ya no existe en la web, borrado del terminal (con su rostro/huella)`);
    } catch (e) { log(`ERROR al borrar el ID ${no} del terminal: ${e.message}`); continue; }
    delete state.synced[no]; delete state.owner[no];
  }

  let sent = 0, failed = 0;
  for (const m of members) {
    // ¿El código ahora es de OTRA persona? (cuenta borrada y código reutilizado)
    // → se borra primero, para que el cliente nuevo no herede el rostro del anterior.
    const prevOwner = state.owner[m.no];
    const reused = m.uid && (prevOwner ? prevOwner !== m.uid : !!(onDevice && onDevice[m.no] !== undefined && normName(onDevice[m.no]) !== normName(shortName(m.name))));
    if (reused) {
      try {
        await deleteUser(dev, m.no);
        log(`Terminal ✕ ID ${m.no}: el código ${m.code} ahora es de otra persona (${shortName(m.name)}); se borró el registro anterior con su rostro/huella`);
        delete state.synced[m.no];
      } catch (e) { failed++; log(`ERROR al liberar el ID ${m.no}: ${e.message}`); continue; }
    }
    if (m.uid) state.owner[m.no] = m.uid;
    if (m.schedule === 'offpeak' && !runtime.scheduleOk) continue;   // sin horario cargado no se asigna (se reintenta)
    const sig = crypto.createHash('sha1').update(JSON.stringify([shortName(m.name), m.valid, m.begin, m.end, m.schedule || 'full', m.card || ''])).digest('hex');
    if (state.synced[m.no] === sig) continue;
    try {
      await pushUser(dev, cfg, m);
      state.synced[m.no] = sig; sent++;
      log(`Terminal ← ${m.code} ${shortName(m.name)}: ${!m.valid ? 'BLOQUEADO' : m.end < today ? `VENCIDO el ${m.end}` : `vigente ${m.begin} → ${m.end}`}${m.valid && m.schedule === 'offpeak' ? ' · OFF-PEAK (L–S 10:00–14:00)' : ''}`);
    } catch (e) {
      failed++;
      log(`ERROR al cargar ${m.code} en el terminal: ${e.message}`);
    }
  }
  saveState(state);
  if (sent || failed) log(`Sincronización: ${sent} actualizados, ${failed} con error, ${members.length} en total`);
}
const runtime = { cleanedOnce: false, scheduleOk: false, lastFacesMs: 0, forceSync: false };

// ════════════════════════════════════════════════════════════════
//  3) Rostros tomados desde la app → terminal
// ════════════════════════════════════════════════════════════════
const FACE_LIB = { faceLibType: 'blackFD', FDID: '1' };   // biblioteca de rostros del control de acceso
function multipart(meta, jpg) {
  const b = '----jmp' + crypto.randomBytes(8).toString('hex');
  const head = `--${b}\r\nContent-Disposition: form-data; name="FaceDataRecord"\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(meta)}\r\n`
    + `--${b}\r\nContent-Disposition: form-data; name="img"; filename="rostro.jpg"\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpg.length}\r\n\r\n`;
  return { raw: Buffer.concat([Buffer.from(head), jpg, Buffer.from(`\r\n--${b}--\r\n`)]), type: 'multipart/form-data; boundary=' + b };
}
// Error que respondió el propio terminal (la foto no sirve), distinto de "no hay conexión"
function deviceError(r) {
  const raw = errOf(r), e = new Error(
    /model|pic|face|quality|score|feature|eye|pupil/i.test(raw) ? `El terminal no encontró un rostro claro en la foto (${raw}). Tómala de frente, con buena luz, sin gorra ni lentes.`
    : /size|large|length|resolution/i.test(raw) ? `La foto no tiene el tamaño que acepta el terminal (${raw}).`
    : /employeeNo|notExist|noUser/i.test(raw) ? `La persona aún no está cargada en el terminal (${raw}).`
    : `El terminal no aceptó la foto (${raw}).`);
  e.device = true; return e;
}
async function deleteFace(dev, no) {
  const r = await dev.request('PUT', `/ISAPI/Intelligent/FDLib/FDSearch/Delete?format=json&FDID=1&faceLibType=blackFD`, { FPID: [{ value: String(no) }] });
  if (!isOk(r) && r.status !== 404) throw deviceError(r);
}
async function deleteFingers(dev, no) {   // todas las huellas de la persona
  const r = await dev.request('PUT', '/ISAPI/AccessControl/FingerPrint/Delete?format=json', { FingerPrintDelete: { mode: 'byEmployeeNo', EmployeeNoDetail: { employeeNo: String(no) } } });
  if (!isOk(r) && r.status !== 404) throw deviceError(r);
  for (let i = 0; i < 20; i++) {
    const p = await dev.request('GET', '/ISAPI/AccessControl/FingerPrint/DeleteProcess?format=json');
    if (!/processing/.test(p.text || '')) return;
    await new Promise((ok) => setTimeout(ok, 500));
  }
}
async function uploadFace(dev, no, jpg) {
  const meta = { ...FACE_LIB, FPID: String(no) };
  // FDSetUp crea o reemplaza el rostro; los firmwares que no lo tienen: se borra el anterior y se usa FaceDataRecord
  let r = await dev.request('PUT', '/ISAPI/Intelligent/FDLib/FDSetUp?format=json', multipart(meta, jpg));
  if (isOk(r)) return;
  if (r.status === 404 || r.status === 405 || /notSupport|invalidOperation|methodNotAllowed/i.test(errOf(r))) {
    try { await deleteFace(dev, no); } catch (_) {}
    r = await dev.request('POST', '/ISAPI/Intelligent/FDLib/FaceDataRecord?format=json', multipart(meta, jpg));
    if (isOk(r)) return;
  }
  throw deviceError(r);
}
async function syncFaces(dev, cfg, state) {
  const r = await site(cfg, 'GET', '/api/device-faces');
  if (r.status === 404) return;   // la web aún no tiene esta función
  if (!r.ok || !r.json || !r.json.ok) throw new Error('La web respondió (rostros): ' + ((r.json && r.json.error) || 'HTTP ' + r.status));
  for (const f of r.json.faces || []) {
    if (f.action === 'upload' && !(state.synced && state.synced[f.no])) continue;   // primero debe estar cargado en el terminal
    let result;
    try {
      if (f.action === 'remove') { await deleteFace(dev, f.no); await deleteFingers(dev, f.no); }
      else await uploadFace(dev, f.no, Buffer.from(String(f.photo).split(',')[1] || '', 'base64'));
      result = { ok: true };
      log(f.action === 'remove' ? `Terminal ✕ rostro de ${f.code} ${shortName(f.name)} y sus huellas (retiró su autorización)` : `Terminal ← rostro de ${f.code} ${shortName(f.name)}: listo ✓`);
    } catch (e) {
      if (!e.device) throw e;   // sin conexión con el terminal: se reintenta en el próximo ciclo
      result = { ok: false, error: e.message };
      log(`Rostro de ${f.code} ${shortName(f.name)} NO aceptado: ${e.message}`);
    }
    await site(cfg, 'POST', '/api/device-faces', { uid: f.uid, stamp: f.stamp, ...result });
  }
  if (r.json.enroll) await runEnroll(dev, cfg, state, r.json.enroll);
}   // estado solo en memoria (se reinicia al arrancar)

// ════════════════════════════════════════════════════════════════
//  5) Abrir el torniquete pedido desde la app (pase diario / apertura manual)
//     Se consulta directo a Supabase cada 1,5 s con la clave del equipo (no gasta funciones de Vercel).
// ════════════════════════════════════════════════════════════════
async function supaRpc(cfg, fn, args) {
  const r = await fetch(`${cfg.supaUrl}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: cfg.supaAnon, Authorization: 'Bearer ' + cfg.supaAnon, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_key: cfg.key, ...args }),
    signal: AbortSignal.timeout(10000),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  if (!r.ok) { const e = new Error((json && json.message) || 'HTTP ' + r.status); e.status = r.status; throw e; }
  return json;
}
async function openDoor(dev, cfg) {
  const xml = '<?xml version="1.0" encoding="UTF-8"?><RemoteControlDoor version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><cmd>open</cmd></RemoteControlDoor>';
  let r = await dev.request('PUT', `/ISAPI/AccessControl/RemoteControl/door/${cfg.door}`, { xml, timeout: 8000 });
  if (isOk(r) && !/<statusCode>(?!1<)/.test(r.text || '')) return;
  // algunos firmwares solo aceptan JSON
  r = await dev.request('PUT', `/ISAPI/AccessControl/RemoteControl/door/${cfg.door}?format=json`, { RemoteControlDoor: { cmd: 'open' } });
  if (isOk(r)) return;
  const e = new Error('El terminal no abrió: ' + errOf(r)); e.device = true; throw e;
}
let doorBusy = false, doorErr = '';
async function doorTick(dev, cfg) {
  if (doorBusy) return;
  doorBusy = true;
  try {
    const list = await supaRpc(cfg, 'door_take', {});
    for (const d of list || []) {
      const who = d.visitor_name ? `${shortName(d.visitor_name)} (${d.reason})` : d.reason;
      try {
        await openDoor(dev, cfg);
        log(`Torniquete ABIERTO desde la app: ${who} ✓`);
        await supaRpc(cfg, 'door_done', { p_id: d.id, p_ok: true, p_message: 'Abierto' });
      } catch (e) {
        const msg = e.device ? e.message : 'Sin conexión con el torniquete (' + (e.cause ? e.cause.code || e.message : e.message) + ')';
        log(`Torniquete NO se abrió para ${who}: ${msg}`);
        await supaRpc(cfg, 'door_done', { p_id: d.id, p_ok: false, p_message: msg }).catch(() => {});
      }
    }
    if (doorErr) { log('Aperturas desde la app: conexión recuperada.'); doorErr = ''; }
  } catch (e) {
    const msg = e.status === 404 ? 'falta supabase/043_abrir_torniquete.sql' : e.name === 'TimeoutError' ? 'tiempo de espera agotado' : e.cause ? e.cause.code || e.message : e.message;
    if (msg !== doorErr) log('Aperturas desde la app — ERROR: ' + msg);
    doorErr = msg;
  } finally {
    doorBusy = false;
  }
}

// ════════════════════════════════════════════════════════════════
//  4) Registro EN el torniquete pedido por recepción (clientes sin celular / huella)
//     El terminal muestra su pantalla de captura; el cliente se para frente a él o pone el dedo.
// ════════════════════════════════════════════════════════════════
const CAPTURE_SEC = 60;
// El terminal deja la petición abierta mientras espera la cara o el dedo: si se agota la espera, se vuelve a pedir.
async function capReq(dev, uri, xml, end) {
  try { return await dev.request('POST', uri, { xml, timeout: Math.max(5000, Math.min(30000, end - Date.now() + 2000)) }); }
  catch (e) { if (e.name === 'TimeoutError' || e.name === 'AbortError') return null; throw e; }
}
const xmlTag = (t, tag) => { const m = new RegExp('<' + tag + '>([^<]*)<').exec(t); return m ? m[1].trim() : ''; };
async function captureFace(dev) {
  const end = Date.now() + CAPTURE_SEC * 1000;
  let last = '';
  while (Date.now() < end) {
    const r = await capReq(dev, '/ISAPI/AccessControl/CaptureFaceData',
      '<CaptureFaceDataCond version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><captureInfrared>false</captureInfrared><dataType>binary</dataType></CaptureFaceDataCond>', end);
    if (!r) continue;
    const soi = r.buf.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
    if (r.ok && soi >= 0) return r.buf.slice(soi, r.buf.lastIndexOf(Buffer.from([0xff, 0xd9])) + 2);
    const url = xmlTag(r.text, 'faceDataUrl');
    if (r.ok && url) {   // algunos firmwares devuelven un enlace a la foto
      const u = new URL(url), g = await dev.request('GET', u.pathname + u.search);
      const s2 = g.buf.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
      if (g.ok && s2 >= 0) return g.buf.slice(s2);
    }
    if (!r.ok) { last = errOf(r); if (/busy|Busy/.test(last)) await new Promise((ok) => setTimeout(ok, 2000)); else if (r.status !== 408) throw deviceError(r); }
  }
  const e = new Error(/busy/i.test(last) ? 'El torniquete estuvo ocupado todo el minuto (alguien en su menú de configuración o pasando gente). Salga del menú del equipo y vuelva a intentarlo.'
    : 'No se detectó un rostro en ' + CAPTURE_SEC + ' segundos' + (last ? ' (' + last + ')' : '') + '. El cliente debe pararse frente al torniquete, mirando la pantalla.');
  e.device = true; throw e;
}
async function captureFinger(dev, fingerNo) {
  const end = Date.now() + CAPTURE_SEC * 1000;
  let last = '';
  while (Date.now() < end) {
    const r = await capReq(dev, '/ISAPI/AccessControl/CaptureFingerPrint',
      `<CaptureFingerPrintCond version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><fingerNo>${fingerNo}</fingerNo></CaptureFingerPrintCond>`, end);
    if (!r) continue;
    const data = xmlTag(r.text, 'fingerData');
    if (r.ok && data) return { data, quality: Number(xmlTag(r.text, 'fingerPrintQuality')) || null };
    last = r.ok ? '' : errOf(r);
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  const e = new Error('No se leyó la huella en ' + CAPTURE_SEC + ' segundos' + (last ? ' (' + last + ')' : '') + '. El cliente debe apoyar el dedo en el lector del torniquete.');
  e.device = true; throw e;
}
const FP_STATUS = { 0: 'no se pudo conectar con el lector', 2: 'el lector de huellas no responde', 3: 'huella de mala calidad, repita con el dedo limpio y apoyado completo',
  4: 'memoria de huellas llena', 5: 'esa huella ya estaba registrada', 6: 'esa huella ya pertenece a otra persona', 7: 'número de huella no válido' };
async function fingerSaved(dev, no, fingerNo) {   // confirma en el terminal que la huella quedó guardada
  const r = await dev.request('POST', '/ISAPI/AccessControl/FingerPrintUpload?format=json',
    { FingerPrintCond: { searchID: crypto.randomUUID(), employeeNo: String(no), cardReaderNo: 1, fingerPrintID: fingerNo } });
  const list = r.json && r.json.FingerPrintInfo && r.json.FingerPrintInfo.FingerPrintList;
  return !!(r.ok && r.json.FingerPrintInfo.status !== 'NoFP' && Array.isArray(list) && list.length);
}
async function saveFinger(dev, no, fingerNo, data) {
  const cfgBody = { FingerPrintCfg: { employeeNo: String(no), enableCardReader: [1], fingerPrintID: fingerNo, fingerType: 'normalFP', fingerData: data } };
  let r = await dev.request('POST', '/ISAPI/AccessControl/FingerPrint/SetUp?format=json', cfgBody);
  if (r.status === 404 || r.status === 405 || /methodNotAllowed|notSupport/.test(errOf(r))) r = await dev.request('PUT', '/ISAPI/AccessControl/FingerPrint/SetUp?format=json', cfgBody);
  const st = r.json && r.json.FingerPrintStatus;
  const bad = st && (st.StatusList || []).find((x) => x.cardReaderRecvStatus !== 1 && x.cardReaderRecvStatus !== 5);
  if (isOk(r) && !bad && (await fingerSaved(dev, no, fingerNo))) return;
  const e = new Error('El terminal no guardó la huella: ' + (bad ? FP_STATUS[bad.cardReaderRecvStatus] || bad.errorMsg || 'código ' + bad.cardReaderRecvStatus : isOk(r) ? 'no quedó registrada, repita' : errOf(r)) + '.');
  e.device = true; throw e;
}
async function runEnroll(dev, cfg, state, en) {
  const what = en.kind === 'face' ? 'rostro' : 'huella', art = en.kind === 'face' ? 'el' : 'la', who = `${en.code} ${shortName(en.name)}`;
  const report = async (status, message, extra) => {
    const r = await site(cfg, 'POST', '/api/device-faces', { enroll: en.id, status, message, ...(extra || {}) });
    return !!(r.json && r.json.cancelled);
  };
  if (!(state.synced && state.synced[en.no])) {   // recién creado: primero se carga la persona en el terminal
    runtime.forceSync = true;
    await report('working', 'Cargando a la persona en el torniquete…');
    return;   // se retoma en la próxima vuelta
  }
  if (await report('working', en.kind === 'face' ? 'Párese frente al torniquete y mire la pantalla' : 'Apoye el dedo en el lector del torniquete')) return;
  log(`Recepción pidió registrar ${art} ${what} de ${who}: esperando en el torniquete…`);
  try {
    if (en.kind === 'face') {
      const jpg = await captureFace(dev);
      await uploadFace(dev, en.no, jpg);
      await report('ok', 'Rostro registrado en el torniquete', { photo: jpg.length <= 290000 ? 'data:image/jpeg;base64,' + jpg.toString('base64') : '' });
    } else {
      const fp = await captureFinger(dev, en.finger_no);
      await saveFinger(dev, en.no, en.finger_no, fp.data);
      await report('ok', 'Huella registrada en el torniquete' + (fp.quality ? ` (calidad ${fp.quality})` : ''));
    }
    log(`Terminal ← ${what} de ${who} registrad${en.kind === 'face' ? 'o' : 'a'} en el torniquete: listo ✓`);
  } catch (e) {
    if (!e.device) { await report('error', 'Se perdió la conexión con el torniquete. Vuelva a intentarlo.').catch(() => {}); throw e; }
    log(`${what[0].toUpperCase() + what.slice(1)} de ${who} NO registrad${en.kind === 'face' ? 'o' : 'a'}: ${e.message}`);
    await report('error', e.message);
  }
}

// ════════════════════════════════════════════════════════════════
//  2) Ingresos del terminal → web
// ════════════════════════════════════════════════════════════════
async function fetchEvents(dev, fromMs, toMs) {
  const out = [];
  let pos = 0;
  const searchID = crypto.randomUUID();
  for (let page = 0; page < 50; page++) {
    const r = await dev.request('POST', '/ISAPI/AccessControl/AcsEvent?format=json', {
      AcsEventCond: { searchID, searchResultPosition: pos, maxResults: 30, major: 5, minor: 0, startTime: ecIso(fromMs), endTime: ecIso(toMs) },
    });
    if (!r.ok || !r.json || !r.json.AcsEvent) throw new Error('El terminal no devolvió eventos: ' + errOf(r));
    const a = r.json.AcsEvent, list = a.InfoList || [];
    out.push(...list);
    pos += list.length;
    if (a.responseStatusStrg !== 'MORE' || !list.length) break;
  }
  return out;
}

function methodOf(ev, cfg) {
  if (PASS_MINORS[ev.minor]) return PASS_MINORS[ev.minor];
  return null;   // denegados, vencidos, puerta abierta, alarmas, etc.
}

async function collectEvents(dev, cfg, state) {
  const now = Date.now();
  // Primera vez: empieza desde ahora (no reenvía el historial viejo del terminal)
  if (!state.lastEventMs) { state.lastEventMs = now; state.seen = []; saveState(state); log('Primera ejecución: se registrarán los ingresos desde ahora.'); return; }
  const from = state.lastEventMs - 60e3;   // 1 min de margen por si el reloj del terminal va desfasado
  const events = await fetchEvents(dev, from, now + 60e3);
  const seen = new Set(state.seen || []);
  state.queue = state.queue || [];
  let maxMs = state.lastEventMs;
  for (const ev of events) {
    const id = String(ev.serialNo != null ? ev.serialNo : ev.time + '|' + ev.employeeNoString);
    if (seen.has(id)) continue;
    seen.add(id);
    const t = Date.parse(ev.time);
    if (Number.isFinite(t) && t > maxMs) maxMs = t;
    const method = methodOf(ev, cfg), no = String(ev.employeeNoString || ev.employeeNo || '').trim();
    if (!method || !/^\d+$/.test(no)) continue;   // denegados, puertas, alarmas, etc.
    state.queue.push({ pin: no, method, time: ev.time, device: 'Torniquete', name: ev.name || '' });
  }
  state.lastEventMs = Math.min(maxMs, now);
  state.seen = [...seen].slice(-500);
  saveState(state);
}

async function flushQueue(cfg, state) {
  if (!state.queue || !state.queue.length) return;
  while (state.queue.length) {
    const item = state.queue[0];
    let r;
    try {
      r = await site(cfg, 'POST', '/api/device-checkin', { pin: item.pin, method: item.method, time: item.time, device: item.device });
    } catch (e) {
      log(`Sin conexión con la web (${e.message}). ${state.queue.length} ingreso(s) en espera.`);
      break;
    }
    if (r.status >= 500 || r.status === 401 || r.status === 503) {
      log(`La web no aceptó el ingreso (${(r.json && r.json.error) || 'HTTP ' + r.status}). Se reintentará.`);
      break;
    }
    const j = r.json || {};
    if (r.ok && j.ignored) log(`Personal: ${j.code} ${j.name}${j.punch ? ` · marcó ${j.punch.toUpperCase()}` : ' (marca repetida o sin registrar)'}`);
    else if (r.ok && j.staff) log(`Entrenador: ${j.code} ${j.name}${j.punch ? ` · marcó ${j.punch.toUpperCase()}` : ''}`);
    else if (r.ok) log(`Asistencia ✓ ${j.code} ${j.name} · ${item.method}${j.already ? ' (ya registrada)' : ''}${j.days_left != null ? ` · quedan ${j.days_left} días` : ''}`);
    else log(`Ingreso no registrado (${item.pin} ${item.name}): ${j.error || 'HTTP ' + r.status}`);
    state.queue.shift();
    saveState(state);
  }
}

// ════════════════════════════════════════════════════════════════
//  Prueba de conexión
// ════════════════════════════════════════════════════════════════
async function probar(cfg) {
  const dev = makeDevice(cfg);
  let ok = true;
  console.log('\n1) Terminal Hikvision en ' + dev.base);
  try {
    const r = await dev.request('GET', '/ISAPI/System/deviceInfo');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const tag = (t) => (r.text.match(new RegExp(`<${t}>([^<]*)</${t}>`)) || [])[1] || '?';
    console.log(`   ✓ Conectado: ${tag('model')} · firmware ${tag('firmwareVersion')} ${tag('firmwareReleasedDate')} · serie ${tag('serialNumber')}`);
    const t = await dev.request('GET', '/ISAPI/System/time');
    const lt = (t.text.match(/<localTime>([^<]*)<\/localTime>/) || [])[1];
    if (lt) {
      const diff = Math.round((Date.parse(lt) - Date.now()) / 1000);
      console.log(`   ${Math.abs(diff) > 120 ? '⚠' : '✓'} Hora del terminal: ${lt} (diferencia con esta PC: ${diff} s)`);
      if (Math.abs(diff) > 120) { console.log('     → Ajusta la hora del terminal (zona horaria UTC-05:00 y NTP activado).'); ok = false; }
    }
    const cap = await dev.request('GET', '/ISAPI/AccessControl/UserInfo/count?format=json');
    if (cap.json && cap.json.UserInfoCount) console.log(`   ✓ Personas registradas en el terminal: ${cap.json.UserInfoCount.userNumber}`);
    const fc = await dev.request('GET', '/ISAPI/Intelligent/FDLib/capabilities?format=json');
    console.log(`   ${fc.ok ? '✓' : '⚠'} Cargar rostros desde fotos: ${fc.ok ? 'el terminal lo admite' : 'no se pudo confirmar (HTTP ' + fc.status + ')'}`);
    const ev = await fetchEvents(dev, Date.now() - 24 * 3600e3, Date.now() + 60e3);
    const passes = ev.filter((e) => methodOf(e, cfg));
    console.log(`   ✓ Eventos de las últimas 24 h: ${ev.length} (ingresos reconocidos: ${passes.length})`);
    for (const e of passes.slice(-5)) console.log(`     · ${e.time}  ID ${e.employeeNoString}  ${e.name || ''}  → ${methodOf(e, cfg)}`);
  } catch (e) {
    ok = false;
    console.log('   ✗ ' + e.message);
    console.log('     → Revisa terminal_ip, usuario y clave en config.json, y que esta PC esté en la misma red WiFi del gimnasio.');
  }

  console.log('\n2) Web ' + cfg.site);
  try {
    const r = await site(cfg, 'GET', '/api/device-members');
    if (!r.ok) throw new Error((r.json && r.json.error) || 'HTTP ' + r.status);
    const ms = r.json.members, valid = ms.filter((m) => m.valid);
    console.log(`   ✓ Clave aceptada. Personas: ${ms.length} (con acceso: ${valid.length}, bloqueadas: ${ms.length - valid.length})`);
  } catch (e) {
    ok = false;
    console.log('   ✗ ' + e.message);
    console.log('     → Revisa "sitio" y "clave_equipo" (debe ser igual a DEVICE_KEY en Vercel).');
  }
  console.log('\n3) Aperturas del torniquete desde la app (pase diario)');
  try { await supaRpc(cfg, 'door_done', { p_id: 0, p_ok: false }); console.log('   ✓ Conectado (las aperturas pedidas desde la app se hacen en 1-2 s)'); }
  catch (e) { console.log('   ⚠ ' + (e.status === 404 ? 'falta ejecutar supabase/043_abrir_torniquete.sql' : e.message) + ' (el resto funciona igual)'); }
  console.log(ok ? '\nTodo listo. Inicia el agente con: node agente.js\n' : '\nCorrige lo marcado con ✗ / ⚠ y vuelve a probar.\n');
  process.exitCode = ok ? 0 : 1;   // (process.exit() con conexiones abiertas cuelga Node en Windows)
}

// ════════════════════════════════════════════════════════════════
//  Bucle principal
// ════════════════════════════════════════════════════════════════
async function main() {
  const cfg = loadConfig();
  if (process.argv.includes('--probar')) return probar(cfg);
  const fi = process.argv.indexOf('--foto');
  if (fi > 0) {   // prueba manual: node agente.js --foto 2 foto.jpg
    const no = process.argv[fi + 1], file = process.argv[fi + 2];
    if (!/^\d+$/.test(no || '') || !file || !fs.existsSync(file)) { console.log('Uso: node agente.js --foto <ID> <foto.jpg>'); return; }
    try { await uploadFace(makeDevice(cfg), no, fs.readFileSync(file)); console.log(`✓ Rostro cargado en el ID ${no}. Pruébalo en el torniquete.`); }
    catch (e) { console.log('✗ ' + e.message); process.exitCode = 1; }
    return;
  }
  if (process.argv.includes('--abrir')) {   // prueba: node agente.js --abrir
    try { await openDoor(makeDevice(cfg), cfg); console.log('✓ El torniquete recibió la orden de abrir.'); }
    catch (e) { console.log('✗ ' + (e.cause ? e.cause.code || e.message : e.message)); process.exitCode = 1; }
    try { await supaRpc(cfg, 'door_done', { p_id: 0, p_ok: false }); console.log('✓ Conexión con las aperturas de la app (Supabase): OK'); }
    catch (e) { console.log('✗ Aperturas de la app: ' + e.message); process.exitCode = 1; }
    return;
  }

  const dev = makeDevice(cfg);
  const state = loadState();
  log(`Agente iniciado · terminal ${dev.base} · web ${cfg.site}`);

  let lastSync = 0, busy = false, lastErr = '', busySince = 0;
  // Vigilante: si una vuelta se queda trabada más de 2 minutos (el terminal o la red no responden
  // y la conexión queda colgada), el agente se cierra y el supervisor lo vuelve a iniciar solo.
  setInterval(() => {
    if (busy && Date.now() - busySince > 120e3) { log('Agente trabado más de 2 minutos: se reinicia solo.'); process.exit(3); }
  }, 15e3).unref();
  const tick = async () => {
    if (busy) return;
    busy = true; busySince = Date.now();
    try {
      if (runtime.forceSync || Date.now() - lastSync >= cfg.syncSec * 1000) { runtime.forceSync = false; await syncMembers(dev, cfg, state); lastSync = Date.now(); }
      if (Date.now() - runtime.lastFacesMs >= 10e3) { runtime.lastFacesMs = Date.now(); await syncFaces(dev, cfg, state); }
      await collectEvents(dev, cfg, state);
      await flushQueue(cfg, state);
      if (lastErr) { log('Conexión recuperada.'); lastErr = ''; }
    } catch (e) {
      const msg = e.name === 'TimeoutError' ? 'tiempo de espera agotado' : e.cause ? e.cause.code || e.message : e.message;
      if (msg !== lastErr) log('ERROR: ' + msg);   // no repetir el mismo error cada pocos segundos
      lastErr = msg;
      try { await flushQueue(cfg, state); } catch (_) {}
    } finally {
      busy = false;
    }
  };
  await tick();
  setInterval(tick, cfg.pollSec * 1000);
  setInterval(() => doorTick(dev, cfg), 1500);   // aperturas desde la app: aparte, para no esperar a las otras tareas
}

// ─── Supervisor: el agente corre como proceso hijo y, si se cierra o se traba, se reinicia en 5 s ───
if (!process.env.JMP_AGENTE_HIJO && !process.argv.some((a) => a === '--probar' || a === '--foto' || a === '--abrir')) {
  const { spawn } = require('child_process');
  let stop = false;
  const start = () => {
    const child = spawn(process.execPath, [__filename, ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, JMP_AGENTE_HIJO: '1' } });
    child.on('exit', (code) => { if (stop) return; log(`El agente se detuvo (código ${code}); se reinicia en 5 s.`); setTimeout(start, 5000); });
    const end = () => { stop = true; child.kill(); process.exit(0); };
    process.once('SIGINT', end); process.once('SIGTERM', end);
  };
  start();
} else {
  main().catch((e) => { log('ERROR FATAL: ' + e.message); process.exit(1); });
}
