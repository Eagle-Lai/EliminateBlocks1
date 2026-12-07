#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Prefab 换皮 v4「极光糖晶」：只改表现（颜色/描边/贴图/尺寸/少量装饰节点），不改节点职责与组件绑定语义。

规则：
  1. 文字按「所在表面」取色（见 ThemeConfig 头注释）：
       深色表面（背景/遮罩/玻璃卡/胶囊条/彩色按钮）→ 白 / 淡紫，标题与大数字加深紫描边，小字加柔和投影；
       浅色表面（奶白弹窗/ghost 按钮）               → 墨紫 / 灰紫。
  2. 遮罩/胶囊条/进度条按 THEME 染色；遮罩改为满幅纯色。
  3. 用汉字充当图标的按钮（设/重/‖/旋/←/→/爆/撤/灯）换成图标子节点，并绑定 UIButton.iconSprite/iconNode。
  4. 列表格子（关卡格/日历格/天赋卡）的按钮皮从 secondary 改为 tile（玻璃卡）。
  5. 首页补游戏名标题（Label），弹窗内容按新边框重排。
默认重新导出当前糖果游园设计图层。历史 v4 换皮需显式传入 --legacy-v4。
"""
import copy
import glob
import json
import os
import math
import random
import string

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PREFABS = os.path.join(ROOT, "assets", "resources", "prefabs")
ART = os.path.join(ROOT, "assets", "resources", "art")
UIBUTTON = "8e99cfcJaxEzpWP1egCKRaR"

# ────────── THEME（与 ThemeConfig.ts 保持一致） ──────────
WHITE = (255, 255, 255, 255)
ON_DARK_SOFT = (200, 190, 255, 255)
INK = (40, 30, 90, 255)
INK_SOFT = (112, 100, 160, 255)
OUTLINE_DARK = (34, 20, 78, 255)
GOLD = (255, 200, 56, 255)
GOLD_OUTLINE = (150, 70, 10, 255)
PRIMARY_OUTLINE = (178, 84, 8, 255)
SECONDARY_OUTLINE = (28, 66, 160, 255)
ICON_OUTLINE = (56, 30, 140, 255)
GHOST_TEXT = (84, 60, 170, 255)
VIOLET = (124, 92, 236, 255)
MASK = (12, 6, 40, 186)
STRIP = (22, 14, 64, 225)
SUGAR = (255, 96, 170, 255)
SHADOW_GHOST = (176, 120, 255, 210)
SOFT_SHADOW = (10, 4, 40, 200)

# 旧色 → 角色
ROLE_BY_RGB = {
    (74, 48, 62): "primary",
    (59, 42, 31): "primary",
    (154, 116, 136): "secondary",
    (139, 115, 85): "secondary",
    (255, 250, 253): "white",
    (255, 252, 245): "white",
    (255, 255, 255): "white",
    (255, 196, 64): "gold",
    (255, 200, 56): "gold",
    (255, 92, 138): "score",
    # v4 自身的值（保证幂等）
    (40, 30, 90): "primary",
    (112, 100, 160): "secondary",
    (200, 190, 255): "secondary",
    (84, 60, 170): "primary",
}

LIGHT_FRAMES = {"panel_popup", "btn_ghost", "hud_plate", "arena_action"}
DARK_FRAMES = {
    "panel_card", "panel_strip", "mask", "btn_primary", "btn_secondary", "btn_icon", "btn_close",
    "bar_track", "bar_fill", "board_tray",
}


def rid(n=22):
    return "".join(random.choice(string.ascii_letters + string.digits + "+/") for _ in range(n))


def color_obj(c):
    return {"__type__": "cc.Color", "r": c[0], "g": c[1], "b": c[2], "a": c[3] if len(c) > 3 else 255}


# ────────── 资源 uuid ──────────
FRAMES = {}
for meta in glob.glob(os.path.join(ART, "**", "*.meta"), recursive=True):
    d = json.load(open(meta, encoding="utf-8"))
    for sub in (d.get("subMetas") or {}).values():
        if sub.get("importer") == "sprite-frame":
            FRAMES[os.path.splitext(os.path.basename(meta[:-5]))[0]] = sub["uuid"]
UUID2NAME = {v: k for k, v in FRAMES.items()}


class Prefab:
    def __init__(self, path):
        self.path = path
        self.data = json.load(open(path, encoding="utf-8"))
        self.hits = 0

    # ── 查询 ──
    def node(self, i):
        return self.data[i]

    def root(self):
        return 1

    def children(self, i):
        return [c["__id__"] for c in self.data[i].get("_children", [])]

    def find(self, path):
        cur = self.root()
        if not path:
            return cur
        for name in path.split("/"):
            nxt = None
            for c in self.children(cur):
                if self.data[c].get("_name") == name:
                    nxt = c
                    break
            if nxt is None:
                return None
            cur = nxt
        return cur

    def comp(self, i, t):
        for c in self.data[i].get("_components", []):
            o = self.data[c["__id__"]]
            if o.get("__type__") == t:
                return o
        return None

    def comp_index(self, i, t):
        for c in self.data[i].get("_components", []):
            if self.data[c["__id__"]].get("__type__") == t:
                return c["__id__"]
        return None

    def frame_name(self, i):
        s = self.comp(i, "cc.Sprite")
        if not s or not s.get("_spriteFrame"):
            return None
        return UUID2NAME.get(s["_spriteFrame"].get("__uuid__"))

    def parent(self, i):
        p = self.data[i].get("_parent")
        return p["__id__"] if p else None

    def iter_nodes(self):
        stack = [self.root()]
        while stack:
            i = stack.pop()
            yield i
            stack.extend(self.children(i))

    # ── 修改 ──
    def set_color(self, comp, c):
        cur = comp.get("_color")
        new = color_obj(c)
        if cur != new:
            comp["_color"] = new
            self.hits += 1

    def set_frame(self, i, name):
        s = self.comp(i, "cc.Sprite")
        uuid = FRAMES[name]
        if s.get("_spriteFrame", {}) is None or s.get("_spriteFrame", {}).get("__uuid__") != uuid:
            s["_spriteFrame"] = {"__uuid__": uuid, "__expectedType__": "cc.SpriteFrame"}
            self.hits += 1

    def set_size(self, i, w, h):
        ut = self.comp(i, "cc.UITransform")
        if ut["_contentSize"]["width"] != w or ut["_contentSize"]["height"] != h:
            ut["_contentSize"]["width"], ut["_contentSize"]["height"] = w, h
            self.hits += 1

    def set_pos(self, i, x, y):
        p = self.data[i]["_lpos"]
        if p["x"] != x or p["y"] != y:
            p["x"], p["y"] = x, y
            self.hits += 1

    def set_active(self, i, v):
        if self.data[i].get("_active", True) != v:
            self.data[i]["_active"] = v
            self.hits += 1

    def label_style(self, lb, color=None, outline=None, shadow=None, size=None, bold=None, text=None):
        if color is not None:
            self.set_color(lb, color)
        if outline is not None:
            on = outline is not False
            if lb.get("_enableOutline") != on:
                lb["_enableOutline"] = on
                self.hits += 1
            if on:
                c, w = outline
                lb["_outlineColor"] = color_obj(c)
                lb["_outlineWidth"] = w
        if shadow is not None:
            on = shadow is not False
            if lb.get("_enableShadow") != on:
                lb["_enableShadow"] = on
                self.hits += 1
            if on:
                c, dy, blur = shadow
                lb["_shadowColor"] = color_obj(c)
                lb["_shadowOffset"] = {"__type__": "cc.Vec2", "x": 0, "y": dy}
                lb["_shadowBlur"] = blur
        if size is not None and lb["_fontSize"] != size:
            lb["_fontSize"] = size
            lb["_actualFontSize"] = size
            lb["_lineHeight"] = round(size * 1.25)
            self.hits += 1
        if bold is not None and lb.get("_isBold") != bold:
            lb["_isBold"] = bold
            self.hits += 1
        if text is not None and lb["_string"] != text:
            lb["_string"] = text
            self.hits += 1

    def _template(self, t):
        for o in self.data:
            if o.get("__type__") == t:
                return o
        return None

    def add_node(self, parent, name, w, h, x=0, y=0, index=None):
        existing = None
        for c in self.children(parent):
            if self.data[c].get("_name") == name:
                existing = c
        if existing is not None:
            return existing, False
        layer = self.data[parent].get("_layer", 33554432)
        nid = len(self.data)
        node = {
            "__type__": "cc.Node", "_name": name, "_objFlags": 0, "__editorExtras__": {},
            "_parent": {"__id__": parent}, "_children": [], "_active": True, "_components": [],
            "_prefab": None,
            "_lpos": {"__type__": "cc.Vec3", "x": x, "y": y, "z": 0},
            "_lrot": {"__type__": "cc.Quat", "x": 0, "y": 0, "z": 0, "w": 1},
            "_lscale": {"__type__": "cc.Vec3", "x": 1, "y": 1, "z": 1},
            "_mobility": 0, "_layer": layer,
            "_euler": {"__type__": "cc.Vec3", "x": 0, "y": 0, "z": 0},
            "_id": rid(),
        }
        self.data.append(node)
        kids = self.data[parent]["_children"]
        if index is None:
            kids.append({"__id__": nid})
        else:
            kids.insert(index, {"__id__": nid})
        ut = copy.deepcopy(self._template("cc.UITransform"))
        ut["node"] = {"__id__": nid}
        ut["_contentSize"] = {"__type__": "cc.Size", "width": w, "height": h}
        ut["_anchorPoint"] = {"__type__": "cc.Vec2", "x": 0.5, "y": 0.5}
        ut["_id"] = rid()
        self.data.append(ut)
        node["_components"].append({"__id__": len(self.data) - 1})
        self.hits += 1
        return nid, True

    def add_sprite(self, nid, frame, color=WHITE, sliced=False):
        idx = self.comp_index(nid, "cc.Sprite")
        if idx is None:
            sp = copy.deepcopy(self._template("cc.Sprite"))
            sp["node"] = {"__id__": nid}
            sp["_id"] = rid()
            self.data.append(sp)
            idx = len(self.data) - 1
            self.data[nid]["_components"].append({"__id__": idx})
        sp = self.data[idx]
        sp["_type"] = 1 if sliced else 0
        sp["_sizeMode"] = 0
        sp["_color"] = color_obj(color)
        sp["_spriteFrame"] = {"__uuid__": FRAMES[frame], "__expectedType__": "cc.SpriteFrame"}
        return idx

    def add_label(self, nid, text, size, color, bold=True):
        idx = self.comp_index(nid, "cc.Label")
        if idx is None:
            template = self._template("cc.Label")
            if template is None:
                with open(os.path.join(PREFABS, "game", "HUD.prefab"), encoding="utf-8") as source:
                    template = next(item for item in json.load(source) if item.get("__type__") == "cc.Label")
            lb = copy.deepcopy(template)
            lb["node"] = {"__id__": nid}
            lb["_id"] = rid()
            self.data.append(lb)
            idx = len(self.data) - 1
            self.data[nid]["_components"].append({"__id__": idx})
        lb = self.data[idx]
        lb["_string"] = text
        lb["_overflow"] = 0
        self.label_style(lb, color=color, size=size, bold=bold)
        return lb

    def save(self):
        with open(self.path, "w", encoding="utf-8", newline="\n") as fp:
            json.dump(self.data, fp, ensure_ascii=False, indent=2)
            fp.write("\n")


# ────────── 1. 通用文字表面规则 ──────────
def surface_of(pf, i):
    cur = i
    while cur is not None:
        f = pf.frame_name(cur)
        if f in LIGHT_FRAMES:
            return "light"
        if f in DARK_FRAMES or (f and f.startswith("bg_")):
            return "dark"
        cur = pf.parent(cur)
    return "dark"


def restyle_labels(pf):
    for i in pf.iter_nodes():
        lb = pf.comp(i, "cc.Label")
        if not lb:
            continue
        c = lb["_color"]
        role = ROLE_BY_RGB.get((c["r"], c["g"], c["b"]))
        if role is None:
            continue
        surf = surface_of(pf, i)
        fs = lb["_fontSize"]
        on_button = pf.comp(pf.parent(i), UIBUTTON) is not None if pf.parent(i) is not None else False
        if surf == "dark":
            color = {"primary": WHITE, "secondary": ON_DARK_SOFT, "white": WHITE, "gold": GOLD, "score": GOLD}[role]
            if on_button:
                frame = pf.frame_name(pf.parent(i))
                oc = {"btn_primary": PRIMARY_OUTLINE, "btn_secondary": SECONDARY_OUTLINE, "btn_icon": ICON_OUTLINE}.get(frame, OUTLINE_DARK)
                pf.label_style(lb, color=WHITE, outline=(oc, 3 if fs >= 24 else 2), shadow=False)
            elif fs >= 26 or (lb.get("_isBold") and fs >= 20):
                pf.label_style(lb, color=color, outline=(OUTLINE_DARK, 3 if fs >= 26 else 2), shadow=(SOFT_SHADOW, -2, 2))
            else:
                pf.label_style(lb, color=color, outline=False, shadow=(SOFT_SHADOW, -1, 2))
        else:
            if on_button and pf.frame_name(pf.parent(i)) == "btn_ghost":
                pf.label_style(lb, color=GHOST_TEXT, outline=False, shadow=False)
            else:
                color = {"primary": INK, "secondary": INK_SOFT, "white": WHITE, "gold": GOLD, "score": GOLD}[role]
                pf.label_style(lb, color=color, outline=False, shadow=False)


# ────────── 2. 通用贴图染色 ──────────
# 全屏层适配：设计高 1334，高屏（最高 2.3 宽高比 → 1725）下背景按比例放大铺满（cover），遮罩直接超大覆盖
BG_COVER = (976, 1736)
MASK_COVER = (1600, 3200)


def restyle_sprites(pf):
    for i in pf.iter_nodes():
        f = pf.frame_name(i)
        sp = pf.comp(i, "cc.Sprite")
        if not sp:
            continue
        name = pf.node(i)["_name"]
        if name in ("Bg", "BgArt", "BgFill") and (f or "").startswith("bg_"):
            pf.set_size(i, *BG_COVER)
        elif name in ("Mask", "Vignette") and f == "mask":
            pf.set_size(i, *MASK_COVER)
        if f == "mask":
            if name == "Vignette":
                pf.set_color(sp, (6, 2, 24, 70))
            else:
                pf.set_color(sp, MASK)
        elif f == "panel_strip":
            if name == "Fog":
                pf.set_color(sp, (52, 40, 110, 236))
            elif name == "Panel":
                pass  # Banner：运行时按种类染色
            else:
                pf.set_color(sp, STRIP)


# ────────── 3. 图标按钮 ──────────
def icon_button(pf, path, icon, scale=0.56, hide_label=True):
    i = pf.find(path)
    if i is None:
        return
    ut = pf.comp(i, "cc.UITransform")
    w, h = ut["_contentSize"]["width"], ut["_contentSize"]["height"]
    side = round(min(w, h) * scale)
    nid, _ = pf.add_node(i, "Icon", side, side, 0, 3)
    pf.set_size(nid, side, side)
    sidx = pf.add_sprite(nid, icon)
    btn = pf.comp(i, UIBUTTON)
    if btn is not None:
        if btn.get("iconSprite") != {"__id__": sidx} or btn.get("iconNode") != {"__id__": nid}:
            btn["iconSprite"] = {"__id__": sidx}
            btn["iconNode"] = {"__id__": nid}
            pf.hits += 1
    if hide_label:
        lab = pf.find(path + "/Label")
        if lab is not None:
            pf.set_active(lab, False)


def set_skin(pf, path, skin):
    i = pf.find(path)
    if i is None:
        return
    btn = pf.comp(i, UIBUTTON)
    if btn is not None and btn.get("skin") != skin:
        btn["skin"] = skin
        pf.hits += 1


def lab(pf, path, **kw):
    i = pf.find(path)
    if i is None:
        return
    lb = pf.comp(i, "cc.Label")
    if lb:
        pf.label_style(lb, **kw)


def spr(pf, path, frame=None, color=None):
    i = pf.find(path)
    if i is None:
        return
    if frame:
        pf.set_frame(i, frame)
    if color:
        pf.set_color(pf.comp(i, "cc.Sprite"), color)


def pos(pf, path, x, y):
    i = pf.find(path)
    if i is not None:
        pf.set_pos(i, x, y)


def size(pf, path, w, h):
    i = pf.find(path)
    if i is not None:
        pf.set_size(i, w, h)


TITLE_DARK = dict(color=WHITE, outline=(OUTLINE_DARK, 4), shadow=(SOFT_SHADOW, -3, 3))


# ────────── 4. 每个 Prefab 的专项 ──────────
def hud(pf, pre=""):
    pos(pf, pre + "Btn_Restart", -258, 44)
    pos(pf, pre + "Btn_Pause", -186, 44)
    pos(pf, pre + "MutationBadgeHost", -46, 54)
    icon_button(pf, pre + "Btn_Pause", "ctrl_pause")
    icon_button(pf, pre + "Btn_Restart", "ctrl_restart")
    lab(pf, pre + "Score", )
    for card in ("ScoreCard", "LevelCard", "GoalCard", "NextCard"):
        node = pf.find(pre + card)
        if node is not None:
            pf.set_pos(node, pf.data[node]["_lpos"]["x"], -42)
        spr(pf, pre + card, color=WHITE)
    lab(pf, pre + "ScoreCard/Score", color=WHITE, outline=(OUTLINE_DARK, 3), shadow=(SOFT_SHADOW, -2, 2))
    lab(pf, pre + "LevelCard/Level", color=GOLD, outline=(GOLD_OUTLINE, 3), shadow=(SOFT_SHADOW, -2, 2))
    lab(pf, pre + "Brand", color=WHITE, outline=(OUTLINE_DARK, 3), shadow=(SOFT_SHADOW, -2, 2))
    spr(pf, pre + "LevelCard/ProgressFill", color=GOLD)


def pad(pf, pre=""):
    pos(pf, pre + "Btn_Drop", 202, 0)


def sugar_rail(pf, pre=""):
    icon_button(pf, pre + "Btn_Burst", "ctrl_burst", 0.6)
    icon_button(pf, pre + "Btn_Undo", "ctrl_undo", 0.58)
    icon_button(pf, pre + "Btn_Hint", "ctrl_hint", 0.58)
    spr(pf, pre + "Fill", color=SUGAR)
    lab(pf, pre + "Percent", color=ON_DARK_SOFT, shadow=(SOFT_SHADOW, -1, 2))


def shadow_bar(pf, pre=""):
    spr(pf, pre + "Current", color=GOLD)
    spr(pf, pre + "Shadow", color=SHADOW_GHOST)


def banner(pf, pre=""):
    lab(pf, pre + "Panel/Text", color=WHITE, outline=(OUTLINE_DARK, 3), shadow=(SOFT_SHADOW, -2, 2))
    spr(pf, pre + "Panel", color=(255, 128, 40, 245))


def float_text(pf, pre=""):
    for k in range(8):
        lab(pf, f"{pre}SlotRoot/Slot_{k}", outline=(OUTLINE_DARK, 4), shadow=(SOFT_SHADOW, -2, 2))


def board(pf, pre=""):
    size(pf, pre + "Tray", 656, 1028)
    size(pf, pre + "Frame", 660, 1032)


def tab_layout(pf, pre=""):
    pos(pf, pre + "Icon", -38, 0)
    size(pf, pre + "Icon", 32, 32)
    pos(pf, pre + "Name", 10, 12)
    pos(pf, pre + "Stars", 10, -14)
    pos(pf, pre + "Lock", 46, 26)
    size(pf, pre + "Lock", 20, 20)


def special(pf, name):
    if name == "GameScreen.prefab":
        spr(pf, "Bg", frame="bg_home")   # 分包背景加载完成前的兜底，避免首帧露清屏色
        hud(pf, "HUD/")
        pad(pf, "Pad/")
        sugar_rail(pf, "SugarRail/")
        shadow_bar(pf, "ShadowBar/")
        banner(pf, "Banner/")
        float_text(pf, "FloatText/")
        board(pf, "BoardHost/")
        lab(pf, "HUD/MutationBadgeHost/Name", color=WHITE, outline=(OUTLINE_DARK, 2))
    elif name == "HUD.prefab":
        hud(pf)
    elif name == "Pad.prefab":
        pad(pf)
    elif name == "SugarRail.prefab":
        sugar_rail(pf)
    elif name == "ShadowBar.prefab":
        shadow_bar(pf)
    elif name == "Banner.prefab":
        banner(pf)
    elif name == "FloatText.prefab":
        float_text(pf)
    elif name in ("Board.prefab",):
        board(pf)
    elif name == "GhostCell.prefab":
        pf.set_active(pf.find("Fill"), False)
        spr(pf, "GoldBorder", frame="ghost_border", color=(255, 128, 190, 235))
        pf.comp(pf.find("GoldBorder"), "cc.Sprite").update(_type=0, _isTrimmedMode=False)
    elif name == "Highlight.prefab":
        spr(pf, "Fill", frame="ghost_fill", color=(255, 200, 56, 90))
    elif name == "Home.prefab":
        icon_button(pf, "Btn_Settings", "ctrl_settings", 0.56)
        root = pf.root()
        logo = pf.find("Logo")
        idx = pf.children(root).index(logo) + 1
        nid, _ = pf.add_node(root, "GameTitle", 520, 80, 0, 300, index=idx)
        lb = pf.add_label(nid, "落块乐消消", 64, WHITE, bold=True)
        pf.label_style(lb, outline=(OUTLINE_DARK, 6), shadow=((120, 60, 255, 200), -5, 6))
        sid, _ = pf.add_node(root, "GameSubtitle", 520, 30, 0, 246, index=idx + 1)
        lb2 = pf.add_label(sid, "同 色 相 连 · 落 块 消 除", 20, ON_DARK_SOFT, bold=True)
        pf.label_style(lb2, shadow=(SOFT_SHADOW, -1, 2))
        pos(pf, "Logo", 0, 430)
        pos(pf, "BestTag", -70, 176)
        size(pf, "BestTag", 300, 60)
        pos(pf, "CoinTag", 180, 176)
        size(pf, "CoinTag", 180, 60)
        pos(pf, "CoinTag/Icon", -56, 0)
        size(pf, "CoinTag/Icon", 36, 36)
        pos(pf, "CoinTag/Coin", 12, 0)
        pos(pf, "Btn_Endless", 0, 40)
        size(pf, "Btn_Endless", 440, 116)
        pos(pf, "Btn_Levels", 0, -96)
        size(pf, "Btn_Levels", 420, 100)
        pos(pf, "Btn_Daily", 0, -212)
        size(pf, "Btn_Daily", 420, 100)
        pos(pf, "Btn_Settings", 310, 580)
        size(pf, "Btn_Settings", 84, 84)
        lab(pf, "BestTag/Best", color=WHITE, bold=True)
        lab(pf, "CoinTag/Coin", color=GOLD, bold=True, outline=(GOLD_OUTLINE, 2))
        lab(pf, "Hint", color=ON_DARK_SOFT, shadow=(SOFT_SHADOW, -1, 2))
    elif name == "Dialog.prefab":
        pos(pf, "Card/Tag", 0, 262)
        lab(pf, "Card/Tag", color=VIOLET, bold=True)
        pos(pf, "Card/Title", 0, 214)
        lab(pf, "Card/Score", color=GOLD, outline=(GOLD_OUTLINE, 5), shadow=((120, 60, 10, 160), -4, 4), size=76)
        pos(pf, "Card/Score", 0, 126)
        pos(pf, "Card/Subtitle", 0, 46)
        pos(pf, "Card/StarRow", 0, -28)
        pos(pf, "Card/Btn_Primary", 0, -134)
        pos(pf, "Card/Btn_Secondary", 0, -230)
    elif name == "Settings.prefab":
        size(pf, "Card", 600, 384)
        pos(pf, "Card/Title", 0, 116)
        pos(pf, "Card/Btn_Mute", 0, 8)
        pos(pf, "Card/Btn_Back", 0, -100)
    elif name == "MutationIntro.prefab":
        pos(pf, "Card/Icon", 0, 112)
        pos(pf, "Card/Name", 0, 40)
        pos(pf, "Card/Tier", 0, 2)
        pos(pf, "Card/Rule", 0, -50)
        pos(pf, "Card/Btn_Skip", 0, -140)
        size(pf, "Card/Btn_Skip", 260, 72)
        size(pf, "Card/Rule", 460, 32)   # 规则文案不再在词中间折行
    elif name == "ColorPicker.prefab":
        pos(pf, "Card/Title", 0, 112)
        pos(pf, "Card/Btn_Cancel", 0, -104)
        size(pf, "Card/Btn_Cancel", 300, 72)
    elif name == "TalentPicker.prefab":
        lab(pf, "Title", **TITLE_DARK)
    elif name == "TalentCard.prefab":
        set_skin(pf, "", "tile")
        lab(pf, "Name", color=WHITE, outline=(OUTLINE_DARK, 2))
        lab(pf, "Rarity", color=GOLD, bold=True)
        size(pf, "Effect", 184, 25)       # 原 100 宽会把「+0.25」拆成两行
    elif name == "LevelNode.prefab":
        set_skin(pf, "", "tile")
        lab(pf, "Index", color=GOLD, outline=(GOLD_OUTLINE, 2))
        lab(pf, "Stars", color=GOLD, outline=(GOLD_OUTLINE, 2))
    elif name == "DayCell.prefab":
        set_skin(pf, "", "tile")
    elif name == "ChapterMap.prefab":
        lab(pf, "Title", **TITLE_DARK)
        for k in range(1, 7):
            lab(pf, f"Tabs/Tab_{k}/Name", color=WHITE, outline=(OUTLINE_DARK, 2), shadow=False)
            lab(pf, f"Tabs/Tab_{k}/Stars", color=GOLD, shadow=False)
            spr(pf, f"Tabs/Tab_{k}", frame="panel_card")
            tab_layout(pf, f"Tabs/Tab_{k}/")
    elif name == "ChapterTab.prefab":
        lab(pf, "Name", color=WHITE, outline=(OUTLINE_DARK, 2), shadow=False)
        lab(pf, "Stars", color=GOLD, shadow=False)
        spr(pf, "", frame="panel_card")
        tab_layout(pf)
    elif name == "DailyPanel.prefab":
        # 原 Bg 无底图（纯清屏色）：补每日背景；目标/状态/连胜三行收进一张玻璃信息卡
        spr(pf, "Bg", frame="bg_daily")
        root = pf.root()
        goal = pf.find("Goal")
        nid, _ = pf.add_node(root, "InfoCard", 600, 176, 0, 0, index=pf.children(root).index(goal))
        pf.add_sprite(nid, "panel_card", sliced=True)
        lab(pf, "Title", **TITLE_DARK)
        lab(pf, "Month", color=WHITE, outline=(OUTLINE_DARK, 2))
        lab(pf, "Goal", color=WHITE, outline=(OUTLINE_DARK, 2))
        lab(pf, "Streak", color=GOLD, outline=(GOLD_OUTLINE, 2), bold=True)
    elif name == "Boot.prefab":
        spr(pf, "ProgressBar/Fill", color=GOLD)
        lab(pf, "ProgressBar/Label", color=WHITE, outline=(OUTLINE_DARK, 2))
        root = pf.root()
        logo = pf.find("Logo")
        idx = pf.children(root).index(logo) + 1
        nid, _ = pf.add_node(root, "GameTitle", 520, 80, 0, 100, index=idx)
        lb = pf.add_label(nid, "落块乐消消", 60, WHITE, bold=True)
        pf.label_style(lb, outline=(OUTLINE_DARK, 6), shadow=((120, 60, 255, 200), -5, 6))
        pos(pf, "Logo", 0, 250)
        pos(pf, "ProgressBar", 0, -60)
        pos(pf, "Tip", 0, -116)
    elif name == "ProgressBar.prefab":
        spr(pf, "Fill", color=GOLD)
        lab(pf, "Label", color=WHITE, outline=(OUTLINE_DARK, 2))
    elif name == "Toast.prefab":
        lab(pf, "Text", color=WHITE, outline=False, shadow=False)


def picture(pf, parent, name, frame, w, h, x, y, tint=WHITE, index=0, sliced=False):
    node, _ = pf.add_node(parent, name, w, h, x, y, index=index)
    pf.set_size(node, w, h)
    pf.set_pos(node, x, y)
    sprite = pf.add_sprite(node, frame, color=tint, sliced=sliced)
    return node, sprite


def view_binding(pf, node, field):
    return next(pf.data[c["__id__"]] for c in pf.node(node)["_components"]
                if field in pf.data[c["__id__"]])


def glimmers(pf, points, parent=None, index=1, tint=(205, 231, 255, 195)):
    parent = pf.root() if parent is None else parent
    group, _ = pf.add_node(parent, "Glimmers", 0, 0, index=index)
    # Cocos 的压缩脚本 UUID，对应 SceneGlimmers.ts.meta
    component = "f692f9pTilGi6S930MBiOXH"
    if not pf.comp(group, component):
        pf.node(group)["_components"].append({"__id__": len(pf.data)})
        pf.data.append({"__type__": component, "_name": "", "_objFlags": 0,
                        "node": {"__id__": group}, "_enabled": True, "__prefab": None, "_id": rid()})
    for i, (x, y, side) in enumerate(points):
        picture(pf, group, f"Spark_{i}", "spark", side, side, x, y, tint)


def card_grid(pf, path, y, width, height, columns, cw, ch, gap):
    size(pf, path, width, height)
    pos(pf, path, 0, y)
    layout = pf.comp(pf.find(path), "cc.Layout")
    layout.update(_layoutType=3, _resizeMode=0, _constraint=2, _constraintNum=columns,
                  _startAxis=0, _verticalDirection=1, _horizontalDirection=0,
                  _spacingX=gap, _spacingY=gap, _paddingTop=0, _paddingBottom=0,
                  _paddingLeft=0, _paddingRight=0)
    layout["_cellSize"].update(width=cw, height=ch)


def chapter_tile(pf, path, chapter):
    root = pf.find(path)
    pre = path + "/" if path else ""
    pf.set_size(root, 220, 100)
    picture(pf, root, "Artwork", f"scene_{chapter}", 208, 88, 0, 0, (192, 197, 222, 255))
    picture(pf, root, "Caption", "panel_strip", 210, 43, 0, -22, (20, 16, 54, 232), index=1, sliced=True)
    pos(pf, pre + "Icon", -82, -21)
    size(pf, pre + "Icon", 27, 27)
    pos(pf, pre + "Name", -16, -22)
    lab(pf, pre + "Name", size=18)
    pos(pf, pre + "Stars", 70, -22)
    pos(pf, pre + "Lock", 83, 27)
    sel, _ = picture(pf, root, "Selected", "frame_gold", 222, 102, 0, 0, index=len(pf.children(root)), sliced=True)
    pf.set_active(sel, False)
    view_binding(pf, root, "starsLabel")["selection"] = {"__id__": sel}


def illustrated_layout(pf, name):
    root = pf.root()
    if name == "Home.prefab":
        picture(pf, root, "Hero", "scene_1", 694, 302, 0, 365, (155, 165, 198, 255), index=1)
        size(pf, "Logo", 370, 124)
        pos(pf, "Logo", -108, 417)
        pos(pf, "GameTitle", -108, 322)
        pos(pf, "GameSubtitle", -108, 259)
        pos(pf, "BestTag", -105, 148)
        pos(pf, "CoinTag", 151, 148)
        for path, theme, y in [("Btn_Endless", 5, 4), ("Btn_Levels", 1, -158), ("Btn_Daily", 4, -320)]:
            pos(pf, path, 0, y)
            size(pf, path, 640, 142)
            picture(pf, pf.find(path), "Cover", f"scene_{theme}", 217, 96, -176, 4)
            pos(pf, path + "/Label", 77, 4)
            lab(pf, path + "/Label", size=36)
        glimmers(pf, [(-310, 446, 34), (231, 291, 49), (-275, 236, 22), (290, 452, 30),
                       (-327, -404, 36), (298, -469, 24)], index=2)
    elif name == "ChapterMap.prefab":
        pos(pf, "Title", 0, 604)
        pos(pf, "Progress", 0, 548)
        card_grid(pf, "Tabs", 416, 680, 210, 3, 220, 100, 10)
        for ch in range(1, 7):
            chapter_tile(pf, f"Tabs/Tab_{ch}", ch)
        card_grid(pf, "LevelGrid", -105, 682, 776, 4, 163, 147, 10)
        glimmers(pf, [(-246, 599, 35), (230, 585, 25), (320, -562, 45)])
    elif name == "ChapterTab.prefab":
        chapter_tile(pf, "", 1)
    elif name == "LevelNode.prefab":
        size(pf, "", 163, 147)
        _, art = picture(pf, root, "Artwork", "scene_1", 151, 67, 0, 32)
        view_binding(pf, root, "indexLabel")["artwork"] = {"__id__": art}
        pos(pf, "Index", -54, 42)
        lab(pf, "Index", size=24, color=WHITE, outline=(OUTLINE_DARK, 3))
        pos(pf, "Name", 0, -16)
        lab(pf, "Name", size=22)
        pos(pf, "Stars", 0, -48)
        pos(pf, "Lock", 54, -48)
        size(pf, "Lock", 24, 24)
        pos(pf, "MutationIcon", 55, 42)
    elif name == "DailyPanel.prefab":
        pos(pf, "Month", 0, 534)
        card_grid(pf, "Calendar", 191, 692, 574, 7, 92, 106, 8)
        pos(pf, "InfoCard", 0, -218)
        size(pf, "InfoCard", 690, 190)
        _, art = picture(pf, pf.find("InfoCard"), "Artwork", "scene_1", 220, 105, -214, 0)
        view_binding(pf, root, "goalLabel")["detailArt"] = {"__id__": art}
        pos(pf, "Goal", 106, -209)
        lab(pf, "Goal", size=32)
        pos(pf, "Status", 106, -154)
        lab(pf, "Status", size=22)
        pos(pf, "Streak", 106, -269)
        pos(pf, "Btn_Play", 0, -402)
        size(pf, "Btn_Play", 570, 106)
        pos(pf, "Btn_Back", -225, -550)
        pos(pf, "Btn_Hint", 122, -550)
        glimmers(pf, [(-238, 585, 42), (243, 568, 28), (-326, -390, 28), (312, -473, 35)])
    elif name == "DayCell.prefab":
        size(pf, "", 92, 106)
        _, art = picture(pf, root, "Artwork", "scene_1", 80, 41, 0, 24, (202, 210, 237, 255))
        comp = view_binding(pf, root, "dayLabel")
        comp["artwork"] = {"__id__": art}
        frame = pf.find("Selected")
        if frame is None:
            frame = pf.find("Today")
            pf.node(frame)["_name"] = "Selected"
        comp.pop("today", None)
        comp["selection"] = {"__id__": frame}
        pf.set_size(frame, 94, 108)
        pf.comp(frame, "cc.Sprite")["_type"] = 1
        pos(pf, "Day", 0, -6)
        lab(pf, "Day", size=29, color=WHITE, outline=(OUTLINE_DARK, 2))
        pos(pf, "State", 0, -34)
        lab(pf, "State", size=16)
        pos(pf, "Star", 28, 28)
        size(pf, "Star", 20, 20)
    elif name in ("GameScreen.prefab", "HUD.prefab", "Pad.prefab"):
        if name != "Pad.prefab":
            pre = "HUD/" if name == "GameScreen.prefab" else ""
            host = pf.find(pre.rstrip("/"))
            _, art = picture(pf, host, "ModeArt", "hud_plate", 270, 62, -214, 43, sliced=True)
            view_binding(pf, host, "brandLabel")["artwork"] = {"__id__": art}
            pos(pf, pre + "Brand", -222, 56)
            pos(pf, pre + "Title", -222, 28)
            lab(pf, pre + "NextCard/NextTitle", text="下一块")
            lab(pf, pre + "Title", text="无尽模式")
        if name != "HUD.prefab":
            pre = "Pad/" if name == "GameScreen.prefab" else ""
            size(pf, pre.rstrip("/"), 750, 136)
            pos(pf, pre + "Btn_Drop", 202, 0)
            size(pf, pre + "Btn_Drop", 238, 106)
        if name == "GameScreen.prefab":
            lab(pf, "Banner/Panel/Text", text="连锁 ×2")
    elif name == "MutationIntro.prefab":
        picture(pf, pf.find("Card"), "Panorama", "scene_1", 500, 143, 0, 102, (174, 190, 219, 255))
        glimmers(pf, [(-174, 112, 36), (187, 81, 28)], parent=pf.find("Card"))
        pos(pf, "Card/Icon", 0, 102)
        pos(pf, "Card/Name", 0, 7)
        pos(pf, "Card/Tier", 0, -35)
        pos(pf, "Card/Rule", 0, -84)
        pos(pf, "Card/Btn_Skip", 0, -156)
    elif name == "Banner.prefab":
        lab(pf, "Panel/Text", text="连锁 ×2")
    elif name == "Dialog.prefab":
        lab(pf, "Card/Tag", text="本局结束")
    elif name == "Boot.prefab":
        # 标题留在夜空，插画中央展示骨牌，进度落在底部暗区。
        pf.add_sprite(pf.find("Bg"), "boot_workshop")
        size(pf, "Bg", 750, 1334)
        pos(pf, "Logo", 0, 544)
        size(pf, "Logo", 197, 66)
        pf.comp(pf.find("Logo"), "cc.Sprite")["_type"] = 0
        pos(pf, "GameTitle", 0, 454)
        lab(pf, "GameTitle", size=84, color=(255, 244, 218, 255),
            outline=((64, 26, 66, 255), 5), shadow=((73, 35, 96, 240), -4, 4))
        rule, _ = pf.add_node(root, "MatchRule", 680, 42, 0, 382)
        label = pf.add_label(rule, "不同落块的同色糖块，横竖三连即可消除", 24, (236, 225, 255, 255), bold=False)
        pf.label_style(label, outline=(OUTLINE_DARK, 2))
        glimmers(pf, [(-170, -100, 29), (131, -104, 21), (-60, -158, 34),
                      (176, 195, 20), (-232, 290, 18), (89, -192, 17)])
        pos(pf, "ProgressBar", 0, -534)
        for path in ("ProgressBar", "ProgressBar/Track", "ProgressBar/Fill"):
            size(pf, path, 548, 18)
        pos(pf, "ProgressBar/Label", 226, 43)
        lab(pf, "ProgressBar/Label", size=28, color=GOLD, outline=(OUTLINE_DARK, 2), bold=True)
        pos(pf, "Tip", -44, -491)
        size(pf, "Tip", 460, 48)
        tip = pf.comp(pf.find("Tip"), "cc.Label")
        tip["_horizontalAlign"], tip["_overflow"] = 0, 1
        lab(pf, "Tip", size=24, color=WHITE, outline=(OUTLINE_DARK, 2), text="准备糖块与音效…")
        lab(pf, "Version", text="", color=ON_DARK_SOFT)
        view = view_binding(pf, root, "versionLabel")
        view["backdrop"] = {"__id__": pf.comp_index(pf.find("Bg"), "cc.Sprite")}
        view["title"] = {"__id__": pf.find("GameTitle")}
        view["rule"] = {"__id__": rule}


def bind_node(pf, host, existing_field, field, target):
    view_binding(pf, host, existing_field)[field] = {"__id__": target}


def spark_burst(pf, parent, name, count, side, x=0, y=0):
    group, _ = pf.add_node(parent, name, 0, 0, x, y)
    colors = [(255, 202, 83, 255), (144, 250, 255, 255), (255, 156, 224, 255)]
    for i in range(count):
        dim = side if i % 2 == 0 else round(side * 0.64)
        particle, _ = picture(pf, group, f"Fleck_{i}", "star" if i % 2 else "spark",
                              dim, dim, 0, 0, colors[i % len(colors)])
        pf.node(particle)["_lscale"].update(x=0, y=0)
    return group


def illustrated_header(pf, host, theme, width, height, y):
    header, _ = picture(pf, host, "HeaderArt", f"scene_{theme}", width, height, 0, y,
                        (120, 133, 170, 255), index=0)
    glimmers(pf, [(-width * 0.39, 9, 29), (width * 0.41, -9, 20)], parent=header)
    return header


def meter(pf, parent, x, y):
    group, _ = pf.add_node(parent, "Meter", 60, 32, x, y)
    for i, height in enumerate((14, 25, 34, 22, 29)):
        picture(pf, group, f"Light_{i}", "bar_fill", 7, height, (i - 2) * 11, 0,
                (155, 248, 255, 255))
    return group


def motion_layout(pf, name):
    root = pf.root()
    sky = {"Home.prefab": (197, -435), "Boot.prefab": (284, 213),
           "ChapterMap.prefab": (301, 646), "DailyPanel.prefab": (236, 647)}
    if name in sky:
        group = pf.find("Glimmers")
        comet, _ = pf.add_node(group, "Comet", 0, 0, *sky[name])
        picture(pf, comet, "Trail", "glow", 126, 11, 43, 0, (152, 216, 255, 230))
        picture(pf, comet, "Head", "star", 26, 26, 0, 0, (221, 252, 255, 255), index=1)
        picture(pf, comet, "Dust", "spark", 13, 13, 74, 0, (175, 195, 255, 170), index=2)
        pf.node(comet)["_euler"]["z"] = 18
        pf.node(comet)["_lrot"].update(z=0.156434465, w=0.987688341)
        pf.node(comet)["_lscale"].update(x=0, y=0)
        pf.comp(group, "f692f9pTilGi6S930MBiOXH")["comet"] = {"__id__": comet}
    if name == "Home.prefab":
        hero = pf.find("Hero")
        picture(pf, hero, "StageGlow", "glow", 264, 212, 190, 8, (140, 205, 255, 168))
        picture(pf, hero, "LandingHalo", "ring", 186, 38, 190, -53, (175, 236, 255, 220), index=1)
        pieces, _ = pf.add_node(hero, "MatchPieces", 0, 0, 190, -25)
        for i in range(6):
            piece, _ = picture(pf, pieces, f"Jelly_{i}", "block_0", 49, 49, 0, 0, index=i)
            pf.node(piece)["_lscale"].update(x=0, y=0)
        wave, _ = picture(pf, hero, "MatchWave", "shockwave", 176, 176, 190, -25,
                          index=pf.children(hero).index(pieces))
        pf.node(wave)["_lscale"].update(x=0, y=0)
        bind_node(pf, root, "endlessBtn", "matchWave", wave)
        sparks = spark_burst(pf, hero, "MatchSparks", 10, 31, 190, -19)
        bind_node(pf, root, "endlessBtn", "demoPieces", pieces)
        bind_node(pf, root, "endlessBtn", "matchSparks", sparks)
        for path, icon in (("Btn_Endless", "icon_flame"), ("Btn_Levels", "chapter_1"),
                           ("Btn_Daily", "icon_calendar")):
            btn = pf.find(path)
            picture(pf, btn, "Medallion", "panel_strip", 56, 52, -86, -18,
                    (82, 61, 134, 255), index=1, sliced=True)
            picture(pf, btn, "ModeIcon", icon, 39, 39, -86, -16, index=2)
            picture(pf, btn, "Arrow", "ctrl_right", 32, 32, 254, 5, (255, 249, 224, 235), index=3)
        glimmers(pf, [(-44, 31, 27), (48, -32, 18)], parent=pf.find("Btn_Endless/Cover"))
    elif name == "LevelNode.prefab":
        frame, _ = picture(pf, root, "NextLevel", "frame_gold", 163, 147, 0, 0,
                           index=len(pf.children(root)), sliced=True)
        glimmers(pf, [(-63, 53, 22), (56, -56, 19)], parent=frame)
        pf.set_active(frame, False)
    elif name == "DailyPanel.prefab":
        glimmers(pf, [(-84, 31, 27), (89, -30, 21)], parent=pf.find("InfoCard/Artwork"))
    elif name in ("Boot.prefab", "ProgressBar.prefab"):
        bar = pf.find("ProgressBar") if name == "Boot.prefab" else root
        light, _ = picture(pf, bar, "ProgressLight", "spark", 34, 34, 0, 0, index=2)
        bind_node(pf, bar, "fill", "light", light)
    elif name in ("HUD.prefab", "GameScreen.prefab", "SugarRail.prefab"):
        if name != "SugarRail.prefab":
            hud = pf.find("HUD") if name == "GameScreen.prefab" else root
            score = pf.find("HUD/ScoreCard" if name == "GameScreen.prefab" else "ScoreCard")
            sparks = spark_burst(pf, score, "ScoreSparks", 6, 17)
            bind_node(pf, hud, "scoreLabel", "scoreSparks", sparks)
        if name != "HUD.prefab":
            rail = pf.find("SugarRail") if name == "GameScreen.prefab" else root
            button = pf.find("SugarRail/Btn_Burst" if name == "GameScreen.prefab" else "Btn_Burst")
            ring, _ = picture(pf, button, "ReadyRing", "ring", 65, 65, 0, 0, (255, 209, 88, 245))
            pf.set_active(ring, False)
            bind_node(pf, rail, "burstBtn", "readyRing", ring)
    elif name == "Settings.prefab":
        header = illustrated_header(pf, pf.find("Card"), 2, 526, 88, 116)
        pos(pf, "Card/Title", -126, 116)
        lab(pf, "Card/Title", **TITLE_DARK)
        bind_node(pf, root, "muteBtn", "meter", meter(pf, header, 146, 0))
    elif name == "Dialog.prefab":
        header = illustrated_header(pf, pf.find("Card"), 6, 526, 126, 224)
        lab(pf, "Card/Title", **TITLE_DARK)
        lab(pf, "Card/Tag", color=(255, 227, 164, 255), outline=(OUTLINE_DARK, 2))
        sparks = spark_burst(pf, pf.find("Card"), "RewardSparks", 14, 35, 0, 118)
        bind_node(pf, root, "starRow", "header", header)
        bind_node(pf, root, "starRow", "rewardSparks", sparks)
    elif name == "TalentPicker.prefab":
        illustrated_header(pf, root, 6, 610, 116, 420)
        # 标题插画在遮罩上、文字下。
        kids = pf.node(root)["_children"]
        header = {"__id__": pf.find("HeaderArt")}
        kids.remove(header)
        kids.insert(kids.index({"__id__": pf.find("Mask")}) + 1, header)
    elif name == "TalentCard.prefab":
        glimmers(pf, [(-82, 121, 26), (76, 93, 18)], parent=pf.find("RarityFrame"))
    elif name == "ColorPicker.prefab":
        illustrated_header(pf, pf.find("Card"), 5, 526, 76, 108)
        lab(pf, "Card/Title", **TITLE_DARK)
        for i in range(5):
            chip = pf.find(f"Card/Chips/Chip_{i}")
            pf.set_color(pf.comp(chip, "cc.Sprite"), (120, 107, 166, 180))
            picture(pf, chip, "Gem", f"block_{i}", 72, 72, 0, 1)
    elif name == "MutationIntro.prefab":
        picture(pf, pf.find("Card/Panorama"), "EmblemHalo", "ring", 124, 124, 0, 0,
                (182, 236, 255, 214))


def light_plane(pf, parent, name, material, width, height, x=0, y=0, alpha=255, index=0):
    # 不采样背景颜色。使用未裁剪、不入图集的整图提供稳定的 0..1 UV。
    node, sprite = picture(pf, parent, name, "bg_home", width, height, x, y,
                           (255, 255, 255, alpha), index=index)
    path = os.path.join(ROOT, "assets/resources/materials", material + ".mtl.meta")
    with open(path, encoding="utf8") as fp:
        material_uuid = json.load(fp)["uuid"]
    pf.data[sprite]["_customMaterial"] = {"__uuid__": material_uuid, "__expectedType__": "cc.Material"}
    pf.data[sprite]["_dstBlendFactor"] = 1
    return node


def crystal_emitter(pf, parent, name, frame, x, y, *, count, rate, life, speed,
                    angle, spread, size, start, end, duration=-1, width=0, gravity=0, additive=True):
    node, _ = pf.add_node(parent, name, 0, 0, x, y)
    particle = pf.comp(node, "cc.ParticleSystem2D")
    if particle is None:
        particle = {"__type__": "cc.ParticleSystem2D", "_name": "", "_objFlags": 0,
                    "node": {"__id__": node}, "_id": rid(), "_enabled": True, "__prefab": None}
        pf.node(node)["_components"].append({"__id__": len(pf.data)})
        pf.data.append(particle)
    particle.update(
        _custom=True, _spriteFrame={"__uuid__": FRAMES[frame], "__expectedType__": "cc.SpriteFrame"},
        _totalParticles=count, emissionRate=rate, life=life, lifeVar=life * 0.16,
        speed=speed, speedVar=speed * 0.2, angle=angle, angleVar=spread, duration=duration,
        posVar={"__type__": "cc.Vec2", "x": width, "y": 0},
        gravity={"__type__": "cc.Vec2", "x": 0, "y": gravity},
        _startColor=color_obj(start), _endColor=color_obj(end), _positionType=2,
        startSize=size, startSizeVar=size * 0.25, endSize=size * 0.42,
        startSpinVar=90, endSpin=140, endSpinVar=160,
        _srcBlendFactor=2, _dstBlendFactor=1 if additive else 4,
        playOnLoad=duration < 0, autoRemoveOnFinish=False,
    )
    return node


def screen_vfx(pf, name):
    root = pf.root()
    blue = (160, 228, 255, 235)
    gold = (255, 228, 142, 255)
    fade = (198, 156, 255, 0)
    if name == "Boot.prefab":
        light_plane(pf, root, "WorkshopAurora", "silk", 880, 330, 0, 256, 174, 1)
        crystal_emitter(pf, pf.find("WorkshopAurora"), "Embers", "spark", 0, -480,
                        count=20, rate=6, life=3, speed=115, angle=86, spread=22,
                        size=24, width=280, start=gold, end=fade)
    elif name == "Home.prefab":
        sky = light_plane(pf, root, "CandyAurora", "silk", 850, 350, 0, -508, 239, 1)
        crystal_emitter(pf, sky, "SugarDust", "star", 0, -24, count=24, rate=7,
                        life=3.3, speed=89, angle=72, spread=32, size=27, width=352,
                        start=blue, end=fade)
        light_plane(pf, pf.find("Hero"), "MatchPortal", "orbit", 231, 207, 190, 3, 238, 1)
        light_plane(pf, pf.find("Btn_Endless"), "CandyGlaze", "foil", 604, 102, 0, 5, 100)
    elif name == "ChapterMap.prefab":
        light_plane(pf, root, "ChapterStars", "constellation", 842, 170, 0, 570, 239, 1)
        light_plane(pf, root, "MapHorizon", "silk", 800, 200, 0, -554, 146, 1)
    elif name == "LevelNode.prefab":
        light_plane(pf, pf.find("NextLevel"), "RouteLight", "foil", 154, 136, alpha=98)
    elif name == "DailyPanel.prefab":
        light_plane(pf, root, "CalendarOrbit", "orbit", 255, 253, -237, 560, 204, 1)
        light_plane(pf, root, "Dawn", "silk", 830, 260, 0, -459, 200, 1)
    elif name == "DayCell.prefab":
        light_plane(pf, pf.find("Selected"), "DayGlaze", "foil", 85, 96, alpha=138)
    elif name == "Settings.prefab":
        light_plane(pf, root, "SpeakerHalo", "orbit", 866, 866, alpha=146, index=1)
        wave = light_plane(pf, pf.find("Card/HeaderArt"), "SoundTrace", "wave", 223, 64, 121, 0, 222)
        bind_node(pf, root, "muteBtn", "soundTrace", wave)
    elif name == "ColorPicker.prefab":
        light_plane(pf, root, "PrismWheel", "prism-wheel", 842, 846, alpha=244, index=1)
        light_plane(pf, pf.find("Card/HeaderArt"), "PrismRefraction", "silk", 520, 72, alpha=175)
    elif name == "MutationIntro.prefab":
        light_plane(pf, root, "MutationVortex", "fracture", 910, 902, alpha=255, index=1)
        light_plane(pf, pf.find("Card/Panorama"), "UnstableCurrent", "wave", 478, 126, alpha=230)
    elif name == "TalentPicker.prefab":
        rays = light_plane(pf, root, "TalentRays", "corona", 1040, 860, 0, -62, 150, 1)
        ring = light_plane(pf, root, "OfferingCircle", "orbit", 805, 186, 0, -136, 186, 2)
        # 换皮会移动标题插画。每次生成都把舞台重新放在遮罩与前景之间。
        kids = pf.node(root)["_children"]
        for ref in ({"__id__": rays}, {"__id__": ring}):
            kids.remove(ref)
        start = kids.index({"__id__": pf.find("Mask")}) + 1
        kids[start:start] = [{"__id__": rays}, {"__id__": ring}]
    elif name == "TalentCard.prefab":
        # tile 按钮共用半透明玻璃皮肤，单独给天赋正文加实心衬底。
        picture(pf, root, "CardFace", "panel_popup", 218, 318, 0, 0,
                (64, 51, 99, 255), index=0, sliced=True)
        light_plane(pf, pf.find("RarityFrame"), "RareFoil", "foil", 151, 16, 0, 142, 108)
    elif name == "Dialog.prefab":
        halo = light_plane(pf, root, "QuietOrbit", "orbit", 862, 826, alpha=150, index=1)
        rays = light_plane(pf, root, "VictoryRays", "corona", 1200, 1360, 0, 58, 255, 2)
        fountains, _ = pf.add_node(root, "VictoryFountains", 0, 0)
        for side, direction, candy in [(-1, 68, "block_0"), (1, 112, "block_3")]:
            crystal_emitter(pf, fountains, "Candy_" + candy, candy, side * 334, -348,
                            count=26, rate=36, life=2.3, speed=921, angle=direction, spread=17,
                            size=27, width=16, gravity=-780, duration=0.64,
                            start=WHITE, end=(255, 231, 204, 0), additive=False)
            crystal_emitter(pf, fountains, "Stars_" + candy, "spark", side * 310, -328,
                            count=22, rate=26, life=1.75, speed=835, angle=direction, spread=24,
                            size=36, gravity=-620, duration=0.74, start=gold, end=fade)
        for field, node in [("quietOrbit", halo), ("victoryRays", rays), ("fountains", fountains)]:
            bind_node(pf, root, "starRow", field, node)
        pf.set_active(rays, False)
        pf.set_active(fountains, False)
    elif name == "GameScreen.prefab":
        light_plane(pf, pf.find("Pad"), "ControlCurrent", "silk", 742, 132, 0, -40, 144)
    elif name == "BurstFx.prefab":
        node = crystal_emitter(pf, root, "CrystalShards", "star", 0, 0, count=12, rate=180,
                               life=0.32, speed=192, angle=90, spread=180, size=26, gravity=-110,
                               duration=0.075, start=gold, end=(255, 120, 192, 0))
        bind_node(pf, root, "spark", "shards", pf.comp_index(node, "cc.ParticleSystem2D"))
    elif name in ("Banner.prefab", "Toast.prefab"):
        panel = pf.find("Panel" if name == "Banner.prefab" else "Bg")
        light_plane(pf, panel, "NoticeGlaze", "foil", 298, 44, alpha=140)
    if name == "GameScreen.prefab":
        light_plane(pf, pf.find("Banner/Panel"), "NoticeGlaze", "foil", 298, 44, alpha=140)
    if name in ("GameScreen.prefab", "Board.prefab"):
        host = pf.find("BoardHost") if name == "GameScreen.prefab" else root
        trail, _ = pf.add_node(host, "DropTrail", 0, 0)
        if pf.comp(trail, "cc.UIOpacity") is None:
            pf.node(trail)["_components"].append({"__id__": len(pf.data)})
            pf.data.append({"__type__": "cc.UIOpacity", "node": {"__id__": trail},
                            "_enabled": True, "_opacity": 255, "_id": rid()})
        for i in range(4):
            _, ray = picture(pf, trail, f"Ray_{i}", "glow", 24, 240, 0, 0, index=i)
            pf.data[ray]["_dstBlendFactor"] = 1
        pf.set_active(trail, False)
        bind_node(pf, host, "gridRoot", "dropTrail", trail)


def ambient_vfx(pf, name):
    root = pf.root()
    if name == "Home.prefab":
        for i, (x, y, blue) in enumerate([(-328, 24, 255), (328, -32, 174)]):
            node = light_plane(pf, root, f"SodaBubbles_{i}", "soda", 143, 1236, x, y, 185, 2)
            pf.comp(node, "cc.Sprite")["_color"]["b"] = blue
    elif name == "ChapterMap.prefab":
        swarm, _ = pf.add_node(root, "CrystalButterflies", 0, 0, index=4)
        for i, (x, y, size, blue) in enumerate([(-178, 579, 171, 255), (208, 582, 128, 193), (124, -561, 186, 220)]):
            node = light_plane(pf, swarm, f"Wings_{i}", "wings", size, size * 0.70, x, y, 222)
            pf.comp(node, "cc.Sprite")["_color"]["b"] = blue
        bind_node(pf, root, "levelGrid", "butterflies", swarm)
    elif name == "DailyPanel.prefab":
        light_plane(pf, root, "CalendarMint", "mint", 145, 145, 220, 557, 212, 3)
    elif name == "DayCell.prefab":
        light_plane(pf, pf.find("Selected"), "MintSeal", "mint", 48, 48, -28, 32, 240)
    if name in ("GameScreen.prefab", "Board.prefab"):
        host = root if name == "Board.prefab" else pf.find("BoardHost")
        edges, _ = pf.add_node(host, "RimCurrents", 0, 0)
        for i in range(2):
            node = light_plane(pf, edges, f"Edge_{i}", "rim-current", 21, 992,
                               -319 if i == 0 else 319, 0, 226, i)
            pf.comp(node, "cc.Sprite")["_color"]["b"] = 255 - i * 58
        bind_node(pf, host, "gridRoot", "rimCurrents", edges)
    if name == "GameScreen.prefab":
        stars, _ = pf.add_node(root, "FlyingScoreStars", 0, 0)
        for i, color in enumerate([(255, 228, 132, 255), (162, 247, 255, 255), (255, 172, 224, 255)]):
            badge = i == 1
            size = 32 if badge else 49
            star, _ = picture(pf, stars, f"Star_{i}", "icon_star" if badge else "star",
                              size, size, 0, 0, WHITE if badge else color, index=i)
            _, tail = picture(pf, star, "Tail", "glow", 20, 75, 0, -25, (*color[:3], 174))
            pf.data[tail]["_dstBlendFactor"] = 1
            pf.set_active(star, False)
        bind_node(pf, root, "fxLayer", "flyingStars", stars)


def live_accents(pf, name):
    root = pf.root()

    def light(parent, node, material, w, h, x=0, y=0, alpha=200, index=0):
        return light_plane(pf, parent, node, material, w, h, x, y, alpha, index)

    if name == "Boot.prefab":
        light(root, "WorkshopCrystals", "crystal-drift", 760, 610, 0, -54, 229, 2)
        light(pf.find("ProgressBar"), "BenchLight", "glass-rail", 574, 27, 0, -15, 196)
    elif name == "Home.prefab":
        light(root, "SkyRibbon", "crystal-ribbon", 798, 168, 0, 546, 210, 2)
        light(root, "GardenCrystals", "crystal-drift", 788, 230, 0, -495, 255, 3)
        hero = pf.find("Hero")
        light(hero, "StageRefraction", "crystal-ribbon", 288, 69, 190, -63, 214, 2)
        for path, caption in [("Btn_Endless", "刷新最高分"), ("Btn_Levels", "解锁新章节"),
                              ("Btn_Daily", "限步解题")]:
            button = pf.find(path)
            pos(pf, path + "/Label", 77, 21)
            detail, _ = pf.add_node(button, "ModeDetail", 223, 32, 77, -29)
            label = pf.add_label(detail, caption, 20, WHITE, bold=False)
            pf.label_style(label, outline=(OUTLINE_DARK, 2), shadow=False)
    elif name == "ChapterMap.prefab":
        light(root, "RouteCrystals", "crystal-drift", 794, 174, 0, -560, 245, 3)
        track, _ = picture(pf, root, "ChapterTrack", "bar_track", 256, 10, 0, 523,
                           (204, 185, 255, 255), index=pf.children(root).index(pf.find("Tabs")), sliced=True)
        _, fill = picture(pf, track, "Fill", "bar_fill", 250, 8, 0, 0, (177, 224, 255, 255))
        head, _ = picture(pf, track, "TravelGem", "star", 22, 22, -125, 0,
                          (189, 244, 255, 255), index=1)
        bind_node(pf, root, "levelGrid", "progressFill", fill)
        bind_node(pf, root, "levelGrid", "progressHead", head)
    elif name == "DailyPanel.prefab":
        light(root, "CalendarCrystals", "crystal-drift", 794, 179, 0, 560, 192, 4)
        card = pf.find("InfoCard")
        light(card, "PuzzleLight", "glass-rail", 617, 19, 0, 79, 237)
        stamp = spark_burst(pf, card, "DateSparks", 7, 17, -214, 0)
        bind_node(pf, root, "goalLabel", "dateSparks", stamp)
    elif name == "Background.prefab":
        light(root, "DistantCrystals", "crystal-drift", 760, 305, 0, -498, 196, 2)
    elif name == "Leaderboard.prefab":
        light(root, "RankingHalo", "prism-wheel", 866, 1014, alpha=177, index=1)
        card = pf.find("Card")
        light(pf.find("Card/HeaderArt"), "RankingRibbon", "crystal-ribbon", 552, 68, alpha=196)
        for i in range(1, 4):
            row = pf.find(f"Card/Row{i}")
            tint = [(255, 216, 132, 164), (162, 225, 255, 136), (255, 158, 195, 116)][i - 1]
            picture(pf, row, "RankGlow", "glow", 97, 51, -222, 0, tint)
        light(card, "RankDivider", "glass-rail", 523, 21, 0, -129, 235)
    elif name == "Settings.prefab":
        light(root, "SpeakerCrystals", "crystal-drift", 766, 628, alpha=162, index=2)
    elif name == "Dialog.prefab":
        light(pf.find("Card/HeaderArt"), "DialogRefraction", "crystal-ribbon", 510, 110, alpha=145)
        light(pf.find("QuietOrbit"), "QuietCrystals", "crystal-drift", 778, 760, alpha=171)
        light(pf.find("VictoryRays"), "VictoryCrystals", "crystal-drift", 790, 1150, alpha=251)
    elif name == "TalentPicker.prefab":
        light(root, "OfferingCrystals", "crystal-drift", 778, 400, 0, -298, 230,
              pf.children(root).index(pf.find("HeaderArt")))
    elif name == "TalentCard.prefab":
        light(pf.find("CardFace"), "CardLight", "glass-rail", 170, 20, 0, -116, 170)
    elif name == "ColorPicker.prefab":
        light(root, "PrismCrystals", "crystal-drift", 776, 655, alpha=214, index=2)
    elif name == "MutationIntro.prefab":
        light(root, "MutationCrystals", "crystal-drift", 779, 660, alpha=233, index=2)
    elif name == "MutationBadge.prefab":
        light(root, "MutationEdge", "glass-rail", 164, 12, 6, -21, 180)
    if name in ("GameScreen.prefab", "Board.prefab"):
        board = pf.find("BoardHost") if name == "GameScreen.prefab" else root
        trim, _ = pf.add_node(board, "RimTrim", 0, 0, index=pf.children(board).index(pf.find(
            "BoardHost/GridRoot" if name == "GameScreen.prefab" else "GridRoot")))
        for i, y in enumerate((501, -501)):
            light(trim, f"Rail_{i}", "glass-rail", 632, 18, 0, y, 216, i)
        bind_node(pf, board, "gridRoot", "rimTrim", trim)
    if name == "GameScreen.prefab":
        light(pf.find("Pad"), "ControlRail", "glass-rail", 704, 24, 0, -57, 232)
    if name in ("GameScreen.prefab", "HUD.prefab"):
        prefix = "HUD/" if name == "GameScreen.prefab" else ""
        hud = pf.find("HUD") if prefix else root
        next_card = pf.find(prefix + "NextCard")
        light(next_card, "PreviewEdge", "glass-rail", 94, 15, 0, -37, 234)
        goal, _ = picture(pf, pf.find(prefix + "GoalCard"), "GoalGlint", "glow", 160, 90, 0, 0,
                          (132, 211, 255, 0))
        bind_node(pf, hud, "goalLabel", "goalGlint", pf.comp_index(goal, "cc.Sprite"))
    if name in ("GameScreen.prefab", "SugarRail.prefab"):
        prefix = "SugarRail/" if name == "GameScreen.prefab" else ""
        rail = pf.find("SugarRail") if prefix else root
        ready = pf.find(prefix + "Btn_Burst/ReadyRing")
        light(ready, "ChargedHalo", "orbit", 110, 110, alpha=242)
        head, _ = picture(pf, pf.find(prefix + "Fill"), "EnergyGem", "spark", 31, 31, 0, -410,
                          (255, 207, 243, 253))
        pf.set_active(head, False)
        bind_node(pf, rail, "burstBtn", "energyHead", head)


def violet_stage_layout(pf, name):
    root = pf.root()
    if name == "Boot.prefab":
        light_plane(pf, root, "WorkshopGate", "violet-vortex", 746, 596, 0, 69, 182, 2)
    elif name == "Home.prefab":
        # Full-width illustrated stage, a single main action and paired scenic shortcuts.
        pos(pf, "Hero", 0, 355)
        size(pf, "Hero", 750, 562.5)
        spr(pf, "Hero", "aurora_gate", WHITE)
        for path in ("Logo", "Hero/MatchPortal", "Hero/StageRefraction", "SkyRibbon"):
            pf.set_active(pf.find(path), False)
        for path, y in (("MatchPieces", 49), ("MatchWave", 49), ("MatchSparks", 49),
                        ("StageGlow", 57), ("LandingHalo", 28)):
            pos(pf, "Hero/" + path, 0, y)
        size(pf, "Hero/StageGlow", 300, 245)
        size(pf, "Hero/LandingHalo", 218, 38)
        spr(pf, "Hero/LandingHalo", color=(204, 160, 255, 195))
        hero = pf.find("Hero")
        light_plane(pf, hero, "HeroBackgroundLight", "hero-background-light", 750, 562.5, 0, 0, 221)
        glimmers(pf, [(-321, 78, 27), (-259, 126, 21), (-294, -45, 30), (-311, -171, 36),
                      (306, 94, 28), (252, 47, 25), (314, -65, 32), (289, -173, 39)], parent=hero, index=1,
                 tint=(234, 192, 255, 204))
        light_plane(pf, hero, "GateCurrent", "violet-vortex", 324, 324, 0, 56, 204, 1)
        orbit, _ = pf.add_node(hero, "GateOrbit", 0, 0, 0, 51)
        for i in range(4):
            picture(pf, orbit, f"Crystal_{i}", "block_4", 57, 57, 0, 0,
                    (225, 189 + i * 14, 255, 237), index=i)
        bind_node(pf, root, "endlessBtn", "gateOrbit", orbit)
        for i in range(6):
            size(pf, f"Hero/MatchPieces/Jelly_{i}", 55, 55)
        pos(pf, "GameTitle", 0, 190)
        lab(pf, "GameTitle", size=78, color=(252, 233, 255, 255), outline=(OUTLINE_DARK, 7),
            shadow=((128, 59, 241, 221), 0, -6))
        pos(pf, "GameSubtitle", 0, 119)
        lab(pf, "GameSubtitle", size=23, color=(235, 211, 255, 255), outline=(OUTLINE_DARK, 3))
        pos(pf, "CoinTag", -253, 590)
        pos(pf, "Btn_Leaderboard", 191, 590)
        pos(pf, "Btn_Settings", 313, 590)
        pos(pf, "BestTag", 0, -325)
        pos(pf, "Hint", 0, -455)
        lab(pf, "Hint", size=22, color=(231, 208, 255, 255), outline=(OUTLINE_DARK, 3))
        stage = pf.find("Btn_Endless")
        pos(pf, "Btn_Endless", 0, 14)
        size(pf, "Btn_Endless", 668, 111)
        pos(pf, "Btn_Endless/Label", 6, 12)
        lab(pf, "Btn_Endless/Label", size=41)
        pos(pf, "Btn_Endless/ModeDetail", 6, -26)
        pos(pf, "Btn_Endless/Medallion", -257, 3)
        pos(pf, "Btn_Endless/ModeIcon", -257, 4)
        pos(pf, "Btn_Endless/Arrow", 266, 3)
        pf.set_active(pf.find("Btn_Endless/Cover"), False)
        size(pf, "Btn_Endless/CandyGlaze", 620, 79)
        picture(pf, stage, "CtaLight", "glow", 618, 43, 0, -51, (255, 172, 236, 134))

        for path, x in (("Btn_Levels", -173), ("Btn_Daily", 173)):
            button = pf.find(path)
            pos(pf, path, x, -157)
            size(pf, path, 322, 198)
            set_skin(pf, path, "tile")
            spr(pf, path, "panel_card", WHITE)
            pos(pf, path + "/Cover", 0, 35)
            size(pf, path + "/Cover", 300, 116)
            spr(pf, path + "/Cover", color=(216, 176, 255, 255))
            picture(pf, button, "TileCaption", "panel_strip", 300, 80, 0, -47,
                    (58, 36, 105, 247), index=1, sliced=True)
            pos(pf, path + "/Label", 0, -34)
            lab(pf, path + "/Label", size=31, color=WHITE, outline=(OUTLINE_DARK, 3))
            pos(pf, path + "/ModeDetail", 0, -65)
            pos(pf, path + "/Medallion", -110, 45)
            pos(pf, path + "/ModeIcon", -110, 47)
            pos(pf, path + "/Arrow", 118, -36)
            size(pf, path + "/Arrow", 24, 24)
            light_plane(pf, button, "ShortcutRim", "glass-rail", 302, 16, 0, -88, 170, 2)
    elif name == "ChapterMap.prefab":
        title_index = pf.children(root).index(pf.find("Title"))
        card, _ = picture(pf, root, "WorldCard", "panel_card", 692, 186, 0, 554,
                          (187, 152, 255, 255), index=title_index, sliced=True)
        _, art = picture(pf, card, "WorldArt", "scene_1", 668, 160, 0, 0, (161, 125, 219, 255))
        picture(pf, card, "TitleMat", "panel_strip", 356, 117, -154, 7, (52, 27, 97, 225), index=1, sliced=True)
        light_plane(pf, card, "WorldPortal", "violet-vortex", 315, 288, 181, 0, 175, 2)
        _, emblem = picture(pf, card, "WorldEmblem", "chapter_1", 125, 125, 181, 0, WHITE, index=3)
        bind_node(pf, root, "levelGrid", "worldArt", art)
        bind_node(pf, root, "levelGrid", "worldEmblem", emblem)
        pos(pf, "Title", -155, 585)
        pos(pf, "Progress", -155, 538)
        pos(pf, "ChapterTrack", -155, 511)
        lab(pf, "Title", size=37)
        pos(pf, "Tabs", 0, 374)
        pos(pf, "LevelGrid", 0, -137)
        pf.set_active(pf.find("ChapterStars"), False)
    elif name == "DailyPanel.prefab":
        pos(pf, "Title", 0, 595)
        lab(pf, "Title", size=46)
        pos(pf, "Month", 0, 543)
        lab(pf, "Month", size=25)
        pos(pf, "InfoCard", 0, 390)
        size(pf, "InfoCard", 692, 204)
        pos(pf, "InfoCard/Artwork", -190, 0)
        size(pf, "InfoCard/Artwork", 280, 160)
        spr(pf, "InfoCard/Artwork", color=(218, 183, 255, 255))
        pos(pf, "InfoCard/DateSparks", -190, 0)
        pos(pf, "Goal", 126, 395)
        pos(pf, "Status", 126, 447)
        pos(pf, "Streak", 126, 335)
        lab(pf, "Goal", size=38)
        pf.set_active(pf.find("CalendarOrbit"), False)
        light_plane(pf, pf.find("InfoCard"), "PuzzleAura", "violet-vortex", 286, 241, -189, 0, 148, 1)
        pos(pf, "Calendar", 0, -17)
        calendar_index = pf.children(root).index(pf.find("Calendar"))
        shell, _ = picture(pf, root, "CalendarCase", "panel_card", 724, 620, 0, -31,
                           (165, 131, 245, 255), index=calendar_index, sliced=True)
        light_plane(pf, shell, "CalendarRim", "glass-rail", 676, 24, 0, -290, 195)
        pos(pf, "Btn_Play", 0, -421)
    elif name == "GameScreen.prefab":
        arena = pf.find("BoardHost")
        idx = pf.children(root).index(arena)
        halo = light_plane(pf, root, "ArenaVortex", "violet-vortex", 799, 1270, 0, 0, 230, idx)
        bind_node(pf, root, "boardHost", "arenaVortex", halo)
        pulse = light_plane(pf, root, "ArenaPulse", "violet-vortex", 780, 1180, 0, 0, 0, idx + 1)
        pf.set_active(pulse, False)
        bind_node(pf, root, "boardHost", "arenaPulse", pf.comp_index(pulse, "cc.Sprite"))
    elif name == "Dialog.prefab":
        curtain = light_plane(pf, root, "ResultVortex", "violet-vortex", 940, 1090, 0, 34, 234,
                              pf.children(root).index(pf.find("Card")))
        bind_node(pf, root, "starRow", "resultVortex", curtain)
        card = pf.find("Card")
        title = pf.find("Card/HeaderArt")
        spr(pf, "Card/HeaderArt", "aurora_gate", (201, 163, 246, 255))
        light_plane(pf, title, "ResultTitleLight", "violet-vortex", 462, 175, 0, 0, 172, 2)
        picture(pf, card, "ResultLens", "glow", 426, 235, 0, 90, (160, 106, 243, 174), index=1)
    elif name in ("Settings.prefab", "Leaderboard.prefab", "ColorPicker.prefab", "MutationIntro.prefab"):
        card_index = pf.children(root).index(pf.find("Card"))
        light_plane(pf, root, "VioletBackdrop", "violet-vortex", 910, 930, 0, 0, 201, card_index)
    elif name == "TalentPicker.prefab":
        light_plane(pf, root, "OfferingVortex", "violet-vortex", 926, 1058, 0, -67, 229,
                    pf.children(root).index(pf.find("Cards")))


def tutorial_label(pf, parent, name, value, font_size, x, y, color=WHITE):
    n, _ = pf.add_node(parent, name, 520, font_size * 1.5, x, y)
    label = pf.add_label(n, value, font_size, color)
    label.update(_horizontalAlign=1, _verticalAlign=1, _enableShadow=False, _enableOutline=False)
    return n


def touch_button(pf, parent, name, value, skin, frame, x, y, w, h, font_size):
    n, _ = pf.add_node(parent, name, w, h, x, y)
    bg = pf.add_sprite(n, frame, sliced=skin != "icon")
    label = tutorial_label(pf, n, "Label", value, font_size, 0, 0)
    pf.set_size(label, w, h)
    button = pf.comp(n, UIBUTTON)
    if button is None:
        button = copy.deepcopy(pf._template(UIBUTTON))
        button.update(_id=rid(), node={"__id__": n})
        pf.data[n]["_components"].append({"__id__": len(pf.data)})
        pf.data.append(button)
    button.update(skin=skin, bg={"__id__": bg}, label={"__id__": pf.comp_index(label, "cc.Label")},
                  iconSprite=None, iconNode=None)
    return pf.comp_index(n, UIBUTTON)


def touch_layout(pf, name):
    if name not in ("GameScreen.prefab", "HUD.prefab"):
        return
    hud = pf.find("HUD") if name == "GameScreen.prefab" else pf.root()
    prefix = "HUD/" if name == "GameScreen.prefab" else ""
    help_button = touch_button(pf, hud, "Btn_Help", "?", "icon", "btn_icon", -330, 44, 56, 56, 33)
    view_binding(pf, hud, "pauseBtn")["helpBtn"] = {"__id__": help_button}
    pos(pf, prefix + "Brand", 213, 56)
    pos(pf, prefix + "Title", 213, 28)
    pos(pf, prefix + "ModeArt", 213, 43)
    if name != "GameScreen.prefab":
        return
    root, _ = pf.add_node(pf.root(), "TouchTutorial", 750, 1334)
    view_binding(pf, pf.root(), "boardHost")["tutorialHost"] = {"__id__": root}
    piece, _ = pf.add_node(root, "PracticePiece", 0, 0)
    for i in range(4):
        n, _ = pf.add_node(piece, f"Block_{i}", 60, 60)
        pf.add_sprite(n, "block_2")

    shade, _ = pf.add_node(root, "Shade", 0, 0)
    for part in ("Top", "Bottom", "Left", "Right", "Spot"):
        n, _ = pf.add_node(shade, part, 0, 0)
        pf.add_sprite(n, "guide_spot" if part == "Spot" else "mask", (12, 8, 32, 207))

    # The last step temporarily places the live hard-drop button in this layer.
    pf.add_node(root, "Target", 0, 0)
    cue, _ = pf.add_node(root, "Gesture", 0, 0)
    ring, _ = pf.add_node(cue, "Ripple", 82, 82)
    pf.add_sprite(ring, "ring", (185, 249, 255, 255))
    hand, _ = pf.add_node(cue, "Hand", 106, 106)
    pf.add_sprite(hand, "guide_hand")
    pf.comp(hand, "cc.UITransform")["_anchorPoint"].update(x=.185, y=.895)
    copy_root, _ = pf.add_node(root, "Instruction", 0, 0)
    tutorial_label(pf, copy_root, "Progress", "操作指引  ·  1 / 4", 24, 0, 41, (199, 194, 233, 255))
    tutorial_label(pf, copy_root, "Hint", "左右拖动，移动落块", 42, 0, -8)
    touch_button(pf, root, "Skip", "跳过", "ghost", "btn_ghost", 294, 550, 108, 58, 24)
    touch_button(pf, root, "RestartGuide", "?", "icon", "btn_icon", -330, 550, 56, 56, 33)
    pf.set_active(root, False)


def daylight_layout(pf, name):
    """晴日游园：纸卡上用墨色小字，插画上的标题保留奶白色描边。"""
    screen = name.split(".")[0]
    ink, rust, cream = (34, 61, 81, 255), (153, 69, 39, 255), (255, 252, 229, 255)
    paints = {
        "Mask": (49, 108, 122, 139), "CalendarCase": (238, 255, 251, 255),
        "AtlasBacking": (216, 244, 241, 224), "WorldCard": WHITE, "WorldArt": WHITE,
        "TitleMat": (40, 116, 127, 242), "TileCaption": (225, 249, 220, 252),
        "Caption": (51, 101, 113, 235), "CardFace": (248, 251, 224, 255),
        "CoinTag": (53, 104, 118, 238), "BestTag": (53, 104, 118, 238),
        "Medallion": (63, 142, 150, 255), "HeaderArt": (235, 242, 225, 255),
        "Panorama": (242, 248, 230, 255), "Artwork": WHITE,
    }
    for i in pf.iter_nodes():
        node = pf.node(i)
        key = node["_name"]
        parent = pf.node(pf.parent(i))["_name"] if i != pf.root() else ""
        sp = pf.comp(i, "cc.Sprite")
        if sp:
            if key in paints and (key != "Mask" or screen in {"Dialog","Leaderboard","Settings","TalentPicker","ColorPicker","MutationIntro"}):
                pf.set_color(sp, paints[key])
            if screen == "Leaderboard" and (key.startswith("Row") or key == "MyRow"):
                pf.set_color(sp, (195, 231, 222, 255))
            if key in {"ArenaVortex", "WorkshopGate", "VioletBackdrop"}:
                pf.set_color(sp, (255, 236, 203, 51))
        label = pf.comp(i, "cc.Label")
        if screen == "Home" and key == "Arrow" and parent in {"Btn_Levels", "Btn_Daily"}:
            pf.set_color(sp, (30, 107, 112, 255))
        if not label:
            continue
        if (screen in {"LevelNode","DayCell","TalentCard"} or
            parent in {"GoalCard","LevelCard","ScoreCard","NextCard"} or
            (screen == "DailyPanel" and key in {"Goal","Status","Streak"}) or
            (screen == "Leaderboard" and (parent.startswith("Row") or parent == "MyRow"))):
            pf.label_style(label, rust if key in {"Stars","Streak","Level","Rarity","Place"} else ink,
                           outline=(cream, 2) if key == "Index" else False, shadow=False)
        elif screen == "Home" and parent in {"Btn_Levels","Btn_Daily"} and key in {"Label","ModeDetail"}:
            pf.label_style(label, ink, outline=False, shadow=False)
        elif key in {"GameTitle","GameSubtitle","MatchRule","Hint","Tip","Version","Month"} and screen in {"Boot","Home","DailyPanel"}:
            pf.label_style(label, (181, 66, 52, 255) if key == "GameTitle" else ink,
                           outline=(cream, 5 if key == "GameTitle" else 2), shadow=False)
        elif key == "Title" and screen in {"DailyPanel","Dialog","Leaderboard","Settings","TalentPicker","ColorPicker"}:
            pf.label_style(label, ink, outline=(cream, 3), shadow=False)

    layouts = {
        "Home": ("balloon", 0, "Hero", [(-233,375,85),(247,282,60),(-267,-392,58),(262,-446,90)]),
        "ChapterMap": ("pinwheel", 1, "Btn_Back", [(-294,550,62),(299,549,60),(-240,-581,66),(251,-581,82)]),
        "DailyPanel": ("butterfly", 2, "Title", [(-234,560,78),(277,474,58),(-284,-393,60),(269,-474,67)]),
        "Dialog": ("pinwheel", 3, "Card", [(-319,472,72),(261,546,58),(328,178,82),(-280,30,48),
                                            (-333,-175,64),(320,-220,58),(165,529,42),(-208,500,52)]),
        "Boot": ("balloon", 0, "Logo", [(-239,142,104),(271,-108,81)]),
    }
    if screen == "ShockwaveFx":
        group, _ = pf.add_node(pf.root(), "TapSprinkles", 0, 0)
        pf.set_active(group, False)
        for j, frame in enumerate(["festival_pinwheel","block_0","star_filled","block_2","festival_pinwheel","block_3","star_filled"]):
            size = 24 if frame.startswith("festival") else 18
            chip, created = pf.add_node(group, "Sprinkle"+str(j+1), size, size)
            if created:
                sp = pf.data[pf.add_sprite(chip, frame)]
                sp.update(_customMaterial=None, _dstBlendFactor=4)
    if screen not in layouts:
        return
    art, motion, before, placements = layouts[screen]
    index = pf.children(pf.root()).index(pf.find(before))
    group, added = pf.add_node(pf.root(), "FestivalParade", 0, 0, index=index)
    if added:
        pf.node(group)["_components"].append({"__id__": len(pf.data)})
        pf.data.append({"__type__": "3bc9fdP8I5MyKLFyojGNH7X", "_name": "", "_objFlags": 0,
                        "__editorExtras__": {}, "node": {"__id__": group}, "_enabled": True,
                        "__prefab": None, "motion": motion, "_id": rid()})
    for j, (x, y, size) in enumerate(placements):
        n, created = pf.add_node(group, art.title()+str(j+1), size, size, x, y)
        if created:
            sp = pf.add_sprite(n, "festival_"+art)
            pf.data[sp]["_customMaterial"] = None
    if screen == "DailyPanel" and pf.find("LunarDial") is not None:
        pf.node(pf.find("LunarDial"))["_name"] = "SunDial"
        pf.hits += 1


def festival_motion_layout(pf, name):
    screen = name.split(".")[0]
    def plane(parent, key, material, w, h, x=0, y=0, tint=WHITE, index=0):
        node = light_plane(pf, parent, key, material, w, h, x, y, index=index)
        sprite = pf.comp(node, "cc.Sprite")
        sprite["_dstBlendFactor"] = 4  # 日光下用透明彩色笔触
        pf.set_color(sprite, tint)
        return node

    def animate_plane(n, pennants=False):
        pf.comp(n, "cc.Sprite")["_enabled"] = False
        kind = "72479t4MdxTGq7ViUXs0pMo"
        if pf.comp(n, kind) is None:
            pf.node(n)["_components"].append({"__id__": len(pf.data)})
            pf.data.append({"__type__": kind, "_name": "", "_objFlags": 0, "__editorExtras__": {},
                            "node": {"__id__": n}, "_enabled": True, "__prefab": None, "pennants": pennants, "_id": rid()})
            pf.hits += 1

    def flight(parent, key, tint):
        n = plane(parent, key, "flight", 96, 96, tint=tint, index=len(pf.children(parent)))
        animate_plane(n)

    entrances = {
        "Home": ("Hero", 470, 50, -103), "ChapterMap": ("WorldCard", 530, 39, -82),
        "DailyPanel": ("CalendarCase", 520, 42, -308), "TalentPicker": ("HeaderArt", 516, 47, -72),
        "Dialog": ("VictoryRays", 456, 68, 320),
    }
    if screen in entrances:
        path, w, h, y = entrances[screen]
        parent = pf.find(path)
        n = plane(parent, "OpeningPennants", "opening-pennants", w, h, y=y,
                  tint=(255, 255, 255, 242), index=len(pf.children(parent)))
        animate_plane(n, True)

    coral, teal, gold = (255, 102, 101, 236), (47, 191, 187, 236), (255, 172, 65, 247)
    if screen == "Home":
        flight(pf.find("Hero"), "WestRibbon", coral)
        flight(pf.find("Hero"), "EastRibbon", teal)
    if screen in {"ChapterMap", "DailyPanel"}:
        flight(pf.root(), "Flight", gold if screen == "ChapterMap" else coral)
    if screen in {"HUD", "GameScreen"}:
        flight(pf.find("HUD/GoalCard" if screen == "GameScreen" else "GoalCard"), "Flight", teal)
    if screen in {"StarRow", "Dialog"}:
        row = pf.find("Card/StarRow") if screen == "Dialog" else pf.root()
        for i, tint in enumerate([coral, gold, teal]):
            flight(row, "AwardRibbon"+str(i+1), tint)

    foil = {
        "Home": ("Btn_Endless", 620, 82), "Boot": ("ProgressBar", 526, 18),
        "LevelNode": ("NextLevel", 138, 120), "DayCell": ("Selected", 72, 82),
        "TalentCard": ("RarityFrame", 207, 301), "MutationIntro": ("Card/Panorama", 460, 127),
        "Dialog": ("Card/Btn_Primary", 452, 62), "Leaderboard": ("Card/HeaderArt", 518, 74),
        "ColorPicker": ("Card/HeaderArt", 470, 65), "Banner": ("Panel", 281, 42),
        "GameScreen": ("Banner/Panel", 281, 42), "Toast": ("Bg", 196, 40),
    }
    if screen in foil:
        path, width, height = foil[screen]
        plane(pf.find(path), "Sunshine", "paper-foil", width, height, tint=(255, 255, 221, 182))
    if screen == "Settings":
        plane(pf.find("Card/HeaderArt/SoundTrace"), "Notes", "music-notes", 204, 68, y=9)
    if screen in {"Boot","Home","DailyPanel","TalentPicker"}:
        # 两条窄带位于已有背景之上、文字和交互层之下。
        y = -365 if screen in {"Home","DailyPanel"} else 70
        for i, x in enumerate([-311,311]):
            plane(pf.root(), "SoapBubbles"+str(i+1), "bubble-lane", 110, 438,
                  x, y + i*68, tint=(255, 255, 100+i*104, 216), index=2)
    if screen == "Dialog":
        stage, _ = pf.add_node(pf.find("VictoryRays"), "CurtainBursts", 0, 0)
        for sign in [-1, 1]:
            crystal_emitter(pf, stage, "Petals"+str(sign), "festival_pinwheel", sign*230, 302,
                            count=16, rate=140, life=0.71, speed=260, angle=90-sign*22, spread=78,
                            size=29, start=(255,255,242,255), end=(255,230,180,0),
                            duration=0.11, gravity=-395, additive=False)


def park_ambient_layout(pf, name):
    # 每幅小景都有自己的常驻循环，绘制区域只占菜单留白或卡片外沿。
    # 两份 Pad 都要处理：局内总装内嵌了一份，也有可独立加载的 Prefab。
    scenes = {
        "Boot": [("", "Kite", "park-kite", 184, 160, 205, 268)],
        "Home": [("", "GardenRailway", "park-railway", 700, 101, 0, -552),
                 ("", "PicnicKite", "park-kite", 170, 147, -272, 273),
                 ("", "SkySwallows", "park-swallows", 234, 68, 210, 261)],
        "ChapterMap": [("", "ExcursionRailway", "park-railway", 510, 76, 88, -591),
                       ("WorldCard", "SkySwallows", "park-swallows", 252, 73, 197, 53)],
        "DailyPanel": [("", "Pollinators", "park-garden", 331, 101, 11, -617),
                       ("InfoCard/Artwork", "GardenSwallows", "park-swallows", 245, 71, 0, 44)],
        "Pad": [("", "PaperRegatta", "park-regatta", 358, 88, -137, -2)],
        "GameScreen": [("Pad", "PaperRegatta", "park-regatta", 358, 88, -137, -2)],
        "Settings": [("Card", "PaperRegatta", "park-regatta", 310, 76, 0, -228)],
        "ColorPicker": [("Card", "Pollinators", "park-garden", 307, 94, 0, -222)],
        "Leaderboard": [("Card", "Kite", "park-kite", 150, 130, 240, 468)],
        "TalentPicker": [("", "Pollinators", "park-garden", 395, 120, 0, -292),
                         ("", "SkySwallows", "park-swallows", 338, 98, 30, 306)],
        "MutationIntro": [("Card", "Kite", "park-kite", 150, 130, 208, 262)],
        "Dialog": [("Card", "PaperRegatta", "park-regatta", 356, 87, 0, -364)],
    }
    for path, key, material, width, height, x, y in scenes.get(name.split(".")[0], []):
        parent = pf.find(path) if path else pf.root()
        node = light_plane(pf, parent, key, material, width, height, x, y,
                           index=len(pf.children(parent)))
        pf.comp(node, "cc.Sprite")["_dstBlendFactor"] = 4


def park_signs_and_board(pf, name):
    screen = name.split(".")[0]

    def motif(parent, key, material, w, h, x=0, y=0, alpha=255, index=None):
        node = light_plane(pf, parent, key, "park-" + material, w, h, x, y, alpha,
                           index=len(pf.children(parent)) if index is None else index)
        pf.comp(node, "cc.Sprite")["_dstBlendFactor"] = 4
        return node

    def sway(path, phase=0, arrow=False):
        node = pf.find(path)
        kind = "77d3dEUdWJFYo8oQH0QuTcn"
        if pf.comp(node, kind) is None:
            pf.node(node)["_components"].append({"__id__": len(pf.data)})
            pf.data.append({"__type__": kind, "_name": "", "_objFlags": 0, "__editorExtras__": {},
                            "node": {"__id__": node}, "_enabled": True, "__prefab": None,
                            "phase": phase, "arrow": arrow, "_id": rid()})
            pf.hits += 1

    if screen == "Home":
        sway("GameTitle")
        for x in [-213, 213]:
            motif(pf.find("GameTitle"), "Cockade" + str(x), "rosette", 43, 43, x, 2)
        motif(pf.find("GameTitle"), "TitleBulbs", "marquee", 344, 22, 0, -39)
        for i, mode in enumerate(["Endless", "Levels", "Daily"]):
            path = "Btn_" + mode
            sway(path + "/Arrow", i * 1.8, arrow=True)
            if i == 0:
                motif(pf.find(path), "TicketLights", "marquee", 570, 19, 0, 35)
            else:
                motif(pf.find(path + "/Cover"), "Ride", "wheel" if i == 1 else "carousel",
                      102, 102, 66 if i == 1 else 60, 0)
    if screen == "ChapterMap":
        sway("Title", 0.9)
        motif(pf.find("WorldCard/TitleMat"), "TicketLights", "marquee", 225, 17, 0, -4)
        for i in range(1, 7):
            motif(pf.find(f"Tabs/Tab_{i}/Selected"), "TicketLights", "marquee", 174, 15, 0, 29)
    if screen == "ChapterTab":
        motif(pf.find("Selected"), "TicketLights", "marquee", 174, 15, 0, 29)
    if screen == "LevelNode":
        motif(pf.find("Artwork"), "PostcardGleam", "facet", 147, 63)
        motif(pf.find("NextLevel"), "BoardwalkWheel", "wheel", 58, 58, 38, 33)
    if screen in {"Board", "GameScreen"}:
        board = pf.root() if screen == "Board" else pf.find("BoardHost")
        tray = pf.find("Tray" if screen == "Board" else "BoardHost/Tray")
        index = pf.children(board).index(tray) + 1
        node = motif(board, "Midway", "midway", 600, 960, alpha=128, index=index)
        prefix = "" if screen == "Board" else "BoardHost/"
        for i in range(2):
            current = pf.comp(pf.find(f"{prefix}RimCurrents/Edge_{i}"), "cc.Sprite")
            trim = pf.comp(pf.find(f"{prefix}RimTrim/Rail_{i}"), "cc.Sprite")
            pf.set_color(current, (160, 229, 203, 104))
            pf.set_color(trim, (255, 223, 154, 110))
        children = pf.node(board)["_children"]
        trail = pf.find("DropTrail" if screen == "Board" else "BoardHost/DropTrail")
        for offset, layer in enumerate((node, trail), start=1):
            ref = {"__id__": layer}
            index = pf.children(board).index(tray) + offset
            if children[index] != ref:
                children.remove(ref)
                children.insert(pf.children(board).index(tray) + offset, ref)
                pf.hits += 1
        view_binding(pf, board, "gridRoot")["midway"] = {"__id__": pf.comp_index(node, "cc.UITransform")}
        shards = pf.find(prefix + "ShardLayer")
        piece_layer = pf.find(prefix + "PieceLayer")
        if pf.children(board).index(shards) > pf.children(board).index(piece_layer):
            ref = {"__id__": shards}
            children.remove(ref)
            children.insert(pf.children(board).index(piece_layer), ref)
            pf.hits += 1
        template = pf.find(prefix + "ShardLayer/FracturedBlock")
        for i, size in enumerate((27, 19)):
            picture(pf, template, f"Glint{i}", "spark", size, size, 0, 0, index=len(pf.children(template)))
        for ray in pf.children(trail):
            sprite = pf.comp(ray, "cc.Sprite")
            if sprite["_dstBlendFactor"] != 4:
                sprite["_dstBlendFactor"] = 4
                pf.hits += 1
    if screen == "Block":
        root = pf.root()
        glint, _ = pf.add_node(root, "LandingGlint", 96, 24, index=0)
        if pf.comp(glint, "cc.UIOpacity") is None:
            pf.node(glint)["_components"].append({"__id__": len(pf.data)})
            pf.data.append({"__type__": "cc.UIOpacity", "node": {"__id__": glint},
                            "_enabled": True, "_opacity": 255, "_id": rid()})
        pf.set_active(glint, False)
        picture(pf, glint, "ContactLight", "glow", 86, 15, 0, 0, (255, 244, 202, 239))
        for side in (-1, 1):
            picture(pf, glint, "Spark" + str(side), "spark", 21, 21, side * 24, 9, (255, 249, 225, 231))
        view_binding(pf, root, "base")["landingGlint"] = {"__id__": glint}
    if screen == "GameScreen":
        layer = pf.find("BoardHost/PieceLayer")
        piece = view_binding(pf, layer, "ghostLayer")
        for field in ["landingTrail", "mirrorTrail"]:
            trail = motif(layer, field, "landing-trail", 18, 100, alpha=148, index=0)
            pf.node(trail)["_active"] = False
            piece[field] = {"__id__": pf.comp_index(trail, "cc.UITransform")}
    if screen == "PieceCell":
        motif(pf.root(), "CandyFacet", "facet", 96, 96, alpha=149)


def jade_hud_layout(pf, name):
    screen = name.split(".")[0]
    if screen in {"HUD", "GameScreen"}:
        prefix = "HUD/" if screen == "GameScreen" else ""
        ink, muted, amber = (31, 63, 74, 255), (49, 91, 96, 255), (115, 73, 29, 255)
        for path in ("ModeArt", "ScoreCard", "LevelCard", "GoalCard", "NextCard",
                     "Btn_Help", "Btn_Restart", "Btn_Pause"):
            key = prefix + path
            spr(pf, key, "hud_plate", WHITE)
            plate = pf.comp(pf.find(key), "cc.Sprite")
            if plate["_type"] != 1:
                plate["_type"] = 1
                pf.hits += 1
        for button in ("Btn_Help", "Btn_Restart", "Btn_Pause"):
            set_skin(pf, prefix + button, "hudIcon")
            spr(pf, prefix + button + "/Icon", color=ink)
        lab(pf, prefix + "Btn_Help/Label", color=ink, outline=False, shadow=False)

        for label, tint, font_size in [
            ("Brand", ink, 28), ("Title", muted, 16),
            ("ScoreCard/ScoreTitle", muted, 18), ("ScoreCard/Score", ink, 39), ("ScoreCard/Best", muted, 17),
            ("LevelCard/LevelTitle", muted, 18), ("LevelCard/Level", amber, 34),
            ("GoalCard/Goal", muted, 18), ("GoalCard/GoalValue", ink, 16), ("NextCard/NextTitle", ink, 18),
            ("MutationBadgeHost/Name", ink, 20), ("MutationBadgeHost/Countdown", muted, 16),
        ]:
            lab(pf, prefix + label, color=tint, size=font_size, outline=False, shadow=False)
        for path in ("ScoreCard/ScoreTitle", "ScoreCard/Score", "ScoreCard/Best",
                     "LevelCard/LevelTitle", "LevelCard/Level"):
            node = pf.find(prefix + path)
            pf.set_pos(node, 0, pf.node(node)["_lpos"]["y"])
        spr(pf, prefix + "LevelCard/ProgressTrack", "bar_fill", (95, 155, 154, 245))
        spr(pf, prefix + "LevelCard/ProgressFill", color=(227, 172, 85, 255))
        for path in ("ModeArt/EngravedWings", "ScoreCard/Cockade", "LevelCard/Cockade",
                     "NextCard/PreviewEdge", "NextCard/TicketLights"):
            node = pf.find(prefix + path)
            if node is not None:
                pf.set_active(node, False)
        badge = pf.find(prefix + "MutationBadgeHost")
        picture(pf, badge, "BadgePlate", "hud_plate", 200, 52, 0, 0, sliced=True)

    if screen in {"ShadowBar", "GameScreen"}:
        prefix = "ShadowBar/" if screen == "GameScreen" else ""
        spr(pf, prefix + "Track", "bar_fill", (61, 124, 130, 223))
        spr(pf, prefix + "Current", color=(242, 195, 105, 255))
        spr(pf, prefix + "Shadow", color=(44, 119, 118, 245))


def sunlit_arena_layout(pf, name):
    screen = name.split(".")[0]
    ink = (32, 80, 84, 255)

    def hide(path):
        node = pf.find(path)
        if node is not None:
            pf.set_active(node, False)

    if screen in {"HUD", "GameScreen"}:
        prefix = "HUD/" if screen == "GameScreen" else ""
        host = pf.find(prefix.rstrip("/"))
        deck, _ = picture(pf, host, "HudDeck", "hud_plate", 718, 108, 0, -42,
                          (202, 234, 220, 250), sliced=True)
        view_binding(pf, host, "brandLabel")["deck"] = {"__id__": deck}
        plate = pf.find(prefix + "ModeArt")
        for side in (-1, 1):
            gem, _ = picture(pf, plate, f"TitleGem{side}", "block_3", 23, 23, side * 105, 0)
            pf.node(gem)["_euler"]["z"] = 45
            pf.node(gem)["_lrot"].update(z=math.sin(math.pi / 8), w=math.cos(math.pi / 8))
        lab(pf, prefix + "Brand", color=(28, 70, 81, 255), size=29)
        next_card = pf.find(prefix + "NextCard")
        picture(pf, next_card, "PreviewWell", "hud_plate", 92, 53, 0, -12,
                (165, 212, 210, 255), sliced=True)
        path = prefix + "LevelCard/ProgressFill"
        spr(pf, path, color=(243, 181, 67, 255))

    if screen in {"Pad", "GameScreen"}:
        prefix = "Pad/" if screen == "GameScreen" else ""
        pad_root = pf.find(prefix.rstrip("/"))
        picture(pf, pad_root, "DropBase", "hud_plate", 518, 112, 0, 0,
                (201, 233, 220, 243), sliced=True)
        path = prefix + "Btn_Drop"
        size(pf, path, 428, 98)
        pos(pf, path, 0, 0)
        set_skin(pf, path, "arenaAction")
        spr(pf, path, "arena_action", WHITE)
        icon_button(pf, path, "ctrl_drop", 0.44, hide_label=False)
        pos(pf, path + "/Icon", -63, 5)
        spr(pf, path + "/Icon", color=(91, 55, 27, 255))
        pos(pf, path + "/Label", 21, 5)
        lab(pf, path + "/Label", color=(78, 51, 25, 255), size=36, outline=False, shadow=False)
        gleam = light_plane(pf, pf.find(path), "AmberGleam", "paper-foil", 382, 65,
                            y=5, alpha=144)
        pf.comp(gleam, "cc.Sprite")["_dstBlendFactor"] = 4
        for part in ("PaperRegatta", "ControlRail", "ControlCurrent", "Btn_Drop/TicketLights"):
            hide(prefix + part)

    if screen in {"SugarRail", "GameScreen"}:
        prefix = "SugarRail/" if screen == "GameScreen" else ""
        spr(pf, prefix + "Track", "bar_fill", (43, 111, 111, 238))
        spr(pf, prefix + "Fill", color=(97, 225, 186, 255))
        lab(pf, prefix + "Percent", color=ink, outline=((238, 250, 219, 255), 2), shadow=False)
        for button in ("Btn_Burst", "Btn_Undo", "Btn_Hint"):
            path = prefix + button
            set_skin(pf, path, "hudIcon")
            spr(pf, path, "hud_plate", WHITE)
            spr(pf, path + "/Icon", color=ink)
        spr(pf, prefix + "Btn_Burst/ReadyRing", color=(255, 209, 115, 245))

    if screen == "GameScreen":
        hide("ArenaVortex")


def pavilion_motion_layout(pf, name):
    screen = name.split(".")[0]
    if screen == "GameScreen":
        root = pf.root()
        lights, _ = pf.add_node(root, "PavilionLight", 0, 0, index=1)
        if pf.comp(lights, "cc.UIOpacity") is None:
            pf.node(lights)["_components"].append({"__id__": len(pf.data)})
            pf.data.append({"__type__": "cc.UIOpacity", "node": {"__id__": lights},
                            "_enabled": True, "_opacity": 193, "_id": rid()})
        view_binding(pf, root, "boardHost")["pavilionLight"] = {"__id__": pf.comp_index(lights, "cc.UIOpacity")}

        # 把旧背景装饰归入随画布伸缩的分组，棋盘和文字仍渲染在更前面。
        for old, new in [("ArenaSky", "FloorReflection"), ("SodaBubbles_0", "LeftPrism"),
                         ("SodaBubbles_1", "RightPrism"), ("ArenaCrystals", "TerraceMotes"),
                         ("Glimmers", "Glimmers")]:
            node = pf.find(old)
            if node is not None:
                ref = {"__id__": node}
                pf.node(root)["_children"].remove(ref)
                pf.node(lights)["_children"].append(ref)
                pf.node(node).update(_name=new, _parent={"__id__": lights})
                pf.hits += 1
        for key, material, width, height, x, y, tint in [
            ("LeftPrism", "rim-current", 46, 970, -351, -16, (246, 255, 213, 153)),
            ("RightPrism", "rim-current", 47, 970, 351, -32, (203, 249, 174, 161)),
            ("FloorReflection", "paper-foil", 690, 166, 0, -541, (247, 251, 157, 149)),
            ("TerraceMotes", "crystal-drift", 710, 187, 0, -548, (255, 238, 184, 128)),
        ]:
            plane = light_plane(pf, lights, key, material, width, height, x, y, tint[3])
            pf.set_active(plane, True)
            pf.set_color(pf.comp(plane, "cc.Sprite"), tint)
            if key == "FloorReflection":
                pf.comp(plane, "cc.Sprite")["_dstBlendFactor"] = 4
        glimmers(pf, [(1, 619, 35), (-288, 570, 29), (290, 558, 28),
                      (-355, 275, 30), (352, 65, 27), (-349, -227, 27),
                      (-309, -509, 30), (311, -536, 34), (-103, -602, 27)],
                 parent=lights, tint=(255, 250, 214, 218))

    if screen in {"HUD", "GameScreen"}:
        prefix = "HUD/" if screen == "GameScreen" else ""
        header = pf.find(prefix + "ModeArt")
        plane = light_plane(pf, header, "CrownGleam", "paper-foil", 243, 17, y=-20, alpha=167)
        pf.comp(plane, "cc.Sprite")["_dstBlendFactor"] = 4
    if screen in {"Pad", "GameScreen"}:
        prefix = "Pad/" if screen == "GameScreen" else ""
        base = pf.find(prefix + "DropBase")
        light_plane(pf, base, "GlassEdge", "glass-rail", 490, 17, y=-48, alpha=155)


def optimization_layout(pf, screen):
    def button(parent, binding, field, name, value, x, y, width=126, height=48):
        existing = next((child for child in pf.children(parent) if pf.node(child)["_name"] == name), None)
        if existing is not None:
            return existing
        ref = touch_button(pf, parent, name, value, "secondary", "btn_secondary", x, y, width, height, 24)
        view_binding(pf, binding[0], binding[1])[field] = {"__id__": ref}
        return pf.data[ref]["node"]["__id__"]

    def symbol(parent):
        if parent is None or any(pf.node(child)["_name"] == "ColorSymbol" for child in pf.children(parent)):
            return
        node = tutorial_label(pf, parent, "ColorSymbol", "+", 32, 0, 0, (45, 38, 42, 255))
        pf.set_size(node, 36, 40)
        label = pf.comp(node, "cc.Label")
        pf.label_style(label, (45, 38, 42, 255), outline=(WHITE, 2), shadow=False, bold=True)
        pf.set_active(node, False)

    if screen == "Home":
        root = pf.root()
        button(root, (root, "endlessBtn"), "weeklyBtn", "Btn_Weekly", "周挑战", 0, -309, 225, 65)
        pos(pf, "BestTag", -44, 590)
        size(pf, "BestTag", 230, 56)
        lab(pf, "BestTag/Best", text="无尽最高 0")
    if screen == "Settings":
        root = pf.root()
        card = pf.find("Card")
        pf.set_size(card, 610, 680)
        pf.set_pos(pf.find("Card/Title"), 0, 246)
        pf.set_pos(pf.find("Card/Btn_Mute"), 0, 106)
        pf.set_pos(pf.find("Card/Btn_Back"), 0, -251)
        button(card, (root, "muteBtn"), "lowMotionBtn", "Btn_LowMotion", "低动效：关", 0, 20, 376, 61)
        button(card, (root, "muteBtn"), "contrastBtn", "Btn_Contrast", "高对比方块：关", 0, -59, 376, 61)
        button(card, (root, "muteBtn"), "vibrationBtn", "Btn_Vibration", "震动：开", 0, -138, 376, 61)
    if screen == "Dialog":
        node = button(pf.find("Card"), (pf.root(), "primaryBtn"), "retryBtn", "Btn_RetryLevel", "再试一次", -127, -230, 232, 76)
        pf.set_active(node, False)
    if screen in {"Block", "PieceCell", "GhostCell"}:
        symbol(pf.root())
    if screen in {"Board", "GameScreen"}:
        host = pf.root() if screen == "Board" else pf.find("BoardHost")
        if not any(pf.node(child)["_name"] == "RiseMarker" for child in pf.children(host)):
            node = tutorial_label(pf, host, "RiseMarker", "^", 22, 0, 0, (35, 59, 67, 255))
            pf.set_size(node, 40, 30)
            pf.label_style(pf.comp(node, "cc.Label"), (35, 59, 67, 255), outline=(WHITE, 2), shadow=False, bold=True)
            pf.set_active(node, False)
            view_binding(pf, host, "gridRoot")["riseMarker"] = {"__id__": node}

    if screen == "DailyPanel":
        root = pf.root()
        month = pf.find("Month")
        y = pf.node(month)["_lpos"]["y"]
        pf.set_pos(month, -50, y)
        pf.set_size(month, 205, 45)
        button(root, (root, "calendar"), "previousBtn", "Btn_PreviousMonth", "上个月", -246, y)
        button(root, (root, "calendar"), "nextBtn", "Btn_NextMonth", "下个月", 246, y)
        button(root, (root, "calendar"), "todayBtn", "Btn_Today", "返回今天", 119, y, 113)
        lab(pf, "Btn_Hint/Label", text="提示怎么用")
        status = pf.find("Status")
        pf.set_size(status, 458, 64)
    if screen in {"HUD", "GameScreen"}:
        host = pf.root() if screen == "HUD" else pf.find("HUD")
        node = button(host, (host, "bestLabel"), "practiceSkip", "Btn_PracticeSkip", "跳过练习", -254, 44, 144)
        pf.set_pos(node, -254, 44)
        pf.set_active(node, False)
        for i in range(4):
            symbol(pf.find(("" if screen == "HUD" else "HUD/") + "NextCard/NextCell_" + str(i)))
    if screen in {"SugarRail", "GameScreen"}:
        path = "Btn_Hint" if screen == "SugarRail" else "SugarRail/Btn_Hint"
        parent = pf.find(path)
        if pf.find(path + "/HintPrice") is None:
            node = tutorial_label(pf, parent, "HintPrice", "30 金币", 18, 0, -41, (51, 41, 38, 255))
            pf.set_size(node, 100, 28)


def main():
    random.seed(20261125)
    total = 0
    files = sorted(glob.glob(os.path.join(PREFABS, "**", "*.prefab"), recursive=True))
    for f in files:
        pf = Prefab(f)
        name = os.path.basename(f)
        restyle_sprites(pf)
        special(pf, name)       # 先做结构/皮肤调整（影响表面判定）
        restyle_labels(pf)      # 再按表面统一文字
        special(pf, name)       # 专项覆盖通用结果
        illustrated_layout(pf, name)
        motion_layout(pf, name)
        screen_vfx(pf, name)
        ambient_vfx(pf, name)
        live_accents(pf, name)
        violet_stage_layout(pf, name)
        touch_layout(pf, name)
        daylight_layout(pf, name)
        festival_motion_layout(pf, name)
        park_ambient_layout(pf, name)
        park_signs_and_board(pf, name)
        jade_hud_layout(pf, name)
        sunlit_arena_layout(pf, name)
        pavilion_motion_layout(pf, name)
        optimization_layout(pf, os.path.splitext(name)[0])
        if pf.hits:
            pf.save()
            print(f"[restyle-v4] {os.path.relpath(f, ROOT)}: {pf.hits} 处")
            total += pf.hits
    print(f"[restyle-v4] 完成：{len(files)} 个 Prefab，共 {total} 处")


if __name__ == "__main__":
    import argparse
    import subprocess

    parser = argparse.ArgumentParser(description="重新导出游戏 UI 设计图层")
    parser.add_argument("--legacy-v4", action="store_true", help="对旧工程应用 v4 Prefab 配色")
    if parser.parse_args().legacy_v4:
        main()
    else:
        subprocess.run(["node", os.path.join(ROOT, "scripts", "ui", "export-candy-art.cjs")], cwd=ROOT, check=True)
