// ===== FOTOS DEL INCIDENT & CAPA REPORT =====
// Pedido del usuario (4 dic 2026): anexar fotos al CAPA, que vayan a
// SharePoint, que salgan en el PDF y que al tomarlas se pueda marcar encima
// (circulos, flechas, cuadros, lapiz, texto: js/modules/photo-markup.js).
//
// Usa el mismo camino que las fotos de la verificacion de peso
// (js/modules/weight-photo.js): se achican aqui, esperan en el telefono
// (IndexedDB) y suben a SharePoint por la funcion safetyPhotoUpload cuando
// hay señal. El registro del CAPA guarda solo los nombres de archivo
// (C-AAAAMMDD-xxxx.jpg) y la nota de cada foto, nunca la imagen.
//
// Una foto en el formulario es:
//   {k, fileName (si ya esta guardada), w, h, kb, note,
//    base: {b64,w,h} la foto sin marcas (si es nueva o se esta marcando),
//    shapes: las marcas, b64: la foto con las marcas (null = igual a base),
//    origen: el archivo guardado del que salio, si se marco una ya guardada,
//    uri: lo que se muestra, procesando: true mientras se achica}

var CP_MAX = 10;                 // fotos por reporte
var CP_LADO = 1600;              // un poco mas que las de peso: es evidencia y va al PDF
var CP_CALIDAD = 0.78;
var CP_NOTA = 140;               // largo de la nota de cada foto

var cpFotos = [];
var cpSeq = 0;

function cpBuscar(k){ return cpFotos.filter(function(f){ return f.k === k; })[0]; }
function cpUri(b64){ return 'data:image/jpeg;base64,' + b64; }

// ---- Lo llama capa.js ----
function cpReset(){
  cpFotos = [];
  cpPintar();
}
function cpCargar(rec){
  cpFotos = ((rec && rec.photos) || []).map(function(f){
    return {k: ++cpSeq, fileName: f.fileName, w: f.w, h: f.h, kb: f.kb, note: f.note || '', marked: !!f.marked};
  });
  cpPintar();
}
// Mientras una foto se achica no se puede guardar (se perderia)
function cpOcupado(){
  return cpFotos.some(function(f){ return f.procesando; });
}

// ---- Tomar / elegir ----
function cpElegir(camara){
  if(cpFotos.length >= CP_MAX){ toast('Up to ' + CP_MAX + ' photos per report'); return; }
  var i = document.getElementById(camara ? 'capa-photo-cam' : 'capa-photo-pick');
  if(i){ i.value = ''; i.click(); }
}
function cpAlElegir(input){
  var files = Array.prototype.slice.call((input && input.files) || []).filter(function(f){
    return !f.type || /^image\//.test(f.type);
  });
  if(!files.length) return;
  var libres = CP_MAX - cpFotos.length;
  if(libres <= 0){ toast('Up to ' + CP_MAX + ' photos per report'); return; }
  if(files.length > libres){
    toast('Only ' + libres + ' more photo' + (libres === 1 ? '' : 's') + ' fit in this report');
    files = files.slice(0, libres);
  }
  // Con una sola foto (la camara, o una de la galeria) se abre el editor para
  // marcarla de una vez; con varias se agregan y cada una tiene su "Mark up"
  var marcar = files.length === 1;
  var cola = files.map(function(f){
    var it = {k: ++cpSeq, note: '', procesando: true};
    cpFotos.push(it);
    return {it: it, file: f};
  });
  cpPintar();
  var p = Promise.resolve();
  cola.forEach(function(x){
    p = p.then(function(){ return cpProcesar(x.it, x.file, marcar); });
  });
}
function cpProcesar(it, file, marcar){
  return wpCargarImagen(file).then(function(img){
    var x = cpComprimir(img);
    if(img.close) img.close();
    if(!/^\/9j\//.test(x.b64)) throw new Error('not a JPEG');
    if(cpFotos.indexOf(it) < 0) return;          // la quitaron mientras se achicaba
    it.base = {b64: x.b64, w: x.w, h: x.h};
    it.w = x.w; it.h = x.h; it.kb = x.kb;
    it.uri = cpUri(x.b64);
    it.procesando = false;
    cpPintar();
    if(marcar) return cpMarcarCon(it, x.cv);
  }).catch(function(){
    var i = cpFotos.indexOf(it);
    if(i >= 0) cpFotos.splice(i, 1);
    cpPintar();
    toast('That file could not be read as a photo');
  });
}
function cpComprimir(img){
  var w = img.width, h = img.height;
  var k = Math.min(1, CP_LADO / Math.max(w, h));
  var cw = Math.round(w * k), ch = Math.round(h * k);
  var cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  var ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);    // un PNG transparente no sale negro
  ctx.drawImage(img, 0, 0, cw, ch);
  var b64 = (typeof pmJpeg === 'function') ? pmJpeg(cv) : (cv.toDataURL('image/jpeg', CP_CALIDAD).split(',')[1] || '');
  return {b64: b64, w: cw, h: ch, kb: Math.round(b64.length * 3 / 4 / 1024), cv: cv};
}
function cpImagen(uri){
  return new Promise(function(ok, mal){
    var img = new Image();
    img.onload = function(){ ok(img); };
    img.onerror = function(){ mal('The photo could not be opened.'); };
    img.src = uri;
  });
}

