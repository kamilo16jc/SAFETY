// ===== SAMPLE ANALYSIS (COA) =====
// Captura de los análisis que se hacen en casa: Moisture, Fat y pH.
// Es la fuente REAL de "testeado": un producto está testeado cuando tiene su
// análisis capturado, no porque se haya tomado un peso (los pesos se toman con
// el producto que esté corriendo, así que no prueban nada sobre otro producto).
//
// La captura es una hoja: la primera fila es la de alta y debajo van los
// registros guardados, con Moisture / Fat / pH editables en su celda. El
// segundo paso del laboratorio (la placa) vive en Yeast & Mold y arrastra
// estos mismos registros.
var anFrom = '', anTo = '', anQuery = '';
// Las tarjetas de arriba filtran la hoja: pulsando una se ve solo eso, y
// pulsandola otra vez se vuelve a verlo todo.
var anView = 'all';   // all | complete | partial | plates
function setAnView(v){
  anView = (anView === v || v === 'all') ? 'all' : v;
  renderAnalysisRows();
}

function getAnalyses(){ var d=getDB(); if(!d.analysis) d.analysis=[]; return d.analysis; }

function initAnalysis(){
  anDirty = false; renderAnDirty();
  buildAnalysisSheet();
  renderProductOptions('an-product-list');
  // una orden subida en COA Orders despues de testear: sus muestras la toman
  if(typeof orLlenarPendientes === 'function') orLlenarPendientes();
  renderAnalysisRows();
  anSyncEstado();
}

