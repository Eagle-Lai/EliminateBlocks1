/** 同色消除、连锁与整行共用的光束、色散环、晶片和星芒。尺寸按当前格子计算。 */
import { _decorator, Color, Component, ParticleSystem2D, Sprite, Tween, UIOpacity, Vec2, tween } from 'cc';
import { THEME } from '../config/ThemeConfig';

const { ccclass, property } = _decorator;

export interface ClearImpact {
    cell: number;
    span: number;
    vertical?: boolean;
    row?: boolean;
    /** 多行共用一个中心光环，其余行只保留各自的光束和星屑。 */
    beamOnly?: boolean;
    wings?: boolean;
    tier: number;
    color: Color;
    highlight: Color;
}

@ccclass('BurstFx')
export class BurstFx extends Component {
    @property(Sprite) spark: Sprite | null = null;
    @property(Sprite) corona: Sprite | null = null;
    @property(Sprite) ribbon: Sprite | null = null;
    @property(Sprite) bloom: Sprite | null = null;
    @property(Sprite) filament: Sprite | null = null;
    @property(Sprite) bolt: Sprite | null = null;
    @property(Sprite) counterBolt: Sprite | null = null;
    @property([Sprite]) wings: Sprite[] = [];
    @property(ParticleSystem2D) shards: ParticleSystem2D | null = null;

    play(durationMs: number, impact?: ClearImpact): Promise<void> {
        const { cell, span, vertical, row, beamOnly, wings, tier, color, highlight } = impact ?? {
            cell: 52, span: 2, tier: 1, color: THEME.clearGold, highlight: THEME.clearRose,
        };
        const ribbon = this.ribbon?.node;
        const ring = this.corona?.node;
        const core = this.spark?.node;
        const bloom = this.bloom?.node;
        const filament = this.filament?.node;
        const width = cell * (row ? span : span + 0.9);
        const diameter = cell * (2.8 + tier * 0.85);
        if (this.ribbon) this.ribbon.color = color;
        if (ribbon) ribbon.angle = vertical ? 90 : 0;
        if (this.bloom) this.bloom.color = color;
        if (this.filament) this.filament.color = THEME.textOnDark;
        if (filament) filament.angle = vertical ? 90 : 0;
        if (this.spark) this.spark.color = THEME.textOnDark;
        if (this.corona) this.corona.color = tier ? THEME.textOnDark : highlight;
        if (ring) ring.active = !beamOnly;
        if (core) core.active = !beamOnly;
        const axis = vertical ? 90 : 0;
        if (this.bolt) this.bolt.color = highlight;
        if (this.counterBolt) {
            this.counterBolt.node.active = tier >= 2 && !beamOnly;
            this.counterBolt.color = row ? THEME.clearRose : THEME.clearCyan;
        }
        for (const wing of this.wings) wing.node.active = !!wings;
        if (this.shards) {
            const p = this.shards;
            p.totalParticles = beamOnly ? 10 : row ? 24 : 14 + tier * 6;
            p.emissionRate = p.totalParticles / 0.065;
            p.posVar = new Vec2(row ? width * 0.44 : cell * 0.22, cell * 0.1);
            p.speed = cell * (3.6 + tier * 0.9);
            p.startSize = cell * (0.27 + tier * 0.04);
            p.endSize = cell * 0.07;
            p.startColor = highlight;
            const end = color.clone();
            end.a = 0;
            p.endColor = end;
            p.stopSystem();
        }
        const opacity = this.node.getComponent(UIOpacity)!;
        const charge = row ? 0.06 : 0.13;
        let released = false;
        const draw = (t: number) => {
            // Contract onto the matched cells before the cut travels and the debris is emitted.
            const strike = Math.max(0, (t - charge) / (1 - charge));
            if (t >= charge && !released) {
                released = true;
                this.shards?.resetSystem();
            }
            const spread = 1 - (1 - strike) ** 3;
            const ignition = Math.min(1, strike * 11);
            const widthRatio = row ? Math.min(1, 0.02 + strike * 5) : 0.12 + 0.88 * ignition;
            const beamX = row ? width * (widthRatio - 1) / 2 : 0;
            const headX = row ? width * (widthRatio - 0.5) : 0;
            // Grow from the left edge on a row. The bright head leads the disappearing cells.
            if (ribbon) {
                ribbon.setPosition(beamX, 0, 0);
                ribbon.setScale(width / 128 * widthRatio, cell / 128 * (0.18 + 1.8 * (1 - t) ** 3), 1);
            }
            if (filament) {
                filament.setPosition(beamX, 0, 0);
                filament.setScale(width / 128 * widthRatio, cell / 128 * (0.09 + 0.42 * (1 - t) ** 3), 1);
            }
            if (this.bolt) {
                const arc = this.bolt.node;
                arc.angle = axis + (row ? 0 : 8 * (1 - spread));
                arc.setPosition(beamX, 0, 0);
                arc.setScale(width / 128 * widthRatio, cell / 128 * (0.2 + 1.4 * ignition) * (1 - strike), 1);
            }
            if (this.counterBolt?.node.active) {
                const arc = this.counterBolt.node;
                arc.angle = axis - (row ? 8 : 48) + 12 * spread;
                arc.setPosition(beamX, cell * (spread - 0.4), 0);
                arc.setScale(-width / 128 * widthRatio * 0.82, cell / 128 * ignition * (1 - strike), 1);
            }
            if (bloom) {
                const halo = cell / 128 * (beamOnly ? 2 : 3.8 + tier) * (0.75 + spread) * (1 - t);
                bloom.setPosition(headX, 0, 0);
                bloom.setScale(halo, halo, 1);
            }
            if (core) {
                const flare = cell / 128 * (1.55 + tier * 0.35) * (1 - t) ** 2;
                core.setPosition(headX, 0, 0);
                core.setScale(flare * (0.8 + ignition * 0.6), flare, 1);
                core.angle = 12 + 28 * spread;
            }
            if (ring) {
                const radius = diameter / 128 * (t < charge ? 0.75 - 0.49 * t / charge : 0.26 + 1.32 * spread);
                ring.setScale(radius, radius, 1);
                ring.angle = 32 * spread + (vertical ? 60 : 0);
            }
            if (wings) {
                const open = 1 - (1 - Math.min(1, strike * 3.4)) ** 3;
                const lift = Math.max(0, (strike - 0.28) / 0.72);
                for (let i = 0; i < this.wings.length; i++) {
                    const side = i === 0 ? -1 : 1;
                    const wing = this.wings[i].node;
                    const scale = cell * 4.1 / 192;
                    wing.setPosition(0, cell * (0.22 + 2.3 * lift), 0);
                    wing.angle = side * (50 * (1 - open) - 11 * open + 26 * lift);
                    wing.setScale(side * scale * open, scale * (0.35 + 0.65 * open), 1);
                }
            }
            opacity.opacity = Math.round(255 * (1 - Math.max(0, (t - 0.35) / 0.65)) ** 1.25);
        };
        draw(0);
        return new Promise(resolve => {
            tween(this.node).update(durationMs / 1000, (_, t) => draw(t)).call(() => resolve()).start();
        });
    }

    onDisable(): void {
        Tween.stopAllByTarget(this.node);
        this.shards?.stopSystem();
    }
}
