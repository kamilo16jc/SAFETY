// ===== COA ORDERS (Production) =====
// La orden llega en PAPEL: QA la revisa una por una y la sube aqui con su Order,
// su PO y los productos que lleva (pedido del usuario, 10 nov 2026). Sample
// Analysis toma de aqui el Order y el PO cuando se capta la muestra de uno de
// esos productos. El COA se hace por producto, pero todos los de una orden
// llevan el mismo Order y PO.
//
// El LOT lo escribe QA en la orden (pedido del usuario, 12 nov 2026: "yo mismo
// quiero poner el lot number"); ya NO se calcula de la fecha de produccion. Una
// orden de varios dias puede llevar varios, separados por coma. Sample Analysis
// avisa (ambar) si el LOT de la muestra no es uno de ellos. Sin LOT, no avisa.
//
// Rango de fabricacion (pedido del usuario, 11 nov 2026): las ordenes grandes
// se hacen en toda la semana. Con From y To, CADA DIA del rango las muestras de
// sus productos toman el Order y el PO (aunque el producto ya se haya testeado
// otro dia). Fuera del rango no se propone. Sin To es una orden de un dia.
//
// orders: {id, order, po, products:[numero], prodDate, prodTo, lot, notes,
//          customer, customerKey, closed, createdAt, createdBy, editedAt, editedBy}

var orView = 'open', orEditId = null, orPicks = [];
var orCliente = '';          // el cliente escogido para la orden (custKey)

function getOrders(){ var d = getDB(); if(!d.orders) d.orders = []; return d.orders; }

// 00577346 (etiqueta) y 577346 (escrito) son la misma orden
function orNum(x){ return String(x == null ? '' : x).trim().toUpperCase().replace(/^0+(?=\d)/, ''); }

function initOrders(){
  orEditId = null; orPicks = [];
  buildOrdersSheet();
  if(typeof renderProductOptions === 'function') renderProductOptions('or-product-list');
  orLimpiarFila();
  orLlenarPendientes();
  renderOrders();
}

// ---- Cliente y LOT esperado ----
// Todos los clientes de los productos de la orden, no solo el primero de cada
// uno (pedido del usuario, 21 dic 2026: un producto de varios clientes quedaba
// con uno fijo). Primero los que llevan todos los productos de la orden.
function orClientes(nums){
  var cs = {}, cuenta = {}, orden = [];
  (nums || []).forEach(function(n){
    var p = (typeof findProduct === 'function') ? findProduct(n) : null;
    if(!p || p.customerMode === 'none') return;
    var l = (typeof productCustomers === 'function') ? productCustomers(p) : [];
    if(!l.length && typeof productCustomer === 'function'){ var c1 = productCustomer(p); if(c1) l = [c1]; }
    var vistos = {};
    l.forEach(function(c){
      var k = (typeof custKey === 'function') ? custKey(c) : c.company;
      if(!k || vistos[k]) return;
      vistos[k] = 1;
      if(!cs[k]){ cs[k] = c; cuenta[k] = 0; orden.push(k); }
      cuenta[k]++;
    });
  });
  var pos = orden.slice();
  return orden.sort(function(a, b){ return (cuenta[b] - cuenta[a]) || (pos.indexOf(a) - pos.indexOf(b)); })
    .map(function(k){ return {c:cs[k], k:k, todos:cuenta[k] === (nums || []).length}; });
}
// El cliente que se propone: el escogido si sigue en la lista; si no, el unico
// que lleva todos los productos. Con varios posibles no se propone ninguno.
function orClientePropuesto(lista){
  if(orCliente && lista.some(function(x){ return x.k === orCliente; })) return orCliente;
  if(lista.length === 1) return lista[0].k;
  var todos = lista.filter(function(x){ return x.todos; });
  return todos.length === 1 ? todos[0].k : '';
}
function orClienteEscogido(el){
  orCliente = el.value || '';
  el.classList.toggle('an-falta', !orCliente);
}
// ¿La orden se fabrica ese dia? (un dia, o del From al To)
function orDesde(o){ return String((o && o.prodDate) || '').slice(0, 10); }
function orHasta(o){ return String((o && o.prodTo) || '').slice(0, 10) || orDesde(o); }
function orEsRango(o){ return !!(o && o.prodTo && orHasta(o) > orDesde(o)); }
function orCubreDia(o, day){
  var d = String(day || '').slice(0, 10);
  return !!(d && orDesde(o) && d >= orDesde(o) && d <= orHasta(o));
}
// El LOT de la orden: el que escribio QA (uno, o varios separados por coma)
function orLotNormal(v){
  var vistos = {};
  return String(v || '').toUpperCase().split(/[\s,;\/]+/).filter(function(x){
    if(!x || vistos[x]) return false;
    vistos[x] = 1; return true;
  }).join(', ');
}
function orLots(o){ return orLotNormal(o && o.lot).split(', ').filter(Boolean); }
function orderExpectedLot(o){ return orLots(o).join(', '); }
// \u00bfEl LOT de la muestra es uno de los de la orden? Sin LOT en la orden, no se juzga.
function orLotCoincide(o, v){
  var ls = orLots(o);
  v = String(v || '').trim().toUpperCase();
  if(!ls.length || !v) return true;
  var lim = function(x){ return (typeof lotLimpio === 'function') ? lotLimpio(x) : x; };
  return ls.some(function(l){ return l === v || (lim(l) && lim(l) === lim(v)); });
}
function orFechasTexto(o){
  if(!orDesde(o)) return '';
  return orEsRango(o) ? fmtDate(orDesde(o))+' \u2013 '+fmtDate(orHasta(o)) : fmtDate(orDesde(o));
}

