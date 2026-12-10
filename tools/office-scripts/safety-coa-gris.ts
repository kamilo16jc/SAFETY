// SAFETY COA gris (Office Script del archivo "COA Sample Analysis 2025-2026.xlsx")
// Pone en la hoja ABIERTA (COA2026, y en 2027 la COA2027) un formato condicional:
// Customer (C), Order # (G) y PO# (H) vacias se pintan de gris cuando la fila
// ya tiene "Tested by" (O), igual que el equipo pinta a mano (pedido del usuario,
// 10 dic 2026; la 1a version usaba "Read by" y se cambia sola a esta).
// Solo color: no escribe nada en las celdas ni quita el gris pintado a mano.
// Correrlo otra vez no duplica la regla.
// Se escribe a mano en el editor de Office Scripts del OneDrive del usuario.
function main(workbook: ExcelScript.Workbook) {
const ws = workbook.getActiveWorksheet();
const head = ws.getRange("A2:Y2").getValues()[0].map((v) => String(v).replace(/\s+/g, "").toLowerCase());
if (head[2].indexOf("customer") !== 0 || head[6].indexOf("order") !== 0 || head[7].indexOf("po") !== 0 || head[14].indexOf("tested") !== 0) {
console.log("No es una hoja COA (encabezados: " + head.join(" | ") + "). No se hizo nada.");
return;
}
const used = ws.getRange("A:Y").getUsedRange(true);
const last = used ? used.getRowIndex() + used.getRowCount() : 2;
const gris = grisDelEquipo(ws, last);
let quitadas = 0;
quitadas += quitarViejas(ws.getRange("C:C"));
quitadas += quitarViejas(ws.getRange("G:H"));
let puestas = 0;
puestas += regla(ws.getRange("C:C"), '=AND($O1<>"",C1="")', gris);
puestas += regla(ws.getRange("G:H"), '=AND($O1<>"",G1="")', gris);
let celdas = 0;
if (last >= 3) {
const v = ws.getRange("A3:O" + last).getValues();
for (const f of v) {
if (vacio(f[14])) {
continue;
}
for (const k of [2, 6, 7]) {
if (vacio(f[k])) {
celdas++;
}
}
}
}
console.log("Hoja " + ws.getName() + ": reglas viejas quitadas " + quitadas + ", reglas nuevas " + puestas + ", gris " + gris + ", celdas grises hoy " + celdas + ".");
}
function limpio(f: string): string {
return f.replace(/\s+/g, "").toUpperCase().replace(/^=Y\(/, "=AND(");
}
function quitarViejas(rg: ExcelScript.Range): number {
let n = 0;
for (const cf of rg.getConditionalFormats()) {
if (cf.getType() !== ExcelScript.ConditionalFormatType.custom) {
continue;
}
const cu = cf.getCustom();
if (!cu) {
continue;
}
const f = limpio(cu.getRule().getFormula());
if (f.indexOf('$V1<>""') > 0 && (f.indexOf('C1=""') > 0 || f.indexOf('G1=""') > 0)) {
cf.delete();
n++;
}
}
return n;
}
function regla(rg: ExcelScript.Range, formula: string, gris: string): number {
for (const cf of rg.getConditionalFormats()) {
const viejo = cf.getType() === ExcelScript.ConditionalFormatType.custom ? cf.getCustom() : undefined;
if (viejo && limpio(viejo.getRule().getFormula()) === limpio(formula)) {
return 0;
}
}
const cu = rg.addConditionalFormat(ExcelScript.ConditionalFormatType.custom).getCustom();
if (!cu) {
return 0;
}
cu.getRule().setFormula(formula);
cu.getFormat().getFill().setColor(gris);
return 1;
}
function grisDelEquipo(ws: ExcelScript.Worksheet, last: number): string {
if (last < 3) {
return "#D9D9D9";
}
const desde = Math.max(3, last - 300);
const h = ws.getRange("H" + desde + ":H" + last).getValues();
for (let i = h.length - 1; i >= 0; i--) {
if (!vacio(h[i][0])) {
continue;
}
const c = ws.getRange("H" + (desde + i)).getFormat().getFill().getColor();
if (c && c.toUpperCase() !== "#FFFFFF") {
return c;
}
}
return "#D9D9D9";
}
function vacio(v: string | number | boolean): boolean {
return v === null || v === undefined || String(v).trim() === "";
}
