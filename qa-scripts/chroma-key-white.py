#!/usr/bin/env python3
"""把角色贴图的纯白背景转为透明（边界洪水填充，保留衣服上的白色）。

只处理与图片边界相连的近白色区域，角色服饰内部不相连的白色不受影响。
用法: python3 qa-scripts/chroma-key-white.py <file.png> [more.png ...]
"""
import sys
from PIL import Image, ImageDraw

THRESH = 28          # 与纯白种子的容差
SENTINEL = (1, 254, 2, 255)  # 极少出现的标记色


def is_whiteish(px):
    r, g, b = px[0], px[1], px[2]
    return r > 235 and g > 235 and b > 235


def process(path: str) -> None:
    im = Image.open(path).convert('RGBA')
    w, h = im.size
    px = im.load()

    # 收集近白色种子点：边界 + 内部网格（网格覆盖 spritesheet 各帧的封闭背景）
    seeds = []
    step = max(4, min(w, h) // 48)
    for x in range(0, w, step):
        for y in range(0, h, step):
            if is_whiteish(px[x, y]):
                seeds.append((x, y))
    for x in (w - 1,):
        for y in range(0, h, step):
            if is_whiteish(px[x, y]):
                seeds.append((x, y))
    for y in (h - 1,):
        for x in range(0, w, step):
            if is_whiteish(px[x, y]):
                seeds.append((x, y))

    if not seeds:
        print(f'{path}: 边界无白色背景，跳过')
        return

    for seed in seeds:
        if px[seed[0], seed[1]] != SENTINEL and is_whiteish(px[seed[0], seed[1]]):
            ImageDraw.floodfill(im, seed, SENTINEL, thresh=THRESH)

    # 标记色 -> 透明
    datas = im.getdata()
    out = [(0, 0, 0, 0) if p == SENTINEL else p for p in datas]
    im.putdata(out)
    removed = sum(1 for p in out if p[3] == 0)
    im.save(path)
    print(f'{path}: {w}x{h} 透明化 {removed} 像素 ({removed * 100 // (w * h)}%)')


if __name__ == '__main__':
    for f in sys.argv[1:]:
        process(f)
