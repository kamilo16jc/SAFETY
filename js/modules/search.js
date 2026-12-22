// ===== SEARCH =====
// Búsqueda por LOT, número de producto, código de barras o descripción, con
// filtros de fecha, línea, turno y tipo de registro. Devuelve la ficha del
// producto y su historial completo: pesos, bag seal y holds.
var searchQuery = '', searchDone = false;
var sf = {field:'all', from:'', to:'', line:'all', shift:'all', type:'all'};

function readFilters(){
  var g = function(id){ var e=document.getElementById(id); return e ? e.value : ''; };
  searchQuery = (g('search-input')||'').trim();
  sf.field = g('sf-field')||'all';
  sf.from  = g('sf-from');
  sf.to    = g('sf-to');
  sf.line  = g('sf-line')||'all';
  sf.shift = g('sf-shift')||'all';
  sf.type  = g('sf-type')||'all';
}

function anyFilter(){
  return !!(searchQuery || sf.from || sf.to || sf.line!=='all' || sf.shift!=='all');
}

// Los tipos de registro que ofrece el desplegable dependen del modulo
var SEARCH_TYPES = [
  {v:'all',      t:'All records',           k:null},
  {v:'weight',   t:'Weight only',           k:'weights'},
  {v:'seal',     t:'Bag seal only',         k:'seals'},
  {v:'analysis', t:'Sample analysis only',  k:'analysis'},
  {v:'hold',     t:'Holds only',            k:'holds'},
  {v:'capa',     t:'CAPA only',             k:'capa'},
  {v:'shift',    t:'Shift reports only',    k:'shifts'},
  {v:'run',      t:'Production runs only',  k:'runs'},
  {v:'gmp',      t:'GMP audits only',       k:'gmps'},
  {v:'metal',    t:'Metal detector only',   k:'metal'},
  {v:'temp',     t:'Temp & humidity only',  k:'temps'},
  {v:'preop',    t:'Pre-Op inspections only', k:'preop'}
];
function fillSearchTypes(){
  var sel = document.getElementById('sf-type');
  if(!sel) return;
  var cur = sel.value || 'all', keep = false, html = '';
  SEARCH_TYPES.forEach(function(o){
    if(o.k && !scopeHas(o.k)) return;
    if(o.v===cur) keep = true;
    html += '<option value="'+o.v+'">'+o.t+'</option>';
  });
  sel.innerHTML = html;
  sel.value = keep ? cur : 'all';
  if(!keep) sf.type = 'all';
}

function initSearch(){
  fillSearchTypes();
  var i = document.getElementById('search-input');
  if(i) i.value = searchQuery;
  // Los filtros NO buscan solos: escribir una fecha dispara un change por cada
  // pedazo (dd, mm, aaaa) y cada uno se iba a Firestore por historial. Solo
  // marcan que hay algo pendiente; la busqueda la manda el boton o Enter.
  ['sf-field','sf-from','sf-to','sf-line','sf-shift','sf-type'].forEach(function(id){
    var e = document.getElementById(id);
    if(e && !e.oninput) e.oninput = markSearchDirty;
  });
  var q = document.getElementById('search-input');
  if(q && !q.oninput) q.oninput = markSearchDirty;
  searchDirty = false;
  renderSearchDirty();
  renderSearch();
}

// Se cambio un filtro pero todavia no se busco
var searchDirty = false;
function markSearchDirty(){
  if(searchDirty) return;
  searchDirty = true;
  renderSearchDirty();
}
function renderSearchDirty(){
  var el = document.getElementById('search-dirty');
  if(el) el.style.display = searchDirty ? 'block' : 'none';
  var btn = document.getElementById('search-go');
  if(btn) btn.classList.toggle('pending', searchDirty);
}

function runSearch(){
  readFilters();
  searchDirty = false;
  renderSearchDirty();
  if(!anyFilter()){
    searchDone = false;
    toast('Enter a LOT or product, or pick a date, line or shift');
    renderSearch();
    return;
  }
  searchDone = true;
  // Si el filtro pide una fecha anterior a la ventana en vivo (90 días), trae
  // ese historial de Firestore una sola vez antes de pintar los resultados.
  if(sf.from && window.loadHistory){
    window.loadHistory(sf.from, renderSearch);
    return;
  }
  renderSearch();
}

// Trae TODO el historial (para buscar un LOT viejo sin filtro de fecha)
function loadAllHistory(){
  if(!window.loadHistory) return;
  toast('Loading full history…');
  window.loadHistory('1970-01-01', function(){ renderSearch(); });
}

function clearSearch(){
  searchQuery = ''; searchDone = false;
  sf = {field:'all', from:'', to:'', line:'all', shift:'all', type:'all'};
  var i = document.getElementById('search-input');
  if(i){ i.value=''; i.focus(); }
  ['sf-from','sf-to'].forEach(function(id){ var e=document.getElementById(id); if(e) e.value=''; });
  ['sf-field','sf-line','sf-shift','sf-type'].forEach(function(id){ var e=document.getElementById(id); if(e) e.value='all'; });
  searchDirty = false;
  renderSearchDirty();
  renderSearch();
}

function searchOnKey(e){ if(e.key==='Enter') runSearch(); }

// ¿La fecha del registro cae dentro del rango elegido?
function inDateRange(iso){
  var d = String(iso||'').slice(0,10);
  if(!d) return !sf.from && !sf.to;
  if(sf.from && d < sf.from) return false;
  if(sf.to   && d > sf.to)   return false;
  return true;
}

function matchLineShift(r){
  if(sf.line!=='all'  && String(r.line||'')  !== sf.line)  return false;
  if(sf.shift!=='all' && String(r.shift||'') !== sf.shift) return false;
  return true;
}

function searchProduct(q){
  var direct = findProduct(q);
  if(direct) return direct;
  var l = q.toLowerCase();
  return getProducts().filter(function(p){
    return String(p.name||'').toLowerCase().indexOf(l)>-1;
  })[0] || null;
}

function searchResults(){
  var q = searchQuery.trim();
  var l = q.toLowerCase();
  var prod = q ? searchProduct(q) : null;
  var pnum = prod ? String(prod.number).toLowerCase() : '';

  // El texto se busca en el campo elegido (o en todos)
  var textHit = function(r){
    if(!l) return true;
    var lot  = String(r.lot||'').toLowerCase();
    var num  = String(r.product||'').toLowerCase();
    var name = String(r.productName||'').toLowerCase();
    if(sf.field==='lot')     return lot.indexOf(l)>-1;
    if(sf.field==='product') return num.indexOf(l)>-1 || (pnum && num===pnum);
    if(sf.field==='name')    return name.indexOf(l)>-1 || (pnum && num===pnum);
    return lot.indexOf(l)>-1 || num.indexOf(l)>-1 || name.indexOf(l)>-1 || (pnum && num===pnum);
  };
  var keep = function(r){ return textHit(r) && inDateRange(r.date) && matchLineShift(r); };
  var byDate = function(a,b){ return String(b.date||'').localeCompare(String(a.date||'')); };

  var db = getDB();
  var wantW = scopeHas('weights')  && (sf.type==='all' || sf.type==='weight');
  var wantS = scopeHas('seals')    && (sf.type==='all' || sf.type==='seal');
  var wantH = scopeHas('holds')    && (sf.type==='all' || sf.type==='hold');
  var wantC = scopeHas('capa')     && (sf.type==='all' || sf.type==='capa');
  var wantA = scopeHas('analysis') && (sf.type==='all' || sf.type==='analysis');

  return {
    product: prod,
    weights: wantW ? (db.weights||[]).filter(keep).sort(byDate) : [],
    seals:   wantS ? (db.seals||[]).filter(keep).sort(byDate)   : [],
    analysis: wantA ? (db.analysis||[]).filter(function(a){
               var hitTxt = !l ||
                 String(a.product||'').toLowerCase().indexOf(l)>-1 ||
                 String(a.cheese||'').toLowerCase().indexOf(l)>-1 ||
                 String(a.customer||'').toLowerCase().indexOf(l)>-1 ||
                 String(a.order||'').toLowerCase().indexOf(l)>-1 ||
                 String(a.po||'').toLowerCase().indexOf(l)>-1 ||
                 ('#'+String(a.seq||'')).indexOf(l)>-1 ||
                 (pnum && String(a.product||'').toLowerCase()===pnum);
               return hitTxt && inDateRange(a.date);
             }).sort(function(a,b){ return String(b.date||'').localeCompare(String(a.date||'')); }) : [],
    holds:   wantH ? (db.holds||[]).filter(function(h){
               var hitTxt = !l || String(h.lot||'').toLowerCase().indexOf(l)>-1 ||
                            String(h.product||'').toLowerCase().indexOf(l)>-1;
               var hitLine = sf.line==='all' || String(h.line||'')===sf.line;
               return hitTxt && hitLine && inDateRange(h.createdAt);
             }).sort(function(a,b){ return String(b.createdAt||'').localeCompare(String(a.createdAt||'')); }) : [],
    capa:    wantC ? (db.capa||[]).filter(function(c){
               var hitTxt = !l ||
                 String(c.reportNumber||'').toLowerCase().indexOf(l)>-1 ||
                 String(c.lot||'').toLowerCase().indexOf(l)>-1 ||
                 String(c.product||'').toLowerCase().indexOf(l)>-1 ||
                 String(c.productName||'').toLowerCase().indexOf(l)>-1 ||
                 String(c.problem||'').toLowerCase().indexOf(l)>-1 ||
                 (pnum && String(c.product||'').toLowerCase()===pnum);
               return hitTxt && inDateRange(c.capaDate);
             }).sort(function(a,b){ return String(b.capaDate||'').localeCompare(String(a.capaDate||'')); }) : [],
    runs:    (scopeHas('runs') && (sf.type==='all'||sf.type==='run')) ? (db.runs||[]).filter(function(r){
               var hitTxt = !l ||
                 String(r.lot||'').toLowerCase().indexOf(l)>-1 ||
                 String(r.product||'').toLowerCase().indexOf(l)>-1 ||
                 String(r.productName||'').toLowerCase().indexOf(l)>-1 ||
                 (pnum && String(r.product||'').toLowerCase()===pnum);
               return hitTxt && inDateRange(r.date) && matchLineShift(r);
             }).sort(function(a,b){ return String(b.date||'').localeCompare(String(a.date||'')); }) : [],
    // GMP, metal detector y temperaturas no llevan LOT ni producto: con un LOT
    // o producto en la busqueda no salen; el texto busca en lo que si tienen
    gmps:    (scopeHas('gmps') && (sf.type==='all'||sf.type==='gmp')) ? (db.gmps||[]).filter(function(g){
               var hitTxt = !l || sf.field==='lot' || sf.field==='product' ? !l :
                 [gmpDept(g), g.location, g.completedBy, g.verifiedBy, g.comments].some(function(x){ return String(x||'').toLowerCase().indexOf(l)>-1; });
               var hitShift = sf.shift==='all' || String(g.shift||'')===sf.shift;
               return hitTxt && hitShift && inDateRange(g.date);
             }).sort(byDate) : [],
    metal:   (scopeHas('metal') && (sf.type==='all'||sf.type==='metal')) ? (db.metal||[]).filter(function(m){
               var hitTxt = !l || sf.field==='lot' || sf.field==='product' ? !l :
                 [m.line, m.completedBy, m.verifiedBy, m.corrective].some(function(x){ return String(x||'').toLowerCase().indexOf(l)>-1; });
               // la linea del metal detector es texto libre ("Line 3 - MD 2")
               var hitLine = sf.line==='all' || new RegExp('(^|\\D)'+sf.line+'(\\D|$)').test(String(m.line||''));
               return hitTxt && hitLine && inDateRange(m.date);
             }).sort(byDate) : [],
    temps:   (scopeHas('temps') && (sf.type==='all'||sf.type==='temp')) ? (db.temps||[]).filter(function(t){
               // el texto solo encuentra temperaturas por su departamento ("1931W")
               if(l && (sf.field==='lot' || sf.field==='product' || tempDept(t).toLowerCase().indexOf(l) < 0)) return false;
               var hitShift = sf.shift==='all' || String(t.shift||'')===sf.shift;
               return hitShift && inDateRange(t.date);
             }).sort(function(a,b){ return String(b.date||'').localeCompare(String(a.date||'')) ||
                                           String(b.time||'').localeCompare(String(a.time||'')); }) : [],
    // El Pre-Op es del 2o turno y de todo el departamento 1945: no va por linea
    preop:   (scopeHas('preop') && (sf.type==='all'||sf.type==='preop')) ? (db.preop||[]).filter(function(p){
               var notas = Object.keys(p.notes||{}).map(function(k){ return p.notes[k]; });
               var hitTxt = !l || sf.field==='lot' || sf.field==='product' ? !l :
                 [p.area, p.completedBy, p.verifiedBy, p.comments].concat(notas)
                   .some(function(x){ return String(x||'').toLowerCase().indexOf(l)>-1; });
               var hitShift = sf.shift==='all' || String(p.shift||2)===sf.shift;
               return hitTxt && hitShift && inDateRange(p.date);
             }).sort(function(a,b){ return String(b.date||'').localeCompare(String(a.date||'')); }) : [],
    shifts:  (scopeHas('shifts') && (sf.type==='all'||sf.type==='shift')) ? (db.shifts||[]).filter(function(s){
               var hitTxt = !l ||
                 String(s.reportNumber||'').toLowerCase().indexOf(l)>-1 ||
                 String(s.lot||'').toLowerCase().indexOf(l)>-1 ||
                 String(s.product||'').toLowerCase().indexOf(l)>-1 ||
                 String(s.area||'').toLowerCase().indexOf(l)>-1 ||
                 String(s.notes||'').toLowerCase().indexOf(l)>-1 ||
                 (pnum && String(s.product||'').toLowerCase()===pnum);
               var hitLine = sf.line==='all' || String(s.line||'')===sf.line;
               var hitShift = sf.shift==='all' || String(s.shift||'')===sf.shift;
               return hitTxt && hitLine && hitShift && inDateRange(s.date);
             }).sort(function(a,b){ return String(b.date||'').localeCompare(String(a.date||'')); }) : []
  };
}

