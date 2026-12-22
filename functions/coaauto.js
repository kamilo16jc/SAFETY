const { FieldValue } = require("firebase-admin/firestore");
// ===== COA AUTOMATICO DESDE EL EXCEL "COA Sample Analysis" (11-12 dic 2026) =====
// Pedido del usuario: cuando el equipo pone el Yeast & Mold en la tabla del
// Excel (hoja COA<año>), el COA se hace solo en BEAUTIFICATION y el aviso sale
// en el mismo Excel: columna Z "COA" de la fila + pestana "COA Status".
//
// Como llega el aviso (sin claves en el flujo):
//   flujo "SAFETY - COA watch" (SharePoint: el archivo cambio) → POST a
//   safetyCoaPing, que SOLO marca pending (no trae datos) → safetyCoaAutoRun
//   (cada 2 min) ve pending y hace una vuelta, como mucho una cada 2 minutos.
//   Ademas la vuelta de la 1 am reintenta los "Not made".
//
// Reglas del usuario:
//   · Lista = Customer (C) + Order # (G) + PO# (H) + Yeast (R) + Mold (S) con
//     valor (no "Pending"). STOCK nunca.
//   · (12 dic) Con Order # pero SIN PO no se hace: es solo una muestra y aun no se
//     sabe el cliente final. Cuando escriben el PO, la fila queda lista sola.
//   · (19 dic) El Y&M cuenta igual si se leyo en Nexora o se escribio en el Excel:
//     con Sync Excel llega a la hoja y la fila lista tiene su COA. Antes el de
//     Nexora se apartaba ("manual") para mandarlo a mano; esas filas se retoman
//     solas. Si la muestra ya tiene COA en Nexora, no se hace otro.
//   · El Customer ID de Nexora es el que verifica; el de la hoja tiene que
//     coincidir (ID o nombre). Si no, "Not made" con el motivo.
//   · Nunca se pisa un archivo (lo cuida el flujo); un solo COA por fila.
//   · La primera vuelta solo marca lo que ya estaba listo (baseline): eso el
//     equipo ya lo hizo a mano.
//   · (12 dic) Si Moisture, Fat o pH se salen del rango del producto en Nexora
//     (Products › labTargets, lo mismo que Sample Analysis pinta en rojo), el
//     COA NO se hace: queda "⏸ Pending" con la explicacion. Se revisa otra vez
//     si cambian los valores en la hoja (o con el reintento de la 1 am / 1 pm).
//
//   · (19 dic) Lo mismo con Yeast y Mold sobre su maximo, o "TNTC".
//
//   · (14 dic) Si alguien borra la pestana "COA Status", se rehace con sus lineas
//     (las de la semana + los ✕ / ⏸ sin iniciales) a partir de las marcas: solo se
//     escriben las lineas, NUNCA se vuelve a hacer un COA por eso.
//
// Marcas (envirotrack, solo servidor): safetyCoaAuto/{serie-#}
//   {kind: ok|no|range|exists|done|baseline (manual = de antes del 19 dic, se retoma), at, sig, row, sheet, text, name,
//    link, customerId, lot, shown, shownAt, by, retryable}   by = iniciales de Checked by
// Estado: safetyCoaAuto/_state {pending, pingAt, lastRun, week, baselineAt, ...}

const U = require("./coalog").util;

const DIAS = 21;                    // filas que se miran hacia atras
const MAX_POR_VUELTA = 10;          // COAs por vuelta (cada uno ~10-15 s)
const ESPERA_MS = 2 * 60 * 1000;    // entre una vuelta y la siguiente
const REINTENTO_MS = 30 * 60 * 1000; // tras un error de la vuelta, o de SharePoint
const LEASE_MS = 9 * 60 * 1000;
const COLS = "ABCDEFGHIJKLMNOPQRSTUVWXY".split("");
const VISIBLES = { ok: true, no: true, range: true, exists: true };
// Lo que se compara con el rango del producto (las mismas llaves que labTargets)
const RANGOS = [["moisture", "Moisture", " %"], ["fat", "Fat", " %"], ["ph", "pH", ""],
  ["yeast", "Yeast", " CFU/g"], ["mold", "Mold", " CFU/g"]];
