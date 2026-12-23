#!/usr/bin/env python3
"""把字統网(zi.tools)的異體字 IDS 依教育部字號對到全宋體 PUA 補充字，產生 ids.jsonl。

資料來源有兩份，都不進本 repo：

  1. 字統网 `api/zi/<字>` 回應裡的 TVAR 節點（教育部異體字字典的字形，鍵如
     `TVAR-A01869_001-0`），由鄰近專案 `zitools-dump` 的 `zitools_dump.py` 逐頁
     抓取後存成 `progress.jsonl`（一行一頁：
     {"zi": 頁面字, "items": [[字號, lv0, lv1, lv2, 歸屬字], …]}，
     從他處匯入的頁只有 lv1，其餘為 null）。
  2. 本目錄 `moe/code-*.jsonl`（字號 → 字，見 extract_moe.py）。

兩邊以**教育部字號**為鍵相接：字統网沒有全宋體的 PUA 碼位，全宋體也沒有
IDS，但雙方都帶教育部字號。接上之後，每個帶字號的 PUA 補充字就有了帶
⿰⿱ 結構的 IDS（`dt.jsonl` 只有部件、沒有結構）。

  python3 extract_ids.py ../../../zitools-dump/output/progress.jsonl

輸出 ids.jsonl，一行一個 PUA 補充字，按碼位排序：

  ["<PUA字>", "<IDS1>", "<字號1>", "<IDS2>", "<字號2>", …]

  - 一字兼多個字號時，IDS 相同者只列第一個字號；IDS 不同才並列（字統网對
    同一字形在不同正字底下偶有不同寫法）。
  - IDS 取字統网的 lv1（筆畫級差異已歸併；三級的定義見
    https://github.com/yi-bai/ids ），沒有 lv1 才退到 lv2、lv0。
  - **IDS 只有一個已編碼字**（如 ["󰀀", "𣺢", "A02324-003"]）表示字統网認為
    這個字形等同於該已編碼字——多半是全宋體造字之後才進 Unicode 的字。
  - IDS 用的是字統网的擴充寫法，不是純 Unicode IDS：`#(…)` 是筆畫序列描述
    的部件、`⿻[1:]` 之類方括號是疊合方式的註記、另用到 ⿼⿽⿾⿿㇯ 等新增
    結構符。顯示可以照印，拿去餵一般的 IDS 解析器要先處理這些。

同一字號在不同頁面上重複出現時取最後抓到的（字統网資料偶有更新）。
字號對照的可靠度：雙方都有、且教育部那邊是已編碼字的字號裡，字統网給的
字與教育部的字相同者佔 99.5%（5634/5662），可見兩邊編號體系一致。
"""
import glob
import json
import os
import sys
import unicodedata
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))


def is_pua(ch):
    return len(ch) == 1 and unicodedata.category(ch) == 'Co'


def load_moe():
    """字號 → 字。"""
    table = {}
    for path in sorted(glob.glob(os.path.join(HERE, 'moe', 'code-*.jsonl'))):
        with open(path, encoding='utf-8') as f:
            for line in f:
                if line.strip():
                    row = json.loads(line)
                    table[row[0]] = row[1]
    return table


def load_zitools(path):
    """字號 → IDS；同一字號以檔案中最後出現的為準。"""
    ids = {}
    with open(path, encoding='utf-8') as f:
        for line in f:
            if not line.strip():
                continue
            try:
                page = json.loads(line)
            except ValueError:
                continue  # 抓取中斷留下的殘行
            for code, lv0, lv1, lv2, *_ in page['items']:
                value = lv1 or lv2 or lv0
                if value:
                    ids[code] = value
    return ids


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    moe = load_moe()
    zi = load_zitools(sys.argv[1])

    rows = {}  # PUA 字 → [IDS, 字號, IDS, 字號, …]
    for code in sorted(zi):
        ch = moe.get(code)
        if ch is None or not is_pua(ch):
            continue
        row = rows.setdefault(ch, [])
        if zi[code] not in row[0::2]:
            row += [zi[code], code]

    out = os.path.join(HERE, 'ids.jsonl')
    with open(out, 'w', encoding='utf-8') as f:
        for ch in sorted(rows):
            f.write(json.dumps([ch] + rows[ch], ensure_ascii=False) + '\n')

    pua_codes = [c for c, ch in moe.items() if is_pua(ch)]
    hit = sum(c in zi for c in pua_codes)
    stats = Counter()
    for row in rows.values():
        stats['多種 IDS' if len(row) > 2 else '單一 IDS'] += 1
        if any(len(v) == 1 for v in row[0::2]):
            stats['等同已編碼字'] += 1
    print(f'字統网字號 {len(zi)}，其中教育部對照表查無 {sum(c not in moe for c in zi)}')
    print(f'PUA 字號 {len(pua_codes)}，有 IDS {hit}（{hit / len(pua_codes):.1%}）')
    print(f'寫出 {len(rows)} 個 PUA 字 → {out}')
    print(dict(stats))


if __name__ == '__main__':
    main()