// ---- Marcar ----
function cpMarcar(k){
  var it = cpBuscar(k);
  if(!it || it.procesando) return;
  if(typeof pmAbrir !== 'function'){ toast('Mark up is not available'); return; }
  // Una foto ya guardada: lo que se marca va encima de como quedo guardada
  var fuente = it.base ? Promise.resolve(cpUri(it.base.b64))
             : wpTraer(it.fileName).then(function(uri){
                 it.uri = uri;
                 var b64 = String(uri).split(',')[1] || '';
                 return cpImagen(uri).then(function(img){
                   it.base = {b64: b64, w: img.naturalWidth, h: img.naturalHeight};
                   it.origen = it.fileName;
                   return uri;
                 });
               });
  fuente.then(cpImagen).then(function(img){
    return cpMarcarCon(it, img);
  }).catch(function(msg){
    toast(typeof msg === 'string' ? msg : 'The photo could not be opened');
  });
}
function cpMarcarCon(it, img){
  return pmAbrir(img, it.shapes || []).then(function(r){
    if(!r || cpFotos.indexOf(it) < 0) return;
    it.shapes = r.shapes;
    it.b64 = r.b64;
    if(r.shapes.length){
      it.fileName = null;                      // con marcas es una foto nueva
      it.uri = cpUri(r.b64);
      it.kb = r.kb;
    } else {
      it.uri = cpUri(it.base.b64);
      if(it.origen){ it.fileName = it.origen; } // sin marcas vuelve a ser la guardada
    }
    it.w = r.w; it.h = r.h;
    cpPintar();
  });
}

function cpQuitar(k){
  var it = cpBuscar(k);
  if(!it) return;
  var guardada = !!it.fileName;
  if(!it.procesando && !confirm(guardada
      ? 'Remove this photo from the report? It is removed when you save the report.'
      : 'Remove this photo?')) return;
  cpFotos = cpFotos.filter(function(f){ return f !== it; });
  cpPintar();
}
function cpNota(k, input){
  var it = cpBuscar(k);
  if(it) it.note = String(input.value || '').slice(0, CP_NOTA);
}

// ---- Pintar el formulario ----
function cpPintar(){
  var el = document.getElementById('capa-photos');
  if(!el) return;
  var n = cpFotos.length;
  var html = cpFotos.map(function(f, i){
    var img = f.procesando
      ? '<span class="cp-wait">Processing photo…</span>'
      : f.uri
        ? '<img src="' + f.uri + '" alt="Photo ' + (i + 1) + '" onclick="wpAmpliar(this.src)">'
        : '<span class="cp-wait" data-cp-load="' + f.k + '">Loading photo…</span>';
    var marcas = (f.shapes && f.shapes.length) || (!f.shapes && f.marked);
    return '<figure class="cp-item">' +
      '<div class="cp-img">' + img +
        '<span class="cp-num">' + (i + 1) + '</span>' +
        (marcas ? '<span class="cp-tag">Marked</span>' : '') +
      '</div>' +
      '<input type="text" class="ninput cp-note" maxlength="' + CP_NOTA + '" placeholder="What it shows (optional)" ' +
        'aria-label="Note for photo ' + (i + 1) + '" value="' + esc(f.note || '') + '" oninput="cpNota(' + f.k + ',this)">' +
      '<div class="cp-acts">' +
        '<button type="button" class="cbtn cp-mark" onclick="cpMarcar(' + f.k + ')"' + (f.procesando ? ' disabled' : '') + '>' +
          PM_HERRAMIENTAS.filter(function(t){ return t.k === 'pen'; })[0].ico + 'Mark up</button>' +
        '<button type="button" class="cbtn cp-del" title="Remove photo" aria-label="Remove photo ' + (i + 1) + '" onclick="cpQuitar(' + f.k + ')">' +
          '<span data-icon="trash"></span></button>' +
      '</div>' +
    '</figure>';
  }).join('');
  if(n < CP_MAX){
    html += '<div class="cp-add">' +
      '<button type="button" class="cbtn cp-addbtn" onclick="cpElegir(true)"><span data-icon="camera"></span>Take photo</button>' +
      '<button type="button" class="cbtn cp-addbtn" onclick="cpElegir(false)">' +
        _PMI('<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m20.5 16-5-5-8 8"/>') +
        'From gallery</button>' +
      '<span class="cp-count">' + (n ? n + ' of ' + CP_MAX : 'Up to ' + CP_MAX + ' photos') + '</span>' +
    '</div>';
  }
  el.innerHTML = html;
  if(typeof renderIcons === 'function') renderIcons(el);
  // Las ya guardadas se traen (de este telefono si no han subido, o de SharePoint)
  el.querySelectorAll('[data-cp-load]').forEach(function(s){
    var it = cpBuscar(+s.getAttribute('data-cp-load'));
    if(!it || !it.fileName) return;
    wpTraer(it.fileName).then(function(uri){
      it.uri = uri;
      if(s.isConnected) s.outerHTML = '<img src="' + uri + '" alt="Photo" onclick="wpAmpliar(this.src)">';
    }, function(msg){
      if(s.isConnected) s.textContent = String(msg);
    });
  });
  if(typeof wpAviso === 'function') wpAviso();
}

