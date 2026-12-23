// 讀取 web/data/ 目錄下抽離出來的 dt/rt/vt，供 core.js 使用。
// 純 fetch + JSON.parse，不需要任何建置工具；部署後用 http(s) 開啟即可運作
// （用 file:// 直接雙擊開啟會被瀏覽器的 fetch 同源限制擋下，這是刻意的取捨——
// 見 web/README.md）。

async function fetchLines(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`無法載入 ${url}: HTTP ${res.status}`);
  const text = await res.text();
  const lines = text.split('\n');
  const out = [];
  for (const line of lines) {
    if (!line) continue;
    out.push(JSON.parse(line));
  }
  return out;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`無法載入 ${url}: HTTP ${res.status}`);
  return res.json();
}

// 教育部異體字字典對照表(moe/ 分片)：正向「字 → 字號」與反向「字號 → 字」。
// 全表數 MB 但單次查詢只需其中一片，所以分片存放、查哪片才載哪片：正向按
// 4096 碼位一片(52 片、中位數 47KB)，反向按字號千位一片(32 片)；index.json
// 是現存分片列表({chars, codes})，查表前先比對，不存在的片連 fetch 都不發
// (避免 404 試探)。載入失敗一律當作沒有對照資料，不重試不報錯，呼叫端退回
// 原本的呈現。分片粒度必須與 web/data/extract_moe.py 一致。
const MOE_SHARD_SHIFT = 12;
let moeIndexPromise = null;
const moeShardPromises = new Map();

function moeIndex(baseUrl) {
  if (!moeIndexPromise) {
    moeIndexPromise = fetch(`${baseUrl}moe/index.json`)
      .then((res) => (res.ok ? res.json() : {}))
      .then((idx) => ({ chars: new Set(idx.chars || []), codes: new Set(idx.codes || []) }))
      .catch(() => ({ chars: new Set(), codes: new Set() }));
  }
  return moeIndexPromise;
}

// rows: 反向片每行 [字號, 字, 類別]；正向片每行 [字, 字號1, ID1, …, 類別串]。
// 兩者第一欄都是唯一鍵，統一存成 Map(鍵 → 整行)。
//
// 「類別」是教育部原始標的正/異/附(mdx 樣式碼 26)，跟字號的段數是兩個
// 獨立維度、不能互推：三段式(A01784-016-7)絕大多數是異體，附字反而
// 九成八是兩段式。段數表示層級，類別才是身份，見 data/README.md。
function moeShard(name, baseUrl) {
  if (!moeShardPromises.has(name)) {
    moeShardPromises.set(name, fetchLines(`${baseUrl}moe/${name}.jsonl`)
      .then((rows) => new Map(rows.map((row) => [row[0], row])))
      .catch(() => new Map()));
  }
  return moeShardPromises.get(name);
}

// 正向片一行的身份清單。類別串是**後來才加**在行尾的，長度用奇偶判斷：
// 舊格式 [字, 字號, ID, …] 是奇數長度，新格式多一個尾巴變偶數。這樣新舊
// 資料配這支程式都讀得對(舊資料只是沒有類別)，反之亦然——舊版 data.js
// 的 `i+1 < row.length` 迴圈剛好會跳過那個尾巴，見 extract_moe.py 的說明。
function parseRefs(row) {
  const cats = row.length % 2 === 0 ? row[row.length - 1] : '';
  const refs = [];
  for (let i = 1; i + 1 < row.length; i += 2) {
    refs.push({ code: row[i], id: row[i + 1], cat: cats[(i - 1) / 2] || '' });
  }
  return refs;
}

/**
 * 查一個字的教育部異體字字典字號。
 * @returns {Promise<{code: string, id: number, cat: string}[]|null>}
 *   cat 是教育部標的類別(正/異/附)，舊資料沒有這欄時是空字串；
 *   無對照(或載入失敗)回 null
 */
export async function getMoeRefs(char, baseUrl = './data/') {
  const index = await moeIndex(baseUrl);
  const cp = char.codePointAt(0);
  const start = ((cp >> MOE_SHARD_SHIFT) << MOE_SHARD_SHIFT).toString(16).padStart(6, '0');
  if (!index.chars.has(start)) return null;
  const shard = await moeShard(start, baseUrl);
  const row = shard.get(char);
  return row ? parseRefs(row) : null;
}

/**
 * 一次查一批字的教育部字號。分片是按 4096 碼位切的，逐字呼叫 getMoeRefs()
 * 會對同一片重複 await(雖然有 promise 快取，但每次都多一輪微任務)；異體組
 * 動輒數十字、又集中在少數幾片，批次查一次把需要的片一起載完比較實在。
 * @returns {Promise<Map<string, {code: string, id: number}[]|null>>} 無對照的字對到 null
 */
export async function getMoeRefsMany(chars, baseUrl = './data/') {
  const index = await moeIndex(baseUrl);
  const names = new Set();
  for (const ch of chars) {
    const start = ((ch.codePointAt(0) >> MOE_SHARD_SHIFT) << MOE_SHARD_SHIFT).toString(16).padStart(6, '0');
    if (index.chars.has(start)) names.add(start);
  }
  const loaded = new Map();
  await Promise.all([...names].map(async (n) => loaded.set(n, await moeShard(n, baseUrl))));
  const out = new Map();
  for (const ch of chars) {
    const start = ((ch.codePointAt(0) >> MOE_SHARD_SHIFT) << MOE_SHARD_SHIFT).toString(16).padStart(6, '0');
    const row = loaded.get(start)?.get(ch);
    out.set(ch, row ? parseRefs(row) : null);
  }
  return out;
}

