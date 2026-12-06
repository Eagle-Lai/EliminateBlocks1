/**
 * 局内总装：Prefab 里已经放好 Bg / BoardHost / HUD / Pad / SugarRail / ShadowBar /
 * BannerLayer / FloatLayer / FxLayer；代码只把布局数值应用到 BoardHost。
 */
import { _decorator, Color, Node, Sprite, Tween, UIOpacity, UITransform, Vec3, Widget, tween } from 'cc';
import { UIView } from '../ui/UIView';
import { storage, StorageKey } from '../service/StorageService';
import { THEME } from '../config/ThemeConfig';
import { PhoenixFlight } from '../fx/PhoenixFlight';
import { BoardView } from './BoardView';
import { PieceView } from './PieceView';
import { HudView } from './HudView';
import { PadView } from './PadView';
import { SugarRailView } from './SugarRailView';
import { ShadowBarView } from './ShadowBarView';
import { BannerView } from './BannerView';
import { FloatTextView } from './FloatTextView';
import { MutationBadgeView } from './MutationBadgeView';
import { TUNING } from '../config/GameTuning';
import type { LayoutInfo } from '../ui/LayoutAdapter';

const { ccclass, property } = _decorator;

@ccclass('GameScreenView')
export class GameScreenView extends UIView {
    @property(Sprite) bg: Sprite | null = null;
    @property(Node) boardHost: Node | null = null;
    @property(BoardView) board: BoardView | null = null;
    @property(PieceView) piece: PieceView | null = null;
    @property(HudView) hud: HudView | null = null;
    @property(PadView) pad: PadView | null = null;
    @property(SugarRailView) sugarRail: SugarRailView | null = null;
    @property(ShadowBarView) shadowBar: ShadowBarView | null = null;
    @property(BannerView) banner: BannerView | null = null;
    @property(FloatTextView) floats: FloatTextView | null = null;
    @property(MutationBadgeView) mutationBadge: MutationBadgeView | null = null;
    @property(Node) tutorialHost: Node | null = null;
    @property(Node) fxLayer: Node | null = null;
    @property(Node) flyingStars: Node | null = null;
    @property(Node) hudHost: Node | null = null;
    @property(Node) padHost: Node | null = null;
    @property(Node) arenaVortex: Node | null = null;
    @property(UIOpacity) pavilionLight: UIOpacity | null = null;
    @property(Sprite) arenaPulse: Sprite | null = null;
    @property(Sprite) impactRays: Sprite | null = null;
    @property(PhoenixFlight) phoenix: PhoenixFlight | null = null;

    onOpen(): void {
        this.assertRefs([
            ['boardHost', this.boardHost],
            ['board', this.board],
            ['piece', this.piece],
            ['hud', this.hud],
            ['tutorialHost', this.tutorialHost],
            ['pad', this.pad],
            ['sugarRail', this.sugarRail],
            ['banner', this.banner],
            ['floats', this.floats],
        ]);
        const low = storage.getBool(StorageKey.LowMotion);
        if (this.pavilionLight) this.pavilionLight.node.active = !low;
        if (this.arenaVortex) this.arenaVortex.active = !low;
        this.clearScoreStars();
        if (this.banner) this.banner.onOpen();
        if (this.floats) this.floats.onOpen();
    }

    private _hudTop: number | null = null;
    private _padBottom: number | null = null;

    /** 从实际消除点划弧飞向分数。复用三颗星，连续结算时接续最新的轨迹。 */
    flyScoreStars(anchor: Vec3, count: number, color: Color, finisher = false): void {
        if (storage.getBool(StorageKey.LowMotion)) return;
        this.flashArena(count, color);
        if (finisher && this.board) this.phoenix?.play(anchor, this.board.boardW, this.board.boardH);
        const layer = this.flyingStars?.getComponent(UITransform);
        const board = this.boardHost?.getComponent(UITransform);
        const score = this.hud?.scoreLabel?.node.activeInHierarchy
            ? this.hud.scoreLabel.node : this.hud?.goalValueLabel?.node;
        if (!layer || !board || !score) return;
        const start = layer.convertToNodeSpaceAR(board.convertToWorldSpaceAR(anchor));
        const end = layer.convertToNodeSpaceAR(score.worldPosition);
        layer.node.children.forEach((star, i) => {
            Tween.stopAllByTarget(star);
            star.active = i < count;
            if (!star.active) return;
            const sprite = star.getComponent(Sprite);
            if (sprite) sprite.color = i === 1 ? THEME.textOnDark : color;
            const controlX = (start.x + end.x) / 2 + (i - 1) * 126;
            const controlY = Math.min(start.y, end.y) + 40 + i * 49;
            star.setPosition(start);
            star.setScale(0, 0, 1);
            tween(star).delay(i * 0.055).update(0.57, (_, ratio) => {
                const u = ratio * ratio;
                const v = 1 - u;
                star.setPosition(
                    v * v * start.x + 2 * v * u * controlX + u * u * end.x,
                    v * v * start.y + 2 * v * u * controlY + u * u * end.y, 0,
                );
                const dx = v * (controlX - start.x) + u * (end.x - controlX);
                const dy = v * (controlY - start.y) + u * (end.y - controlY);
                star.angle = Math.atan2(dy, dx) * 180 / Math.PI - 90;
                const scale = Math.min(1, ratio * 9) * (1 - 0.45 * u);
                star.setScale(scale, scale, 1);
            }).call(() => { star.active = false; }).start();
        });
    }

