/** 飘分：8 个 Prefab Label 循环复用，运行时零节点创建。 */
import { _decorator, Color, Label, Node, Tween, UIOpacity, UITransform, Vec2, Vec3, tween } from 'cc';
import { UIView } from '../ui/UIView';
import { TUNING } from '../config/GameTuning';

const { ccclass, property } = _decorator;

interface Slot {
    node: Node;
    label: Label | null;
    opacity: UIOpacity | null;
    busy: boolean;
}

@ccclass('FloatTextView')
export class FloatTextView extends UIView {
    @property(Node) slotRoot: Node | null = null;

    private _slots: Slot[] = [];
    private _index = 0;

    onOpen(): void {
        this.clear();
        this._slots = [];
        if (!this.slotRoot) return;
        for (let i = 0; i < this.slotRoot.children.length; i++) {
            const node = this.slotRoot.children[i];
            node.active = false;
            this._slots.push({
                node,
                label: node.getComponent(Label),
                opacity: node.getComponent(UIOpacity) ?? node.addComponent(UIOpacity),
                busy: false,
            });
        }
    }

    spawn(text: string, pos: Vec3, color: Color, tier = 0): void {
        if (this._slots.length === 0) return;
        let slot = this._slots.find((s) => !s.busy);
        if (!slot) {
            slot = this._slots[this._index % this._slots.length];
            this._index++;
        }
        if (!slot) return;

        Tween.stopAllByTarget(slot.node);
        if (slot.opacity) Tween.stopAllByTarget(slot.opacity);
        slot.busy = true;
        slot.node.active = true;
        const size = 44 + tier * 9;
        const bounds = this.node.getComponent(UITransform)!;
        const margin = Math.min(bounds.width / 2, text.length * size * 0.42 + 12);
        const x = Math.max(-bounds.width / 2 + margin, Math.min(bounds.width / 2 - margin, pos.x));
        const rise = TUNING.fx.floatRisePx + tier * 6;
        let y = Math.min(pos.y + size * 0.72, bounds.height / 2 - size - rise);
        if (this._slots.some(s => s !== slot && s.busy && Math.abs(s.node.position.x - x) < margin &&
            Math.abs(s.node.position.y - y) < size)) y -= size;
        y = Math.max(-bounds.height / 2 + size / 2, y);
        slot.node.setPosition(x, y, 0);
        if (slot.label) {
            slot.label.string = text;
            slot.label.color = color;
            slot.label.fontSize = size;
            slot.label.isItalic = tier >= 2;
            slot.label.outlineWidth = tier >= 2 ? 7 : 4;
            slot.label.shadowOffset = new Vec2(2, tier >= 2 ? -5 : -3);
            slot.label.lineHeight = Math.ceil(size * 1.25);
        }
        slot.node.setScale(0.54, 0.72, 1);
        slot.node.angle = -7;
        if (slot.opacity) slot.opacity.opacity = 255;

        tween(slot.node)
            .to(0.11, { scale: new Vec3(1.22, 1.15, 1), angle: 3 }, { easing: 'quadOut' })
            .to(0.14, { scale: Vec3.ONE, angle: 0 }, { easing: 'sineOut' }).start();
        tween(slot.node)
            .by(TUNING.fx.popDurationMs / 1000, { position: new Vec3(0, rise, 0) }, { easing: 'quadOut' })
            .start();
        if (slot.opacity) {
            tween(slot.opacity)
                .delay(0.39)
                .to(TUNING.fx.popDurationMs / 1000 - 0.39, { opacity: 0 })
                .call(() => {
                    slot!.node.active = false;
                    slot!.busy = false;
                })
                .start();
        }
    }

    clear(): void {
        for (const slot of this._slots) {
            Tween.stopAllByTarget(slot.node);
            if (slot.opacity) Tween.stopAllByTarget(slot.opacity);
            slot.node.active = false;
            slot.busy = false;
        }
    }
}