// ---- Que muestras ya se testearon de cada orden ----
// Una muestra es de la orden si quedo ligada (orderId) o si lleva su numero de
// orden y es de uno de sus productos.
function orAnalisisDe(o, num){
  if(typeof getAnalyses !== 'function') return [];
  return getAnalyses().filter(function(a){
    if(normNumber(a.product) !== normNumber(num)) return false;
    if(a.orderId != null && a.orderId !== '') return String(a.orderId) === String(o.id);
    return !!orNum(a.order) && orNum(a.order) === orNum(o.order);
  });
}
function orEstadoProducto(o, num){
  var l = orAnalisisDe(o, num);
  if(!l.length) return {estado:'pending'};
  var hecho = l.filter(function(a){ return typeof analysisDone === 'function' ? analysisDone(a) : true; })[0];
  return hecho ? {estado:'done', a:hecho} : {estado:'testing', a:l[0]};
}
function orProgreso(o){
  var ps = o.products || [];
  var hechos = ps.filter(function(n){ return orEstadoProducto(o, n).estado === 'done'; }).length;
  // la de varios dias no se completa mientras se siga fabricando
  var sigue = orEsRango(o) && localDateStr() <= orHasta(o);
  return {hechos:hechos, total:ps.length, completa: ps.length > 0 && hechos === ps.length && !sigue};
}

// ---- Lo que usa Sample Analysis ----
// Las ordenes abiertas que llevan este producto y aun no tienen su muestra; las
// de esa fecha de produccion primero. La de varios dias: cada dia de su rango
// (aunque el producto ya se haya testeado otro dia), y fuera de el, nunca.
function ordersForProduct(num, day){
  num = normNumber(num);
  if(!num) return [];
  return getOrders().filter(function(o){
    if(o.closed) return false;
    if((o.products || []).map(normNumber).indexOf(num) < 0) return false;
    if(orEsRango(o)) return orCubreDia(o, day);
    return orEstadoProducto(o, num).estado === 'pending';
  }).sort(function(a, b){
    var da = orCubreDia(a, day) ? 0 : 1;
    var dbb = orCubreDia(b, day) ? 0 : 1;
    return (da - dbb) || String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
  });
}
// La orden con ese numero (la que lleva el producto, si se da)
function orderByNumber(n, num){
  var k = orNum(n);
  if(!k) return null;
  var l = getOrders().filter(function(o){ return orNum(o.order) === k; });
  if(num){
    var con = l.filter(function(o){ return (o.products || []).map(normNumber).indexOf(normNumber(num)) >= 0; });
    if(con.length) return con[0];
  }
  return l[0] || null;
}
function orderById(id){ return getOrders().filter(function(o){ return String(o.id) === String(id); })[0] || null; }

