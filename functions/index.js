// ===== NEXORA (SAFETY) — FOTOS DE LA VERIFICACION DE PESO Y DEL CAPA =====
// Grupo de funciones "safety". Viven en el proyecto Firebase de EnviroTrack
// (envirotrack-5173f) porque ese ya tiene el plan Blaze; el de SAFETY
// (caputo-cheese) no lo tiene. Se despliegan solas, sin tocar las de
// EnviroTrack:
//
//   firebase deploy --only functions:safety --project envirotrack-5173f
//
// Por que hacen falta: el navegador no puede leer la respuesta de un flujo de
// Power Automate (no manda cabeceras CORS) y la URL del flujo no puede quedar
// en el codigo publico de GitHub. Estas dos funciones la esconden y revisan lo
// que entra antes de pasarlo a SharePoint:
//
//   safetyPhotoUpload  POST {fileName, contentBase64, meta}  -> flujo que guarda
//   safetyPhotoGet     POST {fileName}                       -> flujo que devuelve
//
// Las URLs de los flujos van en functions/.env (no esta en git):
//   FLOW_SAFETY_PHOTO_UPLOAD=...
//   FLOW_SAFETY_PHOTO_GET=...
// Sin ellas las funciones responden 503 y la app guarda la foto en el telefono
// hasta que haya donde subirla.

const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
// La llave de caputo-cheese (Secret Manager): ver "ENTRAR A NEXORA" abajo
const CAPUTO_SA = defineSecret("CAPUTO_SA");

const REGION = "us-central1";

// Solo la app publicada y el servidor de desarrollo local. El navegador hace
// cumplir el CORS; la revision de Origin de abajo frena tambien al que llama
// sin navegador y no se molesta en falsificarlo.
const ORIGINS = [
  "https://kamilo16jc.github.io",
  "http://localhost:8145",
  "http://127.0.0.1:8145",
  "http://localhost:8146",      // copia de diseno (pruebas con los emuladores)
];

const OPTS = {
  region: REGION,
  cors: ORIGINS,
  memory: "256MiB",
  timeoutSeconds: 60,
  maxInstances: 3,          // tope de costo: esto no necesita mas
};
// Las que revisan la sesion necesitan la llave de caputo-cheese
const OPTS_SEG = Object.assign({}, OPTS, { secrets: [CAPUTO_SA] });

// El nombre lo arma la app (W-AAAAMMDD-xxxx.jpg) porque el registro de peso lo
// guarda antes de que haya señal. Aqui solo se acepta si tiene esa forma: nada
// de rutas, extensiones raras ni nombres que pisen otra cosa.
// Las fotos del Incident & CAPA report (4 dic 2026) usan el mismo nombre W-
// (meta.kind 'capa'); C- fue su nombre el primer dia y se sigue aceptando.
const NOMBRE = /^[WC]-\d{8}-[a-z0-9]{8,24}\.jpg$/;

// Una foto comprimida pesa 100-200 KB. 2 MB de base64 ya es una que no paso
// por la compresion, o algo que no es una foto.
const MAX_B64 = 2 * 1024 * 1024;

// Freno basico por instancia: si alguien encuentra la direccion, no puede
// llenar SharePoint de golpe.
const RITMO = { ventanaMs: 10 * 60 * 1000, max: 60 };
const vistos = new Map();
function demasiadas(ip) {
  const ahora = Date.now();
  const v = vistos.get(ip);
  if (!v || ahora - v.desde > RITMO.ventanaMs) { vistos.set(ip, { desde: ahora, n: 1 }); return false; }
  v.n++;
  return v.n > RITMO.max;
}

function origenValido(req) {
  return ORIGINS.indexOf(String(req.get("origin") || "")) >= 0;
}

async function llamarFlujo(url, body) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 45000);
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
  } finally {
    clearTimeout(t);
  }
}

