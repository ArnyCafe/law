"""Convert proofread entries (one JSON per line) into data/raw/books/<pcode>.json for build_laws.py.

Usage: python3 -I tools/book_entries.py entries.jsonl data/raw/books/B0000001.json
Entry lines: {"t":"R","art":"1","text":...} 立法理由 / {"t":"H","head":"第一章 法例","text":...} 編章節理由
             {"t":"J"|"P","art":"8,9","cite":"33院2701","text":...} 解釋 / 判例
The same 解釋 or 判例 printed under several articles is merged (same citation and text).
"""
import json, sys

SOURCE = {
    'source': '蔡墩銘主編、李永然編輯《民法 立法理由・判解決議・實務問題・令函釋示彙編》（五南圖書，民國81年7版）總則編，逐頁對照掃描校對；僅收錄立法理由、司法院及大理院解釋、判例等政府公文（著作權法第9條）',
    'short': '《民法立法理由・判解決議彙編》（五南，民國81年）',
}


def main(src, out):
    reasons, heads, items, index = {}, [], [], {}
    for line in open(src, encoding='utf-8'):
        e = json.loads(line)
        if e['t'] == 'R':
            reasons[e['art']] = e['text']
        elif e['t'] == 'H':
            heads.append({'head': e['head'], 'text': e['text']})
        else:
            arts = e['art'].split(',')
            key = (e['t'], e['cite'], e['text'])
            if key in index:
                it = index[key]
                it['arts'] += [a for a in arts if a not in it['arts']]
            else:
                it = {'t': e['t'], 'cite': e['cite'], 'arts': arts, 'text': e['text']}
                index[key] = it
                items.append(it)
    data = dict(SOURCE, reasons=reasons, heads=heads, items=items)
    json.dump(data, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    print('立法理由 %d 條、章節理由 %d、解釋 %d、判例 %d' % (len(reasons), len(heads), sum(i['t'] == 'J' for i in items), sum(i['t'] == 'P' for i in items)))


if __name__ == '__main__':
    main(*sys.argv[1:3])
