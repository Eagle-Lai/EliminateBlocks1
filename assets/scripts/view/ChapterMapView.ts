/**
 * 章节地图：Tabs / LevelGrid / Progress / Btn_Back。
 * 关卡格由 LevelNode.prefab 实例化到 LevelGrid（Layout 在 Prefab 里配好）。
 */
import { _decorator, Color, Label, Node, Prefab, Sprite, Tween, UITransform, instantiate, tween } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { ChapterTabView } from './ChapterTabView';
import { LevelNodeView } from './LevelNodeView';
import { loadSprite, revealGrid, setLabel } from './ViewUtils';
import { assets } from '../service/AssetService';
import { ART } from '../config/AssetKeys';
import { CHAPTERS, LEVELS } from '../config/LevelTable';
import { chapterCleared, chapterUnlocked } from '../config/LevelTable';
import { THEME } from '../config/ThemeConfig';
import { popArt } from './UIMotion';
import { FestivalParade } from './FestivalParade';
import { RibbonFlight } from './RibbonFlight';

const { ccclass, property } = _decorator;

@ccclass('ChapterMapView')
export class ChapterMapView extends UIView {
    @property(Node) tabsRoot: Node | null = null;
    @property(Node) levelGrid: Node | null = null;
    @property(Node) butterflies: Node | null = null;
    @property(Prefab) levelNodePrefab: Prefab | null = null;
    @property(Label) progressLabel: Label | null = null;
    @property(Sprite) progressFill: Sprite | null = null;
    @property(Node) progressHead: Node | null = null;
    @property(Sprite) worldArt: Sprite | null = null;
    @property(Sprite) worldEmblem: Sprite | null = null;
    @property(Label) titleLabel: Label | null = null;
    @property(UIButton) backBtn: UIButton | null = null;

    private _chapter = 1;
    private _page = 0;
    private _unlocked = 1;
    private _onChapter?: (id: number) => void;
    private _stars: Record<number, number> = {};
    private _nodes: LevelNodeView[] = [];

    onOpen(data?: unknown): void {
        this.assertRefs([
            ['levelGrid', this.levelGrid],
            ['backBtn', this.backBtn],
        ]);
        const info = data as { stars?: Record<number, number>; chapter?: number; unlocked?: number } | undefined;
        this._stars = info?.stars ?? {};
        this._unlocked = info?.unlocked ?? 1;
        this._chapter = info?.chapter ?? 1;
        this.setChapter(this._chapter);
    }

    bind(handlers: { onBack: () => void; onSelectLevel: (id: number) => void; onChapter?: (id: number) => void }): void {
        if (this.backBtn) this.backBtn.onClick = handlers.onBack;
        this._onSelect = handlers.onSelectLevel;
        this._onChapter = handlers.onChapter;
    }

    private _onSelect: ((id: number) => void) | null = null;

    private _buildTabs(): void {
        if (!this.tabsRoot) return;
        const pageSize = this.tabsRoot.children.length - 1;
        const pages = Math.ceil(CHAPTERS.length / pageSize);
        for (let i = 0; i < this.tabsRoot.children.length; i++) {
            const node = this.tabsRoot.children[i];
            const view = node.getComponent(ChapterTabView);
            if (!view) continue;
            if (i === pageSize) {
                view.setPager(this._page + 1, pages);
                view.bind(() => { this._page = (this._page + 1) % pages; this._buildTabs(); });
                continue;
            }
            const chapter = this._page * pageSize + i + 1;
            const cfg = CHAPTERS[chapter - 1];
            node.active = !!cfg;
            if (!cfg) continue;
            const unlocked = this._chapterUnlocked(chapter);
            let stars = 0;
            for (let s = 1; s <= 20; s++) stars += this._stars[(chapter - 1) * 20 + s] ?? 0;
            view.setChapter(cfg.icon, cfg.name, stars, unlocked, chapter === this._chapter);
            view.bind(() => {
                if (!unlocked) return;
                this.setChapter(chapter);
            });
        }
    }

