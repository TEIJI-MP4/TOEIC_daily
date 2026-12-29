/* TOEIC 毎日5分 service worker Ver 1.0.0
   HTMLはネットワーク優先（常に最新を表示）、キャッシュはオフライン時のフォールバック。
   学習記録（localStorage）はキャッシュに含めない。 */
const CACHE_NAME = "toeic-daily-shell-v1.0.0";
const SHELL_FILES = [
  "./",
  "./index.html",
  "./css/styles.css?v=1.0.0",
  "./js/app.js?v=1.0.0",
  "./js/q-vocab.js?v=1.0.0",
  "./js/q-part5.js?v=1.0.0",
  "./js/q-reading.js?v=1.0.0",
  "./js/q-listening.js?v=1.0.0",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./icons/icon-maskable.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.allSettled(
        SHELL_FILES.map((url) => cache.add(new Request(url, { cache: "reload" })))
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names
          .filter((n) => n.startsWith("toeic-daily-") && n !== CACHE_NAME)
          .map((n) => caches.delete(n))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isHTML = req.mode === "navigate" || url.pathname.endsWith(".html") || url.pathname.endsWith("/");
  if (isHTML) {
    // ネットワーク優先：新しい版があれば必ずそれを表示する
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put("./index.html", copy));
          return res;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }
  // 静的ファイル：キャッシュ優先、なければネットワーク（バージョン付きURLで更新される）
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
      return res;
    }))
  );
});
