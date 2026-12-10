// ===== SAFETY → "COA Sample Analysis" (Excel del equipo en SharePoint) =====
// Pedido del usuario (9 dic 2026): que SAFETY escriba en la tabla del equipo
// (QualityAssurance › Shared Documents › Laboratory › COA Sample Analysis
// 2025-2026.xlsx, hoja COA2026) en vez de pasarla a mano. "No borres info".
//
// Cada 5 minutos (safetyCoaLogRun) se leen las muestras de Sample Analysis de
// los ultimos 7 dias (60 una vez por hora) en caputo-cheese, se arma la fila
// de cada una como la tiene el Excel (A Date ... Y Name By) y SOLO las que
// cambiaron desde la ultima vez se mandan al flujo "SAFETY - Lab submission"
// con op:'coaSync'. El flujo corre el Office Script "SAFETY COA sync"
// (tools/office-scripts/safety-coa-sync.ts) sobre el archivo, y ese script:
//   · las filas que escribe la persona del equipo NO se tocan nunca, ni las
//     celdas vacias ("theirs"): SAFETY solo escribe en las filas que SAFETY
//     agrego (own, guardado aqui cuando la agrega)
//   · nunca duplica: si ese dia ya hay una fila con ese # (de quien sea) o la
//     misma muestra con otro # (Product # + LOT/Order/PO iguales o vacios), no
//     agrega nada (conflicto "#" / "dup")
//   · si no esta, la agrega al final con el formato de la fila de arriba (sin
//     el color de relleno)
//   · en sus filas: nunca deja una celda vacia ni toca formulas ni borra filas;
//     cambia solo lo que SAFETY habia puesto (prev); si la persona cambio algo,
//     se respeta (conflicto)
// Customer y Cheese en filas de SAFETY: si alguien les cambio el nombre se
// deja asi (los nombres del equipo no siempre son los del catalogo de SAFETY).
//
// No van: las copias de stock por cliente (stockOf: la fila es la muestra) ni
// las muestras de antes de SINCE (lo de antes ya lo paso el equipo a mano).
//
// Donde vive cada cosa (envirotrack-5173f, solo servidor):
//   safetyCoaRows/{id de la muestra}  hash, prev (lo que puso SAFETY), fila, estado
//   safetyCoaLog/state                ultima vuelta, errores, conteos
//   safetyOpLocks/coaLog              una vuelta a la vez
const crypto = require("crypto");

const TZ = "America/Chicago";
const SINCE = "2026-12-09";            // desde aqui escribe SAFETY (dia del pedido)
const DRY = false;                     // true = el script solo dice que haria
const LAST = "Y";
const BATCH = 40;                      // filas por llamada al flujo
const MAX_CALLS = 4;                   // llamadas por vuelta
const ESPERA_ERROR_MS = 30 * 60 * 1000;  // tras un error, la siguiente vuelta
const LEASE_MS = 4 * 60 * 1000;
// Encabezados de la fila 2 (en minusculas, sin espacios de mas): si el equipo
// mueve columnas el script no escribe nada y avisa
const CHECK = {
  A: "date", B: "id", C: "customer", D: "product", E: "cheese", F: "production", G: "order", H: "po",
  I: "moisture", J: "matrix moisture", K: "fat", L: "matrix fat", M: "ph", N: "matrix ph",
  O: "tested", P: "coliform", Q: "e.coli", R: "yeast", S: "mold", T: "matrix yeast", U: "matrix mold",
  V: "read", W: "date", X: "result", Y: "name",
};
const SOFT = ["C", "E"];

const t = (v) => String(v == null ? "" : v).trim().slice(0, 120);
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 32);
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "").slice(0, 10));
// "2026-12-09" -> 46365 (dia de Excel)
function serie(day) {
  const s = String(day || "").slice(0, 10);
  if (!isDay(s)) return "";
  const [y, m, d] = s.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
}
function hoy(d) {
  const p = {};
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(d || new Date()).forEach((x) => { p[x.type] = x.value; });
  return p.year + "-" + p.month + "-" + p.day;
}
function masDias(day, n) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// La fila del Excel para una muestra (lo que no tiene valor va vacio y el
// script no lo toca)
function filaDe(a) {
  return {
    A: serie(a.date), B: parseInt(a.seq, 10) > 0 ? parseInt(a.seq, 10) : "",
    C: t(a.customer), D: t(a.product), E: t(a.cheese), F: t(a.lot), G: t(a.order), H: t(a.po),
    I: t(a.moisture), J: t(a.mxMoisture), K: t(a.fat), L: t(a.mxFat), M: t(a.ph), N: t(a.mxPh),
    O: t(a.testedBy), P: t(a.coliform), Q: t(a.ecoli), R: t(a.yeast), S: t(a.mold),
    T: t(a.mxYeast), U: t(a.mxMold), V: t(a.ymBy),
    W: t(a.result) && isDay(a.resultAt) ? serie(a.resultAt) : "",
    X: t(a.result), Y: t(a.resultBy),
  };
}

