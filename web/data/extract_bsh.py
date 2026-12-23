#!/usr/bin/env python3
"""推測「全宋體 PUA 補充字 ↔ BabelStone Han 的 PUA 字/IVS 字形」對照表,產生 bsh.jsonl。

背景:BabelStone Han(Andrew West 維護,字形源自文鼎,Arphic Public License)
也收了一批 Unicode 未編碼的字,放在 BMP 私用區 U+E080–F8DE(BabelStone Han
PUA,1.484 版 4,960 字);另外在 Basic/Extra 裡用 IVS(基底字+VS17…)收了
兩千多個「可統一的字形變體」。全宋體的補充字在 15/16 平面。兩邊碼位不重疊,
但也沒有任何對應關係,而且兩邊都會回收重用碼位(BabelStone 官網原話:
"the code points in BabelStone Han PUA are not stable")——所以對照只能靠
字的內容去推,且必須鎖定兩邊的版本。

三條路線:

1. PUA,IDS 路線:BabelStone 的 IDS_PUA.TXT 給每個 PUA 字一條 IDS。IDS 解析成
   樹,每個部件沿 dt 完全展開成終端部件多重集(IDS 裡的 BSH PUA 部件用它自己
   的 IDS 遞迴;減筆符「㇯」做多重集減法),跟 dt 索引(與 extract_cns.py 同
   一套 Expander)比對找候選。多重集不記位置,「部件相同、位置不同」的字
   (如 噴/賭、菩/英)會一起被撈進來,所以候選再過三道驗證:
   - 結構對齊:IDS 的第一層部件與 dt 的第一層部件逐個對齊比較(相同或經
     vt 摺疊相同=1,不同就往下遞迴,拆不下去就是 0,不退回筆畫層;⿲⿳ 三部件
     也試 (AB)C/A(BC) 兩種分組)。只對根節點是 ⿰⿱⿲⿳ 的 IDS 評分——包圍、
     疊合結構 dt 的部件順序與分組不固定(⿺辶⿱夂𠮷 ↔ dt「迼夂」),低分不代表
     錯。兩邊切法不同、根本對不齊時記為「無法對齊」,是中性的,不當反證;
     但根節點是減筆「㇯」、鏡像「⿾」、旋轉「⿿」的,部件多重集本身就靠不住
     (㇯日一=日去掉中橫,多重集恰等於「口」),要求 IoU ≥ 0.5。上游有十來條
     格式不合的 IDS(如 ⿰ 後跟三個部件),退回不看結構的部件相加。
   - 字形點陣 IoU:兩套字型筆形不同,同字 IoU 常只有 0.3–0.6。
   - 校準:拿 BabelStone IDS.TXT 的已編碼字對 dt 自測(--ids-txt,可省略),
     2026-09 實測 recall 96.3%、唯一候選正確率 98.7%——兩邊拆分體系很相容。
   - 部件層比對:把 IDS 的葉部件串與 dt 字各自沿 dt 往下展開(不展開到純
     筆畫),看能否化成同一個部件多重集。終端部件多重集相同、但只在筆畫層
     相同的(幸/𲹨、世/⺾𰀄、十/丄、林/𣥐)就對不上。已編碼字自測通過 98.5%。
   - 收錄規則(2026-09 按結構分×IoU 分段各抽 30 組目檢,再經使用者逐字回報
     U+F0277、U+F084E、U+F093B、U+F539A、U+F54E8、U+F59EB、U+F0352 等錯配修訂):
       根節點是減筆/鏡像/旋轉(且無其他可用 IDS):IoU ≥ 0.5 → tier 1。
       左右/上下結構對齊但不一致(< 0.95):IoU ≥ 0.5 → tier 1(多是 dt 另一種
         切法,抽樣幾乎全對),否則捨棄(噴/賭、菩/英這類)。
       部件層對不上:IoU ≥ 0.5 → tier 1,≥ 0.35 → tier 2,否則捨棄。
       筆畫很少(dt 終端 ≤ 6 筆,如 由/占):部件、結構都靠不住,IoU ≥ 0.6
         才 tier 1,≥ 0.25 → tier 2。
       其餘(結構一致或無法對齊):IoU ≥ 0.35、或唯一候選且 ≥ 0.30 → tier 1;
         結構一致時 ≥ 0.25 → tier 2(抽樣約八成對)。
     每個 BabelStone 字在所有候選中取 (tier, IoU) 最好的一個。
2. PUA,字形路線:沒被路線 1 收的字(無候選、IDS 含「？」、1.484 新字等),
   直接在全宋體全部 PUA 字形的點陣索引裡找最近鄰。全宋體有十萬字,形近字
   很多,top1 的 IoU 落在 0.3–0.6 的大多是不相干的形近字,0.6–0.75 約一半是
   近形異體,只有 ≥ 0.75 可靠(tier 1),不設待覆核。
3. IVS 路線:Basic/Extra 的 cmap format 14 裡、字形不同於預設字形的序列,
   渲染該字形,候選取「dt 簽名與基底字相同的全宋體 PUA 字」加點陣最近鄰
   前 10 名,先要求 IoU ≥ 0.35 且比「同一候選 vs 預設字形」高出 0.1(確定
   像的是這個變體、而不是基底字本身)。IVS 是可統一的變體,真正對得上的
   全宋體字結構應與基底字幾乎相同——整字點陣 IoU 分不出「車口/虫日」這種
   每個部件只差一兩筆的誤配(曾出現 U+108487 車口 ↔ 蚎+VS18,IoU 0.53),
   結構相似度(基底字對候選,dt 遞迴對齊)也幫不上:使用者回報的 具(FE00)、
   挿/𢠿/𪳵(E0101)、桯(U+F5A87 右上角)等錯配,差異都在一兩筆之內,部件與
   整字點陣都分辨不出。所以只有輪廓幾乎一樣(IoU ≥ 0.85,多半是同一套字形)
   才自動收(tier 1);其餘結構相似度 ≥ 0.8 的列為待覆核(tier 2),再低就捨棄。
   基底字限 CJK 表意文字(帶圈數字等 FE00 序列會誤配到實心圓,排除)。

最後,一個全宋體字若被多個 BabelStone 字配中(tier 1),只留最好的一組
(路線 ids > glyph > ivs,再比 IoU),其餘降為待覆核(IoU ≥ 0.85 的近重複字除外)。

有 400 多組 IoU ≥ 0.9、輪廓幾乎一模一樣——看起來全宋體有一部分補充字的
字形取自 BabelStone(或兩者同源)。

輸出格式(bsh.jsonl,一行一筆,按全宋體碼位、再按 BabelStone 端排序):
    ["<全宋體PUA字>", "<BabelStone字或IVS序列>", <IoU>, "<路線>", <tier>, <結構分>]
  路線:"ids" / "glyph" / "ivs";tier:1=自動接受,2=待覆核;結構分見上
  (ids 路線對不齊、glyph 路線沒有結構資訊時為 null)。
  一個全宋體字可能對到多個 BabelStone 字(反之亦然),各佔一行。

需要的輸入(皆不進 repo,只取 GitHub 上的發布檔——BabelStone 官網已停止維護):
  --bsh-dir 目錄內放:
    BabelStoneHanPUA.ttf、IDS_PUA.TXT
        gh release download PUAv1.484 -R babelstone/babelstonehan-ufo \\
            -p BabelStoneHanPUA.ttf -p IDS_PUA.TXT
    BabelStoneHanBasic.ttf、BabelStoneHanExtra.ttf
        gh release download v18.0.1 -R babelstone/babelstonehan-ufo \\
            -p BabelStoneHanBasic.ttf -p BabelStoneHanExtra.ttf
  --ids-txt(可省,只用來校準):https://github.com/babelstone/IDS 的 IDS.TXT
    (由 Web Archive 重建的官網快照;2026-09 用的是 commit d6b06ca,
    File Date 2025-06-27)。注意其中 {1}{2}… 註解標的 BSH PUA 碼位是舊版的,
    不可當 1.484 碼位用,本腳本不解析它們。
  --fsung-dir:deps/fonts/(版本必須與 dt.jsonl 相同,見 AGENTS.md 約束 5)。

相依:pip install pillow numpy fonttools freetype-py
用法:python3 web/data/extract_bsh.py --bsh-dir <path> [--ids-txt <path>]
跑一次約 2 分鐘(大部分花在渲染全宋體十萬個 PUA 字形建點陣索引)。
"""
import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from itertools import product
from pathlib import Path

