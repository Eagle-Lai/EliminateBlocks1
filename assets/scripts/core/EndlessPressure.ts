import { TUNING } from '../config/GameTuning';
import { Rng } from '../utils/Rng';
import type { BlockData, BoardModel } from './BoardModel';
import { riseGapColumns, insertFrostRow, type MutationEvent } from './MutationRuntime';

/** 复活缓冲跳过期间的升行，之后继续按原落块节奏升行。 */
export function nextEndlessRise(fromLock: number, revivedAt: number | null) {
    const { tiers, reviveGraceLocks } = TUNING.endlessPressure;
    const resume = revivedAt === null ? fromLock : Math.max(fromLock, revivedAt + reviveGraceLocks + 1);
    for (let i = 0; i < tiers.length; i++) {
        const tier = tiers[i];
        const lock = tier.firstRise + Math.ceil(Math.max(0, resume - tier.firstRise) / tier.every) * tier.every;
        if (i === tiers.length - 1 || lock < tiers[i + 1].firstRise) {
            return { lock, gaps: tier.gaps };
        }
    }
    throw new Error('Missing endless pressure tier');
}

export function endlessRisePreview(seed: number, cols: number, locks: number, revivedAt: number | null) {
    const rise = nextEndlessRise(locks + 1, revivedAt);
    const remaining = rise.lock - locks;
    if (remaining > TUNING.endlessPressure.previewLocks) return null;
    const gaps: number[] = [];
    endlessRiseRow(seed, cols, rise).forEach((block, col) => { if (!block) gaps.push(col); });
    return { remaining, gaps };
}

/** 预告和落定使用同一行，查看预告不会推进出牌随机数。 */
export function endlessRiseRow(seed: number, cols: number, rise: ReturnType<typeof nextEndlessRise>): (BlockData | null)[] {
    const rng = new Rng(seed ^ Math.imul(rise.lock, 0x9e3779b1));
    const holes = riseGapColumns(cols, rise.gaps, rng);
    const palette = Array.from({ length: TUNING.board.colorCount }, (_, color) => color);
    for (let i = palette.length - 1; i > 0; i--) {
        const j = rng.int(i + 1);
        [palette[i], palette[j]] = [palette[j], palette[i]];
    }
    let colorIndex = 0;
    return Array.from({ length: cols }, (_, col) => {
        if (holes.has(col)) return null;
        // 升行与镜像异变互斥。每格用独立的负奇数来源，避免与开局预置格或落块合并。
        const pid = -2 * ((rise.lock - 1) * cols + col) - 3;
        return { type: palette[colorIndex++ % palette.length], pid };
    });
}

export function endlessRiseEvents(board: BoardModel, seed: number, lock: number, revivedAt: number | null): MutationEvent[] {
    const rise = nextEndlessRise(lock, revivedAt);
    if (rise.lock !== lock) return [];
    return [insertFrostRow(board, endlessRiseRow(seed, board.cols, rise))];
}
