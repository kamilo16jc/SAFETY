// ===== DASHBOARD =====
// Analítica sobre pesos, bag seal, GMP, temperaturas, metal detector y holds,
// con filtros de periodo, producto, línea y turno.
var dashDays = 30;
var dashReady = false;
var dashF = {from:'', to:'', product:'all', line:'all', shift:'all'};

function dashQuickRange(days, btn){
  dashDays = days;
  document.querySelectorAll('[data-dashrange]').forEach(function(b){ b.classList.remove('selected'); });
  if(btn) btn.classList.add('selected');
  var to = localDateStr(), from = '';
  if(days){
    var d = new Date(); d.setDate(d.getDate()-days+1);
    from = d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  }
  var f=document.getElementById('dash-from'), t=document.getElementById('dash-to');
  if(f) f.value = from;
  if(t) t.value = days ? to : '';
  initDash();
}

function readDashFilters(){
  var g=function(id){ var e=document.getElementById(id); return e?e.value:''; };
  dashF.from = g('dash-from'); dashF.to = g('dash-to');
  dashF.product = g('dash-product')||'all';
  dashF.line = g('dash-line')||'all';
  dashF.shift = g('dash-shift')||'all';
}

function dashInRange(iso){
  var d = String(iso||'').slice(0,10);
  if(!d) return false;
  // Sin fechas escritas se mira el dia de hoy; solo "All time" abre el grifo
  if(!dashF.from && !dashF.to) return dashDays===0 || d === localDateStr();
  if(dashF.from && d < dashF.from) return false;
  if(dashF.to   && d > dashF.to)   return false;
  return true;
}

// Filtro común para pesos y sellos
function dashKeep(r){
  if(r.issue) return false;   // los issues de línea no van al Dashboard
  if(!dashInRange(r.date)) return false;
  if(dashF.line!=='all'  && String(r.line||'')  !== dashF.line)  return false;
  if(dashF.shift!=='all' && String(r.shift||'') !== dashF.shift) return false;
  if(dashF.product!=='all' && String(r.product||'') !== dashF.product) return false;
  return true;
}

function filterByDays(records){          // lo usan los export
  return (records||[]).filter(function(r){ return dashInRange(r.date); });
}

function pctOf(n,d){ return d ? Math.round((n/d)*100) : 0; }
function compClass(p){ return p>=90?'ok':p>=80?'warn':'bad'; }

// Las listas de barras las dibuja dash-charts.js: una tinta, cifra al lado y
// la nota en su columna. Aqui solo queda el nombre de siempre para no tocar
// los ocho sitios que la llaman.  [{label, value, sub, pct, cls}]
function barList(items, empty, opts){
  opts = opts || {};
  opts.empty = empty || 'No data';
  return dcBarsHTML(items, opts);
}

// ---------- Agregados compartidos por la pantalla y el PDF ----------
// Desglose por clave con bolsas, compliance, desviacion y sobrellenado.
function dashBreakdown(list, keyFn){
  var m = {};
  list.forEach(function(r){
    var k = keyFn(r); if(k===''||k==null) return;
    k = String(k);
    if(!m[k]) m[k] = {key:k,n:0,bags:0,pass:0,devSum:0,devN:0,over:0,under:0,overSum:0};
    var g = m[k];
    g.n++; g.bags += r.total; g.pass += r.pass;
    var t = recTarget(r); if(!t) return;
    // Normaliza a libras para que oz no ensucie las sumas de peso del Dashboard
    var f = toLbFactor(recUnit(r));
    var lo = t.min*f, hi = t.max*f, mid = (lo+hi)/2;
    (r.vals||[]).forEach(function(v){
      var x = parseFloat(v); if(isNaN(x)) return;
      x *= f;
      g.devSum += (x-mid); g.devN++;
      if(x>hi){ g.over++; g.overSum += (x-hi); }
      else if(x<lo){ g.under++; }
    });
  });
  return Object.keys(m).map(function(k){
    var g = m[k];
    g.fail = g.bags - g.pass;
    g.comp = pctOf(g.pass, g.bags);
    g.avgDev = g.devN ? g.devSum/g.devN : null;
    return g;
  });
}

// Totales de llenado del conjunto completo
function dashFill(list){
  var o = {bags:0, pass:0, fail:0, comp:0, devSum:0, devN:0, avgDev:null, over:0, under:0, overSum:0, underSum:0};
  list.forEach(function(r){
    o.bags += r.total; o.pass += r.pass;
    var t = recTarget(r); if(!t) return;
    // Normaliza a libras para que oz no ensucie las sumas de peso del Dashboard
    var f = toLbFactor(recUnit(r));
    var lo = t.min*f, hi = t.max*f, mid = (lo+hi)/2;
    (r.vals||[]).forEach(function(v){
      var x = parseFloat(v); if(isNaN(x)) return;
      x *= f;
      o.devSum += (x-mid); o.devN++;
      if(x>hi){ o.over++; o.overSum += (x-hi); }
      else if(x<lo){ o.under++; o.underSum += (lo-x); }
    });
  });
  o.fail = o.bags - o.pass;
  o.comp = pctOf(o.pass, o.bags);
  o.avgDev = o.devN ? o.devSum/o.devN : null;
  return o;
}