from extract_cns import Expander, GlyphMatcher, branches, PUA_LO, PUA_HI

HERE = Path(__file__).parent

CAP = 24  # 每字最多保留幾種簽名(同 Expander.CAP)

PUA_OK, PUA_OK_UNIQ, PUA_REVIEW = 0.35, 0.30, 0.25  # 路線 1 的 IoU 門檻
STRUCT_SAME = 0.95                                  # 路線 1:結構一致
PUA_MISALIGNED_OK = 0.50                            # 路線 1:結構不一致時的 IoU 門檻
GLYPH_OK = 0.75                                     # 路線 2
SIMPLE_STROKES, SIMPLE_OK = 6, 0.60                 # 路線 1:筆畫很少的字
IVS_MIN, IVS_MARGIN = 0.35, 0.10                    # 路線 3 的 IoU 前提
IVS_SAME = 0.85                                     # 路線 3:輪廓幾乎一樣才自動收
IVS_STRUCT_REVIEW = 0.80                            # 路線 3:待覆核的結構門檻

# 人工排除:使用者在 web/bsh.html 目檢判定為錯配的配對,「全宋體碼位 BabelStone 碼位
# (IVS 為 基底+VS)」。按配對而不是按字排除:同一個全宋體字常另有一組正確配對
# (如 F5D7E↔E935 對、F5D7E↔701D+E0101 錯)。碼位綁定目前的全宋體與 BabelStone
# 版本,任一方改版後要重新核對這份名單。
MANUAL_REJECT = {tuple(int(x, 16) for x in line.replace('+', ' ').split()) for line in """
F0352 F1F0
F0352 F537
F0442 E96C
F093B F20F
F124E F480
F168D 5349+FE00
F16EF F4EB
F1742 514F+E0102
F2B48 E2A4
F2B99 EAFB
F2B99 EAFC
F5542 ECA3
F59EB E4C0
F5D7E 701D+E0101
F7A06 E1CD
F848B E0DF
F8E7E 5167+FE00
F9FF0 5794+E0100
FA8D5 F443
FB1DB F320
FDFF5 E181
FE5C9 E7AB
FE878 E3F1
FF8E8 F0D7
100E77 E7B8
101343 F1C6
10314B 7950+FE00
103735 EB92
107837 E773
108953 F77F
108953 F788
10795F 48B4+E0101
""".strip().splitlines()}  # 2026-09-30


