import type { BoardModel } from './BoardModel';
import { collides, dropYForPose, findDropY, legalPose } from './CollisionService';
import type { MutationRuntime } from './MutationRuntime';
import { PieceModel } from './PieceModel';
import { QueuePieceSource, type PieceSpec } from './PieceSource';
import { tryRotate } from './Rotator';
import { TUNING } from '../config/GameTuning';
import type { Cell } from '../config/PieceShapeTable';

export interface Placement {
    rotation: number;
    x: number;
    y: number;
    cells: Cell[];
}

/** 枚举在出生位置旋转、水平移动、硬降可达的落点。 */
export function placementsFor(
    board: BoardModel,
    shapeIndex: number | PieceSpec | PieceModel,
    dir: 1 | -1 = 1,
    allowRotate = true,
    mutation: MutationRuntime | null = null,
    initialX?: number,
): Placement[] {
    // Each offered placement can be played by rotating at spawn, then walking
    // horizontally and hard-dropping. Never teleport past blocked columns.
    const piece = shapeIndex instanceof PieceModel ? shapeIndex.clone() : QueuePieceSource.build(
        typeof shapeIndex === 'number' ? { shape: shapeIndex, color: 0, x: initialX } : shapeIndex, board.cols, 1, board.rows);
    piece.y = dir === 1 ? 0 : board.rows - 1;
    const valid = (cells: readonly Cell[], x: number, y: number) => mutation
        ? legalPose(board, cells, x, y, mutation) : !collides(board, cells, x, y, dir);
    if (!valid(piece.cells, piece.x, piece.y)) return [];
    const seen = new Set<string>();
    const out: Placement[] = [];
    const rotCount = allowRotate ? 4 : 1;
    for (let rotation = 0; rotation < rotCount; rotation++) {
        if (rotation > 0 && !tryRotate(piece, board, dir, valid)) break;
        const cells = piece.cells;
        let left = piece.x;
        let right = piece.x;
        while (valid(cells, left - 1, piece.y)) left--;
        while (valid(cells, right + 1, piece.y)) right++;
        for (let x = left; x <= right; x++) {
            const y = mutation ? dropYForPose(board, cells, x, piece.y, mutation) : findDropY(board, cells, x, piece.y, dir);
            if (cells.some(p => !board.inBounds(y + dir * p.r, x + p.c))) continue;
            const indices = cells.map(p => (y + dir * p.r) * board.cols + x + p.c);
            const anchorIndex = indices[indices.length - 1];
            const key = anchorIndex + ':' + indices.map((n,i) => n * TUNING.board.colorCount + (cells[i].color ?? piece.color)).sort((a,b) => a-b).join(',');
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({ rotation, x, y, cells });
        }
    }
    return out;
}