// ---- Las muestras que se testearon ANTES de subir la orden ----
// Pedido del usuario (20 nov 2026): se testeo el producto sin poner el Order
// (la orden todavia no estaba) y al subirla aqui no pasaba nada: Sample
// Analysis solo toma la orden al CAPTURAR la muestra. Ahora, al guardar la
// orden (o ponerle el LOT, o abrir estas pantallas) se buscan en Sample
// Analysis las muestras de sus productos de sus dias de produccion (o de su
// LOT) que no tienen Order, y se les pone el Order, el PO y se ligan.
// Lo que ya tiene OTRO Order, un COA emitido o clientes de stock no se toca.
// Si la orden se corrige (otro numero), las muestras ligadas a ella la siguen.
function orMuestrasSueltas(o){
  if(!o || o.closed || typeof getAnalyses !== 'function') return [];
  var nums = (o.products || []).map(normNumber), lots = orLots(o), conDia = !!orDesde(o);
  if(!nums.length || (!conDia && !lots.length)) return [];
  return getAnalyses().filter(function(a){
    if(!a || a.coaNo || a.stockOf != null) return false;
    if(nums.indexOf(normNumber(a.product)) < 0) return false;
    if(typeof stockHijos === 'function' && stockHijos(a).length) return false;
    if(o.customerKey && a.customerKey && o.customerKey !== a.customerKey) return false;
    var ligada = a.orderId != null && a.orderId !== '' && String(a.orderId) === String(o.id);
    var suya = String(a.order || '').trim();
    if(a.orderId != null && a.orderId !== '' && !ligada) return false;       // es de otra orden
    if(suya && !ligada && orNum(suya) !== orNum(o.order)) return false;      // tiene otro Order escrito
    var falta = !ligada || orNum(suya) !== orNum(o.order) || (o.po && !String(a.po || '').trim());
    if(!falta) return false;
    if(ligada) return true;
    var dia = String(a.prodDate || a.date || '').slice(0, 10);
    var lot = String((typeof analysisLot === 'function' ? analysisLot(a) : a.lot) || '').trim();
    return (conDia && orCubreDia(o, dia)) || (lots.length > 0 && !!lot && orLotCoincide(o, lot));
  });
}
// Les pone el Order y el PO (el PO solo si no tienen) y las liga; devuelve cuantas
function orLlenarMuestras(o, callado){
  var lista = orMuestrasSueltas(o);
  if(!lista.length) return 0;
  var db = getDB(), quien = currentUser ? currentUser.name : '—';
  lista.forEach(function(a){
    if(orNum(a.order) !== orNum(o.order)){
      if(typeof logAnalysisChange === 'function') logAnalysisChange(a, 'order', a.order, o.order);
      a.order = o.order;
    }
    if(o.po && !String(a.po || '').trim()){
      if(typeof logAnalysisChange === 'function') logAnalysisChange(a, 'po', a.po, o.po);
      a.po = o.po;
    }
    a.orderId = o.id;
    a.editedAt = localISOStr(); a.editedBy = quien;
    if(window.saveToFirebase) window.saveToFirebase('analysis', a);
  });
  saveDB(db, 'analysis');
  var prods = lista.map(function(a){ return normNumber(a.product); }).filter(function(x, i, l){ return l.indexOf(x) === i; });
  if(typeof logActivity === 'function')
    logActivity('analysis', 'COA order set on tested samples',
      'Order '+o.order+(o.po ? ' · PO '+o.po : '')+' · '+lista.length+' sample'+(lista.length === 1 ? '' : 's')+' · '+prods.join(', '), quien);
  if(!callado) toast('Order '+o.order+(o.po ? ' and PO '+o.po : '')+' added to '+lista.length+' sample'+
    (lista.length === 1 ? '' : 's')+' already in Sample Analysis ('+prods.join(', ')+')');
  return lista.length;
}
// Todas las ordenes abiertas: al abrir COA Orders o Sample Analysis, por si la
// orden se subio antes de este arreglo o desde otro equipo
function orLlenarPendientes(){
  var n = 0, ords = [];
  getOrders().forEach(function(o){
    var k = orLlenarMuestras(o, true);
    if(k){ n += k; ords.push(o.order); }
  });
  if(n) toast('Order '+ords.join(', ')+' added to '+n+' sample'+(n === 1 ? '' : 's')+' that were tested before the order was entered');
  return n;
}