// Se cambio un filtro pero todavia no se aplico. Antes cada cambio llamaba a
// initDash(), que para un rango viejo se va a Firestore por historial: escribir
// una fecha disparaba una descarga por cada pedazo tecleado.
var dashDirty = false;
function markDashDirty(){
  if(dashDirty) return;
  dashDirty = true;
  renderDashDirty();
}
function renderDashDirty(){
  var el = document.getElementById('dash-dirty');
  if(el) el.style.display = dashDirty ? 'block' : 'none';
  var b = document.getElementById('dash-go');
  if(b) b.classList.toggle('pending', dashDirty);
}
// Lo que hace el boton Apply: aqui si se carga y se pinta
function applyDashFilters(){
  dashDirty = false;
  renderDashDirty();
  initDash();
}

function initDash(){
  // Primera apertura: sin fecha puesta. Se pinta lo que ya esta en memoria y
  // el rango lo elige quien mira, con los botones o escribiendo las fechas.
  if(!dashReady){
    dashReady = true;
    dashDirty = false; renderDashDirty();
    readDashFilters();
    renderDash();
    return;
  }
  readDashFilters();
  // Si el rango pedido es más viejo que la ventana en vivo (90 días), trae ese
  // historial de Firestore una sola vez y luego pinta. Para rangos recientes
  // loadHistory no hace ninguna lectura (ya está en memoria).
  dashDirty = false; renderDashDirty();
  var need = dashF.from ? dashF.from : (dashDays===0 ? '1970-01-01' : '');
  if(need && window.loadHistory){ window.loadHistory(need, renderDash); return; }
  renderDash();
}

