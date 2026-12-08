// ===== SAMPLE LABELS: LA ETIQUETA DE LA CAJA DE MUESTRAS AL CLIENTE =====
// Pedido del usuario (7 dic 2026): de cada producto nuestro se manda una
// muestra al cliente, y la caja lleva muchas. La etiqueta se hacia a mano en
// una hoja. Aqui se escriben (o escanean) los numeros de producto y sale UNA
// etiqueta en hoja carta, con el logo de Caputo y la lista: producto,
// descripcion, LOT, Order y PO.
//
// Solo imprime: no guarda registros. El LOT, el Order y el PO salen de la
// muestra de ese producto en Sample Analysis (la de la fecha elegida o, si ese
// dia no hubo, la mas reciente antes). Se pueden corregir en la fila; lo que se
// corrige a mano ya no se toca al cambiar la fecha. La lista se queda en el
// equipo hasta tocar Clear (nada escrito se pierde).
//
// 7 dic 2026 (pedido del usuario): el Order y el PO salen SIEMPRE de la ultima
// orden de COA Orders que lleva ese producto (la que se subio al ultimo), nunca
// de una vieja. Solo se leen, no se escribe nada. Si el producto nunca estuvo
// en COA Orders, quedan los de su muestra en Sample Analysis. Lo que se escribe
// a mano en la fila manda.

var lbFilas = [];            // {num, name, lot, order, po, mOrder, mPo, from, man:{campo:1}}
var LB_DIAS_ATRAS = 30;      // una muestra mas vieja que esto no es la de la caja

function lbNum(v){ return (typeof normNumber === 'function') ? normNumber(v) : String(v || '').trim().toUpperCase(); }
function lbDia(){ var d = document.getElementById('lb-date'); return (d && d.value) || localDateStr(); }

function initLabels(){
  if(typeof renderProductOptions === 'function') renderProductOptions('lb-product-list');
  var b = nxBorradorLeer('labels');
  var d = document.getElementById('lb-date');
  if(b && b.v && Array.isArray(b.v.filas)){
    lbFilas = b.v.filas;
    if(d) d.value = b.v.fecha || localDateStr();
  } else if(d && !d.value) d.value = localDateStr();
  // una orden subida a COA Orders despues de armar la lista: entra la nueva
  lbFilas.forEach(lbPonerOrden);
  lbGuardar();
  renderLabels();
}

function lbGuardar(){
  if(lbFilas.length) nxBorradorPoner('labels', {v:{filas:lbFilas, fecha:lbDia()}});
  else nxBorradorQuitar('labels');
}

// ---- Order y PO: la ultima orden de COA Orders con ese producto ----
// La ultima = la que se subio al ultimo (createdAt); empate: el id mas nuevo
function lbUltimaOrden(num){
  if(typeof getOrders !== 'function') return null;
  num = lbNum(num);
  var l = getOrders().filter(function(o){
    return (o.products || []).map(lbNum).indexOf(num) >= 0 && (String(o.order || '').trim() || String(o.po || '').trim());
  });
  l.sort(function(a, b){
    return String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || ((Number(b.id) || 0) - (Number(a.id) || 0));
  });
  return l[0] || null;
}
// El Order y el PO de la fila: los de la ultima orden; sin orden, los de su
// muestra. Lo escrito a mano en la fila no se toca.
function lbPonerOrden(f){
  var man = f.man || {};
  var o = lbUltimaOrden(f.num);
  // (una lista armada con la version anterior no trae mOrder/mPo: los suyos)
  var mOrder = ('mOrder' in f) ? f.mOrder : f.order, mPo = ('mPo' in f) ? f.mPo : f.po;
  var order = o ? String(o.order || '').trim() : String(mOrder || '').trim();
  var po    = o ? String(o.po || '').trim()    : String(mPo || '').trim();
  if(!man.order) f.order = order;
  if(!man.po) f.po = po;
  delete f.varias;
  return f;
}

// Las muestras de ese producto: las de la fecha o, si no hubo, las del ultimo
// dia antes (hasta LB_DIAS_ATRAS). Una por LOT distinto.
function lbMuestras(num, dia){
  var min = new Date(dia + 'T12:00:00');
  min.setDate(min.getDate() - LB_DIAS_ATRAS);
  var desde = min.getFullYear() + '-' + String(min.getMonth() + 1).padStart(2, '0') + '-' + String(min.getDate()).padStart(2, '0');
  var lista = (typeof getAnalyses === 'function' ? getAnalyses() : []).filter(function(a){
    var d = String(a.date || '').slice(0, 10);
    return a.stockOf == null && lbNum(a.product) === num && d <= dia && d >= desde;
  });
  if(!lista.length) return [];
  var ultimo = lista.reduce(function(m, a){ var d = String(a.date).slice(0, 10); return d > m ? d : m; }, '');
  var visto = {}, out = [];
  lista.filter(function(a){ return String(a.date).slice(0, 10) === ultimo; })
    .sort(function(a, b){ return (+a.seq || 0) - (+b.seq || 0); })
    .forEach(function(a){
      var lot = (typeof analysisLot === 'function' ? analysisLot(a) : a.lot) || '';
      if(visto[lot]) return;
      visto[lot] = 1;
      out.push({lot:lot, mOrder:a.order || '', mPo:a.po || '', from:ultimo, cheese:a.cheese || ''});
    });
  return out;
}

