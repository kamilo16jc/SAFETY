// ===== FORMAS DEL LAB → SHAREPOINT Y CORREO AL LABORATORIO (9 dic 2026) =====
// Pedido del usuario: "un flujo completo para enviar las submission forms, y
// que las copias se guarden en el SharePoint de la empresa, como EnviroTrack".
// Decisiones (9 dic 2026):
//   · Cada forma que se descarga deja una copia en SharePoint, en la carpeta
//     del equipo (QualityAssurance › Third Party Laboratory Services › Matrix ›
//     Submission Forms › AAAA › MM-AAAA) y con su nombre de siempre:
//     "Cliente, codigos-LOTs-MMDDAA.xlsx". La misma forma dos veces no se
//     vuelve a subir; una corregida reemplaza a la de antes.
//   · Enviar al laboratorio (boton de avion en "Ready to submit"): SOLO quien el
//     servidor deja (SAFETY_LAB_SENDERS). Correo "Ficha" como EnviroTrack:
//     asunto, pickup, enviar ahora o programar; a los mismos correos del lab.
//   · Pantalla Lab Submissions: que se guardo, que se envio, quien y cuando;
//     cancelar / cambiar la hora / mandar ya / reintentar.
//   · Varias formas en UN correo (9 dic 2026): en "Ready to submit" se marcan
//     las casillas y "Send in one e-mail"; cada forma guarda su copia y su fila.
// El servidor (functions/labsend.js) escribe la bitacora labSubmissions; aqui
// solo se lee (window.labSubsWatch en js/core/firebase.js).
var LS_URL = window.NEXORA_EMULATORS
  ? 'http://127.0.0.1:5001/caputo-cheese/us-central1/safetyLabForm'
  : 'https://us-central1-envirotrack-5173f.cloudfunctions.net/safetyLabForm';

var lsQuien = null, lsQuienDe = null, lsQuienPend = null;   // {canSend, configured} del servidor
var lsSubs = [], lsSubsQuitar = null, lsSubsFirma = '';      // bitacora reciente (Ready to submit)
var LS_DIAS = 21;

function lsDia(n){ var d = new Date(); d.setDate(d.getDate() + (n || 0));
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function lsMdy(s){ s = String(s||''); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.slice(5,7)+'/'+s.slice(8,10)+'/'+s.slice(0,4) : ''; }
function lsPlural(n, uno, varios){ return n+' '+(n === 1 ? uno : varios); }
function lsHora(ms){
  var d = new Date(ms);
  return isNaN(d) ? '' : d.toLocaleString('en-US', {weekday:'short', month:'short', day:'numeric', hour:'numeric', minute:'2-digit'});
}
function lsCuando(iso){
  var d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleString('en-US', {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'});
}

// ---- El servidor ----
function lsCall(body){
  var pase = (typeof window.nxIdToken === 'function') ? window.nxIdToken() : Promise.resolve('');
  return pase.then(function(t){
    if(!t) return {status:401, j:{ok:false, error:'sign in first'}};
    return fetch(LS_URL, {method:'POST',
      headers:{'Content-Type':'application/json', Authorization:'Bearer '+t}, body:JSON.stringify(body)})
      .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){ return {status:r.status, j:j || {}}; }); });
  }).catch(function(){ return {status:0, j:{ok:false, error:'no connection'}}; });
}

// ¿Puede este usuario enviar al lab? Lo decide el servidor; se pregunta una vez
var lsQuienEspera = 0;   // sin respuesta buena: no se vuelve a preguntar hasta esta hora
function lsQuienEs(){
  var yo = currentUser ? String(currentUser.id) : '';
  if(lsQuien && lsQuienDe === yo) return Promise.resolve(lsQuien);
  if(lsQuienPend && lsQuienDe === yo) return lsQuienPend;
  if(lsQuienDe === yo && Date.now() < lsQuienEspera) return Promise.resolve({canSend:false, configured:false});
  lsQuienDe = yo; lsQuien = null;
  lsQuienPend = lsCall({op:'who'}).then(function(r){
    var bien = r.status === 200 && r.j.ok;
    var q = bien ? {canSend:!!r.j.canSend, configured:!!r.j.configured} : {canSend:false, configured:false};
    // Solo se recuerda una respuesta buena. Sin señal, sin sesion o con el
    // servidor aun sin publicar se vuelve a preguntar en 2 minutos (no a cada pantalla)
    if(lsQuienDe === yo){ if(bien) lsQuien = q; else lsQuienEspera = Date.now() + 2 * 60000; }
    lsQuienPend = null;
    if(q.canSend) lsRepintar();
    return q;
  });
  return lsQuienPend;
}
function lsPuedeEnviar(){
  lsQuienEs();
  return !!(lsQuien && lsQuien.canSend && currentUser && lsQuienDe === String(currentUser.id));
}

