// ===== GENERADOR DE LA FORMA DEL LABORATORIO (ARF) =====
// Agrupa las muestras del mismo cliente del mismo día en UNA sola submission,
// con renglones y rangos de sample consecutivos, y rellena la plantilla .xlsx
// que vive en Firestore. La plantilla se edita a nivel XML conservando el
// estilo de cada celda: así el formato oficial queda intacto.

// Escribe un valor en una celda conservando su estilo (atributo s).
// estilo(s) -> otro s: para la letra 10 centrada (labEstilos)
function xlsxSetCell(xml, ref, value, estilo){
  var re = new RegExp('<c r="'+ref+'"([^>]*?)(?:/>|>([\\s\\S]*?)</c>)');
  if(!re.test(xml)) return xml;
  return xml.replace(re, function(m, attrs){
    var s = /\ss="(\d+)"/.exec(attrs);
    var sv = s ? Number(s[1]) : 0;
    if(estilo) sv = estilo(sv);
    var sa = (s || estilo) ? ' s="'+sv+'"' : '';
    if(value===null || value===undefined || value==='') return '<c r="'+ref+'"'+sa+'/>';
    var v = String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    return '<c r="'+ref+'"'+sa+' t="inlineStr"><is><t xml:space="preserve">'+v+'</t></is></c>';
  });
}

