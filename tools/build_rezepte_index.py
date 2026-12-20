#!/usr/bin/env python3
"""Baut den Katalog der Online-Rezepte (rezepte/index.json) und legt die Titelbilder als
eigene Dateien unter rezepte/img/ ab, damit die App die Übersicht schnell laden kann.
Rezeptdateien sind geteilte Rezepte aus der App (.json oder .txt) im Ordner rezepte/."""
import base64, glob, json, os, re, sys, unicodedata

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'rezepte')

def slug(n):
    n = n.lower().replace('ä', 'ae').replace('ö', 'oe').replace('ü', 'ue').replace('ß', 'ss')
    n = ''.join(ch for ch in unicodedata.normalize('NFD', n) if unicodedata.category(ch) != 'Mn')
    return re.sub(r'[^a-z0-9]+', '-', n).strip('-') or 'rezept'

def main():
    os.makedirs(os.path.join(ROOT, 'img'), exist_ok=True)
    items, used, keep = [], set(), set()
    files = sorted(glob.glob(os.path.join(ROOT, '*.json')) + glob.glob(os.path.join(ROOT, '*.txt')))
    for path in files:
        name = os.path.basename(path)
        if name == 'index.json':
            continue
        try:
            d = json.load(open(path, encoding='utf-8'))
            r = d['recipe'] if d.get('type') == 'recipe' else None
        except Exception as e:
            print(f'Übersprungen (kein Rezept): {name}: {e}', file=sys.stderr)
            continue
        if not r or not r.get('n'):
            print(f'Übersprungen (kein Rezept): {name}', file=sys.stderr)
            continue
        s = slug(r['n'])
        while s in used:
            s += '-2'
        used.add(s)
        it = {'f': name, 'n': str(r['n']), 'c': [str(c) for c in r.get('c', [])], 'z': str(r.get('z', ''))}
        for k in ('p', 'tm'):
            if isinstance(r.get(k), int):
                it[k] = r[k]
        m = re.match(r'^data:image/(jpeg|jpg|png|webp);base64,(.+)$', r.get('img') or '', re.S)
        if m:
            ext = 'jpg' if m.group(1) in ('jpeg', 'jpg') else m.group(1)
            fn = f'{s}.{ext}'
            data = base64.b64decode(m.group(2))
            out = os.path.join(ROOT, 'img', fn)
            if not os.path.exists(out) or open(out, 'rb').read() != data:
                open(out, 'wb').write(data)
            it['img'] = 'img/' + fn
            keep.add(fn)
        items.append(it)
    for old in os.listdir(os.path.join(ROOT, 'img')):
        if old not in keep:
            os.remove(os.path.join(ROOT, 'img', old))
    items.sort(key=lambda x: x['n'].lower())
    json.dump({'app': 'rezeptplaner', 'type': 'catalog', 'v': 1, 'recipes': items},
              open(os.path.join(ROOT, 'index.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'{len(items)} Online-Rezepte im Katalog')

if __name__ == '__main__':
    main()
