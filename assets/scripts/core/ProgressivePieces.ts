import { TUNING } from '../config/GameTuning';
import { SHAPES, type Cell } from '../config/PieceShapeTable';
import type { RunConfig } from '../app/GameMode';
import type { PieceSpec } from './PieceSource';
import { Rng } from '../utils/Rng';

function footprint(cells: readonly Cell[]): string {
    return cells.map(p => p.r + ',' + p.c).sort().join(';');
}
const baseOutlines = new Set(SHAPES.reduce<string[]>((keys, shape) =>
    keys.concat(shape.rotations.map(footprint)), []));

export function visiblyDifferent(cells: readonly Cell[], color: number): boolean {
    return cells.length !== 4 || cells.some(p => (p.color ?? color) !== (cells[0].color ?? color)) ||
        !baseOutlines.has(footprint(cells));
}

export interface PieceThreshold { score: number; locks: number }

export function selectThreshold(seed: number, preset: { score: number; minLocks: number; maxLocks: number }): PieceThreshold {
    const rng = new Rng(seed ^ 0x4c6f636b);
    return { score: preset.score, locks: preset.minLocks + rng.int(preset.maxLocks - preset.minLocks + 1) };
}

export function progressStage(config: RunConfig, score: number, locks: number, goalRatio: number): number {
    const ratio = config.mode === 'daily' ? locks / (config.moveLimit || 1) : goalRatio;
    return Math.min(3, Math.max(0, config.mode === 'endless'
        ? Math.floor(score / TUNING.level.threshold) : Math.floor(ratio * 4)));
}

export function drawStage(threshold: PieceThreshold, score: number, locks: number, stage: number): number {
    return score >= threshold.score || locks >= threshold.locks ? stage : -1;
}

export function endlessVariationChance(lock: number): number | undefined {
    const tiers = TUNING.progressive.endlessChanceTiers;
    for (let i = tiers.length - 1; i >= 0; i--) {
        if (lock >= tiers[i].firstLock) return tiers[i].chance;
    }
    return undefined;
}

function weighted(rng: Rng, weights: readonly number[]): number {
    let ticket = rng.next() * weights.reduce((sum, n) => sum + n, 0);
    for (let i = 0; i < weights.length; i++) {
        ticket -= weights[i];
        if (ticket < 0) return i;
    }
    return weights.length - 1;
}

/** Grow a connected polyomino. Only candidates fitting the empty spawn area participate. */
export function variation(rng: Rng, stage: number, paletteSize: number, cols: number, rows: number): PieceSpec {
    if (!Number.isInteger(stage) || stage < 0 || stage >= TUNING.progressive.chance.length ||
        !Number.isInteger(paletteSize) || paletteSize < 1 || paletteSize > TUNING.board.colorCount ||
        !Number.isInteger(cols) || cols < 1 || !Number.isInteger(rows) || rows < 1) {
        throw Error('Invalid variation settings');
    }
    const tier = stage >= 2 ? 1 : 0;
    const weights = TUNING.progressive;
    const size = 1 + weighted(rng, weights.sizes[tier].slice(0, cols * rows));
    const cells: Cell[] = [{ r: 0, c: 0 }];
    while (cells.length < size) {
        const options = new Map<string, Cell>();
        for (const p of cells) {
            for (const [r, c] of [[p.r-1, p.c], [p.r+1, p.c], [p.r, p.c-1], [p.r, p.c+1]]) {
                if (cells.some(q => q.r === r && q.c === c)) continue;
                if (cells.some(q => Math.abs(q.r - r) >= rows || Math.abs(q.c - c) >= cols)) continue;
                options.set(r + ',' + c, { r, c });
            }
        }
        cells.push(rng.pick(Array.from(options.values())));
    }
    const top = Math.min(...cells.map(p => p.r));
    const left = Math.min(...cells.map(p => p.c));
    const limit = Math.min(size, paletteSize);
    let count = 1 + weighted(rng, weights.colors[tier].slice(0, limit));
    if (count === 3) while (count < limit && rng.next() < 0.35) count++;
    const palette = Array.from({ length: paletteSize }, (_, i) => i);
    const shades: number[] = [];
    for (let i = 0; i < count; i++) shades.push(palette.splice(rng.int(palette.length), 1)[0]);
    const colors = cells.map((_, i) => i < count ? shades[i] : rng.pick(shades));
    for (let i = size - 1; i > 0; i--) {
        const j = rng.int(i + 1);
        [colors[i], colors[j]] = [colors[j], colors[i]];
    }
    return { shape: -1, color: colors[0], cells: cells.map((p, i) => ({ r: p.r - top, c: p.c - left, color: colors[i] })) };
}
