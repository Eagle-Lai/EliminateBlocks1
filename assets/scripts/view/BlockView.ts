/**
 * 单格渲染单元（Prefab 实例）：Base + KindOverlay + SpecialOverlay + UIOpacity。
 * 特殊块只切 SpriteFrame，不新建节点。
 */
import { _decorator, Color, Component, Label, Node, Sprite, SpriteFrame, Tween, UIOpacity, UITransform, Vec3, tween } from 'cc';
import { blockColor, type BlockData } from '../core/BoardModel';
import { ART } from '../config/AssetKeys';
import { loadSprite } from './ViewUtils';
import { BLOCK_SYMBOLS } from '../config/ThemeConfig';
import { storage, StorageKey } from '../service/StorageService';
import { assets } from '../service/AssetService';

const { ccclass, property } = _decorator;

@ccclass('BlockView')
export class BlockView extends Component {
    @property(Sprite) base: Sprite | null = null;
    @property(Sprite) kindOverlay: Sprite | null = null;
    @property(Sprite) specialOverlay: Sprite | null = null;
    @property(Sprite) fracture: Sprite | null = null;
    @property(Node) landingGlint: Node | null = null;
    @property(UIOpacity) opacity: UIOpacity | null = null;

    r = -1;
    c = -1;
    type = 0;
    private _cell = 60;
    private _special: string = '';
    private _kind: string = 'normal';

    get sizeScale(): number {
        return 1;
    }

    setCellSize(cell: number): void {
        this._cell = cell;
        const label = this.node.getChildByName("ColorSymbol")?.getComponent(Label);
        if (label) label.fontSize = Math.round(cell * 0.42);
        const size = Math.round(cell);
        for (const sprite of [this.base, this.kindOverlay, this.specialOverlay, this.fracture]) {
            if (!sprite) continue;
            sprite.node.setScale(1, 1, 1);
            const ui = sprite.node.getComponent(UITransform);
            const side = sprite === this.kindOverlay ? Math.round(size * 0.5) : size;
            if (ui) ui.setContentSize(side, sprite === this.fracture ? side * 0.57 : side);
        }
    }

    /** 按方块数据刷新外观；frames 为主包五色图 */
    applyBlock(block: BlockData, frames: (SpriteFrame | null)[]): void {
        this.type = blockColor(block);
        this._setSymbol(this.type, !!block.special);
        const kind = block.kind ?? 'normal';
        this._kind = kind;

        if (kind === 'stone' && this.type < 0) {
            this._setBase(assets.getFrame(ART.stone));
        } else if (kind === 'brittle') {
            this._setBase(assets.getFrame(ART.brittle));
        } else {
            this._setBase(frames[this.type] ?? null);
        }
        if (this.kindOverlay) {
            this.kindOverlay.node.active = !!block.anchored;
            if (block.anchored) loadSprite(this.kindOverlay, ART.icon('icon_lock'));
        }

        const special = block.special ?? '';
        if (special !== this._special) {
            this._special = special;
            if (this.specialOverlay) {
                if (special) {
                    this.specialOverlay.node.active = true;
                    loadSprite(this.specialOverlay, ART.special[special as keyof typeof ART.special]);
                } else {
                    this.specialOverlay.node.active = false;
                    loadSprite(this.specialOverlay, null);
                }
            }
        }
    }

    applyType(type: number, frame: SpriteFrame | null): void {
        this.type = type;
        this._setSymbol(type);
        this._kind = 'normal';
        this._setBase(frame);
        if (this.kindOverlay) this.kindOverlay.node.active = false;
        if (this.specialOverlay) {
            this.specialOverlay.node.active = false;
            this.specialOverlay.spriteFrame = null;
        }
        this._special = '';
    }

    private _setSymbol(type: number, special = false): void {
        const label = this.node.getChildByName('ColorSymbol')?.getComponent(Label);
        if (!label) return;
        label.node.active = storage.getBool(StorageKey.Contrast) && type >= 0;
        label.string = BLOCK_SYMBOLS[type] ?? '';
        label.node.setPosition(special ? this._cell * 0.25 : 0, special ? -this._cell * 0.25 : 0);
        label.fontSize = Math.round(this._cell * (special ? 0.29 : 0.42));
    }

    private _setBase(frame: SpriteFrame | null): void {
        if (!this.base) return;
        if (this.base.spriteFrame !== frame) this.base.spriteFrame = frame;
        this.base.color = Color.WHITE;
        this.base.enabled = !!frame;
    }

    setCellPos(r: number, c: number, boardW: number, boardH: number, cell: number): void {
        this.r = r;
        this.c = c;
        const x = -boardW / 2 + (c + 0.5) * cell;
        const y = boardH / 2 - (r + 0.5) * cell;
        this.node.setPosition(x, y, 0);
    }

    playSpawn(): void {
        this.node.setScale(0.86, 0.86, 1);
        if (this.opacity) this.opacity.opacity = 255;
        tween(this.node).to(0.1, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
    }

    playLanding(dir: 1 | -1, hardDrop: boolean, contact: boolean): void {
        this.node.setScale(hardDrop ? 1.085 : 1.035, hardDrop ? 0.88 : 0.94, 1);
        tween(this.node).to(0.13, { scale: new Vec3(1, 1, 1) }, { easing: 'cubicOut' }).start();
        const glint = this.landingGlint;
        if (!contact || !glint) return;
        const opacity = glint.getComponent(UIOpacity)!;
        const scale = this._cell / 96;
        glint.active = true;
        glint.angle = dir === 1 ? 0 : 180;
        glint.setPosition(0, -dir * this._cell * 0.35, 0);
        glint.setScale(scale * 0.48, scale * 0.65, 1);
        opacity.opacity = hardDrop ? 242 : 184;
        tween(glint).to(0.07, { scale: new Vec3(scale, scale, 1) }, { easing: 'quadOut' })
            .to(0.13, { scale: new Vec3(scale * 1.03, scale * 0.7, 1) })
            .call(() => { glint.active = false; }).start();
        tween(opacity).to(0.20, { opacity: 0 }, { easing: 'quadIn' }).start();
    }

    playPop(durationMs: number, delayMs = 0): void {
        const duration = (durationMs - delayMs) / 1000;
        this.resetVisual(false);
        tween(this.node).delay(delayMs / 1000)
            .call(() => {
                if (!this.fracture) return;
                this.fracture.node.active = true;
                this.fracture.node.angle = (this.r + this.c) % 2 ? 36 : -36;
            })
            .to(duration * 0.38, { scale: new Vec3(1.06, 1.04, 1) }, { easing: 'quadOut' })
            .to(duration * 0.62, { scale: new Vec3(0.22, 0.12, 1) }, { easing: 'quadIn' }).start();
        if (this.opacity) {
            tween(this.opacity).delay(delayMs / 1000 + duration * 0.38)
                .to(duration * 0.62, { opacity: 0 }).start();
        }
    }

    resetVisual(resetLanding = true): void {
        if (this.fracture) this.fracture.node.active = false;
        if (resetLanding && this.landingGlint) {
            Tween.stopAllByTarget(this.landingGlint);
            const opacity = this.landingGlint.getComponent(UIOpacity);
            if (opacity) Tween.stopAllByTarget(opacity);
            this.landingGlint.active = false;
        }
        Tween.stopAllByTarget(this.node);
        if (this.opacity) Tween.stopAllByTarget(this.opacity);
        this.node.setScale(1, 1, 1);
        if (this.opacity) this.opacity.opacity = 255;
    }

    setVisible(visible: boolean): void {
        this.node.active = visible;
    }

    get visible(): boolean {
        return this.node.active;
    }
}