// Las filas de un producto: una por muestra (sin muestra, una), cada una con
// el Order y el PO de la ultima orden de COA Orders
function lbFilasDe(num, nombre, ms){
  if(!ms.length) ms = [{lot:'', mOrder:'', mPo:'', from:''}];
  return ms.map(function(m){
    return lbPonerOrden({num:num, name:nombre, lot:m.lot, mOrder:m.mOrder, mPo:m.mPo, from:m.from, man:{}});
  });
}

// Agrega lo escrito: uno o varios numeros separados por espacio, coma o renglon
function lbAgregar(){
  var inp = document.getElementById('lb-prod');
  if(!inp) return;
  var nums = String(inp.value || '').split(/[\s,;]+/).map(lbNum).filter(Boolean);
  if(!nums.length){ toast('Type a product #'); inp.focus(); return; }
  var dia = lbDia(), avisos = [], puestos = 0;
  nums.forEach(function(num){
    var p = (typeof findProduct === 'function') ? findProduct(num) : null;
    if(p && p.number) num = lbNum(p.number);          // un codigo de barras se vuelve su producto
    if(lbFilas.some(function(f){ return f.num === num; })){ avisos.push(num + ' is already on the label'); return; }
    var ms = lbMuestras(num, dia);
    if(!p && !ms.length){ avisos.push('No product ' + num); return; }
    var nombre = (p && p.name) || (ms[0] && ms[0].cheese) || '';
    var nuevas = lbFilasDe(num, nombre, ms);
    if(!ms.length) avisos.push(num + ': no sample in Sample Analysis, type its LOT');
    nuevas.forEach(function(f){ lbFilas.push(f); });
    puestos++;
  });
  inp.value = '';
  inp.focus();
  lbGuardar();
  renderLabels();
  if(avisos.length) toast(avisos.join(' · '));
}

// Otra fecha: se vuelven a buscar las muestras; lo corregido a mano se queda
function lbFecha(){
  var dia = lbDia(), nuevas = [], hechos = {};
  lbFilas.forEach(function(f){
    var tocada = Object.keys(f.man || {}).length;
    if(tocada || hechos[f.num]){ if(tocada) nuevas.push(f); return; }
    hechos[f.num] = 1;
    lbFilasDe(f.num, f.name, lbMuestras(f.num, dia)).forEach(function(x){ nuevas.push(x); });
  });
  lbFilas = nuevas;
  lbGuardar();
  renderLabels();
}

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
  kp.innerHTML = kpiCard(lbFilas.length, lbFilas.length === 1 ? 'sample on the label' : 'samples on the label', {icono:'tag'}) +
    kpiCard(sinLot, 'without LOT', {tono:sinLot ? 'warn' : '', icono:'alert'});
  renderIcons(kp);
}

// Al escribir en una casilla: se guarda, y el LOT vacio se pinta de ambar
function lbTecleo(el, i, campo){
  lbCampo(i, campo, el.value);
  if(campo === 'lot'){ el.classList.toggle('or-check', !el.value.trim()); lbKpis(); }
  // Un Order de COA Orders escrito a mano trae su PO, salvo que el PO tambien
  // se haya escrito a mano
  if(campo === 'order'){
    var f = lbFilas[i];
    var o = (f && el.value.trim() && typeof orderByNumber === 'function') ? orderByNumber(el.value, f.num) : null;
    if(o && o.po && !(f.man || {}).po){
      f.po = String(o.po);
      var tr = el.closest('tr'), po = tr && tr.querySelector('input[data-c="po"]');
      if(po) po.value = f.po;
      lbGuardar();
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
  var dia = lbDia();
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
      var vieja = f.from && f.from !== dia;
      return '<tr>'+
        '<td class="rn">' + (i + 1) + '</td>'+
        '<td class="mono"><b>' + esc(f.num) + '</b></td>'+
        celda(i, 'name', f.name, ' lb-desc') +
        celda(i, 'lot', f.lot, f.lot ? '' : ' or-check') +
        celda(i, 'order', f.order) +
        celda(i, 'po', f.po) +
        '<td class="soft" title="' + (f.from ? (vieja ? 'No sample on the chosen date: this is the last one before it' : 'From the Sample Analysis of this date')
                                             : 'No sample in Sample Analysis') + '">'+
          (f.from ? (vieja ? '<span class="pill warn">' + esc(fmtDate(f.from)) + '</span>' : esc(fmtDate(f.from))) : '—') + '</td>'+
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
