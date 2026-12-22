// ===== FORMA OFICIAL GMP — PDF (SQF 2.5.D.A Daily GMP Facility Audit) =====
// La forma se diseñó en Taller PDF (assets/forms/gmp-audit-form.json) y la
// dibuja su propio motor (js/vendor/pdf-template.js) con jsPDF 2.5.1. Aquí
// solo se arman los datos: el registro GMP y las lecturas de Temp & Humidity
// de ese día y turno. Reemplaza al llenado del Excel (gmp_form_template.xlsm).
//
// jsPDF, el motor y la plantilla (casi 500 KB por el logo) se cargan al
// generar la primera forma, no al abrir la app.

var GMP_PDF_TPL = 'assets/forms/gmp-audit-form.json?v=3';   // subir v si cambia la plantilla

// La carga (jsPDF, motor, plantilla) y los formatos son de pdf-forms.js
function _gmpPdfListo(){ return pdfFormListo(GMP_PDF_TPL); }
function _gmpFecha(iso){ return pdfFecha(iso); }
function _gmpHora(hhmm){ return pdfHora(hhmm); }

// Los datos con la forma que espera la plantilla (ver sampleData en el JSON)
function gmpPdfDatos(g, temps){
  var ans = g.answers || {}, notas = g.notes || {};
  var y = [], n = [], c = [];
  var hayNotas = Object.keys(notas).some(function(k){ return String(notas[k]||'').trim(); });
  var primerNo = -1;
  for(var i = 0; i < 21; i++){
    y.push(ans[i] === 'yes');
    n.push(ans[i] === 'no');
    if(ans[i] === 'no' && primerNo < 0) primerNo = i;
    c.push(String(notas[i] || ''));
  }
  // Los registros de antes no tenian accion por renglon: su comentario general
  // va en el primer renglon que salio "No"
  if(!hayNotas && primerNo >= 0 && String(g.comments||'').trim()) c[primerNo] = String(g.comments).trim();
  var cp = {begin:{}, mid:{}, end:{}};
  (temps || []).forEach(function(t){ if(cp[t.checkpoint]) cp[t.checkpoint] = t; });
  var lectura = function(t){
    return {time:_gmpHora(t.time), temp:t.temp||'', chop:t.chop||'', plat:t.plat||'',
            line6:t.line6||'', initials:t.completedBy||''};
  };
  var dep = (typeof gmpDept === 'function') ? gmpDept(g) : '';
  return {
    location: g.location || dep,
    // el titulo de la tabla de temperaturas dice de que departamento son (antes fijo "1945")
    tdept: dep || '1945',
    date: _gmpFecha(g.date),
    shift: g.shift === 1 ? '1st Shift' : g.shift === 2 ? '2nd Shift' : (g.shift || ''),
    completedBy: g.completedBy || '',
    verifiedBy: g.verifiedBy || '',
    y: y, n: n, c: c,
    begin: lectura(cp.begin), mid: lectura(cp.mid), end: lectura(cp.end)
  };
}

function _gmpPdfNombre(g){
  var d = String(g.date || localDateStr()).slice(0,10);
  return 'GMP_'+d+(g.shift===1 ? '_1st' : g.shift===2 ? '_2nd' : '')+'.pdf';
}

// Genera la forma de un registro y la entrega (descarga o compartir)
function downloadGmpPdf(g, temps){
  return _gmpPdfListo().then(function(tpl){
    return PdfTemplate.render(tpl, gmpPdfDatos(g, temps), {title:'SQF 2.5.D.A Daily GMP Facility Audit'});
  }).then(function(doc){
    if(doc.templateWarnings && doc.templateWarnings.length) console.warn('GMP PDF:', doc.templateWarnings);
    var nombre = _gmpPdfNombre(g);
    var blob = doc.output('blob');
    return (typeof _deliverFile === 'function' ? _deliverFile(blob, nombre)
                                               : Promise.resolve(doc.save(nombre))).then(function(){ return nombre; });
  });
}

// ---- El botón de la forma (Search, en la fila de cada GMP): ese registro,
// con las lecturas de Temp & Humidity de su día y turno ----
function _gmpTurnoValido(n){ return n === 1 || n === 2; }
function _gmpTempsDelDia(dia){
  return (getDB().temps || []).filter(function(t){ return String(t.date || '').slice(0,10) === dia; });
}

function sendGmpForm(id){
  var g = (getDB().gmps || []).filter(function(x){ return String(x.id) === String(id); })[0];
  if(!g){ toast('GMP audit not found'); return; }
  var dia = String(g.date || '').slice(0,10);
  // Una auditoria guardada sin turno (0 o vacio) no sabe de que turno son sus
  // temperaturas: se pregunta una vez y se guarda en la auditoria.
  if(!_gmpTurnoValido(g.shift)) return _gmpPedirTurno(g);
  // Las temperaturas son SOLO las de su departamento (antes salian las del dia
  // y turno en el GMP de todos). Uno viejo que no dice su departamento lo pregunta.
  var dep = gmpDept(g);
  if(!dep) return _gmpPedirDept(g);
  var temps = _gmpTempsDelDia(dia).filter(function(t){ return t.shift === g.shift && tempDept(t) === dep; });
  toast('Building form…');
  return downloadGmpPdf(g, temps).then(function(nombre){
    toast('Form ready ✓');
    logActivity('form', 'GMP form generated', nombre, (typeof currentUser!=='undefined' && currentUser) ? currentUser.name : '');
  }).catch(function(e){
    console.error('downloadGmpPdf:', e);
    toast('Could not build the form: ' + e.message);
  });
}