// Todo lo que se llena va con letra 10 y centrado de lado a lado y de arriba
// abajo (pedido del usuario, 9 dic 2026). Las plantillas traen letra 11 y
// Codigo/Descripcion/Fecha/LOT a la izquierda. A cada estilo que se usa se le
// hace UNA copia con letra 10 y centrado; bordes, relleno, tipo de letra y
// las demas celdas de la plantilla quedan igual.
// Recibe xl/styles.xml; devuelve {map(s) -> s nuevo, xml() -> styles.xml}, o
// null si no lo entiende (entonces se llena como antes).
function labEstilos(xml){
  var fM = /<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(xml || '');
  var xM = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml || '');
  if(!fM || !xM) return null;
  var fonts = fM[1].match(/<font\b[^>]*?(?:\/>|>[\s\S]*?<\/font>)/g) || [];
  var xfs   = xM[1].match(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g) || [];
  if(!fonts.length || !xfs.length) return null;
  function attr(a, k, v){
    var re = new RegExp('\\s'+k+'="[^"]*"');
    return re.test(a) ? a.replace(re, ' '+k+'="'+v+'"') : a+' '+k+'="'+v+'"';
  }
  function letra10(f){
    if(/^<font\b[^>]*\/>$/.test(f)) return '<font><sz val="10"/></font>';
    if(/<sz\b[^>]*\/>/.test(f)) return f.replace(/<sz\b[^>]*\/>/, '<sz val="10"/>');
    return f.replace(/^<font\b[^>]*>/, function(o){ return o+'<sz val="10"/>'; });
  }
  var hechos = {};
  function map(s){
    s = Number(s) || 0;
    if(hechos[s] !== undefined) return hechos[s];
    var x = xfs[s];
    if(!x){ hechos[s] = s; return s; }
    var m = /^<xf\b([^>]*?)(\/?)>([\s\S]*?)(?:<\/xf>)?$/.exec(x);
    var a = m[1], dentro = m[2] ? '' : m[3];
    var fid = Number((/\sfontId="(\d+)"/.exec(a) || [0, 0])[1]);
    var f = letra10(fonts[fid] || fonts[0]);
    var nf = fonts.indexOf(f);
    if(nf < 0){ fonts.push(f); nf = fonts.length - 1; }
    a = attr(attr(attr(a, 'fontId', nf), 'applyFont', '1'), 'applyAlignment', '1');
    if(/<alignment\b/.test(dentro)){
      dentro = dentro.replace(/<alignment\b([^>]*?)(\/?)>/, function(mm, al, sc){
        al = attr(attr(al.replace(/\s(?:indent|relativeIndent)="[^"]*"/g, ''), 'horizontal', 'center'), 'vertical', 'center');
        return '<alignment'+al+sc+'>';
      });
    } else dentro = '<alignment horizontal="center" vertical="center"/>' + dentro;
    xfs.push('<xf'+a+'>'+dentro+'</xf>');
    hechos[s] = xfs.length - 1;
    return hechos[s];
  }
  function lista(tag, items){
    return function(m, at){
      return '<'+tag+(/\scount="/.test(at) ? at.replace(/\scount="\d+"/, ' count="'+items.length+'"') : at)+'>'+items.join('')+'</'+tag+'>';
    };
  }
  return {
    map: map,
    xml: function(){
      return xml.replace(/<fonts\b([^>]*)>[\s\S]*?<\/fonts>/, lista('fonts', fonts))
                .replace(/<cellXfs\b([^>]*)>[\s\S]*?<\/cellXfs>/, lista('cellXfs', xfs));
    }
  };
}

// MM/DD/YYYY, que es como las llena el laboratorio
function labFormDate(d){
  var s = String(d||'').slice(0,10).split('-');
  return s.length===3 ? s[1]+'/'+s[2]+'/'+s[0] : String(d||'');
}

// Grupos listos para enviar: mismo cliente + mismo día.
// Solo entran los productos que llevan algo que pedirle al laboratorio: algun
// test, o la casilla "Composite: 2-5 Samples". Hay clientes que SOLO piden
// Composite (Litehouse, 11 nov 2026): su forma lleva nada mas esa X. Al cliente
// al que no se le eligio nada no se le arma forma, aunque se le haya recogido muestra.
function labFormGroups(){
  var groups = {};
  getRuns().forEach(function(r){
    if(runSampleCount(r)<=0 || !r.collected) return;
    var c = runCustomer(r);
    if(!c) return;
    if(typeof hasLabTests === 'function'){
      var p = (typeof findProduct==='function') ? findProduct(r.product) : null;
      var soloComposite = (typeof labCompositeOf === 'function') && labCompositeOf(c).length > 0;
      if(!hasLabTests(p, c) && !soloComposite) return;
    }
    var day = String(r.date).slice(0,10);
    // por la llave del cliente: dos clientes pueden compartir Customer ID
    var key = custKey(c)+'|'+day;
    if(!groups[key]) groups[key] = {customer:c, date:day, runs:[], sent:0};
    groups[key].runs.push(r);
    if(r.labSent) groups[key].sent++;
  });
  return Object.keys(groups).map(function(k){ return groups[k]; })
    .sort(function(a,b){ return String(b.date).localeCompare(String(a.date)); });
}

// Construye las filas que van en la forma
function labFormRows(group){
  return group.runs.slice().sort(function(a,b){
    return (a.sampleFrom||0)-(b.sampleFrom||0) || String(a.time||'').localeCompare(String(b.time||''));
  }).map(function(r){
    var p = (typeof findProduct==='function') ? findProduct(r.product) : null;
    var name = r.productName || (p && p.name) || '';
    return {
      code:   (group.customer.prefix || group.customer.customerId || '') + String(r.product||'').trim().toUpperCase(),
      sample: name + (r.sampleFrom ? ' ('+r.sampleFrom+'-'+r.sampleTo+')' : ''),
      date:   labFormDate(r.date),
      lot:    r.lot || '',
      run:    r
    };
  });
}

function labFormWarnings(group){
  var w = [];
  var numbered = !!group.customer.numbered;   // sólo algunos clientes enumeran
  group.runs.forEach(function(r){
    if(!r.lot) w.push('Line '+r.line+' · '+(r.product||'—')+': no LOT');
    if(numbered && !r.sampleFrom) w.push('Line '+r.line+' · '+(r.product||'—')+': no sample numbers');
  });
  return w;
}

// Las X de una fila: cada test del cliente en su columna de la forma, y la
// casilla de composite si el cliente la marco. Lo que la forma no tiene se
// devuelve en "missing" para avisar antes de generar.
function labFormMarks(row, formName, customer){
  var p = (typeof findProduct==='function') ? findProduct(row.run.product) : null;
  var sel = (typeof productTests==='function') ? productTests(p||{number:row.run.product}, customer) : [];
  var marks = [], missing = [];
  sel.forEach(function(t){
    var col = (typeof labTestColumn==='function') ? labTestColumn(formName, t.sheet, t.label) : null;
    if(col) marks.push({sheet:t.sheet, col:col, label:t.label});
    else    missing.push(t.label);
  });
  // "Composite: 2-5 Samples" no es un test (no cuenta ni sale como punto),
  // pero si el cliente lo marco lleva su X: antes se quedaba fuera de la forma.
  var cc = ((getDB().labTestMap||{}).compositeCol || {})[formName] || '';
  var comp = (typeof labCompositeOf==='function') ? labCompositeOf(customer) : [];
  comp.forEach(function(n){
    var col = ((typeof labTestColumn==='function') ? labTestColumn(formName, 'micro', n) : null) || cc || null;
    if(col) marks.push({sheet:'micro', col:col, label:n});
    else    missing.push(n);
  });
  return {marks:marks, missing:missing};
}

// ---- Generación ----
// Arma el Excel de un cliente y un día. Lo usan la descarga (generateLabForm)
// y, desde el 9 dic 2026, la copia en SharePoint y el envío al laboratorio
// (js/modules/lab-send.js): los tres salen del MISMO Excel.
// Resuelve {blob, group, rows, formName}; rechaza con Error('cancelled') si
// el usuario dijo que no a un aviso.
function labFormBuild(customerKey, date){
  var group = labFormGroups().filter(function(g){
    return custKey(g.customer)===customerKey && g.date===date; })[0];
  if(!group) return Promise.reject(new Error('No collected samples for that customer and date'));

  var warn = labFormWarnings(group);
  if(warn.length && !confirm('Some rows are incomplete:\n\n'+warn.join('\n')+'\n\nGenerate anyway?'))
    return Promise.reject(new Error('cancelled'));

  var formName = group.customer.form || 'general';

  if(typeof JSZip==='undefined') return Promise.reject(new Error('JSZip did not load'));
  if(!window.loadLabTemplate) return Promise.reject(new Error('No connection to load the template'));

  toast('Building form…');
  return new Promise(function(ok){ window.loadLabTemplate(formName, ok); }).then(function(tpl){
    if(!tpl || !tpl.b64) throw new Error('Template "'+formName+'" not found');
    return JSZip.loadAsync(tpl.b64, {base64:true}).then(function(zip){
      var rows  = labFormRows(group);
      var cols  = tpl.cols || {code:'C', sample:'D', date:'E', lot:'F'};
      var first = tpl.firstRow || 10;
      var sheets = {};                       // ruta -> xml (se editan en memoria)

      function sheetFor(kind){
        var path = (kind==='chem') ? tpl.sheetChem : (tpl.sheetMicro || tpl.sheet);
        return path || null;
      }
      function load(path){
        if(sheets[path]!==undefined) return Promise.resolve();
        return zip.file(path).async('string').then(function(x){ sheets[path]=x; });
      }

      // Los tests son los del cliente de esta forma (todas sus referencias
      // llevan los mismos); se resuelven a columna en su forma.
      rows.forEach(function(row){
        var mk = labFormMarks(row, formName, group.customer);
        row.marks = mk.marks; row.missing = mk.missing;
      });
      var miss = rows.filter(function(r){ return r.missing.length; });
      if(miss.length){
        var txt = miss.map(function(r){ return r.code+': '+r.missing.join(', '); }).join('\n');
        if(!confirm('These tests are not on this customer’s form and will be skipped:\n\n'+txt+
                    '\n\nGenerate anyway?')) throw new Error('cancelled');
      }

      // Hojas que se van a tocar: la micro siempre; las demás sólo si hacen falta
      var needed = [sheetFor('micro')];
      if(rows.some(function(r){ return r.marks.some(function(m){ return m.sheet==='chem'; }); })) needed.push(sheetFor('chem'));
      needed = needed.filter(Boolean);

      // Estilos: letra 10 y centrado en lo que se llena (labEstilos)
      var est = null;
      var stF = zip.file('xl/styles.xml');
      var cargaEst = stF ? stF.async('string').then(function(x){ est = labEstilos(x); }) : Promise.resolve();

      return Promise.all(needed.map(load).concat([cargaEst])).then(function(){
        var fx = est ? est.map : null;
        rows.forEach(function(row, i){
          var rn = first + i;
          var micro = sheetFor('micro');
          sheets[micro] = xlsxSetCell(sheets[micro], cols.code+rn,   row.code,   fx);
          sheets[micro] = xlsxSetCell(sheets[micro], cols.sample+rn, row.sample, fx);
          sheets[micro] = xlsxSetCell(sheets[micro], cols.date+rn,   row.date,   fx);
          sheets[micro] = xlsxSetCell(sheets[micro], cols.lot+rn,    row.lot,    fx);

          // Las pruebas de química van en su propia hoja: se repite la cabecera
          var chem = sheetFor('chem');
          var usesChem = row.marks.some(function(m){ return m.sheet==='chem'; });
          if(usesChem && chem && sheets[chem]!==undefined){
            sheets[chem] = xlsxSetCell(sheets[chem], cols.code+rn,   row.code,   fx);
            sheets[chem] = xlsxSetCell(sheets[chem], cols.sample+rn, row.sample, fx);
            sheets[chem] = xlsxSetCell(sheets[chem], cols.date+rn,   row.date,   fx);
            sheets[chem] = xlsxSetCell(sheets[chem], cols.lot+rn,    row.lot,    fx);
          }

          // Marca X en la columna exacta de cada test de ESE producto
          row.marks.forEach(function(m){
            var path = sheetFor(m.sheet==='chem' ? 'chem' : 'micro');
            if(path && sheets[path]!==undefined) sheets[path] = xlsxSetCell(sheets[path], m.col+rn, 'X', fx);
          });
        });

        Object.keys(sheets).forEach(function(p){ zip.file(p, sheets[p]); });
        if(est) zip.file('xl/styles.xml', est.xml());
        return zip.generateAsync({type:'blob', compression:'DEFLATE'});
      }).then(function(blob){
        return {blob:blob, group:group, rows:rows, formName:formName};
      });
    });
  });
}

// Un aviso al que se dijo que no no es un error
function labFormError(e){
  if(e && e.message === 'cancelled') return;
  console.error('lab form:', e);
  toast('Could not build the form: '+(e && e.message || e));
}

// Descarga la forma (el icono de la tabla). Desde el 9 dic 2026 tambien deja
// una copia en SharePoint (lsGuardarCopia): la misma forma dos veces no se sube.
function generateLabForm(customerKey, date){
  labFormBuild(customerKey, date).then(function(x){
    var group = x.group, rows = x.rows;
    var fname = group.customer.company.replace(/[^\w]+/g,'_')+'_'+group.date+'.xlsx';
    labFormDeliver(x.blob, fname);
    logActivity('lab','Lab form generated',
      group.customer.company+' · '+group.date+' · '+rows.length+' product(s)',
      currentUser?currentUser.name:'—');
    // La forma ES el envío: lo que va en ella queda marcado como enviado.
    // Antes había que acordarse de tocar Send uno por uno, y la lista
    // seguía diciendo "0 of 1 sent" con la forma ya hecha en la mano.
    var n = markGroupSent(group);
    toast(n ? 'Form ready ✓ · '+n+' marked as sent' : 'Form ready ✓');
    if(typeof lsGuardarCopia === 'function') lsGuardarCopia(x);
  }).catch(labFormError);
}

// Lo que acaba de salir en la forma queda enviado. Se marca solo lo que
// todavía no lo estaba, asi que volver a generar la forma no altera la hora
// del envio original.
function markGroupSent(group){
  var db = getDB();
  var n = 0;
  (group.runs||[]).forEach(function(r){
    var run = (db.runs||[]).filter(function(x){ return x.id===r.id; })[0];
    if(!run || run.labSent) return;
    run.labSent = true;
    run.labSentAt = localISOStr();
    n++;
  });
  if(!n) return 0;
  saveDB(db, 'runs');
  (group.runs||[]).forEach(function(r){
    var run = (db.runs||[]).filter(function(x){ return x.id===r.id; })[0];
    if(run && window.saveToFirebase) window.saveToFirebase('runs', run);
  });
  logActivity('lab','Lab samples sent with the form',
    group.customer.company+' · '+group.date+' · '+n+' sample(s)',
    currentUser?currentUser.name:'—');
  if(typeof refreshRunViews==='function') refreshRunViews();
  else if(typeof renderLab==='function') renderLab();
  return n;
}

// Entrega el archivo (iPhone/PWA no admite <a download>: se usa compartir)
function labFormDeliver(blob, filename){
  var MIME='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  var file;
  try { file = new File([blob], filename, {type:MIME}); } catch(e){ file = null; }
  if(file && navigator.canShare && navigator.canShare({files:[file]})){
    navigator.share({files:[file], title:filename}).catch(function(err){
      if(!err || err.name!=='AbortError') labFormDownload(blob, filename);
    });
    return;
  }
  labFormDownload(blob, filename);
}
function labFormDownload(blob, filename){
  var url=URL.createObjectURL(blob);
  var a=document.createElement('a');
  a.href=url; a.download=filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(url); }, 4000);
}

