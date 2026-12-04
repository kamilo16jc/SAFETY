// ===== MARCAR UNA FOTO: circulos, flechas, cuadros, lapiz y texto =====
// Pedido del usuario (4 dic 2026): al tomar la foto de un CAPA poder marcar
// encima lo que se ve (un circulo alrededor del problema, una flecha, un
// texto). Lo usa js/modules/capa-photos.js, pero no sabe nada de CAPA.
//
//   pmAbrir(imagen, figuras) -> Promise
//     imagen:  lo que se dibuja de fondo (canvas, <img> o ImageBitmap), ya
//              achicado: el editor trabaja en los pixeles de esa imagen
//     figuras: las marcas que ya tenia (para seguir marcando), o []
//   Al tocar Done resuelve {shapes, b64, w, h, kb}: b64 es el JPEG con las
//   marcas encima, o null si no quedo ninguna marca (la foto sigue igual).
//   Al tocar Cancel resuelve null y no cambia nada.
//
// Las marcas se guardan como figuras (en pixeles de la foto), no pintadas:
// asi se pueden deshacer y volver a abrir antes de guardar el reporte. Lo que
// sube a SharePoint y sale en el PDF es la foto con las marcas ya pintadas.

var PM_COLORES = [
  {v:'#ff3b30', n:'Red'},
  {v:'#ffcc00', n:'Yellow'},
  {v:'#34c759', n:'Green'},
  {v:'#0a84ff', n:'Blue'},
  {v:'#ffffff', n:'White'},
  {v:'#111111', n:'Black'}
];
var _PMI = function(inner){
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+inner+'</svg>';
};
var PM_HERRAMIENTAS = [
  {k:'circle', n:'Circle', ico:_PMI('<ellipse cx="12" cy="12" rx="8.5" ry="6.8"/>')},
  {k:'arrow',  n:'Arrow',  ico:_PMI('<path d="M5 19 18.5 5.5"/><path d="M10 5h9v9"/>')},
  {k:'box',    n:'Box',    ico:_PMI('<rect x="4" y="6" width="16" height="12" rx="1.2"/>')},
  {k:'pen',    n:'Pen',    ico:_PMI('<path d="m15.2 4.8 4 4L8.5 19.5H4.5v-4z"/><path d="m12.7 7.3 4 4"/>')},
  {k:'text',   n:'Text',   ico:_PMI('<path d="M5 7V4.8h14V7"/><path d="M12 4.8v14.4"/><path d="M9.2 19.2h5.6"/>')}
];
var PM_ICO_UNDO  = _PMI('<path d="M9 14 4.5 9.5 9 5"/><path d="M4.5 9.5H15a4.5 4.5 0 0 1 0 9h-3"/>');
var PM_ICO_CLEAR = _PMI('<path d="M5 7h14"/><path d="M9.5 7V5.3A1.3 1.3 0 0 1 10.8 4h2.4a1.3 1.3 0 0 1 1.3 1.3V7"/><path d="M6.8 7 7.7 19a1.6 1.6 0 0 0 1.6 1.5h5.4A1.6 1.6 0 0 0 16.3 19L17.2 7"/>');

// La herramienta y el color se recuerdan de una foto a la siguiente
var pmHerr = 'circle', pmColor = PM_COLORES[0].v;
var pm = null;   // el editor abierto: {el, cv, ctx, img, w, h, figs, hist, cur, ok, ...}