// Resumen de lo que se está filtrando
function activeFilterChips(){
  var chips = [];
  if(searchQuery){
    var where = {lot:'LOT', product:'Product', name:'Description'}[sf.field] || 'Any field';
    chips.push(where+': '+esc(searchQuery));
  }
  if(sf.from && sf.to)      chips.push(fmtDate(sf.from)+' — '+fmtDate(sf.to));
  else if(sf.from)          chips.push('From '+fmtDate(sf.from));
  else if(sf.to)            chips.push('Up to '+fmtDate(sf.to));
  if(sf.line!=='all')       chips.push('Line '+sf.line);
  if(sf.shift!=='all')      chips.push((sf.shift==='1'?'1st':'2nd')+' shift');
  if(sf.type!=='all')       chips.push((SEARCH_TYPES.filter(function(o){ return o.v===sf.type; })[0]||{}).t || sf.type);
  if(!chips.length) return '';
  return '<div class="filter-chips">'+chips.map(function(c){
    return '<span class="fchip">'+esc(c)+'</span>';
  }).join('')+'<button class="fchip-clear" onclick="clearSearch()">Clear all</button></div>';
}

function fmtDate(iso){
  if(!iso) return '—';
  var d = new Date(String(iso).length<=10 ? iso+'T12:00:00' : iso);
  return isNaN(d) ? '—' : d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
}

function renderSearch(){
  var el = document.getElementById('search-results');
  if(!el) return;

  if(!searchDone){
    el.innerHTML = '<div class="panel"><div class="cd-empty">'+
      'Search by LOT, product number, barcode or description — or filter by date, line, shift or record type — to pull up the product and its full history.'+
      '</div></div>';
    return;
  }

  var r = searchResults();
  window._srch = r;               // lo usan los botones de las formas oficiales
  var total = r.weights.length + r.seals.length + r.holds.length + (r.capa?r.capa.length:0) +
              (r.shifts?r.shifts.length:0) + (r.runs?r.runs.length:0) + (r.analysis?r.analysis.length:0) +
              r.gmps.length + r.metal.length + r.temps.length + (r.preop?r.preop.length:0);
  if(!total && !r.product){
    el.innerHTML = activeFilterChips()+'<div class="panel"><div class="cd-empty">No records match these filters.</div></div>';
    return;
  }

  var scored = r.weights.filter(function(w){ return w.compliance!=null; });
  var avg = scored.length
    ? Math.round(scored.reduce(function(a,w){ return a+w.compliance; },0)/scored.length)
    : null;
  var dates = r.weights.concat(r.seals).concat(r.analysis||[])
              .map(function(x){ return String(x.date||'').slice(0,10); })
              .filter(Boolean).sort();
  var openHolds = r.holds.filter(function(h){ return h.status!=='released' && h.status!=='destroyed'; }).length;

  // Con un filtro de tipo activo sólo se muestra ese historial
  el.innerHTML =
    activeFilterChips() +
    (searchQuery ? productPanel(r.product, searchQuery) : '') +
    traceCard(r) +
    summaryStrip(r, avg, dates, openHolds) +
    ((scopeHas('weights') && (sf.type==='all'||sf.type==='weight')) ? weightPanel(r.weights) : '') +
    ((scopeHas('seals')   && (sf.type==='all'||sf.type==='seal'))   ? sealPanel(r.seals)     : '') +
    gmpPanel(r.gmps) +
    metalPanel(r.metal) +
    preopPanel(r.preop) +
    tempPanel(r.temps) +
    analysisPanel(r.analysis) +
    holdPanel(r.holds) +
    capaPanel(r.capa) +
    shiftPanel(r.shifts) +
    runPanel(r.runs) +
    historyHint();
  renderIcons(el);
}

// Ficha de trazabilidad: junta toda la cadena de un LOT en un solo lugar y,
// sobre todo, señala los HUECOS (lo que falta), que es lo que busca un auditor.
function traceCard(r){
  if(!searchQuery) return '';
  var runs=(r.runs||[]).filter(function(x){ return !x.cancelled; }), w=r.weights||[], s=r.seals||[], holds=r.holds||[], capa=r.capa||[];
  if(!(runs.length+w.length+s.length+holds.length+capa.length)) return '';

  var scored = w.filter(function(x){ return x.compliance!=null; });
  var comp = scored.length ? Math.round(scored.reduce(function(a,x){ return a+x.compliance; },0)/scored.length) : null;
  var openHolds = holds.filter(function(h){ return h.status!=='released' && h.status!=='destroyed'; }).length;
  var labRuns  = runs.filter(function(x){ return x.labSample; });
  var labPend  = labRuns.filter(function(x){ return !x.labSent; }).length;
  var untested = runs.filter(function(x){
    return !(typeof runTestCount==='function' && runTestCount(x).tested);
  }).length;
  var noLot    = runs.filter(function(x){ return !x.lot; }).length;
  var notColl  = runs.filter(function(x){ return !x.collected; }).length;

  var gaps = [];
  if(untested)  gaps.push(untested+' scheduled run(s) with no weight or bag seal record');
  if(notColl)   gaps.push(notColl+' run(s) with no sample collected from the line');
  if(noLot)     gaps.push(noLot+' run(s) without a confirmed LOT');
  if(labPend)   gaps.push(labPend+' lab sample(s) not sent yet');
  if(openHolds) gaps.push(openHolds+' hold case(s) still open');
  // Sin corridas programadas, el aviso de "sin QC" no lo cubre el gap de arriba
  if(!runs.length && !w.length && !s.length) gaps.push('No weight or bag seal records for this LOT');

  var cell = function(label, val, cls){
    return '<div class="trace-cell"><span>'+label+'</span><b'+(cls?' class="'+cls+'"':'')+'>'+val+'</b></div>';
  };

  return '<div class="panel trace-card">'+
    '<div class="trace-head">Traceability · <span class="mono">'+esc(searchQuery)+'</span></div>'+
    '<div class="trace-grid">'+
      cell('Runs', runs.length)+
      cell('Weight', w.length)+
      cell('Bag seal', s.length)+
      cell('Compliance', comp==null?'—':comp+'%', comp==null?'':(comp>=80?'ok':'bad'))+
      cell('Lab sent', labRuns.length ? (labRuns.length-labPend)+'/'+labRuns.length : '—', labPend?'warn':'')+
      cell('Holds', holds.length, openHolds?'bad':'')+
      cell('CAPA', capa.length, capa.length?'warn':'')+
    '</div>'+
    (gaps.length
      ? '<div class="trace-gaps"><b>Gaps to close</b><ul><li>'+gaps.map(function(g){ return esc(g); }).join('</li><li>')+'</li></ul></div>'
      : '<div class="trace-ok">Chain complete — QC records, lab samples and holds all accounted for.</div>')+
  '</div>';
}

// Corridas del Production Schedule que coinciden con la búsqueda: cierra la
// trazabilidad del LOT (qué se programó, si se recogió, testeó y fue al lab).
// Los analisis del laboratorio: las tres medidas y la placa, en una tabla
function analysisPanel(list){
  if(!list || !list.length) return '';
  var v = function(x){ return (x==null || x==='') ? '\u2014' : esc(x); };
  var rows = list.slice(0, SEARCH_LIMIT).map(function(a){
    var plate = (typeof ymState==='function') ? ymState(a) : (a.yeast ? 'done' : 'waiting');
    var pill = plate==='done'  ? '<span class="pill ok">Read</span>'
             : plate==='unplated' ? '<span class="pill">Not plated yet</span>'
             : plate==='ready' ? '<span class="pill bad">Pending · read now</span>'
             : '<span class="pill">Pending · incubating</span>';
    return '<tr class="view-row" onclick="viewAnalysisRecord('+a.id+')">'+
      '<td class="mono code">#'+v(a.seq)+'</td>'+
      '<td>'+fmtDate(a.date)+'</td>'+
      '<td class="mono">'+v(a.product)+'</td>'+
      '<td>'+v(a.cheese)+'</td>'+
      '<td class="soft">'+v(a.customer)+'</td>'+
      '<td class="num mono">'+v(a.moisture)+'</td>'+
      '<td class="num mono">'+v(a.fat)+'</td>'+
      '<td class="num mono">'+v(a.ph)+'</td>'+
      '<td class="num mono">'+v(a.yeast)+'</td>'+
      '<td class="num mono">'+v(a.mold)+'</td>'+
      '<td>'+pill+'</td>'+
      '<td class="view-cell"><span class="view-btn" title="View" data-icon="search"></span></td>'+
    '</tr>';
  }).join('');
  return tablePanel('Sample analysis', list.length, [
    {t:'ID'},{t:'Date'},{t:'Product'},{t:'Cheese'},{t:'Customer'},
    {t:'Moisture',num:true},{t:'Fat',num:true},{t:'pH',num:true},
    {t:'Yeast',num:true},{t:'Mold',num:true},{t:'Plate'},{t:''}
  ], rows, Math.min(list.length, SEARCH_LIMIT));
}

function viewAnalysisRecord(id){
  var a = (getDB().analysis||[]).filter(function(x){ return x.id===id; })[0];
  if(!a){ toast('Analysis not found'); return; }
  var due = (typeof ymDueDate==='function') ? ymDueDate(a) : '';
  var body =
    '<div class="rec-grid">'+
      recRow('Analysis', '<span class="mono">#'+esc(a.seq||'\u2014')+'</span>')+
      recRow('Sample date', fmtDate(a.date))+
      recRow('Product', '<span class="mono">'+esc(a.product||'\u2014')+'</span>')+
      recRow('Cheese', esc(a.cheese||'\u2014'))+
      recRow('Customer', esc(a.customer||'\u2014'))+
      recRow('Production date', esc(a.prodDate||'\u2014'))+
      recRow('Order / PO', esc(a.order||'\u2014')+' / '+esc(a.po||'\u2014'))+
      recRow('Moisture', esc(a.moisture||'\u2014'))+
      recRow('Fat', esc(a.fat||'\u2014'))+
      recRow('pH', esc(a.ph||'\u2014'))+
      recRow('Tested by', esc(a.testedBy||'\u2014'))+
      recRow('Plate made', (typeof ymPlateDay==='function' && ymPlateDay(a)) ? fmtDate(ymPlateDay(a)) : 'Not yet (when Moisture, Fat and pH are tested)')+
      recRow('Plate reads on', due ? fmtDate(due) : '\u2014')+
      recRow('Yeast', esc(a.yeast||'\u2014'))+
      recRow('Mold', esc(a.mold||'\u2014'))+
      recRow('Plate read by', esc(a.ymBy||'\u2014')+(a.ymAt ? ' \u00b7 '+fmtDate(a.ymAt) : ''))+
    '</div>';
  openRecordModal('Sample analysis \u00b7 <span class="mono">#'+esc(a.seq||'')+'</span>', body,
    '');
}

