/**
 * 内容求解器：beam search + 贪心机器人。
 * 用途：生成每日残局的可解证明、校验正式关卡目标可达性。
 * 与运行时共享 Simulator，因此"求解通过"等于"游戏内可复现"。
 */
import type { BoardModel } from './BoardModel';
import type { RunConfig } from '../app/GameMode';
import type { TrackedGoal } from './GoalTracker';
import type { PieceSpec } from './PieceSource';
import { placementsFor, type Placement } from './PiecePlacement';
import { TUNING } from '../config/GameTuning';
import { applyBurst, lastLockCell, simulateLock, simulateSettle, type SimLockResult } from './Simulator';
import { MutationRuntime } from './MutationRuntime';
import { PieceFactory } from './PieceFactory';
import { SugarEnergy } from './SugarEnergy';
import { TalentService } from './TalentService';
import { settleFragments } from './GravityResolver';
import type { MutationTier } from '../config/MutationTable';
import { drawStage, progressStage, visiblyDifferent } from './ProgressivePieces';
import { endlessRiseEvents } from './EndlessPressure';
import { Rng } from '../utils/Rng';

export { placementsFor, type Placement } from './PiecePlacement';

export interface SolveAction {
    shape: number;
    color: number;
    rotation: number;
    x: number;
}

export interface SolveResult {
    solved: boolean;
    goalValue: number;
    score: number;
    steps: number;
    actions: SolveAction[];
    board: BoardModel;
    nodes: number;
}

export interface SolveOptions {
    basicRules?: boolean;
    beamWidth?: number;
    allowRotate?: boolean;
    maxSteps?: number;
    minSteps?: number;
    dir?: 1 | -1;
    minGroupSize?: number;
}

export function goalDelta(
    goal: TrackedGoal,
    result: SimLockResult,
    extra: { bursts: number } = { bursts: 0 },
): number {
    switch (goal.type) {
        case 'cells':
        case 'dual':
            return result.removedCells;
        case 'score':
            return result.gain;
        case 'rows':
            return result.rows;
        case 'color':
            return result.removed.filter((b) => b.kind !== 'stone' && b.type === (goal.color ?? 0)).length;
        case 'stone':
            return result.removed.filter((b) => b.kind === 'stone').length;
        case 'special':
            return result.specials;
        case 'burst':
            return extra.bursts;
        default:
            return 0;
    }
}

/** 盘面启发值：越低越平越好（负分越小越好） */
export function boardScore(board: BoardModel, dir: 1 | -1 = 1): number {
    let heightSum = 0;
    let holes = 0;
    for (let c = 0; c < board.cols; c++) {
        let firstFilled = -1;
        for (let r = 0; r < board.rows; r++) {
            if (board.get(dir === 1 ? r : board.rows - 1 - r, c)) {
                firstFilled = r;
                break;
            }
        }
        if (firstFilled < 0) continue;
        heightSum += board.rows - firstFilled;
        for (let r = firstFilled + 1; r < board.rows; r++) {
            if (!board.get(dir === 1 ? r : board.rows - 1 - r, c)) holes++;
        }
    }
    // 接近填满的行更有价值（帮助 rows 目标）
    let rowPotential = 0;
    for (let r = 0; r < board.rows; r++) {
        let filled = 0;
        for (let c = 0; c < board.cols; c++) if (board.get(r, c)) filled++;
        if (filled >= board.cols - 3) rowPotential += (filled - (board.cols - 4)) * 4;
    }
    return -heightSum * 2 - holes * 6 + rowPotential;
}

interface Beam {
    board: BoardModel;
    score: number;
    goalValue: number;
    actions: SolveAction[];
    rank: number;
    sugar: number;
}

