// ===== FORMAS DEL LABORATORIO → SHAREPOINT Y CORREO AL LAB (9 dic 2026) =====
// Igual que EnviroTrack: la app arma el Excel (ARF) y lo manda aqui; esto lo
// pasa a un flujo de Power Automate que
//   1) guarda la copia en SharePoint, en la carpeta del equipo: QualityAssurance ›
//      Third Party Laboratory Services › Matrix › Submission Forms › AAAA › MM-AAAA
//      (el flujo crea el año y el mes nuevos solos). El nombre es el del equipo:
//      "Cliente, codigos-LOTs-MMDDAA.xlsx"; si ya existe, el flujo la reemplaza.
//   2) si va al laboratorio, manda el correo "Ficha" con el Excel adjunto
//   3) responde {ok, saved} (saved = como le fue a la copia)
// Varias formas en UN correo (pedido del usuario, 9 dic 2026): la app manda
// forms:[...]; cada forma tiene su fila en la bitacora y su copia (una llamada
// al flujo "solo copia" por forma) y al final UNA llamada con el correo y todos
// los Excel en attachments. Si algo falla antes del correo se reintenta todo
// (las copias se reemplazan, no se duplican); el correo va siempre al final.
//
// Reglas (decisiones del usuario, 9 dic 2026):
//   · Guardar la copia: cualquiera con sesion. Una forma con el MISMO contenido
//     que ya tiene copia no se vuelve a subir.
//   · Enviar al laboratorio: SOLO los operadores de SAFETY_LAB_SENDERS
//     (functions/.env, "operador:correo,..."). El correo sale con la firma de
//     ese correo en private/labEmail (la de EnviroTrack).
//   · Los correos salen uno a la vez, con un minuto entre ellos (en EnviroTrack
//     se perdieron correos mandados a 40 s); se pueden programar hasta 30 dias.
//     Si el flujo falla se reintenta cada 2 minutos, 5 veces.
//
// Donde vive cada cosa:
//   · caputo-cheese  labSubmissions/{id}  la bitacora que ve la app (pantalla
//                                          Lab Submissions); la escribe SOLO esto
//   · envirotrack-5173f safetyLabQueue / safetyLabQueueState / safetyOpLocks:
//     la fila de espera; el Excel de cada forma va aparte en
//     safetyLabQueueFiles/{fila}_{n} (un documento de Firestore es de 1 MB).
//     Ese proyecto cierra a las paginas todo lo que sus reglas no nombran, asi
//     nadie mete un envio a mano. (Los de antes llevan el Excel en "payload".)
const crypto = require("crypto");

const TZ = "America/Chicago";
const MAX_B64 = 850000;                 // cada Excel va en un documento de Firestore (1 MB)
const MAX_FORMS = 10;                   // formas en un mismo correo
const MAX_TOTAL = 8000000;              // todas juntas (la peticion y el correo)
const LOCK_MS = 2 * 60 * 1000;          // doble clic / dos equipos
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// Adjunto del correo. Outlook (Send an email V2) toma un ContentBytes de texto
// TAL CUAL: el Excel llegaba al lab como texto base64 y no abria (10 dic 2026).
// Con {$content-type, $content} Power Automate lo trata como archivo y lo decodifica.
const adjunto = (name, b64) => ({ Name: name, ContentBytes: { "$content-type": XLSX_MIME, "$content": b64 } });

