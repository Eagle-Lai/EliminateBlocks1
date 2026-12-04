import { _decorator, Component, Vec3 } from 'cc';

const { ccclass, property } = _decorator;
const TURN = Math.PI * 2;

@ccclass('FestivalParade')
export class FestivalParade extends Component {
    /** 0 热气球，1 风车，2 蝴蝶，3 庆典彩屑。固定子节点在 Prefab 中编排。 */
    @property motion = 0;
    private origins: Vec3[] = [];
    private elapsed = 0;
    private gust = 0;
    private breeze = 0;

    onEnable(): void {
        this.origins = this.node.children.map(child => child.position.clone());
        this.elapsed = this.breeze = 0;
        this.gust = 0.45;
        this.update(0);
    }

    cheer(): void { this.gust = 1; }

    update(dt: number): void {
        this.elapsed += dt;
        this.gust = Math.max(0, this.gust - dt * 1.1);
        this.breeze += dt * (1 + this.gust * 3);
        this.node.children.forEach((child, i) => {
            const o = this.origins[i];
            const phase = i * 2.4;
            const t = this.elapsed;
            if (this.motion === 0) {
                const swing = Math.sin(t * 0.8 + phase);
                child.setPosition(o.x + 23 * swing, o.y + 16 * Math.sin(t * 1.24 + phase) + 14 * this.gust, 0);
                child.angle = swing * 9;
            } else if (this.motion === 1) {
                child.angle = (phase * 60 - this.breeze * (78 + 13 * i)) % 360;
            } else if (this.motion === 2) {
                const flight = this.breeze * 1.25 + phase;
                child.setPosition(o.x + 35 * Math.sin(flight), o.y + 16 * Math.sin(2 * flight), 0);
                child.angle = 18 * Math.sin(flight + 0.7);
                child.setScale(0.38 + 0.62 * Math.abs(Math.cos(t * 7.8 + phase)), 1, 1);
            } else {
                const fall = (t * (0.33 + (i % 3) * 0.035) + i * 0.177) % 1;
                const size = Math.min(1, fall * 10, (1 - fall) * 9);
                child.setPosition(o.x + 27 * Math.sin(fall * TURN + phase), o.y - 286 * fall, 0);
                child.angle = phase * 45 + fall * 290;
                child.setScale(size, size, 1);
            }
        });
    }

    onDisable(): void {
        this.node.children.forEach((child, i) => {
            if (this.origins[i]) child.setPosition(this.origins[i]);
            child.angle = 0;
            child.setScale(1, 1, 1);
        });
    }
}
