/* =========================================================
 * sw.js —— Service Worker
 * 策略：
 * 应用外壳（HTML/CSS/JS/图标）→ Cache First，保证离线可用
 * 跨域请求（模型 API）       → 一律 Network Only，绝不缓存
 * 升级：改 CACHE_VER 即可让所有客户端拉取新版本
 * ========================================================= */
const CACHE_VER = 'resumate-v1.3.3';
const SHELL = [
  './',
  './index.html',
  './css/style.css',
  './js/core.js',
  './js/store.js',
  './js/ai.js',
  './js/mock.js',
  './js/jd.js',
  './js/forms.js',
  './js/templates.js',
  './js/preview.js',
  './js/tplmgr.js',
  './js/features.js',
  './js/exporter.js',
  './js/agent.js',
  './js/app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_VER)
      .then((c) => c.addAll(SHELL).catch((err) => console.warn('[SW] 部分资源预缓存失败', err)))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VER).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // 跨域：模型 API / 抓取代理，直连不缓存
  if (url.origin !== self.location.origin) return;

  // 导航请求：网络优先，断网回退首页，保证 PWA 独立窗口可离线打开
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).catch(() => caches.match('./index.html'))
    );
    return;
  }

  // 静态资源：缓存优先 + 后台更新
  e.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req).then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_VER).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});

// 允许页面主动触发更新
self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});
