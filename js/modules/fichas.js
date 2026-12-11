// ===== COA › COA FORMATS: LA FICHA DE CADA CLIENTE PARA CADA PRODUCTO =====
// Pedido del usuario (10 dic 2026): un mismo producto se vende a varios
// clientes y cada uno lo pide distinto en su COA (01164 = "Aged Romano" para
// uno y "Romano" para otro; otro empaque, otros tests, laboratorio o no). Por
// eso lo que imprime el COA no puede vivir en el producto: vive aqui, en una
// ficha por cliente + producto, sacada de su forma de SharePoint.
//
// - Producto = lo que fabricamos. Ficha = como lo pide ese cliente en su COA.
// - Tests "nexora": los llena Nexora (Moisture, Fat, pH, Yeast, Mold).
//   Tests "manager": quedan en blanco; el Quality Manager pone el resultado del
//   laboratorio y firma (decision del usuario, 10 dic 2026).
// - Una ficha "To review" no genera COA automatico hasta que alguien la
//   compara con la forma y la marca "Verified".
// - Fecha de fabricacion: la REAL (nunca sacada del LOT: a veces se fabrica un
//   dia antes con el LOT del dia siguiente). La expiracion se cuenta desde ahi.
//
// Las fichas son CONFIDENCIALES: viven solo en Firestore (coaFichas) y en
// memoria; nunca en el repo ni en el localStorage del telefono. En el servidor
// de diseno (sin Firebase) se guardan en el localStorage de esa copia.

var FICHAS = null;            // en memoria
var fiQuitar = null;          // listener de Firestore
var fiQ = '', fiEstado = 'all';
var FI_LOCAL_KEY = 'nx-coaFichas-dev';

function fiLocal(){ return typeof window.coaFichasWatch !== 'function'; }
function fiCargar(){
  if(FICHAS !== null || fiQuitar) return;
  if(fiLocal()){
    try { FICHAS = JSON.parse(localStorage.getItem(FI_LOCAL_KEY) || '[]'); } catch(e){ FICHAS = []; }
    return;
  }
  fiQuitar = window.coaFichasWatch(function(lista){
    if(!lista) return;
    FICHAS = lista;
    var s = document.getElementById('screen-coaformats');
    if(s && s.classList.contains('active')) renderFichas();
  });
}
function getFichas(){ fiCargar(); return FICHAS || []; }
function fichaById(id){ return getFichas().filter(function(f){ return String(f.id) === String(id); })[0] || null; }
// Las fichas de un cliente o de un producto (para el COA y para comparar)
function fichasDeProducto(num){
  var n = normNumber(num);
  return getFichas().filter(function(f){ return normNumber(f.num) === n; });
}
function fichaPara(cust, num){
  if(!cust) return null;
  var k = custKey(cust), n = normNumber(num);
  return getFichas().filter(function(f){
    return normNumber(f.num) === n && fiCliente(f) && custKey(fiCliente(f)) === k;
  })[0] || null;
}

function fiGuardarLista(lista){
  if(fiLocal()){
    var todas = getFichas(), porId = {};
    todas.forEach(function(f, i){ porId[f.id] = i; });
    lista.forEach(function(f){ if(porId[f.id] != null) todas[porId[f.id]] = f; else todas.push(f); });
    localStorage.setItem(FI_LOCAL_KEY, JSON.stringify(todas));
    return Promise.resolve(lista.length);
  }
  return window.coaFichasPut(lista);
}
function fiGuardar(f){ return fiGuardarLista([f]); }

// ---- El cliente de Nexora de la ficha ----
// La forma trae el Customer ID; el mismo ID a veces lo comparten dos clientes
// (y a veces la forma lo escribe distinto), asi que se desempata por nombre.
function fiNorm(s){ return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }
function fiCliente(f){
  if(!f) return null;
  if(f.custKey){ var k = customerById(f.custKey); if(k) return k; }
  var id = String(f.customerId || '').toUpperCase();
  var lista = (typeof getCustomers === 'function') ? getCustomers() : [];
  var mismos = lista.filter(function(c){ return String(c.customerId || '').toUpperCase() === id; });
  if(mismos.length === 1) return mismos[0];
  var nom = fiNorm(f.company);
  if(mismos.length > 1) return mismos.filter(function(c){ return fiNorm(c.company) === nom; })[0] || null;
  return lista.filter(function(c){ return nom && fiNorm(c.company) === nom; })[0] || null;
}

