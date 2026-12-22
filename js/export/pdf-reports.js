// ===== PDF WEIGHT =====
function exportWeightPDF(){
  var db=getDB();
  if(!db.weights.length){toast('No records to export');return}
  var now=new Date();
  var dateStr=now.toLocaleDateString('en-US',{year:'numeric',month:'2-digit',day:'2-digit'});
  var records=db.weights.slice().reverse();
  var lineVal=st.line?'Line '+st.line:'___';
  var shiftVal=st.shift?(st.shift===1?'1st':'2nd'):'___';
  // Los registros sin target no cuentan para el compliance (no hay contra qué medirlos)
  var scored=db.weights.filter(function(r){ return r.compliance!=null; });
  var noTarget=db.weights.filter(function(r){ return !r.issue && r.compliance==null; }).length;
  var tBags=scored.reduce(function(a,r){return a+r.total},0);
  var tPass=scored.reduce(function(a,r){return a+r.pass},0);
  var tFail=tBags-tPass;
  var comp=tBags?Math.round((tPass/tBags)*100):0;
  var compColor=comp>=80?'#16a34a':'#dc2626';
  var allBags=db.weights.reduce(function(a,r){return a+r.total},0);
  var th='style="border:1px solid #999;padding:4px 6px;background:#333;color:white;font-size:9px;text-align:center"';
  var thr='style="border:1px solid #999;padding:4px 6px;background:#c8102e;color:white;font-size:9px;text-align:center"';
  function sRow(label,idx){
    return '<tr><td style="border:1px solid #ccc;font-weight:700;background:#f5f5f5;padding:4px 8px;white-space:nowrap">'+label+'</td>'+
      records.map(function(r){var v=r.vals[idx];if(v===undefined||v===null||v==='')return '<td style="border:1px solid #ccc"></td>';var num=parseFloat(v);var p=recTarget(r);var col=!p?'#111':((!isNaN(num)&&num>=p.min&&num<=p.max)?'#16a34a':'#dc2626');return '<td style="border:1px solid #ccc;text-align:center;font-weight:600;color:'+col+'">'+num.toFixed(3)+'</td>'}).join('')+'</tr>';
  }
  var compCells=records.map(function(r){if(r.issue)return '<td style="border:1px solid #ccc;text-align:center;padding:4px"></td>';var col=(r.compliance==null||r.compliance>=80)?'#16a34a':'#dc2626';return '<td style="border:1px solid #ccc;text-align:center;font-weight:700;color:'+col+';padding:4px">'+compLabel(r.compliance)+'</td>'}).join('');
  var h='<!DOCTYPE html><html><head><meta charset="UTF-8"><style>body{font-family:Arial,sans-serif;font-size:10px;color:#111;padding:16px}table{font-size:9px}@page{size:portrait;margin:0}@media print{body{padding:14mm}}</style></head><body>'+
  '<div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #c8102e;padding-bottom:10px;margin-bottom:12px">'+
    '<div><img src="'+LOGO+'" style="height:48px;object-fit:contain"><br><span style="font-size:8px;color:#777">1931/1935/1945 N 15th Ave, Melrose Park, IL 60160</span></div>'+
    '<div style="text-align:right;font-size:9px;color:#555">SQF # 2.4.D.1.1 LeakPointer H2O Quality Check Log<br>Revision: 01/20/25 | Supersedes: 08/21/24</div>'+
  '</div>'+
  '<div style="font-weight:900;font-size:12px;text-align:center;border:2px solid #111;padding:5px;background:#f0f0f0;margin-bottom:10px">SQF # 2.4.D.1.1: 1945 Weight Monitoring &amp; Leak Pointer H2O Quality Check Log</div>'+
  '<div style="display:flex;gap:20px;margin-bottom:8px;font-size:10px"><span><b>LOT:</b> ___________</span><span><b>DATE:</b> '+dateStr+'</span><span><b>SHIFT:</b> '+shiftVal+'</span><span><b>LINE:</b> '+lineVal+'</span></div>'+
  '<div style="font-size:9px;color:#555;margin-bottom:8px;font-style:italic">FREQUENCY: Beginning and Every hour (+/-5 minutes)</div>'+
  '<div style="font-weight:900;font-size:11px;background:#c8102e;color:white;padding:4px 8px;margin-bottom:4px">WEIGHT LOG</div>'+
  '<table style="width:100%;border-collapse:collapse;margin-bottom:10px"><thead>'+
  '<tr><th '+thr+'>PRODUCT #</th>'+records.map(function(r){return '<th '+th+'>'+(r.product||'—')+'</th>'}).join('')+'</tr>'+
  '<tr><th '+thr+'>PACKAGE WEIGHT</th>'+records.map(function(r){return '<th '+th+'>'+r.pkgLabel+'</th>'}).join('')+'</tr>'+
  '<tr><th '+thr+'>TIME</th>'+records.map(function(r){return '<th '+th+'>'+(r.time||'—')+'</th>'}).join('')+'</tr>'+
  '</thead><tbody>'+
  '<tr><td style="border:1px solid #ccc;font-weight:700;background:#f5f5f5;padding:4px 8px;white-space:nowrap">DESCRIPTION</td>'+records.map(function(r){return '<td style="border:1px solid #ccc;text-align:center;font-size:8px">'+(r.issue?(WEIGHT_ISSUES[r.issue]?WEIGHT_ISSUES[r.issue].label:'Issue'):(r.productName||'—'))+'</td>'}).join('')+'</tr>'+
  '<tr><td style="border:1px solid #ccc;font-weight:700;background:#f5f5f5;padding:4px 8px;white-space:nowrap">TARGET</td>'+records.map(function(r){var t=recTarget(r);return '<td style="border:1px solid #ccc;text-align:center;font-size:8px">'+(t?t.min+' – '+t.max+' '+unitLabel(recUnit(r)):'not set')+'</td>'}).join('')+'</tr>'+
  '<tr><td style="border:1px solid #ccc;font-weight:700;background:#f5f5f5;padding:4px 8px;white-space:nowrap">BAGS / CASE</td>'+records.map(function(r){return '<td style="border:1px solid #ccc;text-align:center;font-size:8px">'+(r.bagsPerCase||'—')+'</td>'}).join('')+'</tr>'+
  sRow('Sample 1',0)+sRow('Sample 2',1)+sRow('Sample 3',2)+sRow('Sample 4',3)+sRow('Sample 5',4)+
  '<tr><td style="border:1px solid #ccc;font-weight:700;background:#f5f5f5;padding:4px 8px">TOTAL</td>'+records.map(function(r){return '<td style="border:1px solid #ccc;text-align:center;font-weight:600;background:#fafff8">'+(r.issue?'':r.total)+'</td>'}).join('')+'</tr>'+
  '<tr><td style="border:1px solid #ccc;font-weight:700;background:#f5f5f5;padding:4px 8px">AVERAGE</td>'+records.map(function(r){return '<td style="border:1px solid #ccc;text-align:center;font-weight:600;background:#fafff8">'+((r.issue||r.avg==null)?'':parseFloat(r.avg).toFixed(3))+'</td>'}).join('')+'</tr>'+
  '<tr><td style="border:1px solid #ccc;font-weight:700;background:#f5f5f5;padding:4px 8px">COMPLIANCE</td>'+compCells+'</tr>'+
  '<tr><td style="border:1px solid #ccc;font-weight:700;background:#f5f5f5;padding:4px 8px">LOT</td>'+records.map(function(r){return '<td style="border:1px solid #ccc;text-align:center">'+(r.lot||'')+'</td>'}).join('')+'</tr>'+
  '<tr><td style="border:1px solid #ccc;font-weight:700;background:#f5f5f5;padding:4px 8px">INITIALS</td>'+records.map(function(r){return '<td style="border:1px solid #ccc;text-align:center">'+(r.initials||'')+'</td>'}).join('')+'</tr>'+
  '</tbody></table>'+
  '<div style="display:flex;gap:10px;margin-bottom:12px">'+
    '<div style="flex:1;border:2px solid #ddd;border-radius:6px;padding:8px;text-align:center"><div style="font-size:22px;font-weight:900">'+tBags+'</div><div style="font-size:8px;color:#888;text-transform:uppercase">Total Bags</div></div>'+
    '<div style="flex:1;border:2px solid #16a34a;border-radius:6px;padding:8px;text-align:center"><div style="font-size:22px;font-weight:900;color:#16a34a">'+tPass+'</div><div style="font-size:8px;color:#888;text-transform:uppercase">In Target</div></div>'+
    '<div style="flex:1;border:2px solid #dc2626;border-radius:6px;padding:8px;text-align:center"><div style="font-size:22px;font-weight:900;color:#dc2626">'+tFail+'</div><div style="font-size:8px;color:#888;text-transform:uppercase">Out of Target</div></div>'+
    '<div style="flex:1;border:2px solid '+compColor+';border-radius:6px;padding:8px;text-align:center"><div style="font-size:22px;font-weight:900;color:'+compColor+'">'+comp+'%</div><div style="font-size:8px;color:#888;text-transform:uppercase">Compliance</div></div>'+
  '</div>'+
  (noTarget ? '<div style="font-size:8px;color:#777;font-style:italic;margin-bottom:10px">Note: '+noTarget+' record(s) with '+(allBags-tBags)+' bag(s) have no target range defined and are excluded from the compliance figures above.</div>' : '')+
  '<div style="font-size:8px;color:#999;border-top:1px solid #ddd;padding-top:8px;display:flex;justify-content:space-between"><span>NEXORA Quality Control System · Client: Caputo Foods</span><span>SQF # 2.4.D.1.1 | Building 1945 | '+dateStr+'</span></div>'+
  '</body></html>';
  var blob=new Blob([h],{type:'text/html'});
  var url=URL.createObjectURL(blob);
  var a=document.createElement('a');
  a.href=url; a.target='_blank'; a.click();
  setTimeout(function(){URL.revokeObjectURL(url);},3000);
}