// ===== LA HOJA =====
function buildOrdersSheet(){
  var host = document.getElementById('or-sheet');
  if(!host || document.getElementById('or-body')) return;
  host.innerHTML =
    '<div class="sheet-wrap"><table class="sheet"><thead><tr>'+
      '<th class="rn">#</th><th>Order</th><th>PO</th><th>Customer</th>'+
      '<th class="wide">Products</th><th>Production</th><th>LOT</th><th>Tested</th><th></th>'+
    '</tr></thead>'+
    '<tbody id="or-new"><tr class="newrow">'+
      '<td class="rn" id="or-n-rn">New</td>'+
      '<td><input class="cell" id="or-order" placeholder="Order #" autocomplete="off" inputmode="numeric"></td>'+
      '<td><input class="cell" id="or-po" placeholder="PO" autocomplete="off" autocapitalize="characters"></td>'+
      '<td class="soft" id="or-n-cust">—</td>'+
      '<td class="wide"><div class="or-picks" id="or-picks"></div>'+
        '<input class="cell" id="or-product" list="or-product-list" placeholder="Add product #" autocomplete="off" '+
          'autocapitalize="characters" oninput="orProductoTecleado()" '+
          'onkeydown="if(event.key===\'Enter\'){event.preventDefault();orAddPick(true);}"></td>'+
      // un dia, o del From al To si la orden se fabrica en varios dias
      '<td><div class="or-fechas">'+
        '<input type="date" class="cell" id="or-date" aria-label="Production from" title="Production date (or the first day)" onchange="orPintarNueva()">'+
        '<span class="or-a" aria-hidden="true">\u2192</span>'+
        '<input type="date" class="cell" id="or-date-to" aria-label="Production to" title="Last day, when the order is made over several days" onchange="orPintarNueva()">'+
      '</div></td>'+
      '<td><input class="cell or-lot" id="or-lot" placeholder="LOT" autocomplete="off" autocapitalize="characters" '+
        'title="LOT of this order. Made over several days: write each one, separated by commas"></td>'+
      '<td class="soft">—</td>'+
      '<td class="or-acts"><button class="sheet-btn" id="or-save" onclick="orSave()">Add</button>'+
        '<button class="run-del" id="or-cancel" hidden onclick="orCancel()" title="Cancel the edit" aria-label="Cancel the edit">'+
        '<span data-icon="close"></span></button></td>'+
    '</tr></tbody>'+
    '<tbody id="or-body"></tbody></table></div>';
  if(typeof renderIcons === 'function') renderIcons(host);
}

