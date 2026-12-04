// ===== CONTROL DEL LOT CON FOTOS (verificacion de peso) =====
// Dos fotos opcionales por registro: el lot impreso en la BOLSA y el de la
// ETIQUETA. De cada una se intenta leer el lot (js/modules/lot-ocr.js); si no
// se puede, el operador lo escribe mirando la foto. Con los dos lots la app
// dice si coinciden y si son de la fecha de produccion. Si no coinciden, pide
// un comentario antes de guardar.
//
// Las fotos se achican aqui mismo (1280 px, JPEG 70 %: de 3-4 MB a unos
// 60-200 KB, y de paso pierden el GPS y los datos del telefono) y suben a
// SharePoint por dos funciones de Firebase (ver functions/index.js). El
// registro guarda solo el nombre del archivo, que se inventa aqui: asi se
// puede guardar sin señal. La foto espera en el telefono (IndexedDB, que si
// aguanta imagenes; localStorage no) hasta que haya conexion.

var WP_UPLOAD = 'https://us-central1-envirotrack-5173f.cloudfunctions.net/safetyPhotoUpload';
var WP_GET    = 'https://us-central1-envirotrack-5173f.cloudfunctions.net/safetyPhotoGet';
var WP_LADO = 1280, WP_CALIDAD = 0.7;

var WP_TIPOS = {bag:'Bag LOT', label:'Label'};
var wpFotos = {bag:null, label:null};     // {b64,w,h,kb} de cada foto, antes de guardar
var wpComo  = {bag:null, label:null};     // 'read' | 'typed' | 'reading' | 'notfound'
var wpPara  = null;                       // a que espacio va la foto que se esta tomando
var wpCache = {};                         // fileName -> data URI ya traida

// ---- La cola en el telefono ----
var _wpDb = null;
function wpDB(){
  if(_wpDb) return _wpDb;
  _wpDb = new Promise(function(ok, mal){
    if(!window.indexedDB){ mal(new Error('IndexedDB not available')); return; }
    var r = indexedDB.open('nexora-fotos', 1);
    r.onupgradeneeded = function(){ r.result.createObjectStore('cola', {keyPath:'fileName'}); };
    r.onsuccess = function(){ ok(r.result); };
    r.onerror = function(){ mal(r.error); };
  });
  return _wpDb;
}
function _wpPedir(modo, hacer){
  return wpDB().then(function(db){
    return new Promise(function(ok, mal){
      var tx = db.transaction('cola', modo);
      var req = hacer(tx.objectStore('cola'));
      tx.oncomplete = function(){ ok(req ? req.result : undefined); };
      tx.onerror = tx.onabort = function(){ mal(tx.error); };
    });
  });
}
function wpColaPut(it){ return _wpPedir('readwrite', function(s){ return s.put(it); }); }
function wpColaGet(fn){ return _wpPedir('readonly',  function(s){ return s.get(fn); }); }
function wpColaDel(fn){ return _wpPedir('readwrite', function(s){ return s.delete(fn); }); }
function wpColaAll(){   return _wpPedir('readonly',  function(s){ return s.getAll(); }).then(function(x){ return x || []; }); }

// ---- Cargar y achicar ----
function wpCargarImagen(file){
  if(window.createImageBitmap)
    return createImageBitmap(file, {imageOrientation:'from-image'}).catch(function(){ return createImageBitmap(file); });
  return new Promise(function(ok, mal){
    var img = new Image(), u = URL.createObjectURL(file);
    img.onload = function(){ URL.revokeObjectURL(u); ok(img); };
    img.onerror = function(){ URL.revokeObjectURL(u); mal(new Error('not an image')); };
    img.src = u;
  });
}
function wpComprimir(img){
  var w = img.width, h = img.height;
  var k = Math.min(1, WP_LADO / Math.max(w, h));
  var cw = Math.round(w*k), ch = Math.round(h*k);
  var cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  cv.getContext('2d').drawImage(img, 0, 0, cw, ch);
  var b64 = cv.toDataURL('image/jpeg', WP_CALIDAD).split(',')[1] || '';
  return {b64:b64, w:cw, h:ch, kb:Math.round(b64.length*3/4/1024)};
}

