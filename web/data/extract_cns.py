#!/usr/bin/env python3
"""從全字庫(CNS11643)開放資料推測「PUA 補充字 → CNS 字碼」對照表,產生 cns.jsonl。

背景:CNS11643 收有兩萬多個沒有標準 Unicode 的字(全字庫把它們映到自家的
第 15 平面私用碼,見 CNS2UNICODE_Unicode 15.txt——那套私用碼與全宋體的
PUA 是兩個互不相干的命名空間,絕不可互查)。這支腳本用兩道獨立的比對把
它們對應到本專案 dt 裡的全宋體 PUA 補充字:

1. 完拆多重集比對(WFG「完拆比對法」的離線版):
   - CNS 開放資料的部件表(CNS_component.txt)每字給一串部件代號,但 517 個
     部件代號裡 502 個的 Unicode 欄是全字庫自家私用碼,無法直接對照。
     解法:不看代號的字面意義,改用「有標準 Unicode、我們 dt 也有收」的
     約 7.7 萬字當訓練集,以約束傳播反解每個部件代號在「dt 終端部件空間」
     的多重集(單部件字直接得解,多部件字扣掉已知部件取殘差,多數決投票,
     迭代至收斂;只用未知部件恰好出現一次的乾淨案例)。
   - 我們這邊:每個字沿 dt 遞迴完全展開成終端部件多重集。展開**不做 vt
     摺疊**(vt 是「輸入→拆分表用字」的單向映射,拿來摺疊拆分內容會產生
     王→玉→…→王 這類循環,曾實測導致 6% 的字簽名錯亂),同字異拆(@/!)
     的每個分支組合各算一份簽名(封頂 24 種),用呼叫棧防循環。
   - 校準(拿訓練集自測):recall 90.1%,唯一候選正確率 97.6%。
2. 字形點陣比對(獨立驗證+消歧):
   - 兩邊字型都有字形(全宋體 FSung-F/X vs 全字庫 TW-Sung-Plus),各渲染
     128px、二值化、裁去空白、縮到 64×64 算 IoU。同字/異字分布是清楚的
     雙峰(錯位對照 mean 0.19/p99 0.31,真配對 mean 0.84)。
   - 部件比對唯一候選:IoU ≥ 0.45 才收(擋掉像「際/陵」這種部件多重集
     恰好相同的誤配;0.45–0.75 帶抽樣 36 組目檢全為同字,低分只是書風差異)。
   - 部件比對多候選:取 IoU 最高者,須 ≥ 0.60 且領先第二名 ≥ 0.15(抽樣
     24 組目檢全為同字)。
   - 一個 PUA 字可配到多個 CNS 碼(全字庫本就有近重複字碼),依 IoU 降冪
     保留至多 3 個。

2026-05 資料實跑結果:20,658 個無 Unicode 的 CNS 字裡,13,166 個 PUA 字
配到 13,243 個 CNS 碼(75 字帶多碼)。配不到的主因:該字不在 dt、部件
代號沒學全、或字形/簽名驗證不過(寧缺勿誤)。

輸出格式(cns.jsonl,一行一筆,按碼位排序):
    ["<PUA字>", "<CNS字碼1>", "<CNS字碼2>", ...]
CNS 字碼是「面-十六進位編碼」(如 14-7874);官網字形資訊頁的 URL 可由
字碼算出:https://www.cns11643.gov.tw/wordView.jsp?ID=<面數*65536+編碼值>
(實測 2024 版官網;由 ID=278613 → 蜟 4-4055 反推,無 Unicode 字同樣適用)。

需要的輸入(皆不進 repo):
  - CNS 開放資料目錄(--cns-dir):至少要有
      Properties/CNS_component.txt
      MapingTables/Unicode/CNS2UNICODE_Unicode {BMP,2,3,15}.txt
    來源:data.gov.tw「CNS11643中文標準交換碼全字庫」,或使用者收集的
    https://github.com/free-fonts-npm/TW-CNS11643-Fonts (2026-05-05/ 子目錄)。
  - 全字庫宋體 Plus 字型(--tw-font):TW-Sung-Plus-*.ttf(渲染全字庫私用碼字形)。
  - 全宋體字型目錄(--fsung-dir):deps/fonts/(FSung-F.ttf 蓋 U+F0200–FFFFF、
    FSung-X.ttf 蓋 Plane 16;版本必須與 dt.jsonl 相同,見 AGENTS.md 約束 5)。

相依:pip install pillow numpy fonttools

用法:
  python3 web/data/extract_cns.py --cns-dir <path> --tw-font <path>
"""
import argparse
import json
import sys
from collections import Counter, defaultdict
from itertools import product
from pathlib import Path