// ---- Subir ----
exports.safetyPhotoUpload = onRequest(OPTS_SEG, async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ ok: false, error: "POST only" }); return; }
  if (!origenValido(req)) { res.status(403).json({ ok: false, error: "origin not allowed" }); return; }
  const ses = await sesionValida(req);
  if (ses === "cuota") { res.status(503).json({ ok: false, error: LIMITE }); return; }
  if (!ses) { res.status(401).json({ ok: false, error: "sign in first" }); return; }
  if (demasiadas(req.ip || "?")) { res.status(429).json({ ok: false, error: "too many uploads, try later" }); return; }

  const b = req.body || {};
  const fileName = String(b.fileName || "");
  if (!NOMBRE.test(fileName)) { res.status(400).json({ ok: false, error: "bad file name" }); return; }

  // Solo JPEG de verdad: la app siempre manda JPEG, y en base64 empieza asi
  const b64 = String(b.contentBase64 || "");
  if (!/^\/9j\//.test(b64)) { res.status(400).json({ ok: false, error: "only JPEG photos are accepted" }); return; }
  if (b64.length > MAX_B64) { res.status(413).json({ ok: false, error: "photo too large" }); return; }

  const url = process.env.FLOW_SAFETY_PHOTO_UPLOAD;
  if (!url) { res.status(503).json({ ok: false, error: "not configured" }); return; }

  // Lo que acompaña a la foto va recortado y en texto: el flujo lo puede
  // usar de metadatos, pero nunca decide la ruta ni el nombre.
  const m = b.meta || {};
  const corto = (x, n) => String(x == null ? "" : x).slice(0, n);
  // Por ahora las fotos van a la carpeta y la lista de fotos de EnviroTrack
  // (decision del usuario, 2026-10-16). La etiqueta dice de donde vienen, y
  // NO se manda retestId: EnviroTrack descarta al leer las que no lo traen,
  // asi no le aparecen en sus retests.
  const esCapa = fileName.charAt(0) === "C" || m.kind === "capa";
  const etiqueta = (esCapa
    ? ["SAFETY CAPA",
       m.report ? corto(m.report, 30) : "",
       m.lot ? "LOT " + corto(m.lot, 40) : "",
       m.note ? corto(m.note, 80) : "",
       m.by ? corto(m.by, 60) : ""]
    : ["SAFETY weight check",
       m.kind === "bag" ? "Bag LOT" : m.kind === "label" ? "Label" : "",
       m.line ? "Line " + corto(m.line, 10) : "",
       m.lot ? "LOT " + corto(m.lot, 40) : "",
       m.by ? corto(m.by, 60) : ""]).filter(Boolean).join(" · ");
  try {
    const r = await llamarFlujo(url, {
      fileName: fileName,
      contentBase64: b64,
      label: etiqueta.slice(0, 200),
      date: corto(m.date, 30),
      line: corto(m.line, 10),
      product: corto(m.product, 40),
      lot: corto(m.lot, 40),
      by: corto(m.by, 60),
      uploadedAt: new Date().toISOString(),
    });
    if (r.ok) { res.status(200).json({ ok: true, fileName: fileName }); return; }
    res.status(502).json({ ok: false, error: "flow returned HTTP " + r.status });
  } catch (e) {
    res.status(502).json({ ok: false, error: "could not reach the flow" });
  }
});

// ---- Ver ----
// La foto se trae por el flujo (con la conexion del dueño), asi se ve para
// todos aunque no tengan sesion de SharePoint en ese equipo.
exports.safetyPhotoGet = onRequest(OPTS_SEG, async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ ok: false, error: "POST only" }); return; }
  if (!origenValido(req)) { res.status(403).json({ ok: false, error: "origin not allowed" }); return; }
  const ses = await sesionValida(req);
  if (ses === "cuota") { res.status(503).json({ ok: false, error: LIMITE }); return; }
  if (!ses) { res.status(401).json({ ok: false, error: "sign in first" }); return; }

  const fileName = String((req.body || {}).fileName || "");
  if (!NOMBRE.test(fileName)) { res.status(400).json({ ok: false, error: "bad file name" }); return; }

  const url = process.env.FLOW_SAFETY_PHOTO_GET;
  if (!url) { res.status(503).json({ ok: false, error: "not configured" }); return; }

  try {
    const r = await llamarFlujo(url, { fileName: fileName });
    const text = await r.text();
    // Si el archivo no esta, el flujo falla antes de responder (Power Automate
    // devuelve 502): lo mas probable es que la foto no haya subido todavia.
    if (!r.ok) { res.status(404).json({ ok: false, error: "not found" }); return; }
    // El flujo puede devolver el base64 suelto, entre comillas (JSON) o el
    // contenido del archivo tal cual ({"$content-type":..., "$content":...})
    let c = (text || "").trim();
    if (c[0] === '"' || c[0] === "{") { try { c = JSON.parse(c); } catch (e) { /* se queda como vino */ } }
    if (c && typeof c === "object") c = c.$content || c.content || (c.body && c.body.$content) || "";
    if (!/^\/9j\//.test(String(c))) { res.status(404).json({ ok: false, error: "not found" }); return; }
    res.set("Cache-Control", "private, max-age=86400");
    res.status(200).json({ ok: true, content: c });
  } catch (e) {
    res.status(502).json({ ok: false, error: "could not reach the flow" });
  }
});

