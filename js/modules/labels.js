// ===== SAMPLE LABELS: LA ETIQUETA DE LA CAJA DE MUESTRAS AL CLIENTE =====
// Pedido del usuario (7 dic 2026): de cada producto nuestro se manda una
// muestra al cliente, y la caja lleva muchas. La etiqueta se hacia a mano en
// una hoja. Aqui se escriben (o escanean) los numeros de producto y sale UNA
// etiqueta en hoja carta, con el logo de Caputo y la lista: producto,
// descripcion, LOT, Order y PO.
//
// Solo imprime: no guarda registros. El LOT, el Order y el PO salen de la
// ultima muestra de ese producto en Sample Analysis. Se pueden corregir en la
// fila; lo corregido a mano ya no se toca. La lista se queda en el equipo
// hasta tocar Clear (nada escrito se pierde).
//
// 21 dic 2026 (pedido del usuario): salian Orders y POs viejos. Ahora basta el
// numero de producto: todo sale de su ULTIMA muestra en Sample Analysis (el dia
// mas reciente en que se capturo ese producto), con el LOT, el Order y el PO
// de esa muestra. Ya no se mira COA Orders ni la fecha de arriba, que solo es
// la que se imprime en la etiqueta. Si esa muestra no trae Order o PO, la
// casilla queda en ambar para escribirlo: nunca se toma uno de antes. Lo que se
// escribe a mano en la fila manda.

var lbFilas = [];            // {num, name, lot, order, po, from, man:{campo:1}}

function lbNum(v){ return (typeof normNumber === 'function') ? normNumber(v) : String(v || '').trim().toUpperCase(); }
function lbDia(){ var d = document.getElementById('lb-date'); return (d && d.value) || localDateStr(); }
function lbTiene(v){ return v != null && String(v).trim() !== ''; }

function initLabels(){
  if(typeof renderProductOptions === 'function') renderProductOptions('lb-product-list');
  var b = nxBorradorLeer('labels');
  if(b && b.v && Array.isArray(b.v.filas)) lbFilas = b.v.filas;
  // la fecha de la etiqueta es la de hoy (antes se quedaba la de la lista vieja)
  var d = document.getElementById('lb-date');
  if(d) d.value = localDateStr();
  // lo que se haya capturado despues de armar la lista: entra la muestra nueva
  lbRefrescar();
}

function lbGuardar(){
  if(lbFilas.length) nxBorradorPoner('labels', {v:{filas:lbFilas, fecha:lbDia()}});
  else nxBorradorQuitar('labels');
}

// Las muestras de la ULTIMA fecha en que ese producto entro a Sample Analysis
// (de lo que hay en el equipo: los ultimos 30 dias y el historial que se haya
// abierto). Una por LOT; entre varias del mismo LOT, la que trae Order y PO y,
// si no, la de numero mas alto.
function lbMuestras(num){
  var hoy = localDateStr();
  var lista = (typeof getAnalyses === 'function' ? getAnalyses() : []).filter(function(a){
    var d = String(a.date || '').slice(0, 10);
    return a.stockOf == null && lbNum(a.product) === num && /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= hoy;
  });
  if(!lista.length) return [];
  var ultimo = lista.reduce(function(m, a){ var d = String(a.date).slice(0, 10); return d > m ? d : m; }, '');
  var porLot = {}, orden = [];
  lista.filter(function(a){ return String(a.date).slice(0, 10) === ultimo; })
    .sort(function(a, b){ return (+a.seq || 0) - (+b.seq || 0); })
    .forEach(function(a){
      var lot = String((typeof analysisLot === 'function' ? analysisLot(a) : a.lot) || '').trim();
      var m = {lot:lot, order:String(a.order || '').trim(), po:String(a.po || '').trim(), from:ultimo, cheese:a.cheese || ''};
      var puntos = function(x){ return (x.order ? 1 : 0) + (x.po ? 1 : 0); };
      if(!(lot in porLot)){ porLot[lot] = m; orden.push(lot); return; }
      if(puntos(m) >= puntos(porLot[lot])) porLot[lot] = m;   // la mas nueva con mas datos
    });
  return orden.map(function(l){ return porLot[l]; });
}

// Las filas de un producto: una por muestra (sin muestra, una vacia)
function lbFilasDe(num, nombre, ms){
  if(!ms.length) ms = [{lot:'', order:'', po:'', from:''}];
  return ms.map(function(m){
    return {num:num, name:nombre, lot:m.lot, order:m.order, po:m.po, from:m.from, man:{}};
  });
}