const str = (v, n) => String(v == null ? "" : v).slice(0, n || 200);
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
// Nombre de la copia como lo pone el equipo: "Cliente, codigos-LOTs-MMDDAA.xlsx".
// Fuera lo que SharePoint no acepta en un nombre (" * : < > ? / \ | # % ~ y control).
function nombreArchivo(base) {
  let n = String(base == null ? "" : base).slice(0, 200).replace(/\.xlsx$/i, "")
    .replace(/[\u0000-\u001f\u007f"*:<>?/\\|#%~]+/g, " ")
    .replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "");
  n = n.slice(0, 150).replace(/[\s.,-]+$/g, "");
  return (n || "Submission") + ".xlsx";
}
function chicago(d) {
  const p = {};
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
    .formatToParts(d || new Date()).forEach((x) => { p[x.type] = x.value; });
  return { day: p.year + "-" + p.month + "-" + p.day, hms: p.hour + p.minute + p.second };
}
// "1771575380205:correo@x.com,..." -> {op: correo}
function sendersFrom(txt) {
  const m = {};
  String(txt || "").split(",").forEach((x) => {
    const i = x.indexOf(":");
    const op = (i >= 0 ? x.slice(0, i) : x).trim(), mail = (i >= 0 ? x.slice(i + 1) : "").trim().toLowerCase();
    if (op) m[op] = mail;
  });
  return m;
}
class Rechazo extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

// Filas que vienen de la app: solo texto corto, nada de HTML
function limpiarFilas(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 60) throw new Rechazo(400, "bad rows");
  return rows.map((r) => ({
    code: str(r && r.code, 40), sample: str(r && r.sample, 160), lot: str(r && r.lot, 60),
    n: Math.max(0, Math.min(999, parseInt(r && r.n, 10) || 0)),
    tests: (Array.isArray(r && r.tests) ? r.tests : []).slice(0, 30).map((t) => str(t, 80)).filter(Boolean),
  }));
}

// Una forma que manda la app, revisada. b64 = el Excel.
function leerForma(f) {
  f = f || {};
  const b64 = String(f.contentBase64 || "");
  if (!/^UEsDB/.test(b64)) throw new Rechazo(400, "only .xlsx files");
  if (b64.length > MAX_B64) throw new Rechazo(413, "the form is too large");
  const date = isDay(f.date) ? String(f.date) : "";
  if (!date) throw new Rechazo(400, "bad date");
  const customer = str(f.customer, 120).trim(), customerKey = str(f.customerKey, 120).trim();
  if (!customer || !customerKey) throw new Rechazo(400, "missing customer");
  const rows = limpiarFilas(f.rows);
  return { b64, date, customer, customerKey, rows, fileName: nombreArchivo(f.fileBase),
    folder: date.slice(0, 4) + "/" + date.slice(5, 7),
    hash: sha([customerKey, date, JSON.stringify(rows)].join("|")) };
}