// ===== ENTRAR A NEXORA (seguridad, 10 nov 2026) =====
// Antes la app revisaba la contraseña en el telefono y hablaba con Firestore
// de forma anonima: con la direccion de la app cualquiera podia leer y borrar
// toda la base. Ahora la contraseña se revisa AQUI, y si es buena se entrega
// un pase firmado de Firebase (custom token) del proyecto caputo-cheese con el
// numero de operador. Las reglas de Firestore (firestore-safety/firestore.rules)
// solo dejan pasar a quien trae ese pase y tiene su acceso activo en
// access/{operador}, que escribe esta funcion y que el panel de Admin revoca.
//
// La llave de caputo-cheese vive en Secret Manager (CAPUTO_SA), nunca en git:
//   firebase functions:secrets:set CAPUTO_SA --data-file <llave.json> --project envirotrack-5173f
//
//   safetyLogin  POST {username, password} -> {ok, token, me, staff, admin}

const crypto = require("crypto");

let _caputo = null;
function caputo() {
  if (_caputo) return _caputo;
  const { initializeApp, cert, getApps } = require("firebase-admin/app");
  const ya = getApps().find((a) => a.name === "caputo");
  if (ya) return (_caputo = ya);
  const opts = { projectId: "caputo-cheese" };
  // En los emuladores no hace falta la llave (y no existe)
  if (!process.env.FUNCTIONS_EMULATOR) opts.credential = cert(JSON.parse(CAPUTO_SA.value()));
  return (_caputo = initializeApp(opts, "caputo"));
}
const fsCaputo = () => require("firebase-admin/firestore").getFirestore(caputo());
const authCaputo = () => require("firebase-admin/auth").getAuth(caputo());

// Hasta cerrar la puerta (SAFETY_STRICT=1 en functions/.env) las fotos siguen
// aceptando a la app vieja, que aun no manda sesion.
// 21 dic 2026: con la cuota de lecturas de caputo-cheese agotada, revisar el
// acceso fallaba y la app decia "sign in first" aunque la sesion estaba bien.
// Ahora se distingue: la cuota agotada contesta 503 con su propio mensaje.
const LIMITE = "the server reached its daily limit, try again later";
function esCuota(e) {
  return !!e && (e.code === 8 || /RESOURCE_EXHAUSTED|quota/i.test(String(e.message || "")));
}
async function sesionValida(req) {
  const h = String(req.get("authorization") || "");
  const tok = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!tok) return process.env.SAFETY_STRICT !== "1";
  let d;
  try {
    d = await authCaputo().verifyIdToken(tok);
  } catch (e) {
    return false;
  }
  if (!d.op) return false;
  try {
    const a = await fsCaputo().doc("access/" + d.op).get();
    return a.exists && a.get("active") === true;
  } catch (e) {
    if (esCuota(e)) return "cuota";
    return false;
  }
}

// ---- La contraseña: los mismos tres esquemas que la app ----
function igual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function pbkdf2Hex(pass, saltHex, iter) {
  return crypto.pbkdf2Sync(Buffer.from(String(pass), "utf8"), Buffer.from(saltHex, "hex"), iter, 32, "sha256").toString("hex");
}
// 'ok' (PBKDF2), 'upgrade' (SHA-256 viejo: se re-guarda), 'pin' (de la era del PIN) o false
function verificar(op, pass) {
  const s = String(op.passHash || "");
  if (s.indexOf("pbkdf2$") === 0) {
    const p = s.split("$");
    const iter = parseInt(p[1], 10);
    if (!(iter >= 1000 && iter <= 2000000) || !/^[0-9a-f]+$/i.test(p[2] || "")) return false;
    return igual(pbkdf2Hex(pass, p[2], iter), p[3]) ? "ok" : false;
  }
  if (s) {
    const h = crypto.createHash("sha256")
      .update(String(op.username || op.name).toLowerCase() + ":" + pass + ":safetyQC", "utf8").digest("hex");
    return igual(h, s) ? "upgrade" : false;
  }
  if (op.pin) return igual(String(pass), String(op.pin)) ? "pin" : false;
  return false;
}
function hashNuevo(pass) {
  const sal = crypto.randomBytes(16).toString("hex"), iter = 150000;
  return "pbkdf2$" + iter + "$" + sal + "$" + pbkdf2Hex(pass, sal, iter);
}