// ---- Los productos de la orden (se escogen del catalogo) ----
function orProductoTecleado(){
  var e = document.getElementById('or-product');
  var v = normNumber(e.value);
  if(!v) return;
  // Al escoger de la lista (o escribir el numero completo) se agrega solo
  var ps = (typeof getProducts === 'function') ? getProducts() : [];
  var exacto = ps.filter(function(p){ return normNumber(p.number) === v; }).length > 0;
  var masLargo = ps.some(function(p){ var n = normNumber(p.number); return n !== v && n.indexOf(v) === 0; });
  if(exacto && !masLargo) orAddPick(false);
}
function orAddPick(avisar){
  var e = document.getElementById('or-product');
  var v = normNumber(e.value);
  if(!v) return;
  var p = (typeof findProduct === 'function') ? findProduct(v) : null;
  if(!p){ if(avisar) toast('Product '+v+' is not in the catalog'); return; }
  var num = normNumber(p.number);
  if(orPicks.indexOf(num) < 0) orPicks.push(num);
  e.value = '';
  orPintarNueva();
  e.focus();
}
function orRemovePick(num){
  orPicks = orPicks.filter(function(x){ return x !== num; });
  orPintarNueva();
}
function orChipsHTML(nums, o){
  return nums.map(function(n){
    var p = (typeof findProduct === 'function') ? findProduct(n) : null;
    var nombre = p ? (p.name || '') : 'not in catalog';
    if(!o){
      return '<span class="or-chip">'+esc(n)+(nombre ? ' <small>'+esc(nombre)+'</small>' : '')+
        '<button type="button" onclick="orRemovePick(\''+esc(n)+'\')" aria-label="Remove '+esc(n)+'">×</button></span>';
    }
    var st = orEstadoProducto(o, n);
    // la de varios dias junta muestras de varios dias: se dice cuantas
    var cuantas = orEsRango(o) ? orAnalisisDe(o, n).length : 0;
    var marca = st.estado === 'done' ? (cuantas > 1 ? '✓ '+cuantas+' samples' : '✓ #'+esc(st.a.seq || '')) :
                st.estado === 'testing' ? 'in test #'+esc(st.a.seq || '') : 'pending';
    return '<span class="or-chip '+st.estado+'" title="'+esc(nombre)+'">'+esc(n)+
      ' <small>'+esc(nombre)+'</small><b>'+marca+'</b></span>';
  }).join('');
}
// Lo que se ve en la fila de alta: los productos escogidos, el cliente y el LOT
function orPintarNueva(){
  var box = document.getElementById('or-picks');
  if(box) box.innerHTML = orChipsHTML(orPicks, null);
  var cs = orClientes(orPicks);
  // la orden que se edita conserva su cliente aunque el producto ya no lo tenga
  var ed = (orEditId != null && typeof orderById === 'function') ? orderById(orEditId) : null;
  if(ed && ed.customerKey && !cs.some(function(x){ return x.k === ed.customerKey; })){
    var ce = (typeof customerById === 'function') ? customerById(ed.customerKey) : null;
    cs.push({c:ce || {company:ed.customer || ed.customerKey}, k:ed.customerKey, todos:false});
  }
  orCliente = orClientePropuesto(cs);
  var cu = document.getElementById('or-n-cust');
  if(!cu) return;
  cu.classList.remove('warn');
  if(cs.length < 2){
    cu.textContent = cs.length ? cs[0].c.company : '\u2014';
    return;
  }
  // varios clientes: se escoge (el mismo nombre dos veces lleva su Customer ID)
  var rep = {};
  cs.forEach(function(x){ rep[x.c.company] = (rep[x.c.company] || 0) + 1; });
  cu.innerHTML = '<select class="cell'+(orCliente ? '' : ' an-falta')+'" id="or-customer" aria-label="Customer of this order" '+
    'title="This product is sold to more than one customer: choose the customer of this order" onchange="orClienteEscogido(this)">'+
    (orCliente ? '' : '<option value="" selected>Choose customer</option>')+
    cs.map(function(x){
      return '<option value="'+esc(x.k)+'"'+(x.k === orCliente ? ' selected' : '')+'>'+
        esc(x.c.company + (rep[x.c.company] > 1 && x.c.customerId ? ' ('+x.c.customerId+')' : ''))+'</option>';
    }).join('')+'</select>';
}
function orLimpiarFila(){
  orEditId = null; orPicks = []; orCliente = '';
  ['or-order', 'or-po', 'or-product', 'or-date', 'or-date-to', 'or-lot'].forEach(function(id){ var e = document.getElementById(id); if(e) e.value = ''; });
  var b = document.getElementById('or-save'); if(b) b.textContent = 'Add';
  var c = document.getElementById('or-cancel'); if(c) c.hidden = true;
  var rn = document.getElementById('or-n-rn'); if(rn) rn.textContent = 'New';
  orPintarNueva();
}
function orCancel(){ orLimpiarFila(); }