// Tabla <departamento> TEMPERATURE & % RELATIVE HUMIDITY para los PDF: solo las
// lecturas del departamento del GMP (antes salian las del dia y turno en todos).
// Lee de db.temps (el módulo Temp & Humidity); antes leía campos del
// formulario de GMP que ya no existen, así que salía siempre vacía.
function tempTableHTML(date, shift, dept){
  var t = tempsFor(date, shift, dept);
  var cell = function(cp, field){
    var r = t[cp];
    return '<td style="border:1px solid #ccc;text-align:center;font-size:9px">'+((r && r[field]) || '')+'</td>';
  };
  var row = function(label, field){
    return '<tr><td style="border:1px solid #ccc;padding:4px 8px;font-weight:700;font-size:9px">'+label+'</td>'+
      cell('begin',field)+cell('mid',field)+cell('end',field)+'</tr>';
  };
  var th = 'style="border:1px solid #999;padding:4px;background:#333;color:white;font-size:9px"';
  var missing = ['begin','mid','end'].filter(function(cp){ return !t[cp]; });
  return '<div style="font-weight:900;font-size:10px;background:#1a5276;color:white;padding:4px 8px;letter-spacing:1px">'+
      esc(dept || '1945')+' TEMPERATURE &amp; % RELATIVE HUMIDITY MONITORING (FREQUENCY: BEGINNING-MIDDLE-END OF THE SHIFT)</div>'+
    '<table style="width:100%;border-collapse:collapse;margin-bottom:6px"><thead><tr>'+
      '<th '+th+' style="border:1px solid #999;padding:4px;background:#333;color:white;font-size:9px;text-align:left;width:35%"></th>'+
      '<th '+th+'>BEGINNING</th><th '+th+'>MIDDLE</th><th '+th+'>END</th>'+
    '</tr></thead><tbody>'+
      row('TIME','time')+
      row('TEMPERATURE','temp')+
      row('CHOPPING AREA HUMIDITY','chop')+
      row('UNDER PLATFORM HUMIDITY','plat')+
      row('LINE 6 &amp; GRILLING C. HUMIDITY','line6')+
      row('COMPLETED BY','completedBy')+
    '</tbody></table>'+
    (missing.length ? '<div style="font-size:8px;color:#777;font-style:italic;margin-bottom:8px">Not recorded yet: '+
      missing.map(function(c){ return {begin:'Beginning',mid:'Middle',end:'End'}[c]; }).join(', ')+'</div>' : '');
}