// Lo que hay que mirar: lo que encontro la lectura de la forma + lo de hoy
function fiProblemas(f){
  var out = (f.issues || []).slice();
  if(!fiCliente(f)) out.push('Customer '+(f.customerId || '?')+' is not in Nexora');
  if(f.num && typeof findProduct === 'function' && !findProduct(f.num)) out.push('Product '+f.num+' is not in Nexora');
  return out;
}

// ---- Pantalla ----
function initFichas(){
  fiCargar();
  var q = document.getElementById('fi-q'), e = document.getElementById('fi-estado');
  if(q) q.value = fiQ;
  if(e) e.value = fiEstado;
  var imp = document.getElementById('fi-import-wrap');
  if(imp) imp.style.display = (currentUser && currentUser.role === 'admin') ? '' : 'none';
  renderFichas();
}
function fiBuscar(){
  var q = document.getElementById('fi-q'), e = document.getElementById('fi-estado');
  fiQ = q ? q.value.trim() : '';
  fiEstado = e ? e.value : 'all';
  renderFichas();
}

function fiFiltradas(){
  var q = fiQ.toLowerCase();
  return getFichas().filter(function(f){
    if(fiEstado === 'review' && f.status === 'verified') return false;
    if(fiEstado === 'verified' && f.status !== 'verified') return false;
    if(fiEstado === 'issues' && !fiProblemas(f).length) return false;
    if(!q) return true;
    return [f.company, f.customerId, f.num, f.desc, f.part, f.pack].join(' ').toLowerCase().indexOf(q) >= 0;
  }).sort(function(a, b){
    return String(a.company || a.customerId).localeCompare(String(b.company || b.customerId)) ||
           String(a.num).localeCompare(String(b.num));
  });
}

function fiTestsHTML(f){
  var casa = (f.tests || []).filter(function(t){ return t.fill !== 'manager'; }).length;
  var lab = (f.tests || []).filter(function(t){ return t.fill === 'manager'; });
  return '<span class="soft">'+casa+'</span>'+lab.map(function(t){
    return ' <span class="tag warn" data-tip="Filled in by the Quality Manager">'+esc(t.test)+'</span>';
  }).join('');
}
function fiExtraTexto(e){
  if(e.tipo === 'expiration') return 'Expiration'+(e.dias ? ' +'+e.dias+'d' : '');
  if(e.tipo === 'quantity') return 'Quantity';
  return e.label;
}
function fiEnvio(f){
  var n = (f.notes || []).filter(function(t){ return /ship|go with|pallet/i.test(t); })[0];
  return n ? '<span class="tag" data-tip="'+esc(n)+'">'+(/pallet/i.test(n) ? 'With pallet' : 'With order')+'</span>' : '';
}

function renderFichas(){
  var host = document.getElementById('fi-sheet');
  if(!host) return;
  var todas = getFichas();
  var kp = document.getElementById('fi-kpis');
  if(kp){
    var ver = todas.filter(function(f){ return f.status === 'verified'; }).length;
    var pro = todas.filter(function(f){ return f.status !== 'verified' && fiProblemas(f).length; }).length;
    kp.innerHTML = kpiCard(todas.length, 'COA formats', {icono:'doc'}) +
      kpiCard(ver, 'verified', {tono:'ok', icono:'check'}) +
      kpiCard(todas.length - ver, 'to review', {tono:(todas.length - ver) ? 'warn' : '', icono:'clipboard'}) +
      kpiCard(pro, 'with something to check', {tono:pro ? 'warn' : '', icono:'alert'});
    renderIcons(kp);
  }
  var lista = fiFiltradas();
  if(!lista.length){
    host.innerHTML = '<div class="sheet-empty">'+(todas.length
      ? 'Nothing matches the search.'
      : 'No COA formats yet. An administrator imports them from the customers’ COA forms.')+'</div>';
    return;
  }
  host.innerHTML =
    '<div class="sheet-wrap"><table class="sheet"><thead><tr>'+
      '<th class="rn">#</th><th class="wide">Customer</th><th>ID</th><th>Product #</th>'+
      '<th class="wide">Description on the COA</th><th>Part #</th><th>Packaging</th>'+
      '<th>Tests</th><th>Extra</th><th>Status</th><th></th>'+
    '</tr></thead><tbody>'+
    lista.map(function(f, i){
      var pr = fiProblemas(f);
      var est = f.status === 'verified'
        ? '<span class="pill ok">Verified</span>'
        : (pr.length ? '<span class="pill warn" data-tip="'+esc(pr.join('\n'))+'" data-tip-tap>'+pr.length+' to check</span>'
                     : '<span class="pill">To review</span>');
      return '<tr>'+
        '<td class="rn">'+(i + 1)+'</td>'+
        '<td>'+esc(f.company || '—')+'</td>'+
        '<td class="code">'+esc(f.customerId || '—')+'</td>'+
        '<td class="code">'+esc(f.num || '—')+'</td>'+
        '<td>'+esc(f.desc || '—')+'</td>'+
        '<td class="code">'+esc(f.part || '—')+'</td>'+
        '<td class="soft">'+esc(f.pack || '—')+'</td>'+
        '<td>'+fiTestsHTML(f)+'</td>'+
        '<td>'+(f.extra || []).map(function(e){ return '<span class="tag">'+esc(fiExtraTexto(e))+'</span>'; }).join(' ')+
          ' '+fiEnvio(f)+'</td>'+
        '<td>'+est+'</td>'+
        '<td><button class="sheet-btn" type="button" onclick="fiAbrir(\''+esc(f.id)+'\')">Open</button></td>'+
      '</tr>';
    }).join('')+
    '</tbody></table></div>';
}

