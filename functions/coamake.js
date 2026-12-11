// ===== COA → SHAREPOINT (la forma REAL del cliente, llena, en BEAUTIFICATION) =====
// Pedido del usuario (11 dic 2026): "la conexion entre nexora y sharepoint
// para generar los COA". Generate COA en Nexora ya no baja una plantilla: el
// flujo "SAFETY - Lab submission" (op 'coa') copia la forma del cliente de
// QualityAssurance › Shared Documents › Customers › Customer COA formats a
// QualityAssurance › Shared Documents › BEAUTIFICATION (donde trabaja el
// equipo) y el Office Script "SAFETY COA fill" (tools/office-scripts/) la llena.
//
// Reglas:
//   · La forma sale del indice coaFichas (caputo-cheese): cliente + producto →
//     archivo. Solo fichas "verified" (las filas confirmadas del COA Index).
//     El navegador no elige el archivo: manda el cliente y el #, y aqui se busca.
//   · El Customer ID lo pone el servidor (el del cliente de Nexora). El script
//     tiene un CANDADO: si el ID escrito en la forma no es ese, no escribe nada
//     y el flujo borra la copia.
//   · Nombre = el del equipo: {CustomerID}{#} COA-{LOT}.xlsx, con PO:
//     {CustomerID}{#} COA-{LOT}po{PO}.xlsx. Nunca se pisa un archivo que ya
//     esta: el flujo contesta "exists" y Nexora da el link.
//   · El script cambia o BORRA los datos de la orden y los resultados viejos de
//     la forma; lo de laboratorio (Salmonella, Listeria...), la expiracion
//     escrita a mano y la firma quedan para el Quality Manager.
//
// Bitacora (envirotrack-5173f, solo servidor): safetyCoaMade/{auto}
//   {at, by, custKey, customerId, num, lot, name, ok, exists, warnings}
// Sin clientes en los logs de la funcion: solo #, LOT y el resultado.