// ---- Lo reciente, para el estado en "Ready to submit" ----
function lsArrancar(){
  if(lsSubsQuitar || typeof window.labSubsWatch !== 'function') return;
  lsSubsQuitar = window.labSubsWatch(lsDia(-LS_DIAS), lsDia(1), function(lista){
    if(!lista) return;
    lsSubs = lista;
    var firma = lista.map(function(s){ return s.id+s.status+(s.sendAt||'')+(s.copy||''); }).join('|');
    if(firma !== lsSubsFirma){ lsSubsFirma = firma; lsRepintar(); }
  });
}
function lsRepintar(){
  var lab = document.getElementById('screen-lab');
  if(lab && lab.classList.contains('active') && typeof renderLabForms === 'function') renderLabForms();
}
function lsSubsDe(key, date){
  return lsSubs.filter(function(s){ return s.customerKey === key && s.date === date; })
    .sort(function(a, b){ return String(b.at).localeCompare(String(a.at)); });
}

// El estado que se ve junto a la fila: lo del laboratorio manda sobre la copia
function lsPill(s){
  if(!s) return '';
  var st = s.status;
  if(st === 'Sent to lab') return '<span class="pill ok" title="'+esc(s.fileName||'')+'">Emailed '+esc(lsCuando(s.sentAt || s.at))+'</span>';
  if(st === 'Scheduled')   return '<span class="pill warn">Scheduled '+esc(lsHora(Date.parse(s.sendAt)))+'</span>';
  if(st === 'In line' || st === 'Sending') return '<span class="pill warn">Sending…</span>';
  if(st === 'Send failed') return '<span class="pill bad" title="'+esc(s.error||'')+'">Send failed</span>';
  if(st === 'Saved')       return '<span class="pill" title="'+esc(s.fileName||'')+'">Copy in SharePoint</span>';
  if(st === 'Saving')      return '<span class="pill">Saving copy…</span>';
  if(st === 'Save failed') return '<span class="pill bad" title="'+esc(s.error||'')+'">Copy not saved</span>';
  if(st === 'Cancelled')   return '<span class="pill">Send cancelled</span>';
  return '';
}
function lsPillDe(key, date){
  lsArrancar();
  var l = lsSubsDe(key, date);
  if(!l.length) return '';
  var lab = l.filter(function(s){ return s.sendToLab; })[0];
  return ' '+lsPill(lab || l[0]);
}

// ---- Lo que viaja al servidor ----
function lsBase64(blob){
  return new Promise(function(ok, mal){
    var fr = new FileReader();
    fr.onload = function(){ ok(String(fr.result).split('base64,')[1] || ''); };
    fr.onerror = function(){ mal(fr.error || new Error('could not read the form')); };
    fr.readAsDataURL(blob);
  });
}
function lsFilas(x){
  return x.rows.map(function(r){
    var run = r.run || {};
    var n = (run.sampleFrom && run.sampleTo) ? (Number(run.sampleTo) - Number(run.sampleFrom) + 1) : 1;
    return {code:r.code, sample:r.sample, lot:r.lot, n:n > 0 ? n : 1,
            tests:(r.marks || []).map(function(m){ return m.label; }).filter(Boolean)};
  });
}
// Nombre como lo pone el equipo: "Cliente, codigos-LOTs-MMDDAA" (cada codigo y
// cada LOT una vez, en el orden de la forma; la fecha es la de la recoleccion)
function lsNombre(x){
  var vistos = {}, codes = [], lots = [];
  x.rows.forEach(function(r){
    var c = String(r.code || '').trim(); if(c && !vistos['c'+c]){ vistos['c'+c] = 1; codes.push(c); }
  });
  x.rows.forEach(function(r){
    var l = String(r.lot || '').trim(); if(l && !vistos['l'+l]){ vistos['l'+l] = 1; lots.push(l); }
  });
  var d = String(x.group.date || ''), mdy = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d.slice(5,7)+d.slice(8,10)+d.slice(2,4) : '';
  return String(x.group.customer.company || '').trim()+', '+codes.concat(lots, mdy ? [mdy] : []).join('-');
}
// "2026/12" -> "2026 › 12-2026" (como estan las carpetas en SharePoint)
function lsCarpeta(f){ var m = /^(\d{4})\/(\d{2})$/.exec(String(f || '')); return m ? m[1]+' › '+m[2]+'-'+m[1] : String(f || ''); }
function lsPaquete(x){
  var c = x.group.customer;
  return lsBase64(x.blob).then(function(b64){
    return {fileBase:lsNombre(x),
            contentBase64:b64, customer:c.company, customerKey:custKey(c), date:x.group.date, rows:lsFilas(x)};
  });
}
// El mismo asunto que arma el servidor (functions/labemail.js defaultSubject)
function lsAsunto(x, pickup){
  return 'Sample submission · Caputo Cheese · '+x.group.customer.company+' · '+lsMdy(x.group.date)+' · '+
    lsPlural(x.rows.length, 'product', 'products')+(pickup ? ' · Pickup '+lsMdy(pickup) : '');
}