function runPanel(list){
  if(!list || !list.length) return '';
  var yn = function(on){ return on ? '<span class="pill ok">Yes</span>' : '<span class="pill bad">No</span>'; };
  var rows = list.map(function(r){
    var t = (typeof runTestCount==='function') ? runTestCount(r) : {tested:false};
    return '<tr>'+
      '<td class="mono">'+fmtDate(r.date)+'</td>'+
      '<td>'+(r.shift===1?'1st':'2nd')+'</td>'+
      '<td>Line '+esc(r.line)+'</td>'+
      '<td class="mono">'+esc(r.product||'—')+'</td>'+
      '<td>'+esc(r.productName||'—')+(r.cancelled ? ' <span class="tag bad">Cancelled</span>' : runSampleCount(r)>0?' <span class="tag">LAB</span>':'')+'</td>'+
      '<td class="mono code">'+esc(r.lot||'—')+'</td>'+
      '<td>'+yn(r.collected)+'</td>'+
      '<td>'+yn(t.tested)+'</td>'+
      '<td>'+(runSampleCount(r)>0 ? yn(r.labSent) : '<span class="pill">—</span>')+'</td>'+
    '</tr>';
  }).join('');
  return tablePanel('Production runs', list.length, [
    {t:'Date'},{t:'Shift'},{t:'Line'},{t:'Product'},{t:'Description'},{t:'LOT'},
    {t:'Collected'},{t:'Tested'},{t:'Lab sent'}
  ], rows);
}

// Solo los últimos 90 días están cargados en memoria. Si el operador busca un
// LOT antiguo sin filtro de fecha, ofrece traer todo el historial de Firestore.
function historyHint(){
  if(!window.loadHistory || (window.isHistoryFull && window.isHistoryFull())) return '';
  if(sf.from) return '';  // ya se cargó el rango pedido en runSearch
  return '<div class="panel history-hint">'+
    '<span>Showing the last 90 days. Older records aren\'t loaded yet.</span>'+
    '<button class="btn-ghost" onclick="loadAllHistory()">Load full history</button>'+
    '</div>';
}

function shiftPanel(list){
  if(!list || !list.length) return '';
  var stt = {open:'bad', monitoring:'warn', followup:'warn', resolved:'ok', na:''};
  var rows = list.map(function(s){
    return '<tr class="view-row" onclick="viewShiftReport('+s.id+')">'+
      '<td class="mono code">'+esc(s.reportNumber||'—')+'</td>'+
      '<td>'+fmtDate(s.date)+'</td>'+
      '<td>'+(s.shift?(s.shift===1?'1st':'2nd'):'—')+'</td>'+
      '<td>'+esc(s.area||'—')+'</td>'+
      '<td>'+(s.category?'<span class="pill">'+esc(s.category)+'</span>':'—')+'</td>'+
      '<td>'+(s.status?'<span class="pill '+(stt[s.status]||'')+'">'+(window.shiftStatusLabel?shiftStatusLabel(s.status):cap1(s.status))+'</span>':'—')+'</td>'+
      '<td class="soft">'+esc(s.reportedBy||'—')+'</td>'+
      '<td class="view-cell"><span class="row-icos">'+
        '<button class="form-ico" type="button" onclick="event.stopPropagation();viewShiftReport('+s.id+')" '+
          'data-tip="View report" aria-label="View this report"><span data-icon="search"></span></button>'+
        formBtn('exportShiftPDF('+s.id+')', 'shift report')+
      '</span></td>'+
    '</tr>';
  }).join('');
  return tablePanel('Shift reports', list.length, [
    {t:'Report #'},{t:'Date'},{t:'Shift'},{t:'Area'},{t:'Category'},{t:'Status'},{t:'By'},{t:''}
  ], rows);
}

function viewShiftReport(id){
  var s = (getDB().shifts||[]).filter(function(x){ return x.id===id; })[0];
  if(!s){ toast('Report not found'); return; }
  var stt = {open:'bad', monitoring:'warn', followup:'warn', resolved:'ok', na:''};
  var body =
    '<div class="rec-grid">'+
      recRow('Report number', '<span class="mono">'+esc(s.reportNumber||'—')+'</span>')+
      recRow('Date', fmtDate(s.date))+
      recRow('Shift', s.shift?(s.shift===1?'1st':'2nd')+' shift':'—')+
      recRow('Area', esc(s.area||'—'))+
      recRow('Category', s.category?'<span class="pill">'+esc(s.category)+'</span>':'—')+
      recRow('Status', s.status?'<span class="pill '+(stt[s.status]||'')+'">'+(window.shiftStatusLabel?shiftStatusLabel(s.status):cap1(s.status))+'</span>':'—')+
      recRow('Line', s.line ? esc(typeof opsLineaTxt === 'function' ? opsLineaTxt(s.line) : 'Line '+s.line) : '—')+
      recRow('Product', esc(s.product||'—')+(s.productName?' · '+esc(s.productName):''))+
      recRow('Lot', '<span class="mono">'+esc(s.lot||'—')+'</span>')+
      recRow('Follow-up', s.followUp?'<span class="pill warn">Required</span>':'No')+
    '</div>'+
    recBlock('What happened', s.notes)+
    recBlock('Action taken', s.action)+
    '<div class="rec-grid">'+
      recRow('Reported by', esc(s.reportedBy||'—'))+
      recRow('Shift supervisor', esc(s.supervisor||'—'))+
    '</div>';
  var canEdit = (typeof canEditReports==='function') && canEditReports();
  var actions =
    formBtnsModal('exportShiftPDF('+s.id+')', 'Shift report')+
    (canEdit ? recIco('closeRecordModal();goTo(\'screen-shift\');editShift('+s.id+')', 'note', 'Open to edit') : '');
  openRecordModal('Shift report · <span class="mono">'+esc(s.reportNumber||'')+'</span>', body, actions);
}

var SEV_CLS = {major:'bad', moderate:'warn', minimal:''};
var STT_CLS = {open:'bad', progress:'warn', closed:'ok'};
function cap1(s){ return s ? s.charAt(0).toUpperCase()+s.slice(1) : '—'; }

function capaPanel(list){
  if(!list || !list.length) return '';
  var rows = list.map(function(c){
    return '<tr class="view-row" onclick="viewCapaReport('+c.id+')">'+
      '<td class="mono code">'+esc(c.reportNumber||'—')+
        (c.photos&&c.photos.length?' <span class="cp-cnt" data-tip="'+c.photos.length+' photo'+(c.photos.length===1?'':'s')+'" aria-label="'+c.photos.length+' photos"><span data-icon="camera"></span>'+c.photos.length+'</span>':'')+'</td>'+
      '<td>'+(c.severity?'<span class="pill '+(SEV_CLS[c.severity]||'')+'">'+cap1(c.severity)+'</span>':'—')+'</td>'+
      '<td>'+(c.status?'<span class="pill '+(STT_CLS[c.status]||'')+'">'+cap1(c.status)+'</span>':'—')+'</td>'+
      '<td class="mono">'+esc(c.product||'—')+'</td>'+
      '<td class="mono code">'+esc(c.lot||'—')+'</td>'+
      '<td>'+fmtDate(c.capaDate)+'</td>'+
      '<td class="soft">'+esc(c.completedBy||'—')+'</td>'+
      '<td class="view-cell"><span class="row-icos">'+
        '<button class="form-ico" type="button" onclick="event.stopPropagation();viewCapaReport('+c.id+')" '+
          'data-tip="View report" aria-label="View this report"><span data-icon="search"></span></button>'+
        formBtn('exportCapaPDF('+c.id+')', 'Incident &amp; CAPA form')+
      '</span></td>'+
    '</tr>';
  }).join('');
  return tablePanel('Incident & CAPA reports', list.length, [
    {t:'Report #'},{t:'Severity'},{t:'Status'},{t:'Product'},{t:'LOT'},{t:'Date'},{t:'By'},{t:'Form'}
  ], rows);
}

// ===== VISOR DE REGISTROS (modal de sólo lectura) =====
function closeRecordModal(){
  var m = document.getElementById('record-modal');
  if(m) m.style.display = 'none';
  document.body.style.overflow = '';
}

// o.ancho: 'wide' (datos + columna de fotos) o 'mid' (solo datos, en 4
// columnas). Sin o, la ventana angosta de siempre.
function openRecordModal(title, body, actions, o){
  var m = document.getElementById('record-modal');
  if(!m) return;
  var box = m.querySelector('.rec-box');
  if(box) box.className = 'rec-box' + (o && o.ancho ? ' rec-'+o.ancho : '');
  document.getElementById('rec-modal-title').innerHTML = title;
  document.getElementById('rec-modal-body').innerHTML = body;
  document.getElementById('rec-modal-actions').innerHTML = actions || '';
  m.style.display = 'flex';
  document.body.style.overflow = 'hidden';
  renderIcons(m);
}

function recRow(label, value){
  return '<div class="rec-field"><div class="rec-lbl">'+label+'</div>'+
         '<div class="rec-val">'+(value===''||value==null ? '—' : value)+'</div></div>';
}
function recBlock(label, value){
  return '<div class="rec-block"><div class="rec-lbl">'+label+'</div>'+
         '<div class="rec-text">'+(value ? esc(value).replace(/\n/g,'<br>') : '—')+'</div></div>';
}

function viewCapaReport(id){
  var c = (getDB().capa||[]).filter(function(x){ return x.id===id; })[0];
  if(!c){ toast('Report not found'); return; }
  var sevInfo = (typeof CAPA_SEVERITY!=='undefined') ? CAPA_SEVERITY.filter(function(s){return s.key===c.severity;})[0] : null;
  var sevTag  = c.severity ? '<span class="pill '+(SEV_CLS[c.severity]||'')+'">'+cap1(c.severity)+'</span>' : '—';
  var sttTag  = c.status   ? '<span class="pill '+(STT_CLS[c.status]||'')+'">'+cap1(c.status)+'</span>'   : '—';

  var body =
    '<div class="rec-grid">'+
      recRow('Report number', '<span class="mono">'+esc(c.reportNumber||'—')+'</span>')+
      recRow('Date of CAPA', fmtDate(c.capaDate))+
      recRow('Severity', sevTag + (sevInfo?' <span class="rec-hint">investigate '+sevInfo.deadline+'</span>':''))+
      recRow('Status', sttTag)+
      recRow('Product', esc(c.product||'—')+(c.productName?' · '+esc(c.productName):''))+
      recRow('Lot number', '<span class="mono">'+esc(c.lot||'—')+'</span>')+
      recRow('Customer complaint #', esc(c.complaint||'—'))+
      recRow('Created by', esc(c.createdBy||'—')+' · '+fmtDate(c.createdAt))+
    '</div>'+
    recBlock('Problem / Deviation', c.problem)+
    recBlock('Investigation, affected product/area and outcome(s)', c.description)+
    recBlock('Short-term corrective action' + (c.shortDate?' — '+fmtDate(c.shortDate):''), c.shortTerm)+
    recBlock('Long-term corrective / preventative action' + (c.longDate?' — '+fmtDate(c.longDate):''), c.longTerm)+
    '<div class="rec-grid">'+
      recRow('Completed by', esc(c.completedBy||'—'))+
      recRow('Verified by', esc(c.verifiedBy||'—'))+
    '</div>';

  var canEdit = currentUser;
  var actions =
    formBtnsModal('exportCapaPDF('+c.id+')', 'Official form')+
    (canEdit ? recIco('closeRecordModal();goTo(\'screen-capa\');editCapa('+c.id+')', 'note', 'Open to edit') : '');

  // Las fotos, si tiene: a la derecha como en los pesos (capa-photos.js)
  var lado = typeof cpBloqueHTML==='function' ? cpBloqueHTML(c) : '';
  if(lado) body = '<div class="rec-cols"><div class="rec-main">'+body+'</div><div class="rec-side">'+lado+'</div></div>';
  openRecordModal('Incident &amp; CAPA · <span class="mono">'+esc(c.reportNumber||'')+'</span>', body, actions, lado ? {ancho:'wide'} : null);
  if(lado && typeof wpCargarEn==='function') wpCargarEn(document.getElementById('rec-modal-body'));
}

