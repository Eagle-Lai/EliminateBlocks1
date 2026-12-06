/**
 * 出牌源：无尽根据盘面辅助抽牌，关卡有固定前缀，每日残局使用固定队列。
 */
import { SHAPES, shapeWidth, type Cell } from '../config/PieceShapeTable';
import type { BoardModel } from './BoardModel';
import { PieceModel } from './PieceModel';
import { TUNING } from '../config/GameTuning';
import type { Rng } from '../utils/Rng';

export interface PieceSpec {
    shape: number;
    color: number;
    /** Custom pieces use shape -1 and store their spawn orientation. */
    cells?: (Cell & { color: number })[];
    /** 固定初始列（缺省居中） */
    x?: number;
}

export interface PieceDrawContext {
    board: BoardModel;
    minGroupSize: number;
}

export interface PieceSource {
    /** 取下一块；耗尽返回 null（残局步数用尽） */
    next(stage?: number, completedLocks?: number, context?: PieceDrawContext): PieceModel | null;
    /** 剩余数量；Infinity 表示无限 */
    readonly remaining: number;
    reset(): void;
    capture(): number;
    restore(state: number): void;
}

/** 固定队列（每日残局 / 关卡开场） */
export class QueuePieceSource implements PieceSource {
    private _index = 0;

    constructor(
        private readonly queue: readonly PieceSpec[],
        private readonly cols: number,
        private readonly rows: number = TUNING.board.rows,
        private readonly colors: number = TUNING.board.colorCount,
    ) {}

    get remaining(): number {
        return Math.max(0, this.queue.length - this._index);
    }

    get index(): number {
        return this._index;
    }

    reset(): void {
        this._index = 0;
    }

    capture(): number { return this._index; }

    restore(state: number): void {
        this._index = state;
    }

    next(): PieceModel | null {
        if (this._index >= this.queue.length) return null;
        const piece = QueuePieceSource.build(this.queue[this._index], this.cols, this._index + 1, this.rows, this.colors);
        this._index++;
        return piece;
    }

    static build(spec: PieceSpec, cols: number, pid: number, rows: number = TUNING.board.rows,
        colors: number = TUNING.board.colorCount): PieceModel {
        if (!spec || !Number.isInteger(rows) || rows < 1 || !Number.isInteger(cols) || cols < 1 ||
            !Number.isInteger(colors) || colors < 1 || colors > TUNING.board.colorCount) throw Error('Invalid piece settings');
        const validColor = (n: number) => Number.isInteger(n) && n >= 0 && n < colors;
        if (!validColor(spec.color)) throw Error('Invalid piece color');
        const shapeIndex = spec.shape;
        let cells: Cell[];
        if (shapeIndex === -1) {
            if (!Array.isArray(spec.cells) || !spec.cells.length || spec.cells.length > cols * rows ||
                spec.cells.some(p => !p || !Number.isSafeInteger(p.r) || !Number.isSafeInteger(p.c) || !validColor(p.color))) {
                throw Error('Invalid custom piece cells');
            }
            const top = Math.min(...spec.cells.map(p => p.r));
            const left = Math.min(...spec.cells.map(p => p.c));
            cells = spec.cells.map(p => ({ ...p, r: p.r - top, c: p.c - left }));
            const pending = new Set(cells.map(p => p.r + ',' + p.c));
            if (pending.size !== cells.length) throw Error('Duplicate piece cell');
            const stack = [cells[0]];
            pending.delete(stack[0].r + ',' + stack[0].c);
            while (stack.length) {
                const p = stack.pop()!;
                for (const [r, c] of [[p.r-1, p.c], [p.r+1, p.c], [p.r, p.c-1], [p.r, p.c+1]]) {
                    if (pending.delete(r + ',' + c)) stack.push({ r, c });
                }
            }
            if (pending.size) throw Error('Disconnected piece');
        } else {
            if (!Number.isInteger(shapeIndex) || !SHAPES[shapeIndex] || spec.cells !== undefined) throw Error('Invalid base shape');
            cells = SHAPES[shapeIndex].base.map(c => ({ ...c }));
        }
        const piece = new PieceModel();
        piece.shapeIndex = shapeIndex;
        piece.rotation = 0;
        piece.cells = cells;
        piece.color = spec.color;
        piece.pid = pid;
        piece.x = spec.x ?? Math.floor((cols - shapeWidth(piece.cells)) / 2);
        if (piece.height > rows || !Number.isInteger(piece.x) || piece.x < 0 || piece.x + piece.width > cols) {
            throw Error('Piece does not fit spawn area');
        }
        piece.y = 0;
        return piece;
    }
}

/** 从种子生成一份可复现的出牌队列（关卡用；与无尽随机序列同构） */
export function generateQueue(rng: Rng, count: number, colorCount: number): PieceSpec[] {
    const out: PieceSpec[] = [];
    for (let i = 0; i < count; i++) {
        out.push({ shape: rng.int(SHAPES.length), color: rng.int(colorCount) });
    }
    return out;
}

/** 旋转后的相对格（用于求解器枚举落点） */
export function rotationCells(shapeIndex: number, rotation: number): Cell[] {
    const shape = SHAPES[shapeIndex % SHAPES.length];
    const rot = ((rotation % 4) + 4) % 4;
    return shape.rotations[rot].map((c) => ({ r: c.r, c: c.c }));
}
