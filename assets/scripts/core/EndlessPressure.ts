import { TUNING } from '../config/GameTuning';
import { Rng } from '../utils/Rng';
import type { BoardModel } from './BoardModel';
import { buildFrostRow, insertFrostRow, type MutationEvent } from './MutationRuntime';

const tiers = TUNING.endlessPressure.tiers;

export function endlessPressureTier(lock: number) {
    for (let i = tiers.length - 1; i >= 0; i--) {
        if (lock >= tiers[i].firstLock) return tiers[i];
    }
    return undefined;
}

export function endlessTimeTier(activeMs: number) {
    const timed = TUNING.endlessPressure.timed;
    for (let i = timed.length - 1; i >= 0; i--) {
        if (activeMs >= timed[i].activeMs) return timed[i];
    }
    return undefined;
}

/** 出牌时确定本手规则。前十块与复活缓冲优先于时间档。 */
export function nextEndlessRise(fromLock: number, revivedAt: number | null, turnStartMs = 0) {
    const resume = revivedAt === null ? 0 : revivedAt + TUNING.endlessPressure.reviveGraceLocks + 1;
    const timed = endlessTimeTier(turnStartMs);
    if (timed) {
        const first = Math.max(resume, tiers[0].firstRise);
        const lock = first + Math.ceil(Math.max(0, fromLock - first) / timed.every) * timed.every;
        return { lock, gaps: endlessPressureTier(lock)!.gaps, anchored: true };
    }
    for (let i = 0; i < tiers.length; i++) {
        const tier = tiers[i];
        const first = Math.max(resume, tier.firstRise);
        const lock = first + Math.ceil(Math.max(0, fromLock - first) / tier.every) * tier.every;
        if (i === tiers.length - 1 || lock < tiers[i + 1].firstLock) {
            return { lock, gaps: tier.gaps, anchored: lock >= TUNING.endlessPressure.anchoredFromLock };
        }
    }
    throw new Error('Missing endless pressure tier');
}

/** 预告和落定使用同一行，查看预告不会推进出牌随机数。 */
export function endlessFrostRow(seed: number, cols: number, rise: ReturnType<typeof nextEndlessRise>) {
    const row = buildFrostRow(cols, rise.gaps, new Rng(seed ^ Math.imul(rise.lock, 0x9e3779b1)));
    if (rise.anchored) {
        for (const stone of row) if (stone) stone.anchored = true;
    }
    return row;
}

export function endlessRiseEvents(board: BoardModel, seed: number, lock: number, revivedAt: number | null, turnStartMs = 0): MutationEvent[] {
    const rise = nextEndlessRise(lock, revivedAt, turnStartMs);
    if (rise.lock !== lock) return [];
    return [insertFrostRow(board, endlessFrostRow(seed, board.cols, rise))];
}