// ---- Guardar ----
function orSave(){
  var g = function(id){ var e = document.getElementById(id); return e ? String(e.value).trim() : ''; };
  if(g('or-product')) orAddPick(true);                  // lo que quedo escrito sin agregar
  var order = g('or-order'), po = g('or-po'), date = g('or-date'), hasta = g('or-date-to');
  if(!order){ toast('Enter the order number'); return; }
  if(!orPicks.length){ toast('Add the products of this order'); return; }
  if(hasta && !date){ toast('Enter the first production day too'); return; }
  if(hasta && hasta < date){ toast('The last day is before the first one'); return; }
  if(hasta === date) hasta = '';                        // un solo dia
  var otra = getOrders().filter(function(o){ return orNum(o.order) === orNum(order) && String(o.id) !== String(orEditId); })[0];
  if(otra && !confirm('Order '+order+' already exists. Save another one with the same number?')) return;

  var cs = orClientes(orPicks);
  if(cs.length > 1 && !orCliente){
    toast('These products are sold to more than one customer: choose the customer of this order');
    var sc = document.getElementById('or-customer'); if(sc) sc.focus();
    return;
  }
  var ck = cs.length > 1 ? orCliente : (cs[0] ? cs[0].k : '');
  var c = ck ? ((typeof customerById === 'function' && customerById(ck)) ||
               (cs.filter(function(x){ return x.k === ck; })[0] || {}).c || null) : null;
  var db = getDB(); if(!db.orders) db.orders = [];
  var quien = currentUser ? currentUser.name : '—';
  var rec;
  if(orEditId != null){
    rec = db.orders.filter(function(o){ return String(o.id) === String(orEditId); })[0];
    if(!rec){ orLimpiarFila(); return; }
    rec.editedAt = localISOStr(); rec.editedBy = quien;
  } else {
    rec = {id:newRecordId(), closed:false, createdAt:localISOStr(), createdBy:quien};
    db.orders.push(rec);
  }
  rec.order = order; rec.po = po; rec.products = orPicks.slice(); rec.prodDate = date;
  if(hasta) rec.prodTo = hasta; else delete rec.prodTo;
  rec.lot = orLotNormal(g('or-lot'));
  rec.customer = c ? c.company : ''; rec.customerKey = c ? ck : '';
  saveDB(db, 'orders');
  if(window.saveToFirebase) window.saveToFirebase('orders', rec);
  if(typeof logActivity === 'function')
    logActivity('analysis', orEditId != null ? 'COA order edited' : 'COA order added',
      'Order '+order+(po ? ' · PO '+po : '')+' · '+rec.products.length+' products', quien);
  toast((orEditId != null ? 'Order '+order+' updated' : 'Order '+order+' added')+' · '+rec.products.length+' products');
  // las muestras que ya se testearon sin el Order lo toman ahora
  orLlenarMuestras(rec);
  orLimpiarFila();
  renderOrders();
  var e = document.getElementById('or-order'); if(e) e.focus();
}