// ---- Sync con el Excel "COA Sample Analysis" del equipo (11 dic 2026) ----
// El servidor ya no lo hace cada 5 minutos (gastaba el limite diario de
// lecturas de la base): dos vueltas fijas, 1 am y 1 pm hora de Chicago, y
// este boton para las demas. Lo que llega del Excel entra solo a la hoja.
var anSyncCorriendo = false;
function anSyncHora(ms){
  try { return new Date(ms).toLocaleString('en-US', {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'}); }
  catch(e){ return ''; }
}
function anSyncPintar(st){
  var el = document.getElementById('an-sync-last'); if(!el) return;
  if(!st || !st.at){ el.textContent = 'COA Excel'; el.title = ''; el.classList.remove('bad'); return; }
  el.textContent = (st.ok ? 'Synced ' : 'Sync failed ') + anSyncHora(st.at);
  el.title = st.ok ? (st.by && st.by !== 'auto' ? 'By ' + st.by : 'Automatic sync') : (st.error || '');
  el.classList.toggle('bad', !st.ok);
}
function anSyncEstado(){
  if(typeof lsCall !== 'function') return;
  lsCall({op:'coaSyncState'}).then(function(r){ if(r.j && r.j.ok) anSyncPintar(r.j.state); });
}
function anSyncExcel(){
  if(anSyncCorriendo || typeof lsCall !== 'function') return;
  var b = document.getElementById('an-sync');
  anSyncCorriendo = true;
  if(b){ b.disabled = true; b.setAttribute('aria-busy', 'true'); }
  toast('Syncing with the COA Excel… up to a minute');
  lsCall({op:'coaSync'}).then(function(r){
    var j = r.j || {};
    if(j.busy){ toast('A sync is already running. Try again in a minute.'); return; }
    if(!j.ok){
      toast('Sync failed: ' + (j.error || ('server error (' + r.status + ')')));
      if(j.state) anSyncPintar(j.state);
      return;
    }
    var s = j.res || {}, v = s.rev || {};
    var ida = (s.added || 0) + (s.updated || 0), vuelta = (v.created || 0) + (v.updated || 0);
    var conf = (s.conflict || 0) + (v.conflict || 0);
    toast('COA Excel synced · ' + ida + ' sent · ' + vuelta + ' received' + (conf ? ' · ' + conf + ' to check' : ''));
    anSyncPintar(j.state);
  }).catch(function(){}).then(function(){
    anSyncCorriendo = false;
    if(b){ b.disabled = false; b.removeAttribute('aria-busy'); }
  });
}

// Número de la muestra: CADA DIA EMPIEZA EN 1 (pedido del usuario, 11 nov
// 2026). Sigue al ULTIMO que se guardo ese dia, no al mayor: si QA pone el 10
// en la fila nueva, el siguiente es el 11 aunque haya numeros mas altos.
// Las filas que vinieron del Excel del equipo (origin 'excel', 10 dic 2026)
// tienen el # de la hoja: no entran en el orden de captura, pero su # ya esta
// ocupado, asi que el que sigue va despues del mas alto de ellas.
function anDelExcel(a){ return !!(a && a.origin === 'excel'); }
function nextAnalysisSeq(day){
  var d = String(day||localDateStr()).slice(0,10);
  var ultimo = null, excel = 0;
  getAnalyses().forEach(function(a){
    if(a.stockOf != null || String(a.date||'').slice(0,10)!==d || !(+a.seq>0)) return;
    if(anDelExcel(a)){ excel = Math.max(excel, +a.seq); return; }
    if(!ultimo) { ultimo = a; return; }
    var ka = String(a.createdAt||''), ku = String(ultimo.createdAt||'');
    if(ka>ku || (ka===ku && (+a.id||0)>(+ultimo.id||0))) ultimo = a;
  });
  return Math.max(ultimo ? (+ultimo.seq)+1 : 1, excel+1);
}

// El numero que lleva la fila nueva: el que se escribio, o el que sigue ese dia
function anSeqWanted(day){
  var e = document.getElementById('an-seq');
  var n = e ? parseInt(String(e.value).trim(), 10) : NaN;
  return (n > 0 && String(n) === String(e.value).trim()) ? n : nextAnalysisSeq(day);
}

// Sugiere el siguiente numero, salvo que QA ya haya escrito uno
function anSuggestSeq(){
  var e = document.getElementById('an-seq');
  if(!e || e.dataset.manual) return;
  var d = (document.getElementById('an-date')||{}).value || localDateStr();
  e.value = nextAnalysisSeq(String(d).slice(0,10));
}
function anSeqTyped(e){ if(e.value.trim()) e.dataset.manual = '1'; else delete e.dataset.manual; }
function anDateChanged(){ anSuggestSeq(); onAnalysisProduct(); }

// La muestra recolectada de un producto: la de ese mismo dia si la hay; si no,
// la mas reciente que todavia no tenga analisis. Solo cuentan las corridas con
// la muestra recogida y su LOT puesto, de la semana anterior al dia del
// analisis (una muestra de hace un mes no es la que se esta analizando).
function anCollectedRun(product, day){
  if(typeof getRuns !== 'function' || !product) return null;
  day = String(day||'').slice(0,10) || localDateStr();
  var desde = new Date(day+'T12:00:00'); desde.setDate(desde.getDate()-7);
  desde = desde.getFullYear()+'-'+('0'+(desde.getMonth()+1)).slice(-2)+'-'+('0'+desde.getDate()).slice(-2);
  var list = getRuns().filter(function(r){
    var d = String(r.date||'').slice(0,10);
    return !r.cancelled && String(r.product||'')===String(product) && r.collected &&
           String(r.lot||'').trim() && d<=day && d>=desde;
  });
  if(!list.length) return null;
  var probado = function(r){ return (typeof runTestCount==='function' && runTestCount(r).auto) ? 1 : 0; };
  list.sort(function(a,b){
    var da = String(a.date||'').slice(0,10), db = String(b.date||'').slice(0,10);
    return ((db===day?1:0)-(da===day?1:0)) || (probado(a)-probado(b)) ||
           db.localeCompare(da) || String(b.collectedAt||'').localeCompare(String(a.collectedAt||''));
  });
  return list[0];
}

// Si QA escribe el LOT a mano, ya no se cambia solo
function anLotTyped(e){
  delete e.dataset.auto;
  e.classList.remove('from-run');
  anLabelMark(e, false);
  e.title = '';
  if(typeof anCheckLotOrden === 'function') setTimeout(anCheckLotOrden, 0);
}

// El LOT del analisis. Si no se escribio, se toma el de la corrida de ese
// producto y ese dia, que es de donde salio la muestra.
function analysisLot(a){
  if(!a) return '';
  if(a.lot && String(a.lot).trim()) return a.lot;
  if(typeof getRuns !== 'function') return '';
  var day = String(a.date||'').slice(0,10);
  var run = getRuns().filter(function(r){
    return !r.cancelled && String(r.product||'')===String(a.product||'') &&
           String(r.date||'').slice(0,10)===day && r.lot;
  })[0];
  return run ? run.lot : '';
}

function analysisFor(product, day){
  return getAnalyses().filter(function(a){
    return a.stockOf == null && String(a.product||'')===String(product||'') &&
           String(a.date||'').slice(0,10)===String(day||'').slice(0,10);
  });
}

// ¿Tiene las tres mediciones? Eso es lo que cuenta como analizado (y lo que
// pide el COA para certificar)
function analysisComplete(a){
  return a && a.moisture!=='' && a.moisture!=null &&
             a.fat!=='' && a.fat!=null &&
             a.ph!=='' && a.ph!=null;
}
// Producto marcado SIN "Plate" en Products: no se le toma Moisture, Fat ni pH
// (regla del usuario, 10 nov 2026). Su fila no queda pendiente.
function analysisNoTests(a){
  var p = (a && typeof findProduct==='function') ? findProduct(a.product) : null;
  return !!(p && p.plate === false);
}
function anHasResults(a){
  return ['moisture','fat','ph'].some(function(f){ return a && a[f]!=null && String(a[f]).trim()!==''; });
}
// Lo que ya no espera nada en esta hoja: las tres medidas, o un producto que no se testea
function analysisDone(a){ return analysisComplete(a) || analysisNoTests(a); }

// ===== FILTROS =====
// El texto filtra al instante (es la lista que ya está en memoria); el rango
// de fechas espera al botón, porque puede tener que pedir historial.
var anDirty = false;
function markAnDirty(){
  if(anDirty) return;
  anDirty = true;
  renderAnDirty();
}
function renderAnDirty(){
  var el = document.getElementById('an-dirty');
  if(el) el.style.display = anDirty ? 'block' : 'none';
  var b = document.getElementById('an-go');
  if(b) b.classList.toggle('pending', anDirty);
}
function applyAnFilters(){
  anDirty = false; renderAnDirty();
  var f = document.getElementById('an-from');
  var from = f ? f.value : '';
  if(from && window.loadHistory){ window.loadHistory(from, renderAnalysisRows); return; }
  renderAnalysisRows();
}
function anOnKey(e){ if(e.key==='Enter') applyAnFilters(); }

function anFilters(){
  var g=function(id){ var e=document.getElementById(id); return e?e.value:''; };
  anFrom=g('an-from'); anTo=g('an-to'); anQuery=(g('an-search')||'').trim().toLowerCase();
}

function analysisResults(){
  anFilters();
  return getAnalyses().filter(function(a){
    if(a.stockOf != null) return false;     // cliente asignado desde stock (js/modules/stock.js)
    // Sin fechas se ve SOLO el dia de hoy: una muestra de ayer sin resultados
    // ya no se cuela (pedido del usuario, 11 nov 2026). Se busca con las fechas.
    if(!inScope(a.date, anFrom, anTo, false)) return false;
    if(anQuery){
      var hay=(String(a.product||'')+' '+String(a.cheese||'')+' '+String(a.customer||'')+' '+
               String(a.order||'')+' '+String(a.po||'')+' #'+String(a.seq||'')).toLowerCase();
      if(hay.indexOf(anQuery)<0) return false;
    }
    return true;
  }).sort(function(a,b){
    return String(b.date).localeCompare(String(a.date)) || (b.seq||0)-(a.seq||0);
  });
}

// ===== LA HOJA =====
// El esqueleto se arma una sola vez: así la fila de alta no se borra cuando
// se filtra o se guarda. Solo se repinta el cuerpo con los registros.
function buildAnalysisSheet(){
  var host = document.getElementById('an-sheet');
  if(!host || document.getElementById('an-body')) return;
  host.innerHTML =
    '<div class="sheet-wrap"><table class="sheet"><thead><tr>'+
      '<th class="rn">#</th><th>Date</th><th>Product</th><th class="wide">Cheese</th>'+
      '<th>Customer</th><th>LOT</th><th>Order</th><th>PO</th>'+
      '<th class="num">Moisture</th><th class="num">Fat</th><th class="num">pH</th>'+
      '<th>By</th><th>Save</th><th></th>'+
    '</tr></thead>'+
    '<tbody id="an-new"><tr class="newrow">'+
      '<td class="rn"><input class="cell an-seq" id="an-seq" inputmode="numeric" '+
        'aria-label="Analysis number" title="Analysis number. Change it to set where the count continues" '+
        'oninput="anSeqTyped(this)"></td>'+
      '<td><input type="date" class="cell" id="an-date" onchange="anDateChanged()"></td>'+
      '<td><div class="an-prodbox">'+
        '<input class="cell" id="an-product" list="an-product-list" placeholder="Product #" '+
          'autocomplete="off" autocapitalize="characters" oninput="onAnalysisProduct()">'+
        // el celular como lector (js/modules/phone-reader.js): verde si esta conectado
        '<button type="button" class="ico-btn an-phone" id="an-phone" data-tip="Phone reader" '+
          'aria-label="Phone reader" onclick="prComoConectar()"><span data-icon="phone"></span></button>'+
      '</div></td>'+
      '<td><input class="cell" id="an-cheese" placeholder="Description"></td>'+
      '<td class="soft" id="an-customer-cell">—</td>'+
      '<td><input class="cell" id="an-lot" placeholder="LOT" oninput="anLotTyped(this)"></td>'+

      '<td><input class="cell" id="an-order" placeholder="Order" list="an-order-list" autocomplete="off" '+
        'oninput="anOrdenEscrita(this); anOrdenTecleada()"><datalist id="an-order-list"></datalist></td>'+
      '<td><input class="cell" id="an-po" placeholder="PO" oninput="anOrdenEscrita(this)"></td>'+
      '<td class="num"><input class="cell num" id="an-moisture" inputmode="decimal" placeholder="%" oninput="anMarkNewRow()"></td>'+
      '<td class="num"><input class="cell num" id="an-fat" inputmode="decimal" placeholder="%" oninput="anMarkNewRow()"></td>'+
      '<td class="num"><input class="cell num" id="an-ph" inputmode="decimal" placeholder="pH" oninput="anMarkNewRow()"></td>'+
      '<td class="soft" id="an-by">'+esc(typeof getInitials==='function' ? getInitials() : '')+'</td>'+
      '<td><button class="add-btn" onclick="saveAnalysis()">'+
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" '+
        'stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Add</button></td>'+
      '<td><button class="run-del" id="an-clear" hidden onclick="anLimpiarFila()" '+
        'title="Clear this row" aria-label="Clear this row"><span data-icon="close"></span></button></td>'+
    '</tr></tbody>'+
    '<tbody id="an-body"></tbody></table></div>';
  if(typeof renderIcons==='function') renderIcons(host);
  resetAnalysisRow();
  // lo que se escribe en la fila de alta queda guardado en el equipo
  var nueva = document.getElementById('an-new');
  ['input', 'change'].forEach(function(t){
    nueva.addEventListener(t, function(){ setTimeout(anGuardarBorrador, 0); });
  });
  anRestaurarBorrador();
}

// Deja la fila de alta lista para el siguiente registro
function resetAnalysisRow(){
  var set=function(id,v){ var e=document.getElementById(id); if(e) e.value=v; };
  set('an-date', localDateStr());
  ['an-product','an-cheese','an-lot','an-order','an-po','an-moisture','an-fat','an-ph']
    .forEach(function(id){ set(id,''); });
  // las medidas vuelven a pedir % / pH (un producto sin Plate las dejaba en n/a)
  [['an-moisture','%'], ['an-fat','%'], ['an-ph','pH']].forEach(function(x){
    var e = document.getElementById(x[0]); if(e){ e.placeholder = x[1]; e.title = ''; }
  });
  var by=document.getElementById('an-by');
  if(by && typeof getInitials==='function') by.textContent = getInitials();
  var c=document.getElementById('an-customer-cell'); if(c) c.textContent='—';
  var lt=document.getElementById('an-lot'); if(lt) anLotTyped(lt);
  ['an-product','an-order'].forEach(function(id){ var e=document.getElementById(id); if(e) anLabelMark(e, false); });
  ['an-order','an-po'].forEach(function(id){ var e=document.getElementById(id); if(e) anOrdenEscrita(e); });
  window._anOrderId = null;
  var dlo = document.getElementById('an-order-list'); if(dlo) dlo.innerHTML = '';
  var lto = document.getElementById('an-lot'); if(lto) lto.classList.remove('or-check');
  anLabelCode = '';
  var sq=document.getElementById('an-seq'); if(sq) delete sq.dataset.manual;
  window._anRunAuto = false;
  anSuggestSeq();
}

function renderAnalysisRows(){
  var body = document.getElementById('an-body');
  if(!body) return;
  var list = analysisResults();

  var sum = document.getElementById('an-summary');
  if(sum){
    var full = list.filter(analysisDone).length;
    var plate = (typeof ymDone==='function') ? list.filter(ymDone).length : 0;
    var k = function(v, n, rot, tono, icono){
      return kpiCard(n, rot, {tono:tono, icono:icono, on:anView===v,
                              click:"setAnView('"+v+"')"});
    };
    sum.innerHTML =
      k('all',      list.length,      'analyses',    '',    'clipboard') +
      k('complete', full,             'complete',    'ok',  'check') +
      k('partial',  list.length-full, 'partial',     'bad', 'alert') +
      k('plates',   plate,            'plates read', '',    'droplet');
    renderIcons(sum);
  }

  if(!list.length){
    body.innerHTML = '<tr><td colspan="15" class="sheet-empty" style="border:0">'+
      'No analyses for these filters. Fill the top row to add the first one.</td></tr>';
    return;
  }
  var vista = list.filter(function(a){
    if(anView === 'complete') return analysisDone(a);
    if(anView === 'partial')  return !analysisDone(a);
    if(anView === 'plates')   return typeof ymDone === 'function' && ymDone(a);
    return true;
  });
  if(!vista.length){
    body.innerHTML = '<tr><td colspan="15" class="sheet-empty" style="border:0">'+
      'Nothing in this view. Tap the card again to see them all.</td></tr>';
    return;
  }
  body.innerHTML = vista.slice(0,300).map(function(a,i){ return anRowHTML(a,i+1); }).join('');
  renderIcons(body);
}

// Pinta o despinta una celda segun el objetivo del producto de esa fila
function anMarkTarget(el, id, field){
  var a = (getDB().analysis||[]).filter(function(x){ return x.id===id; })[0];
  var p = (typeof findProduct==='function') ? findProduct(a ? a.product : '') : null;
  var fuera = (typeof outOfTarget==='function') && outOfTarget(p, field, el.value);
  el.classList.toggle('out', !!fuera);
  el.title = fuera ? 'Out of the product target' : '';
}

// Lo mismo en la fila de alta, donde el producto es el que se acaba de teclear
function anMarkNewRow(){
  var num = (document.getElementById('an-product')||{}).value || '';
  var p = (typeof findProduct==='function') ? findProduct(num) : null;
  ['moisture','fat','ph'].forEach(function(f){
    var el = document.getElementById('an-'+f);
    if(!el) return;
    var fuera = (typeof outOfTarget==='function') && outOfTarget(p, f, el.value);
    el.classList.toggle('out', !!fuera);
    el.title = fuera ? 'Out of the product target' : '';
  });
}

function anRowHTML(a, i){
  // Lo que se sale del objetivo del producto se pinta al escribirlo, no al
  // guardarlo: quien teclea 6.0 en un pH de 4.9 a 5.5 lo ve en ese momento.
  var prod = (typeof findProduct==='function') ? findProduct(a.product) : null;
  var sinTest = !!(prod && prod.plate === false);
  // Order y PO: se pueden poner despues (muchas veces llegan cuando ya se cargo el producto)
  var txt = function(field, val, ph){
    return '<input class="cell" placeholder="'+ph+'" data-f="'+field+'" value="'+esc(val==null?'':val)+'" '+
      'onchange="setAnalysisCell('+a.id+',\''+field+'\',this.value)">';
  };
  var cell = function(field, val, ph){
    var fuera = (typeof outOfTarget==='function') && outOfTarget(prod, field, val);
    return '<input class="cell num'+(fuera?' out':'')+'" inputmode="decimal" placeholder="'+(sinTest ? 'n/a' : ph)+'" '+
      (sinTest && !fuera ? 'title="No plate: Moisture, Fat and pH are not tested for this product" ' : '')+
      'data-f="'+field+'" value="'+esc(val==null?'':val)+'" '+
      (fuera ? 'title="Out of the product target" ' : '')+
      // se guarda al dejar de teclear, sin esperar a salir de la casilla (1 dic 2026)
      'oninput="anMarkTarget(this,'+a.id+',\''+field+'\'); anTecleo(this,'+a.id+',\''+field+'\')" '+
      'onchange="nxSoltar(this); setAnalysisCell('+a.id+',\''+field+'\',this.value)">';
  };
  // El # se corrige aqui mismo; las que se capturaron despues siguen la cuenta
  // (js/modules/renumber.js). Sin data-f: el boton Save de la fila no lo toca.
  return '<tr>'+
    '<td class="rn"><input class="cell an-seq" inputmode="numeric" value="'+esc(a.seq||'')+'" '+
      'aria-label="Analysis number" '+(anDelExcel(a)
        ? 'readonly title="This row comes from the COA Sample Analysis Excel: change the number there"'
        : 'title="Change the number: the ones entered after it follow the count" onchange="anSeqEdit('+a.id+',this)"')+
      '></td>'+
    '<td class="soft">'+esc(fmtDate(a.date))+(anDelExcel(a)
      ? ' <span class="tag" title="Copied from the COA Sample Analysis Excel">Excel</span>' : '')+'</td>'+
    '<td class="code">'+esc(a.product||'—')+'</td>'+
    '<td class="wide">'+esc(a.cheese||'—')+'</td>'+
    '<td class="soft">'+(anClienteCeldaHTML(a) || (a.customer ? esc(a.customer)
      : (typeof stockHijos === 'function' && stockHijos(a).length)
        ? '<span class="tag">Stock</span> '+esc(stockHijos(a).map(function(k){ return k.customer; }).join(', '))
        : '—'))+'</td>'+
    '<td class="code">'+anLotInputHTML(a)+'</td>'+
    '<td>'+txt('order', a.order, 'Order')+'</td>'+
    '<td>'+txt('po', a.po, 'PO')+'</td>'+
    '<td class="num">'+cell('moisture', a.moisture, '%')+'</td>'+
    '<td class="num">'+cell('fat', a.fat, '%')+'</td>'+
    '<td class="num">'+cell('ph', a.ph, 'pH')+'</td>'+
    '<td class="soft" id="an-by-'+a.id+'">'+esc(a.testedBy||'\u2014')+'</td>'+
    '<td>'+saveBtn("saveAnRow("+a.id+",this)")+'</td>'+
    '<td><button class="run-del" onclick="deleteAnalysis('+a.id+')" title="Delete">'+
      '<span data-icon="close"></span></button></td>'+
  '</tr>';
}

// Guarda VARIOS campos de un analisis en un solo ciclo: una escritura local
// y una sola subida, en vez de una por celda. Lo usan los botones de fila.
function saveAnalysisFields(id, obj){
  var db = getDB();
  var a = (db.analysis||[]).filter(function(x){ return x.id===id; })[0];
  if(!a) return null;
  Object.keys(obj||{}).forEach(function(f){
    var nv = String(obj[f]==null?'':obj[f]).trim();
    if(typeof logAnalysisChange==='function') logAnalysisChange(a, f, a[f], nv);
    a[f] = nv;
  });
  anStampTester(a);
  if('order' in (obj||{})) anVincularOrden(a);
  // dia del resultado: la columna Date (W) del Excel COA Sample Analysis del equipo
  if('result' in (obj||{}) && a.result && !a.resultAt) a.resultAt = localDateStr();
  a.editedAt = localISOStr();
  a.editedBy = currentUser ? currentUser.name : '\u2014';
  saveDB(db,'analysis');
  if(window.saveToFirebase) window.saveToFirebase('analysis', a);
  if(typeof stockSync === 'function') stockSync(a);
  return a;
}

// Editar una celda guardada. No repinta la hoja: se perdería el foco al pasar
// de Moisture a Fat. Solo se actualizan los conteos de arriba.
function setAnalysisCell(id, field, value){
  var db = getDB();
  var a = (db.analysis||[]).filter(function(x){ return x.id===id; })[0];
  if(!a) return;
  var nv = String(value==null?'':value).trim();
  // ya estaba guardado asi (lo guardo el tecleo): nada que subir otra vez
  if(String(a[field]==null?'':a[field]).trim() === nv) return;
  if(typeof logAnalysisChange==='function') logAnalysisChange(a, field, a[field], nv);
  a[field] = nv;
  anStampTester(a);
  if(field === 'order') anVincularOrden(a);
  a.editedAt = localISOStr();
  a.editedBy = currentUser ? currentUser.name : '—';
  saveDB(db,'analysis');
  if(window.saveToFirebase) window.saveToFirebase('analysis', a);
  if(typeof stockSync === 'function') stockSync(a);
  if(field === 'order' || field === 'po') anShareOrder(a);
  anRefreshCounts();
  if(typeof refreshRunViews==='function') refreshRunViews();
}

// Moisture, Fat y pH de una fila guardada: se guardan mientras se escriben
function anTecleo(el, id, field){
  nxAutoGuardar(el, function(v){ setAnalysisCell(id, field, v); });
}

// ===== LA FILA NUEVA NO SE PIERDE =====
// Lo escrito en la fila de alta se queda en el equipo hasta pulsar Add o
// vaciarla (pedido del usuario, 1 dic 2026): sobrevive a cambiar de pantalla,
// recargar, actualizar la app o cerrar el navegador.
var AN_FILA = ['an-product','an-cheese','an-lot','an-order','an-po','an-moisture','an-fat','an-ph'];
function anGuardarBorrador(){
  if(!document.getElementById('an-new')) return;
  var v = {}, el;
  AN_FILA.forEach(function(id){
    el = document.getElementById(id);
    if(el && String(el.value).trim()) v[id] = el.value;
  });
  var hay = Object.keys(v).length > 0;
  var o = {v: v, at: localISOStr()};
  if(hay){
    var d = document.getElementById('an-date');
    if(d && d.value && d.value !== localDateStr()) o.fecha = d.value;     // solo si se cambio
    var sq = document.getElementById('an-seq');
    if(sq && sq.dataset.manual) o.seq = sq.value;
    var lt = document.getElementById('an-lot'); if(lt && lt.dataset.auto) o.lotAuto = lt.dataset.auto;
    var od = document.getElementById('an-order'); if(od && od.dataset.auto) o.orderAuto = od.dataset.auto;
    var po = document.getElementById('an-po'); if(po && po.dataset.auto) o.poAuto = po.dataset.auto;
    if(window._anRunId) o.runId = window._anRunId;
    if(window._anRunAuto) o.runAuto = true;
    if(window._anOrderId != null) o.orderId = window._anOrderId;
    var cu = document.getElementById('an-customer'); if(cu && cu.value) o.cliente = cu.value;
  }
  nxBorradorPoner('analysis', o);
  var x = document.getElementById('an-clear'); if(x) x.hidden = !hay;
}
function anRestaurarBorrador(){
  var o = nxBorradorLeer('analysis');
  if(!o || !o.v || !Object.keys(o.v).length) return false;
  var set = function(id, val){ var e = document.getElementById(id); if(e) e.value = val; };
  if(o.fecha) set('an-date', o.fecha);
  AN_FILA.forEach(function(id){ if(o.v[id] != null) set(id, o.v[id]); });
  var lt = document.getElementById('an-lot');
  if(lt && o.lotAuto && lt.value === o.lotAuto){ lt.dataset.auto = o.lotAuto; lt.classList.add('from-run'); }
  [['an-order', o.orderAuto], ['an-po', o.poAuto]].forEach(function(x){
    var e = document.getElementById(x[0]);
    if(e && x[1] && e.value === x[1]){ e.dataset.auto = x[1]; e.classList.add('from-run'); }
  });
  window._anRunId = o.runId || null;
  window._anRunAuto = !!o.runAuto;
  window._anOrderId = (o.orderId != null) ? o.orderId : null;
  var sq = document.getElementById('an-seq');
  if(sq && o.seq){ sq.value = o.seq; sq.dataset.manual = '1'; } else anSuggestSeq();
  if(o.v['an-product']) onAnalysisProduct();     // Cheese, Customer y el LOT de la muestra
  if(o.cliente) anElegirCliente(o.cliente);
  anMarkNewRow();
  var x = document.getElementById('an-clear'); if(x) x.hidden = false;
  toast('Your unsaved row is back · press Add to save it');
  return true;
}
// Vaciar la fila de alta (y su borrador) a proposito
function anLimpiarFila(){
  nxBorradorQuitar('analysis');
  resetAnalysisRow();
  var x = document.getElementById('an-clear'); if(x) x.hidden = true;
  var pe = document.getElementById('an-product'); if(pe) pe.focus();
}

// ===== EL LOT DE UNA MUESTRA GUARDADA =====
// Se corrige en la misma fila (pedido del usuario, 12 nov 2026). Sin data-f:
// el boton Save de la fila no lo toca, asi el LOT que sale de la corrida no se
// copia a la muestra sin que nadie lo cambie. Borrarlo = vuelve al de la corrida.
function anLotInfo(a){
  var v = analysisLot(a) || '';
  var propio = !!String(a.lot || '').trim();
  var o = (a.orderId != null && a.orderId !== '' && typeof orderById === 'function') ? orderById(a.orderId) : null;
  var malo = !!(o && typeof orLotCoincide === 'function' && !orLotCoincide(o, v));
  var title = malo ? 'COA order '+o.order+' has LOT '+orderExpectedLot(o)+'. Check it.'
    : (v && !propio) ? 'LOT of the collected sample. You can change it.'
    : 'Change the LOT of this sample';
  return {v:v, malo:malo, title:title};
}
function anLotInputHTML(a){
  var k = anLotInfo(a);
  return '<input class="cell an-lot'+(k.malo ? ' or-check' : '')+'" placeholder="LOT" '+
    'aria-label="LOT" title="'+esc(k.title)+'" value="'+esc(k.v)+'" '+
    'onchange="anLotEdit('+a.id+',this)">';
}
function anLotEdit(id, el){
  var a = getAnalyses().filter(function(x){ return x.id === id; })[0];
  if(!a) return;
  var v = String(el.value || '').trim().toUpperCase();
  var antes = String(a.lot || '').trim();
  // igual al que tenia, o al de la corrida que ya se veia: nada que guardar
  if(v === antes || (!antes && v && v === analysisLot(a))){ el.value = analysisLot(a) || ''; return; }
  var rv = (typeof lotRevisar === 'function') ? lotRevisar(a.product, v, a.date) : null;
  if(rv){
    el.value = antes || analysisLot(a) || '';
    lotFrenar(rv, function(bueno){ el.value = bueno; anLotEdit(id, el); });
    return;
  }
  setAnalysisCell(id, 'lot', v);
  var b = getAnalyses().filter(function(x){ return x.id === id; })[0] || a;
  var k = anLotInfo(b);
  el.value = k.v;
  el.title = k.title;
  el.classList.toggle('or-check', k.malo);
  if(typeof logActivity === 'function')
    logActivity('analysis', 'LOT changed', '#'+(b.seq || '')+' '+(b.product || '')+': '+(antes || '—')+' → '+(v || '—'),
      currentUser ? currentUser.name : '—');
  toast(v ? 'LOT '+v+' saved'+(k.malo ? ' · check it against the COA order' : '')
          : (k.v ? 'LOT cleared · it uses the collected sample\'s LOT '+k.v : 'LOT cleared'));
}

// La fila se puede cargar sin resultados y testearse despues: quien testea es
// el que pone el primer resultado, no quien cargo el producto
function anStampTester(a){
  if(!a || a.testedBy || !anHasResults(a) || typeof getInitials!=='function') return;
  a.testedBy = getInitials();
  var c = document.getElementById('an-by-'+a.id);
  if(c) c.textContent = a.testedBy;
}

function anRefreshCounts(){
  var sum = document.getElementById('an-summary');
  if(!sum || !sum.children.length) return;
  var list = analysisResults();
  var full = list.filter(analysisDone).length;
  var plate = (typeof ymDone==='function') ? list.filter(ymDone).length : 0;
  var vals = [list.length, full, list.length-full, plate];
  for(var i=0;i<vals.length;i++){
    var b = sum.children[i] && sum.children[i].querySelector('b');
    if(b) b.textContent = vals[i];
  }
}

// ---- Alta ----
// Guarda la fila completa, a la vista
function saveAnRow(id, btn){
  var vals = readRowFields(btn);
  if(!vals) return;
  var a = saveAnalysisFields(id, vals);
  if(a && ('order' in vals || 'po' in vals)) anShareOrder(a);
  anRefreshCounts();
  if(typeof refreshRunViews==='function') refreshRunViews();
  flashSaved(btn);
}

// ===== ORDER Y PO DEL CLIENTE =====
// El Order y el PO son de la orden del cliente, no del producto: los productos
// de un mismo cliente testeados el mismo dia van en la misma orden (pedido del
// usuario, 10 nov 2026). Al ponerlos en uno pasan a los demas, SOLO donde estan
// vacios: lo que ya tiene su propio numero o un COA emitido no se toca.
function anMismoCliente(a, b){
  if(a.customerKey && b.customerKey) return a.customerKey === b.customerKey;
  var n = function(x){ return String(x.customer || '').trim().toLowerCase(); };
  return !!n(a) && n(a) === n(b);
}
function anTieneCliente(a){ return !!(a && (a.customerKey || String(a.customer || '').trim())); }
function anShareOrder(a){
  if(!anTieneCliente(a)) return 0;
  var order = String(a.order || '').trim(), po = String(a.po || '').trim();
  if(!order && !po) return 0;
  var day = String(a.date || '').slice(0,10);
  var db = getDB(), n = 0, quien = currentUser ? currentUser.name : '—';
  // Si la muestra es de una orden de COA Orders, solo los productos de esa orden
  var ordenCOA = (a.orderId != null && typeof orderById === 'function') ? orderById(a.orderId) : null;
  var deLaOrden = ordenCOA ? (ordenCOA.products || []).map(normNumber) : null;
  (db.analysis || []).forEach(function(x){
    if(!x || x.id === a.id || x.coaNo || x.stockOf != null) return;
    if(String(x.date || '').slice(0,10) !== day || !anMismoCliente(a, x)) return;
    if(deLaOrden && deLaOrden.indexOf(normNumber(x.product)) < 0) return;
    var cambio = false;
    [['order', order], ['po', po]].forEach(function(f){
      if(!f[1] || String(x[f[0]] || '').trim()) return;
      if(typeof logAnalysisChange==='function') logAnalysisChange(x, f[0], x[f[0]], f[1]);
      x[f[0]] = f[1]; cambio = true;
      anPintarCelda(x.id, f[0], f[1]);
    });
    if(!cambio) return;
    x.editedAt = localISOStr(); x.editedBy = quien;
    if(window.saveToFirebase) window.saveToFirebase('analysis', x);
    n++;
  });
  if(n){
    saveDB(db, 'analysis');
    toast((order ? 'Order '+order : '')+(order && po ? ' and ' : '')+(po ? 'PO '+po : '')+
          ' also set on '+n+' more '+(n === 1 ? 'product' : 'products')+' of '+(a.customer || 'this customer')+
          ' tested that day');
  }
  return n;
}
// La celda en pantalla, sin repintar la hoja (no se pierde el foco)
function anPintarCelda(id, field, val){
  var e = document.querySelector('#an-body input[data-f="'+field+'"][onchange*="('+id+',"]');
  if(e && e !== document.activeElement) e.value = val;
}
// La orden de ese cliente ese dia, si es una sola (para la fila nueva)
function anOrdenDelDia(c, day){
  if(!c) return {};
  var ref = {customerKey: typeof custKey==='function' ? custKey(c) : '', customer: c.company};
  var hoy = getAnalyses().filter(function(x){
    return x.stockOf == null && String(x.date || '').slice(0,10) === day && anMismoCliente(ref, x);
  });
  var una = function(f){
    var v = hoy.map(function(x){ return String(x[f] || '').trim(); }).filter(Boolean)
               .filter(function(x, i, l){ return l.indexOf(x) === i; });
    return v.length === 1 ? v[0] : '';
  };
  return {order:una('order'), po:una('po')};
}

// Order y PO de la fila nueva: si ese cliente ya tiene orden ese dia, se trae.
// Lo que QA escribio no se toca; lo que se trajo cambia si cambia el cliente.
function anPonerOrdenDelDia(c){
  var day = (document.getElementById('an-date') || {}).value || localDateStr();
  var o = anOrdenDelDia(c, day);
  [['an-order', 'order'], ['an-po', 'po']].forEach(function(x){
    var e = document.getElementById(x[0]);
    if(!e) return;
    var puesto = e.dataset.auto != null && e.value === e.dataset.auto;
    if(e.value.trim() && !puesto) return;
    if(e.classList.contains('from-label') || e.classList.contains('lr-check')) return;
    var v = o[x[1]] || '';
    e.value = v;
    if(v){
      e.dataset.auto = v; e.classList.add('from-run');
      e.title = 'Same '+(x[1] === 'po' ? 'PO' : 'Order')+' as the other products of '+c.company+' that day. You can change it.';
    } else {
      delete e.dataset.auto; e.classList.remove('from-run'); e.title = '';
    }
  });
}
function anOrdenEscrita(e){ delete e.dataset.auto; e.classList.remove('from-run'); e.title = ''; }

// ===== COA ORDERS (js/modules/orders.js) =====
// La orden de papel que se subio en Production > COA Orders: la abierta que
// lleva este producto y aun no tiene su muestra pone el Order y el PO.
// Varias: se escoge de la lista del campo Order. Ninguna: la del cliente ese dia.
function anLibre(e){ return !e.value.trim() || (e.dataset.auto != null && e.value === e.dataset.auto); }
function anPonerOrdenCOA(num, day){
  window._anOrderId = null;
  var dl = document.getElementById('an-order-list');
  if(typeof ordersForProduct !== 'function'){ if(dl) dl.innerHTML = ''; return false; }
  var cands = num ? ordersForProduct(num, day) : [];
  if(dl) dl.innerHTML = cands.map(function(o){
    return '<option value="'+esc(o.order)+'">'+esc((o.po ? 'PO '+o.po : '')+(o.customer ? ' · '+o.customer : ''))+'</option>';
  }).join('');
  if(!cands.length) return false;
  var mismoDia = cands.filter(function(o){ return typeof orCubreDia === 'function' ? orCubreDia(o, day) : String(o.prodDate || '').slice(0,10) === day; });
  var o = cands.length === 1 ? cands[0] : (mismoDia.length === 1 ? mismoDia[0] : null);
  if(!o){
    // varias ordenes abiertas: que escoja QA (lo traido antes se quita)
    ['an-order', 'an-po'].forEach(function(id){
      var e = document.getElementById(id);
      if(e && e.dataset.auto != null && e.value === e.dataset.auto){ e.value = ''; anOrdenEscrita(e); }
    });
    toast(cands.length+' open orders have this product: pick one in Order');
    return true;
  }
  anAplicarOrden(o);
  return true;
}
function anAplicarOrden(o){
  [['an-order', o.order, 'Order'], ['an-po', o.po, 'PO']].forEach(function(x){
    var e = document.getElementById(x[0]);
    if(!e || !x[1]) return;
    if(!anLibre(e) || e.classList.contains('from-label') || e.classList.contains('lr-check')) return;
    e.value = x[1]; e.dataset.auto = x[1]; e.classList.add('from-run');
    e.title = x[2]+' of COA order '+o.order+(o.customer ? ' ('+o.customer+')' : '')+'. You can change it.';
  });
  window._anOrderId = o.id;
  anElegirCliente(o.customerKey);     // la orden dice de que cliente es
}
// Escribio (o escogio de la lista) un Order: si es una orden de COA Orders, trae su PO
function anOrdenTecleada(){
  var e = document.getElementById('an-order');
  if(!e || typeof orderByNumber !== 'function') return;
  var num = normNumber((document.getElementById('an-product')||{}).value || '');
  var o = e.value.trim() ? orderByNumber(e.value, num) : null;
  window._anOrderId = o ? o.id : null;
  if(o) anElegirCliente(o.customerKey);
  var p = document.getElementById('an-po');
  if(o && o.po && p && anLibre(p)){
    p.value = o.po; p.dataset.auto = o.po; p.classList.add('from-run');
    p.title = 'PO of COA order '+o.order+'. You can change it.';
  }
  anCheckLotOrden();
}
// La orden de COA Orders con el LOT que QA le escribio: si la muestra trae
// otro, ambar (sin LOT en la orden no se juzga)
function anCheckLotOrden(){
  var lot = document.getElementById('an-lot');
  if(!lot) return;
  var o = (window._anOrderId != null && typeof orderById === 'function') ? orderById(window._anOrderId) : null;
  var malo = !!(o && typeof orLotCoincide === 'function' && !orLotCoincide(o, lot.value));
  lot.classList.toggle('or-check', malo);
  if(malo) lot.title = 'COA order '+o.order+' has LOT '+orderExpectedLot(o)+'. Check it.';
  else if(String(lot.title || '').indexOf('COA order') === 0) lot.title = '';
}
// Una muestra guardada con su Order: se liga a la orden y, si le falta, trae el PO
function anVincularOrden(a){
  if(!a || typeof orderByNumber !== 'function') return;
  var o = String(a.order || '').trim() ? orderByNumber(a.order, a.product) : null;
  a.orderId = o ? o.id : null;
  if(o && o.po && !String(a.po || '').trim()){
    if(typeof logAnalysisChange==='function') logAnalysisChange(a, 'po', a.po, o.po);
    a.po = o.po;
    anPintarCelda(a.id, 'po', o.po);
  }
}

// ===== CLIENTE DE LA MUESTRA =====
// Un numero que se vende a varios clientes: QA escoge para cual es la muestra
// (pedido del usuario, 10 dic 2026). Antes se tomaba siempre el primero. Con
// un solo cliente se ve como siempre, en texto.
function anClientesDe(p){
  return (p && typeof productCustomers === 'function') ? productCustomers(p) : [];
}
function anOpcionesCliente(cs, sel){
  var rep = {};
  cs.forEach(function(c){ rep[c.company] = (rep[c.company] || 0) + 1; });
  return cs.map(function(c){
    var k = custKey(c);
    return '<option value="'+esc(k)+'"'+(k === sel ? ' selected' : '')+'>'+
      esc(c.company + (rep[c.company] > 1 ? ' ('+c.customerId+')' : ''))+'</option>';
  }).join('');
}
// Fila nueva: texto con uno, lista con varios (sin escoger hasta que QA diga).
// Se puede guardar sin cliente (pedido del usuario, 21 dic 2026: a veces aun
// no hay orden y no se sabe de quien es); se escoge despues en la fila.
function anPintarCliente(p){
  var el = document.getElementById('an-customer-cell');
  var cs = anClientesDe(p);
  if(cs.length < 2){
    var c = (p && typeof productCustomer==='function') ? productCustomer(p) : null;
    if(el) el.textContent = c ? c.company : '—';
    return c;
  }
  var antes = document.getElementById('an-customer');
  var quiero = antes ? antes.value : '';
  if(!cs.some(function(c){ return custKey(c) === quiero; })) quiero = '';
  if(el) el.innerHTML = '<select class="cell" id="an-customer" aria-label="Customer" '+
      'title="Product '+esc(p.number)+' goes to '+cs.length+' customers: choose the one of this sample" '+
      'onchange="anClienteEscogido()">'+
    '<option value="">No customer yet</option>'+anOpcionesCliente(cs, quiero)+'</select>';
  return quiero ? customerById(quiero) : null;
}
// Deja escogido un cliente (el de la orden de COA Orders o el del borrador)
function anElegirCliente(key){
  var s = document.getElementById('an-customer');
  if(!s || !key) return;
  if([].some.call(s.options, function(o){ return o.value === key; })){
    s.value = key; s.classList.remove('an-falta');
  }
}
// El cliente con el que se guarda la fila nueva
function anClienteFila(p){
  var s = document.getElementById('an-customer');
  if(s) return s.value ? customerById(s.value) : null;
  return (p && typeof productCustomer==='function') ? productCustomer(p) : null;
}
function anClienteEscogido(){
  var s = document.getElementById('an-customer');
  if(s) s.classList.remove('an-falta');
  // sin orden de COA Orders para el producto: la de ese cliente ese dia
  var dl = document.getElementById('an-order-list');
  if(!(dl && dl.children.length)) anPonerOrdenDelDia(anClienteFila(null));
  setTimeout(anGuardarBorrador, 0);
}
// Muestra guardada de un producto con varios clientes: se puede cambiar
// mientras no tenga COA emitido ni clientes de stock
function anClienteCeldaHTML(a){
  var p = (typeof findProduct === 'function') ? findProduct(a.product) : null;
  var cs = anClientesDe(p);
  var hijos = (typeof stockHijos === 'function') ? stockHijos(a) : [];
  if(cs.length < 2 || a.coaNo || a.stockOf != null || hijos.length) return null;
  var sel = a.customerKey || '';
  if(!sel && a.customer){
    var mismo = cs.filter(function(c){ return c.company === a.customer; })[0];
    if(mismo) sel = custKey(mismo);
  }
  var otro = (a.customer && !cs.some(function(c){ return custKey(c) === sel; }))
    ? '<option value="" selected>'+esc(a.customer)+'</option>' : '';
  return '<select class="cell" aria-label="Customer" title="Customer of this sample" '+
    'onchange="anCambiarCliente('+a.id+',this)">'+
    (otro || '')+'<option value=""'+(!otro && !sel ? ' selected' : '')+'>No customer yet</option>'+
    anOpcionesCliente(cs, sel)+'</select>';
}
function anCambiarCliente(id, el){
  var c = el.value ? customerById(el.value) : null;
  if(el.value && !c) return;
  var db = getDB();
  var a = (db.analysis||[]).filter(function(x){ return x.id === id; })[0];
  if(!a || a.coaNo) return;
  // "No customer yet": la muestra se queda sin cliente hasta que se sepa
  if(!c){
    if(!a.customer && !a.customerKey) return;
    if(typeof logAnalysisChange==='function') logAnalysisChange(a, 'customer', a.customer, '');
    a.customer = ''; a.customerId = ''; a.customerKey = '';
    a.editedAt = localISOStr(); a.editedBy = currentUser ? currentUser.name : '—';
    saveDB(db, 'analysis');
    if(window.saveToFirebase) window.saveToFirebase('analysis', a);
    toast('Analysis #'+(a.seq||'')+' has no customer now');
    return;
  }
  if(typeof logAnalysisChange==='function') logAnalysisChange(a, 'customer', a.customer, c.company);
  a.customer = c.company; a.customerId = c.customerId; a.customerKey = custKey(c);
  a.editedAt = localISOStr(); a.editedBy = currentUser ? currentUser.name : '—';
  saveDB(db, 'analysis');
  if(window.saveToFirebase) window.saveToFirebase('analysis', a);
  toast('Analysis #'+(a.seq||'')+' is now for '+c.company);
}

function onAnalysisProduct(){
  var num = normNumber(document.getElementById('an-product').value);
  var p = findProduct(num);
  var sinTest = !!(p && p.plate === false);
  [['an-moisture','%'], ['an-fat','%'], ['an-ph','pH']].forEach(function(x){
    var e = document.getElementById(x[0]); if(!e) return;
    e.placeholder = sinTest ? 'n/a' : x[1];
    if(sinTest) e.title = 'No plate: Moisture, Fat and pH are not tested for this product';
    else if(e.title.indexOf('No plate') === 0) e.title = '';
  });
  var ch = document.getElementById('an-cheese');
  if(p && ch && !ch.value) ch.value = p.name || '';
  var c = anPintarCliente(p);
  var diaOrden = (document.getElementById('an-date')||{}).value || localDateStr();
  if(!anPonerOrdenCOA(num, diaOrden)) anPonerOrdenDelDia(c);
  setTimeout(anCheckLotOrden, 0);

  // El LOT sale de la muestra recolectada de ese producto (Production
  // Schedule / List Samples). Se pone solo, pero se puede cambiar: si QA lo
  // escribe a mano, ya no se toca.
  var lot = document.getElementById('an-lot');
  if(!lot) return;
  if(window._anRunAuto){ window._anRunId = null; window._anRunAuto = false; }
  if(lot.value.trim() && lot.dataset.auto !== lot.value) return;
  var day = (document.getElementById('an-date')||{}).value || localDateStr();
  var run = anCollectedRun(num, day);
  if(run){
    lot.value = run.lot;
    lot.dataset.auto = run.lot;
    lot.classList.add('from-run');
    lot.title = 'LOT of the collected sample (Line '+(run.line||'—')+', '+
      fmtDate(String(run.date).slice(0,10))+'). You can change it.';
    if(!window._anRunId){ window._anRunId = run.id; window._anRunAuto = true; }
  } else if(lot.dataset.auto){
    lot.value = '';
    anLotTyped(lot);
  }
}

function saveAnalysis(){
  var g = function(id){ var e=document.getElementById(id); return e ? e.value.trim() : ''; };
  var date = g('an-date') || localDateStr();
  var product = normNumber(g('an-product'));
  if(!product){ toast('Enter the product number'); return; }
  // producto con varios clientes: no se adivina; sin escoger se guarda sin
  // cliente y se escoge despues en la fila (21 dic 2026)
  var cFila = anClienteFila(findProduct(product));
  // un LOT de Caputo en un producto "day first" no se guarda (js/core/lot.js)
  if(typeof lotRevisar==='function' && lotFrenar(lotRevisar(product, g('an-lot'), date, cFila), function(bueno){
    var e=document.getElementById('an-lot'); if(e){ e.value=bueno; delete e.dataset.auto; }
    saveAnalysis();
  })) return;
  // Los resultados NO son obligatorios: muchas veces se cargan primero los
  // productos y se testean despues, en la misma fila (pedido del usuario)
  var moisture=g('an-moisture'), fat=g('an-fat'), ph=g('an-ph');

  var seq = anSeqWanted(date.slice(0,10));
  var repetido = getAnalyses().some(function(a){
    return String(a.date||'').slice(0,10)===date.slice(0,10) && +a.seq===seq;
  });
  if(repetido && !confirm('Analysis #'+seq+' already exists on '+fmtDate(date)+
                          '. Save another #'+seq+' anyway?')) return;

  var p = findProduct(product);
  var c = cFila;
  var codigoNuevo = anLabelCode;
  var db = getDB(); if(!db.analysis) db.analysis = [];
  var rec = {
    id: newRecordId(),
    seq: seq,
    date: date,
    product: product,
    cheese: g('an-cheese') || (p ? (p.name||'') : ''),
    customerId: c ? c.customerId : '',
    // la llave dice CUAL cliente: el Customer ID se puede repetir
    customerKey: c ? custKey(c) : '',
    customer: c ? c.company : '',
    lot: g('an-lot'),
    prodDate: date,          // la fecha de la hoja ES la de produccion
    order: g('an-order'),
    po: g('an-po'),
    moisture: moisture, fat: fat, ph: ph,
    yeast: '', mold: '',                 // los llena Yeast & Mold a los 5 días
    testedBy: (moisture || fat || ph) && typeof getInitials==='function' ? getInitials() : '',
    runId: window._anRunId || null,
    orderId: (function(){
      var o = (window._anOrderId != null && typeof orderById === 'function') ? orderById(window._anOrderId) : null;
      if(o && orNum(o.order) === orNum(g('an-order'))) return o.id;
      var o2 = (g('an-order') && typeof orderByNumber === 'function') ? orderByNumber(g('an-order'), product) : null;
      return o2 ? o2.id : null;
    })(),
    createdAt: localISOStr(),
    createdBy: currentUser ? currentUser.name : '—'
  };
  db.analysis.push(rec);
  saveDB(db,'analysis');
  if(window.saveToFirebase) window.saveToFirebase('analysis', rec);
  logActivity('analysis','Sample analysis recorded',
    'Product '+rec.product+(rec.cheese?' — '+rec.cheese:'')+
    ' · Moisture '+(rec.moisture||'—')+' · Fat '+(rec.fat||'—')+' · pH '+(rec.ph||'—'),
    rec.testedBy||(currentUser?currentUser.name:'—'));

  window._anRunId = null;
  window._anRunAuto = false;
  window._anOrderId = null;
  // el LOT escrito aqui pasa a la corrida de esa muestra si no tenia
  if(typeof fillRunLotsFromAnalyses==='function') fillRunLotsFromAnalyses();
  nxBorradorQuitar('analysis');            // ya es un registro: el borrador sobra
  resetAnalysisRow();
  var xc = document.getElementById('an-clear'); if(xc) xc.hidden = true;
  var pe=document.getElementById('an-product'); if(pe) pe.focus();
  toast('Analysis #'+rec.seq+' saved'+
        (anHasResults(rec) || analysisNoTests(rec) ? '' : ' · add the results when it is tested'));
  renderAnalysisRows();
  if(typeof refreshRunViews==='function') refreshRunViews();
  anShareOrder(rec);
  if(codigoNuevo && p) anOfferLink(p, codigoNuevo);
}

// ---- Lo que manda el celular-lector (js/modules/phone-reader.js) ----
// El codigo de barras llena Product (y con el Cheese y Customer); la foto de
// la etiqueta, el LOT y el Order. No guarda nada: QA revisa la fila y escribe
// los resultados. Lo que puso el celular queda enmarcado; al escribir encima
// se quita.
var anLabelCode = '';          // codigo de barras leido que no esta en el catalogo
function anLabelMark(el, on, tip, revisar){
  el.classList.toggle('from-label', !!on && !revisar);
  el.classList.toggle('lr-check', !!on && !!revisar);
  if(on) el.title = tip || ''; else el.removeAttribute('title');
}
function anDelLector(el){ return el.classList.contains('from-label') || el.classList.contains('lr-check'); }
// ev: {t:'product'|'code'|'label', numero, nombre, codigo, como, lot, lotRevisar, lotFecha, order}
function anReaderApply(ev){
  var prod = document.getElementById('an-product'), lot = document.getElementById('an-lot'),
      ord = document.getElementById('an-order');
  if(!prod) return;
  var dice = [];
  if(ev.numero){
    if(normNumber(prod.value) !== normNumber(ev.numero)){
      // Otra etiqueta: el LOT y el Order que puso la anterior ya no son de esta
      [lot, ord].forEach(function(e){ if(e && anDelLector(e)){ e.value = ''; anLabelMark(e, false); } });
      if(lot && !lot.value.trim()) anLotTyped(lot);
      var ch = document.getElementById('an-cheese'); if(ch) ch.value = '';   // la descripcion es del producto nuevo
      prod.value = ev.numero;
      onAnalysisProduct();               // Cheese, Customer y el LOT de la muestra recolectada
      dice.push('Product '+ev.numero+(ev.nombre ? ' · '+ev.nombre : ' (not in the catalog)'));
    }
    anLabelCode = '';
    anLabelMark(prod, true, ev.como === 'text' ? 'Product read by the phone from the label text'
                                             : 'Product from the barcode, read by the phone');
    prod.addEventListener('input', function(){ anLabelMark(prod, false); }, {once:true});
  } else if(ev.codigo){
    // un codigo que el catalogo no conoce: al guardar se ofrece ligarlo al producto que escriba QA
    anLabelCode = ev.codigo;
    dice.push('barcode '+ev.codigo+' is not in the catalog: type the product');
  }
  if(ev.lot && lot){
    var run = (lot.dataset.auto && lot.classList.contains('from-run')) ? lot.dataset.auto : '';
    lot.value = ev.lot;
    delete lot.dataset.auto;
    lot.classList.remove('from-run');
    var f = ev.lotFecha ? fmtDate(ev.lotFecha) : '';
    var tip = ev.lotRevisar
      ? 'Read by the phone: '+ev.lot+' is the LOT of '+f+', not today, yesterday or the next day. Check it against the label.'
      : 'LOT read by the phone from the label'+(f ? ' ('+f+')' : '');
    if(run && run !== ev.lot) tip += ' The collected sample had LOT '+run+'.';
    anLabelMark(lot, true, tip, ev.lotRevisar);
    dice.push('LOT '+ev.lot+(ev.lotRevisar ? ' (check it)' : ''));
  }
  if(ev.order && ord){
    anOrdenEscrita(ord);                 // la etiqueta manda sobre la orden traida del cliente
    ord.value = ev.order;
    anOrdenTecleada();                   // si esta en COA Orders, trae el PO
    anLabelMark(ord, true, 'Order number printed next to the LOT, read by the phone');
    ord.addEventListener('input', function(){ anLabelMark(ord, false); }, {once:true});
    dice.push('Order '+ev.order);
  }
  if(!dice.length) return;
  toast('Phone: '+dice.join(' · '));
  anMarkNewRow();
  anGuardarBorrador();
}
// Un codigo de barras nuevo: con permiso de QA queda ligado al producto y la
// proxima foto de esa etiqueta ya trae el producto sola
function anOfferLink(p, codigo){
  if(typeof showGuardModal !== 'function' || typeof linkBarcode !== 'function') return;
  showGuardModal({
    icon:'barcode',
    title:'Link this barcode to '+p.number+'?',
    detail:'The label photo had barcode '+codigo+', which is not in the catalog yet.',
    ask:'If '+p.number+(p.name ? ' · '+p.name : '')+' is the product on that label, the next photo fills it by itself.',
    primaryLabel:'Not now', onPrimary:closeDupModal,
    secondaryLabel:'Link barcode',
    onSecondary:function(){ closeDupModal(); linkBarcode(p, codigo); toast('Barcode linked to '+p.number); }
  });
}

function deleteAnalysis(id){
  var a = getAnalyses().filter(function(x){ return x.id===id; })[0];
  if(!a) return;
  var hijos = (typeof stockHijos === 'function') ? stockHijos(a) : [];
  var conCoa = hijos.filter(function(k){ return k.coaNo; })[0];
  if(conCoa){ toast('This stock sample has COA '+conCoa.coaNo+' for '+conCoa.customer+': it cannot be deleted'); return; }
  if(!confirm('Delete analysis #'+a.seq+'?'+(hijos.length ? '\nIts '+hijos.length+' stock customer(s) will be removed too.' : ''))) return;
  var db = getDB();
  var fuera = [id].concat(hijos.map(function(k){ return k.id; }));
  db.analysis = (db.analysis||[]).filter(function(x){ return fuera.indexOf(x.id) < 0; });
  saveDB(db,'analysis');
  if(a._fbId && window.deleteFromFirebase) window.deleteFromFirebase('analysis', a._fbId);
  hijos.forEach(function(k){ if(k._fbId && window.deleteFromFirebase) window.deleteFromFirebase('analysis', k._fbId); });
  renderAnalysisRows();
  if(typeof refreshRunViews==='function') refreshRunViews();
}

// Abre la captura ya llena desde una corrida del schedule
function analysisFromRun(runId){
  var r = (typeof findRun==='function') ? findRun(runId) : null;
  if(!r) return;
  goTo('screen-analysis');
  // la fila de alta tenia otra muestra sin guardar: no se pisa sin preguntar
  var pv = document.getElementById('an-product');
  var otra = pv && pv.value.trim() && normNumber(pv.value) !== normNumber(r.product||'');
  if(otra && !confirm('The new row has product '+pv.value.trim()+' not saved yet. Replace it with '+(r.product||'this run')+'?')) return;
  if(otra) ['an-po','an-moisture','an-fat','an-ph'].forEach(function(id){ var e=document.getElementById(id); if(e) e.value=''; });
  window._anRunId = runId;
  window._anRunAuto = false;
  var lt=document.getElementById('an-lot'); if(lt) anLotTyped(lt);
  var set=function(id,v){ var e=document.getElementById(id); if(e) e.value=v; };
  set('an-date', String(r.date).slice(0,10));
  set('an-product', r.product||'');
  set('an-cheese', r.productName||'');
  set('an-lot', r.lot||'');
  set('an-order', '');
  onAnalysisProduct();
  anGuardarBorrador();
  var mo=document.getElementById('an-moisture'); if(mo) mo.focus();
  toast('Analysis prefilled from the run');
}

// El sistema sigue llamando a renderAnalysis() desde otras pantallas
function renderAnalysis(){ renderAnalysisRows(); }

// ---- Exportar la hoja tal como se ve ----
function csvCell(v){
  v = String(v==null?'':v);
  return /[",\n]/.test(v) ? '"'+v.replace(/"/g,'""')+'"' : v;
}
// Lo que bajan todas las listas del sistema. Se sigue llamando CSV por
// historia, pero entrega un .xlsx: el CSV separado por comas se abria corrido
// en los equipos con Windows en español, que separan por punto y coma, y la
// fila entera caia en la primera celda. El CSV crudo queda de repuesto.
function downloadCSV(name, rows){
  if(typeof downloadSheet === 'function'){ downloadSheet(name, rows); return; }
  downloadCSVRaw(name, rows);
}

function downloadCSVRaw(name, rows){
  var csv = rows.map(function(r){ return r.map(csvCell).join(','); }).join('\r\n');
  var a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿'+csv], {type:'text/csv;charset=utf-8'}));
  a.download = String(name||'export').replace(/\.xlsx$/i, '.csv');
  a.click();
  URL.revokeObjectURL(a.href);
}
function exportAnalysisCSV(){
  var list = xlEntryOrder(analysisResults());   // en el orden en que se capturo
  if(!list.length){ toast('Nothing to export for these filters'); return; }
  var out = [['ID','Date','Product','Cheese','Customer','LOT','Prod. date','Order','PO',
              'Moisture','Fat','pH','Tested by','Yeast','Mold','Plate read']];
  list.forEach(function(a){
    out.push([a.seq||'', String(a.date||'').slice(0,10), a.product||'', a.cheese||'', a.customer||'',
      analysisLot(a), a.prodDate||'', a.order||'', a.po||'', a.moisture||'', a.fat||'', a.ph||'',
      a.testedBy||'', a.yeast||'', a.mold||'', String(a.ymAt||'').slice(0,10)]);
  });
  downloadCSV('sample-analysis-'+localDateStr()+'.csv', out);
}
