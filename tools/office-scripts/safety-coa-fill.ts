/*
  SAFETY COA fill — llena la COPIA de la forma COA de un cliente.
  La forma guardada es el COA anterior: este script cambia o BORRA los datos
  de la orden y los resultados viejos, para que nada viejo pase al COA nuevo.

  datos (JSON):
    mode    "probe" = solo lee y dice qué encontró (no escribe nada)
            "fill"  = escribe
    fields  { po, order, lot, mfg, exp, qty }   (vacío o ausente = se borra)
    results { moisture, fat, ph, yeast, mold }  (vacío o ausente = se borra)
    expect  { customerId }  CANDADO: si el Customer ID escrito en la forma no es este,
            no escribe nada (ok:false). El ID de Nexora es el que verifica el cliente.

  Reglas:
  - Los datos del cliente y del producto (nombre, ID, Part #, empaque, notas) NO se tocan.
  - Nunca toca una celda con fórmula (p. ej. expiración = fabricación + 30).
  - Los tests que no son de Nexora (Salmonella, Listeria…) quedan vacíos para el Quality Manager.
  - La firma ("verified by:") queda vacía.
*/

interface Datos {
  mode?: string;
  fields?: { [k: string]: string | number };
  results?: { [k: string]: string | number };
  expect?: { customerId?: string };
}
interface Cambio { what: string; cell: string; old: string; now: string; how: string }
interface Reporte {
  ok: boolean; mode: string; sheet: string; sheets: number;
  customer: { id: string; name: string; cell: string };
  fields: Cambio[]; tests: Cambio[]; sign: Cambio[]; warnings: string[];
}

type Celda = string | number | boolean;
interface Rot { r: number; c: number; key: string; label: string; vc: number }
interface Sec { r: number; met: number; res: number; tgt: number }

