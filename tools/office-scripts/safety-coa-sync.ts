// SAFETY COA sync (Office Script del archivo "COA Sample Analysis 2025-2026.xlsx")
// Lo corre el flujo "SAFETY - Lab submission" (op coaSync) con lo que manda la
// funcion safetyCoaLogRun. Reglas del usuario (9 dic 2026):
//   - no borrar informacion: nunca deja una celda vacia, nunca toca una formula,
//     nunca borra ni mueve filas;
//   - las filas que escribe la persona del equipo NO se tocan (ni las celdas
//     vacias): SAFETY solo escribe en las filas que SAFETY agrego (own);
//   - nunca duplicar: no agrega si ese dia ya hay una fila con ese # (de quien
//     sea) o si la muestra ya esta con otro # (mismo Product #, y LOT / Order /
//     PO iguales o vacios).
//   En las filas de SAFETY: llena lo vacio y cambia solo lo que SAFETY puso
//   antes (prev); si la persona cambio algo, eso se respeta (conflict).
// De vuelta (10 dic 2026): con "read" devuelve las filas desde ese dia (de
// abajo hacia arriba) para que SAFETY copie lo que escribieron en la hoja.
// Con "fill", en las filas de ella SAFETY solo llena celdas VACIAS de esas
// columnas (lo que ella escribio no se toca).
// COA automatico (11 dic 2026): con "status" escribe el aviso en el mismo
// archivo: columna Z "COA" de la fila (solo si la celda esta vacia o tiene un
// aviso de SAFETY) y la pestana "COA Status" (lo nuevo arriba; se limpia cada lunes y
// los "Not made" / "Pending" sin iniciales en Checked by se quedan). Nada mas se toca.
// (12 dic) "⏸ Pending" = fuera del rango del producto (Moisture/Fat/pH): no se hizo.
// Una fila del Excel tiene UNA linea en la pestana: la nueva reemplaza a la vieja.
// (14 dic) Con "read" tambien dice si la pestana existe (tab) y las iniciales de
// "Checked by" (seen): si alguien la borra, la funcion la rehace con sus lineas.
// Se escribe a mano en el editor de Office Scripts: cada cambio aqui = pegarlo
// otra vez en el script del OneDrive del usuario.
interface Fila {
  key: string;
  date: number;
  seq: number;
  product: string;
  own: boolean;
  alt: number[];
  vals: { [col: string]: string | number };
  prev: { [col: string]: string | number };
}
interface Leer {
  from: number;
  max: number;
}
interface Marca {
  row: number;
  date: number;
  seq: number;
  kind: string;
  text: string;
  link: string;
}
interface Linea {
  when: number;
  date: number;
  seq: number;
  cust: string;
  prod: string;
  lot: string;
  kind: string;
  text: string;
  link: string;
  by?: string;
}
interface Aviso {
  marks: Marca[];
  lines: Linea[];
  weekStart: number;
  now: number;
}
interface Pedido {
  sheet: string;
  last: string;
  check: { [col: string]: string };
  soft: string[];
  dry: boolean;
  rows: Fila[];
  fill?: string[];
  read?: Leer;
  status?: Aviso;
}
interface Hecho {
  key: string;
  status: string;
  row: number;
  wrote: { [col: string]: string | number };
  conflicts: string[];
}

