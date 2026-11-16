// Service Worker do Shadowbox (cache offline do app).
//
// IMPORTANTE: a cada mudança do app (index.html, ícone, manifesto), incremente CACHE
// (ex.: 'shadowbox-v2'). Sem isso, os óculos continuam servindo a versão antiga do cache.
//
// Limites da doc da Meta: a primeira visita precisa de rede; um worker novo pode só
// assumir a página no próximo carregamento; o cache é ajuda de performance, não cópia única.

var CACHE = 'shadowbox-v1';

// Só o que o app precisa para abrir. O manifesto e o ícone em .well-known/ NÃO entram aqui:
// o óculos os busca direto, e se o Pages não servir essa pasta, o precache inteiro falharia.
var PRECACHE = ['./', './index.html'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(PRECACHE); }));
});

self.addEventListener('activate', function (e) {
  // Remove só caches antigos deste app (prefixo 'shadowbox-'), nunca os de outros apps.
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) {
      return k.indexOf('shadowbox-') === 0 && k !== CACHE;
    }).map(function (k) { return caches.delete(k); }));
  }));
});

// Cache-first com atualização em segundo plano (stale-while-revalidate).
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return;

  e.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(e.request).then(function (hit) {
      var net = fetch(e.request).then(function (res) {
        if (res && res.ok && res.type === 'basic') cache.put(e.request, res.clone());
        return res;
      }).catch(function (err) {
        if (hit) return hit;
        throw err;
      });
      if (hit) { e.waitUntil(net); return hit; }
      return net;
    });
  }));
});