// Varias formas: el mismo asunto que arma el servidor (labemail.js defaultSubject)
function lsAsuntoVarios(xs, pickup){
  var dias = xs.map(function(x){ return x.group.date; }).filter(function(d, i, a){ return a.indexOf(d) === i; }).sort();
  var prod = xs.reduce(function(t, x){ return t + x.rows.length; }, 0);
  return 'Sample submissions · Caputo Cheese · '+lsPlural(xs.length, 'customer', 'customers')+' · '+
    dias.map(lsMdy).join(', ')+' · '+lsPlural(prod, 'product', 'products')+(pickup ? ' · Pickup '+lsMdy(pickup) : '');
}

// ---- Copia en SharePoint (al descargar la forma; para todos) ----
function lsGuardarCopia(x){
  lsQuienEs().then(function(q){
    if(!q.configured) return;            // todavia no hay flujo: solo la descarga
    return lsPaquete(x).then(function(p){
      p.op = 'submit'; p.sendToLab = false;
      return lsCall(p);
    }).then(function(r){
      if(r.j.already) return;            // ese mismo Excel ya esta en SharePoint
      if(r.j.duplicate) return;
      if(r.status === 200 && r.j.ok){ toast('Copy saved in SharePoint ✓'); return; }
      toast('The copy did not reach SharePoint: '+(r.j.error || 'no connection'));
    });
  }).catch(function(e){ console.warn('lab copy', e); });
}

// ---- Enviar al laboratorio ----
function sendLabForm(key, date){
  if(!lsPuedeEnviar()){ toast('Only the lab sender can email the laboratory'); return; }
  var antes = lsSubsDe(key, date).filter(function(s){ return s.sendToLab && /Sent|Scheduled|In line|Sending/.test(s.status); })[0];
  if(antes){
    var que = antes.status === 'Scheduled' ? 'is already SCHEDULED for '+lsHora(Date.parse(antes.sendAt))
            : antes.status === 'Sent to lab' ? 'was already SENT on '+lsCuando(antes.sentAt || antes.at)+' by '+(antes.byName || 'someone')
            : 'is on its way to the laboratory';
    if(!confirm('This form '+que+'.\n\nSending it again emails the laboratory a second time. Continue?')) return;
  }
  labFormBuild(key, date).then(function(x){
    return lsVentana({x:x}).then(function(mail){
      if(!mail) return;
      return lsPaquete(x).then(function(p){
        p.op = 'submit'; p.sendToLab = true;
        p.subject = mail.subject; p.pickupDate = mail.pickupDate; p.sendAt = mail.sendAt;
        toast(mail.sendAt ? 'Scheduling…' : 'Sending to the laboratory…');
        return lsCall(p).then(function(r){ lsResultado(r, [x], mail); });
      });
    });
  }).catch(labFormError);
}
// xs = las formas que iban en ese correo (una o varias)
function lsResultado(r, xs, mail){
  var j = r.j || {}, x = xs[0], g = x.group, varias = xs.length > 1;
  var que = varias
    ? lsPlural(xs.length, 'form', 'forms')+' in one e-mail: '+xs.map(function(y){ return y.group.customer.company+' · '+y.group.date; }).join(', ')
    : g.customer.company+' · '+g.date+' · '+lsPlural(x.rows.length, 'product', 'products');
  var quien = currentUser ? currentUser.name : '—';
  if(j.duplicate){ toast((varias ? 'These forms were' : 'This form was')+' just sent — check Lab Submissions'); return; }
  if(!(r.status === 200 && j.ok)){
    var msg = r.status === 401 ? 'Sign in again to send' :
              r.status === 503 ? 'Sending to the lab is not set up yet' :
              (j.error || 'no connection');
    toast('Not sent: '+msg);
    return;
  }
  // Lo que va en la forma queda enviado (igual que al descargarla)
  if(typeof markGroupSent === 'function') xs.forEach(function(y){ markGroupSent(y.group); });
  if(varias){ lsElegidas = {}; if(typeof renderLabForms === 'function') renderLabForms(); }
  if(j.scheduled){
    logActivity('lab', 'Lab form scheduled', que+' · '+lsHora(j.sendAt), quien);
    toast('Scheduled: goes to the lab '+lsHora(j.sendAt)+'. You can close the app.');
    return;
  }
  logActivity('lab', 'Lab form sent to the laboratory', que, quien);
  if(j.queued){
    toast(j.retrying ? 'The lab flow did not answer: it retries by itself. See Lab Submissions.'
                     : 'In line: goes to the lab in about '+Math.max(1, Math.round((j.waitSec || 60) / 60))+' min');
    return;
  }
  var listo = varias ? lsPlural(xs.length, 'form', 'forms')+' sent to the laboratory in one e-mail ✓' : 'Sent to the laboratory ✓';
  toast(j.copy === 'failed' ? listo+' · a SharePoint copy failed' : listo);
}

