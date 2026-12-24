import { getMoeRefs, getMoeRefsMany, findMoeCode, getCnsRefs, getIdsRefs, loadRadicalTable } from './data.js';
import { parseKeypad, parseRadicalPad } from './keypad.js';
import { BLOCKS, blockInfo } from './blocks.js';
import { RADICAL_ENTRIES } from './radicals.js';

const LIVE_MAX_RESULTS = 500;
const FULL_MAX_RESULTS = 3000;
const LIVE_DEBOUNCE_MS = 120;
const RENDER_WAVE_SIZE = 240;
const RENDER_WAVE_MAX_WAIT_MS = 1000;

// 比對計算在 worker.js(Web Worker)裡跑，主執行緒不再被同步比對凍住(同字
// 異拆開啟時單次 ~700ms，過去每次即時查詢都卡一下打字)。這裡是 RPC 客戶端：
// 每個請求帶遞增 id，以 Promise 對應回覆。matcher 與 dt 資料只存在 worker
// 側，主執行緒只拿渲染所需的純資料(hits/trees/block)。
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const rpcPending = new Map();
let rpcSeq = 0;

function rpc(op, args) {
  return new Promise((resolve, reject) => {
    const id = ++rpcSeq;
    rpcPending.set(id, { resolve, reject });
    worker.postMessage({ id, op, ...args });
  });
}

worker.addEventListener('message', (e) => {
  const { id, ok, result, error } = e.data;
  const p = rpcPending.get(id);
  if (!p) return;
  rpcPending.delete(id);
  if (ok) p.resolve(result);
  else p.reject(new Error(error));
});

// worker 腳本本身載入失敗(404/語法錯誤)不會走 message，一律讓在途請求失敗
worker.addEventListener('error', (e) => {
  for (const p of rpcPending.values()) p.reject(new Error(e.message || 'worker 載入失敗'));
  rpcPending.clear();
});

// 外部字典：字詳情面板會把全部連結一次列出(PUA 補充字除外——沒有正式碼位，
// 外部字典查不到)。字統網是 legacy 版預設的 `ref`；其餘 URL 格式都驗證過
// 可直接以字(或碼位)查詢——國學大全(原「國學大師」，已改名並搬到
// gxdq.com；舊網域 guoxuedashi.net 這邊已連不上)的路徑格式不變，出自其
// 官方說明頁。Unihan 是 Unicode 官方資料庫，再罕見的正式
// 編碼字都有記錄，對擴充區生僻字特別有用。
const EXTERNAL_DICTS = [
  { name: '字統網', url: (ch) => `https://zi.tools/zi/${encodeURIComponent(ch)}` },
  { name: '漢典', url: (ch) => `https://www.zdic.net/hans/${encodeURIComponent(ch)}` },
  // moe 旗標：字詳情面板會非同步查教育部字號對照表(見 getMoeRefs)，查到就把
  // 這個「以字搜尋」的泛用連結原地換成一或多個字號直鏈(一字可兼多重身份)
  { name: '教育部異體字字典', moe: true, url: (ch) => `https://dict.variants.moe.edu.tw/search.jsp?QTP=0&WORD=${encodeURIComponent(ch)}` },
  { name: '國學大全', url: (ch) => `https://www.gxdq.com/zidian/so.php?sokeyzi=${encodeURIComponent(ch)}&kz=1` },
  { name: '萌典', url: (ch) => `https://www.moedict.tw/${encodeURIComponent(ch)}` },
  { name: '維基詞典(中)', url: (ch) => `https://zh.wiktionary.org/wiki/${encodeURIComponent(ch)}` },
  { name: 'Wiktionary(英)', url: (ch) => `https://en.wiktionary.org/wiki/${encodeURIComponent(ch)}` },
  { name: 'ウィクショナリー(日)', url: (ch) => `https://ja.wiktionary.org/wiki/${encodeURIComponent(ch)}` },
  { name: 'Unihan', url: (ch) => `https://www.unicode.org/cgi-bin/GetUnihanData.pl?codepoint=U%2B${ch.codePointAt(0).toString(16).toUpperCase()}` },
  { name: '小學堂字形演變', url: (ch) => `https://xiaoxue.iis.sinica.edu.tw/yanbian?char=${encodeURIComponent(ch)}` },
  { name: 'CTEXT', url: (ch) => `https://ctext.org/dictionary.pl?if=zh&char=${encodeURIComponent(ch)}` },
  // GlyphWiki 以小寫十六進制碼位定址(字形維基，收錄大量罕見字形)
  { name: 'GlyphWiki', url: (ch) => `https://glyphwiki.org/wiki/u${ch.codePointAt(0).toString(16)}` },
];

// 「相容表意文字」區都是外觀與基本區重複的相容碼位，一般使用者不該把它們
// 打進文件裡，所以一律不列出。core.js 的旗標語法('@'/'A'..'J'/'X'/'Y'/'Z')
// 仍然有效——真的要查相容區，直接在輸入前打「X」即可，但 UI 上不再提供入口。
const BLOCK_FLAG_CHARS = new Set(BLOCKS.map((b) => b.flag));
const DEFAULT_FLAGS = BLOCKS.filter((b) => b.cls !== 'cmp').map((b) => b.flag).join('');

function hasBlockFlag(s) {
  for (const ch of s) if (BLOCK_FLAG_CHARS.has(ch)) return true;
  return false;
}

const els = {
  input: document.getElementById('input'),
  search: document.getElementById('search'),
  clear: document.getElementById('clear'),
  live: document.getElementById('opt-live'),
  variant: document.getElementById('opt-variant'),
  subdivide: document.getElementById('opt-subdivide'),
  ucodeOnly: document.getElementById('opt-ucodeonly'),
  counter: document.getElementById('counter'),
  suggest: document.getElementById('suggest'),
  output: document.getElementById('output'),
  status: document.getElementById('status'),
  toast: document.getElementById('toast'),
  legend: document.getElementById('legend'),
  tooltip: document.getElementById('tooltip'),
  keypad: document.getElementById('keypad'),
  keypadGrid: document.getElementById('keypad-grid'),
  radpadGrid: document.getElementById('radpad-grid'),
  padNote: document.getElementById('pad-note'),
  padTabCat: document.getElementById('pad-tab-cat'),
  padTabStroke: document.getElementById('pad-tab-stroke'),
  sidePanel: document.getElementById('side-panel'),
  togglePanel: document.getElementById('toggle-panel'),
  sideTabKeypad: document.getElementById('side-tab-keypad'),
  sideTabDetail: document.getElementById('side-tab-detail'),
  charDetail: document.getElementById('char-detail'),
  panelBody: document.getElementById('panel-body'),
};

// 窄螢幕(手機)判斷：不快取，轉橫屏/縮放視窗時即時反映
function isMobile() {
  return window.matchMedia('(max-width: 60rem)').matches;
}

// 側欄「收起/展開」：跟 setSideView 一樣拉到模組層級，因為點字塊觸發的
// showCharDetail() 也需要在使用者收起面板時自動展開，讓詳情看得到。
function setCollapsed(collapsed) {
  // 手機上抽屜展開時讓輸入框失焦，收掉系統輸入法鍵盤——
  // 部首鍵盤與系統鍵盤互斥，不能同時佔下半屏
  if (!collapsed && isMobile()) els.input.blur();
  els.sidePanel.classList.toggle('collapsed', collapsed);
  document.body.classList.toggle('panel-collapsed', collapsed);
  els.togglePanel.textContent = collapsed ? '展開' : '收起';
}

// 側欄「部件鍵盤／字詳情」頁籤：點字塊會自動切到字詳情(見 showCharDetail)，
// 使用者也能隨時切回鍵盤，詳情內容會保留到下次點其他字為止。
function setSideView(view) {
  els.sidePanel.dataset.view = view;
  els.sideTabKeypad.classList.toggle('active', view === 'keypad');
  els.sideTabDetail.classList.toggle('active', view === 'detail');
  els.sideTabKeypad.setAttribute('aria-selected', String(view === 'keypad'));
  els.sideTabDetail.setAttribute('aria-selected', String(view === 'detail'));
}

// 查詢狀態 ↔ URL query string，讓連結可以直接分享。
// 選項只在偏離預設值時才寫進網址，保持乾淨。
function stateToParams() {
  const p = new URLSearchParams();
  if (els.input.value) p.set('q', els.input.value);
  if (!els.variant.checked) p.set('v', '0');
  if (!els.subdivide.checked) p.set('d', '0');
  if (els.ucodeOnly.checked) p.set('u', '1');
  // 「正在看哪個字」也寫進網址(c=聚焦的字)：查到一堆字後點某個字塊看詳情，
  // 分享出去的連結要能同時帶著「怎麼查的」(q)與「在看哪個」(c)。只在「用
  // 部件查一堆字、再點其中一個」時才設；碼位/字號查詢本身就指明了字，不重複帶。
  if (focusedChar) p.set('c', focusedChar);
  return p;
}

// 目前在字詳情裡聚焦的字(對應網址的 c 參數)。null = 沒有聚焦(結果列表視圖)。
let focusedChar = null;

// 歷史棧策略：把「按查詢/Enter 確認過的查詢」與「由連結開啟/前後退還原的狀態」
// 視為已定案(settled)的歷史紀錄。之後第一次變更(打字、勾選項、切分頁)會先
// pushState 保護這筆定案紀錄，接下來的連續變更(即時查詢的逐鍵更新等)只
// replaceState 原地改寫——這樣打一個詞不會塞進十筆歷史，但「後退」永遠回到
// 上一個定案的查詢，不會被打字過程覆蓋掉。
let urlSettled = true;

