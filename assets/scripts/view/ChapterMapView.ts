/**
 * 章节地图：Tabs / LevelGrid / Progress / Btn_Back。
 * 关卡格由 LevelNode.prefab 实例化到四列五行的关卡网格。
 */
import { _decorator, Label, Node, Prefab, Sprite, Tween, instantiate, tween } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { ChapterTabView } from './ChapterTabView';
import { LevelNodeView } from './LevelNodeView';
import { setLabel } from './ViewUtils';
import { assets } from '../service/AssetService';
import { UIManager } from '../ui/UIManager';
import { nav } from '../app/Navigator';
import { storage } from '../service/StorageService';
import { TUNING } from '../config/GameTuning';
import { CHAPTERS, LEVELS } from '../config/LevelTable';
import { chapterCleared, chapterUnlocked } from '../config/LevelTable';

const { ccclass, property } = _decorator;

@ccclass('ChapterMapView')
export class ChapterMapView extends UIView {
    @property(Node) tabsRoot: Node | null = null;
    @property(Node) levelGrid: Node | null = null;
    @property(Prefab) levelNodePrefab: Prefab | null = null;
    @property(Label) progressLabel: Label | null = null;
    @property(Sprite) progressFill: Sprite | null = null;
    @property(Label) titleLabel: Label | null = null;
    @property(UIButton) backBtn: UIButton | null = null;

    @property(Label) indexLabel: Label | null = null;
    @property(Label) starsLabel: Label | null = null;
    @property(UIButton) topBackBtn: UIButton | null = null;
    @property(UIButton) pageBtn: UIButton | null = null;
    @property(UIButton) rankBtn: UIButton | null = null;
    @property(UIButton) rewardBtn: UIButton | null = null;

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
        if (this.topBackBtn) this.topBackBtn.onClick = handlers.onBack;
        if (this.rankBtn) this.rankBtn.onClick = () => nav.openLeaderboard();
        this._onSelect = handlers.onSelectLevel;
        this._onChapter = handlers.onChapter;
    }

    private _onSelect: ((id: number) => void) | null = null;

    private _buildTabs(): void {
        if (!this.tabsRoot) return;
        const pageSize = this.tabsRoot.children.length - 1;
        const pages = Math.ceil(CHAPTERS.length / pageSize);
        const advance = () => { this._page = (this._page + 1) % pages; this._buildTabs(); };
        for (let i = 0; i < this.tabsRoot.children.length; i++) {
            const node = this.tabsRoot.children[i];
            const view = node.getComponent(ChapterTabView);
            if (!view) continue;
            if (i === pageSize) {
                node.active = pages > 1;
                view.setPager(this._page + 1, pages);
                view.bind(advance);
                continue;
            }
            const chapter = this._page * pageSize + i + 1;
            const cfg = CHAPTERS[chapter - 1];
            node.active = !!cfg;
            if (!cfg) continue;
            const unlocked = this._chapterUnlocked(chapter);
            view.setChapter(cfg.icon, cfg.name, this._chapterStars(chapter), unlocked, chapter === this._chapter);
            view.bind(() => {
                if (!unlocked) return;
                this.setChapter(chapter);
            });
        }
    }

    setChapter(chapter: number): void {
        this._chapter = chapter;
        this._page = Math.floor((chapter - 1) / Math.max(1, (this.tabsRoot?.children.length ?? 6) - 1));
        this._onChapter?.(chapter);
        this._buildTabs();
        const cfg = CHAPTERS[chapter - 1];
        setLabel(this.indexLabel, '第 ' + chapter + ' 章');
        setLabel(this.starsLabel, this._chapterStars(chapter) + ' 星');
        const reward = this.rewardBtn;
        if (reward) {
            const claimed = storage.wallet().chapterRewards.indexOf(chapter) >= 0;
            reward.setText(claimed ? '已领取章节奖励' : '领 取 章 节 奖 励');
            reward.setInteractable(!claimed);
            reward.onClick = () => {
                if (chapterCleared(this._stars, chapter) < 20) {
                    void UIManager.instance?.toast('通关本章 20 关后可领取奖励');
                    return;
                }
                if (storage.claimChapterReward(chapter, TUNING.economy.chapterClearCoins)) {
                    void UIManager.instance?.toast('获得 ' + TUNING.economy.chapterClearCoins + ' 金币');
                    reward.setText('已领取章节奖励');
                    reward.setInteractable(false);
                }
            };
        }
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

        for (const level of list) {
            const node = instantiate(prefab);
            node.setParent(this.levelGrid);
            const i = level.slot - 1;
            node.setPosition((i % 4 - 1.5) * 169, (2 - Math.floor(i / 4)) * 134, 0);
            const view = node.getComponent(LevelNodeView);
            if (!view) continue;
            view.onOpen();
            const unlocked = this._chapterUnlocked(chapter) && (level.id <= this._unlocked ||
                this._stars[level.id] > 0 || this._prevCleared(chapter, level.slot));
            const label = { cells: '消除', score: '得分', dual: '双目标' }[level.goalType];
            view.setLevel(level.id, label, this._stars[level.id] ?? 0, unlocked);

            view.bind(() => {
                if (!unlocked) return;
                this._onSelect?.(level.id);
            });
            this._nodes.push(view);
        }
    }

    private _showProgress(ratio: number): void {
        const fill = this.progressFill;
        if (!fill) return;
        Tween.stopAllByTarget(fill);
        fill.type = Sprite.Type.FILLED;
        fill.fillType = Sprite.FillType.HORIZONTAL;
        fill.fillStart = 0;
        fill.fillRange = 0;
        if (ratio <= 0) return;
        tween(fill).to(0.46, { fillRange: ratio }, {
            easing: 'cubicOut',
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