function productPanel(p, q){
  if(!p){
    return '<div class="panel res-panel"><div class="res-head"><span class="res-title">No catalog product matches “'+esc(q)+'”</span></div>'+
      '<div class="cd-empty" style="padding:18px">The records below matched the LOT or the product number written on them.</div></div>';
  }
  var target = (p.target && p.target.min!=null) ? p.target.min.toFixed(2)+' – '+p.target.max.toFixed(2)+' '+unitLabel(pkgUnit({label:p.pkgLabel})) : 'not set';
  var f = function(label, value, strong){
    return '<div class="res-field"><div class="res-lbl">'+label+'</div>'+
           '<div class="res-val'+(strong?' strong':'')+'">'+value+'</div></div>';
  };
  return '<div class="panel res-panel">'+
    '<div class="res-head">'+
      '<span class="res-ico" data-icon="box"></span>'+
      '<span class="res-title">'+esc((p.name || 'Product '+p.number))+'</span>'+
      '<span class="res-sub">Product '+esc(p.number)+'</span>'+
    '</div>'+
    '<div class="res-grid">'+
      f('Product number', esc(p.number), true)+
      f('Description', esc(p.name||'—'))+
      f('Package size', esc(p.pkgLabel||'—'), true)+
      f('Target range', target)+
      f('Bags per case', esc(p.bagsPerCase||'—'))+
      f('Barcode', (p.barcodes||[]).length ? '<span class="tag ok">Linked</span>' : '<span class="tag">Not linked</span>')+
      f('Created by', p.createdBy||'—')+
      f('Added', fmtDate(p.createdAt))+
    '</div>'+
  '</div>';
}

function summaryStrip(r, avg, dates, openHolds){
  var s = function(value, label, cls){
    return '<div class="res-stat"><div class="rs-val'+(cls?' '+cls:'')+'">'+value+'</div><div class="rs-lbl">'+label+'</div></div>';
  };
  // Solo se cuenta lo que este modulo puede ver: desde el laboratorio no tiene
  // sentido una tarjeta de "weight checks" que siempre diria cero.
  var out = '';
  if(scopeHas('weights')){
    out += s(r.weights.length, 'Weight checks');
    out += s(avg==null ? '\u2014' : avg+'<small>%</small>', 'Avg compliance', avg==null?'':avg>=80?'ok':'bad');
  }
  if(scopeHas('seals')) out += s(r.seals.length, 'Bag seal checks');
  if(scopeHas('analysis')){
    var an = r.analysis||[];
    var plates = (typeof ymDone==='function') ? an.filter(ymDone).length : 0;
    out += s(an.length, 'Sample analyses');
    out += s(plates, 'Plates read');
  }
  if(scopeHas('holds')) out += s(openHolds, 'Open holds', openHolds?'bad':'');
  if(scopeHas('runs')){
    var pend = (r.runs||[]).filter(function(x){
      return (typeof runSampleCount==='function' ? runSampleCount(x) : 0) > 0 && !x.collected;
    }).length;
    out += s(pend, 'Samples to collect', pend?'bad':'');
  }
  out += s(dates.length ? fmtDate(dates[0])+' \u2014 '+fmtDate(dates[dates.length-1]) : '\u2014', 'Date range', 'sm');
  return '<div class="res-stats">'+out+'</div>';
}


// Tope de filas por tabla: con filtros amplios hay cientos de registros y
// pintarlos todos deja la pantalla lenta.
var SEARCH_LIMIT = 100;

function tablePanel(title, count, headers, rows, shown, botones){
  var extra = (shown!=null && count>shown)
    ? '<div class="table-note">Showing the '+shown+' most recent of <b>'+count+'</b>. Narrow the dates or the line to see the rest.</div>'
    : '';
  return '<div class="panel res-panel">'+
    '<div class="res-head"><span class="res-title">'+title+'</span>'+
      '<span class="res-count">'+count+' record'+(count===1?'':'s')+'</span>'+
      (botones && count ? '<span class="res-acts">'+botones+'</span>' : '')+'</div>'+
    (count
      ? '<div class="table-scroll"><table class="cat-table"><thead><tr>'+
          headers.map(function(h){ return '<th'+(h.num?' class="num"':'')+'>'+h.t+'</th>'; }).join('')+
        '</tr></thead><tbody>'+rows+'</tbody></table></div>'+extra
      : '<div class="cd-empty" style="padding:18px">No records</div>')+
  '</div>';
}

function weightPanel(list){
  var page = list.slice(0, SEARCH_LIMIT);
  var rows = page.map(function(w){
    var t = recTarget(w);
    var samples = (w.vals||[]).map(function(v){
      var n = parseFloat(v);
      if(isNaN(n)) return '';
      var cls = !t ? '' : (n>=t.min && n<=t.max) ? 'in' : 'out';
      return '<span class="samp '+cls+'">'+n.toFixed(3)+'</span>';
    }).join('');
    var cls = w.compliance==null ? '' : w.compliance>=80 ? 'ok' : 'bad';
    return '<tr class="view-row" onclick="viewWeightRecord('+w.id+')">'+
      '<td class="mono">'+fmtDate(w.date)+'</td>'+
      '<td class="mono">'+(w.time||'—')+'</td>'+
      '<td>Line '+w.line+'</td>'+
      '<td>'+(w.shift===1?'1st':'2nd')+'</td>'+
      '<td class="mono code">'+esc((w.lot||'—'))+'</td>'+
      '<td class="mono">'+esc((w.product||'—'))+'</td>'+
      '<td class="mono">'+esc(w.issue&&WEIGHT_ISSUES[w.issue]?('Issue · '+WEIGHT_ISSUES[w.issue].label):(w.pkgLabel||'—'))+'</td>'+
      '<td class="samples">'+(samples||'—')+'</td>'+
      '<td class="mono num">'+(w.avg!=null?parseFloat(w.avg).toFixed(3):'—')+'</td>'+
      '<td class="num"><span class="numstate '+cls+'">'+compLabel(w.compliance)+'</span></td>'+
      '<td class="soft">'+esc((w.initials||'—'))+'</td>'+
      '<td class="view-cell"><span class="view-btn" title="View / edit" data-icon="search"></span></td>'+
    '</tr>';
  }).join('');
  return tablePanel('Weight history', list.length, [
    {t:'Date'},{t:'Time'},{t:'Line'},{t:'Shift'},{t:'LOT'},{t:'Product'},{t:'Size'},
    {t:'Samples'},{t:'Avg',num:true},{t:'Compliance',num:true},{t:'By'},{t:''}
  ], rows, page.length, formBtn('searchWeightForm()', 'weight &amp; bag seal form'));
}

function sealPanel(list){
  var page = list.slice(0, SEARCH_LIMIT);
  var mark = function(v){
    if(v==='pass') return '<span class="pill ok">PASS</span>';
    if(v==='fail') return '<span class="pill bad">FAIL</span>';
    return '<span class="pill">—</span>';
  };
  var rows = page.map(function(s){
    var c = s.checks||{};
    return '<tr class="view-row" onclick="viewSealRecord('+s.id+')">'+
      '<td class="mono">'+fmtDate(s.date)+'</td>'+
      '<td class="mono">'+(s.time||'—')+'</td>'+
      '<td>Line '+s.line+'</td>'+
      '<td>'+(s.shift===1?'1st':'2nd')+'</td>'+
      '<td class="mono code">'+esc((s.lot||'—'))+'</td>'+
      '<td class="mono">'+esc((s.product||'—'))+'</td>'+
      '<td>'+mark(c['Visual'])+'</td>'+
      '<td>'+mark(c['Dunk Tank'])+'</td>'+
      '<td>'+mark(c['Printing'])+'</td>'+
      '<td class="soft">'+esc((s.initials||'—'))+'</td>'+
      '<td class="view-cell"><span class="view-btn" title="View / edit" data-icon="search"></span></td>'+
    '</tr>';
  }).join('');
  return tablePanel('Bag seal history', list.length, [
    {t:'Date'},{t:'Time'},{t:'Line'},{t:'Shift'},{t:'LOT'},{t:'Product'},
    {t:'Visual'},{t:'Dunk Tank'},{t:'Printing'},{t:'By'},{t:''}
  ], rows, page.length, formBtn('searchWeightForm()', 'weight &amp; bag seal form'));
}

// ===== FORMAS OFICIALES DESDE SEARCH (antes en Reports) =====
// Pesos y bag seal: una sola forma con lo que muestra la busqueda (una hoja
// por fecha + turno + linea + LOT). GMP y metal detector: cada registro su
// forma, con el boton de su fila.
// Solo el icono; lo que hace se lee al pasar el raton (data-tip, nexora-ui.js).
// Cada forma lleva dos: bajar el PDF y mandarla a la impresora (pedido del
// usuario, 13 nov 2026). La impresora llama a la MISMA funcion con
// nxImprimir (word-fill.js): sale la misma forma, al dialogo de imprimir.
// nombre va dentro de un atributo: & como &amp;
function pdfBtn(onclick, nombre){
  return '<button class="form-ico" type="button" onclick="event.stopPropagation();'+onclick+'" '+
    'data-tip="Download PDF · '+nombre+'" aria-label="Download PDF, '+nombre+'"><span data-icon="pdf"></span></button>';
}
function printBtn(onclick, nombre){
  return '<button class="form-ico" type="button" onclick="event.stopPropagation();nxImprimir(function(){ return '+onclick+'; })" '+
    'data-tip="Print · '+nombre+'" aria-label="Print, '+nombre+'"><span data-icon="print"></span></button>';
}
function formBtn(onclick, nombre){ return pdfBtn(onclick, nombre) + printBtn(onclick, nombre); }
// Botones de la ventana del registro: chicos y de solo icono (pedido del
// usuario, 17 nov 2026: "botones mas pequenos, mas minimalistas"). Lo que hace
// cada uno sale al pasar el raton (data-tip). Cerrar es la X de arriba: ya no
// hay boton "Close" abajo. Save queda a la derecha, pequeno.
function recIco(onclick, icono, tip, cls){
  return '<button type="button" class="rec-ico'+(cls ? ' '+cls : '')+'" onclick="'+onclick+'" '+
    'data-tip="'+tip+'" aria-label="'+tip+'"><span data-icon="'+icono+'"></span></button>';
}
function recDelBtn(onclick){ return recIco(onclick, 'trash', 'Delete', 'del'); }
function formBtnsModal(onclick, texto){
  return recIco(onclick, 'pdf', texto+' · PDF') +
    recIco('nxImprimir(function(){ return '+onclick+'; })', 'print', 'Print · '+texto);
}
function searchWeightForm(){
  var r = window._srch || {};
  return sendWeightSealForm(r.weights || [], r.seals || []);
}
// La hoja de un registro de peso o de bag seal: todo lo de su dia de
// produccion, turno y linea (lo mismo que agrupa la forma, wsHojas)
function weightSheetFor(col, id){
  var db = getDB();
  var r = (db[col] || []).filter(function(x){ return String(x.id) === String(id); })[0];
  if(!r || typeof wsDiaProduccion !== 'function') return;
  var k = function(x){ return [wsDiaProduccion(x), String(x.shift || ''), String(x.line || '')].join('|'); };
  var mia = k(r);
  var mismo = function(x){ return k(x) === mia; };
  return sendWeightSealForm((db.weights || []).filter(mismo), (db.seals || []).filter(mismo));
}
function yesNoCount(ans){
  var a = ans || {}, n = 0, no = 0;
  Object.keys(a).forEach(function(k){ if(a[k]){ n++; if(a[k]==='no') no++; } });
  return {n:n, no:no};
}