// ---- Corregir el LOT de una forma (pedido del usuario, 14 dic 2026) ----
// Al bajar la forma todo queda "Sent" y esas filas salen de Pending: el LOT
// solo se podia cambiar buscando "Sent" o "All" en Lab Samples, y nadie lo
// sabia. Aqui se corrige desde la misma forma, antes de mandarla al lab.
//   · Programada o enviandose: ese correo ya lleva la forma vieja adentro, asi
//     que primero se cancela en Lab Submissions (y se vuelve a mandar).
//   · Ya enviada al lab: se puede, pero se avisa que el lab tiene la vieja.
//   · Si ya habia copia en SharePoint, se guarda la corregida (otro nombre:
//     el nombre lleva los LOT; la vieja se queda, el flujo no borra).
//   · Un LOT de Caputo en un producto "day first" no pasa (lotRevisar).
//   · Cada cambio va al Activity Log con el LOT de antes y el nuevo.
var lfLots = null;     // {key, date, rows}
function lfLotsGrupo(key, date){
  return labFormGroups().filter(function(x){ return custKey(x.customer) === key && x.date === date; })[0] || null;
}
function lfLotsAbrir(key, date){
  var g = lfLotsGrupo(key, date);
  if(!g){ toast('That form is not in the list anymore'); return; }
  var envios = (typeof lsSubsDe === 'function') ? lsSubsDe(key, date).filter(function(s){ return s.sendToLab; }) : [];
  var vivo = envios.filter(function(s){ return /Scheduled|In line|Sending/.test(s.status || ''); })[0];
  if(vivo){
    if(typeof showGuardModal === 'function'){
      showGuardModal({icon:'alert', title:'This form is on its way to the lab',
        detail:'The e-mail '+(vivo.status === 'Scheduled' ? 'is scheduled' : 'is being sent')+' with the form as it is now.',
        ask:'Cancel it in Lab Submissions first, fix the LOT here and send it again.',
        primaryLabel:'OK', onPrimary:function(){ if(typeof closeDupModal === 'function') closeDupModal(); }});
    } else toast('Cancel the e-mail in Lab Submissions first, then fix the LOT');
    return;
  }
  var ya = envios.filter(function(s){ return s.status === 'Sent to lab'; })[0];
  if(ya && !confirm('This form was already e-mailed to the lab'+(ya.sentAt || ya.at ? ' ('+String(ya.sentAt || ya.at).slice(0, 10)+')' : '')+
     '.\n\nFixing the LOT here does not change what the lab got: you would send them the corrected form. Continue?')) return;
  var m = document.getElementById('lf-lots-modal');
  if(!m){ toast('Fix the LOT in Lab Samples (Status: All)'); return; }
  var rows = labFormRows(g);
  lfLots = {key:key, date:date, rows:rows};
  document.getElementById('lf-lots-info').textContent =
    g.customer.company+' · collected '+fmtDate(g.date)+' · '+rows.length+' product'+(rows.length === 1 ? '' : 's')+
    (g.sent ? ' · '+g.sent+' of '+g.runs.length+' marked Sent' : '');
  document.getElementById('lf-lots-body').innerHTML = rows.map(function(row, i){
    var r = row.run;
    return '<tr>'+
      '<td class="mid">'+esc(String(r.line || '\u2014'))+'</td>'+
      '<td class="code">'+esc(row.code || r.product || '\u2014')+'</td>'+
      '<td class="wide">'+esc(row.sample || '\u2014')+'</td>'+
      '<td><input class="cell mono" id="lf-lot-'+i+'" placeholder="LOT" value="'+esc(r.lot || '')+'" autocomplete="off"></td>'+
    '</tr>';
  }).join('');
  document.getElementById('lf-lots-note').innerHTML = '';
  m.style.display = 'flex';
  document.body.style.overflow = 'hidden';
  if(typeof renderIcons === 'function') renderIcons(m);
  var primero = document.getElementById('lf-lot-0');
  if(primero) primero.focus();
}
function lfLotsCerrar(){
  var m = document.getElementById('lf-lots-modal');
  if(m) m.style.display = 'none';
  document.body.style.overflow = '';
  lfLots = null;
}
// "Use X": el LOT bueno de un producto day first
function lfLotsUsar(i, lot){
  var inp = document.getElementById('lf-lot-'+i);
  if(inp) inp.value = lot;
  document.getElementById('lf-lots-note').innerHTML = '';
}
function lfLotsGuardar(){
  if(!lfLots) return;
  var nota = document.getElementById('lf-lots-note');
  var cambios = [];
  for(var i = 0; i < lfLots.rows.length; i++){
    var r = lfLots.rows[i].run;
    var inp = document.getElementById('lf-lot-'+i);
    var nuevo = String(inp ? inp.value : '').trim();
    var antes = String(r.lot || '').trim();
    if(nuevo === antes) continue;
    if(!nuevo){ nota.innerHTML = '<span class="pill bad">Line '+esc(String(r.line))+' · '+esc(r.product || '')+': the lab form needs a LOT</span>'; if(inp) inp.focus(); return; }
    var rv = (typeof lotRevisar === 'function') ? lotRevisar(r.product, nuevo, r.date) : null;
    if(rv){
      nota.innerHTML = '<span class="pill bad">'+esc(rv.lot)+' is a Caputo LOT · '+esc(rv.producto)+' uses the day-first LOT (DDDYY): '+esc(rv.bueno)+'</span> '+
        '<button class="btn-ghost sm" type="button" onclick="lfLotsUsar('+i+',\''+esc(rv.bueno)+'\')">Use '+esc(rv.bueno)+'</button>';
      if(inp) inp.focus();
      return;
    }
    cambios.push({id:r.id, antes:antes, nuevo:nuevo, line:r.line, product:r.product});
  }
  if(!cambios.length){ lfLotsCerrar(); toast('No LOT changed'); return; }
  var key = lfLots.key, date = lfLots.date;
  var g = lfLotsGrupo(key, date);
  var db = getDB();
  var quien = currentUser ? currentUser.name : '—';
  cambios.forEach(function(c){
    var run = (db.runs || []).filter(function(x){ return x.id === c.id; })[0];
    if(!run) return;
    run.lot = c.nuevo;
    c.run = run;
  });
  saveDB(db, 'runs');
  cambios.forEach(function(c){
    if(c.run && c.run._fbId && window.saveToFirebaseAt) window.saveToFirebaseAt('runs', c.run._fbId, c.run);
    logActivity('lab', 'Lab sample LOT corrected',
      (g ? g.customer.company+' · ' : '')+date+' · Line '+c.line+' · '+(c.product || '—')+' · LOT '+(c.antes || '—')+' → '+c.nuevo, quien);
  });
  lfLotsCerrar();
  if(typeof refreshRunViews === 'function') refreshRunViews(); else if(typeof renderLab === 'function') renderLab();
  // Sample Analysis lleva su propio LOT (sale en el COA): solo se avisa
  var otros = (typeof getAnalyses === 'function') ? getAnalyses().filter(function(a){
    return cambios.some(function(c){ return a.runId === c.id && String(a.lot || '').trim() === c.antes && c.antes; });
  }).length : 0;
  // Si ya habia copia en SharePoint se guarda la corregida
  var habiaCopia = (typeof lsSubsDe === 'function') && lsSubsDe(key, date).some(function(s){ return s.copy === 'ok' || s.status === 'Saved'; });
  if(habiaCopia && typeof lsGuardarCopia === 'function'){
    labFormBuild(key, date).then(lsGuardarCopia).catch(function(e){ console.warn('lab copy', e); });
  }
  toast(cambios.length+' LOT'+(cambios.length === 1 ? '' : 's')+' fixed ✓ · the form goes with the new LOT'+
        (otros ? ' · Sample Analysis still has the old LOT' : ''));
}

