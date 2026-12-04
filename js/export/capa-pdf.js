// ===== FORMA OFICIAL DEL INCIDENT & CAPA REPORT — PDF (SQF 2.5.C.2) =====
// Diseñada en Taller PDF (assets/forms/capa-report-form.json). Reemplaza a la
// réplica en HTML que se abría para "Save as PDF". La carga y los formatos son
// de js/integrations/pdf-forms.js. La hoja 2 (Document Control Log) va fija.

var CAPA_PDF_TPL = 'assets/forms/capa-report-form.json?v=1';   // subir v si cambia la plantilla

// Un recuadro de la forma: el texto y, si la tiene, su fecha en otro renglón
function _capaConFecha(txt, iso){
  txt = String(txt || '').trim();
  return iso ? (txt ? txt + '\n' : '') + 'Date: ' + pdfFecha(iso) : txt;
}

// Los datos con la forma que espera la plantilla (ver sampleData en el JSON)
function capaPdfDatos(c){
  var problema = [c.problem, c.description].map(function(x){ return String(x || '').trim(); })
                   .filter(Boolean).join('\n');
  return {
    reportNumber: c.reportNumber || '',
    complaint: c.complaint || '',
    capaDate: pdfFecha(c.capaDate),
    item: (c.product || '') + (c.productName ? ' - ' + c.productName : ''),
    lot: c.lot || '',
    severity: c.severity || '',
    problem: problema,
    shortTerm: _capaConFecha(c.shortTerm, c.shortDate),
    longTerm: _capaConFecha(c.longTerm, c.longDate),
    // el primer "Completed By" es quien hizo el reporte; el segundo, quien
    // verificó y cerró la acción de largo plazo
    completedBy: c.completedBy || '',
    completedDate: c.completedBy ? pdfFecha(c.shortDate || c.capaDate) : '',
    verifiedBy: c.verifiedBy || '',
    verifiedDate: c.verifiedBy ? pdfFecha(c.longDate) : ''
  };
}

// El número ya dice CAPA (CAPA-2026-004.pdf); si no lo tiene, va delante
function _capaPdfNombre(c){
  var n = String(c.reportNumber || '').replace(/[^A-Za-z0-9-]/g, '') || String(c.capaDate || localDateStr()).slice(0,10);
  return (/^CAPA/i.test(n) ? n : 'CAPA_' + n) + '.pdf';
}

// Genera la forma de un reporte y la entrega (descarga; compartir en iPhone)
function downloadCapaPdf(c){
  // Las fotos se traen mientras se carga la plantilla (de este telefono si no
  // han subido, o de SharePoint)
  var fotos = (typeof cpParaPdf === 'function' && c.photos && c.photos.length) ? cpParaPdf(c) : Promise.resolve([]);
  return Promise.all([pdfFormListo(CAPA_PDF_TPL), fotos]).then(function(r){
    return PdfTemplate.render(r[0], capaPdfDatos(c), {title:'SQF 2.5.C.2 Incident & CAPA Report'}).then(function(doc){
      if(r[1].length) capaPdfFotos(doc, c, r[1]);
      return doc;
    });
  }).then(function(doc){
    if(doc.templateWarnings && doc.templateWarnings.length) console.warn('CAPA PDF:', doc.templateWarnings);
    var nombre = _capaPdfNombre(c);
    return _deliverFile(doc.output('blob'), nombre).then(function(){ return nombre; });
  });
}