function main(workbook: ExcelScript.Workbook, payload: string): string {
  const p: Pedido = JSON.parse(payload);
  const ws = workbook.getWorksheet(p.sheet);
  if (!ws) {
    return JSON.stringify({ ok: false, error: "no sheet " + p.sheet });
  }
  if (p.rows.length > 200) {
    return JSON.stringify({ ok: false, error: "too many rows" });
  }
  const head = ws.getRange("A2:" + p.last + "2").getValues()[0];
  for (const c of Object.keys(p.check)) {
    const h = limpio(head[colNum(c)]);
    if (h.indexOf(p.check[c]) !== 0) {
      return JSON.stringify({ ok: false, error: "header " + c + " is " + h });
    }
  }
  const used = ws.getRange("A:" + p.last).getUsedRange(true);
  let last = used ? used.getRowIndex() + used.getRowCount() : 2;
  if (last < 3) {
    return JSON.stringify({ ok: false, error: "empty sheet" });
  }
  const keys = ws.getRange("A3:H" + last).getValues();
  const relleno: string[] = p.fill ? p.fill : [];
  const found: number[] = [];
  const why: string[] = [];
  let top = last;
  for (const f of p.rows) {
    const prods = [f.product];
    if (f.own && !vacio(f.prev["D"])) {
      prods.push(String(f.prev["D"]));
    }
    let r = 0;
    for (const pr of prods) {
      if (r === 0) {
        r = exacta(keys, f.date, f.seq, pr);
      }
      if (r === 0 && f.alt.length === 2) {
        r = exacta(keys, f.alt[0], f.alt[1], pr);
      }
    }
    let w = "";
    if (r > last) {
      r = -r;
      w = "dup";
    } else if (r > 0 && !f.own) {
      if (relleno.length === 0) {
        r = -r;
        w = "theirs";
      } else {
        w = "fill";
      }
    } else if (r === 0) {
      const g = gemela(keys, f);
      const o = ocupado(keys, f.date, f.seq);
      if (g !== 0) {
        r = -g;
        w = "dup";
      } else if (o !== 0) {
        r = -o;
        w = "#";
      } else {
        keys.push([f.vals["A"], f.vals["B"], f.vals["C"], f.product, f.vals["E"], f.vals["F"], f.vals["G"], f.vals["H"]]);
      }
    }
    found.push(r);
    why.push(w);
    if (r > 0 && r < top) {
      top = r;
    }
  }
  const blk = ws.getRange("A" + top + ":" + p.last + last);
  const bv = blk.getValues();
  const bf = blk.getFormulas();
  const bn = blk.getNumberFormats();
  const out: Hecho[] = [];
  let next = last + 1;
  for (let i = 0; i < p.rows.length; i++) {
    const f = p.rows[i];
    const r = found[i];
    const h: Hecho = { key: f.key, status: "", row: Math.abs(r), wrote: {}, conflicts: [] };
    out.push(h);
    if (r < 0) {
      if (why[i] === "theirs") {
        h.status = "theirs";
      } else {
        h.status = "conflict";
        h.conflicts.push(why[i]);
      }
      continue;
    }
    if (r === 0) {
      const t = next;
      next++;
      h.row = t;
      h.status = "added";
      const fm = bn[bn.length - 1];
      if (!p.dry) {
        const nueva = ws.getRange("A" + t + ":" + p.last + t);
        nueva.copyFrom("A" + (t - 1) + ":" + p.last + (t - 1), ExcelScript.RangeCopyType.formats, false, false);
        nueva.getFormat().getFill().clear();
      }
      for (const c of Object.keys(f.vals)) {
        const v = f.vals[c];
        if (vacio(v)) {
          continue;
        }
        poner(ws, c, t, v, fm[colNum(c)], p.dry);
        h.wrote[c] = v;
      }
      continue;
    }
    const j = r - top;
    if (why[i] === "fill") {
      let puso = false;
      for (const c of relleno) {
        const v = f.vals[c];
        const k = colNum(c);
        if (vacio(v) || String(bf[j][k]).charAt(0) === "=") {
          continue;
        }
        if (igual(bv[j][k], v)) {
          h.wrote[c] = v;
        } else if (vacio(bv[j][k])) {
          poner(ws, c, r, v, bn[j][k], p.dry);
          h.wrote[c] = v;
          puso = true;
        }
      }
      h.status = puso ? "filled" : "theirs";
      continue;
    }
    let cambio = false;
    for (const c of Object.keys(f.vals)) {
      const k = colNum(c);
      const v = f.vals[c];
      if (vacio(v)) {
        continue;
      }
      if (String(bf[j][k]).charAt(0) === "=") {
        h.conflicts.push(c);
        continue;
      }
      const cv = bv[j][k];
      if (igual(cv, v)) {
        h.wrote[c] = v;
        continue;
      }
      const pv = f.prev[c];
      if (vacio(cv) || (!vacio(pv) && igual(cv, pv))) {
        poner(ws, c, r, v, bn[j][k], p.dry);
        h.wrote[c] = v;
        cambio = true;
      } else if (p.soft.indexOf(c) < 0) {
        h.conflicts.push(c);
      }
    }
    h.status = cambio ? "updated" : "same";
  }
  let leidas: (string | number | boolean)[][] = [];
  let tab = true;
  let seen: (string | number)[][] = [];
  if (p.read) {
    leidas = leer(ws, p.last, last, p.read.from, p.read.max);
    const h = workbook.getWorksheet(HOJA);
    tab = h ? true : false;
    if (h) {
      seen = leerLineas(h).filter((x) => !vacio(x[9] as string))
        .map((x) => [serie(x[1]), numero(x[2]), String(x[9]).trim().slice(0, 20)]);
    }
  }
  let aviso = "";
  if (p.status) {
    aviso = avisar(workbook, ws, p.last, last, p.status);
  }
  return JSON.stringify({ ok: true, dry: p.dry, last: last, results: out, read: leidas, tab: tab, seen: seen, status: aviso });
}