function syncUrl(settle = false) {
  const qs = stateToParams().toString();
  const target = qs ? `?${qs}` : '';
  if (location.search !== target) {
    history[urlSettled ? 'pushState' : 'replaceState'](null, '', target || location.pathname);
  }
  urlSettled = settle;
}

function applyStateFromUrl() {
  const p = new URLSearchParams(location.search);
  els.variant.checked = p.get('v') !== '0';
  els.subdivide.checked = p.get('d') !== '0';
  els.ucodeOnly.checked = p.get('u') === '1';
  const q = p.get('q') ?? '';
  const c = p.get('c');
  els.input.value = q;
  clearTimeout(liveTimer);
  urlSettled = true;
  if (q) {
    doSearch(FULL_MAX_RESULTS, { sync: false }); // 會清掉 focusedChar
    // 分享連結帶 c=聚焦的字：查詢跑完後把那個字的詳情打開(openDetailForChar
    // 自己查碼位/字源，不必等結果列表)。舊版 ?mode=tree 是同樣意思的相容寫法。
    if (c) {
      focusedChar = c;
      openDetailForChar(c);
    } else if (p.get('mode') === 'tree') {
      openDetailForChar(q);
    } else if (parseCodepointQuery(q) === null && parseMoeCodeQuery(q) === null) {
      // 一般部件查詢、且網址沒指定聚焦的字＝結果列表視圖。用「上一頁」從某個
      // 字的詳情退回來時，要把先前開著的詳情收掉，別留一個對不上網址的面板。
      // (碼位/字號查詢不在此列——那種查詢本身就會跳進字詳情，交給查詢流程處理。)
      setSideView('keypad');
    }
  } else {
    els.counter.textContent = '';
    clearOutput();
  }
}

// 「補充」分類(見 blocks.js／doc/04 第 5 節)是作者暫用的私有造字區碼位，
// 不是正式的 Unicode 編碼，所以不顯示 U+ 碼位，避免讓人誤以為那是標準編碼。
function chipTitle(code, info) {
  if (info.cls === 'sup') return `${info.label}（尚未正式編碼，暫用私有碼位）`;
  return `U+${code.toString(16).toUpperCase()} · ${info.label}`;
}

// PUA(私有造字區)碼位必須用全宋體渲染(見 style.css 的 .pua-char)：
// 系統字型在 15/16 輔助平面不會有字形，但個別 BMP PUA 碼位可能撞車。
function isPua(code) {
  return (code >= 0xE000 && code <= 0xF8FF) || code >= 0xF0000;
}

function hitClass(hit) {
  if (hit === -2) return 'hit-regu1';
  if (hit < 0) return 'hit-regu0';
  return hit ? 'hit-fuzzy' : 'hit-exact';
}

// 插入字元到目前游標位置（覆蓋選取範圍）。
// selectionStart/selectionEnd 本來就是以 UTF-16 code unit 計算，
// 跟原版手刻的 surrogate pair 位移邏輯效果相同，不需要另外處理。
// 手機上**刻意不奪取焦點**：部首鍵盤跟系統輸入法鍵盤是互斥的兩種輸入
// 方式，點部首鍵若 focus() 輸入框，系統鍵盤會彈出來跟底部抽屜互相頂。
// 無焦點時游標位置不可靠(iOS 會歸零)，直接附加到字串末尾——連續點
// 部件本來就是順序追加。
function insertAtCursor(el, text) {
  if (isMobile() && document.activeElement !== el) {
    el.value += text;
    return;
  }
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  el.value = el.value.slice(0, start) + text + el.value.slice(end);
  const pos = start + text.length;
  el.focus();
  el.setSelectionRange(pos, pos);
}