// W-AAAAMMDD-xxxxxxxxxxxx.jpg (la funcion solo acepta esta forma)
function wpNombre(fechaIso){
  var d = String(fechaIso || localDateStr()).slice(0,10).replace(/-/g,'');
  var r = '', abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  var rnd = (window.crypto && crypto.getRandomValues) ? crypto.getRandomValues(new Uint8Array(12)) : null;
  for(var i=0;i<12;i++) r += abc[rnd ? rnd[i] % abc.length : Math.floor(Math.random()*abc.length)];
  return 'W-'+d+'-'+r+'.jpg';
}

function wpFechaRegistro(){
  var d = document.getElementById('w-date');
  return (d && d.value) || localDateStr();
}

// ---- Tomar la foto ----
function wpElegir(tipo){
  wpPara = tipo;
  var i = document.getElementById('w-photo-input');
  if(i){ i.value = ''; i.click(); }
}
function wpAlElegir(input){
  var f = input && input.files && input.files[0];
  var tipo = wpPara;
  if(!f || !tipo) return;
  // Lo que el operador ya escribio a mano no lo pisa la lectura
  var inpAntes = document.getElementById('w-lot-'+tipo);
  var escrito = wpComo[tipo] === 'typed' && !!(inpAntes && inpAntes.value.trim());
  if(!escrito) wpComo[tipo] = 'reading';
  var caja = document.getElementById('w-ph-'+tipo);
  if(caja) caja.querySelector('.wp-foto').innerHTML = '<span class="wp-meta">Processing photo…</span>';
  wpCargarImagen(f).then(function(img){
    var x = wpComprimir(img);
    if(!/^\/9j\//.test(x.b64)) throw new Error('not a JPEG');
    wpFotos[tipo] = x;
    wpPintarFoto(tipo);
    wpPintarLot(tipo);
    // Leer el lot sobre la foto grande; mientras tanto se puede seguir llenando
    if(escrito){ if(img.close) img.close(); wpComparar(); return; }
    return lotLeer(img, wpFechaRegistro()).then(function(info){
      if(img.close) img.close();
      if(wpFotos[tipo] !== x) return;            // la cambiaron mientras leia
      var inp = document.getElementById('w-lot-'+tipo);
      if(info && inp && !escrito){ inp.value = info.lot; wpComo[tipo] = 'read'; }
      else if(!info && !escrito) wpComo[tipo] = 'notfound';
      wpPintarLot(tipo);
      wpComparar();
    });
  }).catch(function(e){
    if(!wpFotos[tipo]){ wpPintarFoto(tipo); toast('That file could not be read as a photo'); }
    else { wpComo[tipo] = 'notfound'; wpPintarLot(tipo); }
    wpComparar();
  });
}
function wpQuitar(tipo){
  wpFotos[tipo] = null;
  if(wpComo[tipo] !== 'typed'){
    var inp = document.getElementById('w-lot-'+tipo);
    if(inp) inp.value = '';
    wpComo[tipo] = null;
  }
  wpPintarFoto(tipo); wpPintarLot(tipo); wpComparar();
}
function wpEscribio(tipo){
  var inp = document.getElementById('w-lot-'+tipo);
  if(!inp) return;
  wpComo[tipo] = inp.value.trim() ? 'typed' : null;
  wpPintarLot(tipo);
  wpComparar();
}

// ---- Pintar ----
function wpPintar(){
  ['bag','label'].forEach(function(t){
    var caja = document.getElementById('w-ph-'+t);
    if(!caja) return;
    if(!caja.querySelector('.wp-foto')){
      caja.innerHTML =
        '<div class="wp-tit">'+WP_TIPOS[t]+'</div>'+
        '<div class="wp-foto"></div>'+
        '<label class="wp-lotf"><span>LOT</span>'+
          '<input type="text" class="ninput wp-lotin" id="w-lot-'+t+'" inputmode="numeric" autocomplete="off" '+
            'placeholder="5 digits" oninput="wpEscribio(\''+t+'\')"></label>'+
        '<div class="wp-como" id="w-como-'+t+'"></div>';
    }
    wpPintarFoto(t); wpPintarLot(t);
  });
  wpComparar();
}
function wpPintarFoto(tipo){
  var caja = document.getElementById('w-ph-'+tipo);
  var el = caja && caja.querySelector('.wp-foto');
  if(!el) return;
  var x = wpFotos[tipo];
  el.innerHTML = !x
    ? '<button type="button" class="cbtn wp-btn" onclick="wpElegir(\''+tipo+'\')"><span data-icon="camera"></span>Take photo</button>'
    : '<img class="wp-thumb" src="data:image/jpeg;base64,'+x.b64+'" alt="'+WP_TIPOS[tipo]+' photo" onclick="wpAmpliar(this.src)">'+
      '<div class="wp-acts">'+
        '<button type="button" class="cbtn" title="Retake" aria-label="Retake" onclick="wpElegir(\''+tipo+'\')"><span data-icon="camera"></span></button>'+
        '<button type="button" class="cbtn" title="Remove" aria-label="Remove" onclick="wpQuitar(\''+tipo+'\')"><span data-icon="trash"></span></button>'+
      '</div>';
  if(typeof renderIcons==='function') renderIcons(el);
}
function wpPintarLot(tipo){
  var el = document.getElementById('w-como-'+tipo);
  if(!el) return;
  var c = wpComo[tipo];
  el.className = 'wp-como' + (c === 'notfound' ? ' warn' : '');
  el.textContent = c === 'reading'  ? 'Reading the LOT…'
                 : c === 'read'     ? 'Read from the photo, check it'
                 : c === 'notfound' ? 'Could not read it, type it from the photo'
                 : c === 'typed'    ? 'Typed'
                 : '';
}

// ---- Comparar ----
// Lo que se guarda con el registro (o null si no se uso)
function wpLotCheck(){
  var bag = lotLimpio((document.getElementById('w-lot-bag')||{}).value);
  var lab = lotLimpio((document.getElementById('w-lot-label')||{}).value);
  if(!bag && !lab) return null;
  var ref = wpFechaRegistro();
  var base = bag || lab;
  var info = typeof lotInfo === 'function' ? lotInfo(base, ref) : null;
  // El LOT del registro (el del dia, o el que eligio QA): lo leido en las
  // fotos tiene que ser ese, no solo coincidir entre si
  var esperado = lotLimpio((document.getElementById('w-lot')||{}).value);
  var leidos = [bag, lab].filter(Boolean);
  return {
    bag: bag || null, label: lab || null,
    bagHow: bag ? (wpComo.bag === 'read' ? 'read' : 'typed') : null,
    labelHow: lab ? (wpComo.label === 'read' ? 'read' : 'typed') : null,
    match: (bag && lab) ? bag === lab : null,
    expected: esperado || null,
    dayMatch: (esperado && leidos.length) ? leidos.every(function(x){ return x === esperado; }) : null,
    lotDate: info ? info.fechaStr : null,
    days: info ? info.dias : null
  };
}
function wpFechaCorta(iso){
  var p = String(iso).split('-');
  return ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+p[1]-1]+' '+(+p[2]);
}
function wpComparar(){
  var el = document.getElementById('w-lotcheck');
  if(!el) return;
  var c = wpLotCheck();
  if(!c){ el.hidden = true; el.innerHTML = ''; return; }
  var cuando = c.lotDate
    ? 'LOT date '+wpFechaCorta(c.lotDate)+(c.days === 0 ? ' (today)' : c.days === 1 ? ' (yesterday)' : c.days < 0 ? ' (after this record)' : ' ('+c.days+' days earlier)')
    : '';
  var cls, txt, pista = '';
  if(c.match === false){
    cls = 'bad'; txt = 'Bag '+esc(c.bag)+' and label '+esc(c.label)+' do not match. Add a comment to save.';
  } else if(c.dayMatch === false){
    var leido = c.bag || c.label;
    cls = 'bad';
    txt = (c.match === true ? 'Bag and label read '+esc(leido)
                            : (c.bag ? 'Bag' : 'Label')+' reads '+esc(leido))+
          ', but the LOT of the day is '+esc(c.expected)+'. Add a comment to save.';
    pista = wpPistaLot(leido);
  } else if(c.match === true){
    cls = 'ok';
    txt = c.expected ? 'Bag, label and LOT of the day match · '+esc(c.bag)
                     : 'Bag and label match · LOT '+esc(c.bag);
    // el LOT del registro sale de aqui si estaba vacio
    var lot = document.getElementById('w-lot');
    if(lot && !lot.value.trim()) lot.value = c.bag;
  } else {
    cls = '';    txt = 'Waiting for the '+(c.bag ? 'label' : 'bag')+' LOT';
  }
  var aviso = '';
  if(!c.lotDate) aviso = esc(c.bag || c.label)+' is not a LOT date from this week';
  else if(c.days > 1 || c.days < 0) aviso = cuando+': not the production date';
  el.className = 'wp-check '+cls;
  el.innerHTML = '<b>'+txt+'</b>'+
    (pista ? '<span class="wp-aviso">'+pista+'</span>' : '')+
    (aviso ? '<span class="wp-aviso">'+aviso+'</span>' : (cuando ? '<span>'+cuando+'</span>' : ''));
  el.hidden = false;
}