// ===== LAS FOTOS EN EL PDF =====
// Dos por hoja, grandes, con su numero y su nota. Van justo despues de la
// forma (hoja 1) y antes del Document Control Log, que sigue siendo la ultima.
// Una foto que no se pudo traer (sin señal, o todavia en el telefono que la
// tomo) sale como un recuadro que lo dice: el PDF no se queda sin hacer.
function capaPdfFotos(doc, c, fotos){
  var W = 215.9, H = 279.4, M = 15;
  var antes = doc.getNumberOfPages();
  var porHoja = 2, hojas = Math.ceil(fotos.length / porHoja);
  var ARRIBA = M + 14, GAP = 8, PIE = 5.5;
  var alto = (H - M - ARRIBA - GAP * (porHoja - 1)) / porHoja;   // cada foto + su pie
  var sub = [
    c.capaDate ? 'Date of CAPA ' + pdfFecha(c.capaDate) : '',
    c.product ? 'Item ' + c.product + (c.productName ? ' - ' + c.productName : '') : '',
    c.lot ? 'LOT ' + c.lot : ''
  ].filter(Boolean).join('   \u00b7   ');

  for(var h = 0; h < hojas; h++){
    doc.addPage([W, H], 'portrait');
    // la cabecera de cada hoja de fotos
    doc.setTextColor(0); doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
    doc.text('INCIDENT & CAPA REPORT \u2014 PHOTOS', M, M + 2);
    doc.text(String(c.reportNumber || ''), W - M, M + 2, {align: 'right'});
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(80);
    if(sub) doc.text(doc.splitTextToSize(sub, W - 2 * M - 40)[0], M, M + 7.5);
    doc.text('Sheet ' + (h + 1) + ' of ' + hojas, W - M, M + 7.5, {align: 'right'});
    doc.setDrawColor(0); doc.setLineWidth(0.4); doc.line(M, M + 10, W - M, M + 10);

    for(var j = 0; j < porHoja; j++){
      var i = h * porHoja + j;
      if(i >= fotos.length) break;
      var f = fotos[i];
      var y0 = ARRIBA + j * (alto + GAP);
      var bw = W - 2 * M, bh = alto - PIE - 2;
      if(f.uri && f.w && f.h){
        var k = Math.min(bw / f.w, bh / f.h);
        var iw = f.w * k, ih = f.h * k;
        var ix = M + (bw - iw) / 2, iy = y0 + (bh - ih) / 2;
        try {
          doc.addImage(f.uri, 'JPEG', ix, iy, iw, ih, 'capa-foto-' + i, 'FAST');
          doc.setDrawColor(170); doc.setLineWidth(0.2); doc.rect(ix, iy, iw, ih);
        } catch(e){
          console.warn('CAPA PDF, foto ' + (i + 1) + ':', e);
          capaPdfSinFoto(doc, M, y0, bw, bh, 'This photo could not be added to the PDF.');
        }
      } else {
        capaPdfSinFoto(doc, M, y0, bw, bh, f.error || 'The photo could not be loaded.');
      }
      // el pie: numero y nota
      var py = y0 + bh + 2 + 3.2;
      doc.setTextColor(0); doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5);
      var num = 'Photo ' + (i + 1) + ' of ' + fotos.length;
      doc.text(num, M, py);
      if(f.note){
        var nx = M + doc.getTextWidth(num) + 3;
        doc.setFont('helvetica', 'normal');
        doc.text(doc.splitTextToSize(f.note, W - M - nx)[0], nx, py);
      }
    }
  }
  // Las hojas de fotos, despues de la hoja 1 de la forma
  var nuevas = doc.getNumberOfPages() - antes;
  if(antes > 1 && nuevas > 0 && typeof doc.movePage === 'function'){
    for(var n = 0; n < nuevas; n++) doc.movePage(antes + 1 + n, 2 + n);
  }
  return doc;
}
function capaPdfSinFoto(doc, x, y, w, h, msg){
  doc.setFillColor(245, 245, 245); doc.setDrawColor(190); doc.setLineWidth(0.3);
  doc.rect(x, y, w, h, 'FD');
  doc.setTextColor(110); doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  doc.text(doc.splitTextToSize(String(msg), w - 20), x + w / 2, y + h / 2, {align: 'center', baseline: 'middle'});
}

// ---- El botón de la forma: en la pantalla de CAPA (el reporte abierto) y en
// el visor de Search ----
function exportCapaPDF(id){
  var rec = getCapa().filter(function(c){ return String(c.id) === String(id); })[0];
  if(!rec){ toast('Report not found'); return; }
  toast('Building form…');
  return downloadCapaPdf(rec).then(function(nombre){
    toast('Form ready ✓');
    logActivity('form', 'CAPA form generated', nombre, (typeof currentUser!=='undefined' && currentUser) ? currentUser.name : '');
  }).catch(function(e){
    console.error('downloadCapaPdf:', e);
    toast('Could not build the form: ' + e.message);
  });
}