// ---- Varias formas en un correo ----
var lsElegidas = {};                      // 'llave|dia' -> {key, date}
function lsElegida(key, date){ return !!lsElegidas[key+'|'+date]; }
function lsElegir(key, date, si){
  var k = key+'|'+date;
  if(si) lsElegidas[k] = {key:key, date:date}; else delete lsElegidas[k];
  lsBarra();
}
// Lo marcado que ya no esta en la lista (otras fechas) se suelta
function lsPodar(groups){
  var hay = {};
  groups.forEach(function(g){ hay[custKey(g.customer)+'|'+g.date] = 1; });
  Object.keys(lsElegidas).forEach(function(k){ if(!hay[k]) delete lsElegidas[k]; });
}
function lsLimpiarElegidas(){ lsElegidas = {}; if(typeof renderLabForms === 'function') renderLabForms(); }
function lsBarra(){
  var bar = document.getElementById('lf-picked');
  if(!bar) return;
  var n = Object.keys(lsElegidas).length;
  bar.innerHTML = n
    ? '<b>'+n+'</b> form'+(n === 1 ? '' : 's')+' selected'+
      (n >= 2 ? ' <button class="sheet-btn" onclick="sendLabForms()">Send in one e-mail</button>'
              : ' <span class="soft">· pick another one to send them together</span>')+
      ' <button class="sheet-btn" onclick="lsLimpiarElegidas()">Clear</button>'
    : '';
  bar.style.display = n ? 'flex' : 'none';
}
function sendLabForms(){
  if(!lsPuedeEnviar()){ toast('Only the lab sender can email the laboratory'); return; }
  var lista = Object.keys(lsElegidas).map(function(k){ return lsElegidas[k]; });
  if(lista.length < 2){ toast('Pick at least two forms'); return; }
  if(lista.length > 10){ toast('Up to 10 forms in one e-mail'); return; }
  var antes = lista.filter(function(e){
    return lsSubsDe(e.key, e.date).some(function(s){ return s.sendToLab && /Sent|Scheduled|In line|Sending/.test(s.status); });
  });
  if(antes.length && !confirm(lsPlural(antes.length, 'of these forms was', 'of these forms were')+
      ' already sent or scheduled.\n\nSending again emails the laboratory a second time. Continue?')) return;
  // Se arman una por una (cada una puede preguntar por filas incompletas)
  var xs = [];
  lista.reduce(function(p, e){
    return p.then(function(){ return labFormBuild(e.key, e.date).then(function(x){ xs.push(x); }); });
  }, Promise.resolve()).then(function(){
    xs.sort(function(a, b){ return String(a.group.date).localeCompare(String(b.group.date)) ||
      String(a.group.customer.company).localeCompare(String(b.group.customer.company)); });
    return lsVentana({xs:xs});
  }).then(function(mail){
    if(!mail) return;
    return Promise.all(xs.map(lsPaquete)).then(function(ps){
      var b = {op:'submit', sendToLab:true, subject:mail.subject, pickupDate:mail.pickupDate, sendAt:mail.sendAt,
               forms:ps.map(function(p){ return {fileBase:p.fileBase, contentBase64:p.contentBase64, customer:p.customer,
                                                 customerKey:p.customerKey, date:p.date, rows:p.rows}; })};
      toast(mail.sendAt ? 'Scheduling…' : 'Sending '+xs.length+' forms to the laboratory…');
      return lsCall(b).then(function(r){ lsResultado(r, xs, mail); });
    });
  }).catch(labFormError);
}