// 結果字塊：點擊＝複製到剪貼簿＋打開右側字詳情(拆分樹、外部字典連結
// 都在詳情裡)。曾經做過 hover 浮現的小工具列(複製/查字典)，後來移除——
// 點擊本來就會複製，查字典在詳情面板有更完整的入口，工具列是冗餘。
function buildCharChip(char, code, info, chipClass, tipNote) {
  const tip = tipNote ? `${chipTitle(code, info)} · ${tipNote}` : chipTitle(code, info);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = chipClass;
  if (isPua(code)) btn.classList.add('pua-char');
  // 字與碼位分成兩個 span：字走漢字字型棧，碼位走等寬字。補充字不印 U+ 數值
  // (理由見 chipTitle)，只寫分類名稱。
  const glyph = document.createElement('span');
  glyph.className = 'chip-char';
  glyph.textContent = char;
  const label = document.createElement('span');
  label.className = 'chip-code';
  label.textContent = info.cls === 'sup'
    ? info.label
    : `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
  btn.append(glyph, label);
  btn.dataset.tip = tip;
  btn.addEventListener('click', () => {
    copyChar(char, tip);
    focusChar(char, code, info);
  });
  return btn;
}

// 點結果字塊聚焦一個字：打開字詳情，並把它記進網址(c=字)＋歷史棧。
// 使用者常是即時查詢(未定案、urlSettled=false)途中點字塊的，直接 syncUrl
// 會 replaceState 蓋掉原查詢；先標記已定案讓這次聚焦走 pushState，「上一頁」
// 才能退回原查詢的結果列表(比照「查異體字」按鈕的作法)。
function focusChar(char, code, info) {
  showCharDetail(char, code, info);
  focusedChar = char;
  urlSettled = true;
  syncUrl(true);
}

// 結果區的清空一律走這裡：遞增 renderToken 讓 renderHits() 還在排程中的
// 後續波次作廢，避免舊查詢的字塊在新狀態(清除、查無碼位、空輸入)之後
// 又冒出來。
let renderToken = 0;

function clearOutput() {
  renderToken++;
  els.output.replaceChildren();
  return renderToken;
}

// 等「目前已觸發的字型下載」告一段落，最多等 maxWait 毫秒。
// unicode-range 的 @font-face 是瀏覽器排版到用得著的字時才發請求，所以先讓
// 瀏覽器畫一幀(rAF + setTimeout，同 doSearch 的招)讓這一波字塊的字型請求
// 發出去，再輪詢 document.fonts.status 直到全部下載完或超時。
function waitFontsSettled(maxWait) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const check = () => {
      if (document.fonts.status === 'loaded' || performance.now() - t0 >= maxWait) resolve();
      else setTimeout(check, 100);
    };
    requestAnimationFrame(() => setTimeout(check, 0));
  });
}

// Chrome 的字型失效重排缺陷 workaround。實測(Chrome/macOS)：文字排版時它
// 需要的 unicode-range 切片還沒下載完的話，Chrome 先用回退鏈裡系統有的字族
// (Songti TC)畫 .notdef 方框佔位；切片到貨後本應重新排版換上真字形，但這個
// 重排並不可靠——方框會永久卡在畫面上，即使 FontFace 狀態已是 loaded。帶
// ?q= 直開時結果只渲染一次、渲染時切片必定還在下載，最容易踩中；手動輸入
// 因為每鍵重建結果區而大多免疫，這就是「分享連結打開前幾個字是方框、手動搜
// 同一批字卻正常」現象的成因。
// 卡住的字**重建文字節點、切換 font-variant 都救不活**——中毒的是 Blink 按
// 「字型描述(字族鏈+字號)」快取的回退解析結果，同一描述下怎麼重排都拿到
// 同一份壞快取，實測只有改字號(換一把快取鍵)能強迫重新解析。所以
// style.css 給所有顯示資料字的 font-size 乘上 --font-nudge 係數，這裡在
// 每批字型下載完成(loadingdone)時換一個新值。兩個細節都是實測出來的：
// (1)增量至少要 0.002——Blink 的字號快取鍵有約 1/64px 的量化，1.0001 這種
// 等級的差異(24px 上 0.0024px)會量化回同一把中毒的鍵；(2)不能在兩個值
// 之間來回翻——每個「字型還在下載時排過版」的值都可能中毒，翻回去就復發，
// 要在一圈值裡單調輪轉、永不回到起始的 1。步長 0.002、十個值一圈，最大偏差
// 2%(1.5rem 字塊差 0.5px)，肉眼與版面無感。
let fontNudgeStep = 0;
function reshapeAfterFontLoad() {
  fontNudgeStep = (fontNudgeStep % 10) + 1;
  document.documentElement.style.setProperty('--font-nudge', String(1 + fontNudgeStep * 0.002));
}
document.fonts.addEventListener('loadingdone', reshapeAfterFontLoad);

// 結果分波渲染：一次把 3000 個字塊放進 DOM，會讓瀏覽器同時對幾百個字型
// 切片(每片約 170KB，總量可達幾十 MB)發請求，全部擠在一起下載——排最前
// 面的精確命中(往往是只有全宋體才有字形的 PUA 補充字/罕見字)反而要跟
// 幾百個切片搶帶寬，看起來就是「前幾個字一直加載不出來」。改成每波
// RENDER_WAVE_SIZE 個字塊(首波約蓋滿第一屏)，等上一波觸發的字型下載完
// (或至多 RENDER_WAVE_MAX_WAIT_MS)再放下一波：結果前面的字永遠優先拿到
// 帶寬，快取全熱時 fonts.status 立即是 loaded，各波幾乎連續、感受不到分批。
function renderHits(hits, truncated) {
  const token = clearOutput();
  let i = 0;
  const appendWave = () => {
    if (token !== renderToken) return;
    const frag = document.createDocumentFragment();
    const end = Math.min(i + RENDER_WAVE_SIZE, hits.length);
    for (; i < end; i++) {
      const h = hits[i];
      const info = blockInfo(h.block);
      // 整列的小標(目前只有字號查詢的「表外異體」分隔用)：撐滿一整列，
      // 讓後面的字塊自成一區，不必只靠字塊外框的細微差異來區分
      if (h.divider) {
        const sep = document.createElement('div');
        sep.className = 'result-divider';
        sep.textContent = h.divider;
        frag.appendChild(sep);
      }
      const cls = `char-chip ${hitClass(h.hit)} blk-${info.cls}${h.extra ? ` ${h.extra}` : ''}`;
      frag.appendChild(buildCharChip(h.char, h.code, info, cls, h.tipNote));
    }
    els.output.appendChild(frag);
    if (i < hits.length) {
      waitFontsSettled(RENDER_WAVE_MAX_WAIT_MS).then(appendWave);
      return;
    }
    if (truncated) {
      const note = document.createElement('div');
      note.className = 'truncated-note';
      note.textContent = `僅顯示前 ${hits.length} 字（精確命中一定會列出）；按「查詢」看完整結果。`;
      els.output.appendChild(note);
    }
  };
  appendWave();
}

// 把 core.js exhaust() 輸出的括號嵌套文字(如「咅(立(亣一┇󰑻(亠丷)一)口)⻏」)
// 解析成節點樹。文法：字元序列，每個字元後面可選跟一組「(子拆分)」；
// 「┇」分隔同一個部件的多種拆法(一字多拆/同字異拆的內層分支)。
// 頂層的「‖」已由 getTree() 先拆成多列，這裡不會遇到。
function parseExpansion(s) {
  let i = 0;
  function parseAlts() {
    const alts = [[]];
    let cur = alts[0];
    while (i < s.length && s[i] !== ')') {
      if (s[i] === '┇') {
        cur = [];
        alts.push(cur);
        i++;
        continue;
      }
      let w = s[i++];
      const c = w.charCodeAt(0);
      if (c >= 0xD800 && c <= 0xDBFF) w += s[i++];
      const node = { char: w, alts: null };
      if (s[i] === '(') {
        i++;
        node.alts = parseAlts();
        if (s[i] === ')') i++;
      }
      cur.push(node);
    }
    return alts;
  }
  return parseAlts();
}

// 渲染成真正的「自上而下」節點樹(org-chart 風格)：巢狀 ul/li + flexbox，
// 連接線用 li 的 ::before/::after(水平軌+垂直落線)與 ul 的 ::before
// (父節點往下的落線)畫出來。同一個部件有多種內層拆法(┇)時，各拆法的
// 子節點群之間插一顆「或」節點做分隔。
function buildTreeNodes(seqAlts) {
  const ul = document.createElement('ul');
  seqAlts.forEach((seq, idx) => {
    if (idx > 0) {
      const sep = document.createElement('li');
      sep.className = 'tree-alt-sep';
      const chip = document.createElement('span');
      chip.className = 'tree-alt-chip';
      chip.textContent = '或';
      sep.appendChild(chip);
      ul.appendChild(sep);
    }
    for (const node of seq) {
      const li = document.createElement('li');
      const span = document.createElement('span');
      span.className = 'tree-node';
      if (isPua(node.char.codePointAt(0))) span.classList.add('pua-char');
      span.textContent = node.char;
      li.appendChild(span);
      if (node.alts) li.appendChild(buildTreeNodes(node.alts));
      ul.appendChild(li);
    }
  });
  return ul;
}

// 一棵完整的拆分樹：根節點是字本身，text 是 getTree() 一列的展開文字。
// 「(不再分解)」是 getTree 的特殊字串，表示這個字是終端部件。
function buildSplitTree(char, text) {
  const box = document.createElement('div');
  box.className = 'split-tree';
  if (text === '(不再分解)') {
    box.classList.add('split-tree-leaf');
    box.textContent = '（終端部件，不再分解）';
    return box;
  }
  const rootUl = document.createElement('ul');
  rootUl.className = 'tree-chart';
  const rootLi = document.createElement('li');
  const rootSpan = document.createElement('span');
  rootSpan.className = 'tree-node tree-root';
  if (isPua(char.codePointAt(0))) rootSpan.classList.add('pua-char');
  rootSpan.textContent = char;
  rootLi.appendChild(rootSpan);
  rootLi.appendChild(buildTreeNodes(parseExpansion(text)));
  rootUl.appendChild(rootLi);
  box.appendChild(rootUl);
  return box;
}

// 由字元直接打開字詳情(「\字」語法、舊版 ?mode=tree 連結用)。
// core.js 的 code 編碼對 BMP 是 charCode、對輔助平面等於真實 code point
// (推導見 doc/04)，所以直接用 codePointAt 即可。
async function openDetailForChar(s) {
  const cp = s.codePointAt(0);
  if (cp === undefined) return;
  const { block } = await rpc('codepoint', { cp });
  showCharDetail(String.fromCodePoint(cp), cp, blockInfo(block));
}

// 字詳情：點一個字後，右側面板**一次列出**全部資訊，不需要再點按鈕展開——
// 大字、碼位/字源、外部字典(放頂部、做醒目)、拆分樹(多種拆法左右並排、
// 容器可橫向捲動)。PUA 補充字沒有正式碼位，外部字典查不到，以一行說明
// 代替連結。拆字功能統一在這個面板呈現，主查詢區不再有拆字分頁。
let lastDetail = null;

// 「查異體字」按鈕：以正字號(字號 dash 前的部分)重查——字號查詢本來就會
// 列出整個字族(正字＋全部異體/附字)，所以只要把正字號塞回輸入框執行查詢。
// 同一字兼具多重身份、掛在多個字族下時，每個字族一顆按鈕。
//
// 標籤帶上字族的正字：光看「A00825」沒人認得，寫成「查異體字「壘」A00825」
// 才知道會查到什麼。正字要另查反向字號表(findMoeCode)，非同步；先用純字號
// 當佔位標籤畫出來，查回來再補上正字——detail 是呼叫端的 lastDetail 快照，
// 補之前要確認使用者還停在同一個字的詳情。
function moeFamilyButtons(refs, detail) {
  const fams = [...new Set(refs.map((r) => r.code.split('-')[0]))];
  return fams.map((code) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'char-detail-link char-detail-action';
    btn.textContent = `查異體字 ${code}`;
    findMoeCode(code).then((res) => {
      if (lastDetail !== detail) return;
      const zheng = res && (res.exact?.char ?? res.family.find((f) => f.code === code)?.char);
      if (zheng) btn.textContent = `查異體字「${zheng}」${code}`;
    }).catch(() => {});
    btn.addEventListener('click', () => {
      // 從字詳情跳去查字族＝一次新的導覽，要能用「上一頁」退回原本的查詢。
      // 使用者常常是即時查詢(未定案)途中點進詳情的，此時 urlSettled 還是
      // false，直接 runSearch 會 replaceState 蓋掉原查詢；先標記已定案，
      // 讓這次跳轉走 pushState、把原查詢留在歷史棧裡。
      urlSettled = true;
      els.input.value = code;
      runSearch();
    });
    return btn;
  });
}

// 「表外異體字」：全宋體異體表(rt，作者自己整理的展示用異體表)有收、但
// 《教育部異體字字典》沒收的字形。全表約三萬五千字，多數是 PUA 補充字與
// 擴充區的罕用字形——它們來自《漢字海》《中華字海》《漢語大字典》，教育部
// 那部字典本來就沒收，所以查不到字號，一般外部字典也查不到。
//
// 歸戶一律只認 rt 的「組代表字」，不從其他組員推：實測 2665 個教育部標為
// 異體的字，rt 指向的代表字 100% 等於教育部的正字，代表字這條線是可信的；
// 但 rt 有時會把教育部分成兩族的字併成一組(冰↔凝、主↔炷 這類本字/古今字
// 關係)，若改從任一組員反推字族就會把別族的字掛錯戶。
const OUTSIDE_TIP = '表外異體（教育部異體字字典未收）';

// 這個字所屬的、代表字有教育部字號的異體組。給字詳情用：字本身查不到字號
// 時，至少告訴使用者它掛在哪個字族下、可以從哪個正字號查起。
// @returns {Promise<{head: string, refs: {code: string, id: number}[]}[]>}
async function outsideVariantFamilies(char) {
  const { groups } = await rpc('variant', { char });
  const heads = [...new Set(groups.map((g) => g.head))].filter((h) => h !== char);
  if (!heads.length) return [];
  const refMap = await getMoeRefsMany(heads);
  return heads.map((head) => ({ head, refs: refMap.get(head) })).filter((f) => f.refs);
}

// 某個字族的表外異體字。給字號查詢用：拿正字去查 rt 的異體組，扣掉教育部
// 字族已有的字，剩下的再逐一確認「真的沒有任何教育部字號」——有字號的那些
// 屬於教育部的另一個字族(rt 併組所致，見上面說明)，掛在這裡會誤導，排除。
// 正字通常自己就是組代表(29920 個正字裡有 29894 個是)，只取它當代表的那
// 一組；少數不是的(如 凵 C00513 在 rt 裡指向 𠙴)退而取它所屬的全部組。
async function outsideFamilyMembers(zhengChar, officialChars) {
  const { groups } = await rpc('variant', { char: zhengChar });
  const own = groups.filter((g) => g.head === zhengChar);
  const seen = new Set(officialChars);
  const cands = [];
  for (const g of (own.length ? own : groups)) {
    for (const m of g.members) {
      if (seen.has(m.char)) continue;
      seen.add(m.char);
      cands.push(m);
    }
  }
  if (!cands.length) return [];
  const refMap = await getMoeRefsMany(cands.map((c) => c.char));
  return cands.filter((c) => !refMap.get(c.char));
}

// 類別(正/異/附)與層級是**兩個獨立維度**，不能互推：三段式字號絕大多數
// 標的是「異」(全表 2371/2400)，附字反而九成八是兩段式。所以類別一律讀
// 資料裡教育部原始的那一欄(mdx 樣式碼 26，見 data/README.md)，層級才由
// 字號段數判斷。舊資料沒有類別欄時 cat 是空字串，退回只講層級。
const MOE_CAT_LABEL = { 正: '正字', 異: '異體', 附: '附錄字' };

// 教育部異體字字典的字號直鏈(dictView 的 ID 出自對照表，直達該字號頁面)
function moeRefLink(ref) {
  const a = document.createElement('a');
  a.className = 'char-detail-link';
  a.href = `https://dict.variants.moe.edu.tw/dictView.jsp?ID=${ref.id}`;
  a.target = '_blank';
  a.rel = 'noopener';
  // 帶上教育部標的類別(正/異/附)——同一個字常兼多重身份，光看字號分不出
  // 哪個是它當正字、哪個是它當某字的異體
  const label = MOE_CAT_LABEL[ref.cat];
  a.textContent = label ? `教育部異體字字典 ${ref.code}（${label}）` : `教育部異體字字典 ${ref.code}`;
  return a;
}

