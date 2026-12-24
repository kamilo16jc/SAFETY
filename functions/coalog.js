const { FieldValue } = require("firebase-admin/firestore");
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
//   safetyCoaIn/{dia-#}               fila de la hoja → muestra de SAFETY (id, base, fila)
//   safetyCoaLog/state                ultima vuelta, errores, conteos
//   safetyOpLocks/coaLog              una vuelta a la vez
const crypto = require("crypto");

const TZ = "America/Chicago";
const SINCE = "2026-12-09";            // desde aqui escribe SAFETY (dia del pedido)
// Desde aqui se LEE la hoja (filas a Sample Analysis y COA automatico). El 12 dic
// 2026 el usuario pidio incluir el 12/8; lo que SAFETY escribe sigue desde SINCE.
const SINCE_IN = "2026-12-08";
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

// ===== EXCEL → SAFETY (pedido del usuario, 10 dic 2026) =====
// "que cada 5 minutos la info que pongan ahi se copie a mi sistema... todo,
// tambien los resultados despues de revisar placas, y al reves tambien".
// Despues de mandar lo de SAFETY, la misma vuelta lee la hoja (las filas de los
// ultimos READ_DAYS dias; 60 una vez por hora) y:
//   · fila que SAFETY no tiene → la crea en Sample Analysis (origin 'excel',
//     documento {id}-excel). Llave = dia + # (en la hoja no se repiten).
//   · fila que SAFETY ya tiene (la que agrego SAFETY, o una de ella con el
//     mismo dia, # y producto) → copia lo que cambio en el Excel. Por campo,
//     contra "base" (el ultimo valor en que los dos estaban de acuerdo):
//        Excel vacio          → nada (nunca borra)
//        iguales              → nada
//        SAFETY vacio         → toma el del Excel
//        SAFETY = base        → lo cambiaron en el Excel: lo toma
//        Excel = base         → lo cambiaron en SAFETY: va de ida (arriba)
//        los dos cambiaron    → conflicto, se queda el de SAFETY
//   · la misma muestra con otro # (mismo dia y producto, LOT/Order/PO iguales
//     o vacios) → no crea nada (conflicto "dup", la misma regla de la ida).
//   · una muestra que vino del Excel y se borro en SAFETY no vuelve.
// Dia, # y producto son la llave; Customer y Cheese son nombres del equipo: en
// una muestra que ya existe no se cambian.
// Y de ida, en las filas de ella (FILL): SAFETY solo llena celdas VACIAS de
// esas columnas (placas, resultados...); lo que ella escribio no se toca.
// Encendido el 10 dic 2026 con el OK del usuario ("hazlo si"), tras la prueba en seco
// (29 filas leidas, 16 nuevas, 0 duplicadas, 0 conflictos).
const REV_DRY = false;                 // true = solo dice que haria (no escribe en SAFETY)
const FILL = "IJKLMNOPQRSTUVWXY".split("");   // columnas que SAFETY llena (si estan vacias) en filas de ella
const READ_DAYS = 21;
const READ_MAX = 900;                  // filas por lectura
const MAX_NEW = 150;                   // muestras nuevas por vuelta
const QUIEN = "COA Sample Analysis (Excel)";
const COLS = "ABCDEFGHIJKLMNOPQRSTUVWXY".split("");
const CAMPO = {
  C: "customer", D: "product", E: "cheese", F: "lot", G: "order", H: "po",
  I: "moisture", J: "mxMoisture", K: "fat", L: "mxFat", M: "ph", N: "mxPh",
  O: "testedBy", P: "coliform", Q: "ecoli", R: "yeast", S: "mold", T: "mxYeast", U: "mxMold",
  V: "ymBy", W: "resultAt", X: "result", Y: "resultBy",
};
const SYNC = ["F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y"];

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

