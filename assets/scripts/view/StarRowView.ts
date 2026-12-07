/** 星级行：3 个 Sprite，逐颗弹入。 */
import { _decorator, isValid, Sprite, Tween, Vec3, tween } from 'cc';
import { UIView } from '../ui/UIView';
import { assets } from '../service/AssetService';
import { ART } from '../config/AssetKeys';
import { TUNING } from '../config/GameTuning';
import { RibbonFlight } from './RibbonFlight';

const { ccclass, property } = _decorator;

@ccclass('StarRowView')
export class StarRowView extends UIView {
    @property(Sprite) star1: Sprite | null = null;
    @property(Sprite) star2: Sprite | null = null;
    @property(Sprite) star3: Sprite | null = null;

    private _frames: { filled: unknown; empty: unknown } = { filled: null, empty: null };

    onOpen(): void {
        this.assertRefs([
            ['star1', this.star1],
            ['star2', this.star2],
            ['star3', this.star3],
        ]);
        this._loadFrames();
    }

    /** 作为子节点嵌在 Dialog 里时 UIManager 不会调 onOpen，这里兜底加载星星图 */
    onLoad(): void {
        this._loadFrames();
    }

    private _loading = false;

    private _loadFrames(): void {
        if (this._loading || (this._frames.filled && this._frames.empty)) return;
        this._loading = true;
        const cachedFilled = assets.getFrame(ART.icon('star_filled'));
        const cachedEmpty = assets.getFrame(ART.icon('star_empty'));
        if (cachedFilled) this._frames.filled = cachedFilled;
        if (cachedEmpty) this._frames.empty = cachedEmpty;
        void Promise.all([
            assets.loadSpriteFrame(ART.icon('star_filled')),
            assets.loadSpriteFrame(ART.icon('star_empty')),
        ]).then(([filled, empty]) => {
            if (!isValid(this, true)) return;
            this._frames.filled = filled ?? this._frames.filled;
            this._frames.empty = empty ?? this._frames.empty;
            this._loading = false;
            this.redraw();
        });
    }

    private _stars(): Array<Sprite | null> {
        return [this.star1, this.star2, this.star3];
    }

    setStars(count: number): void {
        this._loadFrames();
        this._count = Math.max(0, Math.min(3, count));
        this.redraw();
        this._stars().forEach((sprite, i) => {
            if (!sprite) return;
            const node = sprite.node;
            Tween.stopAllByTarget(node);
            const trail = RibbonFlight.at(this.node, 'AwardRibbon' + (i + 1));
            if (i >= this._count) {
                trail?.stop();
                node.angle = 0;
                node.setScale(1, 1, 1);
                return;
            }
            node.setScale(0.04, 0.04, 1);
            node.angle = (i - 1) * 58 - 22;
            const delay = i * TUNING.feedback.starPopMs / 1000;
            trail?.play(node.position.x + (i - 1) * 105, 104 + (i % 2) * 18, node.position.x, node.position.y, (i - 1) * 26 + 12, delay);
            tween(node).delay(0.32 + delay)
                .to(0.23, { angle: 8, scale: new Vec3(1.29, 1.29, 1) }, { easing: 'cubicOut' })
                .to(0.17, { angle: 0, scale: Vec3.ONE }, { easing: 'sineInOut' }).start();
        });
    }

    private _count = 0;

    private redraw(): void {
        const list = this._stars();
        list.forEach((sprite, i) => {
            if (!sprite) return;
            const frame = i < this._count ? this._frames.filled : this._frames.empty;
            if (frame) sprite.spriteFrame = frame as never;
            const halo = sprite.node.getChildByName('AwardHalo');
            if (halo) halo.active = i < this._count;
        });
    }
}