// ¿Administrador? El rol protegido, o quien tiene marcado el panel de Admin
function esAdmin(op, roles) {
  if (op.role === "admin") return true;
  const r = (roles || []).find((x) => x && x.key === op.role) || {};
  const pantallas = (op.screens && op.screens.length) ? op.screens : (r.screens || []);
  return pantallas.some((x) => /(^|:)screen-admin$/.test(String(x)));
}
// Lo que puede viajar a cualquier telefono: sin contraseñas
function publico(op) {
  const o = Object.assign({}, op);
  delete o.passHash; delete o.pin;
  return o;
}

// Freno a la fuerza bruta (por instancia): por direccion y por usuario
const INTENTOS = new Map();
function bloqueado(clave, max, ventanaMs) {
  const v = INTENTOS.get(clave);
  return !!(v && Date.now() - v.desde < ventanaMs && v.n >= max);
}
function fallo(clave, ventanaMs) {
  const ahora = Date.now(), v = INTENTOS.get(clave);
  if (!v || ahora - v.desde > ventanaMs) INTENTOS.set(clave, { desde: ahora, n: 1 });
  else v.n++;
}

exports.safetyLogin = onRequest(Object.assign({}, OPTS_SEG, { memory: "512MiB" }), async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ ok: false, error: "POST only" }); return; }
  if (!origenValido(req)) { res.status(403).json({ ok: false, error: "origin not allowed" }); return; }
  const b = req.body || {};
  const id = String(b.username || "").trim().toLowerCase().slice(0, 120);
  const pass = String(b.password || "").slice(0, 200);
  if (!id || !pass) { res.status(400).json({ ok: false, error: "missing" }); return; }

  const ip = "ip:" + (req.ip || "?"), us = "u:" + id;
  if (bloqueado(ip, 30, 10 * 60000) || bloqueado(us, 8, 15 * 60000)) {
    res.status(429).json({ ok: false, error: "too many attempts" }); return;
  }
  try {
    const fs = fsCaputo();
    const [opsDoc, rolesDoc] = await Promise.all([fs.doc("config/operators").get(), fs.doc("config/roles").get()]);
    const ops = (opsDoc.exists && opsDoc.get("list")) || [];
    const roles = (rolesDoc.exists && rolesDoc.get("list")) || [];
    const op = ops.find((o) => o && ((o.username && String(o.username).toLowerCase() === id) ||
                                     (o.email && String(o.email).toLowerCase() === id) ||
                                     (o.name && String(o.name).toLowerCase() === id)));
    const r = op ? verificar(op, pass) : false;
    if (!op || !r) {
      fallo(ip, 10 * 60000); fallo(us, 15 * 60000);
      res.status(401).json({ ok: false, error: "wrong" }); return;
    }
    INTENTOS.delete(us);
    const opId = String(op.id);
    const admin = esAdmin(op, roles);

    // El hash viejo se re-guarda con PBKDF2 (la app ya no puede: la lista de
    // usuarios solo la escribe el administrador)
    if (r === "upgrade") {
      const nh = hashNuevo(pass);
      await fs.runTransaction(async (t) => {
        const d = await t.get(fs.doc("config/operators"));
        const l = (d.exists && d.get("list")) || [];
        const x = l.find((o) => o && String(o.id) === opId);
        if (!x) return;
        x.passHash = nh;
        t.set(fs.doc("config/operators"), { list: l, updatedAt: new Date().toISOString() }, { merge: true });
      });
      op.passHash = nh;
    }

    // El acceso: lo que miran las reglas en cada lectura y escritura
    await fs.doc("access/" + opId).set({
      active: true, admin: admin, role: String(op.role || ""), name: String(op.name || ""),
      at: new Date().toISOString(),
    });
    const token = await authCaputo().createCustomToken("op-" + opId, { op: opId, admin: admin });

    // Para entrar sin señal la proxima vez en este telefono: SOLO su propia
    // credencial. La lista de usuarios va sin contraseñas.
    const me = publico(op);
    me.cred = { passHash: op.passHash || "", pin: op.passHash ? "" : String(op.pin || "") };
    res.status(200).json({ ok: true, token: token, admin: admin, me: me, staff: ops.filter(Boolean).map(publico) });
  } catch (e) {
    console.error("safetyLogin", e && e.message);
    res.status(503).json({ ok: false, error: esCuota(e) ? LIMITE : "login unavailable" });
  }
});