function gmpPanel(list){
  if(!list.length) return '';
  var page = list.slice(0, SEARCH_LIMIT);
  var rows = page.map(function(g){
    var c = yesNoCount(g.answers);
    return '<tr>'+
      '<td class="mono">'+fmtDate(g.date)+'</td>'+
      '<td>'+(g.shift===1?'1st':g.shift===2?'2nd':'—')+'</td>'+
      '<td>'+esc(gmpDept(g)||g.location||'—')+'</td>'+
      '<td class="mono num">'+c.n+' / '+GMP_ITEMS.length+'</td>'+
      '<td class="num">'+(c.no ? '<span class="pill bad">'+c.no+' NO</span>' : '<span class="pill ok">All yes</span>')+'</td>'+
      '<td class="soft">'+esc(g.completedBy||'—')+'</td>'+
      '<td class="soft">'+esc(g.verifiedBy||'—')+'</td>'+
      '<td class="view-cell"><span class="row-icos">'+formBtn("sendGmpForm('"+String(g.id)+"')", 'GMP audit form')+'</span></td>'+
    '</tr>';
  }).join('');
  return tablePanel('GMP audits', list.length, [
    {t:'Date'},{t:'Shift'},{t:'Department'},{t:'Answered',num:true},{t:'Findings',num:true},
    {t:'Completed by'},{t:'Verified by'},{t:'Form'}
  ], rows, page.length);
}

function metalPanel(list){
  if(!list.length) return '';
  var page = list.slice(0, SEARCH_LIMIT);
  var rows = page.map(function(m){
    var c = yesNoCount(m.answers);
    return '<tr class="view-row" onclick="viewMetalRecord(\''+String(m.id)+'\')">'+
      '<td class="mono">'+fmtDate(m.date)+'</td>'+
      '<td>'+esc(m.line||'—')+'</td>'+
      '<td class="mono">'+esc((m.startTime||'—')+(m.endTime ? ' – '+m.endTime : ''))+'</td>'+
      '<td class="num">'+(c.no ? '<span class="pill bad">'+c.no+' NO</span>' : '<span class="pill ok">All yes</span>')+'</td>'+
      '<td class="desc">'+esc(m.corrective||'—')+'</td>'+
      '<td class="soft">'+esc(m.completedBy||'—')+'</td>'+
      '<td class="soft">'+esc(m.verifiedBy||'—')+'</td>'+
      '<td class="view-cell"><span class="row-icos">'+
        '<button class="form-ico" type="button" onclick="event.stopPropagation();viewMetalRecord(\''+String(m.id)+'\')" '+
          'data-tip="View / edit" aria-label="View or edit this check"><span data-icon="search"></span></button>'+
        formBtn("sendMetalForm('"+String(m.id)+"')", 'metal detector form')+
      '</span></td>'+
    '</tr>';
  }).join('');
  return tablePanel('Metal detector checks', list.length, [
    {t:'Date'},{t:'Line & MD'},{t:'Time'},{t:'Result',num:true},{t:'Corrective action'},
    {t:'Completed by'},{t:'Verified by'},{t:'Form'}
  ], rows, page.length);
}

// ===== VISOR/EDITOR DEL METAL DETECTOR (admin/supervisor editan; el resto ve) =====
function _metalRec(id){ return (getDB().metal||[]).filter(function(x){ return String(x.id)===String(id); })[0]; }

function viewMetalRecord(id){
  var m = _metalRec(id);
  if(!m){ toast('Record not found'); return; }
  var edit = canEditRecords();
  var ans = m.answers || {};
  var marca = function(v){ return v==='yes' ? '<span class="pill ok">YES</span>'
                               : v==='no' ? '<span class="pill bad">NO</span>'
                               : v==='na' ? '<span class="pill">N/A</span>' : '<span class="pill">—</span>'; };
  var body;
  if(edit){
    var preg = MD_QUESTIONS.map(function(q, i){
      var v = ans[i] || '';
      return '<div class="rec-field md-q"><div class="rec-lbl">'+(i+1)+'. '+esc(q)+'</div>'+
        '<div class="rec-edit"><select class="field" id="em-q'+i+'">'+
          '<option value=""'+(v===''?' selected':'')+'>—</option>'+
          '<option value="yes"'+(v==='yes'?' selected':'')+'>Yes</option>'+
          '<option value="no"'+(v==='no'?' selected':'')+'>No</option>'+
          (i === MD_QUESTIONS.length-1 ? '<option value="na"'+(v==='na'?' selected':'')+'>N/A</option>' : '')+
        '</select></div></div>';
    }).join('');
    body =
      '<div class="rec-grid">'+
        recEdit('Date','<input type="date" class="field" id="em-date" value="'+String(m.date||'').slice(0,10)+'">')+
        recEdit('Line and metal detector','<input type="text" class="field" id="em-line" value="'+esc(m.line||'')+'">')+
        recEdit('Start time','<input type="time" class="field" id="em-start" value="'+esc(m.startTime||'')+'">')+
        recEdit('End time','<input type="time" class="field" id="em-end" value="'+esc(m.endTime||'')+'">')+
        recEdit('Completed by','<input type="text" class="field" id="em-completed" value="'+esc(m.completedBy||'')+'">')+
        recEdit('Verified by','<input type="text" class="field" id="em-verified" value="'+esc(m.verifiedBy||'')+'">')+
      '</div>'+
      '<div class="rec-block md-preg">'+preg+'</div>'+
      '<div class="rec-block"><div class="rec-lbl">Corrective actions, training, observations</div>'+
        '<textarea class="field" id="em-corrective" rows="3">'+esc(m.corrective||'')+'</textarea></div>';
  } else {
    body =
      '<div class="rec-grid">'+
        recRow('Date', fmtDate(m.date))+ recRow('Line and metal detector', esc(m.line||'—'))+
        recRow('Start', esc(m.startTime||'—'))+ recRow('End', esc(m.endTime||'—'))+
        recRow('Completed by', esc(m.completedBy||'—'))+ recRow('Verified by', esc(m.verifiedBy||'—'))+
      '</div>'+
      '<div class="rec-block md-preg">'+MD_QUESTIONS.map(function(q, i){
        return '<div class="rec-field md-q"><div class="rec-lbl">'+(i+1)+'. '+esc(q)+'</div><div>'+marca(ans[i])+'</div></div>';
      }).join('')+'</div>'+
      recBlock('Corrective actions', m.corrective);
  }
  var pdf = formBtnsModal("sendMetalForm('"+String(m.id)+"')", 'Official form');
  var actions = edit
    ? saveBtn("saveMetalEdit('"+String(m.id)+"',this)", {texto:'Save'})+ pdf +
      recDelBtn('deleteMetalRecord(\''+String(m.id)+'\')')
    : pdf;
  openRecordModal('Metal detector check · '+esc(m.line||'—'), body, actions);
}

function saveMetalEdit(id, btn){
  if(!canEditRecords()){ toast('Only admins and supervisors can edit'); return; }
  var db = getDB();
  var m = (db.metal||[]).filter(function(x){ return String(x.id)===String(id); })[0];
  if(!m) return;
  var g = function(k){ var e=document.getElementById(k); return e ? e.value.trim() : ''; };
  if(!g('em-line')){ toast('Enter the line and metal detector'); return; }
  m.date        = g('em-date') || m.date;
  m.line        = g('em-line');
  m.startTime   = g('em-start');
  m.endTime     = g('em-end');
  m.completedBy = g('em-completed');
  m.verifiedBy  = g('em-verified');
  m.corrective  = g('em-corrective');
  var ans = {};
  MD_QUESTIONS.forEach(function(_, i){ var v = g('em-q'+i); if(v) ans[i] = v; });
  m.answers = ans;
  m.editedAt = localISOStr();
  m.editedBy = currentUser ? currentUser.name : '—';
  persistRecordEdit('metal', m, db);
  logActivity('metal','Metal detector check edited', 'Line/MD '+m.line+' · '+String(m.date||'').slice(0,10),
    currentUser?currentUser.name:'—');
  closeRecordModal();
  runSearch();
  toast('Record updated');
}

function deleteMetalRecord(id){
  if(!canEditRecords()){ toast('Only admins and supervisors can delete'); return; }
  var m = _metalRec(id);
  if(!m) return;
  if(!confirm('Delete this metal detector check? '+(m.line||'')+' · '+String(m.date||'').slice(0,10)+'. This cannot be undone.')) return;
  removeRecord('metal', m.id, m._fbId);
  logActivity('metal','Metal detector check deleted', 'Line/MD '+(m.line||'—'), currentUser?currentUser.name:'—');
  closeRecordModal();
  runSearch();
  toast('Record deleted');
}

var TEMP_CP = {begin:'Beginning', mid:'Middle', end:'End'};

function tempPanel(list){
  if(!list.length) return '';
  var page = list.slice(0, SEARCH_LIMIT);
  var tip = canEditRecords() ? 'View / edit' : 'View';
  var rows = page.map(function(t){
    return '<tr class="view-row" onclick="viewTempRecord(\''+String(t.id)+'\')">'+
      '<td class="mono">'+fmtDate(t.date)+'</td>'+
      '<td>'+(+t.shift===1?'1st':+t.shift===2?'2nd':'—')+'</td>'+
      '<td>'+esc(tempDept(t))+'</td>'+
      '<td>'+esc(TEMP_CP[t.checkpoint]||t.checkpoint||'—')+'</td>'+
      '<td class="mono">'+esc(t.time||'—')+'</td>'+
      '<td class="mono num">'+esc(t.temp||'—')+'</td>'+
      '<td class="mono num">'+esc(t.chop||'—')+'</td>'+
      '<td class="mono num">'+esc(t.plat||'—')+'</td>'+
      '<td class="mono num">'+esc(t.line6||'—')+'</td>'+
      '<td class="soft">'+esc(t.completedBy||'—')+'</td>'+
      '<td class="view-cell"><button class="form-ico" type="button" onclick="event.stopPropagation();viewTempRecord(\''+String(t.id)+'\')" '+
        'data-tip="'+tip+'" aria-label="'+tip+' this checkpoint"><span data-icon="search"></span></button></td>'+
    '</tr>';
  }).join('');
  return tablePanel('Temperature & humidity', list.length, [
    {t:'Date'},{t:'Shift'},{t:'Department'},{t:'Checkpoint'},{t:'Time'},{t:'Temp',num:true},{t:'Chopping %RH',num:true},
    {t:'Platform %RH',num:true},{t:'Line 6 %RH',num:true},{t:'Initials'},{t:'View'}
  ], rows, page.length);
}

// ===== VISOR/EDITOR DE TEMPERATURA Y HUMEDAD =====
// Un checkpoint ya guardado solo se corrige aqui (admin/supervisor); la
// pantalla de captura lo deja bloqueado y manda a Search.
function _tempRec(id){ return (getDB().temps||[]).filter(function(x){ return String(x.id)===String(id); })[0]; }