// ---- La ficha: lo que dice la forma al lado de lo que va a imprimir Nexora ----
function fiDif(actual, forma){
  return (String(forma || '') !== String(actual || ''))
    ? '<div class="rec-hint">Form: '+esc(forma || '(empty)')+'</div>' : '';
}
function fiAbrir(id){
  var f = fichaById(id);
  if(!f){ toast('COA format not found'); return; }
  var src = f.src || {};
  var pr = fiProblemas(f);
  var c = fiCliente(f);
  var inp = function(k, v){ return '<input type="text" class="field" id="fi-'+k+'" value="'+esc(v || '')+'">'; };

  var arriba = pr.length ? '<div class="rec-block"><div class="rec-lbl">To check</div><div>'+
      pr.map(function(p){ return '<span class="pill warn">'+esc(p)+'</span>'; }).join(' ')+'</div></div>' : '';
  var body =
    '<div class="sec-label">Product on this customer’s COA</div>'+
    '<div class="rec-grid">'+
      recEdit('Product description', inp('desc', f.desc)+fiDif(f.desc, src.desc))+
      recEdit('Customer Part #', inp('part', f.part)+fiDif(f.part, src.part))+
      recEdit('Product packaging', inp('pack', f.pack)+fiDif(f.pack, src.pack))+
      recEdit('Caputo product #', inp('num', f.num))+
    '</div>'+
    ((f.extra || []).length ? '<div class="sec-label">Extra fields this customer asks for</div><div class="rec-grid">'+
      f.extra.map(function(e, i){
        if(e.tipo === 'expiration')
          return recEdit(esc(e.label), '<input type="text" class="field" inputmode="numeric" id="fi-x'+i+'" value="'+esc(e.dias || '')+
            '" placeholder="days">'+'<div class="rec-hint">Days after the date of manufacture</div>');
        if(e.tipo === 'quantity') return recRow(esc(e.label), '<span class="soft">From the order</span>');
        return recEdit(esc(e.label), '<input type="text" class="field" id="fi-x'+i+'" value="'+esc(e.value || '')+'">');
      }).join('')+'</div>' : '')+
    ((f.notes || []).length ? recBlock('Notes on the form', f.notes.join('\n')) : '');
  var cliente =
    '<div class="sec-label">Customer</div>'+
    (c ? '' : '<div class="rec-hint">Not in Nexora yet: create it in Customers with these data from its form.</div>')+
    '<div class="rec-grid">'+
      [['company','Customer name'],['customerId','Customer ID'],['code','Customer code'],['phone','Customer phone'],
       ['fax','Customer fax'],['contact','Customer contact'],['email','Customer email']].map(function(x){
        var enForma = (src.cliente || {})[x[0]] || '';
        var enNexora = c ? (c[x[0]] || '') : '';
        var igual = fiNorm(enForma) === fiNorm(enNexora);
        if(!c) return recRow(x[1], esc(enForma || '—'));
        return recRow(x[1], esc(enNexora || '—')+
          (!igual && c ? '<div class="rec-hint">Form: '+esc(enForma || '(empty)')+
            ' <button type="button" class="sheet-btn" onclick="fiCopiarCliente(\''+esc(f.id)+'\',\''+x[0]+'\')">Use</button></div>' : ''));
      }).join('')+
    '</div>';

  var otros = fichasDeProducto(f.num).filter(function(o){ return o.id !== f.id; });
  var tests =
    '<div class="sec-label">Tests on the COA</div>'+
    '<div class="sheet-wrap"><table class="sheet"><thead><tr>'+
      '<th>Section</th><th>Test</th><th>Method</th><th>Target</th><th>Unit</th><th>Result by</th>'+
    '</tr></thead><tbody>'+
    (f.tests || []).map(function(t, i){
      var cel = function(k){ return '<td><input class="cell" id="fi-t'+i+'-'+k+'" value="'+esc(t[k] || '')+'"></td>'; };
      return '<tr>'+cel('sec')+cel('test')+cel('method')+cel('target')+cel('unit')+
        '<td><select class="cell" id="fi-t'+i+'-fill">'+
          '<option value="nexora"'+(t.fill !== 'manager' ? ' selected' : '')+'>Nexora</option>'+
          '<option value="manager"'+(t.fill === 'manager' ? ' selected' : '')+'>Quality Manager</option>'+
        '</select>'+(t.added ? ' <span class="tag warn" data-tip="Not on the form: the lab list asks for it">Lab list</span>' : '')+'</td>'+
      '</tr>';
    }).join('')+
    '</tbody></table></div>';
  var lado = cliente+
    (otros.length ? '<div class="sec-label">Same product, other customers</div>'+
      '<div class="sheet-wrap"><table class="sheet"><tbody>'+
      otros.map(function(o){
        return '<tr><td class="code">'+esc(o.customerId || '')+'</td><td>'+esc(o.desc || '')+'</td>'+
          '<td class="soft">'+esc(o.pack || '')+'</td>'+
          '<td>'+(o.status === 'verified' ? '<span class="pill ok">Verified</span>' : '<span class="pill">To review</span>')+'</td>'+
          '<td><button class="sheet-btn" type="button" onclick="fiAbrir(\''+esc(o.id)+'\')">Open</button></td></tr>';
      }).join('')+'</tbody></table></div>' : '');

  body = arriba+'<div class="rec-cols"><div class="rec-main">'+body+'</div><div class="rec-side">'+lado+'</div></div>'+
    tests+'<div class="rec-hint">From the form '+esc(src.file || '')+'</div>';
  var acciones = saveBtn("fiGuardarVentana('"+esc(f.id)+"',this,false)", {texto:'Save'})+
    (f.status === 'verified'
      ? '<button type="button" class="btn-ghost" onclick="fiGuardarVentana(\''+esc(f.id)+'\',this,\'review\')">Back to review</button>'+
        '<span class="rec-hint">Verified by '+esc(f.verifiedBy || '—')+(f.verifiedAt ? ' · '+esc(String(f.verifiedAt).slice(0, 10)) : '')+'</span>'
      : '<button type="button" class="btn-solid" onclick="fiGuardarVentana(\''+esc(f.id)+'\',this,\'verified\')">Save as verified</button>');
  openRecordModal('COA format · '+esc(f.customerId || '')+' · '+esc(f.num || ''), body, acciones, {ancho:'wide'});
}

