import { _decorator, Component, game, Node, UIOpacity, UITransform } from 'cc';
import { storage, StorageKey } from '../service/StorageService';
import { carnivalTracks, tileLean, tileLift, tilePhase, type Ornament } from './CarnivalTracks';

const { ccclass, property } = _decorator;
const turn = 2 * Math.PI;

/** Each group animates only its own prefab artwork, in the coordinate system of its host. */
@ccclass('CandyAmbience')
export class CandyAmbience extends Component {
    @property motion = 'twinkle';
    @property period = 4;
    @property phase = 0;
    @property stagger = 0.237;
    @property spanX = 12;
    @property spanY = 12;
    @property keepArt = false;
    @property(UIOpacity) contactShadow: UIOpacity | null = null;

    private static front: Node | null = null;
    private static reduced = false;
    private static groups = new Set<CandyAmbience>();
    private ornaments: Ornament[] = [];
    private elapsed = 0;
    private surge = 0;
    private tileAtRest = false;
    hostSize: UITransform | null = null;

    get accentStrength(): number { return this.surge; }
    accent(): void { this.surge = 1; }

    static showPage(node: Node | null): void {
        CandyAmbience.front = node;
        CandyAmbience.applyPreference(storage.getBool(StorageKey.LowMotion));
    }

    static applyPreference(reduced: boolean): void {
        CandyAmbience.reduced = reduced;
        for (const group of CandyAmbience.groups) group.sync();
    }

    onEnable(): void {
        this.hostSize = this.node.parent?.getComponent(UITransform) ?? null;
        this.ornaments = this.node.children.filter(node => node !== this.contactShadow?.node).map(node => {
            const opacity = node.getComponent(UIOpacity);
            return {node, origin: node.position.clone(), scale: node.scale.clone(), angle: node.angle,
                opacity, alpha: opacity?.opacity ?? 255};
        });
        this.elapsed = 0;
        this.surge = 0;
        CandyAmbience.groups.add(this);
        this.sync();
    }

    onDisable(): void {
        CandyAmbience.groups.delete(this);
        this.unschedule(this.advance);
        this.rest(true);
    }

    private sync(): void {
        this.unschedule(this.advance);
        this.tileAtRest = false;
        const front = CandyAmbience.front;
        if (front && this.node.isChildOf(front) && !CandyAmbience.reduced) {
            if (this.motion !== 'tileWave') {
                for (const art of this.ornaments) art.node.active = true;
            }
            this.advance(0);
            this.schedule(this.advance, 1 / 30);
        } else {
            this.rest(this.keepArt);
        }
    }

    private rest(visible: boolean): void {
        if (this.contactShadow) this.contactShadow.opacity = 0;
        for (const {node, origin, scale, angle, opacity, alpha} of this.ornaments) {
            node.setPosition(origin);
            node.angle = angle;
            if (this.motion === 'tileWave') continue;
            node.setScale(scale);
            if (opacity) opacity.opacity = alpha;
            node.active = visible;
        }
    }

    private advance(dt: number): void {
        this.surge = Math.max(0, this.surge - dt / 1.7);
        // A chapter change rebuilds its buttons while the highlight layer stays mounted.
        if (this.motion === 'tileWave' || this.motion === 'cardWave') {
            this.elapsed = game.frameStartTime / 1000;
        } else {
            this.elapsed += Math.min(dt, 0.12);
        }
        if (this.motion === 'tileWave') {
            this.liftTile();
            return;
        }
        const track = carnivalTracks[this.motion];
        for (let i = 0; i < this.ornaments.length; i++) {
            const { node, origin, scale, angle } = this.ornaments[i];
            const t = (this.elapsed / this.period + this.phase + i * this.stagger) % 1;
            if (track) {
                track(this.ornaments[i], t, i, this);
                continue;
            }
            const a = turn * t;
            const wave = Math.sin(a);
            const fade = Math.min(1, t * 8, (1 - t) * 8);
            let x = 0, y = 0, sx = 1, sy = 1, rotation = 0;
            switch (this.motion) {
                case 'wheel':
                    rotation = -360 * t;
                    break;
                case 'float':
                    x = this.spanX * wave;
                    y = this.spanY * Math.sin(2 * a + i);
                    rotation = 18 * wave;
                    break;
                case 'flag': {
                    const breeze = Math.sin(turn * this.elapsed / this.period - origin.x / 92);
                    rotation = 29 * breeze + 8 * Math.sin(2 * a);
                    sx = 0.76 + 0.24 * breeze;
                    sy = 0.91 + 0.09 * Math.cos(2 * a);
                    break;
                }
                case 'flame':
                    sx = 1 - 0.23 * wave;
                    sy = 1.12 + 0.30 * wave;
                    rotation = 17 * Math.sin(2 * a);
                    break;
                case 'rise':
                case 'fall':
                    x = this.spanX * Math.sin(a + i * 0.9);
                    y = (this.motion === 'rise' ? t : -t) * this.spanY;
                    sx = sy = fade;
                    if (this.motion === 'fall') {
                        sx *= 0.35 + 0.65 * Math.abs(Math.cos(1.5 * a));
                        rotation = 130 * t + 25 * wave;
                    } else rotation = 14 * wave;
                    break;
                case 'orbit':
                    x = this.spanX * Math.cos(a);
                    y = this.spanY * wave;
                    sx = sy = 0.72 + 0.27 * Math.sin(a + 0.6);
                    rotation = -36 * wave;
                    break;
                case 'sheen': {
                    const pass = Math.min(1, t / 0.63);
                    x = this.spanX * (pass - 0.5);
                    y = this.spanY * Math.sin(Math.PI * pass);
                    sx = sy = Math.sin(Math.PI * pass) ** 1.4;
                    rotation = 30 * pass;
                    break;
                }
                default: {
                    const pulse = (0.5 - 0.5 * Math.cos(a)) ** 2;
                    sx = sy = 0.12 + 0.95 * pulse;
                    x = this.spanX * wave;
                    y = this.spanY * pulse;
                    rotation = 27 * wave;
                }
            }
            node.setPosition(origin.x + x, origin.y + y, origin.z);
            node.setScale(scale.x * sx, scale.y * sy, scale.z);
            node.angle = angle + rotation;
        }
    }

    /** Tilt the printed face around its center. Buttons, state visibility and calendar sizing belong to the views. */
    private liftTile(): void {
        const pos = this.node.position;
        const t = tilePhase(this.elapsed / this.period + this.phase, pos.x, pos.y);
        const lift = tileLift(t);
        if (lift === 0 && this.tileAtRest) return;
        this.tileAtRest = lift === 0;
        if (this.contactShadow) this.contactShadow.opacity = Math.round(44 + 156 * lift);
        const tilt = this.spanX * tileLean(t, lift);
        const radians = tilt * Math.PI / 180;
        const c = Math.cos(radians), s = Math.sin(radians);
        for (const {node, origin, angle} of this.ornaments) {
            const x = c * origin.x - s * origin.y + tilt * 0.48;
            const y = s * origin.x + c * origin.y + lift * this.spanY;
            node.setPosition(x, y, origin.z);
            node.angle = angle + tilt;
        }
    }
}