# ---------- IDS ----------

ARITY = {c: 2 for c in '⿰⿱⿴⿵⿶⿷⿸⿹⿺⿻⿼⿽㇯'}
ARITY.update({'⿲': 3, '⿳': 3, '⿾': 1, '⿿': 1, '〾': 1})  # ⿾鏡像 ⿿旋轉 〾表意變體


def parse_ids(path):
    """IDS 檔 → {碼位: [IDS 字串...]}(去掉 ^…$ 與地區標記)"""
    out = {}
    for line in open(path, encoding='utf-8-sig'):
        if not line.startswith('U+'):
            continue
        p = line.rstrip('\r\n').split('\t')
        alts = [m.group(1) for f in p[2:] if (m := re.match(r'\^(.*)\$', f))]
        # 少數條目把兩種寫法寫在同一欄(「⿱夭井 or ⿱天井」),拆成兩個備選
        out[int(p[0][2:], 16)] = [x.strip() for a in alts for x in a.split(' or ')]
    return out


def parse_tree(s):
    """IDS 字串 → 樹:葉是單字,內部節點是 (結構符, [子樹...])。格式不合回傳 None。"""
    toks = re.findall(r'\{\d+\}|.', s)
    pos = 0

    def node():
        nonlocal pos
        t = toks[pos]; pos += 1
        if t in ARITY:
            return (t, [node() for _ in range(ARITY[t])])
        return t
    try:
        n = node()
    except IndexError:
        return None
    return n if pos == len(toks) else None


