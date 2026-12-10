// SAFETY COA sync (Office Script del archivo "COA Sample Analysis 2025-2026.xlsx")
// Lo corre el flujo "SAFETY - Lab submission" (op coaSync) con lo que manda la
// funcion safetyCoaLogRun. Busca cada muestra por Date + ID (y el Product #):
// si la fila existe llena lo que falta, si no existe la agrega al final.
// Reglas (pedido del usuario, 9 dic 2026: no borrar informacion):
//   nunca deja una celda vacia, nunca toca una formula, nunca borra filas;
//   una celda con otro valor solo se cambia si ese valor lo puso SAFETY (prev).
// Se escribe a mano en el editor de Office Scripts: cada cambio aqui = pegarlo
// otra vez en el script del OneDrive del usuario.
interface Fila {
  key: string;
  date: number;
  seq: number;
  product: string;
  alt: number[];
  vals: { [col: string]: string | number };
  prev: { [col: string]: string | number };
}
interface Pedido {
  sheet: string;
  last: string;
  check: { [col: string]: string };
  soft: string[];
  dry: boolean;
  rows: Fila[];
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
  const keys = ws.getRange("A3:D" + last).getValues();
  const found: number[] = [];
  let top = last;
  for (const f of p.rows) {
    let r = buscar(keys, f.date, f.seq, f.product);
    if (r === 0 && f.alt.length === 2) {
      r = buscar(keys, f.alt[0], f.alt[1], f.product);
    }
    found.push(r);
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
      h.status = "conflict";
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
  return JSON.stringify({ ok: true, dry: p.dry, last: last, results: out });
}

function buscar(keys: (string | number | boolean)[][], d: number, s: number, prod: string): number {
  let libre = 0;
  let otro = 0;
  for (let i = keys.length - 1; i >= 0; i--) {
    const k = keys[i];
    if (serie(k[0]) !== d || numero(k[1]) !== s) {
      continue;
    }
    const dp = codigo(k[3]);
    if (dp === codigo(prod)) {
      return i + 3;
    }
    if (dp === "" && libre === 0) {
      libre = i + 3;
    }
    if (dp !== "" && otro === 0) {
      otro = -(i + 3);
    }
  }
  return libre !== 0 ? libre : otro;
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
