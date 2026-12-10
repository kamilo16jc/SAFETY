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
interface Pedido {
  sheet: string;
  last: string;
  check: { [col: string]: string };
  soft: string[];
  dry: boolean;
  rows: Fila[];
  fill?: string[];
  read?: Leer;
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
  if (p.read) {
    leidas = leer(ws, p.last, last, p.read.from, p.read.max);
  }
  return JSON.stringify({ ok: true, dry: p.dry, last: last, results: out, read: leidas });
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
