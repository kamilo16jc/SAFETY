// ===== SERVICE WORKER — NEXORA Quality Control =====
// Precachea la app completa para que abra y funcione sin señal. Las librerías
// de CDN y las fuentes se cachean en tiempo de ejecución. Las llamadas a
// Firestore/Auth NUNCA se cachean: siempre van a la red y fallan solas
// cuando no hay conexión (la app trabaja sobre localStorage).
// LA VERSION es la fecha de la publicacion: año.mes.dia (26.11.17), y si hay
// otra el mismo dia 26.11.17.1, 26.11.17.2... (pedido del usuario, 17 nov
// 2026). Al publicar se cambia SOLO esta linea. Las de antes eran vN.
const VERSION = '26.12.29.1';
const CACHE = 'nexora-qc-' + VERSION;
// Archivos de CDN con la version en la direccion (el lector de LOT: ~6-9 MB).
// Nunca cambian, asi que viven aparte y NO se borran en cada publicacion: si
// no, cada telefono los volveria a bajar despues de cada actualizacion.
const CACHE_CDN = 'nexora-cdn-1';
function inmutable(url){ return url.hostname === 'cdn.jsdelivr.net' && /@\d/.test(url.pathname); }

const SHELL = [
  './',
  './index.html',
  './css/styles.css','./css/nexora-ui.css','./css/login-corp.css',
  './js/core/nexora-ui.js','./js/modules/nexora-insights.js',
  './apple-touch-icon.png','./manifest.webmanifest',
  './assets/nexora-icon-192.png','./assets/nexora-icon-512.png',
  './assets/caputo.svg',
  './assets/caputo-dark.svg',
  './js/main.js',
  './js/core/modules.js','./js/core/data.js','./js/core/icons.js','./js/core/nav.js','./js/core/ribbon.js','./js/core/sidenav.js','./js/core/utils.js',
  './js/core/auth.js','./js/core/login-ui.js','./js/core/avisos.js','./functions/avisos-reglas.js','./js/modules/agente-fuentes.js','./js/modules/agente-entender.js','./js/modules/agente.js','./js/core/theme.js','./js/core/sound.js','./js/core/pwa.js',
  './js/core/dup-guard.js','./js/core/firebase.js','./js/core/mobile.js',
  './js/modules/weight.js','./js/modules/lot-ocr.js','./js/modules/label-read.js','./js/modules/phone-reader.js','./js/core/lot.js','./js/modules/weight-photo.js','./js/modules/photo-markup.js','./js/modules/capa-photos.js','./js/modules/seal.js','./js/modules/kpi.js','./js/modules/dash-charts.js','./js/modules/dashboard.js','./js/modules/ops-dash.js',
  './js/modules/admin.js','./js/modules/holds.js',
  './js/modules/check-timer.js','./js/modules/search.js','./js/modules/activity.js',
  './js/modules/hold-notify.js','./js/modules/metal.js','./js/modules/preop.js','./js/integrations/preop-pdf.js','./js/modules/products.js',
  './js/modules/customers.js',
  './js/modules/catalog.js','./js/modules/scanner.js','./js/modules/production.js','./js/modules/orders.js','./js/modules/ops-common.js','./js/modules/ops-attendance.js','./js/modules/ops-output.js','./js/modules/ops-downtime.js','./js/modules/ops-reports.js','./js/modules/samplelist.js','./js/modules/lab.js','./js/modules/analysis.js','./js/modules/yeast.js','./js/modules/lab-tests.js','./js/modules/lab-form.js','./js/modules/coa.js','./js/modules/coa-log.js','./js/modules/stock.js','./js/modules/fichas.js','./js/modules/labels.js',
  './js/modules/lab-send.js','./js/modules/raw.js','./js/modules/renumber.js','./js/modules/grilling.js','./js/integrations/grilling-pdf.js','./js/export/xlsx-write.js','./js/modules/capa.js','./js/modules/shift.js',
  './js/export/pdf-reports.js','./js/export/excel.js','./js/export/dash-pdf.js',
  './js/export/capa-pdf.js','./js/export/shift-pdf.js',
  './js/integrations/word-fill.js','./js/integrations/pdf-forms.js','./js/integrations/gmp-pdf.js','./js/integrations/weight-pdf.js',
  './js/integrations/coa-fill.js',
  './assets/coa_form_template.xlsx',
  './assets/coa_view.html','./js/integrations/metal-pdf.js',
  './js/vendor/jszip.min.js','./js/vendor/zxing.min.js'
];

// Hosts que jamás se cachean (API en vivo de Firebase)
const NEVER_CACHE = [
  'firestore.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firebaseinstallations.googleapis.com'
];