// ---- La ventana (enviar, o cambiar la hora de uno programado) ----
// o = {x} para enviar, o {cambiar:sub} para la hora. Resuelve {subject, pickupDate, sendAt} o null.
function lsVentana(o){
  var m = document.getElementById('ls-modal');
  if(!m) return Promise.resolve(confirm('Send to the laboratory?') ? {subject:'', pickupDate:'', sendAt:0} : null);
  var $ = function(id){ return document.getElementById(id); };
  var cambiar = !!o.cambiar;
  $('ls-title').textContent = cambiar ? 'Change the send time' : 'Send to the laboratory';
  var xs = o.xs || null, x = o.x || (xs ? xs[0] : null);
  var cuenta = function(y){ return lsFilas(y).reduce(function(t, r){ return t + r.n; }, 0); };
  var muestras = xs ? xs.reduce(function(t, y){ return t + cuenta(y); }, 0) : x ? cuenta(x) : 0;
  var prods = xs ? xs.reduce(function(t, y){ return t + y.rows.length; }, 0) : 0;
  $('ls-info').textContent = xs
    ? lsPlural(xs.length, 'form', 'forms')+' in one e-mail ('+xs.map(function(y){ return y.group.customer.company; }).join(', ')+') · '+
      lsPlural(prods, 'product', 'products')+' · '+lsPlural(muestras, 'sample', 'samples')
    : x
    ? x.group.customer.company+' · collected '+lsMdy(x.group.date)+' · '+lsPlural(x.rows.length, 'product', 'products')+' · '+lsPlural(muestras, 'sample', 'samples')
    : (o.cambiar.customer+' · collected '+lsMdy(o.cambiar.date)+(o.cambiar.batchSize > 1 ? ' · goes in one e-mail with '+lsPlural(o.cambiar.batchSize - 1, 'other form', 'other forms') : ''));
  $('ls-mail').style.display = cambiar ? 'none' : '';
  $('ls-when-wrap').style.display = cambiar ? 'none' : '';
  $('ls-pickup').value = lsDia(1);
  $('ls-when').value = cambiar ? 'later' : 'now';
  var actual = cambiar ? new Date(o.cambiar.sendAt) : null;
  $('ls-date').value = (actual && !isNaN(actual)) ? actual.getFullYear()+'-'+String(actual.getMonth()+1).padStart(2,'0')+'-'+String(actual.getDate()).padStart(2,'0') : lsDia(1);
  $('ls-time').value = (actual && !isNaN(actual)) ? String(actual.getHours()).padStart(2,'0')+':'+String(actual.getMinutes()).padStart(2,'0') : '07:00';
  var tocado = false, asunto = $('ls-subject');
  function llenarAsunto(){ if(x && !tocado) asunto.value = xs ? lsAsuntoVarios(xs, $('ls-pickup').value) : lsAsunto(x, $('ls-pickup').value); }
  function verCuando(){
    var luego = $('ls-when').value === 'later';
    $('ls-later').style.display = luego ? 'flex' : 'none';
    $('ls-later-note').style.display = luego ? '' : 'none';
    $('ls-ok').innerHTML = '<span class="btn-ico" data-icon="'+(luego ? 'clock' : 'send')+'"></span>'+(cambiar ? 'Save' : luego ? 'Schedule' : 'Send');
    if(typeof renderIcons === 'function') renderIcons($('ls-ok'));
  }
  llenarAsunto(); verCuando();
  asunto.oninput = function(){ tocado = true; };
  $('ls-pickup').onchange = llenarAsunto;
  $('ls-when').onchange = verCuando;
  m.style.display = 'flex';
  document.body.style.overflow = 'hidden';
  if(typeof renderIcons === 'function') renderIcons(m);
  return new Promise(function(listo){
    function fin(v){
      m.style.display = 'none'; document.body.style.overflow = '';
      $('ls-ok').onclick = $('ls-cancel').onclick = $('ls-close').onclick = null;
      listo(v);
    }
    $('ls-cancel').onclick = $('ls-close').onclick = function(){ fin(null); };
    $('ls-ok').onclick = function(){
      var sendAt = 0;
      if($('ls-when').value === 'later'){
        var t = new Date($('ls-date').value+'T'+($('ls-time').value || '07:00'));
        if(isNaN(t) || t.getTime() < Date.now() + 2 * 60000){ toast('Pick a time at least a few minutes from now'); return; }
        if(t.getTime() > Date.now() + 30 * 86400000){ toast('Pick a time within the next 30 days'); return; }
        sendAt = t.getTime();
      }
      fin({subject:cambiar ? '' : asunto.value.trim(), pickupDate:cambiar ? '' : ($('ls-pickup').value || ''), sendAt:sendAt});
    };
  });
}