// Agrega lo escrito: uno o varios numeros separados por espacio, coma o renglon
function lbAgregar(){
  var inp = document.getElementById('lb-prod');
  if(!inp) return;
  var nums = String(inp.value || '').split(/[\s,;]+/).map(lbNum).filter(Boolean);
  if(!nums.length){ toast('Type a product #'); inp.focus(); return; }
  var avisos = [];
  nums.forEach(function(num){
    var p = (typeof findProduct === 'function') ? findProduct(num) : null;
    if(p && p.number) num = lbNum(p.number);          // un codigo de barras se vuelve su producto
    if(lbFilas.some(function(f){ return f.num === num; })){ avisos.push(num + ' is already on the label'); return; }
    var ms = lbMuestras(num);
    if(!p && !ms.length){ avisos.push('No product ' + num); return; }
    var nombre = (p && p.name) || (ms[0] && ms[0].cheese) || '';
    if(!ms.length) avisos.push(num + ': no sample in Sample Analysis in the last 30 days, type its LOT');
    else if(ms.some(function(m){ return !m.order || !m.po; })) avisos.push(num + ': its last sample has no Order or PO, type it');
    lbFilasDe(num, nombre, ms).forEach(function(f){ lbFilas.push(f); });
  });
  inp.value = '';
  inp.focus();
  lbGuardar();
  renderLabels();
  if(avisos.length) toast(avisos.join(' · '));
}

// Vuelve a buscar la ultima muestra de cada producto de la lista. Las filas
// corregidas a mano se quedan como estan.
function lbRefrescar(){
  var nuevas = [], hechos = {};
  lbFilas.forEach(function(f){
    var tocada = Object.keys(f.man || {}).length;
    if(tocada){ nuevas.push(f); hechos[f.num] = 1; return; }
    if(hechos[f.num]) return;
    hechos[f.num] = 1;
    var ms = lbMuestras(f.num);
    // sin muestra en el equipo (p. ej. mas vieja que 30 dias): la fila se queda
    if(!ms.length && f.from){ nuevas.push(f); return; }
    lbFilasDe(f.num, f.name, ms).forEach(function(x){ nuevas.push(x); });
  });
  lbFilas = nuevas;
  lbGuardar();
  renderLabels();
}

// La fecha de arriba solo es la que sale en la etiqueta
function lbFecha(){ lbGuardar(); }

function lbCampo(i, campo, v){
  var f = lbFilas[i];
  if(!f) return;
  f[campo] = String(v || '').trim();
  f.man = f.man || {};
  f.man[campo] = 1;
  lbGuardar();
}

function lbQuitar(i){
  lbFilas.splice(i, 1);
  lbGuardar();
  renderLabels();
}

function lbVaciar(){
  if(!lbFilas.length) return;
  if(!confirm('Start a new label? The ' + lbFilas.length + ' product' + (lbFilas.length === 1 ? '' : 's') + ' on this one are removed.')) return;
  lbFilas = [];
  lbGuardar();
  renderLabels();
}

function lbKpis(){
  var btn = document.getElementById('lb-print');
  if(btn) btn.disabled = !lbFilas.length;
  var kp = document.getElementById('lb-kpis');
  if(!kp) return;
  var sinLot = lbFilas.filter(function(f){ return !f.lot; }).length;
  var sinOrden = lbFilas.filter(function(f){ return !f.order || !f.po; }).length;
  kp.innerHTML = kpiCard(lbFilas.length, lbFilas.length === 1 ? 'sample on the label' : 'samples on the label', {icono:'tag'}) +
    kpiCard(sinLot, 'without LOT', {tono:sinLot ? 'warn' : '', icono:'alert'}) +
    kpiCard(sinOrden, 'without Order or PO', {tono:sinOrden ? 'warn' : '', icono:'alert'});
  renderIcons(kp);
}

// Al escribir en una casilla: se guarda, y el LOT vacio se pinta de ambar
function lbPoDeOrden(order, num){
  var k = String(order || '').trim().toUpperCase();
  var ms = (typeof getAnalyses === 'function' ? getAnalyses() : []).filter(function(a){
    return lbNum(a.product) === lbNum(num) && String(a.order || '').trim().toUpperCase() === k && lbTiene(a.po);
  }).sort(function(a, b){ return String(b.date || '').localeCompare(String(a.date || '')) || ((+b.seq || 0) - (+a.seq || 0)); });
  if(ms.length) return {po:String(ms[0].po).trim()};
  return (typeof orderByNumber === 'function') ? orderByNumber(order, num) : null;
}
function lbTecleo(el, i, campo){
  lbCampo(i, campo, el.value);
  if(campo === 'lot' || campo === 'order' || campo === 'po'){ el.classList.toggle('or-check', !el.value.trim()); lbKpis(); }
  // Un Order escrito a mano trae su PO (el de la muestra mas nueva de ese
  // producto con ese Order; si no hay, el de COA Orders), salvo que el PO
  // tambien se haya escrito a mano
  if(campo === 'order'){
    var f = lbFilas[i];
    var o = (f && el.value.trim()) ? lbPoDeOrden(el.value, f.num) : null;
    if(o && o.po && !(f.man || {}).po){
      f.po = String(o.po);
      var tr = el.closest('tr'), po = tr && tr.querySelector('input[data-c="po"]');
      if(po){ po.value = f.po; po.classList.remove('or-check'); }
      lbGuardar();
      lbKpis();
    }
  }
}