// Las filas desde el dia "from", de abajo hacia arriba, en bloques de 300.
// Para cuando un bloque entero ya es de antes. Cada fila: [numero, A..Y].
function leer(ws: ExcelScript.Worksheet, col: string, last: number, from: number, max: number): (string | number | boolean)[][] {
  const out: (string | number | boolean)[][] = [];
  let fin = last;
  while (fin >= 3 && out.length < max) {
    const ini = Math.max(3, fin - 299);
    const v = ws.getRange("A" + ini + ":" + col + fin).getValues();
    let hay = 0;
    for (let i = v.length - 1; i >= 0; i--) {
      if (serie(v[i][0]) < from) {
        continue;
      }
      hay++;
      if (out.length < max) {
        const fila: (string | number | boolean)[] = [ini + i];
        for (const x of v[i]) {
          fila.push(x);
        }
        out.push(fila);
      }
    }
    if (hay === 0) {
      break;
    }
    fin = ini - 1;
  }
  return out;
}

function exacta(keys: (string | number | boolean)[][], d: number, s: number, prod: string): number {
  for (let i = keys.length - 1; i >= 0; i--) {
    const k = keys[i];
    if (serie(k[0]) === d && numero(k[1]) === s && codigo(k[3]) === codigo(prod)) {
      return i + 3;
    }
  }
  return 0;
}

function ocupado(keys: (string | number | boolean)[][], d: number, s: number): number {
  for (let i = keys.length - 1; i >= 0; i--) {
    const k = keys[i];
    if (serie(k[0]) === d && numero(k[1]) === s) {
      return i + 3;
    }
  }
  return 0;
}

function gemela(keys: (string | number | boolean)[][], f: Fila): number {
  for (let i = keys.length - 1; i >= 0; i--) {
    const k = keys[i];
    if (serie(k[0]) !== f.date || codigo(k[3]) !== codigo(f.product)) {
      continue;
    }
    if (junta(k[5], f.vals["F"]) && junta(k[6], f.vals["G"]) && junta(k[7], f.vals["H"])) {
      return i + 3;
    }
  }
  return 0;
}

function junta(a: string | number | boolean, b: string | number): boolean {
  if (vacio(a) || vacio(b)) {
    return true;
  }
  return igual(a, b) || codigo(a) === codigo(b);
}

function poner(ws: ExcelScript.Worksheet, c: string, row: number, v: string | number, fmt: string, dry: boolean) {
  if (dry) {
    return;
  }
  const cell = ws.getRange(c + row);
  if (fmt === "@") {
    cell.setValue(String(v));
    return;
  }
  if (typeof v === "number") {
    cell.setValue(v);
    return;
  }
  const s = String(v);
  if (/^-?\d+(\.\d+)?$/.test(s) && !/^-?0\d/.test(s)) {
    cell.setValue(Number(s));
    return;
  }
  if (/^[=+\-@]/.test(s) || /^[\d\s.,:\/\-]+$/.test(s)) {
    cell.setNumberFormat("@");
  }
  cell.setValue(s);
}