function pmAbrir(imagen, figuras){
  if(pm) pmCerrar(null);
  return new Promise(function(ok){
    var w = imagen.naturalWidth || imagen.width, h = imagen.naturalHeight || imagen.height;
    var lado = Math.max(w, h);
    var el = document.createElement('div');
    el.className = 'pm';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Mark up photo');
    el.innerHTML =
      '<div class="pm-top">'+
        '<button type="button" class="pm-tb" data-pm="cancel">Cancel</button>'+
        '<span class="pm-tit">Mark up photo</span>'+
        '<button type="button" class="pm-tb pm-ok" data-pm="done">Done</button>'+
      '</div>'+
      '<div class="pm-txt" hidden>'+
        '<input type="text" class="pm-txtin" maxlength="60" placeholder="Type the text" aria-label="Text to add" enterkeyhint="done">'+
        '<button type="button" class="pm-tb pm-ok" data-pm="txt-add">Add</button>'+
        '<button type="button" class="pm-tb" data-pm="txt-cancel" aria-label="Cancel text">&times;</button>'+
      '</div>'+
      '<div class="pm-stage"><canvas class="pm-cv"></canvas><div class="pm-hint"></div></div>'+
      '<div class="pm-bar">'+
        '<div class="pm-grp pm-herrs" role="radiogroup" aria-label="Tool">'+
          PM_HERRAMIENTAS.map(function(t){
            return '<button type="button" class="pm-ib" role="radio" data-pm="tool" data-v="'+t.k+'" aria-label="'+t.n+'" title="'+t.n+'">'+
              t.ico+'<span>'+t.n+'</span></button>';
          }).join('')+
        '</div>'+
        '<div class="pm-grp pm-colores" role="radiogroup" aria-label="Color">'+
          PM_COLORES.map(function(c){
            return '<button type="button" class="pm-col" role="radio" data-pm="color" data-v="'+c.v+'" aria-label="'+c.n+'" title="'+c.n+'" style="--c:'+c.v+'"></button>';
          }).join('')+
        '</div>'+
        '<div class="pm-grp">'+
          '<button type="button" class="pm-ib" data-pm="undo" aria-label="Undo" title="Undo">'+PM_ICO_UNDO+'<span>Undo</span></button>'+
          '<button type="button" class="pm-ib" data-pm="clear" aria-label="Clear all marks" title="Clear all">'+PM_ICO_CLEAR+'<span>Clear</span></button>'+
        '</div>'+
      '</div>';
    document.body.appendChild(el);

    var cv = el.querySelector('.pm-cv');
    cv.width = w; cv.height = h;
    pm = {
      el: el, cv: cv, ctx: cv.getContext('2d'), img: imagen, w: w, h: h,
      figs: (figuras || []).slice(), hist: [], cur: null, puntero: null, textoEn: null,
      // grosor y tamaño de letra segun la foto, no la pantalla: en el PDF y en
      // SharePoint se ve igual en el telefono que en la computadora
      lw: Math.max(3, Math.round(lado / 170)),
      letra: Math.max(16, Math.round(lado / 24)),
      ok: ok, scrollAntes: document.body.style.overflow
    };
    document.body.style.overflow = 'hidden';

    el.addEventListener('click', pmClic);
    cv.addEventListener('pointerdown', pmAbajo);
    cv.addEventListener('pointermove', pmMueve);
    cv.addEventListener('pointerup', pmArriba);
    cv.addEventListener('pointercancel', pmArriba);
    var tin = el.querySelector('.pm-txtin');
    tin.addEventListener('keydown', function(e){
      if(e.key === 'Enter'){ e.preventDefault(); pmTextoAgregar(); }
      else if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); pmTextoCerrar(); }
    });
    pm.tecla = function(e){ if(e.key === 'Escape' && pm && !pm.textoEn) pmCancelar(); };
    pm.medir = function(){ pmAjustar(); };
    document.addEventListener('keydown', pm.tecla);
    window.addEventListener('resize', pm.medir);

    // el texto no: abrir otra foto con "toca donde va el texto" confunde
    pmHerramienta(pmHerr === 'text' ? 'circle' : pmHerr);
    pmColorPoner(pmColor);
    pmAjustar();
    pmPintar();
    var ok1 = el.querySelector('[data-pm="done"]');
    if(ok1) ok1.focus();
  });
}

// La foto cabe entera en lo que queda de pantalla (sin estirarse)
function pmAjustar(){
  if(!pm) return;
  var st = pm.el.querySelector('.pm-stage');
  var aw = st.clientWidth - 16, ah = st.clientHeight - 16;
  if(aw <= 0 || ah <= 0) return;
  var k = Math.min(aw / pm.w, ah / pm.h);
  pm.cv.style.width  = Math.floor(pm.w * k) + 'px';
  pm.cv.style.height = Math.floor(pm.h * k) + 'px';
}