// ===== PDF GMP =====
function exportGmpPDF(){
  // Sin departamento no se sabe que temperaturas lleva la hoja
  if(!gmpDeptSel){ toast('Select a department'); return; }
  var dateVal=gv('gmp-date');
  var location=gmpDeptSel||'___';
  var shiftLabel=gmpShift?(gmpShift===1?'1st':'2nd'):'___';
  var dateStr=dateVal?new Date(dateVal+'T12:00:00').toLocaleDateString('en-US',{year:'numeric',month:'2-digit',day:'2-digit'}):new Date().toLocaleDateString('en-US',{year:'numeric',month:'2-digit',day:'2-digit'});
  var checkRows=GMP_ITEMS.map(function(item,i){
    var val=gmpAnswers[i];
    var yBox=val==='yes'?'&#9745;':'&#9744;';
    var nBox=val==='no'?'&#9745;':'&#9744;';
    var bg=val==='no'?'#fff5f5':val==='yes'?'#f0fff4':'white';
    return '<tr style="background:'+bg+'"><td style="border:1px solid #ccc;padding:5px 8px;font-size:10px">'+item+'</td>'+
      '<td style="border:1px solid #ccc;padding:5px;text-align:center;font-size:14px;width:60px">'+yBox+' Yes</td>'+
      '<td style="border:1px solid #ccc;padding:5px;text-align:center;font-size:14px;width:60px">'+nBox+' No</td></tr>';
  }).join('');
  var h='<!DOCTYPE html><html><head><meta charset="UTF-8"><style>body{font-family:Arial,sans-serif;font-size:10px;color:#111;padding:20px}table{width:100%;border-collapse:collapse}th{border:1px solid #999;padding:5px 8px;background:#f0f0f0;font-size:10px;text-align:center}td{border:1px solid #ccc;padding:4px 8px;font-size:10px}@page{size:portrait;margin:0}@media print{body{padding:14mm}}</style></head><body>'+
  '<div style="display:flex;justify-content:space-between;font-size:9px;color:#555;margin-bottom:10px"><span>SQF # 2.5.D Internal Audits and Inspections</span><span style="text-decoration:underline">Document: 2.5.D.A Daily GMP Facility Audit</span></div>'+
  '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">'+
    '<div style="display:flex;align-items:center;gap:14px"><img src="'+LOGO+'" style="height:52px;object-fit:contain"><div style="font-size:9px;color:#555;line-height:1.7">1931 N 15th Ave<br>1935 N 15th Ave<br>1945 N 15th Ave<br>Melrose Park, IL.</div></div>'+
    '<div style="font-size:22px;font-weight:900">SQF # 2.5.D.A Daily GMP Facility Audit</div>'+
  '</div>'+
  '<p style="font-size:10px;margin-bottom:10px"><strong><u>Instructions:</u></strong> Evaluate while auditing whether or not the following are acceptable (check yes or no).</p>'+
  '<div style="display:flex;gap:30px;margin:10px 0;font-size:10px;border-bottom:1px solid #ddd;padding-bottom:8px">'+
    '<span><b>Department:</b> <span style="border-bottom:1px solid #aaa;display:inline-block;min-width:100px">&nbsp;'+location+'&nbsp;</span></span>'+
    '<span><b>Date:</b> <span style="border-bottom:1px solid #aaa">&nbsp;'+dateStr+'&nbsp;</span></span>'+
    '<span><b>Shift:</b> <span style="border-bottom:1px solid #aaa">&nbsp;'+shiftLabel+'&nbsp;</span></span>'+
  '</div>'+
  '<table style="margin-bottom:12px"><thead><tr>'+
    '<th style="text-align:left;background:#222;color:white"><i>Check/Inspect</i></th>'+
    '<th style="background:#222;color:white;width:120px" colspan="2"><i>Acceptable</i></th>'+
  '</tr></thead><tbody>'+checkRows+'</tbody></table>'+
  tempTableHTML(dateVal, gmpShift, gmpDeptSel)+
  '<div style="border:1px solid #222;padding:5px;text-align:center;font-weight:700;background:#f5f5f5;margin-bottom:4px">Additional Comments/ Notes on Corrections and Corrective Actions</div>'+
  '<div style="border:1px solid #ccc;min-height:50px;padding:8px;margin-bottom:16px">'+gv('gmp-comments')+'</div>'+
  '<div style="margin-top:10px"><div style="border-bottom:1px solid #aaa;padding-bottom:4px;font-size:10px">'+gv('gmp-completed')+'</div>'+
  '<div style="font-style:italic;font-size:10px;color:#555">Completed By: &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; (print name)</div></div>'+
  '<div style="margin-top:10px"><div style="border-bottom:1px solid #aaa;padding-bottom:4px;font-size:10px">'+gv('gmp-verified')+'</div>'+
  '<div style="font-style:italic;font-size:10px;color:#555">Verified By: &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; (signature)</div></div>'+
  '<div style="margin-top:14px;display:flex;justify-content:space-between;font-size:9px;color:#555;border-top:1px solid #ddd;padding-top:8px">'+
    '<span><b>Document Approved By:</b> _____________ &nbsp;&nbsp; <b>Date:</b> _____________</span>'+
    '<span>Revision: 10/02/25 &nbsp;&nbsp; Supersedes: 01/03/25</span>'+
  '</div>'+
  '</body></html>';
  var blob=new Blob([h],{type:'text/html'});
  var url=URL.createObjectURL(blob);
  var a=document.createElement('a');
  a.href=url; a.target='_blank'; a.click();
  setTimeout(function(){URL.revokeObjectURL(url);},3000);
}