const PLACAS = { yeast: true, mold: true };
// Demasiadas para contar (en la hoja lo escriben TNTC o NTNC): nunca sale solo en un COA
const INCONTABLE = /^\W*(tntc|ntnc|tnc|too\s+(many|numerous).*|overgrown)\W*$/i;
const QUIEN_AUTO = "COA auto (Excel)";
// Cambiar este valor rehace UNA vez las lineas de la pestana (el 14 dic la borraron)
const REHACER = "2026-12-14";

module.exports = function (deps) {
  const { dbE, dbC, coaLog, coaMake } = deps;
  const since = deps.since || U.SINCE_IN;
  const nowFn = deps.now || (() => Date.now());
  const col = () => dbE().collection("safetyCoaAuto");
  const stateRef = () => col().doc("_state");
  const lockRef = () => dbE().collection("safetyOpLocks").doc("coaAuto");
  const getAll = async (refs) => {
    const out = [];
    for (let i = 0; i < refs.length; i += 300) out.push(...(await dbE().getAll(...refs.slice(i, i + 300))));
    return out;
  };

  // ---- utilidades ----
  // Numero de Excel de una hora de la planta (con fraccion)
  function serialLocal(ms) {
    const [d, h] = U.ahoraLocal(new Date(ms)).split("T");
    const [y, m, dd] = d.split("-").map(Number);
    const [hh, mi, ss] = h.split(":").map(Number);
    return (Date.UTC(y, m - 1, dd, hh, mi, ss) - Date.UTC(1899, 11, 30)) / 86400000;
  }
  // El lunes de esta semana (hora de la planta), como numero de Excel
  function lunes(ms) {
    const dia = U.hoy(new Date(ms));
    const [y, m, d] = dia.split("-").map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return U.serie(U.masDias(dia, -((dow + 6) % 7)));
  }
  const norm = (s) => String(s == null ? "" : s).toUpperCase().replace(/[^A-Z0-9]/g, "");
  const listoYM = (v) => { const s = String(v == null ? "" : v).trim(); return !!s && !/pend/i.test(s); };
  // Un PO de verdad: vacio, "Pending", "N/A", "TBD" o guiones no cuentan
  const listoPO = (v) => { const s = String(v == null ? "" : v).trim(); return /[A-Z0-9]/i.test(s) && !/^(pend|n\s*\/?\s*a$|tbd|none$|no po)/i.test(s); };
  const fecha = (iso) => {
    const m = String(iso || "").slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? Number(m[2]) + "/" + Number(m[3]) + "/" + m[1] : "";
  };
  const num5 = (n) => {
    const d = String(n == null ? "" : n).replace(/\D/g, "");
    return d && d.length <= 6 ? d.padStart(5, "0") : "";
  };
  // El cliente escrito en la hoja ¿es este cliente de Nexora? (ID o nombre)
  function coincide(texto, c) {
    const n = norm(texto);
    if (!n || !c) return false;
    const id = norm(c.customerId), nom = norm(c.company);
    if (n === id || n === nom) return true;
    return !!nom && n.length >= 4 && (nom.startsWith(n) || n.startsWith(nom));
  }
  // Nombre PARECIDO (12 dic 2026): "C&F" = "C And F", sin "The", Inc, LLC, Company...
  // una S de plural, o UNA letra de diferencia en UNA palabra de 8 o mas ("Specialies").
  // En palabras cortas no: East / West son dos clientes. Entre varios parecidos manda
  // la forma verificada de ese producto (clienteDeHoja).
  const SOBRAN = /^(THE|INC|LLC|LTD|CO|CORP|COMPANY|CORPORATION)$/;
  const limpio = (s) => String(s == null ? "" : s).toUpperCase().replace(/&/g, " AND ").replace(/['\u2019.]/g, "")
    .split(/[^A-Z0-9]+/).filter((x) => x && !SOBRAN.test(x));
  function distancia(x, y) {
    let p = Array.from({ length: y.length + 1 }, (_, i) => i);
    for (let i = 1; i <= x.length; i++) {
      const q = [i];
      for (let j = 1; j <= y.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
      p = q;
    }
    return p[y.length];
  }
  function parecido(texto, c) {
    const x = limpio(texto), y = limpio(c && c.company);
    if (x.join("").length < 4 || y.join("").length < 4) return false;
    if (x.join("") === y.join("")) return true;
    if (x.length !== y.length) return false;
    let distintas = 0;
    for (let i = 0; i < x.length; i++) {
      if (x[i] === y[i]) continue;
      distintas++;
      const plural = Math.min(x[i].length, y[i].length) >= 4 && (x[i] + "S" === y[i] || y[i] + "S" === x[i]);
      const dedo = Math.min(x[i].length, y[i].length) >= 8 && !/\d/.test(x[i] + y[i]) && distancia(x[i], y[i]) === 1;
      if (!plural && !dedo) return false;
    }
    return distintas === 1 && x.length > 1;
  }
  // Los que tienen la forma de ese producto verificada en COA Formats
  async function conForma(xs, num) {
    const out = [];
    for (const c of xs.slice(0, 10)) {
      const k = String(c.uid || c.customerId || "").replace(/[^A-Za-z0-9-]/g, "_");
      const d = await dbC().doc("coaFichas/cf-" + k + "-" + num).get();
      if (d.exists && d.get("status") === "verified" && d.get("file")) out.push(c);
    }
    return out;
  }
  // El cliente de Nexora del nombre escrito en la hoja: {c} o {why}
  async function clienteDeHoja(texto, clientes, num) {
    let xs = clientes.filter((x) => coincide(texto, x));
    if (xs.length === 1) return { c: xs[0] };
    if (!xs.length) xs = clientes.filter((x) => parecido(texto, x));
    if (!xs.length) return { why: "The customer \"" + texto + "\" is not in Nexora: write its Customer ID." };
    const f = num ? await conForma(xs, num) : [];
    if (f.length === 1) return { c: f[0] };
    if (!f.length && xs.length === 1) return { c: xs[0] };
    return { why: "The customer \"" + texto + "\" matches more than one Nexora customer: write its Customer ID." };
  }
  function clienteDeMuestra(a, lista) {
    if (!a) return null;
    const k = String(a.customerKey || "");
    if (k) {
      const c = lista.find((x) => String(x.uid || x.customerId || "") === k) || lista.find((x) => x.customerId === k);
      if (c) return c;
    }
    if (a.customerId) { const c = lista.find((x) => x.customerId === a.customerId); if (c) return c; }
    if (a.customer) { const c = lista.find((x) => x.company === a.customer); if (c) return c; }
    return null;
  }

  // ¿Que se sale del rango del producto? Igual que outOfTarget() de la app: un
  // valor que no es numero (vacio, "Pending") no se juzga, ni un rango vacio.
  function fueraDeRango(prod, results) {
    const lt = (prod && prod.labTargets) || {};
    const out = [];
    RANGOS.forEach(([k, nombre, u]) => {
      // Un numero mal escrito ("16..22", "5,1O") no puede salir en un COA, tenga rango o no
      const crudo = String(results[k] == null ? "" : results[k]).trim();
      if (PLACAS[k] && INCONTABLE.test(crudo)) { out.push(nombre + " " + crudo.slice(0, 20) + " (too many to count)"); return; }
      // En las placas valen los miles con coma y las unidades: "1,200", "<10 CFU/g"
      const bien = PLACAS[k] ? /^[<>\u2264\u2265~]?\s*(\d+|\d{1,3}(,\d{3})+)(\.\d+)?\s*(cfu\s*\/\s*g)?$/i
        : /^[<>\u2264\u2265~]?\s*\d+(\.\d+)?\s*%?$/;
      if (/\d/.test(crudo) && !bien.test(crudo)) {
        out.push(nombre + " \"" + crudo.slice(0, 20) + "\" is not a number");
        return;
      }
      const t = lt[k];
      if (!t || (t.min == null && t.max == null)) return;
      const x = parseFloat(String(results[k] == null ? "" : results[k]).replace(/[^0-9.\-]/g, ""));
      if (isNaN(x)) return;
      // ">1000" con maximo 1000 tambien se pasa; "<10" cuenta como 10
      if ((t.min != null && x < t.min) || (t.max != null && (x > t.max || (crudo.startsWith(">") && x >= t.max)))) {
        const spec = t.min != null && t.max != null ? t.min + " \u2013 " + t.max + u
          : t.max != null ? "\u2264 " + t.max + u : "\u2265 " + t.min + u;
        out.push(nombre + " " + (crudo.startsWith(">") ? ">" : "") + x + u + " (spec " + spec + ")");
      }
    });
    return out;
  }

  // ---- la hoja ----
  async function leerFilas(now) {
    const today = U.hoy(new Date(now));
    let desde = U.masDias(today, -DIAS);
    if (desde < since) desde = since;
    const ini = U.serie(since);
    const filas = [];
    const hoja = { tab: true, seen: [] };      // la pestana COA Status: ¿existe? y sus iniciales
    for (let y = Number(desde.slice(0, 4)); y <= Number(today.slice(0, 4)); y++) {
      let j;
      try {
        j = await coaLog.llamar({ sheet: "COA" + y, last: U.LAST, check: U.CHECK, soft: U.SOFT, dry: true, rows: [],
          read: { from: U.serie(desde), max: 600 } });
      } catch (e) {
        if (/no sheet/.test(String(e && e.message))) continue;
        throw e;
      }
      if (j.tab === false) hoja.tab = false;
      if (Array.isArray(j.seen)) hoja.seen = j.seen;
      (j.read || []).forEach((x) => {
        if (!Array.isArray(x) || x.length < 26) return;
        const f = { row: x[0], sheet: "COA" + y, v: {} };
        COLS.forEach((c, i) => { f[c] = x[i + 1]; f.v[c] = U.deExcel(c, x[i + 1]); });
        f.d = U.serieX(f.A);
        f.n = U.numero(f.B);
        if (f.d < ini || f.n < 1) return;
        f.key = f.d + "-" + f.n;
        filas.push(f);
      });
    }
    return { filas, hoja };
  }
  function lista(f) {
    const v = f.v;
    if (!v.C || /stock/i.test(v.C) || /stock/i.test(v.G)) return false;
    return !!(v.D && v.G && listoPO(v.H) && listoYM(v.R) && listoYM(v.S));
  }
  const firma = (f) => U.sha(["C", "D", "F", "G", "H", "I", "J", "K", "L", "M", "N", "R", "S", "T", "U"]
    .map((c) => f.v[c]).join("|"));

  // ---- una fila ----
  const no = (r, why, extra) => {
    const t = String(why || "Not made").slice(0, 300);
    return Object.assign(r, extra || {}, { kind: "no", text: t.charAt(0).toUpperCase() + t.slice(1) });
  };

  async function uno(f, getClientes, now, getProductos) {
    const v = f.v;
    const r = { at: now, sig: firma(f), row: f.row, sheet: f.sheet, shown: false, prod: v.D, lot: v.F, customerId: v.C };

    // 1. La muestra de Nexora de esa fila (si ya la conoce el sync)
    let id = null;
    const q = await dbE().collection("safetyCoaRows").where("date", "==", f.d).where("seq", "==", f.n).limit(5).get();
    if (!q.empty) {
      const d = q.docs.find((x) => x.get("row") === f.row && x.get("sheet") === f.sheet) ||
        q.docs.find((x) => U.codigo(x.get("product")) === U.codigo(v.D));
      if (d) id = d.id;
    }
    if (id == null) {
      const li = await dbE().collection("safetyCoaIn").doc(f.key).get();
      if (li.exists && li.get("id") != null) id = li.get("id");
    }
    let a = null;
    if (id != null && !isNaN(Number(id))) {
      const qa = await dbC().collection("analysis").where("id", "==", Number(id)).get();
      if (!qa.empty) a = U.unaPorRegistro(qa.docs.map((d) => d.data()))[0] || null;
    }

    // 2. Ya tiene COA en Nexora (hecho a mano): no se hace otro
    if (a && (a.coaFile || a.coaNo)) return Object.assign(r, { kind: "done", shown: true });

    // 3. El cliente: manda el de Nexora; el de la hoja tiene que coincidir. Si la
    //    muestra la creo el Excel, su cliente fue una suposicion por el producto:
    //    entonces se busca el de la hoja en la lista de clientes de Nexora.
    const clientes = await getClientes();
    let c = (a && a.origin !== "excel") ? clienteDeMuestra(a, clientes) : null;
    const delNexora = !!c;
    if (c) {
      if (!coincide(v.C, c) && !parecido(v.C, c)) {
        return no(r, "The customer in the table (" + v.C + ") is not the Nexora customer of this sample (" +
          c.customerId + "). Fix the one that is wrong.");
      }
    } else {
      const h = await clienteDeHoja(v.C, clientes, num5(a ? a.product : v.D));
      if (!h.c) return no(r, h.why);
      c = h.c;
    }
    r.customerId = String(c.customerId || "");

    // 4. Producto, LOT, fecha de fabricacion (la de Nexora, nunca del LOT) y resultados
    if (a && v.D && U.codigo(a.product) !== U.codigo(v.D)) {
      return no(r, "Product # in the table (" + v.D + ") is not the one in Nexora (" + a.product + ").");
    }
    const num = num5(a ? a.product : v.D);
    const lot = v.F || (a && U.t(a.lot)) || "";
    r.lot = lot;
    if (!lot) return no(r, "The row has no LOT (Production).");
    // Fecha de fabricacion: la de Nexora (nunca del LOT); sin muestra, el dia de la fila
    const dia = (a && (a.prodDate || a.date)) || U.diaDe(f.A);
    // Lo que se ve en la fila manda (de ahi sale el COA); si esta vacio, lo de Nexora.
    // Como en la app: el laboratorio externo gana; sin ninguno, "Pending".
    const val = (col, campo) => v[col] || (a ? U.t(a[campo]) : "");
    const res2 = (propio, externo) => externo || propio || "Pending";
    const results = {
      moisture: res2(val("I", "moisture"), val("J", "mxMoisture")),
      fat: res2(val("K", "fat"), val("L", "mxFat")),
      ph: res2(val("M", "ph"), val("N", "mxPh")),
      yeast: res2(val("R", "yeast"), val("T", "mxYeast")),
      mold: res2(val("S", "mold"), val("U", "mxMold")),
    };
    const fields = { po: val("H", "po"), order: v.G, lot: lot, mfg: fecha(dia), qty: "" };

    // 5. Fuera del rango del producto: no se hace, queda pendiente con el porque
    if (getProductos) {
      const pn = U.codigo(a ? a.product : v.D);
      const prod = pn ? (await getProductos()).find((p) => U.codigo(p.number) === pn) || null : null;
      const fuera = fueraDeRango(prod, results);
      if (fuera.length) {
        return Object.assign(r, { kind: "range", nexoraId: id != null ? String(id) : "",
          text: ((fuera.every((x) => /is not a number$/.test(x)) ? "Check the value: " : "Product out of range: ") +
            fuera.join("; ") + ". SAFETY did not make the COA: fix the value, " +
            "or make the COA by hand if QA approves it.").slice(0, 300) });
      }
    }

    let out;
    try {
      out = await coaMake.make({ op: "coa-auto", name: QUIEN_AUTO },
        { custKey: String(c.uid || c.customerId), num: num, fields: fields, results: results });
    } catch (e) {
      const st = Number(e && e.status) || 500;
      return no(r, String(e && e.message || e), { retryable: st >= 500 });
    }
    Object.assign(r, { name: out.name || "", link: out.link || "", nexoraId: id != null ? String(id) : "" });
    if (out.ok) {
      if (a && (delNexora || a.origin === "excel")) await marcarNexora(a, out, now);
      return Object.assign(r, { kind: "ok", text: out.name });
    }
    if (out.exists) {
      return Object.assign(r, { kind: "exists",
        text: "A file with this name is already in BEAUTIFICATION (" + out.name + "): SAFETY did not touch it." });
    }
    return no(r, out.error || "SharePoint could not make the COA.");
  }

  // La muestra de Nexora queda con su COA (la app la ve como emitida)
  async function marcarNexora(a, out, now) {
    const cuando = U.ahoraLocal(new Date(now));
    try {
      await dbC().runTransaction(async (tx) => {
        const q = await tx.get(dbC().collection("analysis").where("id", "==", a.id));
        if (q.empty) return;
        const actual = U.unaPorRegistro(q.docs.map((d) => d.data()))[0];
        if (actual.coaFile) return;
        const o = Object.assign({}, actual);
        o.coaFile = { name: out.name, link: out.link, at: cuando, by: QUIEN_AUTO };
        U.rastro(o, "COA", "", out.name, cuando);
        o.changes[o.changes.length - 1].by = QUIEN_AUTO;
        o.editedAt = cuando;
        o.editedBy = U.QUIEN;
        delete o._fbId;
        o._upd = FieldValue.serverTimestamp();            // la app baja solo lo cambiado (21 dic 2026)
        tx.set(dbC().collection("analysis").doc(String(a.id) + "-excel"), o);
      });
    } catch (e) {
      console.warn("[coaAuto] nexora", e && e.message);
    }
  }

  // ---- la vuelta ----
  // Una vuelta a la vez, y nunca junto con la del sync (las dos escriben la misma hoja)
  async function tomar(now) {
    return dbE().runTransaction(async (tx) => {
      const d = await tx.get(lockRef());
      if (d.exists && (d.get("until") || 0) > now) return false;
      const s = await tx.get(dbE().collection("safetyOpLocks").doc("coaLog"));
      if (s.exists && (s.get("until") || 0) > now) return false;
      tx.set(lockRef(), { until: now + LEASE_MS, by: "coaAuto" });
      return true;
    });
  }

  // opts.retry: vuelve a intentar todos los "Not made" (la vuelta de la 1 am)
  async function run(opts) {
    opts = opts || {};
    // Interruptor (COA_AUTO_ON=1 en functions/.env): apagado no hace nada, ni el baseline
    if (deps.on && !deps.on()) return { off: true };
    const now = nowFn();
    if (!(await tomar(now))) return { busy: true };
    const res = { read: 0, ready: 0, ok: 0, no: 0, exists: 0, done: 0, baseline: 0, later: 0, shown: 0 };
    try {
      await stateRef().set({ pending: false, retryNext: false, startedAt: now }, { merge: true });
      const sd = await stateRef().get();
      const st = sd.exists ? sd.data() : {};
      const semana = lunes(now);
      const { filas, hoja } = await leerFilas(now);
      res.read = filas.length;
      const listas = filas.filter(lista);
      res.ready = listas.length;
      const marcas = listas.length ? await getAll(listas.map((f) => col().doc(f.key))) : [];

      // Primera vuelta: lo que ya estaba listo lo hizo el equipo a mano
      if (!st.baselineAt) {
        const b = dbE().batch();
        listas.forEach((f, i) => {
          if (marcas[i].exists) return;
          b.set(col().doc(f.key), { kind: "baseline", at: now, sig: firma(f), row: f.row, sheet: f.sheet, shown: true });
          res.baseline++;
        });
        b.set(stateRef(), { baselineAt: now, week: semana }, { merge: true });
        await b.commit();
        await stateRef().set({ lastRun: now, lastOk: true, last: res, error: "" }, { merge: true });
        return res;
      }

      const cand = [];
      listas.forEach((f, i) => {
        const m = marcas[i].exists ? marcas[i].data() : null;
        if (!m) { cand.push(f); return; }
        if (m.kind === "manual") { cand.push(f); return; }    // apartada con la regla vieja
        if (m.kind !== "no" && m.kind !== "range") return;
        if (opts.retry || m.sig !== firma(f) || (m.retryable && now - (m.at || 0) > REINTENTO_MS)) cand.push(f);
      });
      cand.sort((x, y) => (x.d - y.d) || (x.n - y.n));       // las mas viejas primero
      const ahora = cand.slice(0, MAX_POR_VUELTA);
      res.later = cand.length - ahora.length;

      let clientes = null;
      const getClientes = async () => {
        if (!clientes) {
          const d = await dbC().doc("config/customers").get();
          clientes = (d.exists && Array.isArray(d.get("list"))) ? d.get("list") : [];
        }
        return clientes;
      };
      // Los productos de estas filas (para el rango): una sola consulta y solo los
      // que hacen falta (caputo esta en el plan gratis: nada de leer el catalogo entero)
      let productos = null;
      const getProductos = async () => {
        if (productos) return productos;
        const vs = new Set();
        ahora.forEach((f) => {
          const d = String(f.v.D || "").trim().toUpperCase();
          if (!d) return;
          vs.add(d);
          const z = d.replace(/^0+/, "");
          if (z) vs.add(z);
          if (/^\d+$/.test(z) && z.length < 5) vs.add(z.padStart(5, "0"));
        });
        const lista = [...vs];
        productos = [];
        for (let i = 0; i < lista.length; i += 30) {
          const q = await dbC().collection("products").where("number", "in", lista.slice(i, i + 30)).get();
          q.docs.forEach((d) => productos.push(d.data()));
        }
        return productos;
      };
      const previa = new Map();
      listas.forEach((f, i) => { if (marcas[i].exists) previa.set(f.key, marcas[i].data()); });
      // Las iniciales de "Checked by" se guardan en la marca, por si borran la pestana
      for (const x of hoja.seen) {
        const key = x[0] + "-" + x[1], by = String(x[2] || "").slice(0, 20), p = previa.get(key);
        if (!p || !by || p.by === by) continue;
        p.by = by;
        await col().doc(key).set({ by }, { merge: true });
      }
      const hechos = [];
      for (const f of ahora) {
        const r = await uno(f, getClientes, now, getProductos);
        // Reintento con el mismo resultado: ya esta en el Excel, no se repite la linea
        const p = previa.get(f.key);
        if (p && p.shown && p.kind === r.kind && p.text === r.text) {
          r.shown = true;
          r.shownAt = p.shownAt || p.at || now;
          if (p.by) r.by = p.by;
        }
        previa.set(f.key, r);
        res[r.kind] = (res[r.kind] || 0) + 1;
        hechos.push({ f, r });
        await col().doc(f.key).set(r);                        // la marca primero: nunca dos COA de una fila
      }

      // Lo que se ve en el Excel: lo de esta vuelta + lo que no se pudo mostrar antes
      const pendientes = await col().where("shown", "==", false).limit(60).get();
      const porMostrar = [];
      const visto = new Set();
      hechos.forEach(({ f, r }) => { if (VISIBLES[r.kind] && !r.shown) { porMostrar.push({ key: f.key, f: { row: f.row, d: f.d, n: f.n, sheet: f.sheet, C: f.v.C, D: f.v.D, F: f.v.F }, r }); visto.add(f.key); } });
      pendientes.docs.forEach((d) => {
        if (visto.has(d.id) || d.id === "_state") return;
        const r = d.data();
        if (!VISIBLES[r.kind]) return;
        const [dd, nn] = d.id.split("-").map(Number);
        porMostrar.push({ key: d.id, f: { row: r.row, d: dd, n: nn, sheet: r.sheet, C: r.customerId || "", D: r.prod || "", F: r.lot || "" }, r });
      });
      const nuevaSemana = (st.week || 0) < semana;
      // La pestana no esta (la borraron): se rehacen sus lineas con lo ya guardado.
      // Solo se escribe la pestana; aqui no se hace ningun COA.
      const rehacer = [];
      if (!hoja.tab || st.redo !== REHACER) {
        const ya = new Set(porMostrar.map((x) => x.key));
        listas.forEach((f) => {
          const r = previa.get(f.key);
          if (!r || !VISIBLES[r.kind] || ya.has(f.key)) return;
          const when = serialLocal(r.shownAt || r.at || now);
          if (when < semana && (r.by || (r.kind !== "no" && r.kind !== "range"))) return;   // la limpieza del lunes
          rehacer.push({ when, date: f.d, seq: f.n, cust: r.customerId || f.v.C, prod: f.v.D, lot: r.lot || f.v.F,
            kind: r.kind, text: r.text || "", link: r.link || "", by: r.by || "" });
        });
        rehacer.sort((x, y) => (x.when - y.when) || (x.date - y.date) || (x.seq - y.seq));   // el script pone la ultima arriba
        res.redone = rehacer.length;
      }
      if (porMostrar.length || nuevaSemana || rehacer.length) {
        const cuando = serialLocal(now);
        const lines = rehacer.concat(porMostrar.map(({ f, r }) => ({ when: cuando, date: f.d, seq: f.n, cust: r.customerId || f.C,
          prod: f.D, lot: r.lot || f.F, kind: r.kind, text: r.text || "", link: r.link || "" })));
        const hojas = [...new Set(porMostrar.map((x) => x.f.sheet).filter(Boolean))];
        if (!hojas.length) hojas.push("COA" + U.hoy(new Date(now)).slice(0, 4));
        for (let i = 0; i < hojas.length; i++) {
          const marks = porMostrar.filter((x) => x.f.sheet === hojas[i])
            .map(({ f, r }) => ({ row: f.row, date: f.d, seq: f.n, kind: r.kind, text: r.text || "", link: r.link || "" }));
          const j = await coaLog.llamar({ sheet: hojas[i], last: U.LAST, check: U.CHECK, soft: U.SOFT, dry: true, rows: [],
            status: { marks: marks, lines: i === 0 ? lines : [], weekStart: semana, now: cuando } });
          if (!/^ok/.test(String(j.status || ""))) throw new Error("COA Status: " + String(j.status || "no answer").slice(0, 120));
        }
        const b = dbE().batch();
        porMostrar.forEach((x) => b.set(col().doc(x.key), { shown: true, shownAt: now }, { merge: true }));
        b.set(stateRef(), { week: semana, redo: REHACER }, { merge: true });
        await b.commit();
        res.shown = porMostrar.length;
      }
      await stateRef().set({ lastRun: now, lastOk: true, last: res, error: "", retryAt: 0,
        pending: res.later > 0 }, { merge: true });
      return res;
    } catch (e) {
      await stateRef().set({ lastRun: now, lastOk: false, error: String(e && e.message || e).slice(0, 300),
        pending: true, retryAt: now + REINTENTO_MS }, { merge: true }).catch(() => {});
      throw e;
    } finally {
      await lockRef().set({ until: 0 }, { merge: true }).catch(() => {});
    }
  }

  // El flujo avisa que el archivo cambio
  // retry: ademas vuelve a intentar los "Not made" (el boton Sync Excel de la app)
  async function avisar(retry) {
    const d = { pending: true, pingAt: nowFn() };
    if (retry) { d.retryNext = true; d.retryAt = 0; }
    await stateRef().set(d, { merge: true });
  }
  // Cada 2 minutos: solo si hubo aviso (1 lectura de envirotrack; caputo no se toca)
  async function siPendiente() {
    if (deps.on && !deps.on()) return null;
    const now = nowFn();
    const d = await stateRef().get();
    const st = d.exists ? d.data() : {};
    if (!st.pending) return null;
    if (st.lastRun && now - st.lastRun < ESPERA_MS) return null;
    if (st.retryAt && now < st.retryAt) return null;
    return run({ retry: !!st.retryNext });
  }

  return { run, avisar, siPendiente, lista, coincide, parecido, clienteDeHoja, lunes, serialLocal, firma, uno, fueraDeRango };
};