module.exports = (deps) => {
  const { dbE, dbC, FieldValue, flowUrl, emailCfg, buildLabEmail } = deps;
  const env = deps.env || process.env;
  const GAP_MS = Math.max(1, Number(env.LAB_SEND_GAP_SEC || 65)) * 1000;
  const EARLY_MS = Math.min(15000, GAP_MS / 2);
  const RETRY_MS = Math.max(1, Number(env.LAB_RETRY_SEC || 120)) * 1000;
  const LEASE_MS = 6 * 60 * 1000, MAX_TRIES = 5;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));

  const subs = () => dbC().collection("labSubmissions");
  const queue = () => dbE().collection("safetyLabQueue");
  const stateRef = () => dbE().collection("safetyLabQueueState").doc("state");
  const locks = () => dbE().collection("safetyOpLocks");
  const files = () => dbE().collection("safetyLabQueueFiles");
  const waitingQuery = () => queue().where("status", "in", ["queued", "sending", "scheduled"]).limit(200);
  const active = (d, now) => d.status !== "scheduled" || (d.nextTry || 0) <= now;

  const senders = () => sendersFrom(env.SAFETY_LAB_SENDERS);
  const canSend = (op) => Object.prototype.hasOwnProperty.call(senders(), String(op || ""));

  // ---- El flujo ----
  // Una llamada. Devuelve 'Succeeded'|'Failed'|'' (como le fue a la copia);
  // lanza si el flujo no contesto bien.
  async function llamar(body) {
    const url = flowUrl();
    if (!url) throw new Error("flow not configured");
    const doFetch = deps.fetch || fetch;
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 100000);
    let r, text;
    try {
      r = await doFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
      text = await r.text();
    } finally { clearTimeout(t); }
    if (!r.ok) throw new Error("flow returned HTTP " + r.status);
    let j = null;
    try { j = text ? JSON.parse(text) : null; } catch (e) { j = null; }
    // saved = Succeeded si el flujo creo la copia o reemplazo la que ya estaba
    return String((j && j.saved) || "");
  }
  const copiaDe = (f, sendToLab) => ({ fileName: f.fileName, attachName: f.fileName, folder: f.folder, contentBase64: f.b64, sendToLab });

  // El Excel de cada forma: en memoria (recien llegado) o en safetyLabQueueFiles
  async function conExcel(job) {
    return Promise.all((job.forms || []).map(async (f) => {
      if (f.b64) return f;
      const d = f.fileId ? await files().doc(f.fileId).get() : null;
      const b64 = d && d.exists ? String(d.get("contentBase64") || "") : "";
      if (!b64) throw new Error("the form file is missing");
      return Object.assign({}, f, { b64 });
    }));
  }
  async function guardarExcels(jobId, forms) {
    await Promise.all(forms.map((f, i) => files().doc(jobId + "_" + i).set({ job: jobId, contentBase64: f.b64, at: Date.now() })));
    return forms.map((f, i) => { const o = Object.assign({}, f, { fileId: jobId + "_" + i }); delete o.b64; return o; });
  }
  async function borrarExcels(job) {
    await Promise.all((job.forms || []).filter((f) => f.fileId).map((f) => files().doc(f.fileId).delete().catch(() => {})));
  }

  // Manda el trabajo. Devuelve {saved:[por forma]}.
  async function postFlow(job) {
    if (job.payload) {                    // de antes: una forma con el Excel adentro
      const body = JSON.parse(job.payload);
      if (job.sendToLab) {
        const m = buildLabEmail(Object.assign({}, job.mail, { fileName: body.attachName }), await emailCfg(), new Date());
        body.subject = m.subject; body.html = m.html;
        body.attachments = [adjunto(body.attachName, body.contentBase64)];
      }
      return { saved: [await llamar(body)] };
    }
    const forms = await conExcel(job);
    if (!job.sendToLab) return { saved: [await llamar(copiaDe(forms[0], false))] };
    // Primero las copias de la 2a en adelante (una por una: al empezar un mes
    // el flujo crea la carpeta y dos a la vez chocarian); el correo al final
    const saved = [];
    for (let i = 1; i < forms.length; i++) saved[i] = await llamar(copiaDe(forms[i], false));
    const datos = forms.map((f) => ({ customer: f.customer, date: f.date, rows: f.rows, fileName: f.fileName }));
    const m = buildLabEmail(Object.assign({}, job.mail, datos.length > 1 ? { forms: datos } : datos[0]), await emailCfg(), new Date());
    const body = Object.assign(copiaDe(forms[0], true), { subject: m.subject, html: m.html,
      attachments: forms.map((f) => adjunto(f.fileName, f.b64)) });
    saved[0] = await llamar(body);
    return { saved };
  }
  const subIdsDe = (job) => (job.subIds && job.subIds.length ? job.subIds : [job.subId]).filter(Boolean);

  async function marcar(subId, data) {
    if (!subId) return;
    await subs().doc(subId).update(data).catch((e) => console.warn("[labSend] log", e.message));
  }
  // Lo que queda en la bitacora cuando el flujo contesto (forma n del trabajo)
  async function cerrarTodo(job, res) {
    await Promise.all(subIdsDe(job).map((id, n) => marcar(id, cerrado(job, (res.saved || [])[n]))));
  }
  function cerrado(job, saved) {
    const copia = saved === "Failed" ? "failed" : "ok";
    if (job.sendToLab) return { status: "Sent to lab", sentAt: new Date().toISOString(), copy: copia, error: "" };
    return copia === "ok" ? { status: "Saved", copy: "ok", error: "" }
                          : { status: "Save failed", copy: "failed", error: "SharePoint did not save the copy" };
  }

  // ---- Guardar / enviar ----
  // who = {op, name}; b = lo que manda la app: una forma (sus campos sueltos)
  // o varias para UN correo (b.forms, solo al enviar al laboratorio)
  async function submit(who, b) {
    b = b || {};
    const sendToLab = !!b.sendToLab;
    if (sendToLab && !canSend(who.op)) throw new Rechazo(403, "Your account is not allowed to send forms to the laboratory.");
    if (!flowUrl()) throw new Rechazo(503, "not configured");
    const varias = Array.isArray(b.forms) && b.forms.length > 0;
    if (varias && !sendToLab) throw new Rechazo(400, "copies go one by one");
    if (varias && b.forms.length > MAX_FORMS) throw new Rechazo(400, "Up to " + MAX_FORMS + " forms in one e-mail.");
    const forms = (varias ? b.forms : [b]).map(leerForma);
    if (new Set(forms.map((f) => f.hash)).size !== forms.length) throw new Rechazo(400, "The same form is there twice.");
    if (forms.reduce((t, f) => t + f.b64.length, 0) > MAX_TOTAL) throw new Rechazo(413, "Too large for one e-mail: send fewer forms together.");
    const now = new Date(), cz = chicago(now);
    const fileName = forms[0].fileName + (forms.length > 1 ? " + " + (forms.length - 1) + " more" : "");

    // La misma forma ya tiene copia: no se sube otra (solo al guardar)
    if (!sendToLab) {
      const prev = await subs().where("hash", "==", forms[0].hash).limit(20).get();
      const ya = prev.docs.map((d) => d.data()).filter((d) => d.copy === "ok")
        .sort((a, c) => String(c.at).localeCompare(String(a.at)))[0];
      if (ya) return { already: true, at: ya.at, byName: ya.byName || "", fileName: ya.fileName || "" };
    }

    // Doble clic o dos equipos con lo mismo en 2 minutos: una sola vez
    const lockRef = locks().doc("lab_" + sha(forms.map((f) => f.hash).sort().join(",") + "|" + sendToLab));
    const primero = await dbE().runTransaction(async (tx) => {
      const d = await tx.get(lockRef);
      if (d.exists && Date.now() - (d.data().at || 0) < LOCK_MS) return false;
      tx.set(lockRef, { at: Date.now(), by: String(who.op), fileName });
      return true;
    });
    if (!primero) return { duplicate: true };

    let sendAt = Number(b.sendAt) || 0;
    if (!sendToLab || sendAt <= Date.now() + 60000) sendAt = 0;
    if (sendAt > Date.now() + 31 * 86400000) { await lockRef.delete().catch(() => {}); throw new Rechazo(400, "Pick a time within the next 30 days."); }

    const senderEmail = senders()[String(who.op)] || "";
    const pickupDate = isDay(b.pickupDate) ? String(b.pickupDate) : "";
    const subject = str(b.subject, 250).trim();
    // Una fila de la bitacora por forma; las del mismo correo comparten "batch"
    const refs = forms.map(() => subs().doc());
    const batch = forms.length > 1 ? refs[0].id : "";
    await Promise.all(forms.map((f, n) => refs[n].set({
      id: refs[n].id, day: cz.day, at: now.toISOString(),
      customer: f.customer, customerKey: f.customerKey, date: f.date, products: f.rows.length,
      samples: f.rows.reduce((t, r) => t + (r.n || 1), 0),
      codes: f.rows.map((r) => r.code).join(", ").slice(0, 400),
      fileName: f.fileName, folder: f.folder, sendToLab, hash: f.hash,
      status: sendAt ? "Scheduled" : sendToLab ? "Sending" : "Saving", copy: "",
      by: String(who.op), byName: str(who.name, 120),
      sendAt: sendAt ? new Date(sendAt).toISOString() : "", pickupDate, subject, error: "",
      batch, batchSize: forms.length,
    })));
    const subIds = refs.map((r) => r.id), subId = subIds[0];
    const borrarTodo = () => Promise.all(refs.map((r) => r.delete().catch(() => {})).concat([lockRef.delete().catch(() => {})]));

    const job = {
      subId, subIds, lockId: lockRef.id, by: String(who.op), sendToLab, fileName,
      forms: forms.map((f, n) => ({ subId: subIds[n], fileName: f.fileName, folder: f.folder,
        customer: f.customer, date: f.date, rows: f.rows, b64: f.b64 })),
      mail: sendToLab ? { pickupDate, subject, senderEmail, senderName: str(who.name, 120) } : null,
    };

    // La copia sola va directo (no manda correo)
    if (!sendToLab) {
      try {
        const res = await postFlow(job);
        const fin = cerrado(job, res.saved[0]);
        await marcar(subId, fin);
        if (fin.copy !== "ok") await lockRef.delete().catch(() => {});
        return { ok: fin.copy === "ok", status: fin.status, subId, fileName };
      } catch (e) {
        await borrarTodo();
        throw new Rechazo(502, "SharePoint did not answer: " + str(e && e.message, 120));
      }
    }

    // Al laboratorio: el Excel de cada forma queda guardado aparte por si hay
    // que esperar o reintentar
    const jobRef = queue().doc();
    let guardado;
    try { guardado = Object.assign({}, job, { forms: await guardarExcels(jobRef.id, job.forms) }); }
    catch (e) { await borrarTodo(); throw new Rechazo(502, "Could not keep the form: " + str(e && e.message, 120)); }
    const turno = await enFila(jobRef, guardado, sendAt);
    const out = { subId, subIds, fileName, forms: forms.length };
    if (turno.scheduled) return Object.assign(out, { scheduled: true, sendAt: turno.sendAt });
    if (!turno.now) {
      await Promise.all(subIds.map((id) => marcar(id, { status: "In line" })));
      return Object.assign(out, { queued: true, position: turno.position, waitSec: turno.waitSec });
    }
    try {
      const res = await postFlow(job);
      await cerrarTodo(job, res);
      await borrarExcels(guardado);
      const falla = subIds.some((id, n) => res.saved[n] === "Failed");
      return Object.assign(out, { ok: true, status: "Sent to lab", copy: falla ? "failed" : "ok" });
    } catch (e) {
      // No se pierde: queda en la fila y se reintenta solo
      const error = str(e && e.message, 200);
      await jobRef.set(Object.assign({}, guardado, { status: "queued", attempts: 1, createdAt: Date.now(), nextTry: Date.now() + RETRY_MS, error }));
      await Promise.all(subIds.map((id) => marcar(id, { status: "In line", error })));
      return Object.assign(out, { queued: true, retrying: true, error });
    }
  }

  // Va ya, o espera su turno. sendAt (ms) en el futuro = programado.
  async function enFila(ref, job, sendAt) {
    const now = Date.now();
    if (sendAt && sendAt > now + 60000) {
      await ref.set(Object.assign({}, job, { status: "scheduled", attempts: 0, createdAt: now, nextTry: sendAt, sendAt }));
      return { scheduled: true, id: ref.id, sendAt };
    }
    return dbE().runTransaction(async (tx) => {
      const st = await tx.get(stateRef());
      const last = (st.exists && st.data().lastSentAt) || 0;
      const waiting = (await tx.get(waitingQuery())).docs.filter((d) => active(d.data(), now));
      if (!waiting.length && now - last >= GAP_MS) {
        tx.set(stateRef(), { lastSentAt: now }, { merge: true });
        return { now: true };
      }
      tx.set(ref, Object.assign({}, job, { status: "queued", attempts: 0, createdAt: now, nextTry: now }));
      const ahead = waiting.length;
      const waitMs = Math.max(0, last + GAP_MS - now) + ahead * GAP_MS + 30000;
      return { now: false, id: ref.id, position: ahead + 1, waitSec: Math.ceil(waitMs / 1000) };
    });
  }

  // Cada minuto: el mas viejo que ya toca
  async function runOnce() {
    const now = Date.now();
    let hold = 0;
    const job = await dbE().runTransaction(async (tx) => {
      const st = await tx.get(stateRef());
      const last = (st.exists && st.data().lastSentAt) || 0;
      hold = Math.max(0, last + GAP_MS - now);
      if (hold > EARLY_MS) return null;
      const snap = await tx.get(waitingQuery());
      const due = snap.docs.map((d) => Object.assign({ ref: d.ref }, d.data()))
        .filter((d) => d.status === "sending" ? (d.leaseUntil || 0) < now : (d.nextTry || 0) <= now)
        .sort((a, c) => (a.nextTry || a.createdAt || 0) - (c.nextTry || c.createdAt || 0) || (a.createdAt || 0) - (c.createdAt || 0));
      if (!due.length) return null;
      const j = due[0];
      tx.update(j.ref, { status: "sending", leaseUntil: now + hold + LEASE_MS, attempts: (j.attempts || 0) + 1 });
      tx.set(stateRef(), { lastSentAt: now + hold }, { merge: true });
      return j;
    });
    if (!job) return null;
    if (hold) await sleep(hold);
    const tries = (job.attempts || 0) + 1;
    const ids = subIdsDe(job);
    await Promise.all(ids.map((id) => marcar(id, { status: "Sending" })));
    try {
      const res = await postFlow(job);
      await job.ref.update({ status: "done", doneAt: Date.now(), payload: FieldValue.delete() });
      await borrarExcels(job);
      await cerrarTodo(job, res);
      return { sent: job.fileName, tries };
    } catch (e) {
      const error = str(e && e.message, 200);
      if (tries >= MAX_TRIES) {
        await job.ref.update({ status: "failed", failedAt: Date.now(), error });
        await Promise.all(ids.map((id) => marcar(id, { status: "Send failed", error })));
        if (job.lockId) await locks().doc(job.lockId).delete().catch(() => {});
        console.error("[labSend] gave up", job.fileName, error);
        return { failed: job.fileName, tries };
      }
      await job.ref.update({ status: "queued", nextTry: Date.now() + RETRY_MS, error });
      await Promise.all(ids.map((id) => marcar(id, { status: "In line", error })));
      console.warn("[labSend] will retry", job.fileName, error);
      return { retry: job.fileName, tries };
    }
  }

  // ---- Cancelar, cambiar la hora, mandar ya, reintentar ----
  // Va sobre el correo entero: si la forma iba con otras, las otras tambien.
  async function schedule(who, b) {
    b = b || {};
    if (!canSend(who.op)) throw new Rechazo(403, "Only the person who sends forms to the laboratory.");
    const subId = str(b.subId, 60);
    let snap = await queue().where("subIds", "array-contains", subId).limit(5).get();
    if (snap.empty) snap = await queue().where("subId", "==", subId).limit(5).get();
    const docs = snap.docs.map((d) => Object.assign({ ref: d.ref }, d.data()));
    const accion = String(b.action || "");
    if (accion === "retry") {
      const j = docs.find((d) => d.status === "failed");
      if (!j) throw new Rechazo(409, "This form is not waiting for a retry.");
      await j.ref.update({ status: "queued", attempts: 0, tried: (j.tried || 0) + (j.attempts || 0), nextTry: Date.now(), error: "" });
      await Promise.all(subIdsDe(j).map((id) => marcar(id, { status: "In line", error: "" })));
      return { queued: true, forms: subIdsDe(j).length };
    }
    const j = docs.find((d) => d.status === "scheduled") || (accion === "cancel" ? docs.find((d) => d.status === "queued") : null);
    if (!j) throw new Rechazo(409, "This form is not waiting anymore (it may have been sent already).");
    const ids = subIdsDe(j);
    if (accion === "cancel") {
      await j.ref.update({ status: "cancelled", cancelledAt: Date.now(), cancelledBy: String(who.op), payload: FieldValue.delete() });
      await borrarExcels(j);
      if (j.lockId) await locks().doc(j.lockId).delete().catch(() => {});
      await Promise.all(ids.map((id) => marcar(id, { status: "Cancelled", sendAt: "", cancelledBy: str(who.name, 120) })));
      return { cancelled: true, forms: ids.length };
    }
    if (accion === "reschedule" || accion === "now") {
      const now = Date.now();
      const at = accion === "now" ? now : (Number(b.sendAt) || 0);
      if (at > now + 31 * 86400000) throw new Rechazo(400, "Pick a time within the next 30 days.");
      const when = Math.max(now, at);
      await j.ref.update({ nextTry: when, sendAt: when });
      await Promise.all(ids.map((id) => marcar(id, { sendAt: new Date(when).toISOString(), status: accion === "now" ? "In line" : "Scheduled" })));
      return { sendAt: when, forms: ids.length };
    }
    throw new Rechazo(400, "Unknown action.");
  }

  return { submit, schedule, runOnce, canSend, Rechazo, GAP_MS, _chicago: chicago, _sendersFrom: sendersFrom };
};
module.exports.Rechazo = Rechazo;
module.exports.nombreArchivo = nombreArchivo;