// ---- 字詳情 metadata 表格 ----
// 詳情面板的主體是一張固定欄位的「標籤｜值」兩欄表：每個字一律列出全部
// metadata 類別，查無的欄位顯示「—」而不是整塊消失——使用者要能一眼看出
// 「這個字有哪幾類資料、缺哪幾類」。各欄的值多為非同步查詢，先掛佔位列
// (「…」)，資料回來再填；佔位/填值都以 lastDetail 快照防舊結果污染新詳情。
function metaRow(table, label, opts = {}) {
  const row = document.createElement('div');
  row.className = 'meta-row';
  const lab = document.createElement('div');
  lab.className = 'meta-label';
  lab.append(label);
  // 推測性欄位(全字庫對照、字統網組字)掛「推測」小徽章，hover 說明比對方法
  // 與「請核對字形」的提醒——表格裡放不下整句說明文案，收進 tooltip
  if (opts.infer) {
    const badge = document.createElement('span');
    badge.className = 'badge-infer';
    badge.textContent = '推測';
    badge.dataset.tip = opts.infer;
    lab.appendChild(badge);
  }
  const val = document.createElement('div');
  val.className = 'meta-value';
  if (opts.pending) {
    val.classList.add('meta-none');
    val.textContent = '…';
  }
  row.append(lab, val);
  table.appendChild(row);
  return val;
}

// 列建好之後才知道這一欄是不是推測來的(字統网那列:查得到字號對照的 IDS
// 就不是推測,查不到才退回線上組字)——事後改列標籤並補掛「推測」徽章。
function metaRelabel(val, label, infer) {
  const lab = val.previousElementSibling;
  lab.replaceChildren(label);
  const badge = document.createElement('span');
  badge.className = 'badge-infer';
  badge.textContent = '推測';
  badge.dataset.tip = infer;
  lab.appendChild(badge);
}

function metaFill(val, ...nodes) {
  val.classList.remove('meta-none');
  val.replaceChildren(...nodes);
}

function metaNone(val, text = '—') {
  val.classList.add('meta-none');
  val.replaceChildren(text);
}

function metaMuted(text) {
  const s = document.createElement('span');
  s.className = 'meta-muted';
  s.textContent = text;
  return s;
}

function extLink(name, href) {
  const a = document.createElement('a');
  a.className = 'char-detail-link';
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = name;
  return a;
}

// 全字庫(CNS11643)推測對照：兩萬多個「CNS 有收、但沒有標準 Unicode」的字,
// 由 web/data/extract_cns.py 以完拆多重集比對＋字形點陣比對推測出其中約
// 1.3 萬字對應的全宋體 PUA 補充字(方法與抽樣驗證見該腳本檔頭)。官網字形
// 資訊頁的 URL 可由字碼直接算出:ID = 面數×65536 + 編碼十六進位值(由
// ID=278613 → 蜟 4-4055 反推,實測 2024 版官網對無 Unicode 字同樣適用)。
// 這是推測結果而非官方對照,文案必須帶「請核對字形」。
function cnsRefLink(code) {
  const [plane, hex] = code.split('-');
  const a = document.createElement('a');
  a.className = 'char-detail-link';
  a.href = `https://www.cns11643.gov.tw/wordView.jsp?ID=${Number(plane) * 65536 + parseInt(hex, 16)}`;
  a.target = '_blank';
  a.rel = 'noopener';
  // 列標籤已寫明「全字庫」，連結文字只留字碼本身
  a.textContent = `CNS ${code}`;
  return a;
}

// 字統網(zi.tools)的組字查詢：PUA 補充字沒有正式碼位，不能像已編碼字那樣
// 直鏈，但 zi.tools 收有大量「只有 IDS 描述、尚未編碼」的字目(全字庫 TE、
// IRG 工作集、喃字外字…)，且其 lookup API 能吃「純部件串」自行推斷 IDS 結構
// (糸殿 → ⿰糸殿)、CORS 全開可前端直連。部件串由 worker 的 ziparts op 算好
// (拆分部件經 vt 摺疊、PUA 部件遞迴展開成已編碼字，見 worker.js)。
// 查詢失敗或無候選回空陣列，由表格列顯示「—」——這是依賴第三方服務的
// 加值功能，不能讓它的可用性影響字詳情本體。detail 是呼叫端的 lastDetail 快照。
async function ziCandidates(char, detail) {
  const { parts } = await rpc('ziparts', { char });
  if (lastDetail !== detail || !parts.length) return [];
  const seen = new Set();
  const cands = [];
  for (const p of parts) {
    let res;
    try {
      res = await (await fetch(`https://zi.tools/api/lookup/portal/${encodeURIComponent(p)}`)).json();
    } catch {
      continue;
    }
    if (lastDetail !== detail) return [];
    const comps = [...p];
    for (const r of res.res ?? []) {
      // type 'zi' 的字串才是字目候選('lookup' 是它另附的部件檢索列表)；
      // 部件自己(查不出組合時 API 會把單字退回來)不算候選
      if (r.type !== 'zi' || typeof r.cont !== 'string' || comps.includes(r.cont)) continue;
      if (!seen.has(r.cont)) {
        seen.add(r.cont);
        cands.push(r.cont);
      }
    }
  }
  return cands.slice(0, 4);
}

function ziRefLink(cont) {
  const a = document.createElement('a');
  a.className = 'char-detail-link';
  a.href = `https://zi.tools/zi/${encodeURIComponent(cont)}`;
  a.target = '_blank';
  a.rel = 'noopener';
  // 條目文字獨立成 span 套漢字字型棧——IDS 結構符(⿰⿱…)系統 UI 字型
  // 多半沒有字形，要靠 FSung webfont 切片顯示(見 style.css 的 .ids-text)
  const ids = document.createElement('span');
  ids.className = 'ids-text';
  ids.textContent = cont;
  a.appendChild(ids);
  return a;
}

