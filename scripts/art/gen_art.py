#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
美术生产管线 v4「极光糖晶 Aurora Jelly」：深靛紫极光背景 / 宝石果冻方块 / 立体厚边按钮 / 玻璃卡片。

为什么用程序化绘制而不是逐张生成：
  · 色板与光照必须完全统一（一百多张图要"像一套"）；
  · 9-slice 需要"中心平坦"，生成式图片很难保证；
  · 尺寸/透明/命名要可重复、可校验，CI 里能重跑。

约束（换皮不换结构）：
  · 已有文件名与像素尺寸保持不变（Prefab/meta 引用不受影响）；
  · 图里不放文字（文字一律 Label，便于本地化与字体统一）；
  · 9-slice 图的中心区域保持平坦，边框宽度见 scripts/art/apply-meta.py。

输出：assets/resources/art/**
用法：python scripts/art/gen_art.py
"""
import math
import os
import random
import shutil

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ART = os.path.join(ROOT, "assets", "resources", "art")

# ────────────────────────── 风格圣经 v4 ──────────────────────────
# 背景：深靛 → 葡萄紫的夜空渐变 + 洋红/青色极光带 + 散景星点。
# 方块：五色宝石果冻（粉/橙/绿/蓝/紫 色相保持不变，保证玩法辨识与色盲双通道）。
# 按钮：立体厚边（底部 10px 深色唇边）+ 上半截硬高光；主=阳光金橙，次=天空蓝，图标=葡萄紫。
# 卡片：局内/列表用「玻璃卡」（半透明白 + 亮边），模态弹窗用「奶白卡」+ 紫色描边。
PINK = (255, 78, 140)      # 莓果粉
ORANGE = (255, 158, 36)    # 琥珀橙
GREEN = (40, 210, 140)     # 翡翠绿
BLUE = (58, 148, 255)      # 蓝宝石
PURPLE = (172, 96, 255)    # 紫水晶
PALETTE = [PINK, ORANGE, GREEN, BLUE, PURPLE]

SKY_TOP = (113, 205, 246)       # 背景顶
SKY_BOTTOM = (255, 228, 168)   # 背景底
EDGE = (40, 26, 100)           # 背景边缘主色（留边/清屏色）
GOLD = (255, 200, 56)          # 强调金（星星/金币/金框）
GOLD_DEEP = (214, 120, 20)
INK = (40, 30, 90)             # 浅色卡片上的文字主色
INK_SOFT = (112, 100, 160)
VIOLET = (124, 92, 236)        # 描边/图标按钮主色
VIOLET_DEEP = (74, 46, 170)
OUTLINE = (34, 20, 78)         # 贴纸描边
WHITE = (255, 255, 255)
CREAM = (255, 252, 255)

CHAPTER_THEMES = {
    1: ((115, 202, 245), (255, 210, 160), (251, 250, 222), (99, 200, 166)),
    2: ((132, 208, 241), (204, 219, 255), (250, 247, 255), (130, 173, 214)),
    3: ((255, 184, 141), (255, 236, 182), (255, 248, 218), (233, 158, 125)),
    4: ((134, 220, 196), (224, 239, 174), (249, 251, 222), (93, 183, 138)),
    5: ((106, 208, 230), (193, 233, 250), (249, 253, 232), (99, 180, 210)),
    6: ((210, 171, 229), (255, 212, 187), (255, 244, 219), (209, 155, 186)),
}

SS = 3  # 超采样倍数


# ────────────────────────── 基础工具 ──────────────────────────
def ensure(path):
    os.makedirs(path, exist_ok=True)


def rgba(color, a=255):
    return (int(color[0]), int(color[1]), int(color[2]), int(a))


def mix(c1, c2, t):
    return tuple(int(round(c1[i] + (c2[i] - c1[i]) * t)) for i in range(3))


def darker(c, t):
    return mix(c, (0, 0, 0), t)


def lighter(c, t):
    return mix(c, WHITE, t)


def new_canvas(w, h):
    return Image.new("RGBA", (int(w * SS), int(h * SS)), (0, 0, 0, 0))


def save(img, rel, ss=SS):
    out = img.resize((img.width // ss, img.height // ss), Image.LANCZOS)
    rel = rel[4:] if rel.startswith("art/") else rel
    path = os.path.join(ART, rel)
    ensure(os.path.dirname(path))
    if rel.endswith(".jpg"):
        out.convert("RGB").save(path, "JPEG", quality=84, optimize=True, progressive=True)
    elif rel.split("/")[0] in QUANTIZE_DIRS:
        # 图标/特效/叠加层：256 色调色板（含 alpha），体积约为 RGBA 的 1/3，肉眼无差
        out.quantize(colors=256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE).save(path, "PNG", optimize=True)
    else:
        out.save(path, "PNG", optimize=True)
    return path


# 9-slice 渐变（ui/board）与方块保留真彩，其余量化
QUANTIZE_DIRS = {"icon", "fx", "special"}


def rr_mask(size, box, r):
    m = Image.new("L", size, 0)
    ImageDraw.Draw(m).rounded_rectangle([int(v) for v in box], radius=int(r), fill=255)
    return m


def ellipse_mask(size, box):
    m = Image.new("L", size, 0)
    ImageDraw.Draw(m).ellipse([int(v) for v in box], fill=255)
    return m


def grad_layer(size, top, bottom, a_top=255, a_bottom=None, y0=0, y1=None):
    """竖向渐变层（含透明度渐变），在 [y0, y1] 区间内插值。"""
    w, h = size
    y1 = h if y1 is None else y1
    a_bottom = a_top if a_bottom is None else a_bottom
    ys = np.clip((np.arange(h) - y0) / max(1, (y1 - y0)), 0, 1)[:, None]
    arr = np.zeros((h, w, 4), dtype=np.float32)
    for i in range(3):
        arr[:, :, i] = top[i] + (bottom[i] - top[i]) * ys
    arr[:, :, 3] = a_top + (a_bottom - a_top) * ys
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")


def fill_mask(base, mask, layer_or_color):
    """把颜色/图层按 mask 叠到 base 上。"""
    if isinstance(layer_or_color, tuple):
        layer = Image.new("RGBA", base.size, rgba(layer_or_color[:3], layer_or_color[3] if len(layer_or_color) > 3 else 255))
    else:
        layer = layer_or_color
    a = np.array(layer.getchannel("A"), dtype=np.float32) * (np.array(mask, dtype=np.float32) / 255.0)
    layer = layer.copy()
    layer.putalpha(Image.fromarray(a.astype(np.uint8)))
    base.alpha_composite(layer)


def soft_shadow(canvas, box, r, offset=(0, 10), blur=18, alpha=90, color=(10, 4, 40)):
    m = rr_mask(canvas.size, [box[0] + offset[0], box[1] + offset[1], box[2] + offset[0], box[3] + offset[1]], r)
    m = m.filter(ImageFilter.GaussianBlur(blur))
    layer = Image.new("RGBA", canvas.size, rgba(color, 0))
    layer.putalpha(m.point(lambda v: v * alpha // 255))
    canvas.alpha_composite(layer)


def stroke_ring(canvas, box, r, width, color, alpha=255):
    outer = rr_mask(canvas.size, box, r)
    inner = rr_mask(canvas.size, [box[0] + width, box[1] + width, box[2] - width, box[3] - width], max(0, r - width))
    ring = np.clip(np.array(outer, dtype=np.int16) - np.array(inner, dtype=np.int16), 0, 255).astype(np.uint8)
    fill_mask(canvas, Image.fromarray(ring), rgba(color, alpha))


def sticker_outline(img, width_px, color=OUTLINE, alpha=255):
    """贴纸描边：把 alpha 膨胀后垫一层深色（统一图标风格）。"""
    a = img.getchannel("A")
    grown = a.filter(ImageFilter.MaxFilter(width_px * 2 + 1)) if width_px > 0 else a
    grown = grown.filter(ImageFilter.GaussianBlur(max(1, width_px // 3)))
    under = Image.new("RGBA", img.size, rgba(color, 0))
    under.putalpha(grown.point(lambda v: min(255, v * 2) * alpha // 255))
    under.alpha_composite(img)
    return under


def drop_shadow(img, dy, blur, alpha=110, color=(20, 8, 60)):
    a = img.getchannel("A").filter(ImageFilter.GaussianBlur(blur))
    sh = Image.new("RGBA", img.size, rgba(color, 0))
    sh.putalpha(a.point(lambda v: v * alpha // 255))
    out = Image.new("RGBA", img.size, (0, 0, 0, 0))
    out.alpha_composite(sh, (0, int(dy)))
    out.alpha_composite(img)
    return out


def sparkle(d, cx, cy, r, color=(255, 255, 255, 230)):
    """四角星闪光。"""
    pts = []
    for i in range(8):
        ang = -math.pi / 2 + i * math.pi / 4
        rr = r if i % 2 == 0 else r * 0.22
        pts.append((cx + math.cos(ang) * rr, cy + math.sin(ang) * rr))
    d.polygon(pts, fill=color)


# ────────────────────────── 背景（9 张） ──────────────────────────
def make_background(rel, top, bottom, clouds, hills, seed):
    """各章都有独立的天空色和云丘剪影，中央留给棋盘。"""
    rng = random.Random(seed)
    w, h = 750, 1334
    img = grad_layer((w, h), top, bottom)
    d = ImageDraw.Draw(img)
    for _ in range(11):
        x, y = rng.randrange(-75, w + 40), rng.randrange(50, int(h * 0.83))
        radius = rng.randrange(16, 45)
        shade = rgba(mix(top, clouds, rng.uniform(.58, .94)))
        for dx, dy, scale in [(-1, .2, .6), (0, 0, 1), (.95, .19, .72)]:
            cx, cy, r = x + dx * radius, y + dy * radius, radius * scale
            d.ellipse((cx-r, cy-r*.6, cx+r, cy+r*.6), fill=shade)
    for layer in range(3):
        phase = rng.uniform(0, 6.28)
        ridge = [(x, h * (.88 + layer * .055) + 29 * math.sin(x / 114 + phase)) for x in range(0, w + 8, 6)]
        d.polygon([(0, h), *ridge, (w, h)], fill=rgba(mix(bottom, hills, .36 + layer * .23)))
    save(img, rel, ss=1)


# ────────────────────────── 方块（7 张） ──────────────────────────
def gem_block(S, color, inset=0.04, radius=0.24, gloss=True):
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    m = int(S * inset)
    r = int(S * radius)
    box = [m, m, S - m, S - m]
    size = img.size
    # 底部唇边（立体厚度）
    fill_mask(img, rr_mask(size, box, r), rgba(darker(color, 0.32)))
    # 主体：上亮下暗
    face = [m, m, S - m, S - m - int(S * 0.07)]
    fill_mask(img, rr_mask(size, face, r), grad_layer(size, lighter(color, 0.22), darker(color, 0.06), y0=face[1], y1=face[3]))
    # 内斜面（亮边）
    stroke_ring(img, [face[0] + S * 0.02, face[1] + S * 0.02, face[2] - S * 0.02, face[3] - S * 0.02], r * 0.86, int(S * 0.025), lighter(color, 0.45), 150)
    if gloss:
        # 顶部硬高光（果冻感）
        gl = [face[0] + S * 0.12, face[1] + S * 0.07, face[2] - S * 0.12, face[1] + S * 0.36]
        fill_mask(img, rr_mask(size, gl, S * 0.12), grad_layer(size, WHITE, WHITE, 165, 30, y0=gl[1], y1=gl[3]))
        d = ImageDraw.Draw(img)
        d.ellipse([S * 0.18, S * 0.17, S * 0.27, S * 0.26], fill=rgba(WHITE, 230))
    # 外描边
    stroke_ring(img, box, r, max(2, int(S * 0.016)), darker(color, 0.45), 200)
    return img


# 顶面亮色、底面深色、切面反光和深边。角柱轮廓可在小尺寸辅助区分五色。
CANDY_SURFACES = [
    ((255, 158, 173), (197, 31, 96), (255, 204, 184), (132, 26, 76),
     [(0.31, 0.25), (0.66, 0.25), (0.80, 0.41), (0.73, 0.63), (0.52, 0.77), (0.30, 0.67), (0.20, 0.46)]),
    ((255, 215, 105), (228, 93, 15), (255, 245, 164), (142, 66, 23),
     [(0.34, 0.23), (0.66, 0.23), (0.81, 0.48), (0.66, 0.72), (0.34, 0.72), (0.19, 0.48)]),
    ((157, 241, 126), (11, 139, 101), (215, 255, 149), (23, 92, 67),
     [(0.38, 0.29), (0.75, 0.22), (0.77, 0.46), (0.58, 0.66), (0.24, 0.76), (0.23, 0.53)]),
    ((117, 215, 255), (29, 83, 207), (180, 248, 255), (30, 56, 133),
     [(0.49, 0.20), (0.69, 0.39), (0.74, 0.57), (0.62, 0.73), (0.39, 0.74), (0.26, 0.57), (0.31, 0.41)]),
    ((206, 167, 255), (114, 49, 199), (251, 208, 255), (74, 36, 134),
     [(0.52, 0.22), (0.79, 0.46), (0.56, 0.75), (0.25, 0.52)]),
]


def candy_tile(size, color):
    top, bottom, reflection, edge, outline = CANDY_SURFACES[PALETTE.index(color)]
    img = new_canvas(size, size)
    side = img.width
    box = (SS, SS, side - SS, side - SS)
    face = (0.047 * side, 0.048 * side, 0.953 * side, 0.909 * side)
    fill_mask(img, rr_mask(img.size, box, side * 0.087), grad_layer(img.size, top, edge))
    fill_mask(img, rr_mask(img.size, face, side * 0.069),
              grad_layer(img.size, top, bottom, y0=face[1], y1=face[3]))

    # 亮色切面集中在左上，深色集中在右下，沿用游园画面的日光方向。
    points = [(round(x * side), round(y * side)) for x, y in outline]
    center = (round(0.48 * side), round(0.48 * side))
    facets = Image.new("RGBA", img.size)
    draw = ImageDraw.Draw(facets)
    draw.polygon(points, fill=rgba(edge, 26))
    for a, b in zip(points, points[1:] + points[:1]):
        light = (a[0] + b[0] + a[1] + b[1]) / (2 * side)
        tint, strength = (reflection, round(104 - light * 53)) if light < 0.90 else (edge, round(24 + light * 19))
        draw.polygon([center, a, b], fill=rgba(tint, strength))
    draw.line(points + points[:1], fill=rgba(reflection, 70), width=round(side * 0.010), joint="curve")
    img.alpha_composite(facets)

    gloss = Image.new("RGBA", img.size)
    draw = ImageDraw.Draw(gloss)
    draw.line([(round(x * side), round(y * side)) for x, y in [(0.11, 0.30), (0.11, 0.17), (0.17, 0.11), (0.43, 0.11)]],
              width=round(side * 0.024), fill=rgba(reflection, 176), joint="curve")
    sparkle(draw, side * 0.22, side * 0.19, side * 0.075, rgba((255, 251, 230), 212))
    draw.line([(round(0.65 * side), round(0.86 * side)), (round(0.85 * side), round(0.86 * side))],
              width=round(side * 0.017), fill=rgba(reflection, 116))
    img.alpha_composite(gloss)
    stroke_ring(img, box, side * 0.087, round(side * 0.015), edge, 210)
    return img


def make_block(rel, color, stone=False, brittle=False):
    size = 160
    S = size * SS
    # 盘面糖块只留一像素接缝，圆角收在格边附近。图标和首页标志沿用各自的造型。
    tile_style = dict(inset=1 / size, radius=0.085)
    if stone:
        img = gem_block(S, (150, 140, 170), gloss=False, **tile_style)
        d = ImageDraw.Draw(img)
        rnd = random.Random(5)
        for _ in range(4):
            x = rnd.uniform(0.25, 0.75) * S
            y = rnd.uniform(0.25, 0.65) * S
            d.line([x, y, x + rnd.uniform(-0.12, 0.12) * S, y + rnd.uniform(0.08, 0.18) * S],
                   fill=rgba((96, 86, 120)), width=int(S * 0.018))
        for _ in range(5):
            x = rnd.uniform(0.2, 0.8) * S
            y = rnd.uniform(0.2, 0.75) * S
            r = rnd.uniform(0.02, 0.04) * S
            d.ellipse([x - r, y - r, x + r, y + r], fill=rgba((118, 108, 144)))
        save(img, rel)
        return
    if brittle:
        img = gem_block(S, (150, 210, 245), **tile_style)
        d = ImageDraw.Draw(img)
        crack = rgba((255, 255, 255), 220)
        w = int(S * 0.02)
        d.line([S * 0.3, S * 0.2, S * 0.45, S * 0.45, S * 0.36, S * 0.62, S * 0.5, S * 0.82], fill=crack, width=w, joint="curve")
        d.line([S * 0.45, S * 0.45, S * 0.7, S * 0.52, S * 0.8, S * 0.7], fill=crack, width=w, joint="curve")
        save(img, rel)
        return
    tile = candy_tile(size, color).resize((size, size), Image.Resampling.LANCZOS)
    pixels = np.array(tile)
    # 收拢 RGB 色阶以减小自动图集，边缘透明度保留原精度。
    rgb = pixels[:, :, :3].astype(np.uint16)
    pixels[:, :, :3] = np.minimum(255, (rgb + 4) // 8 * 8)
    save(Image.fromarray(pixels), rel, ss=1)


# ────────────────────────── 特殊叠加（6 张） ──────────────────────────
def make_special(rel, kind, color):
    size = 160
    S = size * SS
    img = new_canvas(size, size)
    d = ImageDraw.Draw(img)
    c = S / 2
    white = rgba(WHITE, 245)
    if kind in ("stripe_h", "stripe_v"):
        w = int(S * 0.11)
        for p in (0.36, 0.64):
            if kind == "stripe_h":
                d.rounded_rectangle([S * 0.12, S * p - w / 2, S * 0.88, S * p + w / 2], radius=w // 2, fill=white)
            else:
                d.rounded_rectangle([S * p - w / 2, S * 0.12, S * p + w / 2, S * 0.88], radius=w // 2, fill=white)
    elif kind == "rainbow":
        for i, col in enumerate(PALETTE):
            r = S * (0.34 - i * 0.05)
            d.arc([c - r, c - r + S * 0.08, c + r, c + r + S * 0.08], start=190, end=350,
                  fill=rgba(lighter(col, 0.25)), width=int(S * 0.045))
        sparkle(d, c, c + S * 0.06, S * 0.1)
    elif kind == "bomb":
        d.ellipse([c - S * 0.22, c - S * 0.16, c + S * 0.22, c + S * 0.28], fill=rgba((40, 30, 80), 235))
        d.ellipse([c - S * 0.12, c - S * 0.08, c - S * 0.02, c + S * 0.02], fill=rgba(WHITE, 200))
        d.line([c + S * 0.1, c - S * 0.12, c + S * 0.22, c - S * 0.28], fill=white, width=int(S * 0.04))
        sparkle(d, c + S * 0.25, c - S * 0.31, S * 0.08, rgba(GOLD, 255))
    elif kind == "cross":
        w = int(S * 0.11)
        d.rounded_rectangle([S * 0.12, c - w / 2, S * 0.88, c + w / 2], radius=w // 2, fill=white)
        d.rounded_rectangle([c - w / 2, S * 0.12, c + w / 2, S * 0.88], radius=w // 2, fill=white)
    elif kind == "prism":
        pts = [(c, S * 0.16), (S * 0.84, S * 0.76), (S * 0.16, S * 0.76)]
        d.polygon(pts, fill=rgba(WHITE, 90), outline=white, width=int(S * 0.045))
        sparkle(d, c, S * 0.52, S * 0.12)
    img = drop_shadow(img, S * 0.015, S * 0.02, 150, darker(color, 0.6))
    save(img, rel)


# ────────────────────────── UI 面板/按钮 ──────────────────────────
def enamel(w, h, top, bottom, metal, glint, alpha=255, cut=18):
    """九宫格珐琅饰面。金属包边和菱形镶钉全部落在固定尺寸的角区。"""
    img = new_canvas(w, h)
    def outline(inset, bevel):
        x, y = inset, inset
        right, base = w - inset, h - inset
        return [(int(a * SS), int(b * SS)) for a, b in [
            (x + bevel, y), (right - bevel, y), (right, y + bevel),
            (right, base - bevel), (right - bevel, base), (x + bevel, base),
            (x, base - bevel), (x, y + bevel)]]

    draw = ImageDraw.Draw(img)
    draw.polygon(outline(3, cut), fill=(95, 124, 131, 208))
    draw.polygon(outline(5, cut), fill=rgba(metal))
    mask = Image.new("L", img.size)
    ImageDraw.Draw(mask).polygon(outline(7, cut - 1), fill=255)
    fill_mask(img, mask, grad_layer(img.size, top, bottom, alpha, alpha))
    draw = ImageDraw.Draw(img)
    rim = outline(10, cut - 3)
    draw.line(rim + [rim[0]], fill=rgba(glint, 165), width=SS)
    draw.line(rim[:3], fill=rgba(glint, 235), width=SS)
    for left in (True, False):
        for upper in (True, False):
            x = cut + 5 if left else w - cut - 5
            y = 16 if upper else h - 16
            pts = [(x, y-3), (x+3, y), (x, y+3), (x-3, y)]
            draw.polygon([(a*SS, b*SS) for a,b in pts], fill=rgba(glint))
    return img


def make_festival_art():
    """三枚小型纸艺装饰，按 Prefab 编排独立运动。"""
    for name in ("balloon", "pinwheel", "butterfly"):
        img = new_canvas(96, 96)
        d = ImageDraw.Draw(img)
        def points(coords):
            return [(round(x * SS), round(y * SS)) for x, y in coords]
        def ellipse(box, color, outline=None):
            d.ellipse([round(x * SS) for x in box], fill=color, outline=outline, width=2 * SS)
        def line(coords, color, width=2):
            d.line(points(coords), fill=color, width=round(width * SS))
        def shape(coords, color, edge):
            pts = points(coords)
            d.polygon(pts, fill=color)
            d.line(pts + pts[:1], fill=edge, width=2 * SS, joint="curve")

        coral, apricot, mint, blue = "#ff776a", "#ffd16e", "#64d5be", "#62bde1"
        ink = "#936354"
        if name == "balloon":
            line([(29,53),(41,83),(52,83),(67,53)], ink)
            shape([(18,39),(25,54),(40,70),(55,70),(72,54),(78,36)],coral,ink)
            ellipse((16,6,79,62),coral,ink)
            ellipse((28,7,67,62),apricot)
            ellipse((42,7,54,62),mint)
            line([(23,47),(32,52),(45,54),(59,53),(72,47)],"#fff1c6",3)
            ellipse((26,18,32,26),"#fff7d6")
            shape([(37,78),(59,78),(56,91),(40,91)],"#cc8454",ink)
            line([(38,80),(57,80)],apricot,3)
        elif name == "pinwheel":
            for i,(face,fold) in enumerate([(coral,"#bf5660"),(apricot,"#dfa044"),(mint,"#399d9d"),(blue,"#457fad")]):
                def turn(points):
                    return [(48+round(x*math.cos(i*math.pi/2)-y*math.sin(i*math.pi/2)),
                             48+round(x*math.sin(i*math.pi/2)+y*math.cos(i*math.pi/2))) for x,y in points]
                shape(turn([(0,0),(-9,-26),(15,-43),(28,-32)]),face,fold)
                shape(turn([(0,0),(-9,-26),(-4,-16)]),fold,fold)
            ellipse((41,41,55,55),"#ffeba4","#b88647")
        else:
            for sign in (-1,1):
                def wing(coords): return [(48+sign*x,y) for x,y in coords]
                shape(wing([(1,46),(12,24),(35,12),(42,15),(39,38),(28,53),(8,58)]),coral,"#a95463")
                shape(wing([(2,53),(23,46),(33,57),(26,74),(16,78),(5,69)]),apricot,"#b46f59")
                ellipse(tuple([48+sign*24-5,29,48+sign*24+5,41]),"#fff4b8")
                line(wing([(3,43),(9,29),(14,26)]),"#63516c",1.8)
            ellipse((45,39,51,68),"#684c68")
        save(img, "art/fx/festival_" + name + ".png")


def make_popup(rel, w, h):
    save(enamel(w, h, (255, 253, 224), (255, 220, 189),
                (209, 139, 83), (255, 249, 208), cut=28), rel)


def make_glass(rel, w, h):
    save(enamel(w, h, (255, 253, 228), (203, 239, 224),
                (99, 169, 162), (255, 255, 231), 255, 14), rel)


def make_strip(rel, w, h):
    """胶囊条：近白中性底（运行时/Prefab 用 color 染色：Toast/横幅/标签/雾）。"""
    S = SS
    img = new_canvas(w, h)
    size = img.size
    r = (h // 2 - 4) * S
    box = [4 * S, 4 * S, (w - 4) * S, (h - 4) * S]
    fill_mask(img, rr_mask(size, box, r), grad_layer(size, (255, 255, 255), (228, 226, 240), y0=box[1], y1=box[3]))
    stroke_ring(img, box, r, 2 * S, (255, 255, 255), 160)
    save(img, rel)


def button3d(w, h, r, top, bottom, lip, rim=WHITE, lip_h=10, shadow=True):
    S = SS
    img = new_canvas(w, h)
    size = img.size
    box = [6 * S, 4 * S, (w - 6) * S, (h - 8) * S]
    if shadow:
        soft_shadow(img, box, r * S, offset=(0, 4 * S), blur=4 * S, alpha=90)
    fill_mask(img, rr_mask(size, box, r * S), rgba(lip))
    face = [box[0], box[1], box[2], box[3] - lip_h * S]
    fill_mask(img, rr_mask(size, face, r * S), grad_layer(size, top, bottom, y0=face[1], y1=face[3]))
    # 上半截硬高光
    hl = [face[0] + 10 * S, face[1] + 5 * S, face[2] - 10 * S, face[1] + (face[3] - face[1]) * 0.46]
    fill_mask(img, rr_mask(size, hl, (r - 6) * S), grad_layer(size, WHITE, WHITE, 120, 26, y0=hl[1], y1=hl[3]))
    stroke_ring(img, face, r * S, max(2, int(2 * S)), rim, 110)
    return img


def make_button(rel, kind):
    w, h = 256, 128
    if kind == "btn_primary":
        img = button3d(w, h, 28, (255, 157, 83), (235, 93, 65), (178, 73, 66), rim=(255, 239, 190), lip_h=7)
    elif kind == "btn_secondary":
        img = button3d(w, h, 28, (79, 204, 201), (26, 147, 163), (40, 113, 137), rim=(225, 255, 225), lip_h=7)
    elif kind == "btn_ghost":
        img = button3d(w, h, 30, (236, 230, 255), (204, 190, 255), (150, 128, 230), rim=(150, 128, 230), shadow=False)
    elif kind == "btn_icon":
        w = h = 128
        img = button3d(w, h, 54, (168, 140, 255), (110, 78, 236), VIOLET_DEEP, lip_h=9)
    elif kind == "btn_close":
        w = h = 96
        img = button3d(w, h, 40, (255, 120, 150), (236, 64, 110), (170, 30, 76), lip_h=8)
    else:
        img = button3d(w, h, 30, (244, 240, 255), (220, 210, 255), (170, 152, 236))
    save(img, rel)


def make_bar(rel, kind):
    w, h = 256, 24
    S = SS
    img = new_canvas(w, h)
    size = img.size
    box = [2 * S, 2 * S, (w - 2) * S, (h - 2) * S]
    r = (h // 2 - 2) * S
    if kind == "track":
        fill_mask(img, rr_mask(size, box, r), rgba((14, 8, 44), 190))
        stroke_ring(img, box, r, 2 * S, WHITE, 60)
    else:
        # 近白底：Prefab 里按用途染色（等级金 / 糖能粉 / 影子紫）
        fill_mask(img, rr_mask(size, box, r), grad_layer(size, WHITE, (226, 222, 236), y0=box[1], y1=box[3]))
        hl = [box[0] + 6 * S, box[1] + 2 * S, box[2] - 6 * S, box[1] + (box[3] - box[1]) * 0.45]
        fill_mask(img, rr_mask(size, hl, 3 * S), rgba(WHITE, 170))
    save(img, rel)


def board_outline(w, h, inset, cut):
    left = top = inset
    right, bottom = w - inset, h - inset
    return [(round(x * SS), round(y * SS)) for x, y in [
        (left + cut, top), (right - cut, top), (right, top + cut), (right, bottom - cut),
        (right - cut, bottom), (left + cut, bottom), (left, bottom - cut), (left, top + cut),
    ]]


def make_board_tray(rel, w, h):
    img = new_canvas(w, h)
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).polygon(board_outline(w, h, 4, 18), fill=255)
    fill_mask(img, mask, grad_layer(img.size, (115, 178, 188), (121, 191, 172)))

    # 几块大切面和边缘反光贯穿整盘，格槽纹理另行叠在上方。
    facets = Image.new("RGBA", img.size)
    draw = ImageDraw.Draw(facets)

    def face(points, color):
        draw.polygon([(round(x * w * SS), round(y * h * SS)) for x, y in points], fill=color)

    face([(0, 0), (0.44, 0), (0.07, 0.44), (0, 0.61)], (212, 242, 232, 64))
    face([(0.44, 0), (0.55, 0), (0, 0.67), (0, 0.61)], (237, 255, 236, 44))
    face([(0.85, 0), (1, 0), (1, 0.64), (0.65, 0.40)], (67, 133, 173, 53))
    face([(1, 0.64), (1, 1), (0.39, 1)], (172, 221, 181, 53))
    face([(0, 0.79), (0.26, 0.60), (0.43, 1), (0, 1)], (90, 163, 161, 47))
    face([(0.19, 1), (0.61, 0.79), (0.50, 1)], (255, 233, 163, 56))
    fill_mask(img, mask, facets)
    save(img, rel)


def make_board_frame(rel, w, h):
    img = new_canvas(w, h)
    frame = Image.new("L", img.size, 0)
    draw = ImageDraw.Draw(frame)
    draw.polygon(board_outline(w, h, 2, 26), fill=255)
    draw.polygon(board_outline(w, h, 12, 16), fill=0)
    fill_mask(img, frame, grad_layer(img.size, (174, 117, 67), (76, 54, 56)))
    draw = ImageDraw.Draw(img)
    for inset, cut, color, width in [
        (2, 26, (83, 64, 63, 255), 1),
        (4, 24, (255, 221, 155, 255), 2),
        (7, 21, (190, 133, 78, 255), 2),
        (10, 18, (32, 95, 97, 255), 2),
        (12, 16, (135, 237, 222, 220), 1),
    ]:
        path = board_outline(w, h, inset, cut)
        draw.line(path + path[:1], fill=color, width=width * SS)

    # 四个转角使用短金翼形压边，金色中心扣件嵌进横梁。
    for right in (False, True):
        for bottom in (False, True):
            def point(x, y):
                return (round((w - x if right else x) * SS), round((h - y if bottom else y) * SS))

            wing = [(2, 37), (2, 25), (25, 2), (46, 2), (38, 8), (28, 8), (9, 27), (9, 32)]
            draw.polygon([point(x, y) for x, y in wing], fill=(239, 185, 105, 255))
            draw.line([point(5, 29), point(28, 5), point(39, 5)], fill=(255, 238, 179, 255), width=2 * SS)
    for bottom in (False, True):
        def clasp(points):
            return [(round((w / 2 + x) * SS), round((h - y if bottom else y) * SS)) for x, y in points]

        draw.polygon(clasp([(-53, 3), (53, 3), (32, 11), (12, 11), (0, 18), (-12, 11), (-32, 11)]),
                     fill=(233, 185, 104, 255))
        draw.polygon(clasp([(-17, 6), (0, 2), (17, 6), (0, 14)]), fill=(27, 94, 91, 255))
        draw.polygon(clasp([(-9, 6), (0, 4), (9, 6), (0, 10)]), fill=(138, 232, 199, 255))
    save(img, rel)


def make_hud_plate(rel):
    w, h = 96, 72
    img = new_canvas(w, h)
    outer = board_outline(w, h, 2, 11)
    trim = board_outline(w, h, 4, 9)
    face = board_outline(w, h, 7, 6)
    draw = ImageDraw.Draw(img)
    draw.polygon(outer, fill=(106, 123, 112, 255))
    trim_mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(trim_mask).polygon(trim, fill=255)
    fill_mask(img, trim_mask, grad_layer(img.size, (255, 233, 174), (188, 139, 81)))
    face_mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(face_mask).polygon(face, fill=255)
    fill_mask(img, face_mask, grad_layer(img.size, (230, 249, 239), (165, 218, 209)))
    draw.line(face + face[:1], fill=(118, 177, 167, 255), width=SS)
    draw.line([(13 * SS, 8 * SS), ((w - 13) * SS, 8 * SS)], fill=(253, 255, 240, 255), width=SS)
    save(img, rel)


def make_arena_action(rel):
    w, h = 132, 88
    img = new_canvas(w, h)
    body = board_outline(w, h, 2, 21)
    top = board_outline(w, h - 10, 5, 19)
    face = board_outline(w, h - 10, 9, 15)
    draw = ImageDraw.Draw(img)
    draw.polygon(body, fill=(132, 80, 44, 255))
    draw.line(body + body[:1], fill=(111, 72, 43, 255), width=2 * SS)
    draw.polygon(top, fill=(246, 200, 113, 255))
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).polygon(face, fill=255)
    fill_mask(img, mask, grad_layer(img.size, (255, 242, 183), (237, 168, 76), y1=(h-10)*SS))
    draw.line(face + face[:1], fill=(211, 151, 68, 255), width=SS)
    draw.line([(25 * SS, 10 * SS), ((w - 25) * SS, 10 * SS)], fill=(255, 249, 214, 255), width=2 * SS)
    save(img, rel)


def make_cell(rel):
    """透明格槽使用细边和轻微的内阴影，透出托盘的大切面。"""
    w = h = 96
    img = new_canvas(w, h)
    size = img.size
    box = [2 * SS, 2 * SS, (w - 2) * SS, (h - 2) * SS]
    r = 6 * SS
    fill_mask(img, rr_mask(size, box, r), grad_layer(size, (75, 133, 145), (194, 234, 214), 33, 55, y0=box[1], y1=box[3]))
    stroke_ring(img, box, r, 2 * SS, (45, 105, 116), 166)
    lip = [value + ((1 if i < 2 else -1) * 2 * SS) for i, value in enumerate(box)]
    stroke_ring(img, lip, r - 2 * SS, SS, (226, 253, 228), 108)
    save(img, rel)


def make_ghost_fill(rel):
    w = h = 96
    S = SS
    img = new_canvas(w, h)
    box = [S, S, (w - 1) * S, (h - 1) * S]
    fill_mask(img, rr_mask(img.size, box, 8 * S), rgba(WHITE, 255))
    save(img, rel)


def make_ghost_border(rel):
    size = 96
    img = new_canvas(size, size)
    box = [3 * SS, 3 * SS, 93 * SS, 93 * SS]
    stroke_ring(img, box, 10 * SS, 9 * SS, (40, 58, 69))
    stroke_ring(img, [6 * SS, 6 * SS, 90 * SS, 90 * SS], 7 * SS, 3 * SS, WHITE)
    # 延长每段虚线，保留深色底边和中心亮线，便于窄屏从格线中认出落点。
    draw = ImageDraw.Draw(img)
    for start in (21, 44, 67):
        low, high = start * SS, (start + 8) * SS
        draw.rectangle((low, 0, high, img.height), fill=(0, 0, 0, 0))
        draw.rectangle((0, low, img.width, high), fill=(0, 0, 0, 0))
    save(img, rel)


def make_frame_gold(rel, w, h, r):
    S = SS
    img = new_canvas(w, h)
    size = img.size
    box = [8 * S, 8 * S, (w - 8) * S, (h - 8) * S]
    glow = Image.new("RGBA", size, (0, 0, 0, 0))
    stroke_ring(glow, box, r * S, 6 * S, GOLD, 220)
    glow = glow.filter(ImageFilter.GaussianBlur(4 * S))
    img.alpha_composite(glow)
    ring = Image.new("RGBA", size, (0, 0, 0, 0))
    stroke_ring(ring, box, r * S, 5 * S, GOLD, 255)
    stroke_ring(ring, [box[0] + 1 * S, box[1] + 1 * S, box[2] - 1 * S, box[3] - 1 * S], (r - 1) * S, 2 * S, (255, 244, 190), 255)
    img.alpha_composite(ring)
    save(img, rel)


def make_mask(rel):
    """遮罩：满幅纯色（不带投影/圆角，避免四周露边）。颜色由 Prefab 的 Sprite.color 决定。"""
    img = Image.new("RGBA", (128 * SS, 128 * SS), (255, 255, 255, 255))
    save(img, rel)


# ────────────────────────── 图标 ──────────────────────────
def glyph_canvas():
    size = 96
    S = size * SS
    return new_canvas(size, size), S


def make_ctrl(rel, symbol):
    """控制类图标：白色粗字形 + 深色投影，放在彩色立体按钮上。"""
    img, S = glyph_canvas()
    d = ImageDraw.Draw(img)
    c = S / 2
    lw = int(S * 0.11)
    col = rgba(WHITE)

    def rr(box, r, fill=None):
        d.rounded_rectangle([int(v) for v in box], radius=int(r), fill=fill)

    if symbol in ("pause", "pause_small"):
        w = int(S * 0.15)
        rr([S * 0.27, S * 0.22, S * 0.27 + w, S * 0.78], w // 2, col)
        rr([S * 0.58, S * 0.22, S * 0.58 + w, S * 0.78], w // 2, col)
    elif symbol == "play":
        d.polygon([(S * 0.34, S * 0.2), (S * 0.8, S * 0.5), (S * 0.34, S * 0.8)], fill=col)
    elif symbol == "home":
        d.polygon([(c, S * 0.14), (S * 0.88, S * 0.5), (S * 0.12, S * 0.5)], fill=col)
        rr([S * 0.24, S * 0.46, S * 0.76, S * 0.86], S * 0.06, col)
        rr([S * 0.43, S * 0.62, S * 0.57, S * 0.86], S * 0.03, (0, 0, 0, 0))
    elif symbol in ("back", "left"):
        d.line([S * 0.64, S * 0.2, S * 0.32, S * 0.5, S * 0.64, S * 0.8], fill=col, width=lw, joint="curve")
        for (x, y) in [(0.64, 0.2), (0.32, 0.5), (0.64, 0.8)]:
            d.ellipse([S * x - lw / 2, S * y - lw / 2, S * x + lw / 2, S * y + lw / 2], fill=col)
    elif symbol == "right":
        d.line([S * 0.36, S * 0.2, S * 0.68, S * 0.5, S * 0.36, S * 0.8], fill=col, width=lw, joint="curve")
        for (x, y) in [(0.36, 0.2), (0.68, 0.5), (0.36, 0.8)]:
            d.ellipse([S * x - lw / 2, S * y - lw / 2, S * x + lw / 2, S * y + lw / 2], fill=col)
    elif symbol == "rotate":
        d.arc([S * 0.2, S * 0.2, S * 0.8, S * 0.8], 60, 350, fill=col, width=lw)
        d.polygon([(S * 0.66, S * 0.08), (S * 0.92, S * 0.26), (S * 0.62, S * 0.4)], fill=col)
    elif symbol == "drop":
        d.line([c, S * 0.14, c, S * 0.56], fill=col, width=lw)
        d.polygon([(c - S * 0.22, S * 0.48), (c + S * 0.22, S * 0.48), (c, S * 0.76)], fill=col)
        rr([S * 0.22, S * 0.8, S * 0.78, S * 0.9], S * 0.05, col)
    elif symbol in ("1x", "2x"):
        n = 1 if symbol == "1x" else 2
        for i in range(n):
            x0 = S * (0.3 + i * 0.22) - (S * 0.11 if n == 2 else 0)
            d.polygon([(x0, S * 0.26), (x0 + S * 0.26, S * 0.5), (x0, S * 0.74)], fill=col)
    elif symbol == "share":
        for (x, y) in [(0.28, 0.5), (0.7, 0.26), (0.7, 0.74)]:
            d.ellipse([S * x - S * 0.11, S * y - S * 0.11, S * x + S * 0.11, S * y + S * 0.11], fill=col)
        d.line([S * 0.28, S * 0.5, S * 0.7, S * 0.26], fill=col, width=int(lw * 0.7))
        d.line([S * 0.28, S * 0.5, S * 0.7, S * 0.74], fill=col, width=int(lw * 0.7))
    elif symbol == "hint":
        d.ellipse([S * 0.24, S * 0.12, S * 0.76, S * 0.62], fill=col)
        rr([S * 0.38, S * 0.6, S * 0.62, S * 0.72], S * 0.03, col)
        rr([S * 0.4, S * 0.76, S * 0.6, S * 0.86], S * 0.04, col)
    elif symbol == "restart":
        d.arc([S * 0.2, S * 0.2, S * 0.8, S * 0.8], 130, 410, fill=col, width=lw)
        d.polygon([(S * 0.12, S * 0.24), (S * 0.42, S * 0.2), (S * 0.3, S * 0.48)], fill=col)
    elif symbol == "undo":
        d.arc([S * 0.26, S * 0.28, S * 0.82, S * 0.84], 200, 450, fill=col, width=lw)
        d.polygon([(S * 0.1, S * 0.46), (S * 0.38, S * 0.3), (S * 0.4, S * 0.6)], fill=col)
    elif symbol == "close":
        d.line([S * 0.26, S * 0.26, S * 0.74, S * 0.74], fill=col, width=lw)
        d.line([S * 0.74, S * 0.26, S * 0.26, S * 0.74], fill=col, width=lw)
    elif symbol == "settings":
        teeth = 8
        for i in range(teeth):
            ang = i * 2 * math.pi / teeth
            x, y = c + math.cos(ang) * S * 0.31, c + math.sin(ang) * S * 0.31
            d.ellipse([x - S * 0.09, y - S * 0.09, x + S * 0.09, y + S * 0.09], fill=col)
        d.ellipse([c - S * 0.3, c - S * 0.3, c + S * 0.3, c + S * 0.3], fill=col)
        d.ellipse([c - S * 0.12, c - S * 0.12, c + S * 0.12, c + S * 0.12], fill=(0, 0, 0, 0))
    elif symbol == "burst":
        d.polygon([(S * 0.56, S * 0.08), (S * 0.24, S * 0.56), (S * 0.48, S * 0.56),
                   (S * 0.4, S * 0.92), (S * 0.78, S * 0.4), (S * 0.54, S * 0.4)], fill=col)
    img = drop_shadow(img, S * 0.03, S * 0.02, 140, OUTLINE)
    save(img, rel)


def make_icon(rel, symbol, color, second=None):
    """内容图标：彩色字形 + 统一深紫贴纸描边（与按钮/卡片同一套语言）。"""
    img, S = glyph_canvas()
    d = ImageDraw.Draw(img)
    c = S / 2
    second = second or lighter(color, 0.45)
    lw = max(3, int(S * 0.08))

    def rr(box, r, fill=None, outline=None, width=0):
        d.rounded_rectangle([int(v) for v in box], radius=int(r), fill=fill, outline=outline, width=width)

    def star_pts(r_out, r_in, cx=c, cy=c):
        pts = []
        for i in range(10):
            ang = -math.pi / 2 + i * math.pi / 5
            r = r_out if i % 2 == 0 else r_in
            pts.append((cx + math.cos(ang) * r, cy + math.sin(ang) * r))
        return pts

    outline = True
    if symbol == "coin":
        d.ellipse([S * 0.14, S * 0.14, S * 0.86, S * 0.86], fill=rgba(GOLD_DEEP))
        d.ellipse([S * 0.14, S * 0.12, S * 0.86, S * 0.8], fill=rgba(GOLD))
        d.ellipse([S * 0.3, S * 0.26, S * 0.7, S * 0.66], outline=rgba(lighter(GOLD, 0.5)), width=int(lw * 0.8))
        d.ellipse([S * 0.24, S * 0.2, S * 0.36, S * 0.3], fill=rgba(WHITE, 220))
    elif symbol == "star":
        d.polygon(star_pts(S * 0.42, S * 0.2, c, c + S * 0.02), fill=rgba(GOLD_DEEP))
        d.polygon(star_pts(S * 0.42, S * 0.2), fill=rgba(GOLD))
        d.polygon(star_pts(S * 0.2, S * 0.09, c - S * 0.04, c - S * 0.06), fill=rgba(lighter(GOLD, 0.55)))
    elif symbol == "star_empty":
        d.polygon(star_pts(S * 0.42, S * 0.2), fill=rgba((214, 206, 240)))
        d.polygon(star_pts(S * 0.3, S * 0.14, c, c + S * 0.02), fill=rgba((196, 186, 230)))
        outline = False
        img = sticker_outline(img, int(S * 0.025), (150, 136, 206))
    elif symbol == "lock":
        d.arc([S * 0.28, S * 0.12, S * 0.72, S * 0.62], 180, 360, fill=rgba((214, 206, 240)), width=int(lw * 1.2))
        rr([S * 0.18, S * 0.42, S * 0.82, S * 0.88], S * 0.12, rgba(GOLD))
        rr([S * 0.18, S * 0.42, S * 0.82, S * 0.6], S * 0.12, rgba(lighter(GOLD, 0.3)))
        d.ellipse([S * 0.44, S * 0.56, S * 0.56, S * 0.68], fill=rgba(GOLD_DEEP))
    elif symbol == "check":
        d.ellipse([S * 0.1, S * 0.1, S * 0.9, S * 0.9], fill=rgba(GREEN))
        d.line([S * 0.28, S * 0.52, S * 0.44, S * 0.68, S * 0.74, S * 0.34], fill=rgba(WHITE), width=lw, joint="curve")
    elif symbol == "flame":
        d.polygon([(c, S * 0.08), (S * 0.8, S * 0.52), (S * 0.7, S * 0.88), (S * 0.3, S * 0.88), (S * 0.2, S * 0.52)], fill=rgba(ORANGE))
        d.polygon([(c, S * 0.4), (S * 0.66, S * 0.66), (S * 0.6, S * 0.86), (S * 0.4, S * 0.86), (S * 0.34, S * 0.66)], fill=rgba(GOLD))
    elif symbol == "calendar":
        rr([S * 0.14, S * 0.2, S * 0.86, S * 0.86], S * 0.12, rgba(WHITE))
        rr([S * 0.14, S * 0.2, S * 0.86, S * 0.42], S * 0.12, rgba(color))
        d.rectangle([S * 0.14, S * 0.32, S * 0.86, S * 0.42], fill=rgba(color))
        for i in range(3):
            d.ellipse([S * 0.26 + i * S * 0.18, S * 0.56, S * 0.36 + i * S * 0.18, S * 0.66], fill=rgba(color))
    elif symbol == "score":
        rr([S * 0.16, S * 0.14, S * 0.84, S * 0.86], S * 0.12, rgba(WHITE))
        for i in range(3):
            rr([S * 0.28, S * 0.3 + i * S * 0.16, S * 0.72, S * 0.38 + i * S * 0.16], S * 0.04, rgba(color if i == 0 else second))
    elif symbol == "chain":
        d.ellipse([S * 0.1, S * 0.32, S * 0.54, S * 0.76], outline=rgba(color), width=int(lw * 1.2))
        d.ellipse([S * 0.46, S * 0.24, S * 0.9, S * 0.68], outline=rgba(second), width=int(lw * 1.2))
    elif symbol == "block":
        rr([S * 0.14, S * 0.14, S * 0.6, S * 0.6], S * 0.12, rgba(color))
        rr([S * 0.4, S * 0.4, S * 0.86, S * 0.86], S * 0.12, rgba(second))
        rr([S * 0.2, S * 0.18, S * 0.5, S * 0.28], S * 0.04, rgba(WHITE, 150))
    elif symbol == "row":
        for i in range(3):
            rr([S * 0.12, S * 0.2 + i * S * 0.22, S * 0.88, S * 0.36 + i * S * 0.22], S * 0.06, rgba(color if i == 1 else second))
    elif symbol == "sugar":
        rr([S * 0.22, S * 0.32, S * 0.78, S * 0.86], S * 0.16, rgba(color))
        rr([S * 0.3, S * 0.38, S * 0.7, S * 0.5], S * 0.06, rgba(WHITE, 140))
        d.ellipse([S * 0.34, S * 0.1, S * 0.66, S * 0.38], fill=rgba(WHITE))
    elif symbol == "start":
        d.polygon([(c, S * 0.08), (S * 0.78, S * 0.62), (S * 0.22, S * 0.62)], fill=rgba(color))
        d.polygon([(S * 0.36, S * 0.62), (S * 0.64, S * 0.62), (c, S * 0.92)], fill=rgba(GOLD))
        d.ellipse([S * 0.42, S * 0.3, S * 0.58, S * 0.46], fill=rgba(WHITE))
    elif symbol == "shield":
        d.polygon([(c, S * 0.1), (S * 0.86, S * 0.28), (S * 0.78, S * 0.68), (c, S * 0.9), (S * 0.22, S * 0.68), (S * 0.14, S * 0.28)], fill=rgba(color))
        d.line([S * 0.34, S * 0.5, S * 0.46, S * 0.62, S * 0.68, S * 0.38], fill=rgba(WHITE), width=lw, joint="curve")
    elif symbol == "slow":
        d.ellipse([S * 0.12, S * 0.12, S * 0.88, S * 0.88], fill=rgba(WHITE))
        d.ellipse([S * 0.12, S * 0.12, S * 0.88, S * 0.88], outline=rgba(color), width=lw)
        d.line([c, c, c, S * 0.28], fill=rgba(INK), width=lw)
        d.line([c, c, S * 0.68, S * 0.62], fill=rgba(INK), width=lw)
    elif symbol == "special":
        pts = []
        for i in range(8):
            ang = i * math.pi / 4
            r = S * (0.44 if i % 2 == 0 else 0.2)
            pts.append((c + math.cos(ang) * r, c + math.sin(ang) * r))
        d.polygon(pts, fill=rgba(GOLD))
        d.ellipse([c - S * 0.08, c - S * 0.08, c + S * 0.08, c + S * 0.08], fill=rgba(WHITE))
    elif symbol == "stone":
        d.polygon([(S * 0.2, S * 0.78), (S * 0.28, S * 0.36), (S * 0.56, S * 0.16), (S * 0.84, S * 0.42), (S * 0.76, S * 0.8)], fill=rgba((150, 140, 170)))
        d.polygon([(S * 0.28, S * 0.36), (S * 0.56, S * 0.16), (S * 0.6, S * 0.4)], fill=rgba((190, 182, 210)))
    elif symbol == "mutation_frost":
        for i in range(3):
            ang = i * math.pi / 3
            dx, dy = math.cos(ang) * S * 0.36, math.sin(ang) * S * 0.36
            d.line([c - dx, c - dy, c + dx, c + dy], fill=rgba((150, 220, 255)), width=lw)
        d.ellipse([c - S * 0.08, c - S * 0.08, c + S * 0.08, c + S * 0.08], fill=rgba(WHITE))
    elif symbol == "mutation_fog":
        for i in range(3):
            rr([S * (0.12 + i * 0.06), S * (0.24 + i * 0.2), S * (0.88 - i * 0.04), S * (0.38 + i * 0.2)], S * 0.07, rgba(mix((200, 196, 230), WHITE, i * 0.25)))
    elif symbol == "mutation_mirror":
        d.line([c, S * 0.1, c, S * 0.9], fill=rgba(WHITE), width=int(lw * 0.7))
        d.polygon([(S * 0.14, S * 0.28), (S * 0.42, S * 0.5), (S * 0.14, S * 0.72)], fill=rgba(PURPLE))
        d.polygon([(S * 0.86, S * 0.28), (S * 0.58, S * 0.5), (S * 0.86, S * 0.72)], fill=rgba(lighter(PURPLE, 0.35)))
    elif symbol == "mutation_inverted":
        d.polygon([(c, S * 0.86), (S * 0.82, S * 0.34), (S * 0.18, S * 0.34)], fill=rgba(ORANGE))
        rr([S * 0.42, S * 0.1, S * 0.58, S * 0.4], S * 0.05, rgba(WHITE))
    elif symbol == "mutation_mono":
        d.ellipse([S * 0.1, S * 0.32, S * 0.56, S * 0.78], fill=rgba(PINK))
        d.ellipse([S * 0.44, S * 0.22, S * 0.9, S * 0.68], fill=rgba(lighter(PINK, 0.3)))
    elif symbol == "mutation_backflow":
        for i in range(2):
            d.arc([S * 0.12, S * 0.24 + i * S * 0.24, S * 0.88, S * 0.74 + i * S * 0.24], 200, 340, fill=rgba(BLUE), width=lw)
        d.polygon([(S * 0.1, S * 0.4), (S * 0.3, S * 0.2), (S * 0.34, S * 0.46)], fill=rgba(BLUE))
    elif symbol == "mutation_brittle":
        d.polygon([(S * 0.5, S * 0.08), (S * 0.84, S * 0.5), (S * 0.58, S * 0.5), (S * 0.7, S * 0.92), (S * 0.2, S * 0.44), (S * 0.46, S * 0.44)], fill=rgba((150, 220, 255)))
    elif symbol == "mutation_magnet":
        d.arc([S * 0.16, S * 0.14, S * 0.84, S * 0.9], 180, 360, fill=rgba(PINK), width=int(lw * 1.6))
        d.rectangle([S * 0.16, S * 0.5, S * 0.32, S * 0.66], fill=rgba(PINK))
        d.rectangle([S * 0.68, S * 0.5, S * 0.84, S * 0.66], fill=rgba(PINK))
        d.rectangle([S * 0.16, S * 0.66, S * 0.32, S * 0.8], fill=rgba(WHITE))
        d.rectangle([S * 0.68, S * 0.66, S * 0.84, S * 0.8], fill=rgba(WHITE))
    elif symbol.startswith("chapter_"):
        idx = int(symbol.split("_")[1])
        col = PALETTE[(idx - 1) % 5]
        outline = False
        orb = gem_block(S, col, inset=0.1, radius=0.5)
        img.alpha_composite(orb)
        d = ImageDraw.Draw(img)
        sparkle(d, S * 0.68, S * 0.3, S * 0.1)
    else:
        d.ellipse([S * 0.12, S * 0.12, S * 0.88, S * 0.88], fill=rgba(lighter(color, 0.3)))

    if outline:
        img = sticker_outline(img, int(S * 0.035))
    save(img, rel)


# ────────────────────────── 特效（8 张） ──────────────────────────
def make_clear_fx():
    # Two broken spectral arcs and fine radial splinters. Leave the middle
    # transparent so the gem and its score stay legible during expansion.
    corona = new_canvas(192, 192)
    draw = ImageDraw.Draw(corona)
    rng = random.Random(821)
    spectrum = [(45, 251, 238), (135, 119, 255), (255, 79, 168), (255, 214, 86)]
    for i in range(16):
        angle = 22.5 * i + rng.uniform(-3, 3)
        radius = rng.uniform(58, 72) * SS
        cx = cy = 96 * SS
        box = (cx-radius, cy-radius, cx+radius, cy+radius)
        color = spectrum[i // 4]
        draw.arc(box, angle, angle + rng.uniform(12, 23), fill=rgba(color), width=2*SS)
        for j in range(2):
            rad = math.radians(angle + j * 8)
            dx, dy = math.cos(rad), math.sin(rad)
            start, tip = rng.uniform(45, 61)*SS, rng.uniform(70, 94)*SS
            half = rng.uniform(0.7, 2.8)*SS
            draw.polygon([(cx+dx*start-dy*half, cy+dy*start+dx*half),
                          (cx+dx*tip, cy+dy*tip),
                          (cx+dx*start+dy*half, cy+dy*start-dx*half)], fill=rgba(lighter(color, 0.4)))
    bloom = corona.filter(ImageFilter.GaussianBlur(2.8*SS))
    save(Image.alpha_composite(bloom, corona), "art/fx/corona.png")

    # Neutral lens streak: the sprite supplies the match or row hue in game.
    y, x = np.mgrid[-1:1:64j, -1:1:256j]
    envelope = np.clip(1-x*x, 0, 1)**1.5
    halo = 0.55*np.exp(-4*x*x - 6*y*y)
    core = np.exp(-abs(y) / (0.018 + 0.068*envelope))
    alpha = np.clip(envelope*(halo+core), 0, 1)
    streak = Image.new("RGBA", (256, 64), WHITE)
    streak.putalpha(Image.fromarray((alpha*255).astype(np.uint8)))
    save(streak, "art/fx/streak.png", 1)

    gem = new_canvas(32, 40)
    draw = ImageDraw.Draw(gem)
    facets = [(15, 2), (28, 12), (23, 28), (10, 38), (4, 16)]
    for i, tone in enumerate([255, 195, 118, 165, 226]):
        tri = [facets[i], facets[(i+1) % len(facets)], (14, 15)]
        draw.polygon([(x*SS, y*SS) for x, y in tri], fill=(tone, tone, tone, 255))
    save(gem, "art/fx/crystal_chip.png")


def make_impact_art():
    def polygon(draw, points, color):
        draw.polygon([(round(x * SS), round(y * SS)) for x, y in points], fill=color)

    # Five long flight feathers overlap shorter coverts. Each feather has a
    # ridge and two differently lit faces; the hinge sits at bottom left.
    wing = new_canvas(192, 132)
    d = ImageDraw.Draw(wing)
    feathers = [
        ((13, 110), (162, 3), (87, 78), (194, 114, 255)),
        ((16, 116), (189, 14), (107, 89), (93, 170, 255)),
        ((20, 118), (184, 44), (109, 104), (65, 233, 255)),
        ((16, 121), (163, 75), (93, 117), (154, 123, 255)),
        ((12, 123), (133, 100), (71, 126), (255, 113, 207)),
        ((8, 119), (112, 48), (63, 104), (255, 192, 78)),
        ((5, 120), (84, 69), (44, 116), (255, 232, 147)),
    ]
    for root, tip, heel, color in feathers:
        spine = (tip[0]*0.48+root[0]*0.52, tip[1]*0.48+root[1]*0.52-7)
        polygon(d, [root, spine, tip, heel], rgba(darker(color, 0.24)))
        polygon(d, [root, spine, heel], rgba(color))
        polygon(d, [spine, tip, heel], rgba(lighter(color, 0.45)))
        polygon(d, [root, spine, tip, (spine[0]+3, spine[1]+3)], rgba(WHITE))
    save(wing, "art/fx/crystal_wing.png")

    bolt = new_canvas(256, 64)
    d = ImageDraw.Draw(bolt)
    polygon(d, [(0,41),(59,22),(85,28),(117,8),(108,27),(158,17),(149,33),
                (255,16),(175,41),(183,27),(95,48),(106,30),(85,36),(64,30)], rgba(WHITE))
    polygon(d, [(52,29),(76,9),(79,19),(108,3),(75,25),(74,16)], rgba(WHITE,205))
    polygon(d, [(154,36),(192,45),(185,49),(234,55),(174,52),(180,46)], rgba(WHITE,215))
    save(Image.alpha_composite(bolt.filter(ImageFilter.GaussianBlur(2*SS)), bolt), "art/fx/arc_bolt.png")

    # The converging lines only occupy the margins of the board.
    rays = new_canvas(240, 360)
    d = ImageDraw.Draw(rays)
    rng = random.Random(2317)
    for i in range(116):
        a = 2*math.pi*(i+rng.uniform(-0.4,0.4))/116
        dx, dy = math.cos(a), math.sin(a)
        edge = min(121/max(abs(dx), 0.001),181/max(abs(dy), 0.001))
        reach = rng.uniform(0.62, 0.94)
        half = rng.uniform(0.5, 3.1)
        outer = (120+edge*dx,180+edge*dy)
        tip = (120+edge*dx*reach,180+edge*dy*reach)
        polygon(d, [(outer[0]-dy*half, outer[1]+dx*half), tip,
                    (outer[0]+dy*half,outer[1]-dx*half)], rgba(WHITE,rng.randint(80,205)))
    save(rays, "art/fx/impact_rays.png")

    plate = new_canvas(368, 86)
    d = ImageDraw.Draw(plate)
    polygon(d, [(4,71),(49,48),(30,50),(81,23),(281,9),(259,19),(346,8),
                (314,27),(366,23),(307,54),(324,53),(276,71),(55,80),(74,68)], rgba((64,42,168)))
    polygon(d, [(13,62),(64,38),(44,39),(92,20),(299,6),(273,21),(355,14),
                (315,36),(337,35),(274,62),(59,73),(82,59)], rgba((19,12,52)))
    polygon(d, [(42,42),(93,18),(295,5),(270,12),(100,23)], rgba((122,250,255)))
    polygon(d, [(62,73),(270,58),(332,33),(299,53),(326,47),(278,67)], rgba((255,106,198)))
    for x,y in [(19,46),(36,34),(314,58),(328,47)]:
        polygon(d, [(x,y),(x+20,y-9),(x+13,y-3),(x-4,y+4)], rgba((255,221,104)))
    save(plate, "art/fx/impact_plate.png")


def make_fx(rel, kind):
    size = 256
    S = size * SS
    img = new_canvas(size, size)
    d = ImageDraw.Draw(img)
    c = S / 2
    if kind == "spark":
        for i in range(8):
            ang = i * math.pi / 4
            length = S * (0.44 if i % 2 == 0 else 0.3)
            w = S * 0.035
            pts = [(c + math.cos(ang) * length, c + math.sin(ang) * length),
                   (c + math.cos(ang + 1.57) * w, c + math.sin(ang + 1.57) * w),
                   (c - math.cos(ang) * S * 0.04, c - math.sin(ang) * S * 0.04),
                   (c + math.cos(ang - 1.57) * w, c + math.sin(ang - 1.57) * w)]
            d.polygon(pts, fill=rgba(WHITE, 235))
        img = img.filter(ImageFilter.GaussianBlur(S * 0.004))
    elif kind == "star":
        sparkle(d, c, c, S * 0.44, rgba(WHITE, 245))
    elif kind == "frost":
        for i in range(6):
            ang = i * math.pi / 3
            x2, y2 = c + math.cos(ang) * S * 0.42, c + math.sin(ang) * S * 0.42
            d.line([c, c, x2, y2], fill=rgba((210, 240, 255), 235), width=int(S * 0.024))
            for t in (0.5, 0.75):
                bx, by = c + math.cos(ang) * S * 0.42 * t, c + math.sin(ang) * S * 0.42 * t
                for s in (-1, 1):
                    a2 = ang + s * 0.7
                    d.line([bx, by, bx + math.cos(a2) * S * 0.08, by + math.sin(a2) * S * 0.08], fill=rgba((210, 240, 255), 220), width=int(S * 0.018))
    elif kind == "shockwave":
        for i in range(3):
            r = S * (0.18 + i * 0.1)
            d.ellipse([c - r, c - r, c + r, c + r], outline=rgba(WHITE, 220 - i * 60), width=int(S * 0.024))
        img = img.filter(ImageFilter.GaussianBlur(S * 0.004))
    elif kind == "prism":
        for i, col in enumerate(PALETTE):
            r = S * (0.12 + i * 0.07)
            d.ellipse([c - r, c - r, c + r, c + r], outline=rgba(lighter(col, 0.2), 210), width=int(S * 0.02))
    elif kind == "confetti":
        rnd = random.Random(7)
        for i in range(30):
            x = rnd.randint(int(S * 0.1), int(S * 0.9))
            y = rnd.randint(int(S * 0.1), int(S * 0.9))
            col = PALETTE[i % 5] if i % 6 else GOLD
            w, h = S * rnd.uniform(0.025, 0.04), S * rnd.uniform(0.012, 0.02)
            ang = rnd.uniform(0, math.pi)
            pts = [(x + math.cos(ang) * w - math.sin(ang) * h, y + math.sin(ang) * w + math.cos(ang) * h),
                   (x - math.cos(ang) * w - math.sin(ang) * h, y - math.sin(ang) * w + math.cos(ang) * h),
                   (x - math.cos(ang) * w + math.sin(ang) * h, y - math.sin(ang) * w - math.cos(ang) * h),
                   (x + math.cos(ang) * w + math.sin(ang) * h, y + math.sin(ang) * w - math.cos(ang) * h)]
            d.polygon(pts, fill=rgba(col, 240))
    elif kind == "ring":
        d.ellipse([c - S * 0.4, c - S * 0.4, c + S * 0.4, c + S * 0.4], outline=rgba(WHITE, 230), width=int(S * 0.035))
        img = img.filter(ImageFilter.GaussianBlur(S * 0.006))
    elif kind == "glow":
        yy, xx = np.mgrid[0:S, 0:S]
        dist = np.sqrt((xx - c) ** 2 + (yy - c) ** 2) / (S * 0.48)
        a = np.clip(1 - dist, 0, 1) ** 2.2 * 255
        arr = np.zeros((S, S, 4), dtype=np.uint8)
        arr[:, :, :3] = 255
        arr[:, :, 3] = a.astype(np.uint8)
        img = Image.fromarray(arr, "RGBA")
    save(img, rel)


# ────────────────────────── 品牌（3 张） ──────────────────────────
def make_logo():
    """Logo 图形：一组错落的宝石方块 + 闪光（标题文字由 Label 承担）。"""
    w, h = 600, 200
    img = new_canvas(w, h)
    cells = [(0, 1, PINK), (1, 1, PINK), (1, 0, ORANGE), (2, 0, ORANGE), (3, 0, GREEN), (3, 1, BLUE), (4, 1, PURPLE)]
    cs = 74
    ox = (w - 5 * cs) / 2
    oy = (h - 2 * cs) / 2
    for (cx, cy, col) in cells:
        g = gem_block(cs * SS, col).resize((cs * SS, cs * SS))
        img.alpha_composite(g, (int((ox + cx * cs) * SS), int((oy + cy * cs) * SS)))
    d = ImageDraw.Draw(img)
    sparkle(d, (ox + 4.9 * cs) * SS, (oy + 0.1 * cs) * SS, 22 * SS)
    sparkle(d, (ox - 0.2 * cs) * SS, (oy + 0.5 * cs) * SS, 14 * SS)
    img = drop_shadow(img, 6 * SS, 6 * SS, 150, (8, 2, 30))
    save(img, "art/ui/logo.png")


def make_share_card():
    w, h = 500, 400
    S = SS
    img = grad_layer((w * S, h * S), SKY_TOP, SKY_BOTTOM)
    d = ImageDraw.Draw(img)
    rnd = random.Random(3)
    for i in range(14):
        x, y = rnd.randint(0, w) * S, rnd.randint(0, h) * S
        r = rnd.randint(20, 70) * S
        layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
        ImageDraw.Draw(layer).ellipse([x - r, y - r, x + r, y + r], fill=rgba(PALETTE[i % 5], 60))
        img.alpha_composite(layer.filter(ImageFilter.GaussianBlur(14 * S)))
    for _ in range(30):
        x, y = rnd.randint(0, w) * S, rnd.randint(0, h) * S
        d.ellipse([x - S, y - S, x + S, y + S], fill=rgba(WHITE, 180))
    fill_mask(img, rr_mask(img.size, [40 * S, 40 * S, (w - 40) * S, (h - 40) * S], 28 * S), rgba(WHITE, 36))
    stroke_ring(img, [40 * S, 40 * S, (w - 40) * S, (h - 40) * S], 28 * S, 2 * S, WHITE, 90)
    save(img, "art/ui/share_card.png")


def make_placeholder():
    size = 64
    S = SS
    img = new_canvas(size, size)
    d = ImageDraw.Draw(img)
    fill_mask(img, rr_mask(img.size, [6 * S, 6 * S, (size - 6) * S, (size - 6) * S], 12 * S), rgba((90, 70, 170), 200))
    d.line([20 * S, 20 * S, 44 * S, 44 * S], fill=rgba(WHITE, 200), width=4 * S)
    d.line([44 * S, 20 * S, 20 * S, 44 * S], fill=rgba(WHITE, 200), width=4 * S)
    save(img, "art/ui/placeholder.png")


# ────────────────────────── 主流程 ──────────────────────────
def make_gesture_art():
    # Pointing glove. Coordinates are in a 96 px square, with its fingertip at (18, 10).
    scale = 4
    glove = Image.new("RGBA", (96 * scale, 96 * scale))
    pen = ImageDraw.Draw(glove)
    outline = [(18, 9)]
    def curve(a, b, end):
        start = outline[-1]
        for t in np.linspace(0, 1, 12)[1:]:
            outline.append(tuple((1-t)**3 * start[i] + 3*t*(1-t)**2*a[i] +
                                 3*t*t*(1-t)*b[i] + t**3*end[i] for i in (0, 1)))
    curve((11, 7), (8, 14), (12, 21))
    curve((16, 28), (25, 42), (33, 54))
    curve((24, 49), (19, 45), (14, 50))
    curve((9, 56), (17, 63), (25, 69))
    curve((35, 78), (41, 81), (48, 84))
    curve((52, 86), (53, 90), (57, 91))
    curve((67, 91), (83, 81), (87, 73))
    curve((89, 69), (86, 66), (85, 62))
    curve((86, 53), (83, 46), (76, 37))
    curve((71, 31), (66, 32), (63, 36))
    curve((59, 27), (53, 25), (48, 31))
    curve((44, 24), (38, 23), (34, 29))
    curve((28, 20), (24, 12), (18, 9))
    points = [(round(x*scale), round(y*scale)) for x, y in outline]
    pen.polygon(points, fill=(252, 251, 255, 255))
    pen.line(points + points[:1], fill=(71, 47, 116, 255), width=4*scale, joint="curve")
    for x, y, dx, dy in [(34, 29, 9, 14), (48, 31, 8, 12), (63, 36, 6, 9)]:
        pen.line((x*scale,y*scale,(x+dx)*scale,(y+dy)*scale), fill=(179,159,217,255), width=3*scale)
    pen.line([(50*scale,81*scale),(61*scale,79*scale),(76*scale,70*scale),(83*scale,63*scale)],
             fill=(176,154,219,255), width=4*scale, joint="curve")
    glove.resize((144, 144), Image.Resampling.LANCZOS).save(os.path.join(ART, "icon", "guide_hand.png"))

    # The opaque perimeter joins the four flat shade strips at exactly the same alpha.
    side = 192
    y, x = np.mgrid[:side, :side]
    distance = np.hypot((x + .5 - side / 2) / (side / 2), (y + .5 - side / 2) / (side / 2))
    t = np.clip((distance - .69) / .30, 0, 1)
    alpha = np.uint8(255 * t * t * (3 - 2 * t))
    spot = Image.new("RGBA", (side, side), "white")
    spot.putalpha(Image.fromarray(alpha))
    spot.save(os.path.join(ART, "fx", "guide_spot.png"))


def main():
    ensure(ART)

    make_festival_art()

    # 9 背景
    make_background("art/bg/bg_home.jpg", SKY_TOP, SKY_BOTTOM, (255, 246, 218), (112, 202, 166), 1)
    for ch, (top, bottom, a, b) in CHAPTER_THEMES.items():
        make_background(f"art/bg/bg_ch{ch}.jpg", top, bottom, a, b, 10 + ch)
    make_background("art/bg/bg_daily.jpg", (148, 218, 234), (255, 229, 178), (255, 245, 227), (153, 197, 125), 21)
    make_background("art/bg/bg_result.jpg", (246, 185, 165), (255, 233, 181), (255, 245, 218), (227, 157, 139), 22)

    # 棋盘（3 + 2 新增）
    make_board_tray("art/board/board_tray.png", 620, 992)
    make_board_frame("art/board/board_frame.png", 640, 1012)
    make_cell("art/board/cell.png")
    make_hud_plate("art/hud_plate.png")
    make_arena_action("art/arena_action.png")
    make_ghost_fill("art/board/ghost_fill.png")
    make_ghost_border("art/board/ghost_border.png")

    # 7 方块
    for i, col in enumerate(PALETTE):
        make_block(f"art/blocks/block_{i}.png", col)
    make_block("art/blocks/block_stone.png", None, stone=True)
    make_block("art/blocks/block_brittle.png", None, brittle=True)

    # 6 特殊叠加
    for kind, col in [("stripe_h", GREEN), ("stripe_v", GREEN), ("rainbow", PURPLE), ("bomb", PINK), ("cross", BLUE), ("prism", PURPLE)]:
        make_special(f"art/special/{kind}.png", kind, col)

    # 面板/按钮/条
    make_glass("art/ui/panel_card.png", 256, 256)
    make_popup("art/ui/panel_popup.png", 384, 384)
    make_strip("art/ui/panel_strip.png", 256, 96)
    for kind in ["btn_primary", "btn_secondary", "btn_ghost", "btn_icon", "btn_close"]:
        make_button(f"art/ui/{kind}.png", kind)
    make_bar("art/ui/bar_track.png", "track")
    make_bar("art/ui/bar_fill.png", "fill")
    make_mask("art/ui/mask.png")
    make_frame_gold("art/ui/frame_gold.png", 256, 256, 24)

    # 图标：异变 8
    mutations = ["mutation_frost", "mutation_fog", "mutation_mirror", "mutation_inverted",
                 "mutation_mono", "mutation_backflow", "mutation_brittle", "mutation_magnet"]
    for i, m in enumerate(mutations):
        make_icon(f"art/icon/{m}.png", m, PALETTE[i % 5])

    # 天赋 10
    talents = [("talent_score", "score", PINK), ("talent_chain", "chain", ORANGE),
               ("talent_block", "block", GREEN), ("talent_row", "row", BLUE),
               ("talent_sugar", "sugar", PURPLE), ("talent_start", "start", ORANGE),
               ("talent_shield", "shield", BLUE), ("talent_slow", "slow", GREEN),
               ("talent_special", "special", GOLD), ("talent_stone", "stone", (150, 140, 170))]
    for name, symbol, col in talents:
        make_icon(f"art/icon/{name}.png", symbol, col)

    # 目标 6
    goals = [("goal_score", "score", PINK), ("goal_rows", "row", BLUE),
             ("goal_color", "block", PURPLE), ("goal_special", "special", GOLD),
             ("goal_burst", "sugar", PURPLE), ("goal_stone", "stone", (150, 140, 170))]
    for name, symbol, col in goals:
        make_icon(f"art/icon/{name}.png", symbol, col)

    # 章节 6
    for i in range(1, 7):
        make_icon(f"art/icon/chapter_{i}.png", f"chapter_{i}", PALETTE[(i - 1) % 5])

    # 资源 6
    resources = [("icon_coin", "coin", GOLD), ("icon_star", "star", GOLD), ("icon_lock", "lock", INK_SOFT),
                 ("icon_check", "check", GREEN), ("icon_flame", "flame", ORANGE), ("icon_calendar", "calendar", BLUE)]
    for name, symbol, col in resources:
        make_icon(f"art/icon/{name}.png", symbol, col)

    # 控制 14 + 3 新增（设置/撤销/糖爆）
    controls = [("ctrl_pause", "pause"), ("ctrl_restart", "restart"), ("ctrl_home", "home"),
                ("ctrl_back", "back"), ("ctrl_play", "play"), ("ctrl_pause_small", "pause_small"),
                ("ctrl_1x", "1x"), ("ctrl_2x", "2x"), ("ctrl_share", "share"), ("ctrl_hint", "hint"),
                ("ctrl_left", "left"), ("ctrl_right", "right"), ("ctrl_rotate", "rotate"), ("ctrl_drop", "drop"),
                ("ctrl_settings", "settings"), ("ctrl_undo", "undo"), ("ctrl_burst", "burst")]
    for name, symbol in controls:
        make_ctrl(f"art/icon/{name}.png", symbol)

    make_gesture_art()

    # 2 星级
    make_icon("art/icon/star_filled.png", "star", GOLD)
    make_icon("art/icon/star_empty.png", "star_empty", (214, 206, 240))

    # 8 特效
    for kind in ["spark", "star", "frost", "shockwave", "prism", "confetti", "ring", "glow"]:
        make_fx(f"art/fx/{kind}.png", kind)
    make_clear_fx()
    make_impact_art()

    # 3 品牌
    make_logo()
    make_share_card()
    make_placeholder()

    # 分包里的局内背景（ch1..ch6 / daily 进章加载）与 resources 同源，必须同步，否则局内仍是旧皮
    bundles = os.path.join(ROOT, "assets", "bundles")
    for ch in range(1, 7):
        shutil.copyfile(os.path.join(ART, "bg", f"bg_ch{ch}.jpg"), os.path.join(bundles, f"ch{ch}", f"bg_ch{ch}.jpg"))
    shutil.copyfile(os.path.join(ART, "bg", "bg_daily.jpg"), os.path.join(bundles, "daily", "bg_daily.jpg"))

    count = 0
    for _, _, files in os.walk(ART):
        count += len([f for f in files if f.endswith((".png", ".jpg"))])
    print(f"[art] 产出 {count} 张图 → {ART}")


if __name__ == "__main__":
    main()
