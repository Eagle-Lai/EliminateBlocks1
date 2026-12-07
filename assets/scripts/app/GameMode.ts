/**
 * 三种模式的配置入口：无尽 / 关卡 / 每日残局。
 * 只产出数据，不碰引擎。
 */
import type { DailyPuzzleData } from '../core/DailyPuzzle';
import type { TrackedGoal } from '../core/GoalTracker';
import type { PieceSpec } from '../core/PieceSource';
import type { MutationTier } from '../config/MutationTable';
import type { WechatGameVersion } from '../service/PlatformAdapter';
import { TUNING } from '../config/GameTuning';
import { WEEKLY, weeklyBoard, weeklyQueue } from '../core/WeeklyChallenge';

import { selectThreshold, type PieceThreshold } from '../core/ProgressivePieces';

export type GameModeKind = 'endless' | 'level' | 'daily' | 'weekly';

export interface LevelLike {
    threshold?: PieceThreshold;
    id: number;
    chapter: number;
    slot: number;
    name: string;
    goalType: 'score' | 'cells' | 'dual';
    scoreTarget?: number;
    opening: { colors: number; board: string[]; prefix: PieceSpec[] };
    target: number;
    star2: number;
    star3: number;
    seed: number;
}

export interface RunConfig {
    threshold?: PieceThreshold;
    mode: GameModeKind;
    seed: number;
    levelId?: number;
    dailyId?: number;
    dailyYear?: number;
    dailyDate?: string;
    firstClearPractice?: boolean;
    firstClearVersion?: WechatGameVersion;
    /** 异变 id 列表（空 = 无异变） */
    mutations: number[];
    mutationTier: MutationTier;
    /** 是否启用特殊块 */
    specials: boolean;
    /** 是否启用糖能 */
    sugar: boolean;
    /** 是否启用天赋 */
    talents: boolean;
    /** 是否采样影子 */
    shadow: boolean;
    /** 关卡/残局目标 */
    goal?: TrackedGoal;
    basicRules?: boolean;
    piecePrefix?: PieceSpec[];
    /** 残局步数上限 */
    moveLimit?: number;
    /** 初始盘面（字符画） */
    initialBoard?: string[];
    /** 固定牌序（残局） */
    pieceQueue?: PieceSpec[];
    colorCount: number;
    minGroupSize: number;
    /** 关卡名（HUD 用） */
    title: string;
    /** 星级门槛 */
    star2?: number;
    star3?: number;
    /** 石块关：开局铺石块数量 */
    stoneCount?: number;
    stoneSeed?: number;
    /** 残局提示首步（P2） */
    hint?: { shape: number; rotation: number; x: number };
}

export interface LevelResult {
    score: number;
    stars: number;
    goalDone: boolean;
    levelId: number;
}

export function weeklyConfig(): RunConfig {
    return {
        mode: 'weekly', seed: WEEKLY.seed, mutations: [], mutationTier: 'light',
        specials: true, sugar: false, talents: false, shadow: false,
        initialBoard: weeklyBoard(), pieceQueue: weeklyQueue(), moveLimit: WEEKLY.pieces,
        colorCount: TUNING.board.colorCount, minGroupSize: TUNING.rules.minGroupSize,
        title: '本周挑战 · 特殊方块',
    };
}

export function endlessConfig(seed: number): RunConfig {
    const threshold = selectThreshold(seed, TUNING.progressive.endless);
    return {
        mode: 'endless',
        threshold: { ...threshold, locks: Math.min(threshold.locks, TUNING.progressive.endlessChanceTiers[0].firstLock - 1) },
        seed,
        mutations: [],
        mutationTier: 'light',
        specials: TUNING.modes.endlessHasSpecials,
        sugar: true,
        talents: TUNING.modes.endlessHasTalents,
        shadow: true,
        colorCount: TUNING.board.colorCount,
        minGroupSize: TUNING.rules.minGroupSize,
        title: '无尽模式',
    };
}

export function levelConfig(level: LevelLike): RunConfig {
    return {
        mode: 'level',
        threshold: level.threshold ?? selectThreshold(level.seed, level.target <= (level.goalType === 'score' ? 400 : 20) ? TUNING.progressive.short : TUNING.progressive.standard),
        seed: level.seed,
        levelId: level.id,
        mutations: [],
        mutationTier: 'light',
        basicRules: true,
        specials: false,
        sugar: false,
        talents: false,
        initialBoard: level.opening.board,
        piecePrefix: level.opening.prefix,
        shadow: false,
        goal: {
            type: level.goalType,
            target: level.target,
            scoreTarget: level.scoreTarget,
        },
        colorCount: level.opening.colors,
        minGroupSize: TUNING.rules.minGroupSize,
        title: level.name,
        star2: level.star2,
        star3: level.star3,
    };
}

export function dailyConfig(
    puzzle: Pick<DailyPuzzleData, 'id' | 'moveLimit' | 'goal' | 'board' | 'queue'> & { hint?: DailyPuzzleData['hint']; threshold?: PieceThreshold },
    puzzleYear = new Date().getFullYear(),
): RunConfig {
    return {
        mode: 'daily',
        threshold: puzzle.threshold ?? selectThreshold(puzzle.id, TUNING.progressive.short),
        seed: puzzle.id * 104729,
        dailyId: puzzle.id,
        dailyYear: puzzleYear,
        mutations: [],
        basicRules: true,
        mutationTier: 'light',
        specials: false,
        sugar: false,
        talents: false,
        shadow: false,
        goal: puzzle.goal,
        moveLimit: puzzle.moveLimit,
        initialBoard: puzzle.board,
        pieceQueue: puzzle.queue,
        hint: puzzle.hint ?? undefined,
        colorCount: TUNING.board.colorCount,
        minGroupSize: TUNING.rules.minGroupSize,
        title: '每日残局',
    };
}

/** 星级：score 目标按 1.4 / 2.0 倍；其他目标按 base*m 的 1.2 / 1.8 倍（由关卡表预先算好） */
export function starsFor(score: number, goal: TrackedGoal, star2: number, star3: number): number {
    if (score >= star3) return 3;
    if (score >= star2) return 2;
    if (goal.type === 'score') return score >= goal.target ? 1 : 0;
    return 1;
}
