/**
 * 横、竖分别判定连续同色线段。每条线独立满足长度和来源条件才标记。
 * 将已标记的同色格分组，供特殊块生成和天赋统计使用。
 */
import { blockColor, type BoardModel, type BlockData, type BlockKind } from './BoardModel';
import type { Cell } from '../config/PieceShapeTable';

export interface GroupInfo {
    cells: Cell[];
    size: number;
    pidCount: number;
}

const DIRS: ReadonlyArray<readonly [number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
];

export function findGroups(
    board: BoardModel,
    minGroupSize = 3,
    requireTwoPieces = true,
    skipKinds?: readonly BlockKind[],
): GroupInfo[] {
    const { rows, cols } = board;
    const matched = new Uint8Array(rows * cols);
    const groups: GroupInfo[] = [];

    function scanLine(r: number, c: number, dr: number, dc: number): void {
        let length = 0;
        let color = -1;
        let firstPid = 0;
        let multiplePieces = false;
        const stride = dr * cols + dc;
        // 末尾多读一次空格，统一结算靠边的线段。
        const limit = dr === 0 ? cols : rows;
        for (let i = 0; i <= limit; i++, r += dr, c += dc) {
            const block = i < limit ? board.grid[r][c] : null;
            const blocked = block?.stoneColor === undefined && block?.kind && skipKinds && skipKinds.indexOf(block.kind) >= 0;
            const type = blocked ? -1 : blockColor(block);
            if (type !== color) {
                if (length >= minGroupSize && (multiplePieces || !requireTwoPieces)) {
                    const end = r * cols + c;
                    for (let j = 1; j <= length; j++) matched[end - j * stride] = 1;
                }
                length = 0;
                color = type;
                firstPid = block?.pid ?? 0;
                multiplePieces = false;
            }
            if (block && type >= 0) {
                length++;
                if (block.pid !== firstPid) multiplePieces = true;
            }
        }
    }
    for (let r = 0; r < rows; r++) scanLine(r, 0, 0, 1);
    for (let c = 0; c < cols; c++) scanLine(0, c, 1, 0);

    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            if (!matched[r * cols + c]) continue;
            const stack: number[] = [r * cols + c];
            matched[r * cols + c] = 0;
            const cells: Cell[] = [];
            const pids = new Set<number>();

            while (stack.length > 0) {
                const key = stack.pop() as number;
                const cr = (key / cols) | 0;
                const cc = key % cols;
                const block = board.get(cr, cc) as BlockData;
                const color = blockColor(block);
                cells.push({ r: cr, c: cc });
                pids.add(block.pid);

                for (let i = 0; i < DIRS.length; i++) {
                    const nr = cr + DIRS[i][0];
                    const nc = cc + DIRS[i][1];
                    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
                    const nkey = nr * cols + nc;
                    if (!matched[nkey]) continue;
                    if (blockColor(board.get(nr, nc)) !== color) continue;
                    matched[nkey] = 0;
                    stack.push(nkey);
                }
            }

            groups.push({ cells, size: cells.length, pidCount: pids.size });
        }
    }

    return groups;
}

/** 找出所有可消除格（去重后供动画使用） */
export function flattenCells(groups: readonly GroupInfo[]): Cell[] {
    const set = new Set<string>();
    const out: Cell[] = [];
    for (const g of groups) {
        for (const cell of g.cells) {
            const key = `${cell.r},${cell.c}`;
            if (set.has(key)) continue;
            set.add(key);
            out.push({ r: cell.r, c: cell.c });
        }
    }
    return out;
}

/** 最大组的中心格，作为飘分锚点 */
export function biggestAnchor(groups: readonly GroupInfo[]): Cell {
    let biggest = groups[0];
    for (const g of groups) {
        if (g.size > biggest.size) biggest = g;
    }
    return biggest.cells[Math.floor(biggest.cells.length / 2)];
}

/** 组是否横竖共线（用于特殊块判定） */
export function groupLineAxis(cells: readonly Cell[]): 'h' | 'v' | null {
    if (cells.length < 2) return null;
    const r0 = cells[0].r;
    const c0 = cells[0].c;
    let sameRow = true;
    let sameCol = true;
    for (const cell of cells) {
        if (cell.r !== r0) sameRow = false;
        if (cell.c !== c0) sameCol = false;
    }
    if (sameRow) return 'h';
    if (sameCol) return 'v';
    return null;
}
