import { _decorator, Component, Vec3 } from 'cc';

const { ccclass, property } = _decorator;

/** Animate the printed sign or arrow independently of its button's hit area. */
@ccclass('ParkSignMotion')
export class ParkSignMotion extends Component {
    @property arrow = false;
    @property phase = 0;
    private origin = new Vec3();
    private angle = 0;
    private time = 0;

    onEnable(): void {
        this.origin.set(this.node.position);
        this.angle = this.node.angle;
        this.time = this.phase;
    }

    update(dt: number): void {
        this.time += dt;
        const wave = Math.sin(this.time * 1.85);
        if (this.arrow) {
            this.node.setPosition(this.origin.x + (1 + wave) * 4, this.origin.y, this.origin.z);
        } else {
            this.node.setPosition(this.origin.x, this.origin.y + 3.7 * wave, this.origin.z);
            this.node.angle = this.angle + 1.3 * Math.sin(this.time * 1.48);
        }
    }

    onDisable(): void {
        this.node.setPosition(this.origin);
        this.node.angle = this.angle;
    }
}