// ===== AVISOS EN EL TELEFONO (notificaciones) =====
// Pedido del usuario (20 nov 2026): que el telefono avise solo, aunque la app
// este cerrada, cuando falta el GMP, una temperatura, los pesos de una linea,
// el metal detector de una linea que corrio o el Pre-Op. QUE avisar lo decide
// functions/avisos-reglas.js (el mismo archivo que usa la app abierta).
//
//   safetyReminders  cada 15 minutos (hora de la planta): revisa el turno y
//                    manda lo nuevo a los telefonos que lo pidieron
//   safetyPushKey    GET -> {publicKey}: la llave publica con la que la app
//                    se suscribe
//
// Los telefonos se anotan en caputo-cheese pushSubs/{id} (lo escribe la app:
// su suscripcion, turno(s) y que avisos quiere). Lo ya mandado se apunta en
// pushState/{dia}-{turno} para no repetirlo.
//
// La llave privada (VAPID) va en Secret Manager, nunca en git:
//   node functions/tools/avisos-setup.js   (la crea, la guarda y despliega)
const { onSchedule } = require("firebase-functions/v2/scheduler");
const AVISOS = require("./avisos-reglas");
const VAPID_PRIVATE = defineSecret("SAFETY_VAPID_PRIVATE");
const PLANTA_TZ = "America/Chicago";   // tambien en avisos-revisar.js
const VAPID_CONTACTO = "https://kamilo16jc.github.io/SAFETY/";

const { revisarAvisos, horaPlanta, vapidPublica } = require("./avisos-revisar");

// Lo de Firestore (caputo-cheese): solo lo del turno, no colecciones enteras
function ioFirestore() {
  const db = fsCaputo();
  const docs = (q) => q.get().then((s) => s.docs.map((d) => Object.assign({ id: d.id }, d.data())));
  const entre = (col, a, b) => docs(db.collection(col).where("date", ">=", a).where("date", "<", b));
  return {
    config: () => db.doc("config/reminders").get().then((d) => (d.exists ? d.data() : {})),
    subs: () => docs(db.collection("pushSubs").where("active", "==", true)),
    datos: async (ctx) => {
      const d = ctx.day, man = AVISOS.diaMas(d, 1);
      const [weights, temps, gmps, preop, metal, runs] = await Promise.all([
        entre("weights", d, AVISOS.diaMas(d, 2)),
        entre("temps", d, man), entre("gmps", d, man), entre("preop", d, man),
        entre("metal", AVISOS.lunes(d), AVISOS.diaMas(d, 2)),
        entre("runs", d, man),
      ]);
      return { weights, temps, gmps, preop, metal, runs };
    },
    estado: (ctx) => db.doc("pushState/" + ctx.day + "-" + ctx.shift).get().then((x) => (x.exists ? (x.get("sent") || {}) : {})),
    apuntar: (ctx, llaves) => {
      const sent = {};
      llaves.forEach((k) => { sent[k] = new Date().toISOString(); });
      return db.doc("pushState/" + ctx.day + "-" + ctx.shift).set({ sent, updatedAt: new Date().toISOString() }, { merge: true });
    },
    olvidar: (s) => db.doc("pushSubs/" + s.id).delete().catch(() => {}),
  };
}

exports.safetyReminders = onSchedule({
  schedule: "*/15 * * * *", timeZone: PLANTA_TZ, region: REGION,
  secrets: [CAPUTO_SA, VAPID_PRIVATE], memory: "256MiB", timeoutSeconds: 120, maxInstances: 1,
}, async () => {
  const webpush = require("web-push");
  const priv = String(VAPID_PRIVATE.value() || "").trim();
  webpush.setVapidDetails(VAPID_CONTACTO, vapidPublica(priv), priv);
  const io = ioFirestore();
  io.enviar = async (s, aviso) => {
    try {
      await webpush.sendNotification(s.sub, JSON.stringify(aviso),
        { TTL: 1800, urgency: "high", topic: String(aviso.tag || "nx").replace(/[^A-Za-z0-9]/g, "").slice(0, 32) || "nx" });
      return "ok";
    } catch (e) {
      if (e && (e.statusCode === 404 || e.statusCode === 410)) return "gone";
      console.error("safetyReminders send", e && e.statusCode, e && e.body);
      return "error";
    }
  };
  const r = await revisarAvisos(io, horaPlanta(new Date()));
  if (r.ctx) console.log("safetyReminders", r.ctx.day, "shift " + r.ctx.shift, "t=" + r.ctx.t, "new " + r.nuevos.length, "sent " + r.enviados);
});