function renderDash(){
  readDashFilters();
  var db = getDB();

  // El selector de producto se llena con el catálogo
  var sel = document.getElementById('dash-product');
  if(sel && sel.options.length<=1){
    sel.innerHTML = '<option value="all">All products</option>'+
      getProducts().map(function(p){
        return '<option value="'+p.number+'">'+p.number+(p.name?' — '+p.name:'')+'</option>';
      }).join('');
    sel.value = dashF.product;
  }

  var w     = (db.weights||[]).filter(dashKeep);
  var seals = (db.seals||[]).filter(dashKeep);
  var gmps  = (db.gmps||[]).filter(function(r){ return dashInRange(r.date) &&
                (dashF.shift==='all' || String(r.shift||'')===dashF.shift); });
  var temps = (db.temps||[]).filter(function(r){ return dashInRange(r.date) &&
                (dashF.shift==='all' || String(r.shift||'')===dashF.shift); });
  var metal = (db.metal||[]).filter(function(r){ return dashInRange(r.date); });
  var holds = (db.holds||[]).filter(function(h){ return dashInRange(h.createdAt); });

  // ---------- KPIs ----------
  var scored = w.filter(function(r){ return r.compliance!=null; });
  var tBags  = scored.reduce(function(a,r){ return a+r.total; },0);
  var tPass  = scored.reduce(function(a,r){ return a+r.pass; },0);
  var tFail  = tBags - tPass;
  var comp   = pctOf(tPass, tBags);

  // Desviación respecto al centro del rango, y sobrellenado por encima del máximo
  var fill = dashFill(scored);
  var over = fill.over, under = fill.under, overSum = fill.overSum, avgDev = fill.avgDev;
  var openHolds = holds.filter(function(h){ return h.status!=='released' && h.status!=='destroyed'; }).length;

  // La cifra que manda va sola y grande; lo demas la acompaña en fichas
  // pequeñas. Un numero por si solo no necesita una grafica de una barra.
  var cabecera = document.getElementById('dash-head');
  if(cabecera){
    var estado  = comp>=90 ? 'ok' : comp>=80 ? 'warn' : 'bad';
    var palabra = comp>=90 ? 'In target' : comp>=80 ? 'Near limit' : 'Below target';
    cabecera.innerHTML = tBags
      ? '<div class="dh-hero">'+
          '<div class="dh-lbl">Weight compliance</div>'+
          '<div class="dh-fig dc-'+estado+'">'+comp+'<small>%</small></div>'+
          '<div class="dh-meter"><i class="dc-'+estado+'" style="width:'+comp+'%"></i>'+
            '<u style="left:90%"></u></div>'+
          '<div class="dh-note"><b class="dc-'+estado+'">'+palabra+'</b> · '+
            tPass.toLocaleString()+' of '+tBags.toLocaleString()+' bags inside the range'+
            ' · target 90%</div>'+
        '</div>'
      : '<div class="dh-hero"><div class="dh-lbl">Weight compliance</div>'+
        '<div class="dh-fig dc-none">—</div>'+
        '<div class="dh-note">No weights with a target range in this period</div></div>';
  }

  var caja = document.getElementById('dash-kpis');
  caja.innerHTML =
    kpiCard(w.length, 'Weight checks', {icono:'scale',
      note:scored.length+' scored · '+(w.length-scored.length)+' without target'}) +
    kpiCard(tFail, 'Out of target', {icono:'alert', tono:'bad',
      note:under+' under · '+over+' over'}) +
    kpiCard(avgDev==null?'—':(avgDev>0?'+':'')+avgDev.toFixed(3), 'Average deviation',
      {icono:'pulse', note:'lbs from the center of the range'}) +
    kpiCard(overSum?overSum.toFixed(1):'0', 'Overfill', {icono:'droplet',
      note:'lbs above the maximum'}) +
    kpiCard(openHolds, 'Open holds', {icono:'lock', tono:'bad',
      note:holds.length+' case(s) in the period'});
  renderIcons(caja);

  // ---------- Tendencia diaria ----------
  var byDay = {};
  scored.forEach(function(r){
    var d = String(r.date).slice(0,10);
    if(!byDay[d]) byDay[d] = {pass:0,total:0};
    byDay[d].pass += r.pass; byDay[d].total += r.total;
  });
  var days = Object.keys(byDay).sort();
  var serie = days.map(function(d){
    var p = pctOf(byDay[d].pass, byDay[d].total);
    return {label:fmtDate(d), value:p, note:byDay[d].pass+' of '+byDay[d].total+' bags'};
  });
  // Estos porcentajes viven arriba del 80%: con el eje desde cero la linea se
  // aplasta contra el techo y no se ve nada. El suelo baja hasta la decena del
  // peor dia (nunca por encima de 50) para que ningun punto quede cortado.
  var peor = serie.length ? Math.min.apply(null, serie.map(function(p){ return p.value; })) : 0;
  var piso = Math.max(0, Math.min(50, Math.floor(peor/10)*10));
  dcTrend('chart-trend', serie, {suffix:'%', min:piso, max:100, target:90,
    guides:[piso, Math.round((piso+100)/2), 100], xName:'Day', yName:'Compliance',
    aria:'Weight compliance by day', empty:'No weight checks in this range'});

  // ---------- Cortes por línea, producto, formato y turno ----------
  var group = function(list, keyFn, labelFn){
    var m = {};
    list.forEach(function(r){
      var k = keyFn(r); if(k===''||k==null) return;
      k = String(k);
      if(!m[k]) m[k] = {pass:0,total:0,n:0};
      m[k].pass += r.pass; m[k].total += r.total; m[k].n++;
    });
    return Object.keys(m).map(function(k){
      var p = pctOf(m[k].pass, m[k].total);
      return {key:k, label:labelFn?labelFn(k):k, value:p+'%', pct:p, n:m[k].n,
              sub:m[k].total+' bags · '+m[k].n+' checks',
              cls:compClass(p), color:p>=90?'var(--pass)':p>=80?'var(--warn)':'var(--fail)'};
    }).sort(function(a,b){ return a.pct-b.pct; });
  };

  var OBJ = {target:90};     // la rayita del 90% en las barras de cumplimiento

  document.getElementById('dash-by-line').innerHTML =
    barList(group(scored, function(r){ return r.line; }, function(k){ return 'Line '+k; }),
            'No weight records', OBJ);

  document.getElementById('dash-by-product').innerHTML =
    barList(group(scored, function(r){ return r.product||''; }, function(k){
      var p = findProduct(k);
      return esc(k) + (p&&p.name ? ' · '+esc(p.name) : '');
    }).slice(0,8), 'No product numbers on these records', OBJ);

  document.getElementById('dash-by-pkg').innerHTML =
    barList(group(scored, function(r){ return r.pkgLabel||''; }), 'No package sizes', OBJ);

  document.getElementById('dash-by-shift').innerHTML =
    barList(group(scored, function(r){ return r.shift; }, function(k){ return (k==='1'?'1st':'2nd')+' shift'; }), 'No shifts', OBJ);

  // ---------- Bag seal ----------
  var sealRows = SEAL_CHECKS.map(function(chk){
    var done = seals.filter(function(s){ return (s.checks||{})[chk]; });
    var ok   = done.filter(function(s){ return s.checks[chk]==='pass'; }).length;
    var p    = pctOf(ok, done.length);
    return {label:chk, value:done.length?p+'%':'—', pct:p, sub:ok+' passed of '+done.length,
            cls:compClass(p), color:p>=90?'var(--pass)':p>=80?'var(--warn)':'var(--fail)'};
  });
  document.getElementById('dash-seal').innerHTML =
    '<div class="dash-mini">'+seals.length+' bag seal check'+(seals.length===1?'':'s')+' in the period</div>'+
    barList(sealRows, 'No bag seal records');

  // ---------- Temperatura y humedad (desde db.temps) ----------
  var pick = function(cp, field){
    return temps.filter(function(t){ return t.checkpoint===cp; })
                .map(function(t){ return parseFloat(t[field]); })
                .filter(function(n){ return !isNaN(n); });
  };
  var avg = function(a){ return a.length ? (a.reduce(function(x,y){return x+y},0)/a.length) : null; };
  var fmt = function(v, unit){ return v==null ? '—' : v.toFixed(1)+(unit||''); };

  var tCell = function(cp, label){
    var vals = pick(cp,'temp');
    return '<div class="tcell"><div class="tcell-lbl">'+label+'</div>'+
      '<div class="tcell-val">'+fmt(avg(vals),'°')+'</div>'+
      '<div class="tcell-sub">'+vals.length+' reading(s)</div></div>';
  };
  var hum = function(field, label){
    var a = temps.map(function(t){ return parseFloat(t[field]); }).filter(function(n){ return !isNaN(n); });
    var v = avg(a);
    return {label:label, value:fmt(v,'%'), pct:v||0, sub:a.length+' reading(s)', color:'var(--accent)'};
  };
  // Cobertura: de los 3 checkpoints por fecha, turno y departamento, cuántos se tomaron
  var slots = {};
  temps.forEach(function(t){ slots[t.date+'|'+t.shift+'|'+tempDept(t)] = 1; });
  var shiftCount = Object.keys(slots).length;
  var expected = shiftCount*3;
  var coverage = pctOf(temps.length, expected);

  document.getElementById('dash-temp').innerHTML =
    '<div class="tgrid">'+tCell('begin','Beginning')+tCell('mid','Middle')+tCell('end','End')+'</div>'+
    barList([hum('chop','Chopping area humidity'), hum('plat','Under platform humidity'), hum('line6','Line 6 & grilling humidity')],
            'No humidity readings')+
    (shiftCount ? '<div class="dash-mini">Checkpoint coverage: <b>'+coverage+'%</b> — '+temps.length+
      ' of '+expected+' expected across '+shiftCount+' shift(s)</div>' : '');

  // ---------- Metal detector ----------
  var mdFails = {}, mdClean = 0;
  metal.forEach(function(r){
    var bad = 0;
    MD_QUESTIONS.forEach(function(q,i){
      if((r.answers||{})[i]==='no'){ bad++; mdFails[i] = (mdFails[i]||0)+1; }
    });
    if(!bad) mdClean++;
  });
  var mdTop = Object.keys(mdFails).sort(function(a,b){ return mdFails[b]-mdFails[a]; }).slice(0,3);
  document.getElementById('dash-metal').innerHTML = metal.length
    ? '<div class="tgrid two">'+
        '<div class="tcell"><div class="tcell-lbl">Checks</div><div class="tcell-val">'+metal.length+'</div><div class="tcell-sub">in the period</div></div>'+
        '<div class="tcell"><div class="tcell-lbl">All yes</div><div class="tcell-val '+(mdClean===metal.length?'ok':'warn')+'">'+pctOf(mdClean,metal.length)+'%</div><div class="tcell-sub">'+mdClean+' of '+metal.length+'</div></div>'+
      '</div>'+
      (mdTop.length ? barList(mdTop.map(function(i){
        var c = mdFails[i];
        return {label:(Number(i)+1)+'. '+MD_QUESTIONS[i], value:c+'x', pct:pctOf(c,metal.length),
                sub:'marked NO', color:'var(--fail)', cls:'bad'};
      })) : '<div class="dash-mini">No question was ever marked NO.</div>')
    : '<div class="cd-empty" style="padding:18px">No metal detector checks</div>';

  // ---------- GMP ----------
  var gmpYes=0, gmpNo=0, itemFails={};
  gmps.forEach(function(r){
    GMP_ITEMS.forEach(function(item,i){
      var v = (r.answers||{})[i];
      if(v==='yes') gmpYes++;
      else if(v==='no'){ gmpNo++; itemFails[item] = (itemFails[item]||0)+1; }
    });
  });
  var gmpRate = pctOf(gmpYes, gmpYes+gmpNo);
  var topFails = Object.keys(itemFails).sort(function(a,b){ return itemFails[b]-itemFails[a]; }).slice(0,5);
  document.getElementById('dash-gmp').innerHTML =
    '<div class="tgrid two">'+
      '<div class="tcell"><div class="tcell-lbl">Audits</div><div class="tcell-val">'+gmps.length+'</div><div class="tcell-sub">in the period</div></div>'+
      '<div class="tcell"><div class="tcell-lbl">Acceptable</div><div class="tcell-val '+compClass(gmpRate)+'">'+((gmpYes+gmpNo)?gmpRate+'%':'—')+'</div><div class="tcell-sub">'+gmpYes+' yes · '+gmpNo+' no</div></div>'+
    '</div>'+
    (topFails.length ? barList(topFails.map(function(item){
      return {label:item, value:itemFails[item]+'x', pct:pctOf(itemFails[item], gmps.length||1),
              sub:'marked NO', color:'var(--fail)', cls:'bad'};
    })) : '<div class="dash-mini">No GMP item was marked NO in this period.</div>');

  // ---------- Registros recientes ----------
  var list = document.getElementById('records-list');
  list.innerHTML = w.length
    ? w.slice().sort(function(a,b){ return String(b.date).localeCompare(String(a.date)); }).slice(0,12).map(function(r){
        var cls = r.compliance==null?'mi':r.compliance>=90?'hi':r.compliance>=80?'mi':'lo';
        var dt  = new Date(r.date).toLocaleDateString('en-US',{month:'short',day:'numeric'});
        return '<div class="rec-item"><div><div class="rec-line">Line '+r.line+' · '+r.pkgLabel+
          (r.product?' · #'+esc(r.product):'')+'</div>'+
          '<div class="rec-meta">'+dt+' · '+(r.shift===1?'1st':'2nd')+' shift · '+r.time+(r.lot?' · LOT '+esc(r.lot):'')+'</div></div>'+
          '<div class="rec-comp '+cls+'">'+compLabel(r.compliance)+'</div></div>';
      }).join('')
    : '<div class="cd-empty" style="padding:18px">No weight records for these filters</div>';

  dcSplit('chart-split', [
    {label:'in target', value:tPass, tone:'ok'},
    {label:'out of target', value:tFail, tone:'bad'}
  ]);
}