    setChapter(chapter: number): void {
        this.node.getChildByName('FestivalParade')?.getComponent(FestivalParade)?.cheer();
        this._chapter = chapter;
        this._page = Math.floor((chapter - 1) / Math.max(1, (this.tabsRoot?.children.length ?? 6) - 1));
        this._onChapter?.(chapter);
        this._buildTabs();
        const cfg = CHAPTERS[chapter - 1];
        loadSprite(this.worldArt, ART.chapterScene(cfg.theme));
        loadSprite(this.worldEmblem, ART.icon(cfg.icon));
        popArt(this.worldEmblem?.node, 0, 0.69);
        const wingColor = THEME.blockColors[cfg.theme - 1] ?? THEME.accent;
        this.butterflies?.children.forEach((wing, i) => {
            const sprite = wing.getComponent(Sprite);
            if (!sprite) return;
            const tint = Color.lerp(new Color(), wingColor, Color.WHITE, 0.46);
            sprite.color = new Color(tint.r, tint.g, tint.b - i * 16, 224);
            popArt(wing, i * 0.045, 0.54);
        });
        setLabel(this.titleLabel, cfg?.name ?? `第 ${chapter} 章`);
        const cleared = chapterCleared(this._stars, chapter);
        setLabel(
            this.progressLabel,
            `本章 ${cleared}/20 · 已获 ${this._chapterStars(chapter)} 星`,
        );
        this._showProgress(cleared / 20);

        const prefab = this.levelNodePrefab ?? assets.getPrefab('prefabs/ui/LevelNode');
        if (!this.levelGrid || !prefab) return;
        for (const item of this._nodes) {
            item.node.removeFromParent();
            item.node.destroy();
        }
        this._nodes = [];
        const list = LEVELS.filter((l) => l.chapter === chapter);
        let nextStop: Node | null = null;
        for (const level of list) {
            const node = instantiate(prefab);
            node.setParent(this.levelGrid);
            const view = node.getComponent(LevelNodeView);
            if (!view) continue;
            view.onOpen();
            const unlocked = this._chapterUnlocked(chapter) && (level.id <= this._unlocked ||
                this._stars[level.id] > 0 || this._prevCleared(chapter, level.slot));
            const label = { cells: '消除', score: '得分', dual: '双目标' }[level.goalType];
            view.setLevel(level.id, label, this._stars[level.id] ?? 0, unlocked);
            if (!nextStop && unlocked && !this._stars[level.id]) nextStop = view.artwork?.node ?? node;
            view.bind(() => {
                if (!unlocked) return;
                this._onSelect?.(level.id);
            });
            this._nodes.push(view);
        }
        // 重新排列：Layout 组件在 Prefab 上，调用一次即可
        const layout = this.levelGrid.getComponent('cc.Layout') as unknown as { updateLayout: () => void } | null;
        layout?.updateLayout();
        revealGrid(this.levelGrid, 4);
        RibbonFlight.at(this.node)?.between(this.worldEmblem?.node, nextStop ?? this._nodes[this._nodes.length - 1]?.node, 62);
    }

    private _showProgress(ratio: number): void {
        const fill = this.progressFill;
        if (!fill) return;
        Tween.stopAllByTarget(fill);
        fill.type = Sprite.Type.FILLED;
        fill.fillType = Sprite.FillType.HORIZONTAL;
        fill.fillStart = 0;
        fill.fillRange = 0;
        const head = this.progressHead;
        const width = fill.node.getComponent(UITransform)?.width ?? 0;
        if (head) {
            head.setPosition(-width / 2, 0, 0);
            head.active = ratio > 0;
        }
        if (ratio <= 0) return;
        tween(fill).to(0.46, { fillRange: ratio }, {
            easing: 'cubicOut',
            onUpdate: () => head?.setPosition(width * (fill.fillRange - 0.5), 0, 0),
        }).start();
    }

    onClose(): void {
        if (this.progressFill) Tween.stopAllByTarget(this.progressFill);
    }

    private _chapterUnlocked(chapter: number): boolean {
        return this._unlocked >= (chapter - 1) * 20 + 1 || chapterUnlocked(this._stars, chapter);
    }

    private _prevCleared(chapter: number, slot: number): boolean {
        if (slot <= 1) return true;
        return (this._stars[(chapter - 1) * 20 + slot - 1] ?? 0) > 0;
    }

    private _chapterStars(chapter: number): number {
        let n = 0;
        for (let s = 1; s <= 20; s++) n += this._stars[(chapter - 1) * 20 + s] ?? 0;
        return n;
    }

    refreshStars(stars: Record<number, number>): void {
        this._stars = stars;
        this.setChapter(this._chapter);
    }
}