HERE = Path(__file__).parent


# ---------- dt 展開(與 web/core.js 的 getIndex 同一套算術) ----------

def make_get_index(dt):
    def get_index(c):
        if c < 0x3400: i = 0
        elif c <= 0x4DBF: i = c + 0x1E31
        elif c < 0x4E00: i = 0
        elif c <= 0x9FFF: i = c - 0x4DCF
        elif c < 0xF900: i = 0
        elif c <= 0xFAD9: i = c + 0x95B1
        elif c < 0x20000: i = 0
        elif c <= 0x2A6DF: i = c - 0x1940F
        elif c < 0x2A700: i = 0
        elif c <= 0x2EBEF: i = c - 0x1942F
        elif c <= 0x2EE5F: i = c - 0x1707F
        elif c < 0x2F800: i = 0
        elif c <= 0x2FA1F: i = c - 0x16775
        elif c < 0x30000: i = 0
        elif c <= 0x323AF: i = c - 0x1A83F
        elif c <= 0x3347F: i = c - 0x1A5CF
        elif c < 0xF0200: i = 0
        elif c <= 0x1090EB: i = c - 0xD6F55
        else: i = 0
        if i == 0:
            for j in range(48, 0, -1):
                if dt[j] and ord(dt[j][0]) == c:
                    return j
            return 0
        return i if i < len(dt) else 0
    return get_index


def branches(row):
    """dt 一列 → 各分支的部件列表('@'/'!' 都是分支分隔,語意差異在此不重要)"""
    out, cur = [], []
    for ch in row[1:]:
        if ch in '@!':
            out.append(cur); cur = []
        else:
            cur.append(ch)
    out.append(cur)
    return [b for b in out if b] or [[]]


class Expander:
    """終端部件多重集展開。不做 vt 摺疊(見檔頭),棧防循環(循環點當終端)。"""

    CAP = 24  # 每字最多保留幾種分支組合簽名

    def __init__(self, dt):
        self.dt = dt
        self.get_index = make_get_index(dt)
        self.memo1 = {}
        self.memoA = {}

    def row_of(self, ch):
        i = self.get_index(ord(ch))
        if i > 10 and i < len(self.dt) and self.dt[i] and self.dt[i][0] == ch:
            return self.dt[i]
        return None

    def in_dt(self, cp):
        return self.row_of(chr(cp)) is not None

    def expand1(self, ch, stack=frozenset()):
        """首分支展開 → 單一多重集(部件代號學習用)"""
        if ch in self.memo1: return self.memo1[ch]
        if ch in stack: return Counter([ch])
        row = self.row_of(ch)
        if not row:
            r = Counter([ch]); self.memo1[ch] = r; return r
        b = branches(row)[0]
        if b == ['╳'] or not b:
            r = Counter([ch]); self.memo1[ch] = r; return r
        s2 = stack | {ch}
        r = Counter()
        for w in b:
            r += self.expand1(w, s2)
        if not stack:  # 棧相關的循環截斷結果不寫 memo,避免污染
            self.memo1[ch] = r
        return r

    def expand_all(self, ch, stack=frozenset()):
        """全分支展開 → 多重集列表(索引用;首分支簽名必在其中)"""
        if ch in self.memoA: return self.memoA[ch]
        if ch in stack: return [Counter([ch])]
        row = self.row_of(ch)
        if not row:
            r = [Counter([ch])]; self.memoA[ch] = r; return r
        s2 = stack | {ch}
        outs = []
        for b in branches(row):
            if b == ['╳'] or not b:
                outs.append(Counter([ch]))  # ╳ 分支=「不再分解」這個替代拆法
                continue
            parts = [self.expand_all(w, s2) for w in b]
            n = 1
            for p in parts:
                n *= len(p)
            if n > self.CAP:
                parts = [p[:1] for p in parts]
            for combo in product(*parts):
                c = Counter()
                for x in combo:
                    c += x
                outs.append(c)
                if len(outs) >= self.CAP: break
            if len(outs) >= self.CAP: break
        seen, res = set(), []
        for c in outs:
            k = tuple(sorted(c.items()))
            if k not in seen:
                seen.add(k); res.append(c)
        if not stack:
            self.memoA[ch] = res
        return res


# ---------- CNS 開放資料 ----------

def load_kv(path):
    out = {}
    for line in open(path, encoding='utf-8'):
        p = line.rstrip('\n').split('\t')
        if len(p) >= 2 and p[0]:
            out[p[0]] = p[1]
    return out