// ---------- Gráficas ----------
function drawTrend(labels, values){
  var cv = document.getElementById('chart-trend');
  if(!cv || typeof Chart==='undefined') return;
  if(trendChart) trendChart.destroy();
  var css = getComputedStyle(document.body);
  var accent = css.getPropertyValue('--accent').trim() || '#005339';
  var grid   = css.getPropertyValue('--border').trim() || '#d7dcd7';
  var muted  = css.getPropertyValue('--muted').trim() || '#5f6d65';
  trendChart = new Chart(cv, {
    type:'line',
    data:{ labels:labels.map(function(d){ return d.slice(5); }),
      datasets:[{ data:values, borderColor:accent, backgroundColor:'rgba(0,83,57,0.08)',
        fill:true, tension:0.3, pointRadius:2, pointBackgroundColor:accent, borderWidth:2 }] },
    options:{ responsive:true, maintainAspectRatio:false,
      plugins:{ legend:{display:false} },
      scales:{ y:{ min:0, max:100, ticks:{color:muted, font:{size:10}, callback:function(v){return v+'%'} },
                   grid:{color:grid} },
               x:{ ticks:{color:muted, font:{size:10}, maxTicksLimit:10}, grid:{display:false} } } }
  });
}

function drawDonut(pass, fail){
  var cv = document.getElementById('chart-donut');
  if(!cv || typeof Chart==='undefined') return;
  if(donutChart) donutChart.destroy();
  var css = getComputedStyle(document.body);
  donutChart = new Chart(cv, {
    type:'doughnut',
    data:{ labels:['In target','Out of target'], datasets:[{ data:[pass,fail],
      backgroundColor:[css.getPropertyValue('--pass').trim()||'#1a8656', css.getPropertyValue('--fail').trim()||'#e7000b'],
      borderWidth:0 }] },
    options:{ responsive:true, maintainAspectRatio:false, cutout:'68%',
      plugins:{ legend:{ position:'bottom', labels:{ boxWidth:10, font:{size:11},
        color:css.getPropertyValue('--muted').trim()||'#5f6d65' } } } }
  });
}

