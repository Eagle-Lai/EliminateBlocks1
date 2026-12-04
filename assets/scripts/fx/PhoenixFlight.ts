import { _decorator, Component, Node, Sprite, Tween, UIOpacity, UITransform, Vec2, Vec3, tween } from 'cc';

const { ccclass, property } = _decorator;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** One reusable stage for the highest awards. All coordinates are board-local. */
@ccclass('PhoenixFlight')
export class PhoenixFlight extends Component {
    @property(Node) bird: Node | null = null;
    @property(Node) leftWing: Node | null = null;
    @property(Node) rightWing: Node | null = null;
    @property(Node) halo: Node | null = null;
    @property(Sprite) shade: Sprite | null = null;
    @property([Node]) trails: Node[] = [];

    play(origin: Vec3, width: number, height: number): void {
        const bird = this.bird;
        if (!bird || !this.shade || !this.halo) return;
        Tween.stopAllByTarget(this.node);
        this.node.active = true;
        const shade = this.shade, halo = this.halo;
        shade.node.getComponent(UITransform)!.setContentSize(width, height);
        const shadeColor = shade.color.clone();
        const birdOpacity = bird.getComponent(UIOpacity)!;
        const ringOpacity = halo.getComponent(UIOpacity)!;
        const side = origin.x > width * 0.15 ? -1 : 1;
        const start = new Vec2(), end = new Vec2();
        const segments = this.trails.length / 2;

        // Gather at the hit, bank into the middle, then accelerate into an upper corner.
        const position = (time: number, out: Vec2, lane = 0) => {
            const t = clamp01(time);
            const rise = 1 - (1 - clamp01((t - 0.06) / 0.52)) ** 2;
            const exit = clamp01((t - 0.58) / 0.39) ** 1.7;
            const arc = Math.sin(Math.PI * rise);
            const x = origin.x * (1 - rise) + side * width * (0.20 * arc + 0.41 * exit);
            const y = origin.y * (1 - rise) - height * 0.025 * rise + height * 0.47 * exit;
            out.set(x + lane * width * 0.055 * Math.sin(t * 9), y + lane * height * 0.013 * Math.sin(t * 13));
        };
        const draw = (t: number) => {
            position(t, end);
            const grow = 1 - (1 - clamp01((t - 0.06) / 0.38)) ** 3;
            const depart = clamp01((t - 0.58) / 0.39);
            const scale = width / 300 * grow * (0.80 - 0.74 * depart ** 1.6);
            bird.setPosition(end.x, end.y, 0);
            bird.setScale(scale, scale, 1);
            bird.angle = side * (17 * (1 - grow) + 5 * Math.sin(t * 7) - 20 * depart);
            const beat = Math.sin((t - 0.06) * Math.PI * 4.8);
            if (this.leftWing) {
                this.leftWing.angle = 12 * beat;
                this.leftWing.setScale(1, 0.88 + 0.12 * beat, 1);
            }
            if (this.rightWing) {
                this.rightWing.angle = -14 * beat;
                this.rightWing.setScale(1, 0.85 + 0.15 * beat, 1);
            }
            birdOpacity.opacity = 255 * grow * clamp01((1 - t) / 0.11);
            shadeColor.a = Math.round(150 * grow * (1 - depart));
            shade.color = shadeColor;
            halo.setPosition(end.x, end.y, 0);
            const ring = width / 128 * (0.12 + 0.63 * grow) * (1 - depart);
            halo.setScale(ring, ring * 0.72, 1);
            halo.angle = -22 + 120 * t;
            ringOpacity.opacity = 185 * grow * (1 - depart);

            this.trails.forEach((segment, index) => {
                const i = index % segments;
                const lane = index < segments ? -1 : 1;
                const age = i * 0.024;
                position(t - age, start, lane);
                position(t - age - 0.024, end, lane);
                const dx = end.x - start.x, dy = end.y - start.y;
                segment.setPosition((start.x + end.x) / 2, (start.y + end.y) / 2, 0);
                segment.angle = Math.atan2(dy, dx) * 180 / Math.PI;
                const thickness = width * 0.065 * (1 - i / segments) * grow * clamp01((1 - t) / 0.09);
                segment.setScale(Math.hypot(dx, dy) / 96 * 1.7, thickness / 32, 1);
            });
        };
        draw(0);
        tween(this.node).update(1.16, (_, t) => draw(t)).call(() => this.clear()).start();
    }

    clear(): void {
        Tween.stopAllByTarget(this.node);
        this.node.active = false;
    }
}
