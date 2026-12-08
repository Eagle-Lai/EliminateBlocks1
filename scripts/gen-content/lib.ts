/**
 * 内容生成公共库：稳定盘面构造、去重哈希、目标标定。
 * 只依赖 assets/scripts/core 的纯逻辑模块（Node 可直接跑）。
 */
import { BoardModel } from '../../assets/scripts/core/BoardModel';
import { findGroups } from '../../assets/scripts/core/MatchFinder';
import { Rng } from '../../assets/scripts/utils/Rng';
import type { GoalDef } from '../../assets/scripts/core/GoalTracker';
import type { PieceSpec } from '../../assets/scripts/core/PieceSource';
import { solveGoal, type SolveResult } from '../../assets/scripts/core/Solver';
import { SHAPES } from '../../assets/scripts/config/PieceShapeTable';
import { TUNING } from '../../assets/scripts/config/GameTuning';

/** 每行随机挖 1～3 个缺口。下层有缺口的双格在本层完整保留，以便架稳。 */
export function generateDailyRows(rng: Rng, depth: number, colorCount: number): string[] {
    const { cols, rows } = TUNING.board;
    const board = new BoardModel(cols, rows);
    const pairs = Array.from({ length: cols / 2 }, (_, i) => i * 2);
    let gapsBelow = new Set<number>();
    for (let r = rows - 1; r >= rows - depth; r--) {
        const available = pairs.filter(c => !gapsBelow.has(c) && !gapsBelow.has(c + 1));
        const count = 1 + rng.int(Math.min(3, available.length));
        const gaps = new Set<number>();
        for (let i = 0; i < count; i++) {
            const [left] = available.splice(rng.int(available.length), 1);
            gaps.add(left + rng.int(2));
        }
        for (let c = 0; c < cols; c++) {
            if (gaps.has(c)) continue;
            // 从下往上、从左往右着色，三种颜色足以避开横竖两条已有的同色线。
            const first = rng.int(colorCount);
            for (let offset = 0; offset < colorCount; offset++) {
                board.set(r, c, { type: (first + offset) % colorCount, pid: 1000 + r * cols + c });
                if (!findGroups(board, TUNING.rules.minGroupSize).length) break;
            }
        }
        gapsBelow = gaps;
    }
    return board.dump().split('\n');
}

export function buildQueue(rng: Rng, count: number, colorCount = TUNING.board.colorCount): PieceSpec[] {
    const out: PieceSpec[] = [];
    for (let i = 0; i < count; i++) {
        out.push({ shape: rng.int(SHAPES.length), color: rng.int(colorCount) });
    }
    return out;
}

export function hashSpec(board: string[], queue: PieceSpec[]): string {
    return `${board.join('|')}#${JSON.stringify(queue)}`;
}

/** 求解到"最大可达"，用于标定目标 */
export function calibrate(
    boardSpec: string[],
    queue: PieceSpec[],
    goalType: GoalDef['type'],
    color: number | undefined,
    beamWidth: number,
): { solved: boolean; best: number; result: SolveResult } {
    const board = BoardModel.fromPattern(boardSpec);
    const probe: GoalDef = {
        type: goalType,
        target: goalType === 'score' ? 1000000 : 999,
        color,
    };
    const result = solveGoal(board, queue, probe, { beamWidth, allowRotate: true });
    return { solved: result.solved, best: result.goalValue, result };
}

export function clamp(v: number, lo: number, hi: number): number {
    return Math.max(lo, Math.min(hi, v));
}

export function roundTo(v: number, step: number): number {
    return Math.round(v / step) * step;
}

export function quantile(values: readonly number[], q: number): number {
    const arr = values.slice().sort((a, b) => a - b);
    if (arr.length === 0) return 0;
    const idx = Math.max(0, Math.min(arr.length - 1, Math.floor(q * (arr.length - 1))));
    return arr[idx];
}
