/**
 * 活动牌、虚影和镜像按格数复用 Prefab 实例。
 * 位置完全由 PieceModel 推导；镜像异变时额外显示一份水平翻转的副本。
 */
import {
    _decorator,
    Color,
    Component,
    Label,
    Node,
    Prefab,
    Sprite,
    SpriteFrame,
    Tween,
    UIOpacity,
    UITransform,
    Vec3,
    instantiate,
    tween,
} from 'cc';
import type { PieceModel } from '../core/PieceModel';
import { storage, StorageKey } from '../service/StorageService';
import { BLOCK_SYMBOLS, THEME } from '../config/ThemeConfig';
import { assets } from '../service/AssetService';

const { ccclass, property } = _decorator;

interface CellSlot {
    node: Node;
    base: Sprite | null;
    extra: Sprite | null;
    opacity: UIOpacity | null;
}

@ccclass('PieceView')
export class PieceView extends Component {
    @property(Prefab) pieceCellPrefab: Prefab | null = null;
    @property(Prefab) ghostCellPrefab: Prefab | null = null;
    @property(Node) pieceLayer: Node | null = null;
    @property(Node) ghostLayer: Node | null = null;
    @property(UITransform) landingTrail: UITransform | null = null;
    @property(UITransform) mirrorTrail: UITransform | null = null;

    private _frames: (SpriteFrame | null)[] = [];
    private _cells: CellSlot[] = [];
    private _mirrors: CellSlot[] = [];
    private _ghosts: CellSlot[] = [];
    private _mirrorGhosts: CellSlot[] = [];
    private _cell = 60;
    private _boardW = 600;
    private _boardH = 960;

    init(frames: (SpriteFrame | null)[]): void {
        this._frames = frames;
        this.setVisible(false);
    }

    private _ensureCapacity(count: number): void {
        if (this._cells.length >= count) return;
        for (let i = this._cells.length; i < count; i++) {
            this._cells.push(this._spawnPieceCell(this.pieceLayer, `Piece_${i}`));
            this._mirrors.push(this._spawnPieceCell(this.pieceLayer, `Mirror_${i}`));
            this._ghosts.push(this._spawnGhostCell(`Ghost_${i}`));
            this._mirrorGhosts.push(this._spawnGhostCell(`MirrorGhost_${i}`));
        }
        this.layout(this._cell, this._boardW, this._boardH);
    }

    private _spawnPieceCell(layer: Node | null, name: string): CellSlot {
        const prefab = this.pieceCellPrefab ?? assets.getPrefab('prefabs/game/PieceCell');
        if (!prefab || !layer) throw new Error('PieceView：PieceCell 未绑定');
        const node = instantiate(prefab);
        node.name = name;
        node.setParent(layer);
        node.active = false;
        return {
            node,
            base: node.getComponent(Sprite),
            extra: node.getChildByName('Highlight')?.getComponent(Sprite) ?? null,
            opacity: node.getComponent(UIOpacity),
        };
    }

    private _spawnGhostCell(name: string): CellSlot {
        const prefab = this.ghostCellPrefab ?? assets.getPrefab('prefabs/game/GhostCell');
        if (!prefab || !this.ghostLayer) throw new Error('PieceView：GhostCell 未绑定');
        const node = instantiate(prefab);
        node.name = name;
        node.setParent(this.ghostLayer);
        node.active = false;
        return {
            node,
            base: node.getChildByName('GoldBorder')?.getComponent(Sprite) ?? null,
            extra: null,
            opacity: node.getComponent(UIOpacity),
        };
    }

    layout(cell: number, boardW: number, boardH: number): void {
        this._cell = cell;
        this._boardW = boardW;
        this._boardH = boardH;
        const side = cell;
        for (const slot of [...this._cells, ...this._mirrors, ...this._ghosts, ...this._mirrorGhosts]) {
            const ui = slot.node.getComponent(UITransform);
            if (ui) ui.setContentSize(side, side);
            // 子节点（虚影 Fill/描边、骨牌高光）在 Prefab 里是 96 基准，必须跟随格子尺寸，否则虚影比格子大一圈
            for (const child of slot.node.children) {
                const cu = child.getComponent(UITransform);
                if (cu) cu.setContentSize(side, side);
            }
        }
    }

    /**
     * @param piece 当前骨牌
     * @param ghostY 落点 y（与 piece.y 同向）
     * @param dir 1 向下 / -1 向上（倒悬）
     * @param mirrorX 镜像副本的 x（null 表示不显示镜像）
     */
    sync(piece: PieceModel, ghostY: number, dir: 1 | -1 = 1, mirrorX: number | null = null, mirrorColor?: number, slide = false): void {
        this.setVisible(true);
        this._ensureCapacity(piece.cells.length);
        this._syncTrails(piece, ghostY, dir, mirrorX);
        const maxC = piece.width - 1;
        for (let i = 0; i < this._cells.length; i++) {
            const cellData = piece.cells[i];
            const slot = this._cells[i];
            const mirror = this._mirrors[i];
            const ghost = this._ghosts[i];
            const mirrorGhost = this._mirrorGhosts[i];
            mirrorGhost.node.active = false;
            if (!cellData) {
                slot.node.active = false;
                mirror.node.active = false;
                ghost.node.active = false;
                continue;
            }
            const r = dir === 1 ? piece.y + cellData.r : piece.y - cellData.r;
            const c = piece.x + cellData.c;
            const shade = cellData.color ?? piece.color;
            const mirrorShade = mirrorColor ?? shade;
            this._symbol(slot, shade);
            this._place(slot, this._frames[shade] ?? null, r, c, slide);

            if (mirrorX !== null) {
                const column = mirrorX + maxC - cellData.c;
                const overlaps = piece.cells.some(cell => cell.r === cellData.r && piece.x + cell.c === column);
                mirror.node.active = !overlaps;
                if (!overlaps) {
                    this._symbol(mirror, mirrorShade);
                    this._place(mirror, this._frames[mirrorShade] ?? null, r, column, slide);
                    this._placeGhost(mirrorGhost, ghostY + dir * cellData.r, column, mirrorShade);
                }
            } else {
                mirror.node.active = false;
            }

            this._placeGhost(ghost, ghostY + dir * cellData.r, c, shade);
        }
    }

