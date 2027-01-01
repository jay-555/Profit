// The app's service worker. It keeps the app's own files on the device and nothing else.
// Requests to the API, the live connection and other sites never go through it: Angular's worker would answer a lost
// connection with a made-up 504, while the app relies on the browser saying that there was no answer at all.
// This listener must be added before Angular's worker is loaded.
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || /^\/(api|hubs|health|swagger)(\/|$)/.test(url.pathname)) event.stopImmediatePropagation();
});
importScripts('./ngsw-worker.js');
