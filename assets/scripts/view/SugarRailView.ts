/** 糖能轨：填充条 + 糖爆按钮 + 天赋点 + 撤销按钮。 */
import { _decorator, Color, Label, Node, Sprite, Tween, UITransform, Vec3, tween } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { setActive, setLabel } from './ViewUtils';

const { ccclass, property } = _decorator;

@ccclass('SugarRailView')
export class SugarRailView extends UIView {
    @property(Sprite) track: Sprite | null = null;
    @property(Sprite) fill: Sprite | null = null;
    @property(Label) percentLabel: Label | null = null;
    @property(UIButton) burstBtn: UIButton | null = null;
    @property(UIButton) undoBtn: UIButton | null = null;
    @property(UIButton) hintBtn: UIButton | null = null;
    @property(Node) talentDots: Node | null = null;
    @property(Node) readyRing: Node | null = null;
    @property(Node) energyHead: Node | null = null;

    private _sugarEnabled = true;
    private _ready: boolean | null = null;
    private _ratio = -1;

    onOpen(): void {
        this.assertRefs([
            ['fill', this.fill],
            ['burstBtn', this.burstBtn],
        ]);
        this.setValue(0);
        this.setTalentCount(0);
    }

    setValue(value: number, max = 100): void {
        const ratio = Math.max(0, Math.min(1, value / max));
        const fill = this.fill;
        if (fill && this._ratio !== ratio) {
            const charging = this._ratio >= 0 && ratio > this._ratio && fill.node.activeInHierarchy;
            this._ratio = ratio;
            fill.type = Sprite.Type.FILLED;
            fill.fillType = Sprite.FillType.VERTICAL;
            fill.fillStart = 0;
            Tween.stopAllByTarget(fill);
            const height = fill.node.getComponent(UITransform)?.height ?? 0;
            const head = this.energyHead;
            const moveHead = () => {
                if (!head) return;
                head.setPosition(0, height * (fill.fillRange - 0.5), 0);
            };
            if (head) head.active = ratio > 0;
            if (charging) {
                tween(fill).to(0.31, { fillRange: ratio }, { easing: 'cubicOut', onUpdate: moveHead }).start();
            } else {
                fill.fillRange = ratio;
                moveHead();
            }
        }
        setLabel(this.percentLabel, `${Math.round(value)}`);
        const ready = ratio >= 1;
        if (ready !== this._ready) this.setBurstReady(ready);
    }

    onDisable(): void {
        if (this.fill) Tween.stopAllByTarget(this.fill);
        this._ratio = -1;
    }

    setBurstReady(ready: boolean): void {
        this._ready = ready;
        this.burstBtn?.setInteractable(ready && this._sugarEnabled);
        if (!this._sugarEnabled && this.burstBtn?.bg) this.burstBtn.bg.color = Color.WHITE;
        const ring = this.readyRing;
        if (!ring) return;
        Tween.stopAllByTarget(ring);
        ring.active = ready;
        if (!ready) return;
        ring.setScale(0.82, 0.82, 1);
        tween(ring).repeatForever(tween<Node>()
            .to(0.65, { scale: new Vec3(1.12, 1.12, 1) }, { easing: 'sineInOut' })
            .to(0.65, { scale: new Vec3(0.82, 0.82, 1) }, { easing: 'sineInOut' })
        ).start();
    }

    setTalentCount(count: number): void {
        if (!this.talentDots) return;
        const dots = this.talentDots.children;
        for (let i = 0; i < dots.length; i++) dots[i].active = i < count;
    }

    setUndoEnabled(enabled: boolean, count = 0): void {
        setActive(this.undoBtn?.node ?? null, count > 0);
        this.undoBtn?.setText('撤销 ×' + count);
        this.undoBtn?.setInteractable(enabled && count > 0);
    }

    bind(onBurst: () => void, onUndo: () => void, onHint?: () => void): void {
        if (this.burstBtn) this.burstBtn.onClick = onBurst;
        if (this.undoBtn) this.undoBtn.onClick = onUndo;
        if (this.hintBtn && onHint) this.hintBtn.onClick = onHint;
    }

    setSugarVisible(enabled: boolean, hint: boolean): void {
        this._sugarEnabled = enabled;
        this.node.active = enabled || hint;
        for (const part of [this.track, this.fill, this.percentLabel, this.burstBtn]) {
            if (part) part.node.active = enabled;
        }
        this.setBurstReady(false);
        setActive(this.talentDots, enabled);
        this.setHintVisible(hint);
    }

    /** 残局提示按钮：只有残局局内可见 */
    setHintPrice(price: number): void {
        const label = this.hintBtn?.node.getChildByName('HintPrice')?.getComponent(Label);
        if (label) label.string = price ? price + ' 金币' : '免费';
    }

    setHintVisible(visible: boolean): void {
        if (this.hintBtn) this.hintBtn.node.active = visible;
    }
}