function orEdit(id){
  var o = orderById(id);
  if(!o) return;
  orEditId = o.id; orPicks = (o.products || []).slice(); orCliente = o.customerKey || '';
  var set = function(k, v){ var e = document.getElementById(k); if(e) e.value = v || ''; };
  set('or-order', o.order); set('or-po', o.po); set('or-date', String(o.prodDate || '').slice(0, 10));
  set('or-date-to', orEsRango(o) ? orHasta(o) : '');
  set('or-lot', orLotNormal(o.lot));
  var b = document.getElementById('or-save'); if(b) b.textContent = 'Save';
  var c = document.getElementById('or-cancel'); if(c) c.hidden = false;
  var rn = document.getElementById('or-n-rn'); if(rn) rn.textContent = 'Edit';
  orPintarNueva();
  var e = document.getElementById('or-order'); if(e){ e.focus(); e.scrollIntoView({block:'center'}); }
}
function orDelete(id){
  var o = orderById(id);
  if(!o) return;
  if(!confirm('Delete order '+o.order+'? The samples keep their Order and PO.')) return;
  var db = getDB();
  db.orders = (db.orders || []).filter(function(x){ return String(x.id) !== String(id); });
  saveDB(db, 'orders');
  if(o._fbId && window.deleteFromFirebase) window.deleteFromFirebase('orders', o._fbId);
  if(String(orEditId) === String(id)) orLimpiarFila();
  renderOrders();
  toast('Order '+o.order+' deleted');
}
// El LOT se escribe tambien en la fila guardada, sin abrir Edit
function orLotEdit(id, el){
  var db = getDB();
  var o = (db.orders || []).filter(function(x){ return String(x.id) === String(id); })[0];
  if(!o) return;
  var v = orLotNormal(el.value), antes = orLotNormal(o.lot);
  el.value = v;
  if(v === antes) return;
  o.lot = v;
  o.editedAt = localISOStr(); o.editedBy = currentUser ? currentUser.name : '—';
  saveDB(db, 'orders');
  if(window.saveToFirebase) window.saveToFirebase('orders', o);
  if(typeof logActivity === 'function')
    logActivity('analysis', 'COA order LOT', 'Order '+(o.order || '')+': '+(antes || '—')+' → '+(v || '—'),
      currentUser ? currentUser.name : '—');
  toast(v ? 'Order '+o.order+' · LOT '+v+' saved' : 'Order '+o.order+' · LOT cleared');
  // con el LOT puede aparecer una muestra que ya se habia testeado
  if(orLlenarMuestras(o)) renderOrders();
}
// Cerrar a mano una orden que no se va a completar (ya no se propone)
function orToggleClosed(id){
  var db = getDB();
  var o = (db.orders || []).filter(function(x){ return String(x.id) === String(id); })[0];
  if(!o) return;
  o.closed = !o.closed;
  o.editedAt = localISOStr(); o.editedBy = currentUser ? currentUser.name : '—';
  saveDB(db, 'orders');
  if(window.saveToFirebase) window.saveToFirebase('orders', o);
  renderOrders();
  toast(o.closed ? 'Order '+o.order+' closed: Sample Analysis stops offering it' : 'Order '+o.order+' reopened');
}

// ===== FILTROS Y VISTA =====
function setOrView(v){ orView = v; renderOrders(); }
function orFiltrar(){ renderOrders(); }
function orOnKey(e){ if(e.key === 'Enter') renderOrders(); }