// 字統网的 IDS(ids.jsonl,按教育部字號查表,見 data.js 的 getIdsRefs)。
// 字統网的 IDS 是擴充寫法:#(…) 是筆畫序列描述的部件、[…]/{…} 是註記,
// 帶這些的條目 /zi/ 頁面不保證開得了,只顯示文字不給連結。ids 只有一個
// 已編碼字時是「字統网視為與該字同形」,連到那個字的頁面並明講。
function idsRefNode({ ids, code }) {
  const text = document.createElement('span');
  text.className = 'ids-text';
  text.textContent = ids;
  const single = [...ids].length === 1;
  const tip = single
    ? `字統网視為與「${ids}」同形（依教育部字號 ${code}），請核對字形`
    : `字統网的 IDS（依教育部字號 ${code}）`;
  if (/[#\[{]/.test(ids)) {
    text.classList.add('ids-plain');
    text.dataset.tip = `${tip}；含字統网的擴充寫法，非標準 IDS`;
    return text;
  }
  const a = document.createElement('a');
  a.className = 'char-detail-link';
  a.href = `https://zi.tools/zi/${encodeURIComponent(ids)}`;
  a.target = '_blank';
  a.rel = 'noopener';
  a.dataset.tip = tip;
  if (single) a.append('＝ ');
  a.appendChild(text);
  return a;
}

function showCharDetail(char, code, info) {
  lastDetail = { char, code, info };
  setSideView('detail');
  setCollapsed(false);
  // keypad 跟字詳情共用同一個捲動容器(panel-body)，捲動位置會留在切換前
  // 的地方——如果使用者剛才把鍵盤捲到很下面，新詳情的頂部(關閉鈕/大字)
  // 會被捲出畫面外，看起來像沒反應。每次顯示新詳情都捲回頂部。
  els.panelBody.scrollTop = 0;
  els.charDetail.replaceChildren();

  // 詳情可以直接關掉：桌面回到部件鍵盤(側欄常駐)；手機的側欄是底部
  // 抽屜，✕ 要把抽屜整個收起，不然「關掉詳情卻換成鍵盤繼續佔半屏」
  // 會讓人覺得面板關不掉。
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'char-detail-close';
  close.textContent = '✕';
  close.dataset.tip = '關閉詳情';
  close.addEventListener('click', (e) => {
    e.stopPropagation(); // 別冒泡到側欄的「收起條點擊展開」監聽器，否則又被展開
    setSideView('keypad');
    if (isMobile()) setCollapsed(true);
    // 關掉詳情＝回到結果列表視圖，網址去掉 c。用 replace 原地改寫，不新增
    // 歷史紀錄——不然「上一頁」又會回到剛關掉的詳情，感覺關不掉。
    if (focusedChar) {
      focusedChar = null;
      urlSettled = false;
      syncUrl(false);
    }
  });
  els.charDetail.appendChild(close);

  const big = document.createElement('div');
  big.className = 'char-detail-char';
  if (isPua(code)) big.classList.add('pua-char');
  big.textContent = char;
  els.charDetail.appendChild(big);

  // metadata 表格：欄位順序固定＝可信度遞減(碼位/字源 → 官方對照 → 離線
  // 推測 → 線上推斷 → 泛用搜尋)。各欄非同步查詢互不依賴，誰先回來誰先填,
  // 列的位置不變;填之前用 lastDetail 快照確認使用者沒點開別的字。
  const detail = lastDetail;
  const table = document.createElement('div');
  table.className = 'char-detail-table';
  els.charDetail.appendChild(table);

  // 碼位：PUA 補充字明確標示是私有碼位、非正式編碼(本站碼位查詢仍可用,
  // 也是分享這個字的唯一穩定寫法,所以照樣給出數值)
  const vCode = metaRow(table, '碼位');
  const mono = document.createElement('span');
  mono.className = 'meta-mono';
  mono.textContent = `U+${code.toString(16).toUpperCase()}`;
  if (isPua(code)) {
    mono.dataset.tip = '全宋體暫用的私有造字區碼位，不是正式 Unicode；本站可用它檢索碼位';
    metaFill(vCode, mono, metaMuted('私有碼位，尚未正式編碼'));
  } else {
    metaFill(vCode, mono);
  }

  // 字源：沿用結果區圖例的分類色點
  const vSrc = metaRow(table, '字源');
  const dot = document.createElement('span');
  dot.className = `legend-dot blk-${info.cls}`;
  const srcLabel = document.createElement('span');
  srcLabel.textContent = info.label;
  srcLabel.dataset.tip = info.desc;
  metaFill(vSrc, dot, srcLabel);

  const vSplit = metaRow(table, '拆分', { pending: true });
  const vMoe = metaRow(table, '教育部異體字字典', { pending: true });

  // 全字庫推測對照與字統網 IDS 只對 PUA 補充字有意義——已編碼字的
  // 全字庫/字統網入口都在「外部字典」列(以字直查,不需要推測)。
  // 字統網那列先當成「IDS」(按字號查表,不是推測);ids.jsonl 查無此字時才
  // 改名「字統网組字」、補掛推測徽章並退回線上組字查詢(見下方)。
  let vCns = null;
  let vZi = null;
  if (isPua(code)) {
    vCns = metaRow(table, '全字庫 CNS11643', {
      pending: true,
      infer: '由部件與字形比對推測的對應（extract_cns.py），未必同字，請以官網字形核對',
    });
    vZi = metaRow(table, '字統网 IDS', { pending: true });
  }

  const vDicts = metaRow(table, '外部字典');
  if (isPua(code)) {
    metaNone(vDicts, '無正式碼位，外部字典無法以字查詢');
  } else {
    metaFill(vDicts, ...EXTERNAL_DICTS.filter((dict) => !dict.moe)
      .map((dict) => extLink(dict.name, dict.url(char))));
  }

  // 教育部字號(moe/ 分片按需載入)：查到字號＝字號直鏈＋「查異體字」按鈕；
  // 查不到時退而查它歸在哪個字族之下(rt 的組代表字,見 outsideVariantFamilies)
  // ——已編碼字同時保留泛用的「以字搜尋」連結當退路。
  getMoeRefs(char).then((refs) => {
    if (lastDetail !== detail) return;
    if (refs) {
      metaFill(vMoe, ...refs.map(moeRefLink), ...moeFamilyButtons(refs, detail));
      return;
    }
    const fallback = [];
    if (!isPua(code)) {
      const moeDict = EXTERNAL_DICTS.find((dict) => dict.moe);
      fallback.push(extLink('以字搜尋', moeDict.url(char)));
    }
    if (fallback.length) metaFill(vMoe, metaMuted('未收此形'), ...fallback);
    else metaNone(vMoe, '未收此形');
    // 不寫「它是『某』的異體」——rt 同一組裡除了異體字形也有偏旁變形
    // (亻𠆢𠂉 都掛在 人 底下)，斷定成異體會說得太滿；只說歸在哪個字族下。
    // 一字可屬多組、多組代表字又可能同屬一個字族,refs 併起來由
    // moeFamilyButtons 一次去重。
    outsideVariantFamilies(char).catch(() => []).then((fams) => {
      if (lastDetail !== detail || !fams.length) return;
      metaFill(vMoe, metaMuted('未收此形，依全宋體異體表歸於'),
        ...moeFamilyButtons(fams.flatMap((f) => f.refs), detail), ...fallback);
    });
  });

  if (vCns) {
    getCnsRefs(char).then((codes) => {
      if (lastDetail !== detail) return;
      if (codes) metaFill(vCns, ...codes.map(cnsRefLink));
      else metaNone(vCns);
    }).catch(() => { if (lastDetail === detail) metaNone(vCns); });
  }
  if (vZi) {
    getIdsRefs(char).then((refs) => {
      if (lastDetail !== detail) return null;
      if (refs) {
        metaFill(vZi, ...refs.map(idsRefNode));
        return null;
      }
      metaRelabel(vZi, '字統网組字',
        '依拆分部件請字統网推斷 IDS 結構的即時查詢，未必同字，請核對字形');
      return ziCandidates(char, detail).then((cands) => {
        if (lastDetail !== detail) return;
        if (cands.length) metaFill(vZi, ...cands.map(ziRefLink));
        else metaNone(vZi);
      });
    }).catch(() => { if (lastDetail === detail) metaNone(vZi); });
  }

  // 拆分：表格列記拆法數，樹本身太寬、畫在表格下方。尊重「同字異拆」選項
  // (對應 AGENTS.md 黃金案例的 \主 行為)——未勾選只畫第一種拆法,列值提示
  // 還有幾種;勾選則全部左右並排。終端部件不畫樹,列值直接說明。
  const d = els.subdivide.checked;
  rpc('tree', { char }).then(({ trees: all }) => {
    if (lastDetail !== detail) return;
    if (!all.length) {
      metaNone(vSplit);
      return;
    }
    // '(不再分解)' 是 getTree 對終端部件的哨兵;'╳' 是拆分資料本身的佔位符
    // (dt 記作「字@╳」,exhaust 會原樣輸出)——兩者都不必畫樹
    if (all.length === 1 && (all[0].text === '(不再分解)' || all[0].text === '╳')) {
      metaFill(vSplit, metaMuted(all[0].text === '╳' ? '無拆分資料' : '終端部件，不再分解'));
      return;
    }
    const hint = all.length === 1
      ? '1 種拆法'
      : d ? `${all.length} 種拆法` : `${all.length} 種拆法（僅畫第一種，勾選「同字異拆」顯示全部）`;
    metaFill(vSplit, document.createTextNode(hint));
    const label = document.createElement('div');
    label.className = 'char-detail-label';
    label.textContent = '拆分';
    els.charDetail.appendChild(label);
    const wrap = document.createElement('div');
    wrap.className = 'split-trees';
    for (const t of (d ? all : all.slice(0, 1))) wrap.appendChild(buildSplitTree(char, t.text));
    els.charDetail.appendChild(wrap);
  });
}

// 即時 tooltip：原生 title 有內建約一秒的顯示延遲且無法調整，改用事件委託
// 的浮層，滑鼠移上去立刻顯示。位置定在字塊上方置中，貼近視窗邊緣時夾回來。
function setupTooltip() {
  document.addEventListener('mouseover', (e) => {
    const target = e.target.closest?.('[data-tip]');
    if (!target) {
      els.tooltip.classList.remove('show');
      return;
    }
    els.tooltip.textContent = target.dataset.tip;
    els.tooltip.classList.add('show');
    const r = target.getBoundingClientRect();
    const tr = els.tooltip.getBoundingClientRect();
    const x = Math.min(Math.max(4, r.left + r.width / 2 - tr.width / 2), window.innerWidth - tr.width - 4);
    const y = r.top - tr.height - 6;
    els.tooltip.style.left = `${x}px`;
    els.tooltip.style.top = `${y < 4 ? r.bottom + 6 : y}px`;
  });
}

let toastTimer;
function copyChar(ch, tip) {
  navigator.clipboard?.writeText(ch).catch(() => {});
  els.toast.textContent = tip ? `已複製「${ch}」 · ${tip}` : `已複製「${ch}」`;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 1200);
}

// 圖例只做顏色說明，不再是可點的分區篩選——所有區塊一律同時查詢
// (相容區除外，見 DEFAULT_FLAGS 的註解)。
function buildLegend() {
  els.legend.replaceChildren();
  for (const b of BLOCKS) {
    if (b.cls === 'cmp') continue;
    const item = document.createElement('span');
    item.className = `legend-chip blk-${b.cls}`;
    item.dataset.tip = b.desc;
    const dot = document.createElement('span');
    dot.className = 'legend-dot';
    item.append(dot, document.createTextNode(b.label));
    els.legend.appendChild(item);
  }
}

// 所有分類一次全部列出，不切換分頁。每個分類是一條 flex-wrap 的「文字流」：
// 分類名稱做成行內的小標籤，後面直接跟著該分類全部按鍵，讓內容盡量密集地
// 折行往下排，配合較小的按鍵尺寸，一屏能看到的部件數量最大化。
function makeKey(ch, tip) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'keypad-key';
  if (isPua(ch.codePointAt(0))) btn.classList.add('pua-char');
  if (tip) btn.dataset.tip = tip;
  btn.textContent = ch;
  btn.addEventListener('click', () => {
    insertAtCursor(els.input, ch);
    scheduleLiveSearch();
  });
  return btn;
}