// ===== GMP =====
function initGmp(){
  document.getElementById('gmp-date').value=localDateStr();
  // El conmutador tiene que mostrar el turno que ya estaba elegido: al volver
  // a la pantalla, lo contrario hace creer que no se escogio ninguno.
  if(gmpShift) setGmpShift(gmpShift);
  setGmpDept(gmpDeptSel);
  renderGmpList();
}

// El departamento manda que temperaturas lleva la forma: sin el no se guarda
function setGmpDept(d){
  gmpDeptSel = esDept(d) ? d : null;
  document.querySelectorAll('#gmp-dept .seg').forEach(function(b){
    b.classList.toggle('on', b.getAttribute('data-dept') === gmpDeptSel);
  });
}
// Las preguntas, en la misma caja de verificaciones que el sellado: mismo
// renglon y mismo par de botones, que es lo que hace que las pantallas de
// captura se sientan una sola.
function renderGmpList(){
  document.getElementById('gmp-list').innerHTML=GMP_ITEMS.map(function(item,i){
    var v=gmpAnswers[i];
    return '<div class="check-item'+(v==='yes'?' pass':v==='no'?' fail':'')+'">' +
      '<span class="check-label">'+esc(item)+'</span>' +
      '<div class="toggle-wrap">' +
        '<button class="tog'+(v==='yes'?' pass-active':'')+'" data-i="'+i+'" data-v="yes" onclick="setGmpItem(this)">YES</button>' +
        '<button class="tog'+(v==='no'?' fail-active':'')+'" data-i="'+i+'" data-v="no" onclick="setGmpItem(this)">NO</button>' +
      '</div>' +
      // lo que no es aceptable lleva su accion: sale en ese renglon de la forma
      (v==='no' ? '<label class="gmp-note-box"><span class="gmp-note-lbl">Immediate corrective action / comments</span>'+
                  '<input type="text" class="ninput gmp-note" placeholder="What was done about it" '+
                  'aria-label="Corrective action for '+esc(item)+'" value="'+esc(gmpNotes[i]||'')+'" '+
                  'oninput="gmpNotes['+i+']=this.value"></label>' : '') +
    '</div>';
  }).join('');
  gmpSummary();
}