// ---- Panel de submissions listas, dentro de Lab Samples ----
function renderLabForms(){
  var el = document.getElementById('lab-forms');
  if(!el) return;
  // Solo las formas del dia (o de las fechas buscadas): no todas las que se
  // han generado (pedido del usuario, 11 nov 2026)
  if(typeof labFilters === 'function') labFilters();
  var groups = labFormGroups().filter(function(g){ return inScope(g.date, labFrom, labTo, false); });
  if(!groups.length){ el.innerHTML=''; return; }
  // Quien envia al lab puede marcar varias para mandarlas en UN correo (9 dic 2026)
  var elegir = typeof lsPuedeEnviar === 'function' && lsPuedeEnviar() && typeof lsElegir === 'function';
  if(elegir) lsPodar(groups);
  // Una fila por cliente y día, con el icono que genera su forma
  el.innerHTML =
    '<div class="sec-label">Ready to submit</div>'+
    (elegir ? '<div class="picked-bar" id="lf-picked" style="display:none"></div>' : '')+
    '<div class="sheet-wrap"><table class="sheet"><thead><tr>'+
      '<th class="rn">#</th>'+(elegir ? '<th></th>' : '')+'<th>Customer</th><th>Date</th><th class="num">Products</th>'+
      '<th>Form</th><th class="wide">Status</th><th></th>'+
    '</tr></thead><tbody>'+
    groups.map(function(g, i){
      var warn = labFormWarnings(g);
      var st = warn.length
        ? '<span class="pill bad">'+esc(warn.join(' · '))+'</span>'
        : (g.sent===g.runs.length ? '<span class="pill ok">All sent</span>'
                                  : '<span class="pill warn">'+g.sent+' of '+g.runs.length+' sent</span>');
      return '<tr'+(g.sent===g.runs.length?' class="done"':'')+'>'+
        '<td class="rn">'+(i+1)+'</td>'+
        (elegir ? '<td class="mid"><input type="checkbox" aria-label="Pick to send in one e-mail"'+
          (lsElegida(custKey(g.customer), g.date) ? ' checked' : '')+
          ' onchange="lsElegir(\'' + esc(custKey(g.customer)) + '\',\'' + esc(g.date) + '\',this.checked)"></td>' : '')+
        '<td>'+esc(g.customer.company)+'</td>'+
        '<td class="soft">'+fmtDate(g.date)+'</td>'+
        '<td class="num">'+g.runs.length+'</td>'+
        '<td class="code soft">'+esc(g.customer.form||'general')+'</td>'+
        '<td class="wide">'+st+(typeof lsPillDe === 'function' ? lsPillDe(custKey(g.customer), g.date) : '')+'</td>'+
        '<td class="lf-acts"><button class="ico-btn sm" title="Fix a LOT in this form (also after Sent)" aria-label="Fix LOTs" '+
          'onclick="lfLotsAbrir(\'' + esc(custKey(g.customer)) + '\',\'' + esc(g.date) + '\')">'+
          '<span data-icon="tag"></span></button>'+
          '<button class="ico-btn sm" title="Download the submission form (a copy is saved in SharePoint)" '+
          'aria-label="Generate submission form" '+
          'onclick="generateLabForm(\'' + esc(custKey(g.customer)) + '\',\'' + esc(g.date) + '\')">'+
          '<span data-icon="grid"></span></button>'+
          // Enviar al laboratorio: solo quien tiene permiso (lo decide el servidor)
          ((typeof lsPuedeEnviar === 'function' && lsPuedeEnviar())
            ? '<button class="ico-btn sm" title="Send to the laboratory" aria-label="Send to the laboratory" '+
                'onclick="sendLabForm(\'' + esc(custKey(g.customer)) + '\',\'' + esc(g.date) + '\')">'+
                '<span data-icon="send"></span></button>'
            : '')+'</td>'+
      '</tr>';
    }).join('')+
    '</tbody></table></div>';
  renderIcons(el);
  if(elegir) lsBarra();
}
