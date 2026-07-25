// PWA 用的 service worker。只做兩件事：(1) 讓瀏覽器判定本站「可安裝」，
// (2) 快取殼層(shell)靜態檔讓已安裝的圖示離線也能開起來看到畫面。
//
// 刻意不快取 app.js/core.js/worker.js/data.js/keypad.js/blocks.js/qindex.js/
// radicals.js 與 web/data/、web/moe/ 底下的資料檔——_headers 的註解記錄過
// 一次事故：這些檔案分開下載，只要其中一個被快取成舊版、彼此的介面就對不
// 起來，導致整頁載入失敗。若在這裡快取它們，離線時就可能重演同一個問題
// (例如 app.js 是今天裝的新版、worker.js 卻是上次安裝時快取的舊版)。這些
// 檔案一律直接放行給瀏覽器/伺服器處理，不經過 service worker 的快取邏輯，
// 語意上跟沒裝 service worker 時一致，只是離線時會直接失敗，而不是靜默地
// 用不匹配的版本組合跑起來。
//
// 殼層版本號：改動下面 SHELL_FILES 內容(或這些檔案本身)時記得把
// CACHE_NAME 的版號 +1，否則使用者裝置上的舊快取不會更新。
const CACHE_NAME = 'char-components-shell-v2';
const SHELL_FILES = [
  './',
  './index.html',
  './style.css',
  './manifest.webmanifest',
  './favicon.ico',
  './apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-192-maskable.png',
  './icons/icon-512-maskable.png',
];

// 不進快取的檔案：所有 .js 模組與 data/、moe/ 底下的資料
const NO_CACHE_RE = /\.js$|\/data\/|\/moe\//;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // 跨源(如字型 CDN)交給瀏覽器預設處理
  if (NO_CACHE_RE.test(url.pathname)) return; // JS/資料一律不經快取，見檔頭說明

  // 殼層檔案：network-first，離線或斷線時退回快取，兩者都沒有才算失敗
  event.respondWith(
    fetch(request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        return response;
      })
      .catch(() => caches.match(request))
  );
});