// ---- Guardar: lo llama saveCapa con el registro ya lleno ----
// Las nuevas (o marcadas) reciben su nombre y se quedan en la cola para subir.
function cpAdjuntar(rec){
  var fotos = [];
  var quien = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.name : '';
  cpFotos.forEach(function(f){
    if(f.procesando) return;
    if(f.fileName){
      fotos.push(cpLimpio({fileName: f.fileName, w: f.w, h: f.h, kb: f.kb, note: f.note, marked: f.marked}));
      return;
    }
    var b64 = f.b64 || (f.base && f.base.b64);
    if(!b64) return;
    var fn = wpNombre(rec.capaDate).replace(/^W-/, 'C-');
    var marcada = !!(f.shapes && f.shapes.length);
    fotos.push(cpLimpio({fileName: fn, w: f.w, h: f.h, kb: Math.round(b64.length * 3 / 4 / 1024), note: f.note, marked: marcada}));
    wpCache[fn] = cpUri(b64);     // el PDF y el visor la encuentran ya
    wpColaPut({
      fileName: fn, b64: b64, createdAt: new Date().toISOString(), tries: 0,
      meta: {kind: 'capa', date: rec.capaDate || '', report: rec.reportNumber || '', product: rec.product || '',
             lot: rec.lot || '', by: quien, note: f.note || ''}
    }).then(function(){ wpAviso(); wpSubir(); })
      .catch(function(){ toast('A photo could not be kept on this device'); });
    // ya es una foto guardada (por si el formulario sigue abierto)
    f.fileName = fn; f.marked = marcada;
    f.base = null; f.b64 = null; f.shapes = null; f.origen = null;
  });
  rec.photos = fotos;
  return fotos.length;
}
function cpLimpio(o){
  var r = {fileName: o.fileName};
  if(o.w) r.w = o.w;
  if(o.h) r.h = o.h;
  if(o.kb) r.kb = o.kb;
  var n = String(o.note || '').trim().slice(0, CP_NOTA);
  if(n) r.note = n;
  if(o.marked) r.marked = true;
  return r;
}

// ---- Ver: el bloque de fotos en el visor de Search ----
function cpBloqueHTML(c){
  var fotos = (c && c.photos) || [];
  if(!fotos.length) return '';
  return '<div class="rec-block"><div class="rec-lbl">Photos (' + fotos.length + ')</div><div class="wp-grid cp-ver">' +
    fotos.map(function(f, i){
      return '<figure class="wp-fig"><div class="wp-ver" data-wp="' + esc(f.fileName) + '" data-wp-alt="CAPA photo ' + (i + 1) + '">' +
        '<span class="rec-hint">Loading photo…</span></div>' +
        '<figcaption>' + (i + 1) + (f.note ? ' · ' + esc(f.note) : '') + '</figcaption></figure>';
    }).join('') + '</div></div>';
}

// ---- Para el PDF: cada foto con su imagen (o por que no se pudo traer) ----
function cpParaPdf(c){
  var fotos = (c && c.photos) || [];
  return Promise.all(fotos.map(function(f){
    return wpTraer(f.fileName).then(function(uri){
      return cpImagen(uri).then(function(img){
        return {note: f.note || '', uri: uri, w: img.naturalWidth || f.w, h: img.naturalHeight || f.h};
      });
    }).catch(function(msg){
      return {note: f.note || '', error: typeof msg === 'string' ? msg : 'The photo could not be loaded.'};
    });
  }));
}