// ---- Lo que viene del Excel ----
// Una celda como la guarda SAFETY (texto). W (fecha del resultado) va como dia.
function diaDe(v) {
  if (typeof v === "number" && v > 20000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
  }
  const s = String(v == null ? "" : v).trim();
  if (isDay(s.slice(0, 10))) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? m[3] + "-" + m[1].padStart(2, "0") + "-" + m[2].padStart(2, "0") : "";
}
function deExcel(col, v) {
  if (v == null) return "";
  if (col === "W") return diaDe(v);
  if (typeof v === "number") return String(Math.round(v * 1e6) / 1e6);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return String(v).replace(/\s+/g, " ").trim().slice(0, 120);
}
const deSafety = (col, a) => (col === "W" ? diaDe(a.resultAt) : t(a[CAMPO[col]]));
// Dia de la columna A: numero de Excel o "m/d/aaaa"
function serieX(v) {
  if (typeof v === "number") return Math.floor(v);
  const d = diaDe(v);
  return d ? serie(d) : -1;
}
function numero(v) {
  const s = String(v == null ? "" : v).trim();
  return /^\d+$/.test(s) ? parseInt(s, 10) : -1;
}
const codigo = (v) => String(v == null ? "" : v).trim().replace(/^0+/, "").toLowerCase();
function eq(a, b) {
  const x = String(a == null ? "" : a).trim().toLowerCase();
  const y = String(b == null ? "" : b).trim().toLowerCase();
  if (x === y) return true;
  if (!x || !y) return false;
  const nx = Number(x), ny = Number(y);
  return !isNaN(nx) && !isNaN(ny) && Math.abs(nx - ny) < 0.000001;
}
const junta = (a, b) => !t(a) || !t(b) || eq(a, b) || codigo(a) === codigo(b);
const ymHas = (v) => v != null && String(v).trim() !== "";
// "2026-12-10T14:05:09" en la hora de la planta (el formato de localISOStr de la app)
function ahoraLocal(d) {
  const p = {};
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
    .formatToParts(d).forEach((x) => { p[x.type] = x.value; });
  return p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute + ":" + p.second;
}
// El rastro de la muestra (como logAnalysisChange de la app)
function rastro(a, field, from, to, at) {
  if (!Array.isArray(a.changes)) a.changes = [];
  a.changes.push({ at, by: QUIEN, field, from: String(from == null ? "" : from), to: String(to), afterCoa: !!a.coaNo });
  if (a.changes.length > 60) a.changes = a.changes.slice(-60);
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
  const inCol = () => dbE().collection("safetyCoaIn");     // fila del Excel (dia-#) → muestra de SAFETY
  const since = deps.since || SINCE;
  const sinceIn = deps.sinceIn || deps.since || SINCE_IN;
  const dry = deps.dry != null ? !!deps.dry : DRY;
  const revDry = deps.revDry != null ? !!deps.revDry : REV_DRY;
  const fill = Array.isArray(deps.fill) ? deps.fill : FILL;
  const getAll = async (refs) => {
    const out = [];
    for (let i = 0; i < refs.length; i += 300) out.push(...(await dbE().getAll(...refs.slice(i, i + 300))));
    return out;
  };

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
      // el COA automatico (coaauto.js) escribe en la misma hoja: no al mismo tiempo
      const au = await tx.get(dbE().collection("safetyOpLocks").doc("coaAuto"));
      if (au.exists && (au.get("until") || 0) > now) return false;
      tx.set(lockRef(), { until: now + LEASE_MS, by: "coaLog" });
      return true;
    });
  }

  // ---- De vuelta: la hoja → Sample Analysis ----
  // Lee las filas de los ultimos dias (de cada hoja COA<año> que toque) y
  // devuelve un resumen para el log, sin clientes ni productos: dia#numero>que.
  async function vuelta(today, opts, now) {
    let desde = masDias(today, opts.wide ? -60 : -READ_DAYS);
    if (desde < sinceIn) desde = sinceIn;
    const res = { read: 0, created: 0, updated: 0, fields: 0, same: 0, conflict: 0, dup: 0, gone: 0, skipped: 0,
      dry: revDry, detail: [] };
    const nota = (f, que) => { if (res.detail.length < 80) res.detail.push(f.d + "#" + f.n + ">" + que + "@" + f.row); };

    // 1. Leer la hoja (una llamada por año: en enero tambien la del año pasado)
    const leidas = [];
    for (let y = Number(desde.slice(0, 4)); y <= Number(today.slice(0, 4)); y++) {
      let j;
      try {
        j = await llamar({ sheet: "COA" + y, last: LAST, check: CHECK, soft: SOFT, dry: true, rows: [],
          read: { from: serie(desde), max: READ_MAX } });
      } catch (e) {
        if (/no sheet/.test(String(e && e.message))) continue;   // la hoja del año nuevo aun no existe
        throw e;
      }
      if (Array.isArray(j.read)) leidas.push(...j.read);
    }
    res.read = leidas.length;
    const ini = serie(sinceIn);
    const filas = [];
    leidas.forEach((x) => {
      if (!Array.isArray(x) || x.length < 26) return;
      const f = { row: x[0] };
      COLS.forEach((c, i) => { f[c] = x[i + 1]; });
      f.d = serieX(f.A);
      f.n = numero(f.B);
      // sin dia, sin # o sin producto (un # apartado) no es una muestra todavia
      if (f.d < ini || f.n < 1 || !deExcel("D", f.D)) { res.skipped++; return; }
      f.key = f.d + "-" + f.n;
      filas.push(f);
    });
    if (!filas.length) return res;

    // 2. Lo que ya hay: las ligas fila→muestra y las muestras de esos dias
    const ligas = await getAll(filas.map((f) => inCol().doc(f.key)));
    let minDia = filas.reduce((m, f) => Math.min(m, f.d), Infinity);
    minDia = new Date(Date.UTC(1899, 11, 30) + minDia * 86400000).toISOString().slice(0, 10);
    const snap = await dbC().collection("analysis").where("date", ">=", minDia).get();
    const todas = unaPorRegistro(snap.docs.map((d) => d.data())).filter((a) => a.stockOf == null);
    const porId = new Map(todas.map((a) => [String(a.id), a]));
    const porDiaNum = new Map();
    todas.forEach((a) => {
      const k = serie(a.date) + "-" + parseInt(a.seq, 10);
      if (!porDiaNum.has(k)) porDiaNum.set(k, []);
      porDiaNum.get(k).push(a);
    });
    const ligadas = new Set();
    ligas.forEach((d) => { if (d.exists && d.get("id") != null) ligadas.add(String(d.get("id"))); });

    // 3. Cada fila: ¿de que muestra es?
    const vistas = new Set(), nuevas = [], pares = [], solas = [];
    filas.forEach((f, i) => {
      if (vistas.has(f.key)) { res.conflict++; nota(f, "conflict[#twice]"); return; }
      vistas.add(f.key);
      const m = ligas[i].exists ? ligas[i].data() : null;
      if (m && m.id != null) {
        const a = porId.get(String(m.id));
        if (!a) { res.gone++; return; }               // se borro en SAFETY: no vuelve
        if (codigo(a.product) !== codigo(deExcel("D", f.D))) { res.conflict++; nota(f, "conflict[D]"); return; }
        pares.push({ f, a, liga: m, base: m.base || {} });
        return;
      }
      const cands = (porDiaNum.get(f.key) || [])
        .filter((a) => codigo(a.product) === codigo(deExcel("D", f.D)) && !ligadas.has(String(a.id)));
      if (cands.length > 1) { res.conflict++; nota(f, "conflict[2x]"); return; }
      if (cands.length === 1) { pares.push({ f, a: cands[0], liga: null, base: null }); return; }
      solas.push(f);
    });
    // Sin pareja: ¿es una muestra de SAFETY que no esta en la hoja con su #
    // (la misma muestra con otro numero)? Las que ya tienen su fila no cuentan:
    // dos filas del Excel son dos muestras.
    const ocupadas = new Set(ligadas);
    pares.forEach((p) => ocupadas.add(String(p.a.id)));
    solas.forEach((f) => {
      const gemela = todas.find((a) => !ocupadas.has(String(a.id)) && serie(a.date) === f.d &&
        codigo(a.product) === codigo(deExcel("D", f.D)) &&
        junta(a.lot, deExcel("F", f.F)) && junta(a.order, deExcel("G", f.G)) && junta(a.po, deExcel("H", f.H)));
      if (gemela) { res.dup++; nota(f, "dup#" + gemela.seq); return; }
      nuevas.push(f);
    });

    // La base de una muestra que se liga por primera vez: lo que SAFETY escribio en su fila
    const sinBase = pares.filter((p) => !p.base);
    const prevs = await getAll(sinBase.map((p) => rowsCol().doc(String(p.a.id))));
    sinBase.forEach((p, i) => {
      const prev = prevs[i].exists ? (prevs[i].get("prev") || {}) : {};
      p.base = {};
      SYNC.forEach((c) => { if (prev[c] != null && prev[c] !== "") p.base[c] = deExcel(c, prev[c]); });
    });

    // 4. Que cambia en cada muestra
    const cuando = ahoraLocal(new Date(now));
    const cambios = [], ligasNuevas = [];
    pares.forEach((p) => {
      const nuevo = {}, base = Object.assign({}, p.base), choques = [];
      SYNC.forEach((c) => {
        const ev = deExcel(c, p.f[c]);
        if (!ev) return;                                  // Excel vacio: nunca borra
        const nv = deSafety(c, p.a);
        if (eq(ev, nv)) { base[c] = ev; return; }
        const b = p.base[c];
        // lo borraron en SAFETY y en la hoja sigue igual: se respeta (la hoja no se vacia nunca)
        if (!nv && b != null && eq(ev, b)) return;
        if (!nv || (b != null && eq(nv, b))) { nuevo[c] = ev; base[c] = ev; return; }
        if (b != null && eq(ev, b)) return;               // lo cambiaron en SAFETY: va de ida
        // en el log solo los numeros (sin nombres): ayuda a ver si es formato
        const num = (v) => /^-?\d+(\.\d+)?$/.test(String(v));
        choques.push(c + (num(ev) && num(nv) ? ":" + ev + "/" + nv : ""));
      });
      const n = Object.keys(nuevo).length;
      if (n) { res.updated++; res.fields += n; nota(p.f, "update[" + Object.keys(nuevo).join(",") + "]"); cambios.push({ a: p.a, nuevo }); }
      if (choques.length) { res.conflict++; nota(p.f, "conflict[" + choques.join(",") + "]"); }
      if (!n && !choques.length) res.same++;
      const liga = { id: p.a.id, base, row: p.f.row };
      if (!p.liga || p.liga.row !== liga.row || JSON.stringify(p.liga.base || {}) !== JSON.stringify(base)) {
        ligasNuevas.push({ key: p.f.key, liga });
      }
    });

    // 5. Las nuevas: con el producto y el cliente del catalogo si se encuentran
    const crear = nuevas.slice(0, MAX_NEW);
    let catalogo = [], clientes = [];
    if (crear.length) {
      catalogo = (await dbC().collection("products").get()).docs.map((d) => d.data());
      const cd = await dbC().collection("config").doc("customers").get();
      clientes = (cd.exists && Array.isArray(cd.get("list"))) ? cd.get("list") : [];
    }
    const clienteDe = (p) => {
      if (!p || p.customerMode === "none") return null;
      const ids = (p.customerIds && p.customerIds.length) ? p.customerIds : (p.customerId ? [p.customerId] : []);
      if (ids.length !== 1) return null;                 // varios clientes: no se adivina
      return clientes.find((c) => (c.uid || c.customerId) === ids[0]) ||
             clientes.find((c) => c.customerId === ids[0]) || null;
    };
    // Si el COA automatico (coaauto.js) ya hizo el COA de esa fila, la muestra nace con el
    const autos = crear.length ? await getAll(crear.map((f) => dbE().collection("safetyCoaAuto").doc(f.key))) : [];
    const altas = crear.map((f, i) => {
      const dia = new Date(Date.UTC(1899, 11, 30) + f.d * 86400000).toISOString().slice(0, 10);
      const pn = deExcel("D", f.D);
      const prod = catalogo.find((p) => codigo(p.number) === codigo(pn)) || null;
      const c = clienteDe(prod);
      const a = {
        id: now * 4096 + 2048 + i, seq: f.n, date: dia, prodDate: dia,
        product: prod ? prod.number : pn.toUpperCase(),
        cheese: deExcel("E", f.E) || (prod && prod.name) || "",
        customerId: c ? c.customerId : "", customerKey: c ? (c.uid || c.customerId) : "",
        customer: deExcel("C", f.C) || (c ? c.company : ""),
        runId: null, orderId: null, origin: "excel", excelRow: f.row,
        createdAt: cuando, createdBy: QUIEN, editedAt: cuando, editedBy: QUIEN,
      };
      const base = {};
      SYNC.forEach((col) => { const v = deExcel(col, f[col]); a[CAMPO[col]] = v; if (v) base[col] = v; });
      if (ymHas(a.yeast) && ymHas(a.mold)) a.ymAt = cuando;
      const au = autos[i] && autos[i].exists ? autos[i].data() : null;
      if (au && au.kind === "ok" && au.name) a.coaFile = { name: au.name, link: au.link || "", at: cuando, by: "COA auto (Excel)" };
      res.created++;
      nota(f, "new");
      return { f, a, base };
    });
    if (nuevas.length > crear.length) res.later = nuevas.length - crear.length;

    if (revDry) return res;

    // 6. Escribir. Lo cambiado va en el documento {id}-excel con TODA la
    // muestra (las copias juntas), con editedAt de ahora: asi gana en la app
    // (nxUnaPorRegistro) y la app sigue guardando ahi mismo.
    for (const x of cambios) {
      await dbC().runTransaction(async (tx) => {
        const q = await tx.get(dbC().collection("analysis").where("id", "==", x.a.id));
        if (q.empty) return;
        const actual = unaPorRegistro(q.docs.map((d) => d.data()))[0];
        const out = Object.assign({}, actual);
        let n = 0;
        Object.keys(x.nuevo).forEach((c) => {
          const antes = deSafety(c, actual);
          if (!eq(antes, deSafety(c, x.a))) return;      // lo cambiaron mientras tanto: la siguiente vuelta lo ve
          rastro(out, CAMPO[c], actual[CAMPO[c]], x.nuevo[c], cuando);
          out[CAMPO[c]] = x.nuevo[c];
          n++;
        });
        if (!n) return;
        if (ymHas(out.yeast) && ymHas(out.mold) && !out.ymAt) out.ymAt = cuando;
        out.editedAt = cuando;
        out.editedBy = QUIEN;
        delete out._fbId;
        out._upd = FieldValue.serverTimestamp();          // la app baja solo lo cambiado (21 dic 2026)
        tx.set(dbC().collection("analysis").doc(String(x.a.id) + "-excel"), out);
      });
    }
    for (let i = 0; i < altas.length; i += 200) {
      const b = dbC().batch();
      altas.slice(i, i + 200).forEach((x) => b.set(dbC().collection("analysis").doc(String(x.a.id) + "-excel"),
        Object.assign({}, x.a, { _upd: FieldValue.serverTimestamp() })));
      await b.commit();
    }
    const todasLigas = ligasNuevas.map((x) => ({ key: x.key, liga: Object.assign(x.liga, { at: now }) }))
      .concat(altas.map((x) => ({ key: x.f.key, liga: { id: x.a.id, base: x.base, row: x.f.row, at: now, created: true } })));
    for (let i = 0; i < todasLigas.length; i += 400) {
      const b = dbE().batch();
      todasLigas.slice(i, i + 400).forEach((x) => b.set(inCol().doc(x.key), x.liga));
      await b.commit();
    }
    return res;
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
      // 1) de ida: lo que cambio en SAFETY va a la hoja
      if (muestras.length) {
        const refs = muestras.map((a) => rowsCol().doc(String(a.id)));
        const prevs = [];
        for (let i = 0; i < refs.length; i += 300) prevs.push(...(await dbE().getAll(...refs.slice(i, i + 300))));
        const pend = [];
        muestras.forEach((a, i) => {
          const vals = filaDe(a);
          const hash = sha(JSON.stringify(vals));
          const st = prevs[i].exists ? prevs[i].data() : null;
          const reintento = opts.wide && st && (st.status === "conflict" || (st.conflicts || []).length ||
                                             (fill.length && st.status === "theirs"));
          if (st && st.hash === hash && !reintento && !st.dryRun) { res.skipped++; return; }
          const alt = st && (st.date !== vals.A || st.seq !== vals.B) && st.date && st.seq ? [st.date, st.seq] : [];
          pend.push({ a, vals, hash, prev: (st && st.prev) || {}, alt, own: !!(st && st.own),
            solo: !!(st && st.hash === hash && !st.dryRun), at: (st && st.at) || 0 });
        });
        // 24 dic 2026: por vuelta caben BATCH * MAX_CALLS filas. Primero lo nuevo y
        // lo que cambio; los repasos (nada cambio en SAFETY) usan lo que sobre,
        // empezando por los que llevan mas tiempo sin verse. Antes iban por fecha y
        // los repasos viejos llenaban la vuelta de la 1 am: lo de hoy no salia.
        const tope = BATCH * MAX_CALLS;
        const orden = (x, y) => (x.vals.A - y.vals.A) || (x.vals.B - y.vals.B);
        const frescas = pend.filter((p) => !p.solo).sort(orden);
        const repaso = pend.filter((p) => p.solo).sort((x, y) => (x.at - y.at) || orden(x, y))
          .slice(0, Math.max(0, tope - frescas.length));
        res.fresh = frescas.length;
        res.waiting = Math.max(0, frescas.length - tope);
        // en orden de captura: las nuevas quedan abajo en el orden del dia
        pend.splice(0, pend.length, ...frescas, ...repaso.sort(orden));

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
              sheet: hoja, last: LAST, check: CHECK, soft: SOFT, dry, fill,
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
      }
      // 2) de vuelta: lo que escribieron en la hoja viene a SAFETY
      res.rev = await vuelta(today, opts, now);
      await stateRef().set({ at: now, ok: true, error: "", res, by: opts.by || "auto" }, { merge: true });
      return res;
    } catch (e) {
      await stateRef().set({ at: now, ok: false, error: String(e && e.message || e).slice(0, 300), by: opts.by || "auto" }, { merge: true })
        .catch(() => {});
      throw e;
    } finally {
      await lockRef().set({ until: 0 }, { merge: true }).catch(() => {});
    }
  }

  // La ultima vuelta (para el boton Sync Excel de Sample Analysis): sin detalle
  async function estado() {
    const d = await stateRef().get();
    if (!d.exists) return null;
    const x = d.data();
    return { at: x.at || 0, ok: x.ok !== false, error: x.ok === false ? String(x.error || "") : "", by: x.by || "" };
  }

  // llamar: para el COA automatico (coaauto.js), que lee y escribe la hoja por el mismo flujo
  return { runOnce, vuelta, filaDe, unaPorRegistro, estado, llamar };
};
module.exports.serie = serie;
module.exports.CHECK = CHECK;
// Lo que usa coaauto.js para leer las filas igual que la vuelta
module.exports.util = { TZ, SINCE, SINCE_IN, LAST, CHECK, SOFT, READ_DAYS, QUIEN, serie, serieX, numero, deExcel, diaDe,
  hoy, masDias, ahoraLocal, rastro, unaPorRegistro, codigo, eq, sha, t };
