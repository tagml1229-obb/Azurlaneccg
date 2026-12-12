#!/usr/bin/env python3
"""일러스트 가져오기.

art/ 폴더에 올린 원본 이미지를 카드에 맞춰 이름을 짓고 줄여서 public/art/<카드id>.webp 로 저장한다.
파일 이름은 카드 이름(예: 엔터프라이즈.png, 프린츠 오이겐.jpg)이나 카드 id(eu_enterprise.png) 아무거나 된다.
하위 폴더도 찾는다. 끝나면 shared/art.js(일러스트가 있는 카드 목록)와 art/카드목록.md(체크리스트)를 새로 만든다.

실행: python3 tools/import_art.py [--force]
  (선택) pip install "opencv-python-headless<5" 를 해 두면 얼굴 위치를 찾아 더 잘 자른다
  --force  이미 변환한 카드도 다시 변환
"""
import json
import re
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageOps

# 선택: OpenCV가 있으면 애니메이션 얼굴 인식(lbpcascade_animeface, MIT)으로 얼굴 위치를 찾는다.
#   pip install "opencv-python-headless<5"
try:
    import cv2
    import numpy as np
    _CASCADE = cv2.CascadeClassifier(str(Path(__file__).with_name('lbpcascade_animeface.xml')))
except Exception:  # 없으면 윤곽만으로 자른다
    cv2 = None

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'art'
OUT = ROOT / 'public' / 'art'
WIDTH = 360            # 저장 너비 (카드 크게 보기 기준으로 충분)
RATIO = 4 / 3          # 세로 / 가로. 세로로 긴 원본은 위쪽(얼굴 쪽)을 남기고 자른다
TOP_BIAS = 0.06        # 자를 때 위에서 얼마나 내려와서 시작할지 (원본 높이 비율)
PORTRAIT = 0.62        # 투명 배경 캐릭터 그림은 캐릭터 키의 이 비율만큼(상반신) 잘라 확대
EXTS = {'.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'}


def load_cards():
    js = "const {CARDS}=require('./shared/cards');console.log(JSON.stringify(Object.values(CARDS).filter(c=>c.faction).map(c=>({id:c.id,name:c.name,faction:c.faction,rarity:c.rarity,kind:c.kind}))))"
    cards = json.loads(subprocess.check_output(['node', '-e', js], cwd=ROOT))
    factions = json.loads(subprocess.check_output(['node', '-e', "const {FACTIONS}=require('./shared/cards');console.log(JSON.stringify(FACTIONS))"], cwd=ROOT))
    return cards, factions


def norm(s):
    # 공백·기호·대소문자 무시: '프린츠 오이겐' == '프린츠오이겐' == '프린츠_오이겐'
    return re.sub(r'[\s_\-·.()\[\]（）/]+', '', s).lower()


def portrait_box(alpha):
    """투명 배경 캐릭터 그림: 윤곽을 찾아 머리 쪽을 중심으로 상반신(3:4)을 잘라 낼 영역. 아니면 None."""
    small = alpha.resize((96, 96))
    clear = sum(1 for v in small.tobytes() if v < 10) / (96 * 96)
    if clear < 0.2:  # 배경이 꽉 찬 그림
        return None
    mask = alpha.point(lambda v: 255 if v > 24 else 0)
    bbox = mask.getbbox()
    if not bbox:
        return None
    l, t, r, b = bbox
    fig_w, fig_h = r - l, b - t
    crop_h = fig_h * PORTRAIT
    crop_w = crop_h / RATIO
    if crop_w > fig_w * 1.25:  # 옆으로 넓은 그림(의장 등)은 덜 확대
        crop_w = fig_w * 1.25
        crop_h = crop_w * RATIO
    # 머리 위치: 윤곽 위쪽 띠에서 불투명한 픽셀이 몰린 가로 위치
    band = mask.crop((l, t, r, t + max(1, int(fig_h * 0.22))))
    cols = band.resize((max(1, fig_w), 1), Image.BOX).tobytes()
    tot = sum(cols)
    cx = l + (sum(i * v for i, v in enumerate(cols)) / tot if tot else fig_w / 2)
    top = t - fig_h * 0.03
    left = cx - crop_w / 2
    return (int(left), int(top), int(left + crop_w), int(top + crop_h))


def face_box(im, bbox):
    """얼굴을 찾으면 얼굴 기준 상반신 영역, 못 찾으면 None."""
    if cv2 is None or _CASCADE.empty():
        return None
    bg = Image.new('RGBA', im.size, (200, 200, 200, 255))
    bg.alpha_composite(im)
    gray = cv2.equalizeHist(np.array(bg.convert('L')))
    w, h = im.size
    faces = _CASCADE.detectMultiScale(gray, scaleFactor=1.05, minNeighbors=3, minSize=(max(16, w // 25),) * 2)
    l, t, r, b = bbox
    # 캐릭터 윗부분(키의 위 40%)에 있는 얼굴 중 가장 큰 것 (가운데쯤 잡히는 건 대개 옷 무늬 오인식)
    faces = [f for f in faces if f[1] + f[3] / 2 < t + (b - t) * 0.4]
    if not len(faces):
        return None
    x, y, fw, fh = max(faces, key=lambda f: f[2] * f[3])
    size = max(fw, fh)
    crop_h = size * 4.2
    crop_w = crop_h / RATIO
    cx = x + fw / 2
    top = y - size * 0.9
    return (int(cx - crop_w / 2), int(top), int(cx + crop_w / 2), int(top + crop_h))


def convert(src, dst, portrait=True):
    im = Image.open(src)
    im = ImageOps.exif_transpose(im)
    if im.mode in ('P', 'LA', 'L') or 'transparency' in im.info:
        im = im.convert('RGBA')
    box = None
    if portrait and im.mode == 'RGBA':
        box = portrait_box(im.getchannel('A'))
        if box:  # 투명 배경 캐릭터 그림이면 얼굴 인식을 먼저 시도
            bbox = im.getchannel('A').point(lambda v: 255 if v > 24 else 0).getbbox()
            box = face_box(im, bbox) or box
    if box:
        im = im.crop(box)  # 그림 밖으로 나간 부분은 투명으로 채워진다
    if im.mode == 'RGBA':
        # 투명 배경은 어두운 바다색으로 채운다
        bg = Image.new('RGBA', im.size, (14, 26, 48, 255))
        bg.alpha_composite(im)
        im = bg
    im = im.convert('RGB')
    if not box:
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
    im.save(dst, 'WEBP', quality=82, method=6)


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
            convert(f, dst, portrait=c['kind'] == 'ship')
            done.append(f"{c['name']} ← {f.relative_to(SRC)} ({dst.stat().st_size // 1024} KB)")
        except Exception as e:  # 깨진 파일 등
            unknown.append(f"{f.relative_to(SRC)} (읽기 실패: {e})")

    # 원본이 없어진(이름이 바뀐) 카드의 변환본은 지운다
    removed = []
    for p in OUT.glob('*.webp'):
        if p.stem not in seen:
            p.unlink()
            removed.append(p.stem)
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
    if removed:
        print('원본이 없어져 지운 일러스트:', ', '.join(removed))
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