class IdsSigner:
    """IDS 樹 → dt 終端部件空間的多重集簽名列表"""

    def __init__(self, ex, pua_ids):
        self.ex, self.pua_ids = ex, pua_ids

    def char(self, ch, stack):
        if ch == '？' or ch.startswith('{'):  # 未知部件/舊版 PUA 參照:放棄
            return None
        cp = ord(ch)
        if 0xE000 <= cp <= 0xF8FF:  # BSH PUA 部件:用它自己的 IDS 遞迴
            if cp in stack or cp not in self.pua_ids:
                return None
            r = self.alts(self.pua_ids[cp], stack | {cp})
            return [Counter(dict(k)) for k in r] if r else None
        return self.ex.expand_all(ch)

    def node(self, n, stack):
        if isinstance(n, str):
            return self.char(n, stack)
        op, kids = n
        parts = []
        for k in kids:
            r = self.node(k, stack)
            if not r:
                return None
            parts.append(r)
        if op == '㇯':  # 減筆:A 減去 B,B 必須包含在 A 裡
            out = [a - b for a in parts[0] for b in parts[1]
                   if all(a[w] >= c for w, c in b.items())]
            return out[:CAP] or None
        n = 1
        for p in parts:
            n *= len(p)
        if n > CAP:
            parts = [p[:1] for p in parts]
        outs = []
        for combo in product(*parts):
            c = Counter()
            for x in combo:
                c += x
            outs.append(c)
            if len(outs) >= CAP:
                break
        return outs

    def flat(self, s, stack):
        """格式不合的 IDS(上游有十來條,如 ⿰ 後面跟了三個部件):退回不看
        結構、直接把所有部件相加(減筆符無法處理,放棄)"""
        toks = [t for t in re.findall(r'\{\d+\}|.', s) if t not in ARITY and t != ' ']
        if '㇯' in s or not toks:
            return None
        return self.node(('⿰', toks), stack)

    def alts(self, alts, stack=frozenset()):
        res, seen = [], set()
        for a in alts:
            t = parse_tree(a)
            for c in (self.node(t, stack) if t is not None else self.flat(a, stack)) or []:
                k = tuple(sorted(c.items()))
                if k not in seen:
                    seen.add(k); res.append(k)
        return res or None


# ---------- 結構相似度 ----------