// Si lo leido es uno de los otros LOT del dia (el del otro formato o el de
// manana), se dice cual: suele ser producto adelantado o el formato del cliente
function wpPistaLot(leido){
  if(typeof lotOpciones !== 'function' || typeof lotContexto !== 'function') return '';
  var o = lotOpciones(lotContexto('weight').dia).filter(function(x){ return x.v === leido; })[0];
  return o ? esc(leido)+' is the '+esc(o.t)+' LOT. If that is right, pick it in Choose.' : '';
}

// Lo llama saveWeight antes de guardar: si no coinciden, hace falta comentario
function wpLotBloquea(){
  var c = wpLotCheck();
  if(!c || (c.match !== false && c.dayMatch !== false)) return false;
  var com = document.getElementById('w-comments');
  if(com && com.value.trim()) return false;
  toast(c.match === false ? 'Bag and label LOT do not match: add a comment to save'
                          : 'The photos do not show the LOT of the day: add a comment to save');
  if(com) com.focus();
  return true;
}

// Lo llama commitWeight antes de guardar: el registro se lleva el control
// del lot y los nombres de las fotos; las fotos se quedan en la cola
function wpAdjuntar(rec){
  if(!rec) return;
  var c = wpLotCheck();
  if(c){
    rec.lotCheck = c;
    if(!rec.lot && c.match) rec.lot = c.bag;
  }
  var fotos = [];
  ['bag','label'].forEach(function(t){
    var x = wpFotos[t];
    if(!x) return;
    var fn = wpNombre(rec.date);
    fotos.push({kind:t, fileName:fn, w:x.w, h:x.h, kb:x.kb});
    wpColaPut({
      fileName: fn, b64: x.b64, createdAt: new Date().toISOString(), tries: 0,
      meta: {kind:t, date:rec.date, line:rec.line, product:rec.product||'', lot:(t==='bag'?c&&c.bag:c&&c.label)||rec.lot||'', by:rec.initials||''}
    }).then(function(){ wpAviso(); wpSubir(); })
      .catch(function(){ toast('A photo could not be kept on this device'); });
  });
  if(fotos.length) rec.photos = fotos;
  // limpio para el siguiente registro
  wpFotos = {bag:null, label:null};
  wpComo  = {bag:null, label:null};
  ['bag','label'].forEach(function(t){ var i = document.getElementById('w-lot-'+t); if(i) i.value = ''; });
  wpPintar();
}