// Cuantas van y cuantas salieron mal. Con dieciseis preguntas, contar a mano
// es justo como se olvida una.
function gmpSummary(){
  var hechas = 0, malas = 0;
  GMP_ITEMS.forEach(function(_,i){
    if(gmpAnswers[i]) hechas++;
    if(gmpAnswers[i] === 'no') malas++;
  });
  var d = document.getElementById('gmp-done');
  if(d){
    d.textContent = hechas + ' / ' + GMP_ITEMS.length;
    d.className = 'ns-v' + (hechas === GMP_ITEMS.length ? ' ok' : '');
  }
  var f = document.getElementById('gmp-no');
  if(f){
    f.textContent = malas;
    f.className = 'ns-v' + (malas ? ' bad' : hechas ? ' ok' : '');
  }
  var n = document.getElementById('gmp-count');
  if(n){
    n.textContent = hechas ? hechas + ' of ' + GMP_ITEMS.length + ' answered' : '';
    n.className = 'cbar-note' + (hechas === GMP_ITEMS.length ? '' : '');
  }
  gmpOutMsg(malas);
}

// El aviso solo sale si hay algo que avisar, y dice que hacer.
function gmpOutMsg(malas){
  var caja = document.getElementById('gmp-outmsg');
  if(!caja) return;
  var t = document.getElementById('gmp-outmsg-text');
  if(!malas){ caja.classList.remove('show'); return; }
  caja.classList.add('show');
  if(t) t.textContent = malas === 1
    ? '1 item not acceptable \u2014 write the corrective action before saving'
    : malas + ' items not acceptable \u2014 write the corrective action before saving';
}

function setGmpItem(btn){
  var i = parseInt(btn.getAttribute('data-i'));
  gmpAnswers[i]=btn.getAttribute('data-v');
  if(gmpAnswers[i] !== 'no') delete gmpNotes[i];
  renderGmpList();
  if(gmpAnswers[i] === 'no'){
    var n = document.querySelector('#gmp-list .check-item:nth-child('+(i+1)+') .gmp-note');
    if(n) n.focus();
  }
}
// Sin turno = null (nunca 0): una auditoria sin turno no encuentra sus
// temperaturas en la forma.
function setGmpShift(n){
  gmpShift = (n === 1 || n === 2) ? n : null;
  var caja = document.getElementById('gmp-shift');
  if(!caja) return;
  caja.querySelectorAll('.seg').forEach(function(b,i){ b.classList.toggle('on', i === gmpShift-1); });
}

// Dejar la hoja en blanco sin salir de la pantalla: pasa cuando se empieza a
// auditar un sitio y resulta ser otro.
// Solo las acciones de los puntos que siguen en "No", sin espacios sobrantes
function gmpNotasLimpias(){
  var out = {};
  Object.keys(gmpNotes).forEach(function(k){
    var t = String(gmpNotes[k]||'').trim();
    if(t && gmpAnswers[k] === 'no') out[k] = t;
  });
  return out;
}

function clearGmp(){
  gmpAnswers = {};
  gmpNotes = {};
  renderGmpList();
  var c = document.getElementById('gmp-comments'); if(c) c.value = '';
  toast('Answers cleared');
}
function gv(id){var e=document.getElementById(id);return e?e.value:'';}
function saveGmp(){
  // Como en Temp & Humidity: sin turno no se guarda. La forma toma las
  // temperaturas del dia y turno de la auditoria (1 dic se guardo una con turno 0).
  if(gmpShift !== 1 && gmpShift !== 2){
    toast('Select a shift');
    var caja = document.getElementById('gmp-shift');
    if(caja && caja.scrollIntoView) caja.scrollIntoView({block:'center'});
    return;
  }
  // Y sin departamento tampoco: la forma lleva solo las temperaturas de su departamento
  if(!esDept(gmpDeptSel)){
    toast('Select a department');
    var cd = document.getElementById('gmp-dept');
    if(cd && cd.scrollIntoView) cd.scrollIntoView({block:'center'});
    return;
  }
  if(!gv('gmp-date')){ toast('Select a date'); return; }
  var db=getDB();
  db.gmps.push({
    id:newRecordId(), date:gv('gmp-date'), dept:gmpDeptSel, location:gmpDeptSel,
    shift:gmpShift, answers:Object.assign({},gmpAnswers),
    notes:gmpNotasLimpias(),
    // temp now in separate db.temps
    comments:gv('gmp-comments'), completedBy:gv('gmp-completed'), verifiedBy:gv('gmp-verified')
  });
  saveDB(db,'gmps');
  cbtnSaved('gmp-save-btn');
  if(window.saveToFirebase) window.saveToFirebase('gmps', db.gmps[db.gmps.length-1]);
  var grec = db.gmps[db.gmps.length-1];
  logActivity('gmp','GMP Audit completed',
    'Department: '+(grec.dept||'—')+' · Shift: '+(grec.shift||'—')+' · Completed by: '+(grec.completedBy||'—'),
    grec.completedBy||(currentUser?currentUser.name:'—'));
  gmpAnswers={}; gmpNotes={}; gmpShift=null;
  ['gmp-comments','gmp-completed','gmp-verified'].forEach(function(id){document.getElementById(id).value='';});
  // temp fields now in Temp & Humidity module
  setGmpShift(null);
  setGmpDept(null);
  renderGmpList();
  toast('GMP record saved!');
}