function fiGuardarVentana(id, btn, estado){
  var f = fichaById(id);
  if(!f) return;
  var g = function(k){ var e = document.getElementById(k); return e ? String(e.value).trim() : ''; };
  var n = JSON.parse(JSON.stringify(f));
  n.desc = g('fi-desc'); n.part = g('fi-part'); n.pack = g('fi-pack'); n.num = g('fi-num');
  (n.extra || []).forEach(function(e, i){
    if(e.tipo === 'quantity') return;
    var v = g('fi-x'+i);
    if(e.tipo === 'expiration'){ var d = parseInt(v, 10); e.dias = isNaN(d) ? null : d; }
    else e.value = v;
  });
  (n.tests || []).forEach(function(t, i){
    ['sec','test','method','target','unit','fill'].forEach(function(k){
      var e = document.getElementById('fi-t'+i+'-'+k);
      if(e) t[k] = String(e.value).trim();
    });
  });
  if(!n.desc){ toast('The product description cannot be empty'); return; }
  var quien = currentUser ? currentUser.name : '—';
  n.editedBy = quien; n.editedAt = localISOStr();
  if(estado === 'verified'){ n.status = 'verified'; n.verifiedBy = quien; n.verifiedAt = localISOStr(); }
  if(estado === 'review'){ n.status = 'review'; }
  var c = fiCliente(n);
  if(c) n.custKey = custKey(c);
  fiGuardar(n).then(function(){
    if(fiLocal()){ var l = getFichas(); for(var i = 0; i < l.length; i++) if(l[i].id === n.id) l[i] = n; }
    if(typeof logActivity === 'function')
      logActivity('analysis', estado === 'verified' ? 'COA format verified' : 'COA format edited',
        (n.customerId || '')+' · '+(n.num || '')+' · '+n.desc, quien);
    if(btn && btn.classList.contains('btn-save')) flashSaved(btn);
    toast(estado === 'verified' ? 'Verified' : (estado === 'review' ? 'Back to review' : 'Saved'));
    renderFichas();
    if(estado) fiAbrir(n.id);
  }).catch(function(e){ console.error(e); toast('Could not save: check the connection'); });
}

