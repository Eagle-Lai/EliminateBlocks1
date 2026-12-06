import { TUNING } from '../config/GameTuning';
import { Rng } from '../utils/Rng';
import { BoardModel } from './BoardModel';
import { collides, findDropY } from './CollisionService';
import { generateQueue, QueuePieceSource } from './PieceSource';
import { tryRotate } from './Rotator';
import { simulateLock } from './Simulator';

export const WEEKLY = {
    id: '2026-12-06-specials',
    version: 1,
    opens: Date.UTC(2026, 11, 5, 16),
    closes: Date.UTC(2026, 11, 12, 16),
    seed: 205617,
    pieces: 24,
    scoring: 'specials-v1',
    ruleText: '连成四格可造出特殊块，下次消到它会触发效果。',
    maxActions: 2048,
} as const;

export function weeklyBoard(): string[] {
    return [...Array<string>(15).fill('..........'), '.00.......'];
}

export function weeklyQueue() {
    return [{ shape: 0, color: 0, x: 3 }, ...generateQueue(new Rng(WEEKLY.seed), WEEKLY.pieces - 1, TUNING.board.colorCount)];
}

export type WeeklyAction = 'L' | 'R' | 'D' | 'T' | '!';

export interface WeeklyReplay {
    version: number;
    challenge: string;
    actions: string;
}

export function weeklyWindow(now: number): boolean {
    return now >= WEEKLY.opens && now < WEEKLY.closes;
}

export function replayWeekly(replay: WeeklyReplay) {
    if (replay?.challenge !== WEEKLY.id || replay.version !== WEEKLY.version) throw new Error('Challenge version mismatch');
    if (typeof replay.actions !== 'string' || replay.actions.length > WEEKLY.maxActions || !/^[LRDT!]+$/.test(replay.actions))
        throw new Error('Invalid challenge actions');
    const board = BoardModel.fromPattern(weeklyBoard());
    const source = new QueuePieceSource(weeklyQueue(), board.cols, board.rows);
    let piece = source.next();
    let locks = 0;
    let score = 0;
    for (const action of replay.actions) {
        if (!piece) throw new Error('Action after round ended');
        if (action === '!') {
            const y = findDropY(board, piece.cells, piece.x, piece.y);
            if (!piece.cells.every(cell => board.inBounds(y + cell.r, piece.x + cell.c))) {
                piece = null;
                continue;
            }
            const result = simulateLock(board, piece.cells, piece.x, y, piece.color, piece.pid, {
                specials: true, level: 1 + Math.floor(score / TUNING.level.threshold),
            });
            score += result.gain;
            locks++;
            piece = source.next();
            if (piece && collides(board, piece.cells, piece.x, piece.y)) piece = null;
        } else if (action === 'T') {
            if (!tryRotate(piece, board)) throw new Error('Illegal rotation');
        } else {
            const x = piece.x + (action === 'L' ? -1 : action === 'R' ? 1 : 0);
            const y = piece.y + (action === 'D' ? 1 : 0);
            if (collides(board, piece.cells, x, y)) throw new Error('Illegal movement');
            piece.x = x;
            piece.y = y;
        }
    }
    if (piece) throw new Error('Incomplete challenge');
    return { locks, score, board: board.dump() };
}