// ===== TEMP & HUMIDITY =====
var thShift = null;
var thDept = null;       // 1931W | 1931E | 1935 | 1945: cada lectura es de un departamento
var thCheckpoint = null; // 'begin' | 'mid' | 'end'
// Un checkpoint ya guardado no se corrige aqui: solo en Search (viewTempRecord)

var TH_FIELDS = ['th-time','th-temp','th-chop','th-plat','th-line6','th-comments','th-completed'];
var TH_CP_LABEL = {begin:'Beginning', mid:'Middle', end:'End'};
var TH_CPS = ['begin','mid','end'];

// El boton de un checkpoint dentro del conmutador
function thCpBtn(cp){ return document.querySelector('#th-cps .seg[data-cp="'+cp+'"]'); }


function initTempScreen(){
  // Fecha LOCAL: con toISOString() la app saltaba al día siguiente por la tarde
  document.getElementById('th-date').value = localDateStr();
  var d = document.getElementById('th-date');
  d.onchange = function(){ thCheckpoint=null; clearThFields(); renderThUI(); };
  thShift = null; thCheckpoint = null; thDept = null;
  document.querySelectorAll('#th-shift .seg, #th-dept .seg').forEach(function(b){ b.classList.remove('on'); });
  clearThFields();
  renderThUI();
}

function clearThFields(){
  TH_FIELDS.forEach(function(id){ document.getElementById(id).value=''; });
}

function thFieldsDisabled(on){
  TH_FIELDS.forEach(function(id){ document.getElementById(id).disabled = !!on; });
}

// Registro ya guardado para la fecha/turno/departamento/checkpoint indicados
function thRecordFor(cp){
  var date = document.getElementById('th-date').value;
  if(!date || !thShift || !thDept || !cp) return null;
  return (getDB().temps||[]).find(function(t){
    return t.date===date && t.shift===thShift && tempDept(t)===thDept && t.checkpoint===cp;
  }) || null;
}

// Checkpoints guardados de una fecha (y turno y departamento, si se indican). Lo usan los PDF.
function tempsFor(date, shift, dept){
  var out = {begin:null, mid:null, end:null};
  (getDB().temps||[]).forEach(function(t){
    if(t.date!==date) return;
    if(shift && String(t.shift)!==String(shift)) return;
    if(dept && tempDept(t)!==dept) return;
    if(!out[t.checkpoint]) out[t.checkpoint] = t;
  });
  return out;
}

function thRecordSummary(r){
  return (r.time||'—')+' · '+(r.temp?r.temp+'°F':'—°F')+
         (r.chop?' · Chop '+r.chop+'%':'')+(r.plat?' · Plat '+r.plat+'%':'')+
         (r.line6?' · L6 '+r.line6+'%':'')+(r.completedBy?' · '+r.completedBy:'');
}

function setThShift(n){
  thShift = n;
  thCheckpoint = null;
  document.querySelectorAll('#th-shift .seg').forEach(function(b,i){
    b.classList.toggle('on', i === n-1);
  });
  clearThFields();
  renderThUI();
}

// Cambiar de departamento es cambiar de hoja: el checkpoint se vuelve a escoger
function setThDept(d){
  thDept = esDept(d) ? d : null;
  thCheckpoint = null;
  document.querySelectorAll('#th-dept .seg').forEach(function(b){
    b.classList.toggle('on', b.getAttribute('data-dept') === thDept);
  });
  clearThFields();
  renderThUI();
}

function setThCheckpoint(cp){
  thCheckpoint = cp;
  var existing = thRecordFor(cp);
  if(existing){
    // Ya registrado: se muestra en solo lectura; se corrige en Search
    document.getElementById('th-time').value      = existing.time   || '';
    document.getElementById('th-temp').value      = existing.temp   || '';
    document.getElementById('th-chop').value      = existing.chop   || '';
    document.getElementById('th-plat').value      = existing.plat   || '';
    document.getElementById('th-line6').value     = existing.line6  || '';
    document.getElementById('th-comments').value  = existing.comments||'';
    document.getElementById('th-completed').value = existing.completedBy||'';
  } else {
    clearThFields();
    var now = new Date();
    document.getElementById('th-time').value =
      String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
  }
  renderThUI();
}

