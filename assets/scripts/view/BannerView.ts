/** 横幅：同色 xN / 连锁 xN / 整行 / LEVEL UP（排队，最多 3 条）。 */
import { _decorator, Label, Node, Sprite, Tween, UIOpacity, Vec3, tween } from 'cc';
import { UIView } from '../ui/UIView';
import { setLabel } from './ViewUtils';
import { playClip } from '../utils/Anim';
import { TUNING } from '../config/GameTuning';
import { THEME } from '../config/ThemeConfig';

const { ccclass, property } = _decorator;

export type BannerKind = 'combo' | 'chain' | 'row' | 'level';

@ccclass('BannerView')
export class BannerView extends UIView {
    impactY = 0;
    @property(Node) panel: Node | null = null;
    @property(Label) label: Label | null = null;
    @property(Sprite) bg: Sprite | null = null;
    @property(Node) impactPlate: Node | null = null;

    private _queue: Array<{ text: string; kind: BannerKind; impact?: boolean }> = [];
    private _playing = false;
    private _impact = false;

    onOpen(): void {
        this.node.active = false;
    }

    show(text: string, kind: BannerKind = 'combo'): void {
        this._queue.push({ text, kind });
        if (this._queue.length > 3) this._queue.shift();
        if (!this._playing) this._next();
    }

    showImpact(text: string, kind: BannerKind): void {
        // A new award belongs to the current strike. Keep queued level notices for afterwards.
        this._queue = this._queue.filter(item => !item.impact);
        this._queue.unshift({ text, kind, impact: true });
        if (this._impact) this._stopPanel();
        if (!this._playing || this._impact) this._next();
    }

    private _next(): void {
        const item = this._queue.shift();
        this._impact = !!item?.impact;
        if (!item) {
            this._playing = false;
            this.node.active = false;
            return;
        }
        this._playing = true;
        this.node.active = true;
        setLabel(this.label, item.text);
        if (this.impactPlate) this.impactPlate.active = this._impact;
        if (this.label) {
            this.label.fontSize = this._impact ? 48 : 26;
            this.label.lineHeight = this._impact ? 61 : 33;
            this.label.isItalic = this._impact;
            this.label.color = this._impact && item.kind !== 'row' ? THEME.clearGold : THEME.bannerText;
            this.label.outlineWidth = this._impact ? 6 : 3;
        }
        if (this.bg) {
            this.bg.enabled = !this._impact;
            this.bg.color =
                item.kind === 'level'
                    ? THEME.bannerLevel
                    : item.kind === 'row'
                      ? THEME.bannerRow
                      : THEME.bannerCombo;
        }
        if (!this.panel) { this.clear(); return; }

        const op = this.panel.getComponent(UIOpacity) || this.panel.addComponent(UIOpacity);
        const panel = this.panel;
        panel.setPosition(0, 0, 0);
        panel.angle = 0;
        if (this._impact) {
            panel.setPosition(-66, this.impactY - 10, 0);
            panel.angle = -4;
            panel.setScale(1.32, 0.58, 1);
            op.opacity = 255;
            tween(panel).to(0.11, { position: new Vec3(0, this.impactY, 0), angle: 4, scale: new Vec3(1.09, 1.13, 1) }, { easing: 'quadOut' })
                .to(0.11, { angle: 2, scale: Vec3.ONE }, { easing: 'sineOut' })
                .delay(0.36).by(0.19, { position: new Vec3(42, 12, 0) }, { easing: 'quadIn' }).start();
            tween(op).delay(0.58).to(0.19, { opacity: 0 }).call(() => this._next()).start();
            return;
        }
        op.opacity = 0;
        this.panel.setScale(0.9, 0.9, 1);
        tween(op).to(0.14, { opacity: 255 }).start();
        playClip(this.panel, 'banner-in', () => {
            this.panel!.setScale(0.9, 0.9, 1);
            tween(this.panel!).to(0.18, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
        });

        tween(op).delay(TUNING.feedback.bannerMs / 1000).to(0.18, { opacity: 0 })
            .call(() => this._next()).start();
    }

    private _stopPanel(): void {
        const op = this.panel?.getComponent(UIOpacity);
        if (op) Tween.stopAllByTarget(op);
        if (this.panel) Tween.stopAllByTarget(this.panel);
    }

    clear(): void {
        this._stopPanel();
        this._impact = false;
        this._queue.length = 0;
        this._playing = false;
        this.node.active = false;
    }
}