/** Beam search：对固定队列求解目标 */
export function solveGoal(
    initial: BoardModel,
    queue: readonly PieceSpec[],
    goal: TrackedGoal,
    opts: SolveOptions = {},
): SolveResult {
    const beamWidth = opts.beamWidth ?? 32;
    const dir = opts.dir ?? 1;
    const allowRotate = opts.allowRotate !== false;
    const maxSteps = Math.min(opts.maxSteps ?? queue.length, queue.length);

    let beams: Beam[] = [{ board: initial.clone(), score: 0, goalValue: 0, actions: [], rank: 0, sugar: 0 }];
    let nodes = 0;
    let best: Beam = beams[0];

    if (goal.type === 'score' && goal.target <= 0) {
        return { solved: true, goalValue: 0, score: 0, steps: 0, actions: [], board: initial.clone(), nodes };
    }

    for (let step = 0; step < maxSteps; step++) {
        const spec = queue[step];
        const next: Beam[] = [];
        for (const beam of beams) {
            const placements = placementsFor(beam.board, spec, dir, allowRotate, null, spec.x);
            for (const placement of placements) {
                nodes++;
                const board = beam.board.clone();
                const result = simulateLock(
                    board,
                    placement.cells,
                    placement.x,
                    placement.y,
                    spec.color,
                    step + 1,
                    {
                        dir,
                        minGroupSize: opts.minGroupSize,
                        skipKinds: ['stone', 'brittle'],
                        specials: !opts.basicRules,
                        level: 1 + Math.floor(beam.score / TUNING.level.threshold),
                    },
                );
                let score = beam.score + result.gain;
                let sugar = 0;
                if (!opts.basicRules) {
                    const energy = new SugarEnergy();
                    energy.restore(beam.sugar, 0);
                    if (energy.full) score += TUNING.sugar.lockBonus;
                    energy.add(result.removedCells, result.chainSum);
                    sugar = energy.value;
                }
                const goalValue = goal.type === 'score' ? score : beam.goalValue + goalDelta(goal, result);
                const actions = beam.actions.concat({
                    shape: spec.shape,
                    color: spec.color,
                    rotation: placement.rotation,
                    x: placement.x,
                });
                if (goalValue >= goal.target && (goal.type !== 'dual' || score >= goal.scoreTarget!)) {
                    if (step + 1 < (opts.minSteps ?? 0)) continue;
                    return { solved: true, goalValue, score, steps: step + 1, actions, board, nodes };
                }
                next.push({ board, score, goalValue, actions, rank: boardScore(board, dir) + score * 0.02, sugar });
            }
        }
        if (next.length === 0) break;
        next.sort((a, b) => {
            if (b.goalValue !== a.goalValue) return b.goalValue - a.goalValue;
            return b.rank - a.rank;
        });
        beams = next.slice(0, beamWidth);
        best = beams[0];
    }

    return {
        solved: false,
        goalValue: best.goalValue,
        score: best.score,
        steps: best.actions.length,
        actions: best.actions,
        board: best.board,
        nodes,
    };
}

/**
 * 贪心机器人：每锁枚举全部落点，按（盘面健康 + 即时收益 + 目标进度）选最优。
 * 糖能满时自动释放（Lv1 清最多颜色；第 2/3 次带一圈），这样才能评估 burst 目标。
 */

export type BotAction = { type: 'lock'; rotation: number; x: number } | { type: 'burst'; color: number };

export class GreedyBot {
    constructor(
        private readonly seed: number,
        private readonly opts: { strategySeed?: number; rankPlacement?: (board: BoardModel, result: SimLockResult) => number; config?: RunConfig; dir?: 1 | -1; minGroupSize?: number; mutationId?: number; tier?: MutationTier; prefix?: PieceSpec[]; specials?: boolean; sugar?: boolean } = {},
    ) {}

    static playLevel(config: RunConfig, board: BoardModel, locks = 120, strategySeed?: number) {
        const bot = new GreedyBot(config.seed, { config, strategySeed, mutationId: config.mutations[0], tier: config.mutationTier,
            minGroupSize: config.minGroupSize, prefix: config.piecePrefix, specials: config.specials, sugar: config.sugar });
        return bot.play(board, locks, config.goal!, config.colorCount);
    }