// Las copias de un mismo registro: gana la que se toco al ultimo y toma lo
// que le falte de las otras (lo mismo que hace la app, nxUnaPorRegistro)
const SELLOS = ["editedAt", "ymAt", "coaAt", "plateAt", "platedAt", "labSentAt", "createdAt"];
const sello = (r) => SELLOS.reduce((m, f) => (r[f] && String(r[f]) > m ? String(r[f]) : m), "");
const vacioApp = (v) => v == null || v === "" || (Array.isArray(v) && !v.length);
function unaPorRegistro(docs) {
  const g = new Map();
  docs.forEach((r) => {
    if (!r || r.id == null) return;
    const k = String(r.id);
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(r);
  });
  return [...g.values()].map((xs) => {
    const ord = xs.map((x, i) => ({ x, s: sello(x), i }))
      .sort((a, b) => (a.s < b.s ? 1 : a.s > b.s ? -1 : a.i - b.i)).map((o) => o.x);
    const junta = Object.assign({}, ord[0]);
    ord.slice(1).forEach((x) => Object.keys(x).forEach((f) => {
      if (vacioApp(junta[f]) && !vacioApp(x[f])) junta[f] = x[f];
    }));
    return junta;
  });
}

module.exports = (deps) => {
  const { dbE, dbC, flowUrl } = deps;
  const rowsCol = () => dbE().collection("safetyCoaRows");
  const stateRef = () => dbE().collection("safetyCoaLog").doc("state");
  const lockRef = () => dbE().collection("safetyOpLocks").doc("coaLog");
  const since = deps.since || SINCE;
  const dry = deps.dry != null ? !!deps.dry : DRY;

  async function llamar(pedido) {
    const url = flowUrl();
    if (!url) throw new Error("flow not configured");
    const doFetch = deps.fetch || fetch;
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 150000);
    let r, text;
    try {
      r = await doFetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "coaSync", sendToLab: false, coa: JSON.stringify(pedido) }), signal: ctl.signal });
      text = await r.text();
    } finally { clearTimeout(tm); }
    if (!r.ok) throw new Error("flow returned HTTP " + r.status);
    let j = null;
    try { j = JSON.parse(text); if (typeof j === "string") j = JSON.parse(j); } catch (e) { j = null; }
    if (j && j.result && typeof j.result === "string") { try { j = JSON.parse(j.result); } catch (e) { j = null; } }
    if (!j || j.ok !== true || !Array.isArray(j.results)) {
      throw new Error("script: " + (j && j.error ? String(j.error).slice(0, 200) : "no answer"));
    }
    return j;
  }

  async function tomarTurno(now) {
    return dbE().runTransaction(async (tx) => {
      const d = await tx.get(lockRef());
      if (d.exists && (d.get("until") || 0) > now) return false;
      tx.set(lockRef(), { until: now + LEASE_MS, by: "coaLog" });
      return true;
    });
  }

  // wide: 60 dias (una vez por hora) y vuelve a intentar los conflictos
  async function runOnce(opts) {
    opts = opts || {};
    if (!flowUrl()) return null;
    const now = opts.now || Date.now();
    // despues de un error (conexion vencida, hoja sin abrir...) espera 30 min
    // para no llamar al flujo cada 5 minutos mientras sigue fallando
    if (!opts.force) {
      const ult = await stateRef().get();
      if (ult.exists && ult.get("ok") === false && now - (ult.get("at") || 0) < ESPERA_ERROR_MS) {
        return { waiting: true };
      }
    }
    if (!(await tomarTurno(now))) return { busy: true };
    const res = { sent: 0, added: 0, updated: 0, same: 0, theirs: 0, conflict: 0, skipped: 0, calls: 0, dry };
    try {
      const today = hoy(new Date(now));
      let desde = masDias(today, opts.wide ? -60 : -7);
      if (desde < since) desde = since;
      const snap = await dbC().collection("analysis").where("date", ">=", desde).get();
      const muestras = unaPorRegistro(snap.docs.map((d) => d.data()))
        .filter((a) => a.stockOf == null && String(a.date || "").slice(0, 10) >= since && t(a.product) &&
                       serie(a.date) !== "" && parseInt(a.seq, 10) > 0);
      if (!muestras.length) { await stateRef().set({ at: now, ok: true, res }, { merge: true }); return res; }

      const refs = muestras.map((a) => rowsCol().doc(String(a.id)));
      const prevs = [];
      for (let i = 0; i < refs.length; i += 300) prevs.push(...(await dbE().getAll(...refs.slice(i, i + 300))));
      const pend = [];
      muestras.forEach((a, i) => {
        const vals = filaDe(a);
        const hash = sha(JSON.stringify(vals));
        const st = prevs[i].exists ? prevs[i].data() : null;
        const reintento = opts.wide && st && (st.status === "conflict" || (st.conflicts || []).length);
        if (st && st.hash === hash && !reintento && !st.dryRun) { res.skipped++; return; }
        const alt = st && (st.date !== vals.A || st.seq !== vals.B) && st.date && st.seq ? [st.date, st.seq] : [];
        pend.push({ a, vals, hash, prev: (st && st.prev) || {}, alt, own: !!(st && st.own) });
      });
      // en orden de captura: las nuevas quedan abajo en el orden del dia
      pend.sort((x, y) => (x.vals.A - y.vals.A) || (x.vals.B - y.vals.B));

      const porHoja = new Map();
      pend.forEach((p) => {
        const hoja = "COA" + String(p.a.date).slice(0, 4);
        if (!porHoja.has(hoja)) porHoja.set(hoja, []);
        porHoja.get(hoja).push(p);
      });
      for (const [hoja, lista] of porHoja) {
        for (let i = 0; i < lista.length && res.calls < MAX_CALLS; i += BATCH) {
          const parte = lista.slice(i, i + BATCH);
          const pedido = {
            sheet: hoja, last: LAST, check: CHECK, soft: SOFT, dry,
            rows: parte.map((p) => ({ key: String(p.a.id), date: p.vals.A, seq: p.vals.B, product: p.vals.D, own: p.own,
              alt: p.alt, vals: p.vals, prev: p.prev })),
          };
          res.calls++;
          const j = await llamar(pedido);
          res.sent += parte.length;
          const porKey = new Map(j.results.map((r) => [String(r.key), r]));
          const batch = dbE().batch();
          parte.forEach((p) => {
            const r = porKey.get(String(p.a.id));
            if (!r) return;
            res[r.status] = (res[r.status] || 0) + 1;
            // detalle corto para el log (sin cliente ni producto): fecha#numero > estado@fila
            if (!res.detail) res.detail = [];
            if (res.detail.length < 80) {
              res.detail.push(p.vals.A + "#" + p.vals.B + ">" + r.status + "@" + (r.row || 0) +
                ((r.conflicts || []).length ? "[" + r.conflicts.join(",") + "]" : ""));
            }
            const doc = {
              status: r.status, row: r.row || 0, sheet: hoja, conflicts: r.conflicts || [],
              date: p.vals.A, seq: p.vals.B, product: p.vals.D, at: now,
            };
            if (dry) {
              doc.dryRun = true;               // la vuelta de verdad la vuelve a mandar
            } else {
              doc.hash = p.hash;
              doc.dryRun = false;
              doc.prev = Object.assign({}, p.prev, r.wrote || {});
              // la fila la agrego SAFETY: solo en esas vuelve a escribir (las del equipo no se tocan)
              if (r.status === "added") doc.own = true;
            }
            batch.set(rowsCol().doc(String(p.a.id)), doc, { merge: true });
          });
          await batch.commit();
        }
      }
      await stateRef().set({ at: now, ok: true, error: "", res }, { merge: true });
      return res;
    } catch (e) {
      await stateRef().set({ at: now, ok: false, error: String(e && e.message || e).slice(0, 300) }, { merge: true })
        .catch(() => {});
      throw e;
    } finally {
      await lockRef().set({ until: 0 }, { merge: true }).catch(() => {});
    }
  }

  return { runOnce, filaDe, unaPorRegistro };
};
module.exports.serie = serie;
module.exports.CHECK = CHECK;
