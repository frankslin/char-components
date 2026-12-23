// 全宋體 × BabelStone Han 未編碼字對照頁。資料是 data/bsh.jsonl(由
// data/extract_bsh.py 產生，格式見該檔檔頭)：
//   ["<全宋體PUA字>", "<BabelStone字或IVS序列>", <IoU>, "<路線>", <tier>, <結構分>]
// 這頁獨立於部件檢索主頁，不載入 dt/rt 等大表。

const PAGE_SIZE = 120;
const ROUTE_LABEL = { ids: '部件', glyph: '字形', ivs: 'IVS' };
const ROUTE_TIP = {
  ids: 'BabelStone IDS 部件多重集對上本站拆分資料，再以字形相似度驗證',
  glyph: '無部件候選，以字形最近鄰找到（相似度 ≥ 0.75）',
  ivs: 'BabelStone 異體字序列(IVS)的字形，比基底字預設字形更像這個補充字(只有輪廓幾乎相同才自動接受)',
};

const els = {
  status: document.getElementById('status'),
  grid: document.getElementById('grid'),
  pager: document.getElementById('pager'),
  sort: document.getElementById('sort'),
  find: document.getElementById('find'),
};

const cpOf = (s) => [...s].map((c) => c.codePointAt(0));
const hex = (cp) => cp.toString(16).toUpperCase().padStart(4, '0');
// IVS 序列顯示成「U+基底」換行「+VS」，免得在卡片裡從碼位中間斷開
const seqLabel = (s) => cpOf(s).map((cp, i) => `${i ? '\n+' : 'U+'}${hex(cp)}`).join('');

let rows = [];
let page = 0;

// 字型切片到貨後 Chrome 有時不重排、方框卡住(見 app.js 的 reshapeAfterFontLoad)，
// 同樣用 --font-nudge 翻轉字號強迫重建回退狀態。
let nudge = 0;
document.fonts.addEventListener('loadingdone', () => {
  nudge = (nudge % 10) + 1;
  document.documentElement.style.setProperty('--font-nudge', String(1 + nudge * 0.002));
});

function checked(name) {
  return new Set([...document.querySelectorAll(`input[name="${name}"]:checked`)].map((x) => x.value));
}

// 篩選框：貼字(任一側的字，含 IVS 基底字)或碼位(U+F5A87 / F5A87 / E080)
function matcher(q) {
  q = q.trim();
  if (!q) return null;
  const hexes = q.toUpperCase().split(/[\s,，、]+/)
    .map((t) => t.replace(/^U\+/, ''))
    .filter((t) => /^[0-9A-F]{4,6}$/.test(t))
    .map((t) => parseInt(t, 16));
  const cps = new Set(hexes.length ? hexes : cpOf(q).filter((cp) => cp > 0x20));
  return (r) => cpOf(r[0]).some((cp) => cps.has(cp)) || cpOf(r[1]).some((cp) => cps.has(cp));
}

const SORTS = {
  fsung: null, // 資料本身已按全宋體碼位排序
  bsh: (a, b) => {
    const x = cpOf(a[1]); const y = cpOf(b[1]);
    return x[0] - y[0] || (x[1] ?? 0) - (y[1] ?? 0);
  },
  score: (a, b) => b[2] - a[2],
  'score-asc': (a, b) => a[2] - b[2],
};

function currentRows() {
  const routes = checked('route');
  const tiers = checked('tier');
  const m = matcher(els.find.value);
  const out = rows.filter((r) => routes.has(r[3]) && tiers.has(String(r[4])) && (!m || m(r)));
  const s = SORTS[els.sort.value];
  return s ? out.sort(s) : out;
}

function glyphCell(text, cls, label, href) {
  const cell = document.createElement(href ? 'a' : 'div');
  cell.className = 'bsh-cell';
  if (href) cell.href = href;
  const g = document.createElement('span');
  g.className = `bsh-glyph ${cls}`;
  g.textContent = text;
  const l = document.createElement('span');
  l.className = 'bsh-code';
  l.textContent = label;
  cell.append(g, l);
  return cell;
}

function card(r) {
  const [fs, bs, score, route, tier] = r;
  const el = document.createElement('div');
  el.className = `bsh-card${tier === 2 ? ' tier2' : ''}`;
  const pair = document.createElement('div');
  pair.className = 'bsh-pair';
  const fsHex = `U+${hex(fs.codePointAt(0))}`;
  pair.append(
    glyphCell(fs, 'pua-char', fsHex, `./?q=${encodeURIComponent(fsHex)}`),
    glyphCell(bs, 'bsh-font', seqLabel(bs)),
  );
  pair.firstChild.title = '全宋體 — 點擊在部件檢索開啟字詳情';
  pair.lastChild.title = route === 'ivs' ? 'BabelStone Han 異體字序列' : 'BabelStone Han PUA';
  const meta = document.createElement('div');
  meta.className = 'bsh-meta';
  const rt = document.createElement('span');
  rt.className = `bsh-route route-${route}`;
  rt.textContent = ROUTE_LABEL[route];
  rt.title = ROUTE_TIP[route];
  const sc = document.createElement('span');
  sc.className = 'bsh-score';
  sc.textContent = score.toFixed(2);
  sc.title = '字形點陣相似度(IoU)' + (r[5] == null ? '' : `；結構分 ${r[5].toFixed(2)}`);
  meta.append(rt, sc);
  if (tier === 2) {
    const b = document.createElement('span');
    b.className = 'badge-infer';
    b.textContent = '待覆核';
    b.title = '部件、結構或字形證據不足，請自行核對字形';
    meta.append(b);
  }
  el.append(pair, meta);
  return el;
}

function render() {
  const list = currentRows();
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  page = Math.min(page, pages - 1);
  const slice = list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const nFs = new Set(list.map((r) => r[0])).size;
  els.status.textContent = `${list.length} 組配對（全宋體 ${nFs} 字）` +
    (pages > 1 ? `，第 ${page + 1} / ${pages} 頁` : '');
  els.grid.replaceChildren(...slice.map(card));
  renderPager(pages);
}

function renderPager(pages) {
  els.pager.replaceChildren();
  if (pages <= 1) return;
  const btn = (label, p, disabled, current) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.disabled = disabled;
    if (current) b.className = 'btn-primary';
    b.addEventListener('click', () => { page = p; render(); window.scrollTo({ top: els.grid.offsetTop - 80 }); });
    return b;
  };
  els.pager.append(btn('‹ 上一頁', page - 1, page === 0));
  // 頁碼：首尾＋目前頁前後兩頁，中間以 … 省略
  let last = -1;
  for (let p = 0; p < pages; p++) {
    if (p === 0 || p === pages - 1 || Math.abs(p - page) <= 2) {
      if (last >= 0 && p - last > 1) {
        const gap = document.createElement('span');
        gap.textContent = '…';
        els.pager.append(gap);
      }
      els.pager.append(btn(String(p + 1), p, false, p === page));
      last = p;
    }
  }
  els.pager.append(btn('下一頁 ›', page + 1, page === pages - 1));
}

async function main() {
  try {
    const res = await fetch('./data/bsh.jsonl');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    rows = (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch (e) {
    els.status.textContent = `資料載入失敗：${e.message}`;
    return;
  }
  const reset = () => { page = 0; render(); };
  document.querySelectorAll('.bsh-controls input[type=checkbox]').forEach((x) => x.addEventListener('change', reset));
  els.sort.addEventListener('change', reset);
  let t;
  els.find.addEventListener('input', () => { clearTimeout(t); t = setTimeout(reset, 200); });
  render();
}

main();