    play(initial: BoardModel, locks: number, goal: TrackedGoal, colorCount = 5) {
        const rng = new Rng(this.seed);
        const strategy = this.opts.strategySeed === undefined ? null : new Rng(this.opts.strategySeed);
        const mutation = this.opts.mutationId ? new MutationRuntime(this.opts.mutationId, this.opts.tier ?? 'standard', rng) : null;
        const board = initial.clone();
        const dir = mutation?.dir ?? this.opts.dir ?? 1;
        const config = this.opts.config;
        const source = new PieceFactory(rng, board.cols, mutation?.colorCount || colorCount, this.opts.prefix, board.rows, config?.mode);
        const drawContext = config?.mode === 'endless' && !mutation && dir === 1
            ? { board, minGroupSize: config.minGroupSize } : undefined;
        const sugar = new SugarEnergy();
        const talents = new TalentService();
        const actions: BotAction[] = [];
        let groups = 0;
        let goalValue = 0;
        let score = 0;
        let steps = 0;
        let nextPiece = source.next(-1, steps, drawContext);
        let cleared = 0;
        let unlockHand: number | null = null;
        let previewHand: number | null = null;
        let variationHand: number | null = null;
        const stage = () => {
            if (!config?.threshold) return -1;
            const ratio = Math.min(goalValue / goal.target, goal.type === 'dual' ? score / goal.scoreTarget! : 1);
            return drawStage(config.threshold, score, steps, progressStage(config, score, steps, ratio));
        };
        const done = () => goalValue >= goal.target && (goal.type !== 'dual' || score >= goal.scoreTarget!);
        const finish = (topOut = false) => ({ done: done(), goalValue, score, cleared, steps, topOut, bursts: sugar.bursts, unlockHand, previewHand, variationHand, actions });
        const options = () => ({
            dir, minGroupSize: mutation?.minGroupSize || this.opts.minGroupSize,
            specials: this.opts.specials ?? true, level: 1 + Math.floor(score / TUNING.level.threshold),
            deferredGravity: !!mutation?.deferredEvery,
        });
        const count = (res: SimLockResult) => {
            groups += res.groups;
            cleared += res.removedCells;
            goalValue += goalDelta(goal, res);
            score += res.gain;
        };
        for (let i = 0; i < locks; i++) {
            const piece = nextPiece;
            // The preview is drawn before the mutation and talent RNG for this lock.
            nextPiece = source.next(stage(), steps, drawContext);
            const mirrorColor = mutation?.params.independentColor ? rng.int(colorCount) : piece.color;
            const placements = placementsFor(board, piece, dir, true, mutation, piece.x);
            if (!placements.length) return finish(true);
            if (nextPiece.shapeIndex < 0 && previewHand === null && visiblyDifferent(nextPiece.cells, nextPiece.color)) previewHand = steps;
            if (piece.shapeIndex < 0 && variationHand === null && visiblyDifferent(piece.cells, piece.color)) variationHand = steps + 1;

            // Release between locks while the current piece is still in play.
            const burst = sugar.full && goal.type !== 'rows';
            if (burst) {
                const level = sugar.consume();
                const color = SugarEnergy.targetColor(board);
                actions.push({ type: 'burst', color });
                const cells = applyBurst(board, color, level >= 2 ? TUNING.sugar.burstRadius : 0, blocks => {
                    if (goal.type === 'color') goalValue += blocks.filter(b => b.type === goal.color).length;
                    if (goal.type === 'stone') goalValue += blocks.filter(b => b.kind === 'stone').length;
                }, dir);
                const bonus = cells.length * 5 * level;
                score += bonus;
                if (goal.type === 'score') goalValue += bonus;
                if (goal.type === 'burst') goalValue++;
                count(simulateSettle(board, { ...options(), afterBurst: true }));
                if (done()) return finish();
            }
            const candidates = burst ? placementsFor(board, piece, dir, true, mutation) : placements;
            let best: { board: BoardModel; result: SimLockResult; rank: number; placement: Placement } | undefined;
            for (const p of candidates) {
                const probe = board.clone();
                if (mutation?.mirrors) {
                    const mirror = mutation.mirrorOf(p.cells, p.x, board.cols);
                    for (const c of mirror.cells) probe.set(p.y + dir * c.r, mirror.x + c.c, { type: mutation.params.independentColor ? mirrorColor : c.color ?? piece.color, pid: -2 * piece.pid - 1 });
                }
                const res = simulateLock(probe, p.cells, p.x, p.y, piece.color, piece.pid, options());
                let rank = this.opts.rankPlacement?.(probe, res) ??
                    (boardScore(probe, dir) + res.gain * 0.05 + goalDelta(goal, res) * 120);
                if (!this.opts.rankPlacement && goal.type === 'rows') {
                    // Preserve near-complete rows even when a tempting color clear would dismantle them.
                    let rankedBoard = probe;
                    let rows = res.rows;
                    if (mutation?.deferredEvery && (steps + 1) % mutation.deferredEvery === 0) {
                        // 本锁会触发逆流塌陷，用塌陷后的行数和地形选择落点。
                        rankedBoard = probe.clone();
                        settleFragments(rankedBoard, dir);
                        rows += simulateSettle(rankedBoard, { ...options(), anchor: lastLockCell(p.cells, p.x, p.y, dir) }).rows;
                    }
                    let potential = 0;
                    for (const row of rankedBoard.grid) {
                        const filled = row.reduce((n, block) => n + Number(!!block), 0);
                        potential += filled * filled;
                    }
                    rank = rows * 10000 + potential + boardScore(rankedBoard, dir) * 3;
                }
                // Optional alternate legal play styles for star calibration. Never consume the piece RNG.
                if (strategy) rank += strategy.next() * 800 * (goal.type === 'score' ? 20 : 1);
                if (!best || rank > best.rank) best = { board: probe, result: res, rank, placement: p };
            }
            if (!best) return finish(true);
            actions.push({ type: 'lock', rotation: best.placement.rotation, x: best.placement.x });
            board.copyFrom(best.board);
            steps++;
            count(best.result);
            if (unlockHand === null && stage() >= 0) unlockHand = steps;
            if (sugar.full) {
                score += TUNING.sugar.lockBonus;
                if (goal.type === 'score') goalValue += TUNING.sugar.lockBonus;
            }
            if (this.opts.sugar !== false) sugar.add(best.result.removedCells, best.result.chainSum);
            if (done()) return finish();
            const events = mutation?.onLock(board, steps, piece.color) ??
                (config?.mode === 'endless' ? endlessRiseEvents(board, config.seed, steps, null) : []);
            for (const event of events) {
                if (event.type === 'frostRain' && event.pushedOut > 0) return { ...finish(true), done: false };
                if (event.type === 'backflowFlush' || event.type === 'frostRain' || (event.type === 'magnet' && event.shifted)) {
                    if (event.type === 'backflowFlush') settleFragments(board, dir);
                    const p = best.placement;
                    const res = simulateSettle(board, { ...options(), specials: event.type !== 'frostRain', anchor: lastLockCell(p.cells, p.x, p.y, dir) });
                    count(res);
                    sugar.add(res.removedCells, res.chainSum);
                }
            }
            if (done()) return finish();
            if (mutation && talents.shouldOffer(groups)) {
                talents.offer(rng, false, { allowHints: false, allowStoneBonus: goal.type === 'stone' });
                talents.skip();
            }
        }
        return finish();
    }
}