function renderOrders(){
  var body = document.getElementById('or-body');
  if(!body) return;
  var q = String((document.getElementById('or-search') || {}).value || '').trim().toLowerCase();
  var todas = getOrders().slice().sort(function(a, b){
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  }).map(function(o){ return {o:o, p:orProgreso(o)}; });
  if(q){
    todas = todas.filter(function(x){
      var o = x.o;
      return [o.order, o.po, o.customer, (o.products || []).join(' '), o.lot, o.notes].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  var abierta = function(x){ return !x.o.closed && !x.p.completa; };
  var abiertas = todas.filter(abierta);
  var pendientes = abiertas.reduce(function(n, x){ return n + (x.p.total - x.p.hechos); }, 0);
  var completas = todas.filter(function(x){ return x.p.completa; });

  var kp = document.getElementById('or-kpis');
  if(kp){
    kp.innerHTML =
      kpiCard(abiertas.length, 'open orders', {icono:'doc', on:orView === 'open', click:"setOrView('open')"}) +
      kpiCard(pendientes, 'products to test', {tono:'bad', icono:'alert', on:orView === 'pending', click:"setOrView('open')"}) +
      kpiCard(completas.length, 'complete', {tono:'ok', icono:'check', on:orView === 'done', click:"setOrView('done')"}) +
      kpiCard(todas.length, 'all orders', {icono:'grid', on:orView === 'all', click:"setOrView('all')"});
    renderIcons(kp);
  }

  var lista = todas.filter(function(x){
    if(orView === 'open') return abierta(x);
    if(orView === 'done') return x.p.completa;
    return true;
  });
  if(!lista.length){
    body.innerHTML = '<tr><td colspan="9" class="sheet-empty" style="border:0">'+
      (todas.length ? 'Nothing in this view. Tap another card to see the rest.'
                    : 'No orders yet. Fill the top row with the order number, its PO and its products.')+'</td></tr>';
    return;
  }
  body.innerHTML = lista.map(function(x, i){ return orRowHTML(x.o, x.p, i+1); }).join('');
  renderIcons(body);
}

function orRowHTML(o, pr, i){
  var estado = o.closed ? '<span class="pill">Closed</span>' :
               pr.completa ? '<span class="pill ok">'+pr.hechos+' / '+pr.total+'</span>' :
               '<span class="pill'+(pr.hechos ? ' warn' : ' bad')+'">'+pr.hechos+' / '+pr.total+'</span>';
  return '<tr'+(pr.completa ? ' class="done"' : '')+'>'+
    '<td class="rn">'+i+'</td>'+
    '<td class="code">'+esc(o.order || '—')+'</td>'+
    '<td class="code">'+esc(o.po || '—')+'</td>'+
    '<td class="soft">'+esc(o.customer || '—')+'</td>'+
    '<td class="wide"><div class="or-picks">'+orChipsHTML(o.products || [], o)+'</div></td>'+
    '<td class="soft or-cuando">'+(!o.prodDate ? '—' : !orEsRango(o) ? esc(fmtDate(orDesde(o)))
      : esc(fmtDate(orDesde(o)))+'<br><span class="or-hasta">to '+esc(fmtDate(orHasta(o)))+'</span>')+'</td>'+
    '<td class="code"><input class="cell or-lot" placeholder="Add LOT" autocomplete="off" autocapitalize="characters" '+
      'aria-label="LOT of order '+esc(o.order)+'" value="'+esc(orLotNormal(o.lot))+'" '+
      'title="LOT of this order. Several days: separate them with commas" onchange="orLotEdit('+o.id+',this)"></td>'+
    '<td>'+estado+'</td>'+
    '<td class="or-acts"><div class="or-acts-in">'+
      '<button class="ico-btn sm" type="button" data-tip="Edit the order" aria-label="Edit order '+esc(o.order)+'" onclick="orEdit('+o.id+')"><span data-icon="note"></span></button>'+
      '<button class="ico-btn sm" type="button" data-tip="'+(o.closed ? 'Reopen' : 'Close: stop offering it in Sample Analysis')+'" '+
        'aria-label="'+(o.closed ? 'Reopen' : 'Close')+' order '+esc(o.order)+'" onclick="orToggleClosed('+o.id+')"><span data-icon="'+(o.closed ? 'back' : 'lock')+'"></span></button>'+
      '<button class="run-del" type="button" title="Delete" aria-label="Delete order '+esc(o.order)+'" onclick="orDelete('+o.id+')"><span data-icon="close"></span></button>'+
    '</div></td>'+
  '</tr>';
}

// La lista a Excel, en el orden en que se capturo
function exportOrdersCSV(){
  var l = (typeof xlEntryOrder === 'function') ? xlEntryOrder(getOrders()) : getOrders();
  if(!l.length){ toast('No orders to export'); return; }
  var out = [['Order', 'PO', 'Customer', 'Product', 'Description', 'Prod. from', 'Prod. to', 'LOT', 'Status', 'Sample #']];
  l.forEach(function(o){
    (o.products || []).forEach(function(n){
      var p = (typeof findProduct === 'function') ? findProduct(n) : null;
      var st = orEstadoProducto(o, n);
      out.push([o.order || '', o.po || '', o.customer || '', n, p ? (p.name || '') : '',
        orDesde(o), orEsRango(o) ? orHasta(o) : '', orLotNormal(o.lot),
        st.estado === 'done' ? 'Tested' : st.estado === 'testing' ? 'In test' : (o.closed ? 'Closed' : 'Pending'),
        st.a ? (st.a.seq || '') : '']);
    });
  });
  downloadCSV('coa-orders-'+localDateStr()+'.csv', out);
}
