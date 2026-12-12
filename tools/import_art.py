#!/usr/bin/env python3
"""일러스트 가져오기.

art/ 폴더에 올린 원본 이미지를 카드에 맞춰 이름을 짓고 줄여서 public/art/<카드id>.webp 로 저장한다.
파일 이름은 카드 이름(예: 엔터프라이즈.png, 프린츠 오이겐.jpg)이나 카드 id(eu_enterprise.png) 아무거나 된다.
하위 폴더도 찾는다. 끝나면 shared/art.js(일러스트가 있는 카드 목록)와 art/카드목록.md(체크리스트)를 새로 만든다.

실행: python3 tools/import_art.py [--force]
  --force  이미 변환한 카드도 다시 변환
"""
import json
import re
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'art'
OUT = ROOT / 'public' / 'art'
WIDTH = 360            # 저장 너비 (카드 크게 보기 기준으로 충분)
RATIO = 4 / 3          # 세로 / 가로. 세로로 긴 원본은 위쪽(얼굴 쪽)을 남기고 자른다
TOP_BIAS = 0.06        # 자를 때 위에서 얼마나 내려와서 시작할지 (원본 높이 비율)
EXTS = {'.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'}


def load_cards():
    js = "const {CARDS}=require('./shared/cards');console.log(JSON.stringify(Object.values(CARDS).filter(c=>c.faction).map(c=>({id:c.id,name:c.name,faction:c.faction,rarity:c.rarity,kind:c.kind}))))"
    cards = json.loads(subprocess.check_output(['node', '-e', js], cwd=ROOT))
    factions = json.loads(subprocess.check_output(['node', '-e', "const {FACTIONS}=require('./shared/cards');console.log(JSON.stringify(FACTIONS))"], cwd=ROOT))
    return cards, factions


def norm(s):
    # 공백·기호·대소문자 무시: '프린츠 오이겐' == '프린츠오이겐' == '프린츠_오이겐'
    return re.sub(r'[\s_\-·.()\[\]（）]+', '', s).lower()


def convert(src, dst):
    im = Image.open(src)
    im = ImageOps.exif_transpose(im)
    if im.mode in ('P', 'LA', 'L'):
        im = im.convert('RGBA')
    if im.mode == 'RGBA':
        # 투명 배경은 어두운 바다색으로 채운다
        bg = Image.new('RGBA', im.size, (14, 26, 48, 255))
        bg.alpha_composite(im)
        im = bg
    im = im.convert('RGB')
    w, h = im.size
    want_h = int(w * RATIO)
    if h > want_h:
        top = min(int(h * TOP_BIAS), h - want_h)
        im = im.crop((0, top, w, top + want_h))
    else:
        want_w = int(h / RATIO)
        left = (w - want_w) // 2
        im = im.crop((left, 0, left + want_w, h))
    im = im.resize((WIDTH, int(WIDTH * RATIO)), Image.LANCZOS)
    im.save(dst, 'WEBP', quality=80, method=6)


def main():
    force = '--force' in sys.argv
    cards, factions = load_cards()
    by_key = {}
    for c in cards:
        by_key[norm(c['id'])] = c
        by_key.setdefault(norm(c['name']), c)
    OUT.mkdir(parents=True, exist_ok=True)
    SRC.mkdir(exist_ok=True)

    done, skipped, unknown, dup = [], 0, [], []
    seen = {}
    for f in sorted(SRC.rglob('*')):
        if not f.is_file() or f.suffix.lower() not in EXTS:
            continue
        c = by_key.get(norm(f.stem))
        if not c:
            unknown.append(str(f.relative_to(SRC)))
            continue
        if c['id'] in seen:
            dup.append(f"{f.relative_to(SRC)} (이미 {seen[c['id']]} 사용)")
            continue
        seen[c['id']] = str(f.relative_to(SRC))
        dst = OUT / f"{c['id']}.webp"
        if dst.exists() and not force and dst.stat().st_mtime >= f.stat().st_mtime:
            skipped += 1
            continue
        try:
            convert(f, dst)
            done.append(f"{c['name']} ← {f.relative_to(SRC)} ({dst.stat().st_size // 1024} KB)")
        except Exception as e:  # 깨진 파일 등
            unknown.append(f"{f.relative_to(SRC)} (읽기 실패: {e})")

    have = sorted(p.stem for p in OUT.glob('*.webp') if p.stem in {c['id'] for c in cards})
    (ROOT / 'shared' / 'art.js').write_text(
        "// 자동 생성: python3 tools/import_art.py — 일러스트가 있는 카드 id 목록\n"
        "(function (root, factory) {\n"
        "  if (typeof module === 'object' && module.exports) module.exports = factory();\n"
        "  else root.AL_ART = factory();\n"
        "})(typeof self !== 'undefined' ? self : this, function () {\n"
        f"  return {{ ids: {json.dumps(have)} }};\n"
        "});\n", encoding='utf-8')

    # 체크리스트
    have_set = set(have)
    kind_name = {'ship': '함선', 'tactic': '명령', 'equip': '장비', 'counter': '대응'}
    lines = ['# 카드 일러스트 체크리스트', '',
             '이 폴더(`art/`)에 이미지를 올리면 됩니다. 파일 이름은 아래 **카드 이름** 그대로 (예: `엔터프라이즈.png`).',
             '형식·크기는 아무거나 괜찮고, 하위 폴더에 넣어도 됩니다. 이 파일은 자동으로 다시 만들어집니다.', '',
             f'진행: **{len(have_set)} / {len(cards)}장**', '']
    for fk, f in factions.items():
        cs = [c for c in cards if c['faction'] == fk]
        if not cs:
            continue
        n = sum(c['id'] in have_set for c in cs)
        lines += [f"## {f['name']} ({n}/{len(cs)})", '', '| | 카드 이름 | 종류 | 희귀도 | id |', '|---|---|---|---|---|']
        order = {'ship': 0, 'equip': 1, 'tactic': 2, 'counter': 3}
        for c in sorted(cs, key=lambda c: (order[c['kind']], c['name'])):
            lines.append(f"| {'✅' if c['id'] in have_set else '⬜'} | {c['name']} | {kind_name[c['kind']]} | {c['rarity']} | `{c['id']}` |")
        lines.append('')
    (SRC / '카드목록.md').write_text('\n'.join(lines), encoding='utf-8')

    print(f'변환 {len(done)}장, 그대로 {skipped}장, 일러스트 있는 카드 {len(have)} / {len(cards)}장')
    for d in done:
        print('  ✓', d)
    if dup:
        print('같은 카드에 이미지가 여러 개 (첫 번째만 사용):')
        for d in dup:
            print('  •', d)
    if unknown:
        print('카드를 찾지 못한 파일 (이름을 카드 이름으로 바꿔 주세요):')
        for u in unknown:
            print('  ?', u)


if __name__ == '__main__':
    main()
