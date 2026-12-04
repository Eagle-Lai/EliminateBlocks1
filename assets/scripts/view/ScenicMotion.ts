import { _decorator, Component, Tween, UITransform, Vec3, tween, view } from 'cc';

const { ccclass, property } = _decorator;

@ccclass('ScenicMotion')
export class ScenicMotion extends Component {
    /** 全屏插画做缓慢推镜，横向装饰从中轴展开。 */
    @property landscape = false;

    onEnable(): void {
        const node = this.node;
        if (this.landscape) {
            this.fitBackdrop();
            view.on('canvas-resize', this.fitBackdrop, this);
            node.setScale(1.075, 1.075, 1);
            tween(node).to(1.35, { scale: new Vec3(1.025, 1.025, 1) }, { easing: 'cubicOut' })
                .repeatForever(tween<typeof node>()
                    .to(8, { scale: new Vec3(1.054, 1.054, 1) }, { easing: 'sineInOut' })
                    .to(8, { scale: new Vec3(1.025, 1.025, 1) }, { easing: 'sineInOut' })).start();
        } else {
            node.setScale(0.025, 0.38, 1);
            tween(node).to(0.48, { scale: Vec3.ONE }, { easing: 'quartOut' }).start();
        }
    }

    onDisable(): void {
        view.off('canvas-resize', this.fitBackdrop, this);
        Tween.stopAllByTarget(this.node);
        this.node.setScale(1, 1, 1);
    }

    private fitBackdrop(): void {
        const visible = view.getVisibleSize();
        const scale = Math.max(visible.width / 750, visible.height / 1334);
        this.getComponent(UITransform)?.setContentSize(750 * scale, 1334 * scale);
    }
}