// ---- Subir lo pendiente ----
var _wpSubiendo = false;
// Las funciones de fotos piden la sesion de quien entro (js/core/firebase.js)
function wpPase(){
  var h = {'Content-Type':'application/json'};
  if(typeof window.nxIdToken !== 'function') return Promise.resolve(h);
  return window.nxIdToken().then(function(t){ if(t) h.Authorization = 'Bearer '+t; return h; });
}
function wpSubir(){
  if(_wpSubiendo || navigator.onLine === false){ wpAviso(); return Promise.resolve(); }
  _wpSubiendo = true;
  var otraVuelta = false;
  return wpColaAll().then(function(items){
    items.sort(function(a,b){ return String(a.createdAt).localeCompare(String(b.createdAt)); });
    var i = 0;
    var siguiente = function(){
      if(i >= items.length) return;
      var it = items[i++];
      return wpPase().then(function(h){ return fetch(WP_UPLOAD, {
        method:'POST', headers:h,
        body: JSON.stringify({fileName:it.fileName, contentBase64:it.b64, meta:it.meta})
      }); }).then(function(r){
        return r.json().catch(function(){ return {}; }).then(function(j){ return {s:r.status, j:j}; });
      }).then(function(x){
        if(x.s === 200 && x.j.ok) return wpColaDel(it.fileName).then(siguiente);
        // Una foto de CAPA con el nombre C- que la funcion desplegada no
        // acepta: se renombra a W- (que si acepta), el reporte se actualiza
        // y sube en la siguiente vuelta. Asi no depende de desplegar.
        if(x.s === 400 && x.j.error === 'bad file name' && /^C-/.test(it.fileName))
          return wpRenombrarCapa(it).then(function(){ otraVuelta = true; }).then(siguiente);
        it.tries = (it.tries||0) + 1;
        it.error = x.j.error || ('HTTP '+x.s);
        // Lo que nunca va a pasar (nombre o archivo malo) no frena a los demas;
        // lo de afuera (sin flujo, sin señal, demasiadas) para y se reintenta
        if(x.s === 400 || x.s === 413) return wpColaPut(it).then(siguiente);
        return wpColaPut(it);
      });
    };
    return siguiente();
  }).catch(function(){ /* sin red: se reintenta despues */ })
    .then(function(){ _wpSubiendo = false; wpAviso(); if(otraVuelta) setTimeout(wpSubir, 500); });
}