def load_cns(cns_dir):
    cns_dir = Path(cns_dir)
    # 部件代號只按逗號切,「10;127」這類分號複合代號整個當一個代號去學
    # (分號語意不明,拆開相加實測會灌水簽名、recall 下降)
    comp = {k: [c for c in v.split(',') if c]
            for k, v in load_kv(cns_dir / 'Properties' / 'CNS_component.txt').items()}
    uni_dir = cns_dir / 'MapingTables' / 'Unicode'
    cns2uni = {}
    for name in ['CNS2UNICODE_Unicode BMP.txt', 'CNS2UNICODE_Unicode 2.txt', 'CNS2UNICODE_Unicode 3.txt']:
        cns2uni.update(load_kv(uni_dir / name))
    cns2pua = load_kv(uni_dir / 'CNS2UNICODE_Unicode 15.txt')  # 無標準 Unicode 的字
    return comp, cns2uni, cns2pua


def learn_components(train, expander):
    """約束傳播學出每個部件代號在 dt 終端空間的多重集"""
    known = {}
    for rounds in range(1, 15):
        votes = defaultdict(Counter)
        for ids, ch in train:
            tgt = expander.expand1(ch)
            unk = [c for c in ids if c not in known]
            if len(unk) != 1:  # 只用未知部件恰好出現一次的乾淨案例
                continue
            u = unk[0]
            rem = Counter(tgt)
            bad = False
            for c in ids:
                if c == u: continue
                for w, n in known[c].items():
                    if rem[w] < n:
                        bad = True; break
                    rem[w] -= n
                if bad: break
            if bad: continue
            votes[u][tuple(sorted((+rem).items()))] += 1
        added = 0
        for u, vs in votes.items():
            if u in known: continue
            best, n = vs.most_common(1)[0]
            tot = sum(vs.values())
            if (n >= 2 and n / tot >= 0.6) or (tot == 1 and rounds > 5):
                known[u] = Counter(dict(best)); added += 1
        if not added:
            break
    return known


# ---------- 字形比對 ----------

