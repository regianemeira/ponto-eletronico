const CACHE_NAME = 'ponto-v5';
const STATIC_ASSETS = [
  '/',
  '/style.css',
  '/app.js',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];

// Install: cache static assets
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

// Activate: clean old caches
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// IndexedDB for offline queue
function openOfflineDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('ponto-offline', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('queue')) {
        db.createObjectStore('queue', { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function enqueueOffline(action, body) {
  const db = await openOfflineDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('queue', 'readwrite');
    tx.objectStore('queue').add({
      action,
      body,
      timestamp: new Date().toISOString(),
      time: new Date().toTimeString().slice(0, 5),
      date: new Date().toISOString().slice(0, 10)
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getOfflineQueue() {
  const db = await openOfflineDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('queue', 'readonly');
    const req = tx.objectStore('queue').getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function clearOfflineQueue() {
  const db = await openOfflineDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('queue', 'readwrite');
    tx.objectStore('queue').clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Fetch handler
self.addEventListener('fetch', event => {
  const { request } = event;

  // Intercept clock POST requests when offline
  if (request.method === 'POST' && request.url.includes('/api/clock/') && !request.url.includes('/api/clock/sync')) {
    event.respondWith(
      fetch(request.clone()).catch(async () => {
        const url = new URL(request.url);
        const action = url.pathname.split('/').pop();
        let body = {};
        try { body = await request.json(); } catch {}
        await enqueueOffline(action, body);

        // Notify clients about offline punch
        const clients = await self.clients.matchAll({ type: 'window' });
        clients.forEach(c => c.postMessage({ type: 'offline-punch-queued', action }));

        return new Response(JSON.stringify({
          record: { offline: true, action, time: new Date().toTimeString().slice(0, 5), date: new Date().toISOString().slice(0, 10) },
          offline: true
        }), { headers: { 'Content-Type': 'application/json' } });
      })
    );
    return;
  }

  if (request.url.includes('/api/')) {
    event.respondWith(
      fetch(request).catch(() => new Response(JSON.stringify({ error: 'Sem conexão' }), {
        headers: { 'Content-Type': 'application/json' }
      }))
    );
  } else {
    event.respondWith(
      caches.match(request).then(cached => {
        const fetched = fetch(request).then(response => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
          }
          return response;
        }).catch(() => cached);
        return cached || fetched;
      })
    );
  }
});

// Sync offline punches when back online
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'sync-offline') {
    event.waitUntil(syncOfflinePunches());
  }
});

async function syncOfflinePunches() {
  const queue = await getOfflineQueue();
  if (!queue.length) return;

  try {
    const response = await fetch('/api/clock/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ punches: queue })
    });
    if (response.ok) {
      await clearOfflineQueue();
      const clients = await self.clients.matchAll({ type: 'window' });
      const data = await response.json();
      clients.forEach(c => c.postMessage({ type: 'offline-sync-complete', count: queue.length, results: data.results }));
    }
  } catch {}
}

// Push notifications
self.addEventListener('push', event => {
  let data = { title: 'Ponto Eletrônico', body: 'Nova notificação', icon: '/icons/icon-192.png' };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch (e) {
    if (event.data) data.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: data.icon || '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: data.tag || 'ponto-notification',
      data: data.url ? { url: data.url } : {},
      vibrate: [200, 100, 200],
      requireInteraction: data.requireInteraction || false
    })
  );
});

// Notification click
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
      const existing = clients.find(c => c.url.includes(self.location.origin));
      if (existing) {
        existing.focus();
        if (url !== '/') existing.navigate(url);
      } else {
        self.clients.openWindow(url);
      }
    })
  );
});
