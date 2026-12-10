/*
 * オフラインでも開けるようにするための Service Worker
 * - アプリのファイルは「まずネットから取り、つながらなければ保存しておいた分」を使う（更新はすぐ反映される）
 * 家計簿のデータ（localStorage）はここでは扱わない。
 */
const CACHE = "kakeibo-app-v20";
const APP = ["./", "index.html", "style.css", "app.js", "manifest.webmanifest", "icons/icon.svg", "icons/share.png", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png", "fonts/zen-kaku-gothic-new-500.woff2", "fonts/zen-kaku-gothic-new-700.woff2"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(APP)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  // ブラウザのキャッシュに古いファイルが残っていても、必ずサーバーに新しい版がないか確かめる
  e.respondWith(fetch(req, {cache: "no-cache"}).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, {ignoreSearch: true}).then(hit => hit || (req.mode === "navigate" ? caches.match("index.html") : Response.error()))));
});
