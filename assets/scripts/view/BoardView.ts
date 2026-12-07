/**
 * 棋盘视图：GridCell / Block / FogCell 全部来自 Prefab 池化实例。
 * 用 BlockData 对象身份做 diff，重力与消行位移因此能拿到准确起终点。
 */
import {
    _decorator,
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
import type { BlockData, BoardModel } from '../core/BoardModel';
import type { Cell } from '../config/PieceShapeTable';
import type { PieceModel } from '../core/PieceModel';
import { storage, StorageKey } from '../service/StorageService';
import { THEME } from '../config/ThemeConfig';
import { BlockView } from './BlockView';
import { CellShatter } from '../fx/CellShatter';
import { wait } from '../utils/Anim';
import { assets } from '../service/AssetService';

const { ccclass, property } = _decorator;

export interface BoardViewOptions {
    /** 迷雾可见矩阵（true=可见） */
    visible?: boolean[][];
    fogRows?: number;
    landing?: { pid: number; dir: 1 | -1; hardDropped: boolean };
}

@ccclass('BoardView')
export class BoardView extends Component {
    @property(Prefab) cellPrefab: Prefab | null = null;
    @property(Prefab) blockPrefab: Prefab | null = null;
    @property(Prefab) fogPrefab: Prefab | null = null;
    @property(Node) gridRoot: Node | null = null;
    @property(UITransform) midway: UITransform | null = null;
    @property(Node) blockLayer: Node | null = null;
    @property(Node) fogLayer: Node | null = null;
    @property(Sprite) tray: Sprite | null = null;
    @property(Sprite) frame: Sprite | null = null;
    @property(Node) dropTrail: Node | null = null;
    @property(Node) rimCurrents: Node | null = null;
    @property(Node) rimTrim: Node | null = null;
    @property(Node) shardTemplate: Node | null = null;
    private _shatter?: CellShatter;

    @property(Node) riseMarker: Node | null = null;
    private _riseGaps: readonly number[] = [];
    private _riseNodes: Node[] = [];

    showRiseGaps(columns: readonly number[]): void {
        this._riseGaps = columns;
        const template = this.riseMarker;
        if (!template) return;
        while (this._riseNodes.length < columns.length) {
            const node = instantiate(template);
            node.setParent(template.parent);
            this._riseNodes.push(node);
        }
        this._riseNodes.forEach((node, index) => {
            node.active = index < columns.length;
            if (node.active) {
                node.setPosition(-this._boardW / 2 + (columns[index] + 0.5) * this._cell, -this._boardH / 2 - 10);
                const label = node.getComponent(Label);
                if (label) label.fontSize = Math.round(this._cell * 0.49);
            }
        });
    }

    private _cols = 10;
    private _rows = 16;
    private _cell = 60;
    private _boardW = 600;
    private _boardH = 960;

    private _frames: (SpriteFrame | null)[] = [];
    private _cells: Node[] = [];
    private _views = new Map<BlockData, BlockView>();
    private _pool: BlockView[] = [];
    private _applied = new Map<BlockData, string>();
    private _fogPool: Node[] = [];
    private _fogActive: Node[] = [];

    init(frames: (SpriteFrame | null)[]): void {
        this._frames = frames;
        if (this.shardTemplate && !this._shatter) this._shatter = new CellShatter(this.shardTemplate);
    }

    layout(cols: number, rows: number, cell: number): void {
        this._cols = cols;
        this._rows = rows;
        this._cell = cell;
        this._boardW = cell * cols;
        this._boardH = cell * rows;
        this.showRiseGaps(this._riseGaps);

        const ut = this.node.getComponent(UITransform);
        if (ut) ut.setContentSize(this._boardW, this._boardH);
        this.midway?.setContentSize(this._boardW, this._boardH);

        if (this.tray) {
            // The artwork includes the white rim and the external two-layer shadow.
            this.tray.node.getComponent(UITransform)?.setContentSize(this._boardW + 103, this._boardH + 117);
        }
        if (this.rimCurrents) this.rimCurrents.active = !storage.getBool(StorageKey.LowMotion);
        this.rimCurrents?.children.forEach((edge, i) => {
            edge.setPosition((i === 0 ? -1 : 1) * (this._boardW / 2 + 5), 0, 0);
            edge.getComponent(UITransform)?.setContentSize(20, this._boardH + 7);
        });
        if (this.rimTrim) this.rimTrim.active = !storage.getBool(StorageKey.LowMotion);
        this.rimTrim?.children.forEach((edge, i) => {
            edge.setPosition(0, (i === 0 ? 1 : -1) * (this._boardH / 2 + 5), 0);
            edge.getComponent(UITransform)?.setContentSize(this._boardW + 12, 18);
        });

        this._buildGrid();
        for (const view of this._views.values()) view.setCellSize(cell);
        for (const view of this._pool) view.setCellSize(cell);
        this._layoutVisuals();
    }

    private _prefab(key: string, current: Prefab | null): Prefab | null {
        return current ?? assets.getPrefab(`prefabs/${key}`);
    }

    private _buildGrid(): void {
        const prefab = this._prefab('game/GridCell', this.cellPrefab);
        if (!this.gridRoot || !prefab) return;
        const need = this._cols * this._rows;
        while (this._cells.length < need) {
            const node = instantiate(prefab);
            node.setParent(this.gridRoot);
            this._cells.push(node);
        }
        for (let i = 0; i < this._cells.length; i++) {
            const node = this._cells[i];
            node.active = i < need;
            if (!node.active) continue;
            const r = Math.floor(i / this._cols);
            const c = i % this._cols;
            const ui = node.getComponent(UITransform);
            if (ui) ui.setContentSize(this._cell * 48 / 53, this._cell * 48 / 53);
            node.setPosition(
                -this._boardW / 2 + (c + 0.5) * this._cell,
                this._boardH / 2 - (r + 0.5) * this._cell,
                0,
            );
        }
    }

    private _layoutVisuals(): void {
        for (const view of this._views.values()) {
            if (view.r >= 0) view.setCellPos(view.r, view.c, this._boardW, this._boardH, this._cell);
        }
    }

    async rebuild(model: BoardModel, animateMs = 0, opts: BoardViewOptions = {}): Promise<void> {
        const present = new Set<BlockData>();
        const falls: { block: BlockData; view: BlockView; r: number; c: number; motion: Tween<Node> }[] = [];

        for (let r = 0; r < model.rows; r++) {
            for (let c = 0; c < model.cols; c++) {
                const block = model.get(r, c);
                if (!block) continue;
                present.add(block);

                let view = this._views.get(block);
                if (!view) {
                    view = this._obtain();
                    this._views.set(block, view);
                    view.setCellSize(this._cell);
                    view.applyBlock(block, this._frames);
                    this._applied.set(block, this._keyOf(block));
                    view.setCellPos(r, c, this._boardW, this._boardH, this._cell);
                    view.resetVisual();
                    const landing = opts.landing;
                    if (landing && (block.pid === landing.pid || block.pid === -2 * landing.pid - 1)) {
                        const nextRow = r + landing.dir;
                        const support = model.get(nextRow, c);
                        const contact = !model.inBounds(nextRow, c) || !!(support && support.pid !== block.pid);
                        view.playLanding(landing.dir, landing.hardDropped, contact);
                    } else {
                        view.playSpawn();
                    }
                } else {
                    const key = this._keyOf(block);
                    if (this._applied.get(block) !== key) {
                        view.applyBlock(block, this._frames);
                        this._applied.set(block, key);
                    }
                    if (view.r !== r || view.c !== c) {
                        const x = -this._boardW / 2 + (c + 0.5) * this._cell;
                        const y = this._boardH / 2 - (r + 0.5) * this._cell;
                        view.r = r;
                        view.c = c;
                        if (animateMs > 0) {
                            Tween.stopAllByTarget(view.node);
                            // 刚落定的格子可能仍在播放出现动画，补落时一起恢复到正常尺寸。
                            const motion = tween(view.node).to(animateMs / 1000, {
                                position: new Vec3(x, y, 0), scale: new Vec3(1, 1, 1),
                            }, { easing: 'quadOut' }).start();
                            falls.push({ block, view, r, c, motion });
                        } else {
                            view.node.setPosition(x, y, 0);
                        }
                    }
                }
            }
        }

        const dead: BlockData[] = [];
        for (const [block] of this._views) if (!present.has(block)) dead.push(block);
        for (const block of dead) {
            const view = this._views.get(block);
            if (view) this._release(view);
            this._views.delete(block);
            this._applied.delete(block);
        }

        this.setFog(model, opts);
        if (falls.length === 0) return;
        await wait(animateMs);
        // 低帧率下计时器可能先于 tween 的最后一帧结束。下一轮判消前对齐落点。
        for (const { block, view, r, c, motion } of falls) {
            if (!view.isValid || this._views.get(block) !== view || view.r !== r || view.c !== c) continue;
            motion.stop();
            view.setCellPos(r, c, this._boardW, this._boardH, this._cell);
            view.node.setScale(1, 1, 1);
        }
    }

    refreshBlockStyles(): void {
        for (const [block, view] of this._views) view.applyBlock(block, this._frames);
    }

    private _keyOf(block: BlockData): string {
        return `${block.type}|${block.kind ?? ''}|${!!block.anchored}|${block.special ?? ''}|${block.stoneColor ?? ''}`;
    }

    setFog(model: BoardModel, opts: BoardViewOptions): void {
        const fogRows = opts.fogRows ?? 0;
        const fogPrefab = this._prefab('game/FogCell', this.fogPrefab);
        if (!this.fogLayer || !fogPrefab || fogRows <= 0) {
            for (const node of this._fogActive) node.active = false;
            this._fogActive = [];
            return;
        }
        for (const node of this._fogActive) node.active = false;
        this._fogActive = [];
        let index = 0;
        for (let r = 0; r < Math.min(fogRows, model.rows); r++) {
            for (let c = 0; c < model.cols; c++) {
                const visible = opts.visible ? opts.visible[r]?.[c] !== false : false;
                const block = model.get(r, c);
                if (visible || !block) continue;
                let node = this._fogPool[index];
                if (!node) {
                    node = instantiate(fogPrefab);
                    node.setParent(this.fogLayer);
                    this._fogPool.push(node);
                }
                index++;
                node.active = true;
                const ui = node.getComponent(UITransform);
                if (ui) ui.setContentSize(this._cell, this._cell);
                node.setPosition(
                    -this._boardW / 2 + (c + 0.5) * this._cell,
                    this._boardH / 2 - (r + 0.5) * this._cell,
                    0,
                );
                this._fogActive.push(node);
            }
        }
    }

    playPop(model: BoardModel, cells: readonly Cell[], durationMs: number, anchor: Cell): void {
        const stride = Math.max(1, Math.ceil(cells.length / CellShatter.capacity));
        for (const [i, cell] of cells.entries()) {
            const block = model.get(cell.r, cell.c);
            if (!block) continue;
            const view = this._views.get(block);
            const distance = Math.abs(cell.r - anchor.r) + Math.abs(cell.c - anchor.c);
            const delay = Math.min(distance * 12, durationMs * 0.32);
            view?.playPop(durationMs, delay);
            if (view && i % stride === 0) this._split(view, delay + 48, Math.sign(cell.c - anchor.c));
        }
    }

    playRowFlash(model: BoardModel, rows: readonly number[], durationMs: number): void {
        const stride = Math.max(1, Math.ceil(rows.length * model.cols / CellShatter.capacity));
        for (const [index, row] of rows.entries()) {
            for (let c = 0; c < model.cols; c++) {
                const block = model.get(row, c);
                if (!block) continue;
                const view = this._views.get(block);
                const delay = durationMs * 0.68 * c / Math.max(1, model.cols - 1);
                view?.playPop(durationMs, delay);
                if (view && (index + c) % stride === 0) this._split(view, delay + 35, 0.45 - c / model.cols);
            }
        }
    }

    private _split(view: BlockView, delay: number, direction: number): void {
        const frame = view.base?.spriteFrame;
        if (!frame) return;
        const { x, y } = view.node.position;
        this._shatter?.play(frame, x, y, this._cell, delay, direction, view.r * this._cols + view.c,
            THEME.clearHighlights[view.type] ?? THEME.clearCyan);
    }

    showDropTrail(piece: PieceModel, targetY: number): void {
        const trail = this.dropTrail;
        if (!trail || storage.getBool(StorageKey.LowMotion)) return;
        trail.active = true;
        const opacity = trail.getComponent(UIOpacity)!;
        Tween.stopAllByTarget(trail);
        opacity.opacity = 0;
        const dir = targetY > piece.y ? 1 : -1;
        while (trail.children.length > 0 && trail.children.length < piece.width) instantiate(trail.children[0]).setParent(trail);
        const pieceX = piece.x;
        const rays: { node: Node; column: number; from: number; to: number; size: UITransform }[] = [];
        trail.children.forEach((node, column) => {
            const front = piece.cells.filter(cell => cell.c === column).reduce<Cell | undefined>(
                (lowest, cell) => !lowest || cell.r > lowest.r ? cell : lowest, undefined);
            node.active = !!front;
            if (!front) return;
            const edge = dir * front.r;
            const from = Math.min(this._rows - 1, Math.max(0, piece.y + edge));
            const to = Math.min(this._rows - 1, Math.max(0, targetY + edge));
            node.angle = dir === 1 ? 0 : 180;
            node.getComponent(Sprite)!.color = THEME.blockColors[front.color ?? piece.color];
            rays.push({ node, column, from, to, size: node.getComponent(UITransform)! });
        });
        tween(trail).update(0.20, (_, t) => {
            const travel = Math.min(1, t / 0.60) ** 1.5;
            opacity.opacity = Math.round(190 * Math.min(1, t * 10) * (1 - t ** 2));
            for (const { node, column, from, to, size } of rays) {
                const head = from + (to - from) * travel;
                const length = Math.min(3.5, Math.abs(head - from) + 0.52) * (1 - 0.58 * t);
                node.setPosition(this.cellToLocal(head - dir * (length - 0.5) / 2, pieceX + column));
                size.setContentSize(this._cell * (0.36 - t * 0.16), length * this._cell);
            }
        }).call(() => { trail.active = false; }).start();
    }

    clearAll(): void {
        this.showRiseGaps([]);
        this._shatter?.clear();
        if (this.dropTrail) {
            Tween.stopAllByTarget(this.dropTrail);
            this.dropTrail.active = false;
        }
        for (const view of this._views.values()) this._release(view);
        this._views.clear();
        this._applied.clear();
        for (const node of this._fogActive) node.active = false;
        this._fogActive = [];
    }

    private _obtain(): BlockView {
        const view = this._pool.pop() ?? this._createView();
        view.node.active = true;
        view.resetVisual();
        return view;
    }

    private _createView(): BlockView {
        const prefab = this._prefab('game/Block', this.blockPrefab);
        if (!prefab || !this.blockLayer) {
            throw new Error('BoardView：Block Prefab 或 BlockLayer 未绑定');
        }
        const node = instantiate(prefab);
        node.setParent(this.blockLayer);
        const view = node.getComponent(BlockView);
        if (!view) throw new Error('Block.prefab 根节点缺少 BlockView');
        return view;
    }

    private _release(view: BlockView): void {
        view.setVisible(false);
        view.resetVisual();
        view.r = -1;
        view.c = -1;
        this._pool.push(view);
    }

    localToCell(local: Vec3): { r: number; c: number } {
        const c = Math.floor((local.x + this._boardW / 2) / this._cell);
        const r = Math.floor((this._boardH / 2 - local.y) / this._cell);
        return { r, c };
    }

    cellToLocal(r: number, c: number): Vec3 {
        return new Vec3(
            -this._boardW / 2 + (c + 0.5) * this._cell,
            this._boardH / 2 - (r + 0.5) * this._cell,
            0,
        );
    }

    get cell(): number {
        return this._cell;
    }

    get boardW(): number {
        return this._boardW;
    }

    get boardH(): number {
        return this._boardH;
    }

    get cols(): number {
        return this._cols;
    }

    get rows(): number {
        return this._rows;
    }
}