function buildKeypad(categories) {
  els.keypadGrid.replaceChildren();
  const frag = document.createDocumentFragment();
  for (const cat of categories) {
    const section = document.createElement('div');
    section.className = 'keypad-cat';

    const title = document.createElement('span');
    title.className = 'keypad-cat-name';
    title.textContent = cat.name;
    section.appendChild(title);

    for (const ch of cat.rows.flat()) section.appendChild(makeKey(ch));
    frag.appendChild(section);
  }
  els.keypadGrid.appendChild(frag);
}

// 第二種鍵盤：214 個康熙部首依筆畫數排列(data/bt.json)。原本只有「部件分類」
// 一種鍵盤，使用者回報想要的部件不知道屬於哪一類就找不到(例如「厷」)；部首表
// 是使用者從紙本字典就熟悉的索引方式，畫數是查得到的客觀屬性，不必猜分類。
// 排版沿用分類鍵盤的「文字流」：畫數當行內小標籤，後面接該畫數的全部部首。
// 同一個部首的正形與附形(人亻、水氵氺)包在一個 .radpad-item 裡不被拆行，
// 附形用較淡的顏色，跟正形在視覺上分得開。
function buildRadicalPad(groups) {
  els.radpadGrid.replaceChildren();
  const frag = document.createDocumentFragment();
  for (const group of groups) {
    const section = document.createElement('div');
    section.className = 'keypad-cat';

    const title = document.createElement('span');
    title.className = 'keypad-cat-name';
    title.textContent = `${group.strokes} 畫`;
    section.appendChild(title);

    for (const rad of group.radicals) {
      const item = document.createElement('span');
      item.className = 'radpad-item';
      rad.forms.forEach((form, i) => {
        const tip = i === 0
          ? `部首 ${rad.no}　${form}（${group.strokes} 畫）`
          : `部首 ${rad.no}　${form}（${rad.forms[0]} 的附形）`;
        const key = makeKey(form, tip);
        if (i > 0) key.classList.add('keypad-key-alt');
        item.appendChild(key);
      });
      section.appendChild(item);
    }

    // 筆形部件(kt 的「筆畫」分類：㇒㇄𠃊…)接在部首後面。它們不是部首，但在
    // 拆分表裡是最基本的葉節點、用量極大(㇒ 就有 1273 個字用到)，只列 214 部首
    // 的話 1 畫組只剩「一丨丶丿乙亅」六顆，等於把最常用的一批部件擋在門外。
    if (group.strokeForms.length) {
      const tag = document.createElement('span');
      tag.className = 'radpad-subtag';
      tag.textContent = '筆形';
      section.appendChild(tag);
      for (const ch of group.strokeForms) section.appendChild(makeKey(ch, `筆形　${ch}（${group.strokes} 畫）`));
    }

    // 有口語名稱的偏旁變形(丬 将字旁、辶 走之底…)：radicals.js 有整套命名，
    // 使用者按名字就找得到；把還不在部首/筆形/簡化裡的那些收進來，hover 顯示
    // 名稱。名稱直接來自 bt.json(見 keypad.js)。
    if (group.namedForms.length) {
      const tag = document.createElement('span');
      tag.className = 'radpad-subtag';
      tag.textContent = '偏旁';
      section.appendChild(tag);
      for (const { form, name } of group.namedForms) {
        section.appendChild(makeKey(form, `${name}　${form}（${group.strokes} 畫）`));
      }
    }

    // 簡化形排在同組的末尾，前面加一個小標籤區隔。它們照**自己的**筆畫數
    // 歸組(马 在 3 畫，不是跟著馬 掛在 10 畫)——使用者是照眼前的字形數筆畫
    // 來找的，掛在繁體正形旁邊等於在 3 畫組裡找不到「马」。
    if (group.simplified.length) {
      const tag = document.createElement('span');
      tag.className = 'radpad-subtag';
      tag.textContent = '簡化';
      section.appendChild(tag);
      for (const rad of group.simplified) {
        const key = makeKey(rad.form, `部首 ${rad.no} ${rad.trad} 的簡化形　${rad.form}（${group.strokes} 畫）`);
        section.appendChild(key);
      }
    }
    frag.appendChild(section);
  }
  els.radpadGrid.appendChild(frag);
}

// 兩種鍵盤的切換。預設是「依部首筆畫」——畫數是查得到的客觀屬性，不必猜
// 部件屬於哪一類(部件分類鍵盤找不到東西正是使用者回報的問題)。刻意不記憶
// 選擇(整個 web/ 目前都沒有 localStorage，見 web/README.md 的「刻意先不做」
// 清單)，重新整理會回到部首筆畫。
function setPadView(view) {
  els.keypad.dataset.pad = view;
  els.padTabCat.classList.toggle('active', view === 'cat');
  els.padTabStroke.classList.toggle('active', view === 'stroke');
  els.padTabCat.setAttribute('aria-selected', String(view === 'cat'));
  els.padTabStroke.setAttribute('aria-selected', String(view === 'stroke'));
  els.padNote.textContent = view === 'stroke'
    ? '康熙 214 部首依筆畫數排列，另收拆分表的筆形部件（㇒㇄𠃊…）、有名字的偏旁（丬 将字旁、辶 走之底…）與簡化形，都排在各自的畫數底下（马 在 3 畫、馬 在 10 畫，兩邊都查得到）。找不到的部件可以改用它的部首來組——拆分會遞迴展開，例如「宀厶」一樣查得到「宏」（宏＝宀＋厷，厷＝𠂇＋厶）。'
    : '原作者 WFG 為這套拆分表訂的部件分類（字頭、包圍、部首類聚…），收的是拆分表實際用到的部件，只有繁體字形。不確定部件屬於哪一類時，改用「依部首筆畫」。';
  els.panelBody.scrollTop = 0;
}

// 手機上兩種鍵盤排列額外支援左右滑動切換(桌機用 pad-tab 兩顆分段按鈕就夠)：
// 抽屜矮、上面本來就是用手指操作鍵盤格，滑動比精準點兩顆小按鈕更順手。
// 用 touchmove 前幾筆位移判斷這次觸摸是水平滑動還是垂直捲動(鍵盤格本身
// 要能上下捲動)，只有判定為水平才 preventDefault 擋掉捲動，避免兩者打架。
function initPadSwipe() {
  let startX = null;
  let startY = null;
  let horizontal = null;
  els.keypad.addEventListener('touchstart', (e) => {
    if (els.keypad.classList.contains('no-radpad')) return; // 只有一種排法，沒東西可切
    const t = e.touches[0];
    startX = t.clientX;
    startY = t.clientY;
    horizontal = null;
  }, { passive: true });
  els.keypad.addEventListener('touchmove', (e) => {
    if (startX === null) return;
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    if (horizontal === null && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
      horizontal = Math.abs(dx) > Math.abs(dy);
    }
    if (horizontal) e.preventDefault();
  }, { passive: false });
  els.keypad.addEventListener('touchend', (e) => {
    if (startX === null) return;
    const dx = e.changedTouches[0].clientX - startX;
    startX = null;
    if (!horizontal || Math.abs(dx) < 60) return;
    const current = els.keypad.dataset.pad;
    if (dx < 0 && current === 'stroke') setPadView('cat');
    else if (dx > 0 && current === 'cat') setPadView('stroke');
  });
}

let composing = false;
let liveTimer;
let searchToken = 0;

function showBusy(el, text) {
  const spin = document.createElement('span');
  spin.className = 'spinner';
  el.replaceChildren(spin, document.createTextNode(text));
}

function doSearch(max, { settle = false, sync = true } = {}) {
  const raw = els.input.value;
  focusedChar = null; // 新查詢＝離開先前聚焦的字，網址不再帶 c
  if (sync) syncUrl(settle);
  const token = ++searchToken;
  if (!raw) {
    els.counter.textContent = '';
    clearOutput();
    return;
  }
  // 比對在 worker 執行緒跑(見頂部的 rpc)，主執行緒不會被凍住，spinner
  // 能正常轉；token 用來作廢過期的檢索回覆(使用者又打了字/清除/回退)。
  showBusy(els.counter, '檢索中…');
  runMatch(raw, max, token);
}

// 「檢索碼位」：整個輸入若是碼位寫法——U+4E00 / u+f0200 / 0x4E00 帶前綴，
// 或 4~6 位裸十六進位(如 4E00、F0200)——改走碼位查詢，不做部件比對。
// 裸十六進位不會跟部件查詢衝突：十六進位裡的 ASCII 字母與數字本來就不是
// 部件，這種輸入在部件查詢下只會得到空結果(A~F 還會被當成區塊旗標)。
// 前綴後的「+」也接受空格——手打分享連結 ?q=U+4E00 時「+」會被網址解碼成空格。
function parseCodepointQuery(raw) {
  const s = raw.trim();
  const m = s.match(/^(?:[Uu][+ ]?|[Xx][+ ]|0[Xx])([0-9A-Fa-f]{1,6})$/) || s.match(/^([0-9A-Fa-f]{4,6})$/);
  if (!m) return null;
  const cp = parseInt(m[1], 16);
  return cp <= 0x10FFFF ? cp : null;
}