// Pinta la seleccion, marca los checkpoints ya tomados y deja el boton y la
// nota de estado como toca.
//
// El recuadro de color que decia "ya esta registrado" se fue: lo dice la nota
// de la barra, al lado del boton que no se puede pulsar, y los campos
// bloqueados ya se ven bloqueados.
function renderThUI(){
  TH_CPS.forEach(function(cp){
    var btn = thCpBtn(cp);
    if(!btn) return;
    var saved = !!thRecordFor(cp);
    btn.classList.toggle('on', thCheckpoint===cp);
    btn.innerHTML = TH_CP_LABEL[cp]+(saved?' <span class="seg-dot" title="Already recorded">\u25cf</span>':'');
  });

  var locked = !!(thCheckpoint && thRecordFor(thCheckpoint));
  thFieldsDisabled(locked);

  var nota = document.getElementById('th-state');
  if(nota){
    if(locked){
      nota.innerHTML = esc(TH_CP_LABEL[thCheckpoint]+' already recorded \u00b7 '+
                           thRecordSummary(thRecordFor(thCheckpoint)))+
        ' \u00b7 <a href="#" onclick="thOpenInSearch();return false">correct it in Search</a>';
    } else {
      nota.textContent = '';
    }
    nota.className = 'cbar-note';
  }

  var btn = document.getElementById('th-save-btn');
  if(btn) btn.disabled = locked;
  renderThSummary();
}

// Corregir un checkpoint ya guardado se hace en Search: se abre con la fecha
// y el turno de esta pantalla
function thOpenInSearch(){
  closeDupModal();
  openTodayLog('temp', document.getElementById('th-date').value, thShift);
}

function thPickAnother(){
  closeDupModal();
  var btn = thCpBtn(thCheckpoint);
  if(btn && btn.scrollIntoView) btn.scrollIntoView({block:'center'});
}

function renderThSummary(){
  var el = document.getElementById('th-summary');
  if(!el) return;
  var date = document.getElementById('th-date').value;
  if(!date || !thShift || !thDept){ el.innerHTML=''; return; }
  var db = getDB();
  var recs = (db.temps||[]).filter(function(t){ return t.date===date && t.shift===thShift && tempDept(t)===thDept; });
  if(!recs.length){ el.innerHTML=''; return; }

  // En la misma caja del dia que Bag Seal: los tres checkpoints siempre a la
  // vista, para ver de un golpe cual falta.
  var filas = TH_CPS.map(function(cp){
    var r = recs.find(function(t){ return t.checkpoint===cp; });
    return '<div class="dl-row">'+
      '<span>'+TH_CP_LABEL[cp]+'</span>'+
      '<span class="dl-t">'+(r ? esc(r.time||'\u2014') : '\u2014')+'</span>'+
      '<span class="dl-soft">'+(r ? esc(r.temp||'\u2014')+'\u00b0F \u00b7 '+
          esc(r.chop||'\u2014')+'% \u00b7 '+esc(r.plat||'\u2014')+'% \u00b7 '+
          esc(r.line6||'\u2014')+'%' : 'Not recorded yet')+'</span>'+
      '<span class="dl-badge'+(r?' ok':'')+'">'+(r ? 'Recorded' : 'Pending')+'</span>'+
    '</div>';
  }).join('');

  el.innerHTML = '<div class="daylist dl-wide">'+filas+'</div>';
}

function saveTempHumidity(){
  if(!thDept){ toast('Select a department'); return; }
  if(!thShift){ toast('Select a shift'); return; }
  if(!thCheckpoint){ toast('Select a checkpoint (Beginning / Middle / End)'); return; }
  var date = document.getElementById('th-date').value;
  if(!date){ toast('Select a date'); return; }

  // Un checkpoint ya guardado no se sobreescribe aqui: se corrige en Search
  var existing = thRecordFor(thCheckpoint);
  if(existing){
    showGuardModal({
      title: TH_CP_LABEL[thCheckpoint]+' is already recorded for '+thDept+', '+(thShift===1?'1st':'2nd')+' shift',
      detail: thRecordSummary(existing),
      ask: 'Pick the checkpoint you are actually taking. To correct the saved one, open it in Search.',
      primaryLabel:'Pick another checkpoint', onPrimary:thPickAnother,
      secondaryLabel:'Correct it in Search',  onSecondary:thOpenInSearch
    });
    return;
  }

  commitTempHumidity(date);
}

function commitTempHumidity(date){
  var db = getDB();
  if(!db.temps) db.temps = [];

  var cpLabel = TH_CP_LABEL;
  var rec = {
    id: newRecordId(),
    date: date,
    shift: thShift,
    dept: thDept,
    checkpoint: thCheckpoint,
    time:  document.getElementById('th-time').value,
    temp:  document.getElementById('th-temp').value,
    chop:  document.getElementById('th-chop').value,
    plat:  document.getElementById('th-plat').value,
    line6: document.getElementById('th-line6').value,
    comments:    document.getElementById('th-comments').value,
    completedBy: document.getElementById('th-completed').value
  };
  db.temps.push(rec);
  saveDB(db,'temps');
  if(window.saveToFirebase) window.saveToFirebase('temps', rec);
  cbtnSaved('th-save-btn', 'Saved');
  logActivity('temp', 'Temp & Humidity recorded',
    cpLabel[thCheckpoint]+' · '+thDept+' · Shift '+(thShift===1?'1st':'2nd')+' · '+date,
    rec.completedBy||(currentUser?currentUser.name:'—'));

  toast(cpLabel[thCheckpoint]+' checkpoint saved');

  // El checkpoint queda sin seleccionar a propósito: así el siguiente registro
  // obliga a elegir cuál se está tomando y no cae sobre el anterior.
  thCheckpoint = null;
  clearThFields();
  renderThUI();
}