function _gmpTurnoTxt(n){ return n === 1 ? '1st' : '2nd'; }

function _gmpPedirTurno(g){
  var dia = String(g.date || '').slice(0,10);
  if(typeof canEditRecords === 'function' && !canEditRecords()){
    toast('This audit has no shift. Ask a supervisor to set it so the form gets its temperatures.');
    return;
  }
  var turnos = [];
  _gmpTempsDelDia(dia).forEach(function(t){
    if(_gmpTurnoValido(t.shift) && turnos.indexOf(t.shift) < 0) turnos.push(t.shift);
  });
  // El que tiene temperaturas ese dia va primero
  var primero = turnos.length === 1 ? turnos[0] : 1, segundo = primero === 1 ? 2 : 1;
  var fecha = typeof fmtDate === 'function' ? fmtDate(dia) : dia;
  showGuardModal({
    title: 'This GMP audit was saved without a shift',
    detail: fecha + ' · ' + (turnos.length === 1 ? 'Temperatures recorded that day: ' + _gmpTurnoTxt(turnos[0]) + ' shift'
                         : turnos.length ? 'Temperatures recorded that day: both shifts'
                         : 'No temperatures recorded that day'),
    ask: 'Which shift was it? It is saved on the audit and the form prints that shift\'s temperatures.',
    primaryLabel: _gmpTurnoTxt(primero) + ' shift',   onPrimary:   function(){ _gmpPonerTurno(g.id, primero); },
    secondaryLabel: _gmpTurnoTxt(segundo) + ' shift', onSecondary: function(){ _gmpPonerTurno(g.id, segundo); }
  });
}

// Un GMP de antes sin departamento reconocible ("Location" era texto libre):
// se pregunta de cual es, se guarda en la auditoria y se arma la forma
function _gmpPedirDept(g){
  if(typeof canEditRecords === 'function' && !canEditRecords()){
    toast('This audit has no department. Ask a supervisor to set it so the form gets its temperatures.');
    return;
  }
  var dia = String(g.date || '').slice(0,10);
  var fecha = typeof fmtDate === 'function' ? fmtDate(dia) : dia;
  var botones = getDepts().map(function(d){
    return '<button class="cbtn" type="button" onclick="_gmpPonerDept(\''+String(g.id)+'\',\''+d+'\')">'+esc(d)+'</button>';
  }).join(' ');
  openRecordModal('Which department was this GMP audit?',
    '<div class="rec-block"><div class="rec-text">'+esc(fecha)+' \u00b7 '+_gmpTurnoTxt(g.shift)+' shift'+
      (g.location ? ' \u00b7 Location written: '+esc(g.location) : '')+'</div></div>'+
    '<div class="rec-block"><div class="rec-lbl">It is saved on the audit and the form prints only that department\u2019s temperatures</div>'+
      '<div class="segmented">'+botones+'</div></div>', '');
}

function _gmpPonerDept(id, d){
  if(typeof closeRecordModal === 'function') closeRecordModal();
  var db = getDB();
  var r = (db.gmps || []).filter(function(x){ return String(x.id) === String(id); })[0];
  if(!r || !esDept(d)) return;
  r.dept = d;
  r.editedAt = localISOStr();
  saveDB(db, 'gmps');
  if(r._fbId && window.saveToFirebaseAt) window.saveToFirebaseAt('gmps', r._fbId, r);
  else if(window.saveToFirebase) window.saveToFirebase('gmps', r);
  logActivity('gmp', 'GMP audit department set', String(r.date || '').slice(0,10) + ' · ' + d,
              (typeof currentUser !== 'undefined' && currentUser) ? currentUser.name : '');
  if(typeof searchDone !== 'undefined' && searchDone && typeof renderSearch === 'function') renderSearch();
  return sendGmpForm(id);
}

// Guarda el turno en la auditoria (mismo documento) y arma la forma
function _gmpPonerTurno(id, n){
  closeDupModal();
  var db = getDB();
  var r = (db.gmps || []).filter(function(x){ return String(x.id) === String(id); })[0];
  if(!r || !_gmpTurnoValido(n)) return;
  r.shift = n;
  r.editedAt = localISOStr();
  saveDB(db, 'gmps');
  if(r._fbId && window.saveToFirebaseAt) window.saveToFirebaseAt('gmps', r._fbId, r);
  else if(window.saveToFirebase) window.saveToFirebase('gmps', r);
  logActivity('gmp', 'GMP audit shift set', String(r.date || '').slice(0,10) + ' · ' + _gmpTurnoTxt(n) + ' shift',
              (typeof currentUser !== 'undefined' && currentUser) ? currentUser.name : '');
  if(typeof searchDone !== 'undefined' && searchDone && typeof renderSearch === 'function') renderSearch();
  return sendGmpForm(id);
}