function colNum(c: string): number {
  let n = 0;
  for (let i = 0; i < c.length; i++) {
    n = n * 26 + (c.charCodeAt(i) - 64);
  }
  return n - 1;
}

function limpio(v: string | number | boolean): string {
  return String(v).replace(/\s+/g, " ").trim().toLowerCase();
}

function vacio(v: string | number | boolean): boolean {
  return v === null || v === undefined || String(v).trim() === "";
}

function numero(v: string | number | boolean): number {
  const s = String(v).trim();
  const n = Number(s);
  return s === "" || isNaN(n) ? -1 : n;
}

function serie(v: string | number | boolean): number {
  if (typeof v === "number") {
    return Math.floor(v);
  }
  const m = String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) {
    return -1;
  }
  return Math.round((Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2])) - Date.UTC(1899, 11, 30)) / 86400000);
}

function codigo(v: string | number | boolean): string {
  return String(v).trim().replace(/^0+/, "").toLowerCase();
}

function igual(a: string | number | boolean, b: string | number): boolean {
  const x = String(a).trim().toLowerCase();
  const y = String(b).trim().toLowerCase();
  if (x === y) {
    return true;
  }
  if (x === "" || y === "") {
    return false;
  }
  const nx = Number(x);
  const ny = Number(y);
  return !isNaN(nx) && !isNaN(ny) && Math.abs(nx - ny) < 0.000001;
}

// ---------------- COA automatico: el aviso ----------------
const ST_TXT: { [k: string]: string } = { ok: "✓ Ready", no: "✕ Not made", range: "⏸ Pending", exists: "⚠ Already there" };
const ST_FILL: { [k: string]: string } = { ok: "#E2EFDA", no: "#FCE4E4", range: "#FCE4D6", exists: "#FFF2CC" };
const ST_FONT: { [k: string]: string } = { ok: "#375623", no: "#C00000", range: "#C65911", exists: "#7F6000" };
// El estado de una linea a partir de su texto
function kindDe(txt: string): string {
  for (const k of Object.keys(ST_TXT)) {
    if (ST_TXT[k] === txt) {
      return k;
    }
  }
  return "";
}
const HOJA = "COA Status";
const PRIMERA = 7;
const MAX_LINEAS = 400;

