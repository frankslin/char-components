// PWA 用的 service worker。負責 (1) 讓瀏覽器判定本站「可安裝」，
// (2) 把整個 app(殼層 + 演算法程式 + 拆分資料)裝進本機快取，讓已安裝的
// 圖示離線也能真的查詢，不只是看到空殼畫面。
//
// APP_FILES 涵蓋所有 .js 模組與比對必需的資料表(dt/rt/vt/kt/bt)，這些檔案
// 在 install 事件裡一次性、原子性地一起抓下來存進同一個版本化的
// CACHE_NAME——同一次 install 抓到的必然是同一個部署版本，不會有「app.js
// 是新版、worker.js 卻是舊版」這種跨版本混搭的問題(_headers 的註解記錄過
// 這正是真實發生過的事故)。之後每次連線正常時都是 network-first：只要
// 使用者在線上，一律直接打伺服器拿最新版，快取只在離線/斷線時當退路，
// 且每個成功的線上回應都會覆寫快取，讓下次離線時用的是最近一次成功連線
// 當下的完整快照，不是拼湊出來的組合。
//
// web/moe/ 底下的教育部字號分片(85 個，共 6MB+)刻意不放進 APP_FILES 預先
// 抓取——那是「查字號」這個次要功能才會用到的資料，多數使用者根本不會
// 觸發，塞進每次安裝/更新都要下載的必抓清單並不划算。改成 fetch 攔截時
// 順手快取(見下面 fetch handler)：使用者查過的字號分片離線時能重用，沒查
// 過的自然還是要連線。
//
// 版本號：改動 APP_FILES 內容、或名單裡任何檔案本身的內容時，記得把
// CACHE_NAME 版號 +1，否則使用者裝置上的舊快取不會更新。
// (web/data/cns.jsonl、ids.jsonl 比照 moe/ 分片,不預抓、查過才順手快取;獨立頁面
// bsh.html/bsh.js/bsh.css 與 data/bsh.jsonl 同樣不預抓)
const CACHE_NAME = 'char-components-app-v6';
const APP_FILES = [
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
  './app.js',
  './core.js',
  './worker.js',
  './data.js',
  './keypad.js',
  './blocks.js',
  './qindex.js',
  './radicals.js',
  './data/dt.jsonl',
  './data/rt.jsonl',
  './data/vt.json',
  './data/kt.json',
  './data/bt.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_FILES))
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

  // network-first：線上一律拿最新版，成功就順手更新快取；離線或斷線才退回
  // 快取(moe/ 分片等沒被 APP_FILES 預抓的檔案，也是靠這裡「查過就存下來」)。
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