    /** Draw inside one occupied column, from the leading cell to the near edge of its ghost. */
    private _syncTrails(piece: PieceModel, ghostY: number, dir: number, mirrorX: number | null): void {
        const cells = piece.cells;
        if (!cells.length) {
            if (this.landingTrail) this.landingTrail.node.active = false;
            if (this.mirrorTrail) this.mirrorTrail.node.active = false;
            return;
        }
        const middle = (piece.width - 1) / 2;
        let column = cells[0].c;
        for (const cell of cells) {
            if (Math.abs(cell.c - middle) < Math.abs(column - middle)) column = cell.c;
        }
        let front = -Infinity;
        let back = Infinity;
        for (const cell of cells) {
            if (cell.c !== column) continue;
            front = Math.max(front, cell.r);
            back = Math.min(back, cell.r);
        }
        const half = this._boardH / 2;
        const start = half - (piece.y + dir * front + 0.5 + dir * 0.5) * this._cell;
        const end = half - (ghostY + dir * back + 0.5 - dir * 0.5) * this._cell;
        const top = Math.min(half, Math.max(start, end));
        const bottom = Math.max(-half, Math.min(start, end));
        const height = (start - end) * dir > 0 ? top - bottom : 0;
        const primary = piece.x + column;
        const mirrored = mirrorX === null ? null : mirrorX + piece.width - 1 - column;
        this._placeTrail(this.landingTrail, primary, bottom, height, dir);
        this._placeTrail(this.mirrorTrail, primary === mirrored ? null : mirrored, bottom, height, dir);
    }

    private _placeTrail(trail: UITransform | null, col: number | null, bottom: number, height: number, dir: number): void {
        if (!trail) return;
        trail.node.active = col !== null && height >= this._cell * 0.6;
        if (col === null || !trail.node.active) return;
        trail.setContentSize(this._cell * 0.36, height);
        trail.node.setPosition(-this._boardW / 2 + (col + 0.5) * this._cell, bottom + height / 2, 0);
        trail.node.angle = dir === 1 ? 0 : 180;
    }

    private _placeGhost(slot: CellSlot, row: number, column: number, shade: number): void {
        slot.node.active = row >= 0 && row < Math.round(this._boardH / this._cell);
        if (!slot.node.active) return;
        this._symbol(slot, shade, true);
        slot.node.setPosition(-this._boardW / 2 + (column + 0.5) * this._cell, this._boardH / 2 - (row + 0.5) * this._cell, 0);
        const color = THEME.blockColors[shade] ?? THEME.blockColors[0];
        if (slot.base) {
            const border = Color.lerp(new Color(), color, Color.WHITE, 0.62);
            border.set(border.r, border.g, border.b, THEME.ghostBorderAlpha);
            slot.base.color = border;
        }
    }

    private _symbol(slot: CellSlot, shade: number, ghost = false): void {
        const label = slot.node.getChildByName('ColorSymbol')?.getComponent(Label);
        if (!label) return;
        label.node.active = storage.getBool(StorageKey.Contrast);
        label.string = BLOCK_SYMBOLS[shade];
        label.fontSize = Math.round(this._cell * (ghost ? 0.31 : 0.42));
    }

    private _place(slot: CellSlot, frame: SpriteFrame | null, r: number, c: number, slide: boolean): void {
        const { node, base } = slot;
        const x = -this._boardW / 2 + (c + 0.5) * this._cell;
        const y = this._boardH / 2 - (r + 0.5) * this._cell;
        const canSlide = slide && !storage.getBool(StorageKey.LowMotion) && node.active && Math.abs(node.position.x - x) < 0.1;
        Tween.stopAllByTarget(node);
        node.active = true;
        if (base && base.spriteFrame !== frame) base.spriteFrame = frame;
        if (canSlide) tween(node).to(0.062, { position: new Vec3(x, y, 0) }, { easing: 'quadIn' }).start();
        else node.setPosition(x, y, 0);
    }

    setVisible(visible: boolean): void {
        this.node.active = visible;
        if (!visible) {
            Tween.stopAllByTarget(this.node);
            this.node.setScale(1, 1, 1);
            for (const slot of [...this._cells, ...this._mirrors]) Tween.stopAllByTarget(slot.node);
            for (const slot of [...this._cells, ...this._mirrors, ...this._ghosts, ...this._mirrorGhosts]) slot.node.active = false;
        }
    }

    playRotate(): void {
        this.node.setScale(1.05, 1.05, 1);
        tween(this.node).to(0.08, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
    }
}
