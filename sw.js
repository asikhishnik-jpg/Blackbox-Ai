const CACHE_NAME = 'blackbox-ai-v6';
const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './icon.svg'
];

const SHARE_DB_NAME = 'blackbox_share_inbox_db';
const SHARE_STORE_NAME = 'pending_shares';

function savePendingShare(record) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, 1);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(SHARE_STORE_NAME)) {
        db.createObjectStore(SHARE_STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction([SHARE_STORE_NAME], 'readwrite');
      tx.objectStore(SHARE_STORE_NAME).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error || new Error('Share write aborted'));
      };
    };
    req.onerror = () => reject(req.error);
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  /* Приём длинных текстов, ссылок и файлов через Android «Поделиться» (POST multipart/form-data) */
  if (event.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith((async () => {
      try {
        const formData = await event.request.formData();
        const title = String(formData.get('title') || '');
        const text = String(formData.get('text') || '');
        const sharedUrl = String(formData.get('url') || '');
        const mediaEntries = formData.getAll('media');
        const files = [];

        for (const entry of mediaEntries) {
          if (entry && typeof entry === 'object' && typeof entry.arrayBuffer === 'function' && entry.size > 0) {
            files.push({
              name: entry.name || 'shared_file',
              type: entry.type || 'application/octet-stream',
              size: entry.size,
              blob: entry
            });
          }
        }

        await savePendingShare({
          id: 'share-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
          title,
          text,
          url: sharedUrl,
          files,
          receivedAt: Date.now()
        });
      } catch (_) {
        /* Даже при сбое парсинга возвращаем пользователя в приложение */
      }
      return Response.redirect('./index.html?shared=1', 303);
    })());
    return;
  }

  if (event.request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  /* Network-first для HTML-навигации: обновления подтягиваются сразу, без сети открывается из кэша */
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  /* Cache-first для иконок и манифеста */
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      });
    })
  );
});