// C-AAAAMMDD-xxxx.jpg -> W-AAAAMMDD-xxxx.jpg en la cola y en el reporte que
// la nombra (capa-photos.js, cpRenombrar)
function wpRenombrarCapa(it){
  var viejo = it.fileName, nuevo = viejo.replace(/^C-/, 'W-');
  var nueva = Object.assign({}, it, {fileName: nuevo, tries: 0, error: null});
  nueva.meta = Object.assign({}, it.meta || {}, {kind: 'capa'});
  return wpColaPut(nueva).then(function(){ return wpColaDel(viejo); }).then(function(){
    if(wpCache[viejo]){ wpCache[nuevo] = wpCache[viejo]; }
    if(typeof cpRenombrar === 'function') cpRenombrar(viejo, nuevo);
  });
}

// "2 photos waiting to upload" en la pantalla de pesos y en la de CAPA. La
// cola es una sola; cada pantalla cuenta las suyas (meta.kind 'capa').
function wpAviso(){
  var pesos = document.getElementById('w-photo-pend');
  var capa  = document.getElementById('capa-photo-pend');
  if(!pesos && !capa) return;
  wpColaAll().then(function(items){
    var esCapa = function(x){ return /^C-/.test(x.fileName || '') || (x.meta && x.meta.kind === 'capa'); };
    _wpAvisoEn(pesos, items.filter(function(x){ return !esCapa(x); }));
    _wpAvisoEn(capa,  items.filter(esCapa));
  }).catch(function(){
    if(pesos) pesos.hidden = true;
    if(capa) capa.hidden = true;
  });
}
function _wpAvisoEn(el, items){
  if(!el) return;
  if(!items.length){ el.hidden = true; el.textContent = ''; return; }
  var n = items.length;
  // Lo que contesto SharePoint la ultima vez: asi se sabe por que no sube
  var err = items.map(function(x){ return x.error; }).filter(Boolean)[0];
  var motivo = navigator.onLine === false ? ' · no connection'
    : err === 'not configured' ? ' · SharePoint is not connected yet'
    : err ? ' · last answer: ' + err
    : '';
  el.textContent = n+' photo'+(n===1?'':'s')+' waiting to upload'+motivo+' · tap to retry';
  el.hidden = false;
  el.setAttribute('role', 'button');
  el.tabIndex = 0;
  el.onclick = function(){ el.textContent = 'Uploading…'; wpSubir(); };
}

// Reintentos: al volver la señal, al volver a la app y cada dos minutos
window.addEventListener('online', function(){ wpSubir(); });
document.addEventListener('visibilitychange', function(){ if(document.visibilityState === 'visible') wpSubir(); });
setTimeout(function(){ wpSubir(); }, 4000);
setInterval(function(){ wpColaAll().then(function(x){ if(x.length) wpSubir(); }).catch(function(){}); }, 120000);