function renderLabels(){
  var host = document.getElementById('lb-sheet');
  if(!host) return;
  lbKpis();
  if(!lbFilas.length){
    host.innerHTML = '<div class="sheet-empty">Type or scan the product # of each sample in the box and press Enter. '+
      'You can type several at once, separated by spaces.</div>';
    return;
  }
  var celda = function(i, campo, v, extra, mas){
    return '<td><input class="cell' + (extra || '') + '" data-c="' + campo + '" value="' + esc(v || '') + '" autocomplete="off"' +
      (mas || '') + ' oninput="lbTecleo(this,' + i + ',\'' + campo + '\')"></td>';
  };
  host.innerHTML =
    '<div class="sheet-wrap"><table class="sheet"><thead><tr>'+
      '<th class="rn">#</th><th>Product #</th><th class="wide">Description</th><th>LOT</th><th>Order</th><th>PO</th>'+
      '<th>Sample</th><th></th>'+
    '</tr></thead><tbody>'+
    lbFilas.map(function(f, i){
      return '<tr>'+
        '<td class="rn">' + (i + 1) + '</td>'+
        '<td class="mono"><b>' + esc(f.num) + '</b></td>'+
        celda(i, 'name', f.name, ' lb-desc') +
        celda(i, 'lot', f.lot, f.lot ? '' : ' or-check') +
        celda(i, 'order', f.order, f.order ? '' : ' or-check') +
        celda(i, 'po', f.po, f.po ? '' : ' or-check') +
        '<td class="soft" title="' + (f.from ? 'The last day this product was entered in Sample Analysis' : 'No sample in Sample Analysis') + '">'+
          (f.from ? esc(fmtDate(f.from)) : '—') + '</td>'+
        '<td><button type="button" class="btn-ico" onclick="lbQuitar(' + i + ')" title="Take it off the label" '+
          'aria-label="Take ' + esc(f.num) + ' off the label"><span data-icon="close"></span></button></td>'+
      '</tr>';
    }).join('')+
    '</tbody></table></div>';
  renderIcons(host);
}