function avisar(workbook: ExcelScript.Workbook, ws: ExcelScript.Worksheet, col: string, last: number, a: Aviso): string {
  // 1. La columna del aviso: la que sigue a la ultima de la tabla (Z). Basta con
  //    que el titulo (fila 2) este vacio o diga "COA": el equipo tiene celdas
  //    sueltas mas abajo (12 dic 2026) y esas NUNCA se tocan, porque cada fila
  //    solo se escribe si esta vacia o ya tiene un aviso de SAFETY.
  //    colNum cuenta desde 0, letra desde 1.
  const zl = letra(colNum(col) + 2);
  const zh = ws.getRange(zl + "2");
  const zt = limpio(zh.getValue() as string);
  if (zt === "") {
    zh.copyFrom(col + "2", ExcelScript.RangeCopyType.formats, false, false);
    zh.setValue("COA");
  } else if (zt !== "coa") {
    return "column " + zl + " is not free";
  }
  let marcadas = 0;
  for (const m of a.marks) {
    if (m.row < 3 || m.row > last || !ST_TXT[m.kind]) {
      continue;
    }
    const k = ws.getRange("A" + m.row + ":B" + m.row).getValues()[0];
    if (serie(k[0]) !== m.date || numero(k[1]) !== m.seq) {
      continue;
    }
    const c = ws.getRange(zl + m.row);
    const actual = String(c.getValue()).trim();
    if (actual !== "" && kindDe(actual) === "") {
      continue;
    }
    if (String(c.getFormula()).charAt(0) === "=" && String(c.getFormula()).indexOf("HYPERLINK") < 0) {
      continue;
    }
    if (m.link && m.link.length < 250) {
      c.setFormula("=HYPERLINK(\"" + m.link.replace(/"/g, "") + "\",\"" + ST_TXT[m.kind] + "\")");
    } else {
      c.setValue(ST_TXT[m.kind]);
    }
    c.getFormat().getFill().setColor(ST_FILL[m.kind]);
    c.getFormat().getFont().setColor(ST_FONT[m.kind]);
    c.getFormat().getFont().setBold(true);
    marcadas++;
  }
  // 2. La pestana COA Status
  let h = workbook.getWorksheet(HOJA);
  if (!h) {
    h = workbook.addWorksheet(HOJA);
    armarHoja(h);
  }
  // Semana nueva: se queda solo lo que no se ha resuelto (✕ y ⏸ sin iniciales)
  const marca = h.getRange("K1");
  const semana = Number(marca.getValue());
  let viejas = leerLineas(h);
  if (!(semana >= a.weekStart)) {
    viejas = viejas.filter((x) => (String(x[6]) === ST_TXT.no || String(x[6]) === ST_TXT.range) && vacio(x[9] as string));
    marca.setValue(a.weekStart);
  }
  const nuevas: (string | number | boolean)[][] = [];
  const links: string[] = [];
  for (let i = a.lines.length - 1; i >= 0; i--) {
    const l = a.lines[i];
    if (!ST_TXT[l.kind]) {
      continue;
    }
    nuevas.push([l.when, l.date, l.seq, l.cust, l.prod, l.lot, ST_TXT[l.kind], l.text, "", l.by ? l.by : ""]);
    links.push(l.link);
  }
  // Una linea por fila del Excel: la vieja de la misma fila (dia + #) se va. Si
  // dice lo mismo, sus iniciales de "Checked by" pasan a la nueva.
  const cual: { [k: string]: number } = {};
  nuevas.forEach((x, i) => {
    cual[serie(x[1]) + "-" + numero(x[2])] = i;
  });
  viejas = viejas.filter((x) => {
    const i = cual[serie(x[1]) + "-" + numero(x[2])];
    if (i === undefined) {
      return true;
    }
    if (nuevas[i][6] === x[6] && nuevas[i][7] === x[7] && vacio(nuevas[i][9] as string)) {
      nuevas[i][9] = x[9];
    }
    return false;
  });
  const todas = nuevas.concat(viejas).slice(0, MAX_LINEAS);
  const todosLinks = links.concat(viejas.map((x) => String(x[10] || ""))).slice(0, MAX_LINEAS);
  // Lo de antes se borra (solo esta pestana, solo A:K desde la fila 7) y se escribe de nuevo
  const usado = h.getRange("A" + PRIMERA + ":K" + (PRIMERA + MAX_LINEAS + 50));
  usado.clear(ExcelScript.ClearApplyTo.contents);
  usado.getFormat().getFill().clear();
  usado.getFormat().getFont().setColor("#000000");
  usado.getFormat().getFont().setBold(false);
  if (todas.length) {
    const fin = PRIMERA + todas.length - 1;
    const datos = todas.map((x) => [x[0], x[1], x[2], x[3], x[4], x[5], x[6], x[7], "", x[9]]);
    // Customer ID, Product # y LOT como texto: si no, Excel le quita el cero a 01792
    h.getRange("D" + PRIMERA + ":F" + fin).setNumberFormat("@");
    h.getRange("A" + PRIMERA + ":J" + fin).setValues(datos);
    h.getRange("K" + PRIMERA + ":K" + fin).setValues(todosLinks.map((x) => [x]));
    h.getRange("A" + PRIMERA + ":A" + fin).setNumberFormat("m/d h:mm AM/PM");
    h.getRange("B" + PRIMERA + ":B" + fin).setNumberFormat("m/d/yyyy");
    for (let i = 0; i < todas.length; i++) {
      const r = PRIMERA + i;
      const st = String(todas[i][6]);
      const kind = kindDe(st) || "exists";
      const g = h.getRange("G" + r);
      g.getFormat().getFill().setColor(ST_FILL[kind]);
      g.getFormat().getFont().setColor(ST_FONT[kind]);
      g.getFormat().getFont().setBold(true);
      const lk = todosLinks[i];
      const o = h.getRange("I" + r);
      if (lk && lk.length < 250) {
        o.setFormula("=HYPERLINK(\"" + lk.replace(/"/g, "") + "\",\"Open\")");
        o.getFormat().getFont().setColor("#0563C1");
      } else {
        o.setValue("—");
        o.getFormat().getFont().setColor("#A6A6A6");
      }
      h.getRange("J" + r).getFormat().getFill().setColor("#DDEBF7");
    }
  }
  h.getRange("H4").setValue(a.now);
  return "ok " + marcadas + "/" + a.marks.length + " · " + todas.length + " lines";
}

// [A..J] + el link (K, oculto) de cada linea que ya esta en la pestana
function leerLineas(h: ExcelScript.Worksheet): (string | number | boolean)[][] {
  const v = h.getRange("A" + PRIMERA + ":K" + (PRIMERA + MAX_LINEAS - 1)).getValues();
  const out: (string | number | boolean)[][] = [];
  for (const x of v) {
    if (vacio(x[6] as string)) {
      continue;
    }
    out.push(x);
  }
  return out;
}

function armarHoja(h: ExcelScript.Worksheet) {
  h.getRange("A:M").getFormat().getFont().setName("Arial");
  h.getRange("A:M").getFormat().getFont().setSize(10);
  h.setTabColor("#2F6B5A");
  const t = h.getRange("A1");
  t.setValue("COA Status");
  t.getFormat().getFont().setSize(16);
  t.getFormat().getFont().setBold(true);
  const sub = h.getRange("A2");
  sub.setValue("SAFETY writes here every time the COA Excel changes. Newest on top. It starts clean every Monday " +
    "(✕ and ⏸ lines with no initials stay). Columns A–I are SAFETY's; type your initials in \"Checked by\".");
  sub.getFormat().getFont().setSize(9);
  sub.getFormat().getFont().setItalic(true);
  sub.getFormat().getFont().setColor("#595959");
  const fin = PRIMERA + MAX_LINEAS;
  const A = "$A$" + PRIMERA + ":$A$" + fin;
  const G = "$G$" + PRIMERA + ":$G$" + fin;
  const J = "$J$" + PRIMERA + ":$J$" + fin;
  const semana = "\">=\"&(TODAY()-WEEKDAY(TODAY(),3))";
  const cuenta = (desde: string, st: string) => "=COUNTIFS(" + A + "," + desde + "," + G + ",\"" + st + "\")";
  h.getRange("A3:G5").setValues([
    ["This week", cuenta(semana, ST_TXT.ok), "ready", cuenta(semana, ST_TXT.no), "not made",
      cuenta(semana, ST_TXT.range), "pending"],
    ["Today", cuenta("\">=\"&TODAY()", ST_TXT.ok), "ready", cuenta("\">=\"&TODAY()", ST_TXT.no), "not made",
      cuenta("\">=\"&TODAY()", ST_TXT.range), "pending"],
    ["To check", "=COUNTIFS(" + G + ",\"" + ST_TXT.no + "\"," + J + ",\"\")+COUNTIFS(" + G + ",\"" + ST_TXT.range +
      "\"," + J + ",\"\")", "✕ / ⏸ lines with no initials in \"Checked by\"", "", "", "", ""],
  ]);
  h.getRange("A3:A5").getFormat().getFont().setBold(true);
  const pinta = (c: string, fill: string, font: string) => {
    const x = h.getRange(c);
    x.getFormat().getFill().setColor(fill);
    x.getFormat().getFont().setColor(font);
    x.getFormat().getFont().setBold(true);
    x.getFormat().getFont().setSize(12);
    x.getFormat().setHorizontalAlignment(ExcelScript.HorizontalAlignment.center);
  };
  pinta("B3:B4", "#E2EFDA", "#375623");
  pinta("D3:D4", "#FCE4E4", "#C00000");
  pinta("F3:F4", ST_FILL.range, ST_FONT.range);
  pinta("B5", "#FFF2CC", "#7F6000");
  h.getRange("C3:C5").getFormat().getFont().setColor("#404040");
  h.getRange("E3:E4").getFormat().getFont().setColor("#404040");
  h.getRange("G3:G4").getFormat().getFont().setColor("#404040");
  // la hora de la ultima revision va en H4 (ancha), con el texto en el formato
  const lc = h.getRange("H4");
  lc.setNumberFormat("\"Last check: \"m/d/yyyy h:mm AM/PM");
  lc.getFormat().setHorizontalAlignment(ExcelScript.HorizontalAlignment.right);
  lc.getFormat().getFont().setColor("#595959");
  lc.getFormat().getFont().setSize(9);
  const heads = h.getRange("A6:J6");
  heads.setValues([["When", "Sample date", "#", "Customer ID", "Product #", "LOT", "Status", "COA file / reason", "Open", "Checked by"]]);
  heads.getFormat().getFont().setBold(true);
  heads.getFormat().getFill().setColor("#EDEDED");
  heads.getFormat().setHorizontalAlignment(ExcelScript.HorizontalAlignment.center);
  heads.getFormat().setWrapText(true);
  h.getRange("J6").getFormat().getFill().setColor("#DDEBF7");
  h.getRange("C:C").getFormat().setHorizontalAlignment(ExcelScript.HorizontalAlignment.center);
  h.getRange("E:G").getFormat().setHorizontalAlignment(ExcelScript.HorizontalAlignment.center);
  h.getRange("I:J").getFormat().setHorizontalAlignment(ExcelScript.HorizontalAlignment.center);
  // el texto de C5 es largo: a la izquierda (despues de centrar la columna) para
  // que se vea entero sobre D5:G5, que quedan vacias
  h.getRange("C5").getFormat().setHorizontalAlignment(ExcelScript.HorizontalAlignment.left);
  h.getRange("H:H").getFormat().setWrapText(true);
  const anchos = [110, 80, 34, 80, 66, 52, 100, 330, 46, 72];
  for (let i = 0; i < anchos.length; i++) {
    h.getRange(letra(i + 1) + ":" + letra(i + 1)).getFormat().setColumnWidth(anchos[i]);
  }
  // K = el link de cada linea (para rehacer la lista); la marca de la semana en K1
  h.getRange("K:K").setColumnHidden(true);
  // Una linea "Not made" / "Pending" que nadie ha revisado: toda en su color
  for (const k of ["no", "range"]) {
    const cf = h.getRange("A" + PRIMERA + ":H" + fin).addConditionalFormat(ExcelScript.ConditionalFormatType.custom);
    cf.getCustom().getRule().setFormula("=AND($G" + PRIMERA + "=\"" + ST_TXT[k] + "\",$J" + PRIMERA + "=\"\")");
    cf.getCustom().getFormat().getFont().setColor(ST_FONT[k]);
  }
  // Leyenda
  h.getRange("L6").setValue("What each status means");
  h.getRange("L6").getFormat().getFont().setBold(true);
  h.getRange("L7:M12").setValues([
    [ST_TXT.ok, "The COA is in BEAUTIFICATION, filled. The Quality Manager checks it and signs."],
    [ST_TXT.no, "SAFETY could not make it. The reason says what to fix; after the fix SAFETY tries again by itself."],
    [ST_TXT.range, "Moisture, Fat or pH is out of the product's range in Nexora. SAFETY did not make the COA. " +
      "If the value is fixed in this table, SAFETY checks it again by itself; if QA approves it, make the COA by hand."],
    [ST_TXT.exists, "A COA with that name already exists. SAFETY never writes over a file."],
    ["Only rows with Customer + Order # + PO# + Yeast + Mold are sent. No PO# yet = no COA. STOCK rows are never sent.", ""],
    ["\"Checked by\" is yours: SAFETY never writes in it.", ""],
  ]);
  const ks = ["ok", "no", "range", "exists"];
  ks.forEach((k, i) => pinta("L" + (7 + i), ST_FILL[k], ST_FONT[k]));
  h.getRange("L7:L10").getFormat().getFont().setSize(10);
  h.getRange("M7:M10").getFormat().setWrapText(true);
  h.getRange("L11:L12").getFormat().getFont().setItalic(true);
  h.getRange("L11:L12").getFormat().getFont().setSize(9);
  h.getRange("L:L").getFormat().setColumnWidth(100);
  h.getRange("M:M").getFormat().setColumnWidth(300);
  h.getFreezePanes().freezeRows(6);
}

function letra(n: number): string {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