// ---- Ver las fotos y el control de un registro ----
// El control del LOT con iconos (pedido del usuario, 17 nov 2026): bolsa,
// etiqueta y dia, en verde si estan bien y en rojo si no. El detalle sale al
// pasar el raton o al tocar el icono. Si todo coincide el LOT se ve una vez;
// si la bolsa y la etiqueta no coinciden, cada icono lleva su LOT y se ve
// cual es el distinto (el que no es el LOT del dia).
function wpLotIconos(c){
  var como = function(h){ return h === 'read' ? 'Read from the photo' : 'Typed'; };
  var otro = function(n){ return n === 'Bag' ? 'label' : 'bag'; };
  var ref = c.expected || null;
  var leidos = [c.bag, c.label].filter(Boolean);
  var igual = !(c.bag && c.label && c.bag !== c.label);   // bolsa y etiqueta dicen lo mismo
  var conDia = !!ref && leidos.indexOf(ref) >= 0;          // alguna de las dos es el LOT del dia
  var fechaMala = !!c.lotDate && (c.days > 1 || c.days < 0);
  var fecha = c.lotDate
    ? 'LOT date '+wpFechaCorta(c.lotDate)+(c.days === 0 ? ', same day' : c.days === 1 ? ', the day before'
       : c.days < 0 ? ', after the record' : ', '+c.days+' days before')
    : '';
  var chip = function(icono, est, tip, txt){
    return '<span class="lc-chip '+est+'" tabindex="0" role="img" data-tip="'+esc(tip)+'" data-tip-tap aria-label="'+esc(tip.replace(/\n/g, '. '))+'">'+
      '<span class="lc-ico">'+(ICONS[icono] || '')+'</span>'+(txt ? '<b class="mono">'+esc(txt)+'</b>' : '')+'</span>';
  };
  var par = function(nom, v, how){
    if(!v) return chip(nom === 'Bag' ? 'bag' : 'tag', 'off', 'No '+nom.toLowerCase()+' LOT');
    var est = !igual ? (v === ref ? 'ok' : 'bad')
            : (c.match === true || c.dayMatch === true) ? 'ok' : 'on';
    var tip = nom+' '+v+'\n'+como(how)+
      (c.match === true ? ' · matches the '+otro(nom) : c.match === false ? ' · does not match the '+otro(nom) : '');
    return chip(nom === 'Bag' ? 'bag' : 'tag', est, tip, igual ? '' : v);
  };
  // El dia: el LOT del dia y la fecha que trae el LOT
  var dEst, dTxt = '';
  if(ref && leidos.length && !conDia){ dEst = 'bad'; dTxt = ref; }
  else if(fechaMala){ dEst = 'warn'; dTxt = wpFechaCorta(c.lotDate); }
  else if(conDia || c.lotDate){ dEst = 'ok'; dTxt = igual ? '' : ref; }
  else dEst = 'off';
  var dTip = (c.expected ? 'LOT of the day '+c.expected+(c.dayMatch === true ? ' · match' : c.dayMatch === false ? ' · does not match' : '') : 'No LOT of the day')+
             (fecha ? '\n'+fecha : '');
  var est = (c.match === false || c.dayMatch === false) ? 'bad' : fechaMala ? 'warn'
          : (c.match === true || c.dayMatch === true) ? 'ok' : 'on';
  var estTip = {ok:'All match', bad:'Does not match', warn:'Check the LOT date', on:'Only one LOT, nothing to compare'}[est];
  return '<div class="lc-row">'+
    '<span class="lc-est '+est+'" role="img" data-tip="'+estTip+'" data-tip-tap aria-label="'+estTip+'">'+
      ICONS[est === 'bad' || est === 'warn' ? 'alert' : 'check']+'</span>'+
    (igual ? '<b class="mono lc-lot">'+esc(leidos[0])+'</b>' : '')+
    '<span class="lc-chips">'+par('Bag', c.bag, c.bagHow)+par('Label', c.label, c.labelHow)+chip('calendar', dEst, dTip, dTxt)+'</span>'+
  '</div>';
}
function wpBloqueHTML(w){
  if(!w) return '';
  var html = '';
  if(w.lotCheck) html += '<div class="rec-block"><div class="rec-lbl">LOT check</div>'+wpLotIconos(w.lotCheck)+'</div>';
  var fotos = w.photos || (w.photo ? [{kind:'', fileName:w.photo.fileName}] : []);
  if(fotos.length){
    html += '<div class="rec-block"><div class="rec-lbl">Photos</div><div class="wp-grid">'+
      fotos.map(function(f){
        return '<figure class="wp-fig"><div class="wp-ver" data-wp="'+esc(f.fileName)+'"><span class="rec-hint">Loading photo…</span></div>'+
          (f.kind ? '<figcaption>'+WP_TIPOS[f.kind]+'</figcaption>' : '')+'</figure>';
      }).join('')+'</div></div>';
  }
  return html;
}
function wpCargarEn(root){
  if(!root) return;
  root.querySelectorAll('[data-wp]').forEach(function(el){
    var fn = el.getAttribute('data-wp');
    wpTraer(fn).then(function(uri){
      el.innerHTML = '<img class="wp-img" src="'+uri+'" alt="'+esc(el.getAttribute('data-wp-alt') || 'Weight check photo')+'" onclick="wpAmpliar(this.src)">';
    }, function(msg){
      el.innerHTML = '<span class="rec-hint">'+esc(String(msg))+'</span>';
    });
  });
}
function wpTraer(fn){
  return wpTraerX(fn).catch(function(e){ throw (e && e.msg) || 'The photo could not be loaded.'; });
}
// Igual que wpTraer, pero el error dice tambien si vale la pena volver a
// intentar: {msg, reintentar, status}. Lo usa el PDF del CAPA, que espera a
// SharePoint con varios intentos (capa-photos.js, cpParaPdf).
// SharePoint responde por un flujo de Power Automate que a veces tarda o falla
// una vez: la funcion lo devuelve como 404, igual que una foto que no ha subido.
var WP_ESPERA_MAX = 75000;   // la funcion corta a los 60 s; un poco mas aqui
function wpTraerX(fn){
  if(wpCache[fn]) return Promise.resolve(wpCache[fn]);
  var mal = function(msg, reintentar, status){ return {msg: msg, reintentar: !!reintentar, status: status || 0}; };
  return wpColaGet(fn).catch(function(){ return null; }).then(function(it){
    // Si todavia no subio, la tiene este telefono
    if(it && it.b64) return 'data:image/jpeg;base64,'+it.b64;
    var ctl = window.AbortController ? new AbortController() : null;
    var reloj = ctl ? setTimeout(function(){ ctl.abort(); }, WP_ESPERA_MAX) : null;
    return wpPase().then(function(h){ return fetch(WP_GET, {
      method:'POST', headers:h, body: JSON.stringify({fileName:fn}), signal: ctl ? ctl.signal : undefined
    }); }).then(function(r){
      return r.json().catch(function(){ return {}; }).then(function(j){ return {s:r.status, j:j}; });
    }, function(){
      throw (ctl && ctl.signal.aborted)
        ? mal('SharePoint did not answer in time.', true)
        : mal('No connection: the photo shows when you are online.', true);
    })
    .then(function(x){
      if(reloj) clearTimeout(reloj);
      if(x.s === 200 && x.j.ok && x.j.content){
        var u = 'data:image/jpeg;base64,'+x.j.content;
        wpCache[fn] = u;
        return u;
      }
      if(x.s === 503) throw mal('Photos are not connected to SharePoint yet.', false, 503);
      if(x.s === 404) throw mal('Not uploaded yet: it is still on the device that took it.', true, 404);
      // un nombre C- rechazado (la funcion desplegada no lo acepta): el
      // telefono que la tiene la sube como W-; se busca con ese nombre
      if(x.s === 400 && /^C-/.test(fn)) return wpTraerX(fn.replace(/^C-/, 'W-')).then(function(u){ wpCache[fn] = u; return u; });
      if(x.s === 401) throw mal('Sign in again to load the photos.', false, 401);
      if(x.s === 429 || x.s >= 500) throw mal('SharePoint did not answer in time.', true, x.s);
      throw mal('The photo could not be loaded.', false, x.s);
    }, function(e){ if(reloj) clearTimeout(reloj); throw e; });
  });
}
// A pantalla completa; un toque la cierra
function wpAmpliar(src){
  var z = document.createElement('div');
  z.className = 'wp-zoom';
  z.innerHTML = '<img src="'+src+'" alt="Photo">';
  z.onclick = function(){ z.remove(); };
  document.body.appendChild(z);
}