function viewTempRecord(id){
  var t = _tempRec(id);
  if(!t){ toast('Record not found'); return; }
  var edit = canEditRecords();
  var turno = +t.shift===1 ? '1st' : +t.shift===2 ? '2nd' : '—';
  var body;
  if(edit){
    var cps = ['begin','mid','end'];
    if(t.checkpoint && cps.indexOf(t.checkpoint) < 0) cps.push(t.checkpoint);
    var cpSel = cps.map(function(cp){
      return '<option value="'+esc(cp)+'"'+(t.checkpoint===cp?' selected':'')+'>'+esc(TEMP_CP[cp]||cp)+'</option>';
    }).join('');
    var num = function(id, v, ph){
      return '<input type="text" class="field mono" id="'+id+'" inputmode="decimal" placeholder="'+ph+'" value="'+esc(v||'')+'">';
    };
    body =
      '<div class="rec-grid">'+
        recEdit('Date','<input type="date" class="field" id="et-date" value="'+String(t.date||'').slice(0,10)+'">')+
        recEdit('Shift','<select class="field" id="et-shift">'+shiftOpts(+t.shift)+'</select>')+
        recEdit('Department','<select class="field" id="et-dept">'+getDepts().map(function(d){
          return '<option value="'+d+'"'+(tempDept(t)===d?' selected':'')+'>'+d+'</option>'; }).join('')+'</select>')+
        recEdit('Checkpoint','<select class="field" id="et-cp">'+cpSel+'</select>')+
        recEdit('Time','<input type="time" class="field" id="et-time" value="'+esc(t.time||'')+'">')+
        recEdit('Temperature · °F', num('et-temp', t.temp, '°F'))+
        recEdit('Chopping area · %RH', num('et-chop', t.chop, '%'))+
        recEdit('Under platform · %RH', num('et-plat', t.plat, '%'))+
        recEdit('Line 6 &amp; grilling · %RH', num('et-line6', t.line6, '%'))+
        recEdit('Completed by','<input type="text" class="field" id="et-completed" value="'+esc(t.completedBy||'')+'">')+
      '</div>'+
      '<div class="rec-block"><div class="rec-lbl">Comments · corrective actions</div>'+
        '<textarea class="field" id="et-comments" rows="2">'+esc(t.comments||'')+'</textarea></div>';
  } else {
    body =
      '<div class="rec-grid">'+
        recRow('Date', fmtDate(t.date))+ recRow('Shift', turno)+
        recRow('Department', esc(tempDept(t)))+
        recRow('Checkpoint', esc(TEMP_CP[t.checkpoint]||t.checkpoint||'—'))+ recRow('Time', esc(t.time||'—'))+
        recRow('Temperature', t.temp ? esc(t.temp)+' °F' : '—')+
        recRow('Chopping area', t.chop ? esc(t.chop)+' %' : '—')+
        recRow('Under platform', t.plat ? esc(t.plat)+' %' : '—')+
        recRow('Line 6 &amp; grilling', t.line6 ? esc(t.line6)+' %' : '—')+
        recRow('Completed by', esc(t.completedBy||'—'))+
      '</div>'+
      recBlock('Comments', t.comments);
  }
  var borrar = (typeof canDeleteRecords==='function') ? canDeleteRecords() : edit;
  var actions = edit
    ? saveBtn("saveTempEdit('"+String(t.id)+"',this)", {texto:'Save'})+
      (borrar ? recDelBtn('deleteTempRecord(\''+String(t.id)+'\')') : '')
    : '';
  openRecordModal('Temperature &amp; humidity · '+esc(tempDept(t))+' · '+esc(TEMP_CP[t.checkpoint]||t.checkpoint||'—')+' · '+turno+' shift', body, actions);
}

function saveTempEdit(id, btn){
  if(!canEditRecords()){ toast('Only admins and supervisors can edit'); return; }
  var db = getDB();
  var t = (db.temps||[]).filter(function(x){ return String(x.id)===String(id); })[0];
  if(!t) return;
  var g = function(k){ var e=document.getElementById(k); return e ? e.value.trim() : ''; };
  var date = g('et-date') || t.date, shift = parseInt(g('et-shift')) || t.shift, cp = g('et-cp') || t.checkpoint;
  var dept = esDept(g('et-dept')) ? g('et-dept') : tempDept(t);

  // Un checkpoint por fecha, turno y departamento: no se puede mover encima de otro ya tomado
  var otro = db.temps.filter(function(x){
    return String(x.id)!==String(t.id) && x.date===date && +x.shift===+shift && tempDept(x)===dept && x.checkpoint===cp;
  })[0];
  if(otro){ toast((TEMP_CP[cp]||cp)+' is already recorded for '+dept+', '+fmtDate(date)+', '+(shift===1?'1st':'2nd')+' shift'); return; }

  // Las lecturas son numeros (con coma o punto); vacias se permiten
  var lect = {temp:'Temperature', chop:'Chopping area', plat:'Under platform', line6:'Line 6 & grilling'}, vals = {};
  for(var k in lect){
    var v = g('et-'+k).replace(',', '.');
    if(v && isNaN(Number(v))){ toast(lect[k]+' must be a number'); return; }
    vals[k] = v;
  }

  t.date        = date;
  t.shift       = shift;
  t.dept        = dept;
  t.checkpoint  = cp;
  t.time        = g('et-time');
  t.temp        = vals.temp;
  t.chop        = vals.chop;
  t.plat        = vals.plat;
  t.line6       = vals.line6;
  t.completedBy = g('et-completed');
  t.comments    = g('et-comments');
  t.editedAt = localISOStr();
  t.editedBy = currentUser ? currentUser.name : '—';
  persistRecordEdit('temps', t, db);
  logActivity('temp','Temp & Humidity edited',
    (TEMP_CP[cp]||cp)+' · '+dept+' · Shift '+(shift===1?'1st':'2nd')+' · '+date, currentUser?currentUser.name:'—');
  closeRecordModal();
  runSearch();
  toast('Record updated');
}

function deleteTempRecord(id){
  if(typeof canDeleteRecords==='function' ? !canDeleteRecords() : !canEditRecords()){
    toast('You are not allowed to delete records'); return; }
  var t = _tempRec(id);
  if(!t) return;
  if(!confirm('Delete this temperature & humidity checkpoint? '+(TEMP_CP[t.checkpoint]||t.checkpoint||'')+' · '+
              String(t.date||'').slice(0,10)+'. This cannot be undone.')) return;
  removeRecord('temps', t.id, t._fbId);
  logActivity('temp','Temp & Humidity deleted', (TEMP_CP[t.checkpoint]||t.checkpoint||'—')+' · '+String(t.date||'').slice(0,10),
    currentUser?currentUser.name:'—');
  closeRecordModal();
  runSearch();
  toast('Record deleted');
}

// ===== PRE-OP 2nd SHIFT (SQF # 11.2.E.A.1) =====
function _preopMalas(p){ return PREOP_ITEMS.filter(function(_, i){ return (p.answers||{})[i] === 'no'; }).length; }
function _preopRespondidas(p){ return PREOP_ITEMS.filter(function(_, i){ return (p.answers||{})[i]; }).length; }
var _PO_DIA = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
function _preopDia(iso){ var d = new Date(String(iso||'').slice(0,10)+'T12:00:00'); return isNaN(d) ? '—' : _PO_DIA[d.getDay()]; }

function preopPanel(list){
  if(!list || !list.length) return '';
  var page = list.slice(0, SEARCH_LIMIT);
  var tip = canEditRecords() ? 'View / edit' : 'View';
  var rows = page.map(function(p){
    var malas = _preopMalas(p), nota = (p.answers||{})[PREOP_RATE];
    return '<tr class="view-row" onclick="viewPreopRecord(\''+String(p.id)+'\')">'+
      '<td class="mono">'+fmtDate(p.date)+'</td>'+
      '<td>'+_preopDia(p.date)+'</td>'+
      '<td class="mono num">'+_preopRespondidas(p)+' / '+PREOP_ITEMS.length+'</td>'+
      '<td class="num">'+(malas ? '<span class="pill bad">'+malas+' NO</span>' : '<span class="pill ok">All OK</span>')+'</td>'+
      '<td class="mono num">'+(nota ? (nota==='na' ? 'N/A' : esc(nota)) : '—')+'</td>'+
      '<td class="soft">'+esc(p.completedBy||'—')+'</td>'+
      '<td class="soft">'+esc(p.verifiedBy||'—')+'</td>'+
      '<td class="view-cell"><span class="row-icos">'+
        '<button class="form-ico" type="button" onclick="event.stopPropagation();viewPreopRecord(\''+String(p.id)+'\')" '+
          'data-tip="'+tip+'" aria-label="'+tip+' this inspection"><span data-icon="search"></span></button>'+
        formBtn("preopFormFor('"+String(p.id)+"')", 'Pre-Op form of that week')+
      '</span></td>'+
    '</tr>';
  }).join('');
  return tablePanel('Pre-Op inspections · 2nd shift', list.length, [
    {t:'Date'},{t:'Day'},{t:'Answered',num:true},{t:'Findings',num:true},
    {t:'Waste (1-10)',num:true},{t:'Completed by'},{t:'QA'},{t:'Form'}
  ], rows, page.length, formBtn('searchPreopForm()', 'Pre-Op form, every week shown'));
}

// ===== VISOR/EDITOR DEL PRE-OP (admin/supervisor editan; el resto ve) =====
// Como las temperaturas: una inspeccion guardada solo se corrige aqui.
function _preopRec(id){ return (getDB().preop||[]).filter(function(x){ return String(x.id)===String(id); })[0]; }

function viewPreopRecord(id){
  var p = _preopRec(id);
  if(!p){ toast('Record not found'); return; }
  var edit = canEditRecords();
  var ans = p.answers || {}, notes = p.notes || {};
  var marca = function(i, v){
    if(i === PREOP_RATE) return v ? '<span class="pill">'+(v==='na' ? 'N/A' : esc(v)+' / 10')+'</span>' : '<span class="pill">—</span>';
    return v==='yes' ? '<span class="pill ok">YES</span>' : v==='no' ? '<span class="pill bad">NO</span>'
         : v==='na' ? '<span class="pill">N/A</span>' : '<span class="pill">—</span>';
  };
  var body;
  if(edit){
    var preg = PREOP_ITEMS.map(function(q, i){
      var v = ans[i] || '', ops;
      if(i === PREOP_RATE){
        ops = '<option value="">—</option>';
        for(var n = 10; n >= 1; n--) ops += '<option value="'+n+'"'+(v===String(n)?' selected':'')+'>'+n+'</option>';
        ops += '<option value="na"'+(v==='na'?' selected':'')+'>N/A</option>';
      } else {
        ops = '<option value=""'+(v===''?' selected':'')+'>—</option>'+
              '<option value="yes"'+(v==='yes'?' selected':'')+'>Yes</option>'+
              '<option value="no"'+(v==='no'?' selected':'')+'>No</option>'+
              '<option value="na"'+(v==='na'?' selected':'')+'>N/A</option>';
      }
      return '<div class="rec-field md-q"><div class="rec-lbl">'+(i+1)+'. '+esc(q)+'</div>'+
        '<div class="rec-edit"><select class="field" id="ep-q'+i+'">'+ops+'</select></div>'+
        (i === PREOP_RATE ? '' : '<input type="text" class="field po-ed-note" id="ep-n'+i+'" placeholder="Corrective action (if NO)" value="'+esc(notes[i]||'')+'">')+
      '</div>';
    }).join('');
    body =
      '<div class="rec-grid">'+
        recEdit('Date','<input type="date" class="field" id="ep-date" value="'+String(p.date||'').slice(0,10)+'">')+
        recRow('Line / area', esc(PREOP_AREA))+
        recEdit('Completed by','<input type="text" class="field" id="ep-completed" value="'+esc(p.completedBy||'')+'">')+
        recEdit('QA daily verification (initials)','<input type="text" class="field" id="ep-verified" value="'+esc(p.verifiedBy||'')+'">')+
      '</div>'+
      '<div class="rec-block md-preg">'+preg+'</div>'+
      '<div class="rec-block"><div class="rec-lbl">Comments</div>'+
        '<textarea class="field" id="ep-comments" rows="2">'+esc(p.comments||'')+'</textarea></div>';
  } else {
    body =
      '<div class="rec-grid">'+
        recRow('Date', fmtDate(p.date)+' · '+_preopDia(p.date))+ recRow('Line / area', esc(PREOP_AREA))+
        recRow('Completed by', esc(p.completedBy||'—'))+ recRow('QA verification', esc(p.verifiedBy||'—'))+
      '</div>'+
      '<div class="rec-block md-preg">'+PREOP_ITEMS.map(function(q, i){
        return '<div class="rec-field md-q"><div class="rec-lbl">'+(i+1)+'. '+esc(q)+
          (notes[i] ? '<div class="rec-hint">'+esc(notes[i])+'</div>' : '')+'</div><div>'+marca(i, ans[i])+'</div></div>';
      }).join('')+'</div>'+
      recBlock('Comments', p.comments);
  }
  var pdf = formBtnsModal("preopFormFor('"+String(p.id)+"')", 'Official form (week)');
  var borrar = (typeof canDeleteRecords==='function') ? canDeleteRecords() : edit;
  var actions = edit
    ? saveBtn("savePreopEdit('"+String(p.id)+"',this)", {texto:'Save'})+ pdf +
      (borrar ? recDelBtn('deletePreopRecord(\''+String(p.id)+'\')') : '')
    : pdf;
  openRecordModal('Pre-Op inspection · '+fmtDate(p.date), body, actions);
}

