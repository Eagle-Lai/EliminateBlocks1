import { instantiate, Node, Sprite, SpriteFrame, Tween, UIOpacity, tween } from 'cc';

interface ShardSet {
    node: Node;
    faces: Sprite[];
    opacity: UIOpacity;
}

/** The three radial slices tile the actual block frame, including its highlight and rim. */
export class CellShatter {
    private readonly slots: ShardSet[] = [];
    private cursor = 0;
    static readonly capacity = 36;

    constructor(private readonly template: Node) {}

    play(frame: SpriteFrame, x: number, y: number, cell: number, delayMs: number, bias: number, seed: number): void {
        const index = this.cursor++ % CellShatter.capacity;
        let slot = this.slots[index];
        if (!slot) {
            const node = instantiate(this.template);
            node.setParent(this.template.parent);
            slot = { node, faces: node.children.map(child => child.getComponent(Sprite)!), opacity: node.getComponent(UIOpacity)! };
            this.slots[index] = slot;
        }
        const { node, faces, opacity } = slot;
        Tween.stopAllByTarget(node);
        node.active = true;
        node.setPosition(x, y, 0);
        node.setScale(cell / 96, cell / 96, 1);
        opacity.opacity = 0;
        const phase = (seed * 0.381966) % 1;
        const cuts = [0, 0.38, 0.71, 1];
        const flights = faces.map((face, i) => {
            face.spriteFrame = frame;
            face.fillStart = (phase + cuts[i]) % 1;
            face.fillRange = cuts[i + 1] - cuts[i];
            face.node.setPosition(0, 0, 0);
            face.node.setScale(1, 1, 1);
            face.node.angle = 0;
            const angle = Math.PI * 2 * (face.fillStart + face.fillRange / 2);
            return {
                x: Math.cos(angle) * (90 + 12 * i) + bias * 59,
                y: 85 + Math.sin(angle) * 77 + (seed % 3) * 9,
                spin: (i === 1 ? -1 : 1) * (75 + (seed % 9) * 13),
            };
        });
        tween(node).delay(delayMs / 1000).update(0.49, (_, t) => {
            const release = 1 - (1 - t) ** 2;
            const size = 1 - 0.74 * t;
            for (let i = 0; i < faces.length; i++) {
                const f = flights[i], shard = faces[i].node;
                shard.setPosition(f.x * release, f.y * release - 101 * t * t, 0);
                shard.angle = f.spin * t;
                shard.setScale(size * (0.45 + 0.55 * Math.abs(Math.cos(t * 3.5 + i * t))), size, 1);
            }
            opacity.opacity = 255 * Math.min(1, (1 - t) * 3);
        }).call(() => { node.active = false; }).start();
    }

    clear(): void {
        for (const { node } of this.slots) {
            Tween.stopAllByTarget(node);
            node.active = false;
        }
        this.cursor = 0;
    }
}
