import { _decorator, Component, Material, Node, Sprite, Tween, UITransform, Vec3, Vec4, tween } from 'cc';

const { ccclass, property } = _decorator;

/** 一张透明贴片画出一段飞带和末端花火。起终点均以贴片父节点的本地坐标计。 */
@ccclass('RibbonFlight')
export class RibbonFlight extends Component {
    @property pennants = false;
    private material: Material | null = null;
    private flight = new Vec4();
    private source = new Vec3();
    private destination = new Vec3();

    onEnable(): void {
        if (this.pennants) this.animate(1.38, 0.04);
    }

    static at(parent: Node | null | undefined, name = 'Flight'): RibbonFlight | null {
        return parent?.getChildByName(name)?.getComponent(RibbonFlight) ?? null;
    }

    between(from: Node | null | undefined, to: Node | null | undefined, arc: number): void {
        const space = this.node.parent?.getComponent(UITransform);
        if (!space || !from || !to) return;
        space.convertToNodeSpaceAR(from.worldPosition, this.source);
        space.convertToNodeSpaceAR(to.worldPosition, this.destination);
        this.play(this.source.x, this.source.y, this.destination.x, this.destination.y, arc);
    }

    play(x: number, y: number, endX: number, endY: number, arc: number, delay = 0): void {
        if (!this.node.activeInHierarchy) return;
        const dx = endX - x;
        const dy = endY - y;
        const span = Math.hypot(dx, dy);
        const width = span + 64;
        const height = (Math.abs(arc) + 34) * 2;
        this.node.angle = Math.atan2(dy, dx) * 180 / Math.PI;
        this.node.setPosition((x + endX) / 2, (y + endY) / 2, 0);
        this.getComponent(UITransform)!.setContentSize(width, height);
        this.flight.set(width, height, arc, 0);
        const seconds = 0.54 + Math.min(span, 700) * 0.00057;
        this.animate(seconds, delay);
    }

    private animate(seconds: number, delay: number): void {
        const sprite = this.getComponent(Sprite)!;
        Tween.stopAllByTarget(this);
        sprite.enabled = true;
        this.material ??= sprite.getMaterialInstance(0);
        this.flight.w = 0;
        this.material?.setProperty('flight', this.flight);
        tween(this).delay(delay).update(seconds, (_, ratio) => {
            this.flight.w = ratio;
            this.material?.setProperty('flight', this.flight);
        }).call(() => { sprite.enabled = false; }).start();
    }

    stop(): void {
        Tween.stopAllByTarget(this);
        const sprite = this.getComponent(Sprite);
        if (sprite) sprite.enabled = false;
    }

    onDisable(): void { this.stop(); }
}
