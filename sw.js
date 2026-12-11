/* LimooFit Service Worker
 * Cache strategy:
 * - App navigation: network-first, then cached app shell.
 * - Same-origin static assets: cache-first, update cache in background.
 */
'use strict';

const CACHE_PREFIX = 'limofit-pwa-';
const CACHE_VERSION = 'v1.0.0';
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;

// Works both at a custom domain root and at /<repository>/ on GitHub Pages.
const APP_BASE = new URL('./', self.registration.scope);
const APP_SHELL = [
  APP_BASE.href,
  new URL('index.html', APP_BASE).href,
  new URL('manifest.json', APP_BASE).href,
  new URL('assets/icon.png', APP_BASE).href,
  new URL('assets/icon-192.png', APP_BASE).href
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Cache the core app shell. One failed optional URL should not break install.
    await Promise.all(APP_SHELL.map(async (url) => {
      try {
        const response = await fetch(url, { cache: 'reload' });
        if (response.ok) await cache.put(url, response);
      } catch (error) {
        console.warn('[LimooFit SW] Could not precache:', url, error);
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => {
      if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) {
        return caches.delete(key);
      }
    }));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // Only handle GET requests to this app's own origin and own GitHub Pages path.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (!url.href.startsWith(APP_BASE.href)) return;

  // HTML navigation: try network first so users receive updates, then offline fallback.
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(new URL('index.html', APP_BASE).href, response.clone());
          await cache.put(APP_BASE.href, response.clone());
        }
        return response;
      } catch (error) {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(request)) ||
               (await cache.match(new URL('index.html', APP_BASE).href)) ||
               (await cache.match(APP_BASE.href)) ||
               new Response('برای اجرای لیموفیت، ابتدا یک‌بار با اینترنت برنامه را باز کنید.', {
                 status: 503,
                 headers: { 'Content-Type': 'text/plain; charset=utf-8' }
               });
      }
    })());
    return;
  }

  // Cache-first for app resources; refresh the cache when the network is available.
  const cachePromise = caches.open(CACHE_NAME);
  const updatePromise = cachePromise.then((cache) =>
    fetch(request).then(async (response) => {
      if (response && response.ok) await cache.put(request, response.clone());
      return response;
    })
  ).catch(() => null);

  // Register the background update while the fetch event is still being dispatched.
  event.waitUntil(updatePromise);

  event.respondWith((async () => {
    const cache = await cachePromise;
    const cached = await cache.match(request);
    if (cached) return cached;
    const fresh = await updatePromise;
    return fresh || new Response('', { status: 504, statusText: 'Offline' });
  })());
});

// Allow the page to request an immediate update if needed.
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
