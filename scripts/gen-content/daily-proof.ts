import { BoardModel } from '../../assets/scripts/core/BoardModel';
import { QueuePieceSource } from '../../assets/scripts/core/PieceSource';
import { collides, findDropY } from '../../assets/scripts/core/CollisionService';
import { tryRotate } from '../../assets/scripts/core/Rotator';
import { simulateLock } from '../../assets/scripts/core/Simulator';
import { placementsFor } from '../../assets/scripts/core/Solver';
import { TUNING } from '../../assets/scripts/config/GameTuning';
import { settleFragments } from '../../assets/scripts/core/GravityResolver';
import { findGroups } from '../../assets/scripts/core/MatchFinder';
import { buildDailyBoard, packDailyQueue, unpackDailyQueue } from '../../assets/scripts/core/DailyPuzzle';
import { deepStrictEqual } from 'node:assert';
import { solutionRatioRange, type DailyGoal, type DailyPuzzleData } from '../../assets/scripts/core/DailyPuzzle';

export type Move = [rotation: number, x: number];
type Puzzle = Pick<DailyPuzzleData, 'board' | 'queue' | 'goal' | 'moveLimit'>;

interface Progress { cells: number; score: number; board?: BoardModel['grid'] }

export function meetsGoal(goal: DailyGoal, progress: Progress): boolean {
    if (goal.type === 'score') return progress.score >= goal.target;
    return progress.cells >= goal.target && (goal.type !== 'dual' || progress.score >= goal.scoreTarget);
}

/** Replay from the real spawn, rotating first and moving one column per input. */
export function replayDaily(puzzle: Puzzle, moves: Move[], includeBoards = false): Progress[] {
    if (moves.length > puzzle.moveLimit || moves.length > puzzle.queue.length) throw Error('解答超出步数或牌序');
    const board = buildDailyBoard(puzzle.board);
    const source = new QueuePieceSource(puzzle.queue, board.cols);
    const dir = 1;
    const steps: Progress[] = [];
    let score = 0;
    let cells = 0;
    for (const [rotation, x] of moves) {
        const piece = source.next()!;
        piece.y = 0;
        if (collides(board, piece.cells, piece.x, piece.y, dir)) throw Error('解答出生处受阻');
        if (!Number.isInteger(rotation) || rotation < 0 || rotation > 3 || !Number.isInteger(x) || x < 0 || x >= board.cols) {
            throw Error('解答操作无效');
        }
        for (let i = 0; i < rotation; i++) {
            if (!tryRotate(piece, board, dir)) throw Error('解答旋转受阻');
        }
        while (piece.x !== x) {
            const next = piece.x + Math.sign(x - piece.x);
            if (collides(board, piece.cells, next, piece.y, dir)) throw Error('解答平移受阻');
            piece.x = next;
        }
        const y = findDropY(board, piece.cells, x, piece.y, dir);
        if (piece.cells.some(p => !board.inBounds(y + dir * p.r, x + p.c))) throw Error('解答锁定越界');
        const result = simulateLock(board, piece.cells, x, y, piece.color, piece.pid, {
            dir, specials: false,
            level: 1 + Math.floor(score / TUNING.level.threshold),
        });
        score += result.gain;
        cells += result.removedCells;
        steps.push({ cells, score, board: includeBoards ? board.clone().grid : undefined });
    }
    return steps;
}

/** Check the shipped board and the offline witness; fail with the offending day in the caller. */
export function verifyDaily(puzzle: DailyPuzzleData, moves: Move[]): void {
    const board = buildDailyBoard(puzzle.board);
    const dir = 1;
    const colors = TUNING.board.colorCount;
    const { goal } = puzzle;
    if (!['cells', 'score', 'dual'].includes(goal.type) || !Number.isInteger(goal.target) || goal.target <= 0 ||
        (goal.type === 'dual' && (!Number.isInteger(goal.scoreTarget) || goal.scoreTarget <= 0))) throw Error('目标无效');
    if (puzzle.board.length !== TUNING.board.rows || puzzle.board.some(row =>
        row.length !== TUNING.board.cols || [...row].some(c => c !== '.' && !'01234'.slice(0, colors).includes(c)))) {
        throw Error('盘面尺寸或格值无效');
    }
    if (puzzle.queue.length !== puzzle.moveLimit) {
        throw Error('牌序不足或含有无效骨牌');
    }
    deepStrictEqual(unpackDailyQueue(packDailyQueue(puzzle.queue)), puzzle.queue);
    puzzle.queue.forEach((p, index) => {
        QueuePieceSource.build(p, board.cols, index+1, board.rows, colors);
        if (p.cells && (!puzzle.threshold || index < puzzle.threshold.locks + 1)) throw Error('变化牌过早');
    });
    const stacks = puzzle.board.filter(row => /\d/.test(row));
    if (stacks.length < 2 || stacks.some((row, i) => !row.includes('.') ||
        [...row].some((cell, c) => cell === '.' && stacks[i + 1]?.[c] === '.'))) {
        throw Error('相邻堆叠行的缺口必须错开');
    }
    if (findGroups(board, TUNING.rules.minGroupSize).length ||
        settleFragments(board.clone(), dir).length) throw Error('初盘存在可消组或无支撑骨牌');
    const first = puzzle.queue[0];
    const center = QueuePieceSource.build(first, board.cols, 1).x;
    if (replayDaily(puzzle, [[0, center]])[0].cells) throw Error('居中首落触发消除');
    if (placementsFor(board, first, dir, true, null, first.x).some(p => meetsGoal(goal, replayDaily(puzzle, [[p.rotation, p.x]])[0]))) {
        throw Error('单次落子即可达标');
    }
    const { min, max } = solutionRatioRange(puzzle.difficulty);
    if (!Array.isArray(moves) || moves.length !== puzzle.solutionLength ||
        moves.length < puzzle.moveLimit * min || moves.length > puzzle.moveLimit * max) throw Error('参考解长度与难度不符');
    if (puzzle.hint?.shape !== first.shape || puzzle.hint.rotation !== moves[0][0] || puzzle.hint.x !== moves[0][1]) {
        throw Error('提示与参考解首步不符');
    }
    const steps = replayDaily(puzzle, moves);
    if (steps.findIndex(p => meetsGoal(goal, p)) !== moves.length - 1) throw Error('参考解未在记录步数首次达标');
}