// 碼位查詢的結果呈現：命中已收錄字(含 PUA 補充字與部件)時列出單一字塊；
// jump=true(按查詢/Enter/分享連結的完整查詢)時直接打開字詳情——即時查詢
// 的逐鍵更新不跳詳情，不然桌面上面板會隨打字亂切、手機上底部抽屜會彈出來
// 跟系統鍵盤互頂(setCollapsed(false) 會讓輸入框失焦)。
// 「已收錄」的判定：getIndex() 能換算出下標，且該 dt 條目的字頭就是這個字。
// 下標 1~10 是 A~J 旗標的保留列，不是真的字，排除；11~48 的保留列是鍵盤
// 部件(⺀、㇀ 之類)，屬於可查詢的合法目標。
async function renderCodepointResult(cp, token, jump) {
  const label = `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
  const { known, block } = await rpc('codepoint', { cp });
  if (token !== searchToken) return;
  if (!known) {
    clearOutput();
    els.counter.textContent = `碼位 ${label} 不在收錄範圍`;
    return;
  }
  const char = String.fromCodePoint(cp);
  const info = blockInfo(block);
  renderHits([{ char, code: cp, hit: 0, block }], false);
  els.counter.textContent = info.cls === 'sup'
    ? `碼位 ${label} → 「${char}」（補充字，暫用私有碼位）`
    : `碼位 ${label} → 「${char}」（${info.label}）`;
  if (jump) showCharDetail(char, cp, info);
}

// 「檢索字號」：整個輸入若是教育部異體字字典字號——A02353(正字)或
// A02353-004(異體/附字，後綴須照官方零埋 3 位)——改走字號反查，不做部件
// 比對。與裸十六進位碼位查詢零衝突：[A-C]開頭加 5 位數字若當十六進位讀
// 必然 > 0x10FFFF，parseCodepointQuery() 會回 null；N 不是十六進位字母。
// 裸正字號列出整個字族(正字＋全部異體/附字)，帶後綴的字號只列該字。
function parseMoeCodeQuery(raw) {
  const m = raw.trim().match(/^([ABCNabcn])(\d{5})((?:-\d{1,3}){0,2})$/);
  return m ? `${m[1].toUpperCase()}${m[2]}${m[3]}` : null;
}

// 教育部字號本身帶著層級：A01784(正字) → A01784-016(該正字的異體) →
// A01784-016-7(掛在那個異體之下的字形)。字族按字號排序，巢狀關係天生
// 相鄰(-016 後面就緊接著 -016-1…-016-7)，所以**不重新分組**，只把第三層
// 標示出來，層級關係與從屬對象放進字塊的 tooltip。
//
function moeCodeTip(code, cat, byCode) {
  const seg = code.split('-');
  const label = MOE_CAT_LABEL[cat] ?? (seg.length === 1 ? '正字' : '');
  const head = label ? `${code} ${label}` : code;
  if (seg.length < 3) return head;
  // 第三層再補一句它掛在誰底下——這是攤平顯示最容易被誤讀的地方
  const parent = seg.slice(0, 2).join('-');
  const parentChar = byCode.get(parent);
  return `${head}（掛在${parentChar ? `「${parentChar}」` : ''}${parent} 之下）`;
}

// 字號查詢的結果呈現。反查表是按需非同步載入的，回來後用 token 檢查這次
// 查詢是否已過期(使用者又打了字)。jump 的行為比照碼位查詢：確認查詢才
// 打開字詳情(裸正字號開正字的詳情)，即時查詢的逐鍵更新不跳。
async function renderMoeCodeResult(code, token, jump) {
  const res = await findMoeCode(code);
  if (token !== searchToken) return;
  const isZheng = code.length === 6; // 無後綴 = 正字號
  const found = res && (isZheng ? res.family.length > 0 : res.exact !== null);
  if (!found) {
    clearOutput();
    els.counter.textContent = `字號 ${code} 查無此字`;
    return;
  }
  // 少數字族(24/29920)裡同一個字掛兩個字號(官方同形字)，字塊去重顯示——
  // 點開詳情時正向表本來就會列出該字的全部字號
  const seen = new Set();
  const list = (isZheng ? res.family : [res.exact]).filter(({ char }) => !seen.has(char) && seen.add(char));
  const zhengChar = list[0].char;
  // 裸正字號還會補上「表外異體字」：教育部沒收、但全宋體異體表歸在同一個
  // 正字底下的字形(見 outsideFamilyMembers)。列在官方字族後面、樣式與提示
  // 都跟官方字頭區隔開，免得看起來像是教育部也收了這些形。
  const outside = isZheng ? await outsideFamilyMembers(zhengChar, list.map((f) => f.char)) : [];
  if (token !== searchToken) return;
  const cps = [...list.map(({ char }) => char.codePointAt(0)), ...outside.map((m) => m.code)];
  const { blocks } = await rpc('blocks', { cps });
  if (token !== searchToken) return;
  // 字族內每個字塊都帶自己的字號、類別與層級：
  // - 正字用精確命中的樣式(綠色粗體)凸顯，異體/附錄字用一般文字色，
  //   免得整族都是綠色粗體、看不出誰是頭
  // - 附錄字加一個右上角的「附」小標(全表才 2002 個，出現得很稀疏，
  //   標出來才知道它跟異體不同身份)
  // - 第三層(A01784-016-7)加 chip-sub 的前導點與縮字，表示它掛在前一個
  //   異體底下、不是正字的直接異體
  const byCode = new Map(res.family.map((f) => [f.code, f.char]));
  renderHits([
    ...list.map(({ char, code: mc, cat }, idx) => ({
      char,
      code: cps[idx],
      hit: cat === '正' || (!cat && mc.length === 6) ? 0 : 1,
      block: blocks[idx],
      tipNote: moeCodeTip(mc, cat, byCode),
      extra: [mc.split('-').length > 2 ? 'chip-sub' : '', cat === '附' ? 'chip-appendix' : '']
        .filter(Boolean).join(' '),
    })),
    ...outside.map((m, idx) => ({
      char: m.char,
      code: m.code,
      hit: 1, // 一般文字色；綠色粗體(hit 0)在字族列表裡留給正字
      block: blocks[list.length + idx],
      extra: 'hit-outside',
      tipNote: OUTSIDE_TIP,
      // rt 是「展示用異體表」，同一組裡除了異體字形，也包含偏旁變形
      // (人 的組收了 亻𠆢𠂉)，小標要講清楚，不要讓人以為全是異體字
      divider: idx === 0
        ? `表外異體 ${outside.length} 字（《教育部異體字字典》未收，依全宋體異體表歸入本字族，含偏旁變形）`
        : '',
    })),
  ], false);
  els.counter.textContent = isZheng
    ? `字號 ${code} → 「${zhengChar}」字族共 ${list.length} 字`
      + (outside.length ? `，另有表外異體 ${outside.length} 字` : '')
    : `字號 ${code} → 「${res.exact.char}」`;
  // 裸正字號跳正字的詳情、帶後綴跳該字——兩種情況都是 list[0]
  if (jump) showCharDetail(zhengChar, cps[0], blockInfo(blocks[0]));
}

async function runMatch(raw, max, token) {
  const cp = parseCodepointQuery(raw);
  if (cp !== null) {
    renderCodepointResult(cp, token, max >= FULL_MAX_RESULTS);
    return;
  }
  const moeCode = parseMoeCodeQuery(raw);
  if (moeCode !== null) {
    renderMoeCodeResult(moeCode, token, max >= FULL_MAX_RESULTS);
    return;
  }
  const d = els.subdivide.checked;
  const v = els.variant.checked;
  const u = els.ucodeOnly.checked;
  const query = hasBlockFlag(raw) ? raw : DEFAULT_FLAGS + raw;
  // elapsed 由 worker 量測，只含純比對時間，與原本主執行緒同步計算的口徑一致
  const { hits, elapsed } = await rpc('match', { query, v, d, u, max });
  if (token !== searchToken) return;
  // 精確命中排到最前面(如「木木」的「林」)；其餘維持拆分表原順序。
  // 這是 UI 層的顯示排序，不動 core.js 的比對結果本身。
  const ordered = [...hits.filter((h) => h.hit === 0), ...hits.filter((h) => h.hit !== 0)];
  const truncated = ordered.length > max;
  const shown = truncated ? ordered.filter((h, i) => h.hit === 0 || i < max) : ordered;
  renderHits(shown, truncated);
  const secs = (elapsed / 1000).toFixed(3);
  // core.js getMatch() 沿用 legacy 的 `out.length <= m` 哨兵設計：模糊命中
  // 最多收到 m+1 條，多出的一條只用來偵測「超過上限」。所以截斷時不能把
  // hits.length 當總數顯示(那只是被截斷的列表長度，恆為 501 之類)，要照
  // legacy 顯示「超過 m 字」。
  els.counter.textContent = truncated
    ? `「${raw}」超過 ${max} 字（${secs} 秒）`
    : `「${raw}」總計 ${hits.length} 字（${secs} 秒）`;
}

function runSearch() {
  clearTimeout(liveTimer); // 取消排程中的即時查詢，避免完整結果出來後又被蓋掉
  doSearch(FULL_MAX_RESULTS, { settle: true });
}

function scheduleLiveSearch() {
  if (!els.live.checked || composing) return;
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => doSearch(LIVE_MAX_RESULTS), LIVE_DEBOUNCE_MS);
}

// 部首名稱自動完成：輸入尾端若是某個名稱的開頭(「三」「三點」⊂「三點水」)，
// 在輸入框下方浮出候選清單，點擊或按 Tab 完成(↑↓ 選擇、Esc 關閉)。
// 名稱總共就百來個，1 個字就開始提示；但「木」「三」這類字本身就是
// 合法部件，所以尾端只匹配到 1 個字時，把「直接用這個字」放在第一位
// 當預設項——Tab 只會關掉候選繼續用原字，不會被劫持成轉換。
let suggestItems = [];
let suggestActive = 0;

function updateSuggestions() {
  const v = els.input.value;
  const found = [];
  for (const [name, ch] of RADICAL_ENTRIES) {
    // 找輸入尾端與名稱開頭的最長重疊(不含整個名稱——完整名稱已被自動轉換)
    for (let k = Math.min(name.length - 1, v.length); k >= 1; k--) {
      if (name.startsWith(v.slice(v.length - k))) {
        found.push({ name, ch, k });
        break;
      }
    }
  }
  found.sort((a, b) => b.k - a.k || a.name.localeCompare(b.name));
  // 同一部件常有多個名稱命中(簡繁拼寫、別名)，同一個目標部件只留一項
  const seen = new Set();
  suggestItems = found.filter((it) => !seen.has(it.ch) && seen.add(it.ch)).slice(0, 6);
  // 尾端只匹配到 1 個字：該字本身可能就是要找的部件，字面選項排第一；
  // 目標部件跟原字相同的名稱項(「木字旁」→木)沒有資訊量，一併濾掉
  if (suggestItems.length && suggestItems[0].k === 1) {
    const tail = v.slice(-1);
    suggestItems = suggestItems.filter((it) => it.ch !== tail);
    suggestItems.unshift({ name: `直接用「${tail}」`, ch: tail, k: 1, literal: true });
    suggestItems = suggestItems.slice(0, 7);
  }
  renderSuggestions();
}

function renderSuggestions() {
  suggestActive = 0;
  if (!suggestItems.length) {
    els.suggest.hidden = true;
    els.suggest.replaceChildren();
    return;
  }
  els.suggest.replaceChildren();
  suggestItems.forEach((it, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'suggest-item' + (idx === 0 ? ' active' : '');
    const name = document.createElement('span');
    name.textContent = it.name;
    const chSpan = document.createElement('span');
    chSpan.className = 'suggest-char';
    if (isPua(it.ch.codePointAt(0))) chSpan.classList.add('pua-char');
    chSpan.textContent = it.ch;
    btn.append(name, chSpan);
    // mousedown 會把焦點從輸入框搶走，preventDefault 保住焦點再處理點擊
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => acceptSuggestion(idx));
    els.suggest.appendChild(btn);
  });
  const hint = document.createElement('div');
  hint.className = 'suggest-hint';
  hint.textContent = 'Tab 完成 · ↑↓ 選擇 · Esc 關閉';
  els.suggest.appendChild(hint);
  els.suggest.hidden = false;
}

function highlightSuggestion(idx) {
  suggestActive = (idx + suggestItems.length) % suggestItems.length;
  els.suggest.querySelectorAll('.suggest-item').forEach((el, i) => {
    el.classList.toggle('active', i === suggestActive);
  });
}

function acceptSuggestion(idx) {
  const it = suggestItems[idx];
  if (!it) return;
  if (it.literal) {
    // 字面選項：輸入本來就是這個字，收起候選即可
    hideSuggestions();
    return;
  }
  const v = els.input.value;
  els.input.value = v.slice(0, v.length - it.k) + it.ch;
  hideSuggestions();
  scheduleLiveSearch();
}

function hideSuggestions() {
  suggestItems = [];
  els.suggest.hidden = true;
  els.suggest.replaceChildren();
}

// 偏旁口語名稱自動轉換：偵測輸入裡的「三點水」「豎心旁」等名稱(見
// radicals.js)，替換成對應部件並以 toast 回饋。IME 組字中不執行——
// 名稱通常在 compositionend 整詞上屏後才完整出現。
function convertRadicalNames() {
  let v = els.input.value;
  const done = [];
  for (const [name, ch] of RADICAL_ENTRIES) {
    if (v.includes(name)) {
      v = v.replaceAll(name, ch);
      done.push(`${name}→${ch}`);
    }
  }
  if (!done.length) return;
  els.input.value = v;
  els.toast.textContent = `已轉換 ${done.join('、')}`;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 1600);
}

function clearInput() {
  searchToken++; // 作廢排程中的檢索，避免清除後結果又冒出來
  hideSuggestions();
  els.input.value = '';
  els.counter.textContent = '';
  clearOutput();
  els.input.focus();
  syncUrl(false);
}

async function main() {
  buildLegend();
  setupTooltip();
  showBusy(els.status, '資料載入中（約 4MB，第一次開啟需要一點時間）…');
  try {
    // 資料載入與 matcher 建立都在 worker 側(見 worker.js)，這裡只拿
    // 兩種鍵盤佈局(kt/bt)與載入耗時回來
    // 部首筆畫鍵盤(bt.json)獨立載入，而且**失敗不影響其他功能**——查詢本身
    // 完全不依賴它。之前是跟 dt/rt/vt 一起在 worker 的 init 回傳，部署後瀏覽器
    // 快取到舊版 worker.js(init 只回 kt)，parseRadicalPad(undefined) 一丟例外
    // 就整個 main() 中止，連查詢都不能用；現在最壞情況只是退回分類鍵盤。
    const [{ kt, ms }, bt] = await Promise.all([
      rpc('init'),
      loadRadicalTable('./data/').catch(() => null),
    ]);
    buildKeypad(parseKeypad(kt));
    if (bt && bt.kangxi) {
      buildRadicalPad(parseRadicalPad(bt));
      setPadView('stroke');
    } else {
      els.keypad.classList.add('no-radpad');
      setPadView('cat');
      els.padNote.textContent = '部首筆畫鍵盤載入失敗（data/bt.json 讀不到），已改用部件分類鍵盤；查詢功能不受影響。';
    }
    els.status.textContent = `資料載入完成（${ms} ms）`;
  } catch (err) {
    els.status.textContent = `資料載入失敗：${err.message}`;
    return;
  }

  els.search.addEventListener('click', runSearch);
  // 選項變更立即反映到網址(replace)並重跑即時查詢；
  // 「同字異拆」同時刷新開著的字詳情(拆分樹的數量跟著這個選項變)
  for (const el of [els.variant, els.subdivide, els.ucodeOnly]) {
    el.addEventListener('change', () => {
      syncUrl(false);
      scheduleLiveSearch();
      if (el === els.subdivide && lastDetail && els.sidePanel.dataset.view === 'detail') {
        showCharDetail(lastDetail.char, lastDetail.code, lastDetail.info);
      }
    });
  }
  window.addEventListener('popstate', applyStateFromUrl);
  // 「\字」語法已移除——查到字後直接點字塊就能看拆分詳情，語法冗餘；
  // 舊版 ?mode=tree 分享連結仍由 applyStateFromUrl() 相容處理。
  els.input.addEventListener('input', () => {
    if (!composing) {
      convertRadicalNames();
      updateSuggestions();
    }
    scheduleLiveSearch();
  });
  // 使用者把焦點放回輸入框：桌面自動切回部件鍵盤(字詳情要看時再點字塊)；
  // 手機上系統輸入法鍵盤即將彈出，底部抽屜自動收起讓位，
  // 避免兩個「鍵盤」同時佔滿下半屏。
  els.input.addEventListener('focus', () => {
    if (isMobile()) setCollapsed(true);
    else setSideView('keypad');
  });
  els.input.addEventListener('compositionstart', () => { composing = true; });
  els.input.addEventListener('compositionend', () => {
    composing = false;
    convertRadicalNames();
    updateSuggestions();
    scheduleLiveSearch();
  });
  els.input.addEventListener('blur', () => hideSuggestions());
  els.input.addEventListener('keydown', (e) => {
    // 自動完成候選開著時，Tab/↑↓/Esc 先給候選清單用
    if (suggestItems.length) {
      if (e.key === 'Tab') {
        e.preventDefault();
        acceptSuggestion(suggestActive);
        return;
      }
      if (e.key === 'ArrowDown') { e.preventDefault(); highlightSuggestion(suggestActive + 1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); highlightSuggestion(suggestActive - 1); return; }
      if (e.key === 'Escape') { hideSuggestions(); return; }
    }
    if (e.key === 'Enter') {
      hideSuggestions();
      clearTimeout(liveTimer);
      runSearch();
    }
    if (e.key === 'Escape') clearInput();
  });
  els.clear.addEventListener('click', clearInput);
  els.padTabCat.addEventListener('click', () => setPadView('cat'));
  els.padTabStroke.addEventListener('click', () => setPadView('stroke'));
  initPadSwipe();
  els.sideTabKeypad.addEventListener('click', () => setSideView('keypad'));
  els.sideTabDetail.addEventListener('click', () => setSideView('detail'));
  // 展開時只有「收起」小按鈕會觸發收合(面板本體是鍵盤,不能整塊都是開關)；
  // 收起後剩下的小條整塊都可以點擊展開。
  els.togglePanel.addEventListener('click', (e) => {
    e.stopPropagation();
    setCollapsed(!els.sidePanel.classList.contains('collapsed'));
  });
  els.sidePanel.addEventListener('click', () => {
    if (els.sidePanel.classList.contains('collapsed')) setCollapsed(false);
  });
  // 手機(窄螢幕)上鍵盤是底部抽屜，預設收起，要用時再點開
  if (window.matchMedia('(max-width: 60rem)').matches) setCollapsed(true);
  // 先 focus 再還原 URL 狀態——focus 會把右側切回鍵盤，
  // 順序反了會蓋掉舊版 ?mode=tree 連結剛打開的字詳情
  els.input.focus();
  // 開啟分享連結時，還原 ?q=…&v/d/u 狀態並直接執行查詢
  applyStateFromUrl();
}

main();