// ---- La etiqueta: hoja carta vertical con el logo de Caputo ----
function lbPdf(){
  if(typeof _pdfScript !== 'function'){ toast('PDF is not available'); return Promise.resolve(); }
  var filas = lbFilas.slice(), dia = lbDia();
  var listo = _pdfScript(PDF_FORMS_JSPDF, function(){ return !!(window.jspdf && window.jspdf.jsPDF); });
  var logoP = (typeof opsLogoPng === 'function') ? opsLogoPng() : Promise.resolve(null);
  return Promise.all([listo, logoP]).then(function(res){
    var logo = res[1];
    var doc = new window.jspdf.jsPDF({orientation:'portrait', unit:'mm', format:'letter'});
    var W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 14;
    var fecha = (typeof pdfFecha === 'function') ? pdfFecha(dia) : dia;
    var total = filas.length;
    // La letra segun cuantas muestras van: pocas se leen de lejos
    var FS = total <= 12 ? 13 : total <= 20 ? 11.5 : total <= 30 ? 10 : 9;
    var LH = FS * 0.3528 * 1.25, PAD = 2.2;
    var cols = [
      {h:'Product #', w:22, k:'num', b:true},
      {h:'Description', w:0, k:'name'},
      {h:'LOT', w:20, k:'lot', b:true},
      {h:'Order', w:22, k:'order'},
      {h:'PO', w:22, k:'po'}
    ];
    // Cada columna toma el ancho de lo que lleva (un # o un LOT no se parte);
    // la descripcion se queda con el resto y, si no cabe, va en dos renglones
    doc.setFontSize(FS);
    var UTIL = W - 2 * M, MIN_DESC = 60, fijo = 0;
    cols.forEach(function(c){
      if(c.k === 'name') return;
      doc.setFont('helvetica', 'bold');
      var m = doc.getTextWidth(c.h);
      doc.setFont('helvetica', c.b ? 'bold' : 'normal');
      filas.forEach(function(f){ m = Math.max(m, doc.getTextWidth(String(f[c.k] || ''))); });
      c.w = Math.max(c.w, m + 2 * PAD + 0.6);
      fijo += c.w;
    });
    if(UTIL - fijo < MIN_DESC){
      var k = (UTIL - MIN_DESC) / fijo;
      cols.forEach(function(c){ if(c.k !== 'name') c.w *= k; });
      fijo = UTIL - MIN_DESC;
    }
    cols[1].w = UTIL - fijo;
    var y = 0, pagina = 1;

    var cabecera = function(){
      var LOGO_H = 24, tx = W - M;
      if(logo) doc.addImage(logo.data, 'PNG', M, M - 2, LOGO_H * logo.ratio, LOGO_H);
      doc.setTextColor(0); doc.setFont('helvetica', 'bold'); doc.setFontSize(26);
      doc.text('SAMPLES', tx, M + 7, {align:'right'});
      doc.setFont('helvetica', 'normal'); doc.setFontSize(12);
      doc.text('Date: ' + fecha, tx, M + 14, {align:'right'});
      doc.text(total + (total === 1 ? ' sample' : ' samples') + (pagina > 1 ? '  ·  page ' + pagina : ''), tx, M + 20, {align:'right'});
      doc.setDrawColor(0); doc.setLineWidth(0.6); doc.line(M, M + 26, W - M, M + 26);
      y = M + 32;
      // titulos de la tabla
      var x = M, hh = LH + 2 * PAD;
      doc.setFillColor(225); doc.rect(M, y, W - 2 * M, hh, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(FS);
      cols.forEach(function(c){ doc.text(c.h, x + PAD, y + PAD + LH * 0.8); x += c.w; });
      doc.setLineWidth(0.25); doc.setDrawColor(120);
      doc.rect(M, y, W - 2 * M, hh);
      y += hh;
    };
    cabecera();
    doc.setFont('helvetica', 'normal');
    filas.forEach(function(f){
      doc.setFontSize(FS);
      var lineas = cols.map(function(c){
        var t = String(f[c.k] || '');
        doc.setFont('helvetica', c.b ? 'bold' : 'normal');
        return t ? doc.splitTextToSize(t, c.w - 2 * PAD) : [''];
      });
      var n = lineas.reduce(function(m, l){ return Math.max(m, l.length); }, 1);
      var alto = n * LH + 2 * PAD;
      if(y + alto > H - M){ doc.addPage(); pagina++; cabecera(); doc.setFont('helvetica', 'normal'); doc.setFontSize(FS); }
      var x = M;
      cols.forEach(function(c, j){
        doc.setFont('helvetica', c.b ? 'bold' : 'normal');
        doc.text(lineas[j], x + PAD, y + PAD + LH * 0.8);
        x += c.w;
      });
      doc.setDrawColor(120); doc.setLineWidth(0.25);
      doc.rect(M, y, W - 2 * M, alto);
      x = M;
      cols.slice(0, -1).forEach(function(c){ x += c.w; doc.line(x, y, x, y + alto); });
      y += alto;
    });
    return doc;
  });
}

function lbImprimir(){
  if(!lbFilas.length){ toast('Add the products of the box first'); return; }
  var faltan = lbFilas.filter(function(f){ return !f.lot; }).length;
  if(faltan && !confirm(faltan + (faltan === 1 ? ' sample has' : ' samples have') + ' no LOT. Print anyway?')) return;
  var nombre = 'Samples_' + lbDia() + '.pdf';
  var n = lbFilas.length;
  toast('Building the label…');
  var hacer = function(){
    return lbPdf().then(function(doc){
      if(!doc) return;
      var blob = doc.output('blob');
      return (typeof _deliverFile === 'function' ? _deliverFile(blob, nombre) : Promise.resolve(doc.save(nombre)));
    });
  };
  var p = (typeof nxImprimir === 'function') ? nxImprimir(hacer) : hacer();
  return Promise.resolve(p).then(function(){
    if(typeof logActivity === 'function')
      logActivity('form', 'Sample label printed', n + (n === 1 ? ' sample' : ' samples') + ' · ' + lbDia(),
                  (typeof currentUser !== 'undefined' && currentUser) ? currentUser.name : '');
  }).catch(function(e){
    console.error('lbImprimir:', e);
    toast('Could not build the label: ' + e.message);
  });
}