exports.safetyPushKey = onRequest(Object.assign({}, OPTS, { secrets: [VAPID_PRIVATE] }), async (req, res) => {
  if (!origenValido(req)) { res.status(403).json({ ok: false }); return; }
  try {
    res.set("Cache-Control", "public, max-age=3600");
    res.status(200).json({ ok: true, publicKey: vapidPublica(VAPID_PRIVATE.value()) });
  } catch (e) {
    res.status(503).json({ ok: false });
  }
});


// ===== FORMAS DEL LABORATORIO: COPIA EN SHAREPOINT Y CORREO AL LAB (9 dic 2026) =====
// Pedido del usuario: "un flujo completo para enviar las submission forms, y
// que las copias se guarden en el SharePoint de la empresa, como EnviroTrack".
// Lo de adentro (fila de espera, bitacora, reglas) esta en functions/labsend.js;
// el correo en functions/labemail.js.
//
//   safetyLabForm      POST {op:'who'}                      -> {canSend, configured}
//                      POST {op:'submit', ...forma}         -> guarda la copia / envia / programa
//                      POST {op:'submit', forms:[...], sendToLab:true} -> varias formas en UN correo
//                      POST {op:'schedule', subId, action}  -> cancel | reschedule | now | retry
//                      POST {op:'coaMake', ...}             -> el COA en SharePoint (functions/coamake.js)
//   safetyLabQueueRun  cada minuto: manda el siguiente de la fila (uno por minuto)
//
// En functions/.env (no esta en git):
//   FLOW_SAFETY_LAB_FORM=<URL del flujo "SAFETY - Lab submission">
//   SAFETY_LAB_SENDERS=<operador>:<correo de la firma>,...   (quien puede enviar al lab)
// Despliegue (solo estas dos; safetyReminders necesita su llave aparte):
//   firebase deploy --only functions:safety:safetyLabForm,functions:safety:safetyLabQueueRun --project envirotrack-5173f
const { FieldValue } = require("firebase-admin/firestore");
const { buildLabEmail } = require("./labemail");
function appEnviro() {
  const { initializeApp, getApps } = require("firebase-admin/app");
  return getApps().find((a) => a.name === "[DEFAULT]") || initializeApp();
}
const fsEnviro = () => require("firebase-admin/firestore").getFirestore(appEnviro());

// Firma, web y direccion del correo: los mismos de EnviroTrack (private/labEmail)
let _labCfg = { at: 0, cfg: {} };
async function labEmailCfg() {
  if (Date.now() - _labCfg.at < 5 * 60000) return _labCfg.cfg;
  let c = {};
  try {
    const d = await fsEnviro().doc("private/labEmail").get();
    c = d.exists ? d.data() : {};
    if (c && typeof c.json === "string") c = JSON.parse(c.json);
  } catch (e) { console.warn("[labEmail] config", e.message); c = {}; }
  _labCfg = { at: Date.now(), cfg: c || {} };
  return _labCfg.cfg;
}

const LAB = require("./labsend")({
  dbE: fsEnviro, dbC: fsCaputo, FieldValue, buildLabEmail, emailCfg: labEmailCfg,
  flowUrl: () => process.env.FLOW_SAFETY_LAB_FORM || "",
});

// COA en SharePoint (functions/coamake.js): op 'coaMake' de safetyLabForm
//   POST {op:'coaMake', custKey, num, fields, results} -> {ok, name, link, blank, warnings} | {ok:false, exists, error}
const COA_MAKE = require("./coamake")({
  dbE: fsEnviro, dbC: fsCaputo,
  flowUrl: () => process.env.FLOW_SAFETY_LAB_FORM || "",
});