self.addEventListener('install', function(e){
  // Cada archivo que baja se le avisa a la app abierta: es la barra de
  // "Updating to …" (js/core/pwa.js, nxUpProgreso). Progreso de verdad.
  var hechos = 0, total = SHELL.length;
  var avisar = function(){
    return self.clients.matchAll({type:'window', includeUncontrolled:true}).then(function(cs){
      cs.forEach(function(c){ c.postMessage({type:'nx-sw-progress', version:VERSION, done:hechos, total:total}); });
    }).catch(function(){});
  };
  e.waitUntil(
    avisar().then(function(){ return caches.open(CACHE); }).then(function(c){
      // addAll falla si un archivo falta; se cachea uno por uno para no romper
      // la instalación. Y cada uno se pide con cache:'reload': sin eso el
      // navegador entrega su propia copia HTTP —que en GitHub Pages dura diez
      // minutos— y la versión nueva se instalaría guardando los archivos
      // viejos. Esa era la razón de que una publicación no se viera.
      return Promise.all(SHELL.map(function(url){
        return c.add(new Request(url, {cache:'reload'}))
                .catch(function(){ return c.add(url).catch(function(){}); })
                .then(function(){ hechos++; return avisar(); });
      }));
    }).then(function(){ return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function(e){
  e.waitUntil(
    caches.keys().then(function(keys){
      // Solo las copias VIEJAS de SAFETY: EnviroTrack vive en el mismo sitio (kamilo16jc.github.io)
      // y comparte este almacenamiento; antes se borraban también las suyas.
      return Promise.all(keys.filter(function(k){ return k.indexOf('nexora-qc-')===0 && k!==CACHE; })
                             .map(function(k){ return caches.delete(k); }));
    }).then(function(){ return self.clients.claim(); })
  );
});

// ===== AVISOS EN EL TELEFONO (js/core/avisos.js, functions/index.js) =====
// El servidor manda {k, title, body, tag, screen, mod}. Lo que ya sono (la app
// abierta lo apunta en la misma cache) se reemplaza en silencio: el telefono
// exige mostrar algo por cada push, pero no tiene por que volver a sonar.
var CACHE_AVISOS = 'nx-avisos';
function avisoUrl(k){ return './nxa/' + encodeURIComponent(k); }
self.addEventListener('push', function(e){
  var a = {};
  try{ a = e.data ? e.data.json() : {}; }catch(x){ a = {title:'NEXORA', body: e.data ? e.data.text() : ''}; }
  e.waitUntil(caches.open(CACHE_AVISOS).then(function(c){
    return (a.k ? c.match(avisoUrl(a.k)) : Promise.resolve(null)).then(function(visto){
      return self.registration.showNotification(a.title || 'NEXORA', {
        body: a.body || '', tag: a.tag || 'nx', renotify: !visto, silent: !!visto,
        icon: './assets/nexora-icon-192.png', vibrate: [200, 100, 200],
        data: {k: a.k || '', screen: a.screen || '', mod: a.mod || ''}
      }).then(function(){ if(a.k && !visto) return c.put(avisoUrl(a.k), new Response(String(Date.now()))); });
    });
  }).catch(function(){ return self.registration.showNotification(a.title || 'NEXORA', {body: a.body || ''}); }));
});
self.addEventListener('notificationclick', function(e){
  e.notification.close();
  var d = e.notification.data || {};
  var url = new URL('./', self.registration.scope);
  if(d.screen){ url.searchParams.set('go', d.screen); if(d.mod) url.searchParams.set('mod', d.mod); }
  e.waitUntil(self.clients.matchAll({type:'window', includeUncontrolled:true}).then(function(cs){
    var c = cs[0];
    if(c){
      if(d.screen) c.postMessage({type:'nx-go', screen:d.screen, mod:d.mod});
      return c.focus ? c.focus() : null;
    }
    return self.clients.openWindow(url.href);
  }));
});

self.addEventListener('fetch', function(e){
  var req = e.request;
  if(req.method !== 'GET') return;                       // solo GET

  var url = new URL(req.url);
  if(NEVER_CACHE.indexOf(url.hostname) > -1) return;     // Firebase API: siempre a la red

  // CDN con version: de la cache si ya esta, sin volver a pedirlo
  if(inmutable(url)){
    e.respondWith(caches.open(CACHE_CDN).then(function(c){
      return c.match(req).then(function(hit){
        return hit || fetch(req).then(function(res){
          if(res && (res.ok || res.type === 'opaque')) c.put(req, res.clone());
          return res;
        });
      });
    }));
    return;
  }

  // Navegación (abrir la app): red primero, y si no hay señal, el shell cacheado
  if(req.mode === 'navigate'){
    e.respondWith(
      fetch(req).catch(function(){ return caches.match('./index.html'); })
    );
    return;
  }

  // Todo lo demás (JS, CSS, librerías de CDN, fuentes): cache primero, y en
  // segundo plano se refresca desde la red (stale-while-revalidate).
  e.respondWith(
    caches.match(req).then(function(hit){
      var net = fetch(req).then(function(res){
        if(res && (res.ok || res.type === 'opaque')){
          var copy = res.clone();
          caches.open(CACHE).then(function(c){ c.put(req, copy); });
        }
        return res;
      }).catch(function(){ return hit; });
      return hit || net;
    })
  );
});