// Pasa al cliente de Nexora el dato que trae su forma (lo decide quien mira)
function fiCopiarCliente(id, campo){
  var f = fichaById(id), c = fiCliente(f);
  if(!f || !c) return;
  var v = ((f.src || {}).cliente || {})[campo] || '';
  var antes = c[campo] || '';
  if(!confirm('Change the customer’s '+campo+'\nfrom: '+(antes || '(empty)')+'\nto: '+(v || '(empty)')+' ?')) return;
  if(campo === 'customerId') v = v.toUpperCase();
  c[campo] = v;
  c.updatedBy = currentUser ? currentUser.name : '—'; c.updatedAt = localISOStr();
  var db = getDB();
  saveDB(db);
  if(window.saveCustomersToFirebase) window.saveCustomersToFirebase(db.customers);
  if(typeof logActivity === 'function')
    logActivity('admin', 'Customer updated from its COA form', (c.customerId || '')+' · '+campo+': '+antes+' → '+v,
      currentUser ? currentUser.name : '—');
  fiAbrir(id);
}

// ---- Importar (solo Admin): el paquete que se arma de las formas de SharePoint ----
// Lo ya revisado (editado o verificado) no se pisa.
function fiImportar(input){
  var file = input && input.files && input.files[0];
  if(!file) return;
  var r = new FileReader();
  r.onload = function(){
    var pk;
    try { pk = JSON.parse(r.result); } catch(e){ toast('That file is not a COA formats package'); input.value = ''; return; }
    var nuevas = (pk && pk.version === 1 && pk.fichas) || [];
    if(!nuevas.length){ toast('That file has no COA formats'); input.value = ''; return; }
    var hay = {}; getFichas().forEach(function(f){ hay[f.id] = f; });
    var quien = currentUser ? currentUser.name : '—', ahora = localISOStr();
    var subir = [], quedan = 0;
    nuevas.forEach(function(f){
      var y = hay[f.id];
      if(y && (y.status === 'verified' || y.editedAt)){ quedan++; return; }
      var n = Object.assign({}, f, {importedBy: quien, importedAt: ahora});
      var c = fiCliente(n);
      if(c) n.custKey = custKey(c);
      subir.push(n);
    });
    if(!confirm('Import '+subir.length+' COA formats?'+(quedan ? '\n'+quedan+' already reviewed stay as they are.' : ''))){
      input.value = ''; return;
    }
    fiGuardarLista(subir).then(function(){
      if(fiLocal()) { try { FICHAS = JSON.parse(localStorage.getItem(FI_LOCAL_KEY) || '[]'); } catch(e){} }
      if(typeof logActivity === 'function')
        logActivity('analysis', 'COA formats imported', subir.length+' formats'+(quedan ? ' · '+quedan+' kept' : ''), quien);
      toast(subir.length+' COA formats imported');
      renderFichas();
    }).catch(function(e){ console.error(e); toast('Import failed: check the connection'); });
    input.value = '';
  };
  r.readAsText(file);
}