// Aqui SI hace falta la sesion (nada de "modo estreno"): el operador sale del pase
async function quienEs(req) {
  const h = String(req.get("authorization") || "");
  const tok = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!tok) return null;
  let d;
  try {
    d = await authCaputo().verifyIdToken(tok);
  } catch (e) {
    return null;
  }
  if (!d.op) return null;
  try {
    const a = await fsCaputo().doc("access/" + d.op).get();
    if (!a.exists || a.get("active") !== true) return null;
    return { op: String(d.op), name: String(a.get("name") || "") };
  } catch (e) {
    return esCuota(e) ? { cuota: true } : null;
  }
}
const RITMO_LAB = new Map();
function demasiadasLab(clave) {
  const ahora = Date.now(), v = RITMO_LAB.get(clave);
  if (!v || ahora - v.desde > 10 * 60000) { RITMO_LAB.set(clave, { desde: ahora, n: 1 }); return false; }
  v.n++;
  return v.n > 40;
}

exports.safetyLabForm = onRequest(Object.assign({}, OPTS_SEG, { memory: "512MiB", timeoutSeconds: 300 }), async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ ok: false, error: "POST only" }); return; }
  if (!origenValido(req)) { res.status(403).json({ ok: false, error: "origin not allowed" }); return; }
  const who = await quienEs(req);
  if (who && who.cuota) { res.status(503).json({ ok: false, error: LIMITE }); return; }
  if (!who) { res.status(401).json({ ok: false, error: "sign in first" }); return; }
  const b = req.body || {};
  const op = String(b.op || "");
  try {
    if (op === "who") {
      res.status(200).json({ ok: true, canSend: LAB.canSend(who.op), configured: !!process.env.FLOW_SAFETY_LAB_FORM });
      return;
    }
    if (demasiadasLab(who.op)) { res.status(429).json({ ok: false, error: "too many forms, try later" }); return; }
    if (op === "submit") { res.status(200).json(Object.assign({ ok: true }, await LAB.submit(who, b))); return; }
    if (op === "schedule") { res.status(200).json(Object.assign({ ok: true }, await LAB.schedule(who, b))); return; }
    if (op === "coaMake") { res.status(200).json(await COA_MAKE.make(who, b)); return; }
    // Boton Sync Excel (Sample Analysis): la misma vuelta del reloj, cuando la piden
    if (op === "coaSyncState") { res.status(200).json({ ok: true, state: await COA_LOG.estado() }); return; }
    if (op === "coaSync") {
      let r;
      try { r = await COA_LOG.runOnce({ force: true, by: who.name || who.op }); }
      catch (e) {
        console.error("[coaSync]", who.op, String(e && e.message || e).slice(0, 200));
        res.status(200).json({ ok: false, error: "the Excel sync failed: " + String(e && e.message || e).slice(0, 160), state: await COA_LOG.estado().catch(() => null) });
        return;
      }
      if (!r) { res.status(200).json({ ok: false, error: "the Excel sync is not configured" }); return; }
      if (r.busy) { res.status(200).json({ ok: false, busy: true, error: "a sync is already running" }); return; }
      const rev = r.rev || {};
      const corto = { sent: r.sent || 0, added: r.added || 0, updated: r.updated || 0, conflict: r.conflict || 0,
        rev: { created: rev.created || 0, updated: rev.updated || 0, conflict: rev.conflict || 0 } };
      console.log("[coaSync]", who.op, JSON.stringify(corto));
      // y el COA automatico mira la hoja otra vez, reintentando los "Not made"
      await COA_AUTO.avisar(true).catch((e) => console.warn("[coaSync] auto", e && e.message));
      res.status(200).json({ ok: true, res: corto, state: await COA_LOG.estado() });
      return;
    }
    res.status(400).json({ ok: false, error: "unknown op" });
  } catch (e) {
    if (e instanceof LAB.Rechazo || e instanceof COA_MAKE.Rechazo) { res.status(e.status).json({ ok: false, error: e.message }); return; }
    console.error("safetyLabForm", e);
    res.status(500).json({ ok: false, error: "server error" });
  }
});

exports.safetyLabQueueRun = onSchedule({
  schedule: "every 1 minutes", region: REGION, secrets: [CAPUTO_SA],
  memory: "512MiB", timeoutSeconds: 300, maxInstances: 1,
}, async () => {
  const r = await LAB.runOnce();
  if (r) console.log("[labSend]", JSON.stringify(r));
});