const CAMPOS: { key: string; re: RegExp }[] = [
  { key: 'po', re: /^customer\s*p\.?\s*o\b/ },
  { key: 'order', re: /^caputo\s*order/ },
  { key: 'lot', re: /^(product\s*)?(lot\s*(#|code|number|no\b)|julian\s*date)/ },
  { key: 'mfg', re: /manufactur/ },
  { key: 'exp', re: /\bexp(iration)?\b/ },
  { key: 'qty', re: /quantity/ },
];

// Solo estos tests los pone Nexora. Cualquier otro nombre = Quality Manager.
const TESTS: { key: string; re: RegExp }[] = [
  { key: 'moisture', re: /^moisture$/ },
  { key: 'fat', re: /^fat(\s*\((dry basis|db|fdb)\))?$/ },
  { key: 'ph', re: /^ph$/ },
  { key: 'yeast', re: /^yeasts?$/ },
  { key: 'mold', re: /^molds?$/ },
];

function txt(v: Celda): string {
  return v === null || v === undefined ? '' : String(v).trim();
}
function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').replace(/:$/, '').trim();
}
function esRotulo(s: string): boolean {
  return /:\s*$/.test(s) && s.length > 2 && !/^\d/.test(s);
}
function letra(c: number): string {
  let s = '';
  let n = c + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
function dir(r: number, c: number): string { return letra(c) + (r + 1); }
// Celda combinada que contiene (r, c): [fila1, col1, fila2, col2]. Sin combinar = la misma celda.
function area(ws: ExcelScript.Worksheet, r: number, c: number): number[] {
  const m = ws.getCell(r, c).getMergedAreas();
  if (!m) return [r, c, r, c];
  const a = m.getAreas()[0];
  if (!a) return [r, c, r, c];
  return [a.getRowIndex(), a.getColumnIndex(), a.getRowIndex() + a.getRowCount() - 1, a.getColumnIndex() + a.getColumnCount() - 1];
}

function main(workbook: ExcelScript.Workbook, datos: string): string {
  const d: Datos = JSON.parse(datos || '{}') as Datos;
  const mode = d.mode === 'fill' ? 'fill' : 'probe';
  const F: { [k: string]: string | number } = d.fields || {};
  const R: { [k: string]: string | number } = d.results || {};
  const rep: Reporte = { ok: false, mode: mode, sheet: '', sheets: 0, customer: { id: '', name: '', cell: '' }, fields: [], tests: [], sign: [], warnings: [] };

  // 1) La hoja de la forma: la que dice "Analytical Results" (visible primero).
  const hojas = workbook.getWorksheets();
  rep.sheets = hojas.length;
  let ws: ExcelScript.Worksheet | undefined = undefined;
  let V: Celda[][] = [];
  let FO: Celda[][] = [];
  let candidatas = 0;
  for (const h of hojas) {
    const usado = h.getUsedRange(true);
    if (!usado) continue;
    const ult = usado.getLastCell();
    const rg = h.getRangeByIndexes(0, 0, ult.getRowIndex() + 1, ult.getColumnIndex() + 1);
    const vals = rg.getValues() as Celda[][];
    const tiene = vals.some(fila => fila.some(x => /analytical results/i.test(txt(x))));
    if (!tiene) continue;
    candidatas++;
    const visible = String(h.getVisibility()) === 'Visible';
    if (!ws || (visible && String(ws.getVisibility()) !== 'Visible')) {
      ws = h; V = vals; FO = rg.getFormulas() as Celda[][];
    }
  }
  if (!ws) { rep.warnings.push('No sheet with "Analytical Results"'); return JSON.stringify(rep); }
  if (candidatas > 1) rep.warnings.push(candidatas + ' sheets look like a COA; used "' + ws.getName() + '"');
  rep.sheet = ws.getName();

  const filas = V.length;
  const ancho = filas ? V[0].length : 0;
  const escribir: { r: number; c: number; v: Celda }[] = [];
  const esFormula = (r: number, c: number) => txt(FO[r] ? FO[r][c] : '').startsWith('=');

  // Fila de "Analytical Results": la cabecera es lo que está arriba.
  let filaRes = filas;
  for (let r = 0; r < filas; r++) {
    if (V[r].some(x => /analytical results/i.test(txt(x)))) { filaRes = r; break; }
  }

  // 2) Cabecera: rótulos que terminan en ":" y su celda de valor.
  const rots: Rot[] = [];
  for (let r = 0; r < filaRes; r++) {
    for (let c = 0; c < ancho; c++) {
      const s = txt(V[r][c]);
      if (!esRotulo(s)) continue;
      const n = norm(s);
      const campo = CAMPOS.filter(x => x.re.test(n))[0];
      // datos del cliente: solo se leen (para el candado y el reporte)
      if (/^customer\s*(id|name)$/.test(n)) {
        let k2 = c + 1;
        while (k2 < ancho && !txt(V[r][k2])) k2++;
        const val = k2 < ancho && !esRotulo(txt(V[r][k2])) ? txt(V[r][k2]) : '';
        if (/id$/.test(n) && !rep.customer.cell) { rep.customer.id = val; rep.customer.cell = val ? dir(r, k2) : dir(r, c); }
        if (/name$/.test(n) && !rep.customer.name) rep.customer.name = val;
      }
      // valor = primera celda con algo a la derecha, antes del siguiente rótulo
      let vc = -1;
      for (let k = c + 1; k < ancho; k++) {
        const t = txt(V[r][k]);
        if (!t) continue;
        if (esRotulo(t)) break;
        vc = k; break;
      }
      rots.push({ r: r, c: c, key: campo ? campo.key : '', label: s, vc: vc });
    }
  }
  // Para los rótulos sin valor: la columna de valores de los otros rótulos de esa misma columna.
  const colValor: { [c: string]: { [vc: string]: number } } = {};
  for (const x of rots) {
    if (x.vc < 0) continue;
    const a = String(x.c); const b = String(x.vc);
    if (!colValor[a]) colValor[a] = {};
    colValor[a][b] = (colValor[a][b] || 0) + 1;
  }
  const vistos: { [k: string]: number } = {};
  for (const x of rots) {
    if (!x.key) continue;
    let vc = x.vc;
    let how = 'value';
    if (vc < 0) {
      // celda vacía: la que sigue al rótulo (si el rótulo está combinado), si no la columna de los otros valores
      let siguiente = ancho;
      for (let k = x.c + 1; k < ancho; k++) { if (esRotulo(txt(V[x.r][k]))) { siguiente = k; break; } }
      const ar = area(ws, x.r, x.c);
      if (ar[3] > x.c) {
        if (ar[3] + 1 < siguiente) { vc = ar[3] + 1; how = 'next'; }
      } else {
        const op = colValor[String(x.c)] || {};
        let mejor = -1; let n = 0;
        for (const k in op) { if (op[k] > n) { n = op[k]; mejor = Number(k); } }
        if (mejor > x.c && mejor < siguiente) { vc = mejor; how = 'column'; }
      }
      // si cae dentro de una celda combinada, se escribe en su esquina (nunca dentro del rótulo)
      if (vc >= 0) {
        const av = area(ws, x.r, vc);
        if (av[1] !== vc) vc = av[1] > ar[3] ? av[1] : -1;
      }
    }
    if (vc < 0) { rep.warnings.push('No cell for "' + x.label + '" (' + dir(x.r, x.c) + ')'); continue; }
    vistos[x.key] = (vistos[x.key] || 0) + 1;
    const viejo = txt(V[x.r][vc]);
    if (esFormula(x.r, vc)) {
      rep.fields.push({ what: x.key, cell: dir(x.r, vc), old: viejo, now: viejo, how: 'formula' });
      continue;
    }
    const nuevo = F[x.key] === undefined || F[x.key] === null ? '' : F[x.key];
    rep.fields.push({ what: x.key, cell: dir(x.r, vc), old: viejo, now: txt(nuevo), how: how });
    if (viejo !== txt(nuevo)) escribir.push({ r: x.r, c: vc, v: nuevo });
  }
  for (const k of ['po', 'order']) {
    if (!vistos[k]) rep.warnings.push('Field not found: ' + k);
  }
  if (!vistos['lot']) rep.warnings.push('No LOT field on this form');
  if (!vistos['mfg'] && !vistos['exp']) rep.warnings.push('No manufacture or expiration date on the form');
  for (const k in vistos) { if (vistos[k] > 1) rep.warnings.push('Field "' + k + '" appears ' + vistos[k] + ' times'); }

  // 3) Tests: filas de encabezado con "Method" y "Results".
  const secs: Sec[] = [];
  for (let r = filaRes; r < filas; r++) {
    let met = -1; let res = -1; let tgt = -1;
    for (let c = 0; c < ancho; c++) {
      const n = norm(txt(V[r][c]));
      if (n === 'method' || n === 'methods') met = c;
      else if (n === 'results' || n === 'result') res = c;
      else if (n === 'target' || n === 'targets' || n === 'specification' || n === 'spec') tgt = c;
    }
    if (met >= 0 && res >= 0) secs.push({ r: r, met: met, res: res, tgt: tgt });
  }
  if (!secs.length) rep.warnings.push('No test table (Method / Results) found');
  let filaFirma = filas;
  for (let r = filaRes; r < filas; r++) {
    if (V[r].some(x => /verified by/i.test(txt(x)))) { filaFirma = r; break; }
  }
  const usados: { [k: string]: number } = {};
  secs.forEach((s, i) => {
    const fin = Math.min(i + 1 < secs.length ? secs[i + 1].r : filas, filaFirma);
    for (let r = s.r + 1; r < fin; r++) {
      let nombre = '';
      for (let c = 0; c < s.met; c++) { const t = txt(V[r][c]); if (t) { nombre = t; break; } }
      if (!nombre) continue;
      const tieneMet = txt(V[r][s.met]) !== '';
      const tieneTgt = s.tgt >= 0 && txt(V[r][s.tgt]) !== '';
      const viejo = txt(V[r][s.res]);
      if (!tieneMet && !tieneTgt && !viejo) continue; // nota, no es test
      const n = norm(nombre);
      const t = TESTS.filter(x => x.re.test(n))[0];
      const key = t ? t.key : '';
      if (key) usados[key] = (usados[key] || 0) + 1;
      if (esFormula(r, s.res)) {
        rep.tests.push({ what: nombre, cell: dir(r, s.res), old: viejo, now: viejo, how: 'formula' });
        continue;
      }
      const nuevo = key && R[key] !== undefined && R[key] !== null ? R[key] : '';
      rep.tests.push({ what: nombre, cell: dir(r, s.res), old: viejo, now: txt(nuevo), how: key ? 'nexora' : 'manager' });
      if (viejo !== txt(nuevo)) escribir.push({ r: r, c: s.res, v: nuevo });
    }
  });
  for (const k in usados) { if (usados[k] > 1) rep.warnings.push('Test "' + k + '" appears ' + usados[k] + ' times'); }

  // 4) Firma: lo que quedó escrito después de "verified by:" se borra.
  if (filaFirma < filas) {
    const r = filaFirma;
    let c0 = -1;
    for (let c = 0; c < ancho; c++) { if (/verified by/i.test(txt(V[r][c]))) { c0 = c; break; } }
    for (let c = c0 + 1; c < ancho; c++) {
      const t = txt(V[r][c]);
      if (!t || esFormula(r, c)) continue;
      rep.sign.push({ what: 'verified by', cell: dir(r, c), old: t, now: '', how: 'manager' });
      escribir.push({ r: r, c: c, v: '' });
    }
  }

  // Candado del cliente: el ID de la forma tiene que ser el de Nexora.
  const esperado = d.expect && d.expect.customerId ? String(d.expect.customerId) : '';
  const limpio = (s: string) => s.toUpperCase().replace(/[^A-Z0-9&]/g, '');
  if (esperado && limpio(rep.customer.id) !== limpio(esperado)) {
    rep.warnings.push('Customer ID on the form is "' + rep.customer.id + '", Nexora says "' + esperado + '": nothing written');
    return JSON.stringify(rep);
  }
  if (mode === 'fill' && !esperado) {
    rep.warnings.push('No customer ID to check: nothing written');
    return JSON.stringify(rep);
  }

  if (mode === 'fill') {
    for (const w of escribir) ws.getCell(w.r, w.c).setValue(w.v);
  }
  rep.ok = true;
  return JSON.stringify(rep);
}