function savePreopEdit(id, btn){
  if(!canEditRecords()){ toast('Only admins and supervisors can edit'); return; }
  var db = getDB();
  var p = (db.preop||[]).filter(function(x){ return String(x.id)===String(id); })[0];
  if(!p) return;
  var g = function(k){ var e=document.getElementById(k); return e ? e.value.trim() : ''; };
  var fecha = g('ep-date') || p.date;
  // Una inspeccion por dia: no se puede mover encima de otra
  var otra = db.preop.filter(function(x){
    return String(x.id)!==String(p.id) && String(x.date||'').slice(0,10)===fecha;
  })[0];
  if(otra){ toast('There is already a Pre-Op on '+fmtDate(fecha)); return; }
  var ans = {}, notes = {}, sinNota = 0;
  PREOP_ITEMS.forEach(function(_, i){
    var v = g('ep-q'+i);
    if(v) ans[i] = v;
    var n = g('ep-n'+i);
    if(v === 'no'){ if(n) notes[i] = n; else sinNota++; }
  });
  if(sinNota){ toast('Write the corrective action for every item answered NO'); return; }
  p.date        = fecha;
  p.area        = PREOP_AREA;
  p.answers     = ans;
  p.notes       = notes;
  p.completedBy = g('ep-completed');
  p.verifiedBy  = g('ep-verified');
  p.comments    = g('ep-comments');
  p.editedAt = localISOStr();
  p.editedBy = currentUser ? currentUser.name : '—';
  persistRecordEdit('preop', p, db);
  logActivity('preop','Pre-Op inspection edited', fecha, currentUser?currentUser.name:'—');
  closeRecordModal();
  runSearch();
  toast('Record updated');
}

function deletePreopRecord(id){
  if(typeof canDeleteRecords==='function' ? !canDeleteRecords() : !canEditRecords()){
    toast('You are not allowed to delete records'); return; }
  var p = _preopRec(id);
  if(!p) return;
  if(!confirm('Delete the Pre-Op inspection of '+String(p.date||'').slice(0,10)+'? This cannot be undone.')) return;
  removeRecord('preop', p.id, p._fbId);
  logActivity('preop','Pre-Op inspection deleted', String(p.date||'').slice(0,10), currentUser?currentUser.name:'—');
  closeRecordModal();
  runSearch();
  toast('Record deleted');
}

// "Today's log" de las pantallas de captura: Search con la fecha de hoy y ese
// tipo (o con la fecha y el turno que se le pasen)
function openTodayLog(tipo, fecha, turno){
  goTo('screen-lotsearch');
  var dia = fecha || localDateStr();
  var set = function(id, v){ var e = document.getElementById(id); if(e) e.value = v; };
  set('search-input', ''); set('sf-field', 'all'); set('sf-from', dia); set('sf-to', dia);
  set('sf-line', 'all'); set('sf-shift', turno ? String(turno) : 'all');
  var t = document.getElementById('sf-type');
  if(t){ t.value = tipo || 'all'; if(t.value !== (tipo || 'all')) t.value = 'all'; }
  runSearch();
}

// ===== VISOR/EDITOR DE PESO Y SELLO (admin/supervisor editan; el resto solo ve) =====
// Lo que el administrador le haya marcado a la persona manda sobre el rol
function canEditRecords(){
  return (typeof canEditReports==='function') ? canEditReports()
       : !!currentUser && (currentUser.role==='admin' || currentUser.role==='supervisor');
}

function shiftOpts(sel){
  return '<option value="1"'+(sel===1?' selected':'')+'>1st shift</option>'+
         '<option value="2"'+(sel===2?' selected':'')+'>2nd shift</option>';
}
function lineOpts(sel){
  var o='';
  for(var i=1;i<=6;i++) o+='<option value="'+i+'"'+(String(sel)===String(i)?' selected':'')+'>Line '+i+'</option>';
  return o;
}

function viewWeightRecord(id){
  var w = (getDB().weights||[]).filter(function(x){ return x.id===id; })[0];
  if(!w){ toast('Record not found'); return; }
  var edit = canEditRecords();
  var t = recTarget(w);
  var cls = w.compliance==null ? '' : w.compliance>=80 ? 'ok' : 'bad';

  // Un registro de línea parada (Line down, On break, Labeling) no lleva pesos:
  // se hizo justamente porque no se pudo pesar. Al corregirle la hora no se le
  // pueden pedir samples ni paquete, que no los tiene ni los va a tener.
  var issue = w.issue ? (WEIGHT_ISSUES[w.issue] || {label:cap1(w.issue)}) : null;

  var body;
  if(edit && issue){
    body =
      '<div class="rec-grid">'+
        recRow('Line status', '<span class="pill bad">'+esc(issue.label)+'</span>')+
        recEdit('Date','<input type="date" class="field" id="ew-date" value="'+(String(w.date).slice(0,10))+'">')+
        recEdit('Time','<input type="time" class="field" id="ew-time" value="'+(w.time||'')+'">')+
        recEdit('Line','<select class="field" id="ew-line">'+lineOpts(w.line)+'</select>')+
        recEdit('Shift','<select class="field" id="ew-shift">'+shiftOpts(w.shift)+'</select>')+
        recEdit('Initials','<input type="text" class="field" id="ew-initials" value="'+esc(w.initials||'')+'">')+
      '</div>'+
      '<div class="rec-block"><div class="rec-lbl">Comments</div>'+
        '<textarea class="field" id="ew-comments" rows="2">'+esc(w.comments||'')+'</textarea>'+
        '<div class="rec-hint">No weights were taken on this record, so there is nothing to '+
        'recalculate.</div></div>';
  } else if(edit){
    var pkgSel = PKGS.map(function(p,i){ return '<option value="'+i+'"'+(w.pkg===i?' selected':'')+'>'+p.label+'</option>'; }).join('');
    if(w.pkg==null && w.pkgLabel) pkgSel += '<option value="keep" selected>'+esc(w.pkgLabel)+' (keep)</option>';
    var samps = '';
    for(var i=0;i<5;i++){
      var v = (w.vals&&w.vals[i]!=null) ? w.vals[i] : '';
      samps += '<input type="text" class="field mono" data-sample="'+i+'" inputmode="decimal" placeholder="Sample '+(i+1)+'" value="'+v+'" style="margin:0">';
    }
    body =
      '<div class="rec-grid">'+
        recEdit('Date','<input type="date" class="field" id="ew-date" value="'+(String(w.date).slice(0,10))+'">')+
        recEdit('Time','<input type="time" class="field" id="ew-time" value="'+(w.time||'')+'">')+
        recEdit('Line','<select class="field" id="ew-line">'+lineOpts(w.line)+'</select>')+
        recEdit('Shift','<select class="field" id="ew-shift">'+shiftOpts(w.shift)+'</select>')+
        recEdit('Package size','<select class="field" id="ew-pkg">'+pkgSel+'</select>')+
        recEdit('Initials','<input type="text" class="field" id="ew-initials" value="'+esc(w.initials||'')+'">')+
        recEdit('Product #','<input type="text" class="field" id="ew-product" value="'+esc(w.product||'')+'">')+
        recEdit('LOT','<input type="text" class="field" id="ew-lot" value="'+esc(w.lot||'')+'">')+
      '</div>'+
      '<div class="rec-block"><div class="rec-lbl">Samples ('+unitLabel(recUnit(w))+')</div>'+
        '<div class="samp-edit">'+samps+'</div>'+
        '<div class="rec-hint">Compliance is recalculated from these against the target range.</div></div>'+
      '<div class="rec-block"><div class="rec-lbl">Comments</div>'+
        '<textarea class="field" id="ew-comments" rows="2">'+esc(w.comments||'')+'</textarea></div>';
  } else if(issue){
    body =
      '<div class="rec-grid">'+
        recRow('Line status', '<span class="pill bad">'+esc(issue.label)+'</span>')+
        recRow('Date', fmtDate(w.date))+ recRow('Time', w.time||'—')+
        recRow('Line', 'Line '+w.line)+ recRow('Shift', w.shift===1?'1st':'2nd')+
        recRow('By', esc(w.initials||'—'))+
      '</div>'+
      recBlock('Comments', w.comments);
  } else {
    var sampTxt = (w.vals||[]).map(function(v){ return parseFloat(v).toFixed(3); }).join(' · ');
    body =
      '<div class="rec-grid">'+
        recRow('Date', fmtDate(w.date))+ recRow('Time', w.time||'—')+
        recRow('Line', 'Line '+w.line)+ recRow('Shift', w.shift===1?'1st':'2nd')+
        recRow('Package', esc(w.pkgLabel||'—'))+ recRow('Target', t?t.min.toFixed(2)+' – '+t.max.toFixed(2)+' '+unitLabel(recUnit(w)):'not set')+
        recRow('Product', esc(w.product||'—'))+ recRow('LOT', '<span class="mono">'+esc(w.lot||'—')+'</span>')+
        recRow('Average', w.avg!=null?parseFloat(w.avg).toFixed(3):'—')+
        recRow('Compliance', '<span class="numstate '+cls+'">'+compLabel(w.compliance)+'</span>')+
        recRow('By', esc(w.initials||'—'))+
      '</div>'+
      recBlock('Samples ('+unitLabel(recUnit(w))+')', sampTxt)+
      recBlock('Comments', w.comments);
  }

  var actions = edit
    ? saveBtn("saveWeightEdit("+w.id+",this)", {texto:'Save'})+
      formBtnsModal("weightSheetFor('weights',"+w.id+")", 'Official form')+
      recDelBtn('deleteWeightRecord('+w.id+')')
    : formBtnsModal("weightSheetFor('weights',"+w.id+")", 'Official form');
  // La foto, si la tiene: se pide al abrir (ver js/modules/weight-photo.js).
  // Ventana horizontal (pedido del usuario, 17 nov 2026: que se vea todo sin
  // bajar): los datos a la izquierda y el LOT check con las fotos a la derecha.
  var lado = typeof wpBloqueHTML==='function' ? wpBloqueHTML(w) : '';
  body = '<div class="rec-cols"><div class="rec-main">'+body+'</div>'+
    (lado ? '<div class="rec-side">'+lado+'</div>' : '')+'</div>';
  openRecordModal((issue ? 'Line status record' : 'Weight record')+
    (w.lot?' · LOT '+esc(w.lot):''), body, actions, {ancho: lado ? 'wide' : 'mid'});
  if(typeof wpCargarEn==='function') wpCargarEn(document.getElementById('rec-modal-body'));
}

function recEdit(label, control){
  return '<div class="rec-field"><div class="rec-lbl">'+label+'</div>'+
         '<div class="rec-edit">'+control+'</div></div>';
}