// ===== PANTALLA LAB SUBMISSIONS =====
var lsLista = [], lsListaQuitar = null, lsListaRango = null;
function initLabSubs(){
  lsQuienEs().then(function(){ renderLabSubs(); });
  if(!lsListaRango) lsBuscar();
  else renderLabSubs();
}
// Fechas vacias = hoy, mas lo que sigue pendiente (programado, en fila, fallido)
function lsBuscar(){
  var desde = (document.getElementById('lsb-from') || {}).value || '';
  var hasta = (document.getElementById('lsb-to') || {}).value || '';
  if(desde && hasta && desde > hasta){ var t = desde; desde = hasta; hasta = t; }
  var vacio = !desde && !hasta;
  var a = vacio ? lsDia(-60) : (desde || '2000-01-01'), b = vacio ? lsDia(1) : (hasta || lsDia(1));
  lsListaRango = {desde:desde, hasta:hasta, vacio:vacio};
  if(lsListaQuitar){ lsListaQuitar(); lsListaQuitar = null; }
  lsLista = [];
  renderLabSubs(true);
  if(typeof window.labSubsWatch !== 'function'){ renderLabSubs(); return; }
  lsListaQuitar = window.labSubsWatch(a, b, function(lista, err){
    lsLista = lista || [];
    renderLabSubs(false, err);
  });
}
function lsPendiente(s){ return /Scheduled|In line|Sending|Saving|failed/.test(s.status || ''); }
function renderLabSubs(cargando, err){
  var el = document.getElementById('lsb-sheet');
  if(!el) return;
  var r = lsListaRango || {vacio:true};
  var hoy = lsDia(0);
  var lista = lsLista.filter(function(s){
    if(r.vacio) return s.day === hoy || lsPendiente(s);
    return (!r.desde || s.day >= r.desde) && (!r.hasta || s.day <= r.hasta);
  }).sort(function(a, b){ return String(b.at).localeCompare(String(a.at)); });

  var kp = document.getElementById('lsb-kpis');
  if(kp){
    var n = function(f){ return lista.filter(f).length; };
    kp.innerHTML =
      kpiCard(n(function(s){ return s.status === 'Sent to lab'; }), 'sent to the lab', {icono:'send', tono:''}) +
      kpiCard(n(function(s){ return !s.sendToLab && s.copy === 'ok'; }), 'copies only', {icono:'doc'}) +
      kpiCard(n(function(s){ return /Scheduled|In line|Sending/.test(s.status); }), 'waiting to go', {icono:'clock', tono:'warn'}) +
      kpiCard(n(function(s){ return /failed/.test(s.status); }), 'failed', {icono:'alert', tono:'bad'});
    renderIcons(kp);
  }
  if(cargando){ el.innerHTML = '<div class="empty">Loading…</div>'; return; }
  if(err){ el.innerHTML = '<div class="empty">Could not load the log (no connection).</div>'; return; }
  if(!lista.length){
    el.innerHTML = '<div class="empty">'+(r.vacio ? 'Nothing saved or sent today.' : 'Nothing in those dates.')+'</div>';
    return;
  }
  var puede = lsPuedeEnviar();
  el.innerHTML = '<div class="sheet-wrap"><table class="sheet"><thead><tr>'+
      '<th class="rn">#</th><th>When</th><th>Customer</th><th>Collected</th><th class="num">Products</th>'+
      '<th class="wide">Status</th><th>By</th><th>File</th><th></th>'+
    '</tr></thead><tbody>'+
    lista.map(function(s, i){
      var extra = '';
      if(s.error && /failed|In line/.test(s.status)) extra = '<div class="soft lsb-sub">'+esc(s.error)+'</div>';
      else if(s.sendToLab && s.copy === 'failed') extra = '<div class="soft lsb-sub">The SharePoint copy failed</div>';
      if(s.batchSize > 1) extra += '<div class="soft lsb-sub">In one e-mail with '+lsPlural(s.batchSize - 1, 'other form', 'other forms')+'</div>';
      var acts = '';
      if(puede){
        var id = esc(s.id);
        if(s.status === 'Scheduled'){
          acts = lsBoton('send', 'Send now', "lsAccion('"+id+"','now')") +
                 lsBoton('clock', 'Change the time', "lsAccion('"+id+"','reschedule')") +
                 lsBoton('close', 'Cancel', "lsAccion('"+id+"','cancel')");
        } else if(s.status === 'In line'){
          acts = lsBoton('close', 'Cancel', "lsAccion('"+id+"','cancel')");
        } else if(s.status === 'Send failed'){
          acts = lsBoton('refresh', 'Try again', "lsAccion('"+id+"','retry')");
        }
      }
      return '<tr>'+
        '<td class="rn">'+(i+1)+'</td>'+
        '<td class="soft">'+esc(lsCuando(s.at))+'</td>'+
        '<td>'+esc(s.customer)+'</td>'+
        '<td class="soft">'+esc(lsMdy(s.date))+'</td>'+
        '<td class="num">'+esc(s.products)+'</td>'+
        '<td class="wide">'+(lsPill(s) || esc(s.status))+extra+'</td>'+
        '<td class="soft">'+esc(s.byName || '—')+'</td>'+
        '<td class="code soft lsb-file" title="SharePoint › Matrix › Submission Forms › '+esc(lsCarpeta(s.folder))+' › '+esc(s.fileName || '')+'">'+esc(s.fileName || '')+'</td>'+
        '<td class="lf-acts">'+acts+'</td>'+
      '</tr>';
    }).join('')+
    '</tbody></table></div>';
  renderIcons(el);
}
function lsBoton(ico, txt, accion){
  return '<button class="ico-btn sm" title="'+txt+'" aria-label="'+txt+'" onclick="'+accion+'"><span data-icon="'+ico+'"></span></button>';
}
function lsAccion(id, accion){
  var s = lsLista.concat(lsSubs).filter(function(x){ return x.id === id; })[0];
  if(!s) return;
  var que = s.customer+' · '+lsMdy(s.date);
  // Va sobre el correo entero: las formas que van juntas cambian juntas
  if(s.batchSize > 1) que += ' and the '+lsPlural(s.batchSize - 1, 'other form', 'other forms')+' in the same e-mail';
  var paso;
  if(accion === 'cancel'){
    if(!confirm('Cancel sending '+que+' to the laboratory?')) return;
    paso = Promise.resolve({action:'cancel'});
  } else if(accion === 'now'){
    if(!confirm('Send '+que+' to the laboratory now?')) return;
    paso = Promise.resolve({action:'now'});
  } else if(accion === 'retry'){
    paso = Promise.resolve({action:'retry'});
  } else {
    paso = lsVentana({cambiar:s}).then(function(v){ return v ? {action:'reschedule', sendAt:v.sendAt} : null; });
  }
  paso.then(function(b){
    if(!b) return;
    b.op = 'schedule'; b.subId = id;
    return lsCall(b).then(function(r){
      if(!(r.status === 200 && r.j.ok)){ toast('Could not do it: '+(r.j.error || 'no connection')); return; }
      var txt = accion === 'cancel' ? 'Send cancelled' : accion === 'now' ? 'Goes to the lab within a minute'
              : accion === 'retry' ? 'Trying again' : 'New time: '+lsHora(r.j.sendAt);
      logActivity('lab', 'Lab form: '+txt.toLowerCase(), que, currentUser ? currentUser.name : '—');
      toast(txt);
    });
  });
}
