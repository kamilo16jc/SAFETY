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
    // Mismo nombre que las fotos de peso (W-AAAAMMDD-xxxx.jpg): es el que la
    // funcion de fotos ya acepta. Que es de CAPA lo dice meta.kind.
    var fn = wpNombre(rec.capaDate);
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

// Una foto atorada con nombre C- se subio como W- (weight-photo.js,
// wpRenombrarCapa): el reporte que la nombra se actualiza aqui y en Firebase
function cpRenombrar(viejo, nuevo){
  if(typeof getCapa !== 'function') return;
  var list = getCapa();
  var tocados = list.filter(function(c){
    return (c.photos || []).some(function(f){ return f.fileName === viejo; });
  });
  tocados.forEach(function(rec){
    rec.photos.forEach(function(f){ if(f.fileName === viejo) f.fileName = nuevo; });
  });
  cpFotos.forEach(function(f){ if(f.fileName === viejo) f.fileName = nuevo; if(f.origen === viejo) f.origen = nuevo; });
  if(!tocados.length) return;
  saveCapaDB(list);
  tocados.forEach(function(rec){
    if(rec._fbId && window.saveToFirebaseAt) window.saveToFirebaseAt('capa', rec._fbId, rec);
    else if(window.saveToFirebase) window.saveToFirebase('capa', rec);
  });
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
// Pedido del usuario (4 dic 2026): el PDF salia sin fotos porque SharePoint no
// alcanzaba a responder. Ahora se le da tiempo: cada foto se pide hasta 4
// veces (esperando 3, 6 y 12 s entre intentos, y hasta 75 s cada intento),
// de dos en dos, y la ventana de carga dice cuantas van. El PDF no se arma
// hasta que todas llegaron o se agotaron los intentos.
var CP_ESPERAS = [3000, 6000, 12000];
var CP_A_LA_VEZ = 2;

function cpDormir(ms){ return new Promise(function(ok){ setTimeout(ok, ms); }); }

// Una foto, con paciencia. aviso(intento) cuando hay que volver a intentar.
function cpTraerPaciente(fn, cancelado, aviso){
  var n = 0;
  var intentar = function(){
    return wpTraerX(fn).catch(function(e){
      e = e || {msg: 'The photo could not be loaded.'};
      if(!e.reintentar || n >= CP_ESPERAS.length || (cancelado && cancelado())) throw e;
      var espera = CP_ESPERAS[n++];
      if(aviso) aviso(n + 1);
      return cpDormir(espera).then(intentar);
    });
  };
  return intentar();
}

// c: el reporte. progreso(listas, total, nota). previas: lo que ya se trajo
// (al reintentar solo se piden las que fallaron).
function cpParaPdf(c, progreso, cancelado, previas){
  var fotos = (c && c.photos) || [];
  var res = fotos.map(function(f, i){
    var p = previas && previas[i];
    return (p && !p.error) ? p : null;
  });
  var total = fotos.length;
  var hechas = res.filter(Boolean).length;
  var pend = [];
  fotos.forEach(function(f, i){ if(!res[i]) pend.push(i); });
  var avisar = function(nota){ if(progreso) progreso(hechas, total, nota || ''); };
  avisar();
  var una = function(i){
    var f = fotos[i];
    return cpTraerPaciente(f.fileName, cancelado, function(intento){
      avisar('Photo ' + (i + 1) + ': SharePoint is slow, trying again (' + intento + ' of ' + (CP_ESPERAS.length + 1) + ')…');
    }).then(function(uri){
      return cpImagen(uri).then(function(img){
        return {note: f.note || '', uri: uri, w: img.naturalWidth || f.w, h: img.naturalHeight || f.h};
      });
    }).catch(function(e){
      var msg = (e && e.msg) || (typeof e === 'string' ? e : 'The photo could not be loaded.');
      console.warn('CAPA PDF, foto ' + (i + 1) + ' (' + f.fileName + '):', msg, e && e.status);
      return {note: f.note || '', error: msg};
    }).then(function(x){
      res[i] = x;
      hechas++;
      avisar();
    });
  };
  // de dos en dos: el flujo de SharePoint no se ahoga con 10 a la vez
  var sig = 0;
  var trabajador = function(){
    if(sig >= pend.length || (cancelado && cancelado())) return Promise.resolve();
    var i = pend[sig++];
    return una(i).then(trabajador);
  };
  var trabajadores = [];
  for(var k = 0; k < Math.min(CP_A_LA_VEZ, pend.length); k++) trabajadores.push(trabajador());
  return Promise.all(trabajadores).then(function(){
    return res.map(function(x, i){ return x || {note: (fotos[i] || {}).note || '', error: 'Cancelled.'}; });
  });
}

// ---- La ventana de carga del PDF ----
// Se ve mientras se traen las fotos. Si alguna no llego, lo dice y deja
// elegir: intentar otra vez, hacer el PDF sin ellas o cancelar.
function cpCarga(titulo){
  var el = document.createElement('div');
  el.className = 'cpl';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', titulo);
  el.innerHTML =
    '<div class="cpl-box">' +
      '<div class="cpl-head"><span class="cpl-spin" aria-hidden="true"></span><b class="cpl-tit">' + esc(titulo) + '</b></div>' +
      '<div class="cpl-txt" aria-live="polite"></div>' +
      '<div class="cpl-bar"><i></i></div>' +
      '<div class="cpl-nota"></div>' +
      '<ul class="cpl-errs" hidden></ul>' +
      '<div class="cpl-acts"></div>' +
    '</div>';
  document.body.appendChild(el);
  var q = function(s){ return el.querySelector(s); };
  var cancel = false, modo = '';
  var botones = function(lista, m){
    modo = m || '';
    var acts = q('.cpl-acts');
    acts.innerHTML = '';
    lista.forEach(function(b){
      var x = document.createElement('button');
      x.type = 'button';
      x.className = 'cbtn' + (b.primario ? ' cbtn-primary' : '');
      x.textContent = b.t;
      x.onclick = b.fn;
      acts.appendChild(x);
    });
    var primero = acts.querySelector('.cbtn-primary') || acts.querySelector('button');
    if(primero) primero.focus();
  };
  var ui = {
    cancelado: function(){ return cancel; },
    texto: function(t){ q('.cpl-txt').textContent = t; },
    nota: function(t){ q('.cpl-nota').textContent = t || ''; },
    girando: function(si){ el.classList.toggle('quieto', !si); },
    progreso: function(n, total, nota){
      ui.girando(true);
      ui.texto('Loading photos from SharePoint · ' + n + ' of ' + total);
      q('.cpl-bar i').style.width = (total ? Math.round(n * 100 / total) : 0) + '%';
      ui.nota(nota);
      q('.cpl-errs').hidden = true;
      if(modo !== 'cargando') botones([{t: 'Cancel', fn: function(){ cancel = true; ui.cerrar(); }}], 'cargando');
    },
    fallas: function(res, acc){
      ui.girando(false);
      var malas = res.filter(function(x){ return x.error; }).length;
      ui.texto(malas + ' of ' + res.length + ' photo' + (res.length === 1 ? '' : 's') + ' could not be loaded');
      ui.nota('');
      var ul = q('.cpl-errs');
      ul.innerHTML = res.map(function(x, i){
        return x.error ? '<li><b>Photo ' + (i + 1) + '</b> ' + esc(x.error) + '</li>' : '';
      }).join('');
      ul.hidden = false;
      botones([
        {t: 'Cancel', fn: acc.cancelar},
        {t: 'Make PDF without them', fn: acc.sinEllas},
        {t: 'Try again', primario: true, fn: acc.reintentar}
      ]);
    },
    // En iPhone la hoja de compartir pide un toque reciente: despues de
    // esperar a SharePoint, el PDF se entrega con este boton
    listo: function(entregar){
      ui.girando(false);
      el.classList.add('ok');
      ui.texto('The PDF is ready');
      ui.nota('');
      q('.cpl-bar i').style.width = '100%';
      q('.cpl-errs').hidden = true;
      botones([
        {t: 'Close', fn: function(){ ui.cerrar(); }},
        {t: 'Open PDF', primario: true, fn: function(){ ui.cerrar(); entregar(); }}
      ]);
    },
    cerrar: function(){ if(el.parentNode) el.remove(); }
  };
  botones([{t: 'Cancel', fn: function(){ cancel = true; ui.cerrar(); }}], 'cargando');
  return ui;
}