function saveWeightEdit(id, btn){
  var db = getDB();
  var w = (db.weights||[]).filter(function(x){ return x.id===id; })[0];
  if(!w) return;
  var g = function(k){ var e=document.getElementById(k); return e?e.value.trim():''; };

  // Línea parada: no hay pesos que pedir ni compliance que recalcular. Se
  // corrige la hora, la línea, el turno, las iniciales o el comentario y ya.
  if(w.issue){
    w.date     = isoFromDateTime(g('ew-date'), g('ew-time'));
    w.time     = g('ew-time');
    w.line     = parseInt(g('ew-line'))||w.line;
    w.shift    = parseInt(g('ew-shift'))||w.shift;
    w.initials = g('ew-initials');
    w.comments = g('ew-comments');
    persistRecordEdit('weights', w, db);
    var info = WEIGHT_ISSUES[w.issue] || {label:w.issue};
    logActivity('weight','Line status record edited',
      'Line '+w.line+' · '+info.label+' · '+(w.time||'—'),
      currentUser?currentUser.name:'—');
    closeRecordModal();
    runSearch();
    toast('Record updated');
    return;
  }

  var vals = [];
  document.querySelectorAll('#rec-modal-body [data-sample]').forEach(function(inp){
    var n = parseFloat(inp.value.replace(',','.'));
    if(!isNaN(n)) vals.push(n);
  });
  if(!vals.length){ toast('Enter at least one sample'); return; }

  var pkgVal = document.getElementById('ew-pkg').value;
  if(pkgVal!=='keep'){ w.pkg = parseInt(pkgVal); w.pkgLabel = PKGS[w.pkg].label; w.target = {min:PKGS[w.pkg].min,max:PKGS[w.pkg].max}; }
  var t = recTarget(w);
  var hasT = t && t.min!=null;
  var pass = hasT ? vals.filter(function(v){ return v>=t.min && v<=t.max; }).length : null;

  w.date       = isoFromDateTime(g('ew-date'), g('ew-time'));
  w.time       = g('ew-time');
  w.line       = parseInt(g('ew-line'))||w.line;
  w.shift      = parseInt(g('ew-shift'))||w.shift;
  w.product    = g('ew-product');
  w.productName= (findProduct(g('ew-product'))||{}).name || '';
  w.lot        = g('ew-lot');
  w.initials   = g('ew-initials');
  w.comments   = g('ew-comments');
  w.vals       = vals;
  w.total      = vals.length;
  w.avg        = vals.reduce(function(a,b){return a+b;},0)/vals.length;
  w.pass       = pass;
  w.compliance = hasT ? Math.round((pass/vals.length)*100) : null;

  persistRecordEdit('weights', w, db);
  logActivity('weight','Weight record edited',
    'Line '+w.line+' · '+(w.shift===1?'1st':'2nd')+' · LOT '+(w.lot||'—')+' · '+compLabel(w.compliance),
    currentUser?currentUser.name:'—');
  closeRecordModal();
  runSearch();
  toast('Record updated');
}

function deleteWeightRecord(id){
  if(typeof canDeleteRecords==='function' && !canDeleteRecords()){
    toast('You are not allowed to delete records'); return; }
  var w = (getDB().weights||[]).filter(function(x){ return x.id===id; })[0];
  if(!w) return;
  if(!confirm('Delete this weight record? Line '+w.line+' · '+(w.lot?'LOT '+w.lot:'no LOT')+'. This cannot be undone.')) return;
  removeRecord('weights', id, w._fbId);
  logActivity('weight','Weight record deleted', 'Line '+w.line+(w.lot?' · LOT '+w.lot:''), currentUser?currentUser.name:'—');
  closeRecordModal();
  runSearch();
  toast('Record deleted');
}

function viewSealRecord(id){
  var s = (getDB().seals||[]).filter(function(x){ return x.id===id; })[0];
  if(!s){ toast('Record not found'); return; }
  var edit = canEditRecords();
  var c = s.checks||{};
  var mark = function(v){ return v==='pass'?'<span class="pill ok">PASS</span>':v==='fail'?'<span class="pill bad">FAIL</span>':'<span class="pill">—</span>'; };

  var body;
  if(edit){
    var chk = function(name, id){
      var v = c[name]||'';
      return '<div class="rec-field"><div class="rec-lbl">'+name+'</div>'+
        '<div class="rec-edit"><select class="field" id="'+id+'">'+
          '<option value=""'+(v===''?' selected':'')+'>—</option>'+
          '<option value="pass"'+(v==='pass'?' selected':'')+'>Pass</option>'+
          '<option value="fail"'+(v==='fail'?' selected':'')+'>Fail</option>'+
        '</select></div></div>';
    };
    body =
      '<div class="rec-grid">'+
        recEdit('Date','<input type="date" class="field" id="es-date" value="'+(String(s.date).slice(0,10))+'">')+
        recEdit('Time','<input type="time" class="field" id="es-time" value="'+(s.time||'')+'">')+
        recEdit('Line','<select class="field" id="es-line">'+lineOpts(s.line)+'</select>')+
        recEdit('Shift','<select class="field" id="es-shift">'+shiftOpts(s.shift)+'</select>')+
        recEdit('Product #','<input type="text" class="field" id="es-product" value="'+esc(s.product||'')+'">')+
        recEdit('LOT','<input type="text" class="field" id="es-lot" value="'+esc(s.lot||'')+'">')+
        chk('Visual','es-visual')+ chk('Dunk Tank','es-dunk')+ chk('Printing','es-print')+
        recEdit('Initials','<input type="text" class="field" id="es-initials" value="'+esc(s.initials||'')+'">')+
      '</div>'+
      '<div class="rec-block"><div class="rec-lbl">Comments</div>'+
        '<textarea class="field" id="es-comments" rows="2">'+esc(s.comments||'')+'</textarea></div>';
  } else {
    body =
      '<div class="rec-grid">'+
        recRow('Date', fmtDate(s.date))+ recRow('Time', s.time||'—')+
        recRow('Line', 'Line '+s.line)+ recRow('Shift', s.shift===1?'1st':'2nd')+
        recRow('Product', esc(s.product||'—'))+ recRow('LOT', '<span class="mono">'+esc(s.lot||'—')+'</span>')+
        recRow('Visual', mark(c['Visual']))+ recRow('Dunk Tank', mark(c['Dunk Tank']))+
        recRow('Printing', mark(c['Printing']))+ recRow('By', esc(s.initials||'—'))+
      '</div>'+
      recBlock('Comments', s.comments);
  }
  var actions = edit
    ? saveBtn("saveSealEdit("+s.id+",this)", {texto:'Save'})+
      formBtnsModal("weightSheetFor('seals',"+s.id+")", 'Official form')+
      recDelBtn('deleteSealRecord('+s.id+')')
    : formBtnsModal("weightSheetFor('seals',"+s.id+")", 'Official form');
  openRecordModal('Bag seal record'+(s.lot?' · LOT '+esc(s.lot):''), body, actions);
}

function saveSealEdit(id, btn){
  var db = getDB();
  var s = (db.seals||[]).filter(function(x){ return x.id===id; })[0];
  if(!s) return;
  var g = function(k){ var e=document.getElementById(k); return e?e.value.trim():''; };
  s.date     = isoFromDateTime(g('es-date'), g('es-time'));
  s.time     = g('es-time');
  s.line     = parseInt(g('es-line'))||s.line;
  s.shift    = parseInt(g('es-shift'))||s.shift;
  s.product  = g('es-product');
  s.productName = (findProduct(g('es-product'))||{}).name || '';
  s.lot      = g('es-lot');
  s.initials = g('es-initials');
  s.comments = g('es-comments');
  s.checks   = {'Visual':g('es-visual'),'Dunk Tank':g('es-dunk'),'Printing':g('es-print')};
  persistRecordEdit('seals', s, db);
  logActivity('seal','Bag seal record edited',
    'Line '+s.line+' · '+(s.shift===1?'1st':'2nd')+' · LOT '+(s.lot||'—'),
    currentUser?currentUser.name:'—');
  closeRecordModal();
  runSearch();
  toast('Record updated');
}

function deleteSealRecord(id){
  if(!canEditRecords()){ toast('Only admins and supervisors can delete'); return; }
  var s = (getDB().seals||[]).filter(function(x){ return x.id===id; })[0];
  if(!s) return;
  if(!confirm('Delete this bag seal record? Line '+s.line+' · '+(s.lot?'LOT '+s.lot:'no LOT')+'. This cannot be undone.')) return;
  removeRecord('seals', id, s._fbId);
  logActivity('seal','Bag seal record deleted', 'Line '+s.line+(s.lot?' · LOT '+s.lot:''), currentUser?currentUser.name:'—');
  closeRecordModal();
  runSearch();
  toast('Record deleted');
}

// Guarda un registro editado en localStorage y Firestore (mismo documento)
function persistRecordEdit(col, rec, db){
  saveDB(db);   // rec es una referencia dentro de db[col]
  if(rec._fbId && window.saveToFirebaseAt) window.saveToFirebaseAt(col, rec._fbId, rec);
  else if(window.saveToFirebase) window.saveToFirebase(col, rec);
}
// Borra un registro de localStorage y Firestore
function removeRecord(col, id, fbId){
  var db = getDB();
  db[col] = (db[col]||[]).filter(function(x){ return x.id!==id; });
  saveDB(db);
  if(fbId && window.deleteFromFirebase) window.deleteFromFirebase(col, fbId);
}

function holdPanel(list){
  if(!list.length) return '';
  var rows = list.map(function(h){
    var open = h.status!=='released' && h.status!=='destroyed';
    return '<tr class="view-row" onclick="viewHoldCase(\''+String(h.id)+'\')">'+
      '<td class="mono code">'+esc(h.caseNumber)+'</td>'+
      '<td><span class="pill '+(open?'bad':'ok')+'">'+String(h.status||'').toUpperCase()+'</span></td>'+
      '<td class="desc">'+esc((h.product||'—'))+'</td>'+
      '<td class="mono">'+esc((h.lot||'—'))+'</td>'+
      '<td class="mono num">'+esc(h.quantity||'—')+'</td>'+
      '<td class="mono">'+fmtDate(h.createdAt)+'</td>'+
      '<td class="soft">'+esc((h.initiatedBy||'—'))+'</td>'+
      '<td class="view-cell"><span class="view-btn" title="View case" data-icon="search"></span></td>'+
    '</tr>';
  }).join('');
  return tablePanel('Hold cases', list.length, [
    {t:'Case'},{t:'Status'},{t:'Product'},{t:'LOT'},{t:'Qty',num:true},{t:'Opened'},{t:'By'},{t:''}
  ], rows);
}

function viewHoldCase(id){
  var h = (getDB().holds||[]).filter(function(x){ return String(x.id)===String(id); })[0];
  if(!h){ toast('Case not found'); return; }
  var open = h.status!=='released' && h.status!=='destroyed';
  var body =
    '<div class="rec-grid">'+
      recRow('Case number', '<span class="mono">'+esc(h.caseNumber||'—')+'</span>')+
      recRow('Status', '<span class="pill '+(open?'bad':'ok')+'">'+String(h.status||'').toUpperCase()+'</span>')+
      recRow('Product', esc(h.product||'—'))+
      recRow('Lot number', '<span class="mono">'+esc(h.lot||'—')+'</span>')+
      recRow('Quantity', esc(h.quantity||'—'))+
      recRow('Line', h.line?('Line '+esc(h.line)):'—')+
      recRow('Opened', fmtDate(h.createdAt))+
      recRow('Initiated by', esc(h.initiatedBy||'—'))+
    '</div>'+
    recBlock('Reason for hold', h.reason)+
    ((h.history&&h.history.length)
      ? '<div class="rec-block"><div class="rec-lbl">History</div>'+
          h.history.slice().reverse().map(function(e){
            return '<div class="rec-hist"><div class="rec-hist-top">'+
              '<span class="pill '+((e.status!=='released'&&e.status!=='destroyed')?'bad':'ok')+'">'+String(e.status||'').toUpperCase()+'</span>'+
              '<span class="rec-hint">'+fmtDate(e.date)+' · '+esc(e.by||'—')+'</span></div>'+
              '<div class="rec-text">'+esc(e.comment||'')+'</div></div>';
          }).join('')+'</div>'
      : '');
  var actions = '';
  openRecordModal('Hold case · <span class="mono">'+esc(h.caseNumber||'')+'</span>', body, actions);
}