    clearScoreStars(): void {
        const sunlight = this.pavilionLight;
        if (sunlight) {
            Tween.stopAllByTarget(sunlight);
            sunlight.opacity = 193;
        }
        this.phoenix?.clear();
        if (this.impactRays) {
            Tween.stopAllByTarget(this.impactRays.node);
            this.impactRays.node.active = false;
        }
        if (this.arenaPulse) {
            Tween.stopAllByTarget(this.arenaPulse.node);
            this.arenaPulse.node.active = false;
        }
        this.flyingStars?.children.forEach(star => {
            Tween.stopAllByTarget(star);
            star.active = false;
        });
    }

    onDisable(): void { this.clearScoreStars(); }

    /** 沿棋盘外缘扩散，文字和格区由更靠前的层覆盖。 */
    flashArena(count: number, color: Color): void {
        if (storage.getBool(StorageKey.LowMotion)) return;
        const sunlight = this.pavilionLight;
        if (sunlight && count >= 2) {
            Tween.stopAllByTarget(sunlight);
            sunlight.opacity = 252;
            tween(sunlight).to(0.47, { opacity: 193 }, { easing: 'sineOut' }).start();
        }
        const rays = this.impactRays;
        if (rays && count >= 3) {
            const ink = color.clone();
            const rim = rays.node;
            Tween.stopAllByTarget(rim);
            rim.active = true;
            ink.a = 0;
            rays.color = ink;
            tween(rim).update(0.52, (_, t) => {
                const zoom = 0.99 + 0.19 * t * t;
                rim.setScale(zoom, zoom, 1);
                ink.a = Math.round(220 * Math.min(1, t * 11) * (1 - t) ** 1.35);
                rays.color = ink;
            }).call(() => { rim.active = false; }).start();
        }
        const pulse = this.arenaPulse;
        if (!pulse) return;
        const node = pulse.node;
        Tween.stopAllByTarget(node);
        node.active = true;
        const tint = color.clone();
        const strength = count >= 3 ? 255 : 194;
        tint.a = 0;
        pulse.color = tint;
        node.setScale(0.94, 0.94, 1);
        tween(node).update(0.63, (_, t) => {
            const spread = 0.94 + 0.21 * (1 - (1 - t) ** 2);
            node.setScale(spread, spread, 1);
            tint.a = Math.round(strength * Math.min(t * 9, 1) * (1 - t) ** 1.4);
            pulse.color = tint;
        }).call(() => { node.active = false; }).start();
    }

    /** 安全区：HUD 顶对齐、Pad 底对齐的 Widget 叠加刘海/Home 条高度（只改 Widget 偏移） */
    private _applySafeArea(layout: LayoutInfo): void {
        const hudWidget = this.hud?.node.getComponent(Widget) ?? null;
        if (hudWidget) {
            if (this._hudTop === null) this._hudTop = hudWidget.top;
            hudWidget.top = this._hudTop + layout.safeTop + layout.outerGap;
            hudWidget.updateAlignment();
        }
        const padWidget = this.pad?.node.getComponent(Widget) ?? null;
        if (padWidget) {
            if (this._padBottom === null) this._padBottom = padWidget.bottom;
            padWidget.bottom = this._padBottom + layout.safeBottom + layout.outerGap;
            padWidget.updateAlignment();
        }
    }

    /** 设置棋盘与右轨的位置/尺寸；HUD/Pad 的位置由 Prefab 的 Widget 决定（叠加安全区） */
    applyLayout(layout: LayoutInfo): void {
        this._applySafeArea(layout);
        this.bg?.node.getComponent(UITransform)?.setContentSize(layout.width, layout.height);
        this.pavilionLight?.node.setScale(layout.width / 750, layout.height / 1334, 1);
        this.hud?.setTitleOffset(layout.titleOffset);
        if (this.boardHost) {
            const ut = this.boardHost.getComponent(UITransform);
            if (ut) ut.setContentSize(layout.boardW, layout.boardH);
            this.boardHost.setPosition(layout.boardCenterX, layout.boardCenterY, 0);
        }
        this.fxLayer?.setPosition(layout.boardCenterX, layout.boardCenterY, 0);
        this.phoenix?.node.setPosition(layout.boardCenterX, layout.boardCenterY, 0);
        if (this.banner) this.banner.impactY = layout.boardCenterY + layout.boardH * 0.33 - this.banner.node.position.y;
        this.impactRays?.node.getComponent(UITransform)?.setContentSize(layout.boardW, layout.boardH);
        this.floats?.node.setPosition(layout.boardCenterX, layout.boardCenterY, 0);
        this.floats?.node.getComponent(UITransform)?.setContentSize(layout.boardW, layout.boardH);
        for (const light of [this.arenaVortex, this.arenaPulse?.node]) {
            light?.setPosition(layout.boardCenterX, layout.boardCenterY, 0);
            light?.getComponent(UITransform)?.setContentSize(layout.boardW + 265, layout.boardH + 330);
        }
        if (this.sugarRail) {
            const ut = this.sugarRail.node.getComponent(UITransform);
            if (ut) ut.setContentSize(this.sugarRail.node.getComponent(UITransform)?.width ?? 56, layout.boardH);
            this.sugarRail.node.setPosition(
                layout.boardCenterX + layout.boardW / 2 + TUNING.ui.railGap,
                layout.boardCenterY,
                0,
            );
        }
        if (this.shadowBar) {
            this.shadowBar.node.setPosition(layout.boardCenterX, layout.boardCenterY + layout.boardH / 2 + TUNING.ui.shadowGap, 0);
        }
    }

    setBackground(frame: unknown): void {
        if (this.bg) this.bg.spriteFrame = frame as never;
    }
}
