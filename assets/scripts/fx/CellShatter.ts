import { Color, instantiate, Node, Sprite, SpriteFrame, Tween, UIOpacity, tween } from 'cc';

interface ShardSet {
    node: Node;
    faces: Sprite[];
    glints: Sprite[];
    opacity: UIOpacity;
}

/** The three radial slices tile the actual block frame, including its highlight and rim. */
export class CellShatter {
    private readonly slots: ShardSet[] = [];
    private cursor = 0;
    static readonly capacity = 36;

    constructor(private readonly template: Node) {}

    play(frame: SpriteFrame, x: number, y: number, cell: number, delayMs: number, bias: number, seed: number, highlight: Color): void {
        const index = this.cursor++ % CellShatter.capacity;
        let slot = this.slots[index];
        if (!slot) {
            const node = instantiate(this.template);
            node.setParent(this.template.parent);
            const sprites = node.children.map(child => child.getComponent(Sprite)!);
            slot = {
                node,
                faces: sprites.filter(sprite => sprite.node.name.startsWith('Cut')),
                glints: sprites.filter(sprite => sprite.node.name.startsWith('Glint')),
                opacity: node.getComponent(UIOpacity)!,
            };
            this.slots[index] = slot;
        }
        const { node, faces, glints, opacity } = slot;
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
                x: Math.cos(angle) * (55 + 9 * i) + bias * 24,
                y: 34 + Math.sin(angle) * 47 + (seed % 3) * 5,
                spin: (i === 1 ? -1 : 1) * (75 + (seed % 9) * 13),
            };
        });
        glints.forEach(glint => {
            glint.color = highlight;
            glint.node.setScale(0, 0, 1);
        });
        tween(node).delay(delayMs / 1000).update(0.36, (_, t) => {
            const release = 1 - (1 - t) ** 2;
            const size = 1 - 0.80 * t;
            for (let i = 0; i < faces.length; i++) {
                const flight = flights[i];
                const shard = faces[i].node;
                shard.setPosition(flight.x * release, flight.y * release - 61 * t * t, 0);
                shard.angle = flight.spin * t;
                shard.setScale(size * (0.38 + 0.62 * Math.abs(Math.cos(t * 5.5 + i * t))), size, 1);
            }
            for (let i = 0; i < glints.length; i++) {
                const glint = glints[i].node;
                const flight = flights[i];
                const flicker = Math.max(0, 1 - Math.abs(t - (0.20 + i * 0.08)) * 2.65);
                glint.setPosition(flight.x * release * 0.96, flight.y * release * 0.8 + 8, 0);
                glint.setScale(flicker, flicker, 1);
            }
            opacity.opacity = 255 * Math.min(1, (1 - t) * 2.5);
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
