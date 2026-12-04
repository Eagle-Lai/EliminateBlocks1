import type { BoardModel, DropMove } from './BoardModel';

const neighbours = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

/** 消除后的全盘重力。同一骨牌当前四邻相连的格子共用下落距离。 */
export function settleFragments(board: BoardModel, dir: 1 | -1 = 1): DropMove[] {
    const { rows, cols } = board;
    const labels = new Int32Array(rows * cols);
    const drops = [0]; // 编号 0 是棋盘边缘，位置固定。
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const at = r * cols + c;
            const block = board.get(r, c);
            if (!block || labels[at]) continue;
            const id = drops.length;
            drops.push(block.anchored ? 0 : rows);
            labels[at] = id;
            // 阻挡块共用占位 pid -1，彼此属于独立格。
            if (block.pid === -1) continue;
            const stack = [at];
            while (stack.length) {
                const cell = stack.pop()!;
                const row = Math.floor(cell / cols);
                const col = cell % cols;
                for (const [dr, dc] of neighbours) {
                    const nr = row + dr;
                    const nc = col + dc;
                    const next = nr * cols + nc;
                    if (board.get(nr, nc)?.pid !== block.pid || labels[next]) continue;
                    labels[next] = id;
                    stack.push(next);
                }
            }
        }
    }

    const edge = dir === 1 ? rows - 1 : 0;
    // 上段最多下落「两段间距 + 下段的落距」。从各列反复传递支撑，
    // 直到跨列架桥、相互咬合和叠放的残段都取得一致的最终落距。
    let changed: boolean;
    do {
        changed = false;
        for (let c = 0; c < cols; c++) {
            let below = 0;
            let gap = 0;
            for (let r = edge; r >= 0 && r < rows; r -= dir) {
                const id = labels[r * cols + c];
                if (!id) {
                    gap++;
                    continue;
                }
                const limit = gap + drops[below];
                if (drops[id] > limit) {
                    drops[id] = limit;
                    changed = true;
                }
                below = id;
                gap = 0;
            }
        }
    } while (changed);

    const moves: DropMove[] = [];
    for (let r = edge; r >= 0 && r < rows; r -= dir) {
        for (let c = 0; c < cols; c++) {
            const distance = drops[labels[r * cols + c]];
            if (!distance) continue;
            const block = board.get(r, c)!;
            const toR = r + dir * distance;
            board.set(toR, c, block);
            board.set(r, c, null);
            moves.push({ fromR: r, fromC: c, toR, toC: c, block });
        }
    }
    return moves;
}

/** 旧版输入回放的逐列压实，也用于检查预置初盘。 */
export function applyGravity(board: BoardModel, dir: 1 | -1 = 1): DropMove[] {
    const moves: DropMove[] = [];
    const edge = dir === 1 ? board.rows - 1 : 0;
    for (let c = 0; c < board.cols; c++) {
        let write = edge;
        for (let r = edge; r >= 0 && r < board.rows; r -= dir) {
            const block = board.get(r, c);
            if (!block) continue;
            if (r !== write) {
                board.set(write, c, block);
                board.set(r, c, null);
                moves.push({ fromR: r, fromC: c, toR: write, toC: c, block });
            }
            write -= dir;
        }
    }
    return moves;
}