class Structure:
    """dt 第一層部件逐個對齊的遞迴相似度(0–1)。

    sim(a, b):兩字相同或經 vt 摺疊相同 = 1;否則取「兩邊各一種同長度的第一層
    拆法、逐個部件遞迴相似度的平均」,拆不下去就是 0(不退回筆畫層)。
    ids(cp, ch):BSH PUA 字的 IDS 樹對 dt 字;兩邊切法對不齊時回傳 None。
    """
    DEPTH = 3

    def __init__(self, ex, vt, pua_ids):
        self.ex, self.vt, self.pua_ids = ex, vt, pua_ids
        self.memo = {}

    ALIAS = {'⻏': '阝'}  # IDS 左右耳都寫 阝,dt 右耳用 ⻏

    def fold(self, c):
        c = self.ALIAS.get(c, c)
        seen = set()
        while c in self.vt and c not in seen:
            seen.add(c); c = self.vt[c]
        return c

    def parts(self, ch):
        row = self.ex.row_of(ch)
        return [b for b in branches(row) if b and b != ['╳']] if row else []

    def sim(self, a, b, depth=0):
        if a == b or self.fold(a) == self.fold(b):
            return 1.0
        if (a, b) in self.memo:
            return self.memo[a, b]
        best = 0.0  # 不同的部件不退回筆畫層比較:幸/𲹨 拆到底筆畫完全相同
        if depth < self.DEPTH:
            for pa in self.parts(a):
                for pb in self.parts(b):
                    if len(pa) == len(pb):
                        best = max(best, sum(self.sim(x, y, depth + 1)
                                             for x, y in zip(pa, pb)) / len(pa))
        self.memo[a, b] = best
        return best

    def tree(self, n, ch, depth=0):
        if isinstance(n, str):
            if len(n) != 1 or n == '？':
                return None
            if 0xE000 <= ord(n) <= 0xF8FF:  # BSH PUA 部件:換成它的 IDS 樹
                t = parse_tree(self.pua_ids.get(ord(n), [''])[0])
                return self.tree(t, ch, depth) if t is not None and depth < self.DEPTH else None
            return self.sim(n, ch, depth)
        op, kids = n
        if op in '⿾⿿〾㇯':  # 鏡像/旋轉/變體/減筆:無從對齊
            return None
        cands = [kids, self.flatten(n)]
        if len(kids) == 3:  # ⿲⿳ABC 也可能被 dt 拆成 (AB)C 或 A(BC)
            sub = {'⿲': '⿰', '⿳': '⿱'}[op]
            cands += [[(sub, kids[:2]), kids[2]], [kids[0], (sub, kids[1:])]]
        elif op not in '⿰⿱':  # 包圍/疊合結構 dt 的部件順序不固定(⿺𠃊⺊ ↔ dt「⺊𠃊」)
            cands.append(kids[::-1])
        best = None
        for cand in cands:
            for pb in self.parts(ch):
                if len(pb) == len(cand):
                    sc = [self.tree(k, p, depth + 1) for k, p in zip(cand, pb)]
                    v = sum(0.5 if x is None else x for x in sc) / len(sc)  # 子樹對不齊給中間值
                    best = v if best is None else max(best, v)
        return best

    @staticmethod
    def flatten(n):
        """同一種左右/上下結構的巢狀(⿰A⿰BC)攤平成 [A, B, C],對齊 dt 的多部件列"""
        op, kids = n
        out = []
        for k in kids:
            if not isinstance(k, str) and k[0] == op and op in '⿰⿱':
                out += Structure.flatten(k)
            else:
                out.append(k)
        return out

    def xparts(self, ch):
        """可再展開的拆法:拆出來全是筆畫的不展開(否則又退化成筆畫層比較)"""
        return [p for p in self.parts(ch) if not all(not self.parts(x) for x in p)]

    def comp_match(self, left, right, budget=6000):
        """部件層比對:兩串部件各自可沿 dt 往下展開(但不展開到純筆畫),能否化成
        同一個多重集(經 vt 摺疊)。IDS 與 dt 拆分深淺不同(𰿚 ↔ 門夕)也對得上,
        而 幸/𲹨、世/⺾𰀄、十/丄 這種只在筆畫層相同的就對不上。
        拿 babelstone/IDS 的已編碼字對 dt 自測:98.5% 通過。"""
        left, right = list(left), list(right)
        steps = [budget]

        def go(L, R):
            steps[0] -= 1
            if steps[0] < 0:
                return False
            fr = Counter(self.fold(x) for x in R)
            L2 = []
            for x in L:
                f = self.fold(x)
                if fr[f] > 0:
                    fr[f] -= 1
                else:
                    L2.append(x)
            fl = Counter(self.fold(x) for x in L) - Counter(self.fold(x) for x in L2)
            R2 = []
            for x in R:
                f = self.fold(x)
                if fl[f] > 0:
                    fl[f] -= 1
                else:
                    R2.append(x)
            if not L2 and not R2:
                return True
            if not L2 or not R2:
                return False
            for X, Y, swap in ((L2, R2, False), (R2, L2, True)):
                c = X[0]
                for p in self.xparts(c):
                    nx = list(p) + X[1:]
                    if (go(Y, nx) if swap else go(nx, Y)):
                        return True
            return False

        if go(left, right):
            return True
        # 被比對的字本身(根)一定可以展開,即使拆出來全是筆畫(𠃐 = 乙乙)
        return len(right) == 1 and any(go(left, list(p)) for p in self.parts(right[0]))

    def ids_leaves(self, t, depth=0):
        """IDS 樹的葉部件串;BSH PUA 部件換成它自己 IDS 的葉。有未知部件回傳 None"""
        if isinstance(t, str):
            if len(t) != 1 or t == '？':
                return None
            if 0xE000 <= ord(t) <= 0xF8FF:
                sub = parse_tree(self.pua_ids.get(ord(t), [''])[0]) if depth < self.DEPTH else None
                return self.ids_leaves(sub, depth + 1) if sub is not None else None
            return [t]
        out = []
        for k in t[1]:
            r = self.ids_leaves(k, depth)
            if r is None:
                return None
            out += r
        return out

    def ids_components(self, cp, ch):
        """BSH PUA 字的任一條 IDS 與 dt 字在部件層對得上?無可用 IDS 時 None"""
        res = None
        for s in self.pua_ids.get(cp, []):
            t = parse_tree(s)
            if t is None or isinstance(t, str) or t[0] in self.SPECIAL_ROOTS:
                continue
            lv = self.ids_leaves(t)
            if lv is None:
                continue
            res = bool(res) or self.comp_match(lv, [ch])
        return res

    ALIGNED_ROOTS = '⿰⿱⿲⿳'  # dt 對這幾種結構的部件順序、分組才可靠
    SPECIAL_ROOTS = '⿾⿿〾㇯'  # 鏡像/旋轉/變體/減筆

    def ids(self, cp, ch):
        """回傳 (結構分或 None, 是否為特殊結構)。
        只有根節點是左右/上下結構時才給分:包圍、疊合結構 dt 常用另一種分組
        (⿺辶⿱夂𠮷 ↔ dt「迼夂」),低分不代表錯,一律當無法對齊(None)。"""
        best, special = None, False
        for s in self.pua_ids.get(cp, []):
            t = parse_tree(s)
            if t is None or isinstance(t, str):
                continue
            if t[0] in self.SPECIAL_ROOTS:
                special = True
                continue
            if t[0] not in self.ALIGNED_ROOTS:
                continue
            v = self.tree(t, ch)
            if v is not None:
                best = v if best is None else max(best, v)
        return best, special


