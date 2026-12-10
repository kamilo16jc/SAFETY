// ===== CORREO AL LABORATORIO CON LA FORMA (ARF) — 9 dic 2026 =====
// El mismo diseño "Ficha" del correo de EnviroTrack (functions/labemail.js de
// ese repo), con los datos de una forma de SAFETY: un cliente, un dia de
// recoleccion y una fila por producto.
//   · Varias formas en un correo (m.forms, 9 dic 2026): la cabecera suma todo y
//     va un bloque por cliente con su tabla; se adjuntan todas.
//   · Se arma en el servidor JUSTO antes de enviar (el saludo va con la hora
//     real, tambien en los programados).
//   · Outlook corta cada data: URI a 4096 caracteres: el logo va en tiras.
//   · Todo lo que importa para el diseño va en style (el editor de Power
//     Automate quita width/align).
//   · Firma, telefono y direccion salen de Firestore private/labEmail
//     (envirotrack-5173f, la misma de EnviroTrack), nunca de este repo.
const LOGOS = require("./labemail-logos");

const TZ = "America/Chicago";
const FONT = "-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";
const INK = "#1a1f24", MUT = "#6b7378", LINE = "#e7eaec", TEAL = "#0f5f63", BODY = "#3a4249";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const dateObj = (s) => new Date(s + "T12:00:00Z");
const mdy = (s) => isDate(s) ? s.slice(5, 7) + "/" + s.slice(8, 10) + "/" + s.slice(0, 4) : "";
const longDate = (s, weekday) => isDate(s)
  ? dateObj(s).toLocaleDateString("en-US", Object.assign({ month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }, weekday ? { weekday: "long", month: "long" } : {}))
  : "";
const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
const samplesOf = (rows) => (rows || []).reduce((t, r) => t + (Number(r.n) > 0 ? Number(r.n) : 1), 0);

// Las formas del correo: m.forms (varias) o la de siempre (m.customer/date/rows)
const formasDe = (m) => Array.isArray(m.forms) && m.forms.length ? m.forms
  : [{ customer: m.customer, date: m.date, rows: m.rows, fileName: m.fileName }];
const unicos = (a) => a.filter((x, i) => x && a.indexOf(x) === i);
const yLista = (a) => a.length < 2 ? (a[0] || "") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];

// El asunto que propone la app es este mismo (js/modules/lab-send.js lsAsunto)
function defaultSubject(m) {
  const fs = formasDe(m);
  if (fs.length > 1) {
    const nProd = fs.reduce((t, f) => t + (f.rows || []).length, 0);
    return "Sample submissions · Caputo Cheese · " + plural(fs.length, "customer", "customers") + " · " +
      unicos(fs.map((f) => f.date).filter(isDate)).sort().map(mdy).join(", ") + " · " + plural(nProd, "product", "products") +
      (isDate(m.pickupDate) ? " · Pickup " + mdy(m.pickupDate) : "");
  }
  const rows = m.rows || [];
  const pick = isDate(m.pickupDate) ? " · Pickup " + mdy(m.pickupDate) : "";
  return "Sample submission · Caputo Cheese · " + String(m.customer || "") + " · " + mdy(m.date) + " · " +
    plural(rows.length, "product", "products") + pick;
}

function greeting(now) {
  const h = +new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }).format(now);
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