/**
 * 以教育部字號反查字。code 須是正規化過的字號(大寫，如 A02353 或 A02353-004)。
 * 回傳 {exact, family}：exact 是字號的精確命中(查無為 null)；family 是該正字
 * 底下的整個字族(正字＋全部異體/附字，字號昇冪，裸正字號查詢時用來列全族)。
 * @returns {Promise<{exact: {code: string, char: string, cat: string}|null,
 *                    family: {code: string, char: string, cat: string}[]}|null>} 分片不存在回 null
 */
export async function findMoeCode(code, baseUrl = './data/') {
  const index = await moeIndex(baseUrl);
  // index.json 的 codes 列表存的是不含「code-」前綴的片名(a02)，檔名才帶前綴
  const name = `${code[0].toLowerCase()}${String(Math.floor(Number(code.slice(1, 6)) / 1000)).padStart(2, '0')}`;
  if (!index.codes.has(name)) return null;
  const shard = await moeShard(`code-${name}`, baseUrl);
  const zheng = code.slice(0, 6); // 字族以正字號歸戶
  const family = [];
  for (const [c, row] of shard) {
    if (c === zheng || c.startsWith(`${zheng}-`)) family.push({ code: c, char: row[1], cat: row[2] || '' });
  }
  family.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  const hit = shard.get(code);
  return { exact: hit ? { code, char: hit[1], cat: hit[2] || '' } : null, family };
}

// 全字庫(CNS11643)推測對照表:PUA 補充字 → CNS 字碼(cns.jsonl,由
// extract_cns.py 以「完拆多重集比對 + 字形點陣比對」從 CNS 開放資料推測
// 產生,是推測結果而非官方對照——呈現端要帶「請核對字形」的措辭)。
// 單檔約 250KB,首次查詢才載入、之後共用同一個 promise;載入失敗一律當作
// 無對照,呼叫端退回原本的呈現。
let cnsMapPromise = null;

/**
 * 查一個 PUA 補充字推測對應的全字庫 CNS 字碼。
 * @returns {Promise<string[]|null>} 「面-十六進位編碼」字串陣列(依比對信心
 *   降冪,至多 3 個);無對照(或載入失敗)回 null
 */
export async function getCnsRefs(char, baseUrl = './data/') {
  if (!cnsMapPromise) {
    cnsMapPromise = fetchLines(`${baseUrl}cns.jsonl`)
      .then((rows) => new Map(rows.map((row) => [row[0], row.slice(1)])))
      .catch(() => new Map());
  }
  const map = await cnsMapPromise;
  return map.get(char) ?? null;
}

// 字統网(zi.tools)的 IDS：PUA 補充字 → IDS(ids.jsonl,由 extract_ids.py 以
// 教育部字號把字統网的異體字 IDS 接到全宋體 PUA 碼位)。這是按字號查表的
// 對照,不是由部件推斷的,呈現端不必掛「推測」。單檔約 1.5MB,首次開 PUA
// 字詳情才載入、之後共用同一個 promise;載入失敗一律當作無資料,呼叫端
// 退回線上組字查詢。
let idsMapPromise = null;

/**
 * 查一個 PUA 補充字在字統网的 IDS。
 * @returns {Promise<{ids: string, code: string}[]|null>} 每筆是一條 IDS 與
 *   它所依據的教育部字號(一字兼多個字號且寫法不同時才會多於一筆;ids 只有
 *   一個字時表示字統网視為與該已編碼字同形);無資料(或載入失敗)回 null
 */
export async function getIdsRefs(char, baseUrl = './data/') {
  if (!idsMapPromise) {
    idsMapPromise = fetchLines(`${baseUrl}ids.jsonl`)
      .then((rows) => new Map(rows.map((row) => [row[0], row.slice(1)])))
      .catch(() => new Map());
  }
  const flat = (await idsMapPromise).get(char);
  if (!flat) return null;
  const refs = [];
  for (let i = 0; i + 1 < flat.length; i += 2) refs.push({ ids: flat[i], code: flat[i + 1] });
  return refs;
}

/**
 * @param {string} baseUrl data/ 目錄的相對或絕對路徑（含結尾斜線）
 * @returns {Promise<{dt: string[], rt: string[], vt: Record<string,string>, kt: string[]}>}
 */
export async function loadData(baseUrl = './data/') {
  const [dt, rt, vt, kt] = await Promise.all([
    fetchLines(`${baseUrl}dt.jsonl`),
    fetchLines(`${baseUrl}rt.jsonl`),
    fetchJson(`${baseUrl}vt.json`),
    fetchJson(`${baseUrl}kt.json`),
  ]);
  if (dt.length !== rt.length) {
    throw new Error(`dt(${dt.length}) 與 rt(${rt.length}) 筆數不一致，資料可能損毀`);
  }
  return { dt, rt, vt, kt };
}

/**
 * 部首筆畫鍵盤表(bt.json)。**刻意由主執行緒自己載入**，不跟 dt/rt/vt/kt 一起
 * 走 worker 的 init：worker.js 與 app.js 是兩個獨立下載的檔案，部署後瀏覽器/
 * CDN 只要快取到其中一個的舊版，靠 init 傳鍵盤資料就會對不起來(實際發生過：
 * 新版 app.js 配舊版 worker.js，init 沒有 bt，整頁「資料載入失敗」)。鍵盤佈局
 * 跟比對演算法無關，放在主執行緒就沒有這個版本耦合，檔案也只有 1KB。
 * @returns {Promise<{kangxi: string[], simplified: string[]}>}
 */
export async function loadRadicalTable(baseUrl = './data/') {
  return fetchJson(`${baseUrl}bt.json`);
}