# ---------- 字形點陣索引(路線 2、3) ----------

class RasterIndex:
    """全宋體全部 PUA 字形:32×32 模糊灰階向量(找近鄰)+ 64×64 二值(算 IoU)"""
    S = 96

    def __init__(self, fsung_dir):
        import numpy as np
        from PIL import ImageFont
        from fontTools.ttLib import TTFont
        cps, vecs, bits = [], [], []
        for name in ['FSung-F.ttf', 'FSung-X.ttf']:
            p = Path(fsung_dir) / name
            cmap = TTFont(p, lazy=True).getBestCmap()
            font = ImageFont.truetype(str(p), self.S)
            for cp in sorted(cmap):
                if not (PUA_LO <= cp <= PUA_HI):
                    continue
                r = self.render_char(chr(cp), font)
                if r is not None:
                    cps.append(cp); vecs.append(r[0]); bits.append(r[1])
        self.np = np
        self.cps = np.array(cps)
        self.vecs = np.stack(vecs)
        self.bits = np.stack(bits)
        self.pos = {cp: i for i, cp in enumerate(cps)}

    @classmethod
    def normalize(cls, a):
        import numpy as np
        from PIL import Image, ImageFilter
        ys, xs = a.nonzero()
        if len(ys) == 0:
            return None
        a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        im = Image.fromarray((a * 255).astype('uint8'))
        b = np.array(im.resize((64, 64), Image.LANCZOS)) > 100
        v = np.asarray(im.resize((32, 32), Image.LANCZOS).filter(ImageFilter.GaussianBlur(1.2)),
                       dtype=np.float32).ravel()
        v -= v.mean()
        n = np.linalg.norm(v)
        return (v / n if n else v), b

    @classmethod
    def render_char(cls, ch, font):
        import numpy as np
        from PIL import Image, ImageDraw
        S = cls.S
        img = Image.new('L', (S * 2, S * 2), 255)
        ImageDraw.Draw(img).text((S // 2, S // 2), ch, font=font, fill=0)
        return cls.normalize(np.array(img) < 128)

    @classmethod
    def render_glyph(cls, font, glyphset, name):
        """按字形名渲染(IVS 字形沒有自己的碼位,PIL 又不支援 VS,只能這樣)"""
        from fontTools.pens.freetypePen import FreeTypePen
        pen = FreeTypePen(glyphset)
        glyphset[name].draw(pen)
        S = cls.S
        sc = S / font['head'].unitsPerEm
        return cls.normalize(pen.array(width=S * 2, height=S * 2,
                                       transform=(sc, 0, 0, sc, S // 2, S // 2)) > 0.5)

    def iou(self, b, cp):
        o = self.bits[self.pos[cp]]
        u = (b | o).sum()
        return float((b & o).sum() / u) if u else 0.0

    def nearest(self, v, k=10):
        sim = self.vecs @ v
        return [int(self.cps[j]) for j in self.np.argpartition(-sim, k)[:k]]


def is_ideograph(cp):
    return (0x3400 <= cp <= 0x9FFF or 0xF900 <= cp <= 0xFAFF
            or 0x20000 <= cp <= 0x3FFFF)


# ---------- 主流程 ----------

def pua_tier(iou, st, special, cm, simple, uniq):
    """路線 1 的收錄規則(門檻來源見檔頭):回傳 1/2,或 0=捨棄"""
    ok = iou >= PUA_OK or (uniq and iou >= PUA_OK_UNIQ)
    if special and st is None:  # 只有減筆/鏡像之類的寫法:部件多重集靠不住
        return 1 if iou >= PUA_MISALIGNED_OK else 0
    if st is not None and st < STRUCT_SAME:  # 左右/上下結構對齊但不一致
        return 1 if iou >= PUA_MISALIGNED_OK else 0
    if cm is False:           # 部件層對不上(只有筆畫層相同)
        return 1 if iou >= PUA_MISALIGNED_OK else 2 if iou >= PUA_OK else 0
    if simple and iou < SIMPLE_OK:  # 筆畫很少:部件/結構都靠不住,看字形
        return 2 if iou >= PUA_REVIEW else 0
    if st is None:            # 兩邊切法對不齊:中性
        return 1 if ok else 0
    return 1 if ok else 2 if iou >= PUA_REVIEW else 0


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--bsh-dir', required=True,
                    help='放 BabelStoneHan{PUA,Basic,Extra}.ttf 與 IDS_PUA.TXT 的目錄')
    ap.add_argument('--ids-txt', help='babelstone/IDS 的 IDS.TXT(只用來校準,可省)')
    ap.add_argument('--fsung-dir', default=str(HERE / '..' / '..' / 'deps' / 'fonts'))
    ap.add_argument('--out', default=str(HERE / 'bsh.jsonl'))
    args = ap.parse_args()
    bsh = Path(args.bsh_dir)

    from fontTools.ttLib import TTFont

    dt = [json.loads(l) for l in open(HERE / 'dt.jsonl', encoding='utf-8')]
    ex = Expander(dt)
    idx = defaultdict(set)
    for i in range(49, len(dt)):
        if not dt[i]:
            continue
        ch = dt[i][0]
        row = ex.row_of(ch)
        if not row or branches(row)[0] == ['╳']:
            continue
        for c in ex.expand_all(ch):
            idx[tuple(sorted(c.items()))].add(ch)

    pua_ids = parse_ids(bsh / 'IDS_PUA.TXT')
    signer = IdsSigner(ex, pua_ids)
    struct = Structure(ex, json.load(open(HERE / 'vt.json', encoding='utf-8')), pua_ids)

    if args.ids_txt:
        have = rec = uniq = uc = 0
        for cp, alts in parse_ids(args.ids_txt).items():
            if not ex.in_dt(cp):
                continue
            sigs = signer.alts(alts)
            if not sigs:
                continue
            have += 1
            cands = set().union(*(idx.get(s, set()) for s in sigs))
            rec += chr(cp) in cands
            if len(cands) == 1:
                uniq += 1; uc += chr(cp) in cands
        print(f'校準: 可比對 {have}; recall {rec/have:.1%}; 唯一候選正確率 {uc/max(uniq,1):.1%}'
              f'(參考值 96.3% / 98.7%)', file=sys.stderr)

    rows = []
    stats = Counter()

    # 路線 1:PUA,IDS + 字形驗證
    pua_font = bsh / 'BabelStoneHanPUA.ttf'
    pua_cmap = TTFont(pua_font, lazy=True).getBestCmap()
    bsh_pua = sorted(cp for cp in pua_cmap if 0xE000 <= cp <= 0xF8FF)
    missing = [cp for cp in bsh_pua if cp not in pua_ids]
    if missing:
        print(f'警告: {len(missing)} 個 PUA 字沒有 IDS(IDS_PUA.TXT 與字型版本不一致?)', file=sys.stderr)
    gm = GlyphMatcher(args.fsung_dir, pua_font)
    done = set()
    for cp in bsh_pua:
        sigs = signer.alts(pua_ids[cp], frozenset({cp})) if cp in pua_ids else None
        if not sigs:
            continue
        cands = [c for c in set().union(*(idx.get(s, set()) for s in sigs))
                 if PUA_LO <= ord(c) <= PUA_HI]
        if not cands:
            continue
        b = gm.tw('%X' % cp)
        uniq = len(cands) == 1
        best = None
        for c in cands:
            v = gm.iou(gm.ours(c), b) or 0.0
            st, special = struct.ids(cp, c)
            cm = struct.ids_components(cp, c)
            simple = sum(ex.expand1(c).values()) <= SIMPLE_STROKES
            tier = pua_tier(v, st, special, cm, simple, uniq)
            if tier and (best is None or (tier, -v) < (best[0], -best[1])):
                best = (tier, v, st, c)
        if best is None:
            continue
        tier, v, st, c = best
        rows.append([c, chr(cp), round(v, 2), 'ids', tier, None if st is None else round(st, 2)])
        stats[f'ids_t{tier}'] += 1
        done.add(cp)

    # 路線 2:PUA,純字形最近鄰
    from PIL import ImageFont
    ri = RasterIndex(args.fsung_dir)
    print(f'全宋體 PUA 點陣索引: {len(ri.cps)} 字', file=sys.stderr)
    pil_pua = ImageFont.truetype(str(pua_font), RasterIndex.S)
    for cp in bsh_pua:
        if cp in done:
            continue
        r = RasterIndex.render_char(chr(cp), pil_pua)
        if r is None:
            continue
        v, c = max((ri.iou(r[1], c), c) for c in ri.nearest(r[0]))
        if v >= GLYPH_OK:
            rows.append([chr(c), chr(cp), round(v, 2), 'glyph', 1, None])
            stats['glyph_t1'] += 1

    # 路線 3:IVS
    for name in ['BabelStoneHanBasic.ttf', 'BabelStoneHanExtra.ttf']:
        font = TTFont(bsh / name)
        gs = font.getGlyphSet()
        cmap = font.getBestCmap()
        cache = {}

        def R(g):
            if g not in cache:
                cache[g] = RasterIndex.render_glyph(font, gs, g)
            return cache[g]

        for sub in font['cmap'].tables:
            if sub.format != 14:
                continue
            for vs, lst in sub.uvsDict.items():
                for base, g in lst:
                    dflt = cmap.get(base)
                    if g is None or dflt is None or g == dflt or not is_ideograph(base):
                        continue
                    r, d = R(g), R(dflt)
                    if r is None or d is None:
                        continue
                    cands = set(ri.nearest(r[0]))
                    for c in ex.expand_all(chr(base)):
                        cands |= {ord(x) for x in idx.get(tuple(sorted(c.items())), ())
                                  if ord(x) in ri.pos}
                    best = None
                    for c in cands:
                        v, vd = ri.iou(r[1], c), ri.iou(d[1], c)
                        if v < IVS_MIN or v - vd < IVS_MARGIN:
                            continue
                        st = struct.sim(chr(base), chr(c))
                        tier = (1 if v >= IVS_SAME
                                else 2 if st >= IVS_STRUCT_REVIEW else 0)
                        if tier and (best is None or (tier, -st, -v) < best[:3]):
                            best = (tier, -st, -v, c)
                    if best:
                        tier, st, v, c = best
                        rows.append([chr(c), chr(base) + chr(vs), round(-v, 2), 'ivs', tier, round(-st, 2)])
                        stats[f'ivs_t{tier}'] += 1

    def key(r):
        return (ord(r[0]),) + tuple(ord(c) for c in r[1])
    rejected = [r for r in rows if key(r) in MANUAL_REJECT]
    rows = [r for r in rows if key(r) not in MANUAL_REJECT]
    stats['manual_reject'] = len(rejected)

    # 一個全宋體字只留一組自動接受(路線 ids > glyph > ivs,再比 IoU),其餘降為待覆核:
    # 同一字被兩個 BabelStone 字配中時,通常只有一個是對的(如 U+F59B3)
    rank = {'ids': 0, 'glyph': 1, 'ivs': 2}
    by_fs = defaultdict(list)
    for r in rows:
        if r[4] == 1:
            by_fs[r[0]].append(r)
    for lst in by_fs.values():
        lst.sort(key=lambda r: (rank[r[3]], -r[2]))
        for r in lst[1:]:
            if r[2] < IVS_SAME:  # 輪廓幾乎一樣的重複字(兩邊都有近重複碼位)照收
                r[4] = 2
                stats['demoted_dup'] += 1

    print(f'配對統計: {dict(sorted(stats.items()))}', file=sys.stderr)
    rows.sort(key=lambda r: (ord(r[0]), [ord(x) for x in r[1]]))
    with open(args.out, 'w', encoding='utf-8') as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f'寫出 {args.out}: {len(rows)} 行 / 全宋體 {len({r[0] for r in rows})} 字', file=sys.stderr)


if __name__ == '__main__':
    main()