// ===== SAFETY → EXCEL "COA Sample Analysis" DEL EQUIPO (functions/coalog.js) =====
// Dos vueltas fijas al dia, 1:00 am y 1:00 pm hora de Chicago, y las demas
// con el boton Sync Excel de Sample Analysis (op 'coaSync' de safetyLabForm).
// 11 dic 2026: cada 5 minutos gastaba el limite diario de lecturas de
// caputo-cheese (plan gratis, 50.000). Las muestras que cambiaron van a la hoja
// COA<año> por el mismo flujo de las formas (op 'coaSync' → Office Script
// "SAFETY COA sync"). Una vez por hora repasa 60 dias y los conflictos.
// Y de vuelta (10 dic 2026): la misma vuelta lee la hoja y copia a Sample
// Analysis lo que escribieron ahi (filas nuevas de ella y cambios); ver coalog.js.
// Despliegue: firebase deploy --only functions:safety:safetyCoaLogRun --project envirotrack-5173f
const COA_LOG = require("./coalog")({
  dbE: fsEnviro, dbC: fsCaputo,
  flowUrl: () => process.env.FLOW_SAFETY_LAB_FORM || "",
});
exports.safetyCoaLogRun = onSchedule({
  schedule: "0 1,13 * * *", timeZone: PLANTA_TZ, region: REGION, secrets: [CAPUTO_SA],
  memory: "512MiB", timeoutSeconds: 540, maxInstances: 1,
}, async () => {
  // la de la 1 am repasa 60 dias y los conflictos; la de la 1 pm, lo normal
  const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: PLANTA_TZ, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const r = await COA_LOG.runOnce({ wide: h < 12 });
  if (r) console.log("[coaLog]", JSON.stringify(r));
  // el COA automatico tambien; la de la 1 am reintenta los "Not made"
  try {
    const a = await COA_AUTO.run({ retry: h < 12 });
    console.log("[coaAuto]", JSON.stringify(a));
  } catch (e) { console.error("[coaAuto]", String(e && e.message || e).slice(0, 300)); }
});

// ===== COA AUTOMATICO DESDE EL EXCEL (functions/coaauto.js, 11 dic 2026) =====
// El flujo "SAFETY - COA watch" (SharePoint: cambio el archivo COA Sample
// Analysis) llama a safetyCoaPing; el ping solo deja "pendiente" (no trae
// datos ni hace nada mas, por eso no lleva clave). safetyCoaAutoRun mira cada
// 2 minutos: si hay pendiente, lee la hoja, hace los COA de las filas listas
// (Customer + Order # + PO# + Yeast + Mold) y escribe el aviso en la columna Z y en
// la pestana "COA Status". Solo lee caputo-cheese cuando hay algo que hacer.
// Despliegue: firebase deploy --only functions:safety:safetyCoaPing,functions:safety:safetyCoaAutoRun --project envirotrack-5173f
// Interruptor: COA_AUTO_ON=1 en functions/.env (y desplegar). Apagado no hace nada.
const COA_AUTO = require("./coaauto")({ dbE: fsEnviro, dbC: fsCaputo, coaLog: COA_LOG, coaMake: COA_MAKE,
  on: () => process.env.COA_AUTO_ON === "1" });
const RITMO_PING = { desde: 0, n: 0 };
exports.safetyCoaPing = onRequest({ region: REGION, memory: "256MiB", timeoutSeconds: 30, maxInstances: 1 }, async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ ok: false }); return; }
  // tope: el flujo avisa como mucho unas veces por minuto
  const ahora = Date.now();
  if (ahora - RITMO_PING.desde > 60000) { RITMO_PING.desde = ahora; RITMO_PING.n = 0; }
  if (++RITMO_PING.n > 6) { res.status(429).json({ ok: false }); return; }
  try {
    await COA_AUTO.avisar(false);
    res.status(200).json({ ok: true });
  } catch (e) {
    console.error("[coaPing]", e && e.message);
    res.status(500).json({ ok: false });
  }
});
exports.safetyCoaAutoRun = onSchedule({
  schedule: "every 2 minutes", region: REGION, secrets: [CAPUTO_SA],
  memory: "512MiB", timeoutSeconds: 540, maxInstances: 1,
}, async () => {
  const r = await COA_AUTO.siPendiente();
  if (r) console.log("[coaAuto]", JSON.stringify(r));
});