function pmClic(e){
  var b = e.target.closest ? e.target.closest('[data-pm]') : null;
  if(!b || !pm) return;
  var que = b.getAttribute('data-pm');
  if(que === 'tool') pmHerramienta(b.getAttribute('data-v'));
  else if(que === 'color') pmColorPoner(b.getAttribute('data-v'));
  else if(que === 'undo') pmDeshacer();
  else if(que === 'clear') pmBorrarTodo();
  else if(que === 'done') pmListo();
  else if(que === 'cancel') pmCancelar();
  else if(que === 'txt-add') pmTextoAgregar();
  else if(que === 'txt-cancel') pmTextoCerrar();
}

function pmHerramienta(k){
  if(!pm) return;
  if(k !== 'text') pmTextoCerrar();
  pmHerr = k;
  pm.el.querySelectorAll('[data-pm="tool"]').forEach(function(b){
    var on = b.getAttribute('data-v') === k;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  var pista = {
    circle: 'Drag over the photo to draw a circle',
    arrow:  'Drag from the tail to where the arrow points',
    box:    'Drag over the photo to draw a box',
    pen:    'Draw freely with your finger',
    text:   'Tap the photo where the text goes'
  }[k] || '';
  var hEl = pm.el.querySelector('.pm-hint');
  if(hEl){ hEl.textContent = pista; hEl.classList.remove('off'); }
}
function pmColorPoner(v){
  if(!pm) return;
  pmColor = v;
  pm.el.querySelectorAll('[data-pm="color"]').forEach(function(b){
    var on = b.getAttribute('data-v') === v;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  // el texto que se esta escribiendo cambia de color tambien
  if(pm.textoEn) pmPintar();
}

// ---- Dibujar con el dedo / el raton ----
// De la pantalla a los pixeles de la foto
function pmPunto(e){
  var r = pm.cv.getBoundingClientRect();
  var x = (e.clientX - r.left) * pm.w / r.width;
  var y = (e.clientY - r.top)  * pm.h / r.height;
  return [Math.max(0, Math.min(pm.w, x)), Math.max(0, Math.min(pm.h, y))];
}
function pmAbajo(e){
  if(!pm || pm.puntero != null) return;          // un solo dedo a la vez
  if(e.button != null && e.button > 0) return;   // solo el boton principal
  e.preventDefault();
  pm.puntero = e.pointerId;
  try { pm.cv.setPointerCapture(e.pointerId); } catch(x){}
  // la ayuda ya se leyo: que no tape la foto mientras se dibuja
  var hEl = pm.el.querySelector('.pm-hint');
  if(hEl) hEl.classList.add('off');
  var p = pmPunto(e);
  if(pmHerr === 'text'){ pm.cur = null; return; }  // el texto va al soltar
  pmTextoCerrar();
  pm.cur = pmHerr === 'pen'
    ? {t:'pen', pts:[p], c:pmColor, lw:pm.lw}
    : {t:pmHerr, x1:p[0], y1:p[1], x2:p[0], y2:p[1], c:pmColor, lw:pm.lw};
  pmPintar();
}
function pmMueve(e){
  if(!pm || e.pointerId !== pm.puntero || !pm.cur) return;
  e.preventDefault();
  var p = pmPunto(e);
  if(pm.cur.t === 'pen'){
    var u = pm.cur.pts[pm.cur.pts.length - 1];
    // puntos muy juntos no aportan y hacen pesada la figura
    if(Math.abs(p[0]-u[0]) + Math.abs(p[1]-u[1]) < pm.lw * 0.4) return;
    pm.cur.pts.push(p);
  } else { pm.cur.x2 = p[0]; pm.cur.y2 = p[1]; }
  pmPintar();
}
function pmArriba(e){
  if(!pm || e.pointerId !== pm.puntero) return;
  pm.puntero = null;
  var p = pmPunto(e);
  if(pmHerr === 'text' && e.type === 'pointerup'){ pmTextoAbrir(p); return; }
  var f = pm.cur;
  pm.cur = null;
  if(f && e.type === 'pointerup' && pmSirve(f)) pmAgregar(f);
  pmPintar();
}
// Un toque sin arrastrar no deja una figura invisible
function pmSirve(f){
  var min = f.lw * 2;
  if(f.t === 'pen') return f.pts.length > 1;
  var dx = Math.abs(f.x2 - f.x1), dy = Math.abs(f.y2 - f.y1);
  if(f.t === 'arrow') return Math.sqrt(dx*dx + dy*dy) >= min * 2;
  return dx >= min || dy >= min;
}
function pmAgregar(f){
  pm.hist.push(pm.figs.slice());
  pm.figs.push(f);
}
function pmDeshacer(){
  if(!pm) return;
  if(pm.textoEn){ pmTextoCerrar(); return; }
  if(!pm.hist.length){ toast('Nothing to undo'); return; }
  pm.figs = pm.hist.pop();
  pmPintar();
}
function pmBorrarTodo(){
  if(!pm) return;
  pmTextoCerrar();
  if(!pm.figs.length) return;
  pm.hist.push(pm.figs.slice());     // Undo lo devuelve
  pm.figs = [];
  pmPintar();
}

// ---- El texto: se toca donde va y se escribe arriba ----
function pmTextoAbrir(p){
  pm.textoEn = p;
  var bar = pm.el.querySelector('.pm-txt');
  bar.hidden = false;
  var tin = bar.querySelector('.pm-txtin');
  pmPintar();
  setTimeout(function(){ tin.focus(); }, 30);
}
function pmTextoAgregar(){
  if(!pm || !pm.textoEn) return;
  var tin = pm.el.querySelector('.pm-txtin');
  var s = String(tin.value || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if(!s){ tin.focus(); return; }
  pmAgregar({t:'text', x:pm.textoEn[0], y:pm.textoEn[1], s:s, c:pmColor, size:pm.letra});
  pmTextoCerrar();
}
function pmTextoCerrar(){
  if(!pm) return;
  var bar = pm.el.querySelector('.pm-txt');
  if(bar){ bar.hidden = true; bar.querySelector('.pm-txtin').value = ''; }
  var habia = !!pm.textoEn;
  pm.textoEn = null;
  if(habia) pmPintar();
}

// ---- Pintar ----
function pmPintar(limpio){
  if(!pm) return;
  pmDibujar(pm.ctx, pm.img, pm.w, pm.h, pm.figs.concat(pm.cur ? [pm.cur] : []));
  // donde va a ir el texto: una cruz, que no sale en la foto final
  if(!limpio && pm.textoEn){
    var c = pm.ctx, x = pm.textoEn[0], y = pm.textoEn[1], r = pm.letra * 0.45;
    c.save();
    c.lineWidth = Math.max(2, pm.lw * 0.5);
    c.strokeStyle = pmColor;
    c.shadowColor = 'rgba(0,0,0,.6)'; c.shadowBlur = 4;
    c.beginPath(); c.moveTo(x - r, y); c.lineTo(x + r, y); c.moveTo(x, y - r); c.lineTo(x, y + r); c.stroke();
    c.restore();
  }
}
// Tambien se usa fuera del editor (sin pm): pinta la foto y sus marcas
function pmDibujar(ctx, img, w, h, figs){
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  (figs || []).forEach(function(f){ pmFigura(ctx, f); });
}
function pmFigura(ctx, f){
  ctx.save();
  ctx.strokeStyle = f.c; ctx.fillStyle = f.c;
  ctx.lineWidth = f.lw || 6;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // una sombra suave: la marca se ve igual sobre fondo claro que oscuro
  var oscuro = f.c === '#111111';
  ctx.shadowColor = oscuro ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.45)';
  ctx.shadowBlur = (f.lw || 6) * 0.9;
  if(f.t === 'circle'){
    var cx = (f.x1 + f.x2) / 2, cy = (f.y1 + f.y2) / 2;
    var rx = Math.max(1, Math.abs(f.x2 - f.x1) / 2), ry = Math.max(1, Math.abs(f.y2 - f.y1) / 2);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if(f.t === 'box'){
    ctx.strokeRect(Math.min(f.x1, f.x2), Math.min(f.y1, f.y2), Math.abs(f.x2 - f.x1), Math.abs(f.y2 - f.y1));
  } else if(f.t === 'arrow'){
    var dx = f.x2 - f.x1, dy = f.y2 - f.y1, L = Math.sqrt(dx*dx + dy*dy) || 1;
    var a = Math.atan2(dy, dx);
    var cab = Math.min(L * 0.6, Math.max(ctx.lineWidth * 5, 18));
    var ab = 0.45;   // apertura de la punta
    // la linea llega a la base de la punta: el remate redondo no asoma
    var bx = f.x2 - Math.cos(a) * cab * 0.8, by = f.y2 - Math.sin(a) * cab * 0.8;
    ctx.beginPath(); ctx.moveTo(f.x1, f.y1); ctx.lineTo(bx, by); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(f.x2, f.y2);
    ctx.lineTo(f.x2 - Math.cos(a - ab) * cab, f.y2 - Math.sin(a - ab) * cab);
    ctx.lineTo(f.x2 - Math.cos(a + ab) * cab, f.y2 - Math.sin(a + ab) * cab);
    ctx.closePath();
    ctx.lineWidth = Math.max(1, ctx.lineWidth * 0.4);
    ctx.fill(); ctx.stroke();
  } else if(f.t === 'pen'){
    var pts = f.pts || [];
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    // curvas por los puntos medios: el trazo sale suave, no en escalones
    for(var i = 1; i < pts.length - 1; i++){
      var mx = (pts[i][0] + pts[i+1][0]) / 2, my = (pts[i][1] + pts[i+1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    var u = pts[pts.length - 1];
    ctx.lineTo(u[0], u[1]);
    ctx.stroke();
  } else if(f.t === 'text'){
    var size = f.size || 32;
    ctx.font = '700 ' + size + 'px -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    // contorno del color contrario: se lee sobre cualquier fondo
    ctx.shadowBlur = 0;
    ctx.lineWidth = Math.max(2, size * 0.16);
    ctx.strokeStyle = pmClaro(f.c) ? 'rgba(0,0,0,.85)' : 'rgba(255,255,255,.92)';
    ctx.strokeText(f.s, f.x, f.y);
    ctx.fillText(f.s, f.x, f.y);
  }
  ctx.restore();
}

// Amarillo, verde y blanco son claros (contorno negro); rojo, azul y negro no
function pmClaro(hex){
  var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''));
  if(!m) return false;
  return (0.2126 * parseInt(m[1], 16) + 0.7152 * parseInt(m[2], 16) + 0.0722 * parseInt(m[3], 16)) / 255 > 0.5;
}

// ---- Cerrar ----
function pmListo(){
  if(!pm) return;
  if(pm.textoEn) pmTextoAgregar();
  if(pm.textoEn) pmTextoCerrar();     // estaba vacio: no se agrega nada
  var figs = pm.figs.slice();
  var r = {shapes: figs, b64: null, w: pm.w, h: pm.h, kb: 0};
  if(figs.length){
    pmPintar(true);
    r.b64 = pmJpeg(pm.cv);
    r.kb = Math.round(r.b64.length * 3 / 4 / 1024);
  }
  pmCerrar(r);
}
function pmCancelar(){
  if(!pm) return;
  if(pm.hist.length && !confirm('Discard the marks you just made?')) return;
  pmCerrar(null);
}
function pmCerrar(r){
  if(!pm) return;
  var x = pm;
  pm = null;
  document.removeEventListener('keydown', x.tecla);
  window.removeEventListener('resize', x.medir);
  document.body.style.overflow = x.scrollAntes || '';
  x.el.remove();
  x.ok(r);
}

// El JPEG que sube: la funcion de fotos no acepta mas de 2 MB de base64, asi
// que si una foto con muchas marcas pasa de ahi, se baja la calidad
function pmJpeg(cv){
  var calidades = [0.78, 0.66, 0.55, 0.45];
  var b64 = '';
  for(var i = 0; i < calidades.length; i++){
    b64 = cv.toDataURL('image/jpeg', calidades[i]).split(',')[1] || '';
    if(b64.length < 1.8 * 1024 * 1024) break;
  }
  return b64;
}
