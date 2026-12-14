/* Service worker: keeps the app shell on the device so it opens with no signal.
   All paths are relative, so the app works from any sub-path of the site. */
// The version is written in this file on purpose. A phone decides whether an update exists by comparing
// THIS file byte for byte, so it must change with every release. Keep it equal to version.js.
const VERSION = '0.5.0';

const CACHE = 'shell-' + VERSION;
// Keep these two equal to the values in js/guide.js. The photo store is kept across app versions.
const PHOTO_BASE = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';
const PHOTO_CACHE = 'guide-photos-1';
const SHELL = [
  './',
  './index.html',
  './rescue.html',
  './version.js',
  './js/boot.js',
  './config.js',
  './js/db.js',
  './js/cloud.js',
  './js/plan.js',
  './js/app.js',
  './js/week.js',
  './js/workout.js',
  './js/guide.js',
  './js/progress.js',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  // cache: 'reload' skips the browser's HTTP cache, so a new version never stores stale files.
  // Every file must arrive whole. If the server hands back an error or an empty file (a broken
  // publish), the install fails and the version already on the device stays in charge.
  event.waitUntil(
    caches.open(CACHE).then((cache) => Promise.all(SHELL.map((url) =>
      fetch(new Request(url, { cache: 'reload' })).then((res) => {
        if (!res.ok) throw new Error('Could not download ' + url);
        return res.clone().arrayBuffer().then((buf) => {
          if (!buf.byteLength) throw new Error('The server sent an empty file: ' + url);
          return cache.put(url, res);
        });
      })
    ))).catch((err) => caches.delete(CACHE).then(() => { throw err; }))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('shell-') && k !== CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// The page asks for this when the user taps "Update now".
self.addEventListener('message', (event) => {
  if (event.data === 'activate-update') self.skipWaiting();
});

// Each time the app is opened, this worker looks for a newer version by itself and lets a downloaded one
// take over. It needs no help from the page, so a fault in the app cannot block an update.
function selfUpdate() {
  try {
    if (self.registration.waiting) { self.registration.waiting.postMessage('activate-update'); return Promise.resolve(); }
    return self.registration.update().catch(() => {});
  } catch (e) { return Promise.resolve(); }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (req.mode === 'navigate' && url.origin === self.location.origin) event.waitUntil(selfUpdate());
  // Exercise photos come from another site. Serve the copy saved on the device; fetch and keep it if missing.
  if (url.href.startsWith(PHOTO_BASE)) {
    event.respondWith(
      caches.match(req.url).then((hit) => hit || fetch(req.url, { mode: 'cors' }).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(PHOTO_CACHE).then((c) => c.put(req.url, copy)); }
        return res;
      }))
    );
    return;
  }
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).catch(() => {
        if (req.mode === 'navigate') return caches.match('./index.html');
        return Response.error();
      });
    })
  );
});
