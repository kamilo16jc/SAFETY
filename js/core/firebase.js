  import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
  import { getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, CACHE_SIZE_UNLIMITED, collection, addDoc, getDocs, getDocsFromCache, getDoc, setDoc, serverTimestamp, Timestamp, deleteDoc, query, orderBy, where, onSnapshot, deleteField, writeBatch, doc, connectFirestoreEmulator } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
  import { getAuth, onAuthStateChanged, signInWithCustomToken, signInAnonymously, signOut, connectAuthEmulator } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

  const firebaseConfig = {
    apiKey: "AIzaSyD2QOrY7TyeYCcHE14hXoQ3nCsC4nozL-8",
    authDomain: "caputo-cheese.firebaseapp.com",
    projectId: "caputo-cheese",
    storageBucket: "caputo-cheese.firebasestorage.app",
    messagingSenderId: "20561008857",
    appId: "1:20561008857:web:cc24df6e99c5d893af86c8"
  };

  const app  = initializeApp(firebaseConfig);

  // ===== CACHE EN EL EQUIPO =====
  // Sin esto, cada vez que alguien abria la app se volvia a descargar TODA la
  // ventana de dias: con 50 personas abriendo tres veces al dia eran ~180.000
  // lecturas diarias contra las 50.000 del plan gratuito. Con la cache en el
  // equipo, cada uno se trae solo lo que cambio desde la ultima vez, y lo que
  // ya tenia lo lee de su propio disco sin gastar lectura.
  //
  // persistentMultipleTabManager permite tener la app abierta en varias
  // pestanas a la vez sin pelearse por la cache.
  var db, persistente = false;
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
        cacheSizeBytes: CACHE_SIZE_UNLIMITED
      })
    });
    persistente = true;
  } catch(e) {
    // Navegador sin IndexedDB (o modo privado): se sigue sin cache
    console.warn('Sin cache local de Firestore:', e && e.message);
    db = getFirestore(app);
  }
  const auth = getAuth(app);
  // Pruebas en esta PC (servidor de diseño con ?emu): los emuladores de Firebase
  if(window.NEXORA_EMULATORS){
    try { connectAuthEmulator(auth, 'http://127.0.0.1:9099', {disableWarnings:true}); } catch(e){}
    try { connectFirestoreEmulator(db, '127.0.0.1', 8085); } catch(e){}
  }

  // ===== LA SESION (seguridad, 10 nov 2026) =====
  // Ya no hay sesion anonima (con ella cualquiera con la direccion de la app
  // leia y borraba todo). Firestore solo deja pasar a quien entro con su
  // usuario y contraseña: la revisa la funcion safetyLogin y da un pase
  // firmado con su numero de operador (js/core/auth.js). La sesion queda
  // guardada en el equipo: al volver a abrir la app los datos se sincronizan,
  // y se puede entrar sin señal.
  var _authOk = null;
  var authReady = new Promise(function(resolve){ _authOk = resolve; });
  window._nxClaims = null;
  onAuthStateChanged(auth, function(user){
    // la sesion anonima de antes: mientras se estrena el login nuevo sigue
    // sirviendo (reglas abiertas); despues ya no abre nada y se cierra
    if(user && user.isAnonymous){
      if(window.NX_TRANSICION){ _authOk(); return; }
      signOut(auth).catch(function(){}); return;
    }
    if(!user){ window._nxClaims = null; return; }
    user.getIdTokenResult().then(function(t){
      if(t && t.claims && t.claims.op){ window._nxClaims = t.claims; _authOk(); vigilarAcceso(t.claims.op); }
    }).catch(function(){});
  });
  // Despues de que safetyLogin acepto la contraseña
  window.nxSignInWithToken = function(token){
    return signInWithCustomToken(auth, token)
      .then(function(cred){ return cred.user.getIdTokenResult(true); })
      .then(function(t){
        window._nxClaims = t.claims;
        _authOk();
        vigilarUsuarios(!!t.claims.admin);
        vigilarAcceso(t.claims.op);
        return t.claims;
      });
  };
  // Estreno (js/core/auth.js, NX_TRANSICION): si el servidor de login no
  // responde se entra como antes, con sesion anonima
  window.nxSesionAnonima = function(){
    if(!window.NX_TRANSICION) return Promise.resolve();
    if(auth.currentUser) { _authOk(); return Promise.resolve(); }
    return signInAnonymously(auth).then(function(){ _authOk(); }).catch(function(e){ console.warn('anon', e && e.code); });
  };
  // El pase para las funciones (fotos)
  window.nxIdToken = function(){
    var u = auth.currentUser;
    return (u && !u.isAnonymous) ? u.getIdToken().catch(function(){ return ''; }) : Promise.resolve('');
  };

  // La lista de usuarios (con las contraseñas en hash) solo la recibe el
  // administrador, que es el unico que la puede leer y cambiar
  var _quitarUsuarios = null;
  function vigilarUsuarios(esAdmin){
    if(_quitarUsuarios){ try { _quitarUsuarios(); } catch(e){} _quitarUsuarios = null; }
    window._opsFull = false;
    if(!esAdmin) return;
    _quitarUsuarios = vivo(function(){ return onSnapshot(doc(db,'config','operators'), function(d){
      if(d.exists()){
        var list = d.data().list || [];
        if(list.length){
          var ldb = getDB(); ldb.operators = list; saveDB(ldb); window._opsFull = true;
          if(window.nxHuellaOps) window._opsHuella = window.nxHuellaOps(list);
        }
      }
    }, function(){ window._opsFull = false; }); });
  }
  // El acceso propio: si el administrador lo quita, este equipo lo sabe al
  // momento (los listeners ya abiertos no siempre se cortan solos)
  var _quitarAcceso = null;
  function vigilarAcceso(op){
    if(_quitarAcceso){ try { _quitarAcceso(); } catch(e){} _quitarAcceso = null; }
    if(!op) return;
    _quitarAcceso = vivo(function(){ return onSnapshot(doc(db, 'access', String(op)), function(d){
      if(d.metadata.fromCache) return;                 // lo del disco no cuenta: solo lo del servidor
      if(!d.exists() || d.data().active !== true){ if(window.nxSesionPerdida) window.nxSesionPerdida(); }
    }, function(e){
      if(e && e.code === 'permission-denied' && window.nxSesionPerdida) window.nxSesionPerdida();
    }); });
  }
  // Quitar la entrada de alguien al momento (panel de Admin): tiene que volver
  // a entrar con su contraseña, y entra con lo que el administrador cambio
  window.revokeAccess = async function(opId){
    try { await deleteDoc(doc(db, 'access', String(opId))); } catch(e){ console.warn('revoke', e && e.code); }
  };

  // ============================================================
  //  SINCRONIZACION: SOLO LO QUE CAMBIO (21 dic 2026)
  //  Antes cada equipo escuchaba completa la ventana de 30 dias y las
  //  colecciones chicas. Cada vez que se desconectaba mas de 30 minutos
  //  (pantalla apagada, compu dormida, telefono bloqueado) Firestore le
  //  cobraba TODO otra vez: ~1.874 lecturas. Un solo equipo abierto de noche
  //  gastaba ~38.000 al dia, y el 21 dic se acabo la cuota a las 8:40 pm.
  //  Ahora:
  //   - cada guardado lleva _upd (la hora del servidor) y el equipo escucha
  //     solo lo que cambio desde lo ultimo que vio: decenas de lecturas;
  //   - lo que ya tenia sale de la cache del propio equipo, que no cuesta;
  //   - una vez al dia se trae todo del servidor, por si algo se guardo sin
  //     _upd (una version vieja de la app, un script);
  //   - lo que se borra deja su marca en nxBorrados para los otros equipos;
  //   - con la app escondida o la pantalla apagada se apaga la
  //     sincronizacion, y al volver se pone al dia.
  // ============================================================
  // 30 dias en vivo. El historial anterior se pide cuando se busca
  // (loadHistory), asi que nada se pierde de vista.
  var WINDOW_DAYS = 30;
  // Fecha-solo (YYYY-MM-DD): así compara bien contra registros con fecha ISO
  // completa (weights/seals) y con fecha-solo (gmps/temps).
  function windowStartISO(){
    var d = new Date(); d.setDate(d.getDate() - WINDOW_DAYS);
    return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  }
  function daysAgoISO(n){ var d=new Date(); d.setDate(d.getDate()-n); return d.toISOString(); }

  var historyLoadedFrom = null;   // hasta donde atras esta cargado el historial
  var listenersUp = false;
  var BIG_COLS   = ['weights','seals','gmps','temps','metal','preop','analysis','raw','attendance','output','downtime'];  // por fecha (ventana)
  var SMALL_COLS = ['products','holds','capa','shifts','runs','suppliers','rawItems','grilling','orders','employees']; // coleccion completa
  // holds se reescribe completa en cada cambio (saveHoldsToFirebase, ids
  // nuevos): esa se sigue escuchando entera (son ~10). Las demas, por cambios.
  var CAMBIO_COLS = BIG_COLS.concat(SMALL_COLS.filter(function(c){ return c !== 'holds'; }));
  var BASE_MS    = 24*3600e3;   // todo del servidor: una vez al dia
  var MARGEN_MS  = 3*60e3;      // se repasan los ultimos 3 min (relojes, orden de llegada)
  var RENUEVA_MS = 60*60e3;     // cada hora se reabre la escucha (asi no crece)
  var PAUSA_MS   = 30e3;        // escondida 30 s: se apaga
  var SINC_KEY   = 'nxSinc';

  // Reconstruye una coleccion grande: la ventana en vivo + el historial ya
  // cargado (mas viejo que la ventana) + lo creado offline (sin _fbId).
  // Si la base quedo con copias de un mismo registro (lo que provocaba el
  // addDoc de antes), la pantalla muestra una sola.
  function dedupe(list){
    var seen = {}, out = [];
    for(var i=0;i<list.length;i++){
      var r = list[i];
      if(r && r.id != null){
        if(seen[r.id]) continue;
        seen[r.id] = 1;
      }
      out.push(r);
    }
    return out;
  }

  // Copias de un mismo registro en varios documentos (ver nxUnaPorRegistro en
  // js/core/data.js): {coleccion: {fbId que se ve: [las otras copias]}}. Se
  // guardan y se borran junto con el que se ve, asi un cambio no se esconde
  // y un registro borrado no vuelve a salir por su copia.
  var copiasDe = {};
  // sumar=true al traer historial: las copias viejas se suman a las de la ventana
  function unaPorRegistro(col, list, sumar){
    if(typeof window.nxUnaPorRegistro !== 'function') return dedupe(list);
    var u = window.nxUnaPorRegistro(list);
    copiasDe[col] = sumar ? Object.assign(copiasDe[col] || {}, u.copias) : u.copias;
    return u.lista;
  }

  // Coleccion pequena completa + lo creado offline.
  function replaceSmall(col, snap){
    var ldb = getDB();
    var remote = snap.docs.map(function(d){ var x=d.data(); x._fbId=d.id; return x; });
    var rids = {}; remote.forEach(function(x){ if(x && x.id!=null) rids[x.id]=1; });
    var keep = (ldb[col]||[]).filter(function(r){ return r && !r._fbId && !(r.id!=null && rids[r.id]); });
    ldb[col] = unaPorRegistro(col, remote.concat(keep));
    saveDB(ldb);
  }

  function onSyncOk(){ showSyncStatus('Synced'); setTimeout(hideSyncStatus, 1500); }
  function onSyncErr(e){
    if(e && e.code === 'permission-denied'){ if(window.nxSesionPerdida) window.nxSesionPerdida(); return; }
    showSyncStatus('Offline'); setTimeout(hideSyncStatus, 2500); if(e) console.error('Sync error:', e && e.code);
  }

  // ---- Lo que este equipo ya vio (se guarda en el equipo) ----
  //   base: cuando se trajo todo del servidor por ultima vez (reloj del equipo)
  //   mark: el _upd mas nuevo que llego (hora del servidor)
  //   act:  la fecha del ultimo movimiento del activity log
  function leerSinc(){ try { return JSON.parse(localStorage.getItem(SINC_KEY) || '{}') || {}; } catch(e){ return {}; } }
  var sinc = leerSinc();
  var sincT = null;
  function guardarSincYa(){
    if(sincT){ clearTimeout(sincT); sincT = null; }
    try { localStorage.setItem(SINC_KEY, JSON.stringify(sinc)); } catch(e){}
  }
  function guardarSinc(){ if(!sincT) sincT = setTimeout(guardarSincYa, 2000); }

  function updMs(v){
    if(!v) return 0;
    if(typeof v === 'number') return v;
    if(typeof v.toMillis === 'function') return v.toMillis();
    if(v.seconds != null) return v.seconds*1000 + Math.floor((v.nanoseconds||0)/1e6);
    return 0;
  }
  // El registro como lo usa la app: con su documento y _upd en milisegundos
  function datosDe(d){
    var x = d.data({serverTimestamps:'estimate'}) || {};
    x._fbId = d.id;
    if(x._upd != null) x._upd = updMs(x._upd);
    return x;
  }
  function notarMarca(d, x){
    if(d.metadata.hasPendingWrites || !(x._upd > (sinc.mark || 0))) return;
    sinc.mark = x._upd; guardarSinc();
  }
  function desdeMs(){ return sinc.mark ? sinc.mark - MARGEN_MS : Date.now() - BASE_MS; }

  // ---- Lo del servidor, con sus copias: {col: Map(fbId -> registro)} ----
  var rawDe = {};
  var borrados = {};      // {col: {fbId: _upd de su marca}}
  function borrado(col, fbId, upd){
    var t = borrados[col] && borrados[col][fbId];
    return t != null && (upd || 0) <= t;
  }
  function porFecha(a, b){
    var x = String(a.date||''), y = String(b.date||'');
    if(x !== y) return x < y ? -1 : 1;
    return a._fbId < b._fbId ? -1 : (a._fbId > b._fbId ? 1 : 0);
  }
  function porDoc(a, b){ return a._fbId < b._fbId ? -1 : (a._fbId > b._fbId ? 1 : 0); }

  // Rehace la coleccion de la app con lo del servidor + lo creado aqui sin
  // subir + (grandes) el historial anterior a la ventana. Es lo mismo que
  // hacian replaceBig/replaceSmall con la ventana completa.
  function rehacer(col){
    var m = rawDe[col]; if(!m) return;
    var ldb = getDB();
    var big = BIG_COLS.indexOf(col) >= 0;
    var ws = windowStartISO();
    var remote = [];
    m.forEach(function(x, id){
      if(borrado(col, id, x._upd)) return;
      if(big && !(String(x.date||'') >= ws)) return;
      remote.push(x);
    });
    remote.sort(big ? porFecha : porDoc);
    var rids = {}; remote.forEach(function(x){ if(x && x.id!=null) rids[x.id]=1; });
    var keep = [];
    (ldb[col]||[]).forEach(function(r){
      if(!r) return;
      if(r.id!=null && rids[r.id]) return;                  // ya viene del servidor
      if(!r._fbId){ keep.push(r); return; }                 // creado aqui, falta subir
      if(borrado(col, r._fbId, r._upd)) return;             // lo borraron en otro equipo
      if(big && String(r.date||'') < ws) keep.push(m.get(r._fbId) || r);   // historial, con su ultima version
    });
    ldb[col] = unaPorRegistro(col, remote.concat(keep));
    saveDB(ldb, col);
  }

  // ---- La base: lo que ya tiene el equipo (cache, gratis) o del servidor ----
  function consultaBase(col){
    return BIG_COLS.indexOf(col) >= 0
      ? query(collection(db,col), where('date','>=', windowStartISO()))
      : collection(db,col);
  }
  function cuantosLocal(col){
    var big = BIG_COLS.indexOf(col) >= 0, ws = windowStartISO();
    return (getDB()[col]||[]).filter(function(r){ return r && r._fbId && (!big || String(r.date||'') >= ws); }).length;
  }
  async function cargarBase(col, servidor){
    var q = consultaBase(col), snap = null, delServidor = false;
    if(!servidor){
      try { snap = await getDocsFromCache(q); } catch(e){ snap = null; }
      // la cache tiene que traer lo que ya se veia; si no, al servidor
      if(snap && snap.size < cuantosLocal(col) * 0.9) snap = null;
    }
    if(!snap){
      try { snap = await getDocs(q); delServidor = !snap.metadata.fromCache; }
      catch(e){ try { snap = await getDocsFromCache(q); } catch(e2){ snap = null; } }
    }
    var m = new Map(), max = 0;
    if(snap){
      snap.docs.forEach(function(d){
        var x = datosDe(d); m.set(d.id, x);
        if(!d.metadata.hasPendingWrites && x._upd > max) max = x._upd;
      });
    } else {
      // sin cache ni servidor: lo que ya tenia la app
      var big = BIG_COLS.indexOf(col) >= 0, ws = windowStartISO();
      (getDB()[col]||[]).forEach(function(r){ if(r && r._fbId && (!big || String(r.date||'') >= ws)) m.set(r._fbId, r); });
    }
    return {col: col, m: m, servidor: delServidor, max: max};
  }

  // ---- Las marcas de lo borrado (nxBorrados) ----
  function apuntarBorrado(t, pendiente){
    if(!t || !t.col || !t.fbId) return false;
    if(!borrados[t.col]) borrados[t.col] = {};
    var u = updMs(t._upd);
    if(pendiente) u = Number.MAX_SAFE_INTEGER;        // el propio: hasta que llegue la hora del servidor
    borrados[t.col][t.fbId] = u;
    var m = rawDe[t.col], x = m && m.get(t.fbId);
    if(x && (x._upd || 0) <= u){ m.delete(t.fbId); return true; }
    return false;
  }
  async function cargarBorrados(){
    try {
      var snap = await getDocsFromCache(collection(db, 'nxBorrados'));
      snap.docs.forEach(function(d){ apuntarBorrado(d.data({serverTimestamps:'estimate'}), d.metadata.hasPendingWrites); });
    } catch(e){}
  }
  // Borrar: la marca va primero; asi el que no estaba conectado tambien se entera
  function marcarBorrado(colName, fbId){
    if(!fbId) return;
    apuntarBorrado({col: colName, fbId: String(fbId)}, true);
    setDoc(doc(db, 'nxBorrados', colName + '~' + fbId), {col: colName, fbId: String(fbId), _upd: serverTimestamp()})
      .catch(function(e){ console.warn('delete mark', e && e.code); });
  }

  // ---- Escuchar solo lo cambiado ----
  function escucharCambios(col){
    var desde = desdeMs();
    return onSnapshot(query(collection(db,col), where('_upd','>=', Timestamp.fromMillis(desde))),
      function(snap){
        var m = rawDe[col]; if(!m) return;
        var cambio = false;
        snap.docChanges().forEach(function(ch){
          // 'removed' no es borrar: tambien sale mientras un guardado propio
          // espera la hora del servidor. Lo borrado llega por nxBorrados.
          if(ch.type === 'removed') return;
          var d = ch.doc, x = datosDe(d), antes = m.get(d.id);
          notarMarca(d, x);
          if(antes && antes._upd === x._upd && !d.metadata.hasPendingWrites) return;   // ya lo tenia
          m.set(d.id, x); cambio = true;
        });
        if(cambio) rehacer(col);
        onSyncOk(); flushSoon();
      }, onSyncErr);
  }
  function escucharBorrados(){
    return onSnapshot(query(collection(db,'nxBorrados'), where('_upd','>=', Timestamp.fromMillis(desdeMs()))),
      function(snap){
        var tocadas = {};
        snap.docChanges().forEach(function(ch){
          if(ch.type === 'removed') return;
          var d = ch.doc, t = d.data({serverTimestamps:'estimate'});
          if(apuntarBorrado(t, d.metadata.hasPendingWrites)) tocadas[t.col] = 1;
          else if(t && t.col) tocadas[t.col] = tocadas[t.col] || 0;
          if(!d.metadata.hasPendingWrites){ var u = updMs(t._upd); if(u > (sinc.mark || 0)){ sinc.mark = u; guardarSinc(); } }
        });
        // tambien lo que estaba en la app (historial) y no en lo del servidor
        Object.keys(tocadas).forEach(function(col){ if(rawDe[col]) rehacer(col); });
      }, function(){});
  }
  // Activity log: solo se agrega (no se cambia), asi que basta la fecha
  function escucharActividad(){
    var corte = daysAgoISO(2);
    var desde = sinc.act ? new Date(Date.parse(sinc.act) - 15*60e3).toISOString() : corte;
    if(!(desde >= corte)) desde = corte;
    return onSnapshot(query(collection(db,'activityLog'), where('date','>=', desde), orderBy('date','asc')),
      function(snap){
        var ch = snap.docChanges().filter(function(c){ return c.type !== 'removed'; });
        if(!ch.length) return;
        var ldb = getDB();
        var nuevos = ch.map(function(c){ return c.doc.data(); });
        var seen = {};
        ldb.activityLog = (ldb.activityLog||[]).concat(nuevos).filter(function(l){ if(!l || seen[l.id]) return false; seen[l.id]=true; return true; });
        var ahora = new Date().toISOString();
        nuevos.forEach(function(l){
          var f = String(l.date||''); if(f > ahora) f = ahora;     // un reloj adelantado no salta nada
          if(f > (sinc.act || '')) sinc.act = f;
        });
        guardarSinc();
        saveDB(ldb, 'activityLog');
      }, function(){});
  }
  // Documentos de config: uno por uno (1 lectura cada uno al volver)
  function escucharConfig(){
    var q = [];
    q.push(onSnapshot(doc(db,'config','areas'), function(d){
      if(d.exists()){ var list=d.data().list||[]; if(list.length){ var ldb=getDB(); ldb.areas=list; saveDB(ldb); } }
    }, function(){}));
    // Clientes y tests de laboratorio requeridos. Es info confidencial: vive
    // SOLO en Firestore (config/customers), nunca en el repo.
    q.push(onSnapshot(doc(db,'config','customers'), function(d){
      if(d.exists()){ var ldb=getDB(); ldb.customers=d.data(); saveDB(ldb); }
    }, function(){}));
    // Cabeceras de cada forma: columna -> etiqueta exacta del test. Es lo que
    // permite elegir la variante correcta (25g vs 125g) por producto.
    q.push(onSnapshot(doc(db,'config','labFormHeaders'), function(d){
      if(d.exists()){ var ldb=getDB(); ldb.labFormHeaders=d.data().forms||{}; saveDB(ldb); }
    }, function(){}));
    // Mapa test -> columna de cada forma del laboratorio (documento pequeño)
    q.push(onSnapshot(doc(db,'config','labTestMap'), function(d){
      if(d.exists()){ var ldb=getDB(); ldb.labTestMap=d.data(); saveDB(ldb); }
    }, function(){}));
    // Contadores de sample por cliente (se comparten y se resetean cada semana)
    q.push(onSnapshot(doc(db,'config','labCounters'), function(d){
      if(d.exists()){ var ldb=getDB(); ldb.labCounters=d.data().counters||{}; saveDB(ldb); }
    }, function(){}));
    // Horas de los turnos para los avisos (las pone el administrador)
    q.push(onSnapshot(doc(db,'config','reminders'), function(d){
      if(d.exists()){ var ldb=getDB(); ldb.reminders=d.data(); saveDB(ldb); }
    }, function(){}));
    q.push(onSnapshot(doc(db,'config','roles'), function(d){
      if(d.exists()){ var l=d.data().list||[]; if(l.length){ var rdb=getDB(); rdb.roles=l; saveDB(rdb,'roles'); } }
    }, function(){}));
    return function(){ q.forEach(function(f){ try { f(); } catch(e){} }); };
  }

  // ---- Encender / apagar ----
  var syncQuitar = [], renuevaT = null, generacion = 0, rawListo = false, pausada = false;
  var ultimaBase = {servidor: 0, total: 0, at: 0};   // pruebas: de donde salio la ultima base
  function cerrarSync(){
    syncQuitar.forEach(function(f){ try { f(); } catch(e){} });
    syncQuitar = [];
    if(renuevaT){ clearTimeout(renuevaT); renuevaT = null; }
  }
  function abrirSync(){
    cerrarSync();
    CAMBIO_COLS.forEach(function(col){ syncQuitar.push(escucharCambios(col)); });
    syncQuitar.push(escucharBorrados());
    syncQuitar.push(onSnapshot(collection(db,'holds'),
      function(snap){ replaceSmall('holds', snap); onSyncOk(); flushSoon(); }, onSyncErr));
    syncQuitar.push(escucharConfig());
    syncQuitar.push(escucharActividad());
    renuevaT = setTimeout(function(){ renuevaT = null; if(!pausada) arrancar(); }, RENUEVA_MS);
  }
  async function arrancar(){
    var gen = ++generacion;
    var ahora = Date.now();
    var todo = !sinc.base || ahora - sinc.base > BASE_MS || !sinc.mark || (!persistente && !rawListo);
    if(todo || !rawListo){
      if(!rawListo) showSyncStatus('Syncing...');
      var rs = await Promise.all(CAMBIO_COLS.map(function(col){ return cargarBase(col, todo); }));
      if(gen !== generacion) return;          // se apago mientras cargaba
      var todosServidor = true, max = 0;
      ultimaBase = {servidor: rs.filter(function(r){ return r.servidor; }).length, total: rs.length, at: ahora};
      rs.forEach(function(r){
        rawDe[r.col] = r.m;
        if(!r.servidor) todosServidor = false;
        if(r.max > max) max = r.max;
      });
      await cargarBorrados();
      if(gen !== generacion) return;
      rs.forEach(function(r){ rehacer(r.col); });
      // La marca solo avanza con todo fresco del servidor: si una coleccion
      // salio de la cache, tiene que recibir lo cambiado desde la marca vieja
      if(todo && todosServidor){
        sinc.base = ahora;
        sinc.mark = Math.max(sinc.mark || 0, max) || (ahora - BASE_MS);
      }
      guardarSincYa();
      rawListo = true;
      onSyncOk(); flushSoon();
    }
    if(gen !== generacion || pausada) return;
    abrirSync();
  }

  // Lo que se escucha fuera de la sincronizacion (acceso, usuarios, lector,
  // formas del lab, fichas COA) tambien se apaga con la app escondida.
  var vivos = [];
  function vivo(hacer){
    var v = {hacer: hacer, quitar: pausada ? null : hacer()};
    vivos.push(v);
    return function(){
      var i = vivos.indexOf(v); if(i >= 0) vivos.splice(i, 1);
      if(v.quitar){ try { v.quitar(); } catch(e){} v.quitar = null; }
    };
  }
  function pausar(){
    if(pausada) return;
    pausada = true; generacion++;
    cerrarSync();
    vivos.forEach(function(v){ if(v.quitar){ try { v.quitar(); } catch(e){} v.quitar = null; } });
    guardarSincYa();
  }
  function reanudar(){
    if(!pausada) return;
    pausada = false;
    vivos.forEach(function(v){ if(!v.quitar) v.quitar = v.hacer(); });
    if(listenersUp) arrancar();
    flushPending();
  }
  // Pantalla apagada, app minimizada o telefono bloqueado = escondida
  var pausaT = null;
  function alEsconder(){ if(pausaT) clearTimeout(pausaT); pausaT = setTimeout(function(){ pausaT = null; pausar(); }, PAUSA_MS); }
  document.addEventListener('visibilitychange', function(){
    if(document.visibilityState === 'hidden') alEsconder();
    else { if(pausaT){ clearTimeout(pausaT); pausaT = null; } reanudar(); }
  });
  document.addEventListener('freeze', pausar);          // el navegador congela la pestana
  document.addEventListener('resume', function(){ if(document.visibilityState === 'visible') reanudar(); });
  window.addEventListener('pagehide', guardarSincYa);
  if(document.visibilityState === 'hidden') alEsconder();
  // Para los avisos de la app (js/core/avisos.js): con la sincronizacion
  // apagada los datos del equipo pueden estar atrasados
  window.nxSincPausada = function(){ return pausada; };
  // Pruebas: estado de la sincronizacion
  window.nxSincEstado = function(){ return {pausada: pausada, rawListo: rawListo, base: sinc.base || 0, mark: sinc.mark || 0, act: sinc.act || '', escuchas: syncQuitar.length, vivos: vivos.length,
    vivosEncendidos: vivos.filter(function(v){ return !!v.quitar; }).length, ultimaBase: ultimaBase}; };

  function setupRealtime(){
    if(listenersUp) return;
    listenersUp = true;
    historyLoadedFrom = windowStartISO();
    if(!pausada) arrancar();
  }

  // ---- Carga bajo demanda del historial anterior a la ventana ----
  window.loadHistory = async function(fromISO, cb){
    try {
      if(!fromISO) fromISO = '1970-01-01';
      var upper = historyLoadedFrom || windowStartISO();
      if(fromISO >= upper){ if(cb) cb(); return; }   // ya esta cargado
      showSyncStatus('Loading history...');
      var ldb = getDB();
      for(var i=0;i<BIG_COLS.length;i++){
        var col = BIG_COLS[i];
        var snap = await getDocs(query(collection(db,col),
          where('date','>=', fromISO), where('date','<', upper), orderBy('date','asc')));
        var have = {}; (ldb[col]||[]).forEach(function(r){ if(r._fbId) have[r._fbId]=true; });
        var add = snap.docs.map(function(d){ var x=d.data(); x._fbId=d.id; return x; })
                      .filter(function(x){ return !have[x._fbId]; });
        ldb[col] = unaPorRegistro(col, (ldb[col]||[]).concat(add), true);
      }
      historyLoadedFrom = fromISO;
      if(fromISO <= '1970-01-02') window._historyFull = true;
      saveDB(ldb);
      hideSyncStatus();
    } catch(e){ console.error('Load history error:', e); }
    if(cb) cb();
  };
  window.isHistoryFull = function(){ return !!window._historyFull; };
  // Fuerza la subida de lo pendiente (p.ej. tras copiar un schedule completo)
  window.flushPendingNow = function(){ try { flushPending(); } catch(e){} };

  // ---- FLUSH: sube a Firestore los registros creados offline (sin _fbId) ----
  var flushing = false, flushTimer = null;
  function flushSoon(){ if(flushTimer) return; flushTimer = setTimeout(function(){ flushTimer=null; flushPending(); }, 1500); }
  async function flushPending(){
    if(flushing) return;
    flushing = true;
    try {
      var localDb = getDB();
      var cols = ['weights','seals','gmps','temps','metal','preop','capa','shifts','products','runs','analysis','orders',
                  'employees','attendance','output','downtime'];
      var uploaded = {};   // {col: {recId: fbId}}
      for(var ci=0; ci<cols.length; ci++){
        var arr = localDb[cols[ci]] || [];
        for(var i=0; i<arr.length; i++){
          var rec = arr[i];
          if(rec && !rec._fbId){
            try {
              var payload = Object.assign({}, rec); delete payload._fbId;
              payload._upd = serverTimestamp();
              var fid = docIdFor(rec);
              await setDoc(doc(db, cols[ci], fid), payload);
              if(!uploaded[cols[ci]]) uploaded[cols[ci]] = {};
              uploaded[cols[ci]][rec.id] = fid;
            } catch(e){ /* sigue offline: se reintenta, y reescribe el mismo doc */ }
          }
        }
      }
      // Holds: reescritura completa si alguno quedó sin subir
      var holds = localDb.holds || [];
      if(holds.some(function(h){ return h && !h._fbId; }) && window.saveHoldsToFirebase){
        try { await window.saveHoldsToFirebase(holds); } catch(e){}
      }
      // Relee fresco (los listeners pueden haber cambiado otras colecciones) y
      // solo marca los _fbId de lo que se subió.
      if(Object.keys(uploaded).length){
        var fresh = getDB();
        Object.keys(uploaded).forEach(function(col){
          (fresh[col]||[]).forEach(function(r){
            if(r && !r._fbId && uploaded[col][r.id]) r._fbId = uploaded[col][r.id];
          });
        });
        saveDB(fresh);
      }
    } finally { flushing = false; }
  }

  // ---- SAVE to Firestore ----
  // El documento se llama como el registro. Antes se usaba addDoc, que crea
  // uno NUEVO en cada intento: si la confirmacion no llegaba (sin senal, o con
  // la cuota de lecturas agotada) el reintento volvia a subir lo mismo, y un
  // registro acababa repetido decenas de veces. Con un id propio, reintentar
  // reescribe el mismo documento y no duplica nunca.
  function docIdFor(record){
    if(record && record.id != null){
      // La huella del equipo que sube va en el nombre del documento: aunque
      // dos equipos sacaran el mismo numero, escriben documentos distintos y
      // ninguno pisa al otro. Reintentar desde el mismo equipo reescribe el
      // suyo, que es lo que evita los duplicados.
      var dev = (typeof deviceSalt === 'function') ? deviceSalt() : 0;
      return String(record.id) + '-' + dev;
    }
    return 'r'+Date.now()+Math.random().toString(36).slice(2,8);
  }
  // Marca el _fbId EN EL REGISTRO QUE SE SUBIO. Antes se lo ponia al ultimo
  // del arreglo, que despues de una sincronizacion podia ser otro.
  function stampFbId(colName, recId, fbId){
    var ldb = getDB();
    var hit = false;
    (ldb[colName]||[]).forEach(function(r){
      if(r && r.id===recId && !r._fbId){ r._fbId = fbId; hit = true; }
    });
    if(hit) saveDB(ldb);
  }

  // Un registro que ya esta en Firestore se guarda EN SU documento, lo cambie
  // el equipo que lo cambie. Antes cada equipo escribia el suyo (id-huella) y
  // los resultados escritos en otra PC quedaban en una copia escondida (1 dic
  // 2026). Solo se usa el _fbId si es de ESTE registro (empieza con su id):
  // una copia con otro id que arrastrara el _fbId del original no lo pisa.
  function suDocumento(record){
    if(record && record._fbId && record.id != null &&
       String(record._fbId).indexOf(String(record.id) + '-') === 0) return String(record._fbId);
    return docIdFor(record);
  }
  // Las copias que quedaron de antes reciben lo mismo: asi todas dicen igual
  function escribirCopias(colName, fid, payload){
    var otras = (copiasDe[colName] || {})[fid] || [];
    otras.forEach(function(o){
      setDoc(doc(db, colName, o), payload).catch(function(e){ console.warn('copy save', e && e.code); });
    });
  }

  window.saveToFirebase = async function(colName, record) {
    var fid = suDocumento(record);
    try {
      var payload = Object.assign({}, record);
      delete payload._fbId;
      payload._upd = serverTimestamp();     // la hora del servidor: los otros equipos bajan solo lo cambiado
      escribirCopias(colName, fid, payload);
      await setDoc(doc(db, colName, fid), payload);
      stampFbId(colName, record.id, fid);
    } catch(e) {
      // sin permiso: le quitaron la entrada; el registro se queda en el equipo
      if(e && e.code === 'permission-denied' && window.nxSesionPerdida) window.nxSesionPerdida();
      console.error('Firebase save error:', e);
    }
  };

  // ---- OVERWRITE an existing doc in place (corrección sin duplicar) ----
  window.saveToFirebaseAt = async function(colName, fbId, record) {
    try {
      var payload = Object.assign({}, record);
      delete payload._fbId;
      payload._upd = serverTimestamp();
      escribirCopias(colName, fbId, payload);
      await setDoc(doc(db, colName, fbId), payload);
    } catch(e) {
      console.error('Firebase overwrite error:', e);
    }
  };

  // ---- LIMPIEZA: junta las copias de un mismo registro en una sola ----
  // Se queda la que se toco al ultimo, CON lo que traian las otras (lo mismo
  // que muestra la app, nxUnaPorRegistro), y despues se borran las otras.
  // Antes se quedaba la primera, que podia ser la que no tenia los resultados.
  window.dedupeCollection = async function(colName){
    try {
      var snap = await getDocs(collection(db, colName));
      var byId = {};
      snap.docs.forEach(function(d){
        var x = d.data() || {};
        if(x.id == null) return;
        x._fbId = d.id;
        (byId[x.id] = byId[x.id] || []).push(x);
      });
      var removed = 0, groups = 0;
      var keys = Object.keys(byId);
      for(var k=0;k<keys.length;k++){
        var grupo = byId[keys[k]];
        if(grupo.length < 2) continue;
        groups++;
        var u = window.nxUnaPorRegistro(grupo);
        var junta = u.lista[0], keep = junta._fbId;
        var payload = Object.assign({}, junta); delete payload._fbId;
        payload._upd = serverTimestamp();
        await setDoc(doc(db, colName, keep), payload);
        for(var i=0;i<grupo.length;i++){
          if(grupo[i]._fbId === keep) continue;
          marcarBorrado(colName, grupo[i]._fbId);
          try { await deleteDoc(doc(db, colName, grupo[i]._fbId)); removed++; } catch(e){}
        }
      }
      return {collection: colName, duplicated: groups, removed: removed};
    } catch(e){ return {collection: colName, error: String(e)}; }
  };

  // ---- DELETE a single doc ----
  // Con sus copias: si quedara una, el registro borrado volveria a salir
  window.deleteFromFirebase = async function(colName, fbId) {
    var otras = (copiasDe[colName] || {})[fbId] || [];
    // la marca para los equipos que no estan conectados ahora (21 dic 2026)
    marcarBorrado(colName, fbId);
    otras.forEach(function(o){
      marcarBorrado(colName, o);
      deleteDoc(doc(db, colName, o)).catch(function(e){ console.warn('copy delete', e && e.code); });
    });
    if(copiasDe[colName]) delete copiasDe[colName][fbId];
    try {
      await deleteDoc(doc(db, colName, fbId));
    } catch(e) {
      console.error('Firebase delete error:', e);
    }
  };

  // ---- SAVE ALL HOLDS to Firestore (overwrite entire collection) ----
  window.saveHoldsToFirebase = async function(holds) {
    try {
      // Delete all existing hold docs then rewrite
      var snap = await getDocs(collection(db,'holds'));
      var batch = writeBatch(db);
      snap.docs.forEach(function(d){ batch.delete(d.ref); });
      holds.forEach(function(h){
        var ref = doc(collection(db,'holds'));
        batch.set(ref, h);
      });
      await batch.commit();
    } catch(e) {
      console.error('Save holds error:', e);
    }
  };

  // ---- SAVE ACTIVITY LOG to Firestore ----
  window.saveActivityToFirebase = async function(entry) {
    try {
      await addDoc(collection(db,'activityLog'), entry);
    } catch(e) {
      console.error('Save activity error:', e);
    }
  };

  // ---- LOAD ACTIVITY LOG (N days back) ----
  window._fbLoadActivity = async function(days, callback) {
    try {
      var cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - days);
      var aSnap = await getDocs(query(
        collection(db,'activityLog'),
        orderBy('date','asc'),
        where('date','>=', cutoff.toISOString())
      ));
      var localDb = getDB();
      if(!aSnap.empty) localDb.activityLog = aSnap.docs.map(function(d){ return d.data(); });
      saveDB(localDb);
    } catch(e) { console.error('Load activity error:', e); }
    if(callback) callback();
  };

  // ---- LOAD ACTIVITY LOG for specific date range ----
  window._fbLoadActivityRange = async function(start, end, callback) {
    try {
      var aSnap = await getDocs(query(
        collection(db,'activityLog'),
        orderBy('date','asc'),
        where('date','>=', start.toISOString()),
        where('date','<=', end.toISOString())
      ));
      var localDb = getDB();
      // Merge with existing logs (don't overwrite)
      var existing = localDb.activityLog || [];
      var newLogs   = aSnap.docs.map(function(d){ return d.data(); });
      // Combine and deduplicate by id
      var merged = existing.concat(newLogs);
      var seen   = {};
      localDb.activityLog = merged.filter(function(l){
        if(seen[l.id]) return false;
        seen[l.id] = true; return true;
      });
      saveDB(localDb);
    } catch(e) { console.error('Load activity range error:', e); }
    if(callback) callback();
  };

  // ---- SAVE AREAS to Firestore ----
  window.saveAreasToFirebase = async function(list) {
    try {
      await setDoc(doc(db,'config','areas'), {list: list, updatedAt: new Date().toISOString()});
    } catch(e) {
      console.error('Save areas error:', e);
    }
  };

  // ---- LOAD una plantilla del laboratorio (bajo demanda: pesan ~300KB) ----
  window.loadLabTemplate = async function(name, cb) {
    try {
      var snap = await getDoc(doc(db,'labTemplates',name));
      cb(snap.exists() ? snap.data() : null);
    } catch(e) {
      console.error('Load lab template error:', e);
      cb(null);
    }
  };

  // ---- SAVE LAB SAMPLE COUNTERS to Firestore ----
  // Alta o cambio de un cliente. La lista es CONFIDENCIAL: vive solo en
  // Firestore (config/customers), nunca en el repo.
  window.saveCustomersToFirebase = async function(data) {
    try {
      await setDoc(doc(db,'config','customers'),
        Object.assign({}, data, {updatedAt: new Date().toISOString()}));
      return true;
    } catch(e){ console.warn('customers save failed', e); return false; }
  };

  window.saveLabCountersToFirebase = async function(counters) {
    try {
      await setDoc(doc(db,'config','labCounters'), {counters: counters, updatedAt: new Date().toISOString()});
    } catch(e) {
      console.error('Save lab counters error:', e);
    }
  };

  // ---- SAVE ROLES to Firestore ----
  // Los roles los hace el administrador y los ve todo el mundo: van en su
  // propio documento, como los usuarios.
  window.saveRolesToFirebase = async function(list) {
    try {
      await setDoc(doc(db,'config','roles'), {list: list, updatedAt: new Date().toISOString()});
    } catch(e) {
      console.error('Save roles error:', e);
    }
  };

  // ---- AVISOS EN EL TELEFONO (js/core/avisos.js) ----
  // Las horas de los turnos (de todos) y cada telefono anotado: su suscripcion
  // push, de que turno es y que avisos quiere. Lo lee la funcion safetyReminders.
  window.nxGuardarAvisosCfg = async function(cfg) {
    try { await setDoc(doc(db,'config','reminders'), Object.assign({}, cfg, {updatedAt: new Date().toISOString()})); }
    catch(e) { console.error('Save reminders error:', e); }
  };
  window.nxGuardarPushSub = async function(id, data) {
    try { await setDoc(doc(db,'pushSubs',id), data); }
    catch(e) { console.error('Save push sub error:', e); }
  };
  window.nxBorrarPushSub = async function(id) {
    try { await deleteDoc(doc(db,'pushSubs',id)); } catch(e) {}
  };

  // ---- SAVE OPERATORS to Firestore ----
  window.saveOperatorsToFirebase = async function(ops) {
    try {
      await setDoc(doc(db,'config','operators'), {list: ops, updatedAt: new Date().toISOString()});
    } catch(e) {
      console.error('Save operators error:', e);
    }
  };

  // ---- EL CELULAR COMO LECTOR: reader/{usuario} (js/modules/phone-reader.js) ----
  // El celular escribe lo que lee; la PC del mismo usuario lo escucha.
  window.readerWrite = async function(key, campos){
    await authReady;
    await setDoc(doc(db, 'reader', String(key)), campos, {merge: true});
  };
  window.readerWatch = function(key, cb){
    var quitar = null, vivo = true;
    authReady.then(function(){
      if(!vivo) return;
      quitar = vivo(function(){ return onSnapshot(doc(db, 'reader', String(key)),
        function(d){ cb(d.exists() ? d.data() : {}); },
        function(e){ console.error('Reader sync error:', e && e.code); }); });
    });
    return function(){ vivo = false; if(quitar) quitar(); };
  };

  // ---- BITACORA DE LAS FORMAS DEL LAB: labSubmissions (js/modules/lab-send.js) ----
  // La escribe SOLO el servidor (safetyLabForm); aqui solo se escucha, por dia
  // (desde, hasta: AAAA-MM-DD). No se guarda en el telefono.
  window.labSubsWatch = function(desde, hasta, cb){
    var quitar = null, vivo = true;
    authReady.then(function(){
      if(!vivo) return;
      quitar = vivo(function(){ return onSnapshot(query(collection(db, 'labSubmissions'),
          where('day', '>=', String(desde)), where('day', '<=', String(hasta)), orderBy('day', 'asc')),
        function(s){ cb(s.docs.map(function(d){ var x = d.data(); x.id = d.id; return x; })); },
        function(e){ console.error('Lab submissions sync error:', e && e.code); cb(null, e); }); });
    });
    return function(){ vivo = false; if(quitar) quitar(); };
  };

  // ---- FICHAS COA (cliente + producto): coaFichas (js/modules/fichas.js) ----
  // Lo que lleva el COA de cada cliente para cada producto. Es CONFIDENCIAL y
  // pesa (~800 fichas): vive solo en Firestore y en memoria, nunca en el
  // localStorage del telefono. Se escucha desde que se abre una pantalla de COA.
  window.coaFichasWatch = function(cb){
    var quitar = null, vivo = true;
    authReady.then(function(){
      if(!vivo) return;
      quitar = vivo(function(){ return onSnapshot(collection(db, 'coaFichas'),
        function(s){ cb(s.docs.map(function(d){ var x = d.data(); x.id = d.id; return x; })); },
        function(e){ console.error('COA formats sync error:', e && e.code); cb(null, e); }); });
    });
    return function(){ vivo = false; if(quitar) quitar(); };
  };
  window.coaFichaSave = async function(id, data){
    var payload = Object.assign({}, data); delete payload.id;
    await setDoc(doc(db, 'coaFichas', String(id)), payload);
    return true;
  };
  // Importacion: de 400 en 400 (el limite de un lote es 500)
  window.coaFichasPut = async function(lista){
    for(var i = 0; i < lista.length; i += 400){
      var b = writeBatch(db);
      lista.slice(i, i + 400).forEach(function(x){
        var p = Object.assign({}, x); delete p.id;
        b.set(doc(db, 'coaFichas', String(x.id)), p);
      });
      await b.commit();
    }
    return lista.length;
  };

  // Arranca la sincronizacion cuando la sesion este lista (ver arriba:
  // solo lo cambiado, y apagada con la app escondida).
  authReady.then(function(){
    setupRealtime();
  });
  window.addEventListener('online', function(){ flushPending(); });
