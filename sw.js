// يخلي التطبيق ينفتح حتى بدون إنترنت. غيّر الرقم بعد أي تحديث حتى تنزل النسخة الجديدة.
const CACHE = 'emperor-v63';
// إشعارات الدفع بالخلفية (FCM). إعدادات المشروع نفس config.js
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js', 'https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
firebase.initializeApp({ apiKey: 'AIzaSyCWO_I-7fUpypKWahxWwbTfZGlvMPbgHUY', authDomain: 'emperor-72de6.firebaseapp.com', projectId: 'emperor-72de6', storageBucket: 'emperor-72de6.firebasestorage.app', messagingSenderId: '271870279904', appId: '1:271870279904:web:2e6186807e53e03fb55085' });
firebase.messaging();
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'data.js', 'config.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/mark.png', 'assets/hero-band.jpg', 'assets/logo-full.png', 'assets/bld-C2.webp', 'assets/bld-C4.webp', 'assets/bld-C6.webp', 'assets/bld-default.webp'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const own = u.origin === location.origin;
  const lib = u.hostname === 'www.gstatic.com' || u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com';
  if (!own && !lib) return; // طلبات Firebase تمشي مباشرة
  // الشبكة أولاً، وإذا ماكو إنترنت من الذاكرة
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request).then(r => r || (own && e.request.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