module.exports = function (deps) {
  const { dbE, dbC, flowUrl } = deps;

  class Rechazo extends Error {
    constructor(status, msg) { super(msg); this.status = status; }
  }

  const texto = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max || 60);
  // Lo que va a una celda: los numeros como numero; los que empiezan con 0
  // (PO, LOT DDDYY de enero) como texto, para que Excel no les quite el cero.
  function celda(v, max) {
    const s = texto(v, max || 40);
    if (/^0\d+$/.test(s)) return "'" + s;
    if (/^-?\d+(\.\d+)?$/.test(s) && s.length < 15) return Number(s);
    return s;
  }
  const num5 = (n) => {
    const d = String(n == null ? "" : n).replace(/\D/g, "");
    return d && d.length <= 6 ? d.padStart(5, "0") : "";
  };
  const fichaId = (custKey, num) => "cf-" + String(custKey).replace(/[^A-Za-z0-9-]/g, "_") + "-" + num;

  // El nombre del equipo. Lo que Windows/SharePoint no aceptan se quita.
  function nombre(customerId, num, lot, po) {
    const limpia = (s) => String(s || "").replace(/["*:<>?/\\|#%~\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim();
    let base = limpia(customerId) + num + " COA-" + limpia(lot) + (limpia(po) ? "po" + limpia(po) : "");
    base = base.replace(/[. ]+$/, "").slice(0, 140);
    return base + ".xlsx";
  }

  async function clienteDe(custKey) {
    const d = await dbC().doc("config/customers").get();
    const lista = (d.exists && Array.isArray(d.get("list"))) ? d.get("list") : [];
    return lista.find((c) => String(c.uid || c.customerId || "") === custKey) || null;
  }

  async function llamar(body) {
    const url = flowUrl();
    if (!url) throw new Rechazo(503, "the COA flow is not configured");
    const doFetch = deps.fetch || fetch;
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 170000);
    let r, txt;
    try {
      r = await doFetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: ctl.signal });
      txt = await r.text();
    } catch (e) {
      throw new Rechazo(504, "SharePoint took too long, try again");
    } finally { clearTimeout(tm); }
    let j = null;
    try { j = JSON.parse(txt); if (typeof j === "string") j = JSON.parse(j); } catch (e) { j = null; }
    if (!r.ok || !j) throw new Rechazo(502, "the COA flow failed (HTTP " + r.status + ")");
    return j;
  }

  // b: {custKey, num, fields:{po, order, lot, mfg, qty}, results:{moisture, fat, ph, yeast, mold}}
  async function make(who, b) {
    const custKey = texto(b.custKey, 80);
    const num = num5(b.num);
    if (!custKey || !num) throw new Rechazo(400, "customer and product are required");
    const f = b.fields || {};
    const lot = texto(f.lot, 20);
    if (!lot) throw new Rechazo(400, "the sample has no LOT");

    const fd = await dbC().doc("coaFichas/" + fichaId(custKey, num)).get();
    const ficha = fd.exists ? fd.data() : null;
    if (!ficha || !ficha.file) throw new Rechazo(404, "no COA form for this customer and product (COA › COA Formats)");
    if (ficha.status !== "verified") throw new Rechazo(409, "the COA form is not verified yet (COA › COA Formats)");
    const file = String(ficha.file);
    if (/[\\/]|^\.|\.\./.test(file) || !/\.xlsx$/i.test(file)) throw new Rechazo(409, "the COA form name is not valid");

    const c = await clienteDe(custKey);
    if (!c || !c.customerId) throw new Rechazo(404, "customer not found");
    const customerId = String(c.customerId);

    const name = nombre(customerId, num, lot, f.po);
    const R = b.results || {};
    const datos = {
      mode: "fill",
      fields: { po: celda(f.po), order: celda(f.order), lot: celda(lot, 20), mfg: texto(f.mfg, 12), exp: "", qty: celda(f.qty) },
      results: { moisture: celda(R.moisture, 12), fat: celda(R.fat, 12), ph: celda(R.ph, 12), yeast: celda(R.yeast, 12), mold: celda(R.mold, 12) },
      expect: { customerId: customerId },
    };

    const j = await llamar({ op: "coa", sendToLab: false, src: file, name: name, datos: JSON.stringify(datos) });

    let rep = null;
    if (j.result != null) {
      try { rep = typeof j.result === "string" ? JSON.parse(j.result) : j.result; } catch (e) { rep = null; }
    }
    const out = { name: name, link: String(j.link || ""), exists: j.exists === true };
    if (j.ok === true && rep && rep.ok === true) {
      out.ok = true;
      // Lo que queda para la persona: campos sin dato, tests del Quality Manager, firma
      out.blank = []
        .concat((rep.fields || []).filter((x) => x.how !== "formula" && !String(x.now || "")).map((x) => x.what))
        .concat((rep.tests || []).filter((x) => x.how === "manager").map((x) => x.what));
      out.blank = out.blank.filter((x, i, a) => a.indexOf(x) === i);
      out.warnings = (rep.warnings || []).slice(0, 10);
    } else {
      out.ok = false;
      out.error = out.exists ? "a file with this name is already in BEAUTIFICATION"
        : (rep && rep.warnings && rep.warnings.length ? rep.warnings[rep.warnings.length - 1] : String(j.error || "SharePoint could not fill the form"));
    }

    try {
      await dbE().collection("safetyCoaMade").add({
        at: new Date().toISOString(), by: who.name || who.op, custKey: custKey, customerId: customerId, num: num, lot: lot,
        name: name, ok: out.ok, exists: out.exists, error: out.error || "", warnings: out.warnings || [],
      });
    } catch (e) { console.warn("[coaMake] log", e.message); }
    console.log("[coaMake]", num, lot, out.ok ? "ok" : (out.exists ? "exists" : "fail"));
    return out;
  }

  return { make, Rechazo, nombre, celda, fichaId };
};