class GlyphMatcher:
    SIZE = 128

    def __init__(self, fsung_dir, tw_font):
        from PIL import ImageFont
        from fontTools.ttLib import TTFont
        fsung_dir = Path(fsung_dir)
        self.fonts = []  # [(cmap, PIL font)],依序找第一個有字形的
        for name in ['FSung-F.ttf', 'FSung-X.ttf']:
            p = fsung_dir / name
            self.fonts.append((TTFont(p, lazy=True).getBestCmap(),
                               ImageFont.truetype(str(p), self.SIZE)))
        self.tw_cmap = TTFont(tw_font, lazy=True).getBestCmap()
        self.tw_font = ImageFont.truetype(str(tw_font), self.SIZE)
        self.cache = {}

    def _render(self, ch, font):
        import numpy as np
        from PIL import Image, ImageDraw
        S = self.SIZE
        img = Image.new('L', (S * 2, S * 2), 255)
        ImageDraw.Draw(img).text((S // 2, S // 2), ch, font=font, fill=0)
        a = np.array(img) < 128
        ys, xs = a.nonzero()
        if len(ys) == 0:
            return None
        a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        im = Image.fromarray((a * 255).astype('uint8')).resize((64, 64), Image.LANCZOS)
        return np.array(im) > 100

    def ours(self, ch):
        key = ('o', ch)
        if key not in self.cache:
            g = None
            for cmap, font in self.fonts:
                if ord(ch) in cmap:
                    g = self._render(ch, font); break
            self.cache[key] = g
        return self.cache[key]

    def tw(self, hexpua):
        key = ('t', hexpua)
        if key not in self.cache:
            cp = int(hexpua, 16)
            self.cache[key] = self._render(chr(cp), self.tw_font) if cp in self.tw_cmap else None
        return self.cache[key]

    @staticmethod
    def iou(a, b):
        if a is None or b is None:
            return None
        u = (a | b).sum()
        return (a & b).sum() / u if u else 0.0


# ---------- 主流程 ----------

UNIQ_IOU = 0.45   # 唯一候選的字形門檻
MULTI_IOU = 0.60  # 多候選消歧:最佳者門檻
MARGIN = 0.15     # 多候選消歧:須領先第二名
MAX_CODES = 3     # 一個 PUA 字最多保留幾個 CNS 碼

PUA_LO, PUA_HI = 0xF0200, 0x1090EB  # 全宋體補充字範圍(同 core.js getBlock)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--cns-dir', required=True, help='CNS 開放資料目錄(含 Properties/ 與 MapingTables/)')
    ap.add_argument('--tw-font', required=True, help='TW-Sung-Plus-*.ttf 路徑')
    ap.add_argument('--fsung-dir', default=str(HERE / '..' / '..' / 'deps' / 'fonts'),
                    help='全宋體字型目錄(預設 deps/fonts/)')
    ap.add_argument('--out', default=str(HERE / 'cns.jsonl'))
    args = ap.parse_args()

    dt = [json.loads(l) for l in open(HERE / 'dt.jsonl', encoding='utf-8')]
    ex = Expander(dt)
    comp, cns2uni, cns2pua = load_cns(args.cns_dir)

    # 訓練集:有標準 Unicode、dt 有收、有部件資料
    train = []
    for code, uni in cns2uni.items():
        ids = comp.get(code)
        if not ids: continue
        cp = int(uni, 16)
        if not ex.in_dt(cp): continue
        train.append((ids, chr(cp)))
    print(f'訓練字數: {len(train)}', file=sys.stderr)

    known = learn_components(train, ex)
    print(f'學到部件代號: {len(known)} / {len({c for ids, _ in train for c in ids})}', file=sys.stderr)

    def cns_sig(code):
        ids = comp.get(code)
        if not ids: return None
        c = Counter()
        for cid in ids:
            if cid not in known:
                return None
            c += known[cid]
        return tuple(sorted(c.items()))

    # 校準自測(部署前的健檢:掉出這個範圍表示資料或程式出了問題)
    idxA = defaultdict(set)
    for i in range(49, len(dt)):
        if not dt[i]: continue
        ch = dt[i][0]
        row = ex.row_of(ch)
        if not row or branches(row)[0] == ['╳']: continue
        for c in ex.expand_all(ch):
            idxA[tuple(sorted(c.items()))].add(ch)
    total = have = rec = uniq = uc = 0
    for code, uni in cns2uni.items():
        cp = int(uni, 16)
        if not ex.in_dt(cp) or not comp.get(code): continue
        total += 1
        s = cns_sig(code)
        if s is None: continue
        have += 1
        cands = idxA.get(s, set())
        ch = chr(cp)
        if ch in cands: rec += 1
        if len(cands) == 1:
            uniq += 1
            if ch in cands: uc += 1
    print(f'校準: 可比對 {have}/{total}; recall {rec/have:.1%}; 唯一候選正確率 {uc/max(uniq,1):.1%}'
          f'(參考值 90.1% / 97.6%)', file=sys.stderr)

    # 實配 + 字形驗證/消歧
    gm = GlyphMatcher(args.fsung_dir, args.tw_font)
    stats = Counter()
    result = defaultdict(list)  # pua char -> [(code, iou)]
    for code in cns2pua:
        if not comp.get(code):
            stats['no_comp'] += 1; continue
        s = cns_sig(code)
        if s is None:
            stats['no_sig'] += 1; continue
        cands = [c for c in idxA.get(s, set()) if PUA_LO <= ord(c) <= PUA_HI]
        if not cands:
            stats['no_cand'] += 1; continue
        tg = gm.tw(cns2pua[code])
        if tg is None:
            stats['no_tw_glyph'] += 1; continue
        scored = sorted(((gm.iou(gm.ours(c), tg), c) for c in cands
                         if gm.iou(gm.ours(c), tg) is not None), reverse=True)
        if not scored:
            stats['no_our_glyph'] += 1; continue
        best_v, best_ch = scored[0]
        if len(cands) == 1:
            if best_v >= UNIQ_IOU:
                result[best_ch].append((code, best_v)); stats['uniq_ok'] += 1
            else:
                stats['uniq_rejected'] += 1
        else:
            second = scored[1][0] if len(scored) > 1 else 0.0
            if best_v >= MULTI_IOU and best_v - second >= MARGIN:
                result[best_ch].append((code, best_v)); stats['multi_ok'] += 1
            else:
                stats['multi_ambig'] += 1
    print(f'配對統計: {dict(stats)}', file=sys.stderr)

    rows = []
    for ch, lst in result.items():
        lst.sort(key=lambda x: -x[1])
        rows.append([ch] + [code for code, _ in lst[:MAX_CODES]])
    rows.sort(key=lambda r: ord(r[0]))
    with open(args.out, 'w', encoding='utf-8') as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f'寫出 {args.out}: {len(rows)} 字 / {sum(len(r) - 1 for r in rows)} 個 CNS 碼', file=sys.stderr)


if __name__ == '__main__':
    main()