// m = lo que guardo el servidor de la forma; cfg = private/labEmail; now = hora del envio
function buildLabEmail(m, cfg, now) {
  cfg = cfg || {};
  now = now || new Date();
  const formas = formasDe(m), varias = formas.length > 1;
  const rows = varias ? [].concat.apply([], formas.map((f) => f.rows || [])) : (Array.isArray(m.rows) ? m.rows : []);
  const sig = ((cfg.signatures || {})[String(m.senderEmail || "").toLowerCase()]) || {};
  const senderName = sig.name || m.senderName || "";
  const subject = String(m.subject || "").trim() || defaultSubject(m);
  const nSamples = samplesOf(rows);

  const fact = (k, v, sub) => '<td width="33%" valign="top" style="width:33%;vertical-align:top;padding:0 10px 0 0">' +
    '<div style="font-size:11px;color:' + MUT + ';letter-spacing:.4px">' + esc(k) + "</div>" +
    '<div style="font-size:15px;padding-top:3px;color:' + INK + '">' + esc(v || "—") + "</div>" +
    (sub ? '<div style="font-size:13px;color:' + MUT + ';padding-top:1px">' + esc(sub) + "</div>" : "") + "</td>";
  const gap = '<tr><td colspan="3" style="height:14px;line-height:14px;font-size:0">&nbsp;</td></tr>';
  const facility = ((cfg.facilities || {})["1945"]) || "";

  const dias = unicos(formas.map((f) => f.date).filter(isDate)).sort();
  const row1 = fact("COLLECTED", varias ? dias.map((d) => longDate(d)).join(", ") : longDate(m.date)) +
    fact("PICKUP", isDate(m.pickupDate) ? longDate(m.pickupDate) : "—") + fact("BY", senderName);
  const row2 = fact("FACILITY", "Caputo Cheese · Bldg 1945", facility) +
    (varias ? fact("FORMS", plural(formas.length, "form attached", "forms attached")) : fact("CUSTOMER", m.customer)) +
    fact("PROGRAM", "Finished product");

  // Una fila por producto: codigo, descripcion (con el rango de samples), LOT y pruebas
  const th = (t, w) => '<td' + (w ? ' width="' + w + '"' : "") + ' style="' + (w ? "width:" + w + ";" : "") + 'padding:0 8px 8px 0;font-size:11px;color:' + MUT + ';letter-spacing:.4px">' + t + "</td>";
  const td = (inner, extra) => '<td valign="top" style="vertical-align:top;padding:8px 8px 8px 0;border-top:1px solid ' + LINE + ";font-size:14px;color:" + INK + (extra || "") + '">' + inner + "</td>";
  const head = "<tr>" + th("PRODUCT", "22%") + th("DESCRIPTION") + th("LOT", "14%") + th("TESTS", "28%") + "</tr>";
  const filas = (rs) => rs.map((r) => "<tr>" +
    td("<strong>" + esc(r.code) + "</strong>") +
    td(esc(r.sample)) +
    td(esc(r.lot || "—")) +
    td(esc((r.tests || []).join(", ") || "—"), ";font-size:12px;color:" + MUT) + "</tr>").join("");
  const pie = (rs) => '<tr><td colspan="4" style="padding:10px 0 0;border-top:1px solid ' + LINE + ";font-size:13px;color:" + MUT + '">' +
    esc(plural(rs.length, "product", "products") + " · " + plural(samplesOf(rs), "sample", "samples")) + "</td></tr>";
  const tabla = (rs) => '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%">' + head + filas(rs) + pie(rs) + "</table>";
  // Una forma: su tabla. Varias: un bloque por cliente (nombre, dia, tabla).
  const detalle = !varias ? '<tr><td style="padding:28px 40px 0">' + tabla(rows) + "</td></tr>"
    : formas.map((f) => '<tr><td style="padding:30px 40px 0">' +
        '<div style="font-size:18px;font-weight:600;color:' + INK + '">' + esc(f.customer || "") + "</div>" +
        '<div style="font-size:13px;color:' + MUT + ';padding:3px 0 14px">Collected ' + esc(longDate(f.date)) + "</div>" +
        tabla(f.rows || []) + "</td></tr>").join("");

  const intro = varias
    ? "Please find attached the sample submission forms for " + yLista(formas.map((f) => String(f.customer || ""))) + ". The details are below."
    : "Please find attached the sample submission form for " + String(m.customer || "our customer") + ". The details are below.";
  const pickLine = isDate(m.pickupDate) ? " The samples will be ready for pickup on " + longDate(m.pickupDate, true) + "." : "";

  const strips = LOGOS.CAP_STRIPS.map((s, i) => '<img src="data:image/png;base64,' + s.b64 + '" width="' + LOGOS.CAP_W + '" height="' + s.h + '" alt="' + (i ? "" : "CAPUTO") +
    '" style="display:block;border:0;margin:0;padding:0;width:' + LOGOS.CAP_W + "px;height:" + s.h + 'px;font-size:0;line-height:0">').join("");
  const signature = '<div style="font-weight:700;color:' + INK + '">' + esc(senderName) + "</div>" +
    (sig.title ? '<div style="font-weight:700;color:' + INK + '">' + esc(sig.title) + "</div>" : "") +
    '<div style="padding:10px 0 8px;line-height:0;font-size:0">' + strips + "</div>" +
    (cfg.website ? '<a href="https://' + esc(cfg.website) + '" style="color:#1155cc;text-decoration:underline">' + esc(cfg.website) + "</a><br>" : "") +
    (sig.mobile ? '<span style="color:#7a7f83">m: ' + esc(sig.mobile) + "</span><br>" : "") +
    (cfg.office ? '<span style="color:#7a7f83">' + esc(cfg.office) + "</span>" : "");

  const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
    '<body style="margin:0;padding:0;background:#f4f5f6;font-family:' + FONT + ";color:" + INK + '">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background:#f4f5f6"><tr><td align="center" style="text-align:center;padding:32px 12px">' +
    '<table role="presentation" width="680" cellpadding="0" cellspacing="0" style="width:100%;max-width:680px;margin:0 auto;text-align:left;background:#ffffff;font-family:' + FONT + '">' +
    '<tr><td style="padding:36px 40px 0;font-size:15px;line-height:1.65;color:' + BODY + '">' + greeting(now) + ",<br>" + esc(intro + pickLine) + "</td></tr>" +
    '<tr><td style="padding:28px 40px 0"><div style="font-size:12px;letter-spacing:1.6px;color:' + TEAL + ';font-weight:600">' + (varias ? "SAMPLE SUBMISSIONS" : "SAMPLE SUBMISSION") + "</div>" +
    '<div style="font-size:26px;font-weight:600;padding-top:8px;color:' + INK + '">' + esc(varias ? plural(formas.length, "customer", "customers") : (m.customer || "")) + "</div>" +
    '<div style="font-size:15px;color:' + MUT + ';padding-top:4px">' + esc(plural(rows.length, "product", "products") + " · " + plural(nSamples, "sample", "samples")) + "</div></td></tr>" +
    '<tr><td style="padding:28px 40px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-top:1px solid ' + LINE + ";border-bottom:1px solid " + LINE + '"><tr><td style="padding:16px 0">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%"><tr>' + row1 + "</tr>" + gap + "<tr>" + row2 + "</tr></table></td></tr></table></td></tr>" +
    detalle +
    '<tr><td style="padding:30px 40px 0;font-size:14px;line-height:1.7;color:' + BODY + '">Thank you,</td></tr>' +
    '<tr><td style="padding:18px 40px 0;font-size:14px;line-height:1.55">' + signature + "</td></tr>" +
    '<tr><td style="padding:30px 40px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%"><tr>' +
    '<td valign="bottom" style="vertical-align:bottom;font-size:11px;' + (varias ? "line-height:1.6;" : "") + 'color:#a3a9ad">Attached: ' +
      formas.map((f) => esc(f.fileName || "")).join("<br>") + "</td></tr></table></td></tr>" +
    "</table></td></tr></table></body></html>";
  return { subject: subject.slice(0, 250), html };
}

module.exports = { buildLabEmail, defaultSubject };
