/**
 * 每日残局：题目结构、日历映射、步数与目标规则。
 * 同一天所有人同题（day-of-year 取题）；2 月 29 日复用 2 月 28 日。
 */
import type { PieceThreshold } from './ProgressivePieces';
import { BoardModel } from './BoardModel';
import { QueuePieceSource, type PieceSpec } from './PieceSource';

export type DailyDifficulty = 'easy' | 'medium' | 'mediumPlus' | 'hard';

export type DailyGoal =
    | { type: 'cells' | 'score'; target: number }
    | { type: 'dual'; target: number; scoreTarget: number };

export interface DailyHint {
    shape: number;
    rotation: number;
    x: number;
}

export interface DailyPuzzleData {
    id: number;
    dayOfYear: number;
    month: number;
    day: number;
    difficulty: DailyDifficulty;
    moveLimit: number;
    goal: DailyGoal;
    board: string[];
    queue: PieceSpec[];
    threshold?: PieceThreshold;
    solutionLength: number;
    hint: DailyHint | null;
    verified: boolean;
}

/** In the built-in 10-column puzzle pack, "~" stands for ten empty cells. */
export function unpackDailyBoard(packed: string): string[] {
    const cells = packed.replace(/~/g, '..........');
    const rows: string[] = [];
    for (let i = 0; i < cells.length; i += 10) rows.push(cells.slice(i, i + 10));
    return rows;
}

/** 缺口上方的格子与同一对中有底部支撑的邻格组成横向双格骨牌。 */
export function buildDailyBoard(rows: readonly string[]): BoardModel {
    const board = BoardModel.fromPattern(rows);
    for (let r = 0; r < board.rows - 1; r++) {
        for (let c = 0; c < board.cols; c++) {
            const block = board.get(r, c);
            if (!block || block.kind || board.get(r + 1, c)) continue;
            const neighbour = c % 2 === 0 ? c + 1 : c - 1;
            const support = board.get(r, neighbour);
            if (support && !support.kind && board.get(r + 1, neighbour)) block.pid = support.pid;
        }
    }
    return board;
}

/** Old packs contain pairs of digits. Extended packs delimit pieces, with r/c/color triples for custom cells. */
export function packDailyQueue(queue: readonly PieceSpec[]): string {
    for (const p of queue) QueuePieceSource.build(p, 10, 1);
    // Relative coordinates outside the compact alphabet retain their signed offsets.
    if (queue.some(p => p.cells?.some(c => c.r < 0 || c.r >= 16 || c.c < 0 || c.c >= 10))) return '~' + JSON.stringify(queue);
    if (queue.every(p => p.shape >= 0 && p.x === undefined)) return queue.map(p => '' + p.shape + p.color).join('');
    return '!' + queue.map(p => {
        const body = p.cells ? '-' + p.color + p.cells.map(c =>
            c.r.toString(36) + c.c.toString(36) + c.color).join('') : '' + p.shape + p.color;
        return body + (p.x === undefined ? '' : '@' + p.x);
    }).join('/');
}
export function unpackDailyQueue(packed: string): PieceSpec[] {
    if (packed.startsWith('~')) {
        const specs = JSON.parse(packed.slice(1));
        if (!Array.isArray(specs)) throw Error('Invalid daily queue');
        for (const spec of specs) QueuePieceSource.build(spec, 10, 1);
        return specs;
    }
    if (packed.startsWith('!')) {
        return packed.slice(1).split('/').map(token => {
            const match = /^([0-6][0-4]|-[0-4](?:[0-9a-f][0-9][0-4])+)(?:@([0-9]))?$/.exec(token);
            if (!match) throw Error('Invalid extended daily queue');
            const body = match[1];
            const spec: PieceSpec = { shape: body[0] === '-' ? -1 : Number(body[0]), color: Number(body[1]) };
            if (spec.shape === -1) {
                spec.cells = [];
                for (let i = 2; i < body.length; i += 3) {
                    spec.cells.push({ r: parseInt(body[i], 36), c: Number(body[i+1]), color: Number(body[i+2]) });
                }
            }
            if (match[2] !== undefined) spec.x = Number(match[2]);
            QueuePieceSource.build(spec, 10, 1);
            return spec;
        });
    }
    if (!/^(?:[0-6][0-4])*$/.test(packed)) throw Error('Invalid daily queue');
    const queue: PieceSpec[] = [];
    for (let i = 0; i < packed.length; i += 2) {
        queue.push({ shape: Number(packed[i]), color: Number(packed[i + 1]) });
    }
    return queue;
}

export const DIFFICULTY_MOVE_LIMIT: Record<DailyDifficulty, number> = {
    easy: 10,
    medium: 8,
    mediumPlus: 7,
    hard: 6,
};

export const DIFFICULTY_ORDER: readonly DailyDifficulty[] = ['easy', 'medium', 'mediumPlus', 'hard'];

/** 星期一=0 ... 星期日=6（与 Date.getDay 的 0=周日对齐转换） */
export function mondayIndex(dow: number): number {
    return (dow + 6) % 7;
}

export function difficultyForWeekday(dow: number): DailyDifficulty {
    const i = mondayIndex(dow);
    if (i <= 1) return 'easy';
    if (i <= 3) return 'medium';
    if (i === 4) return 'mediumPlus';
    return 'hard';
}

export function moveLimitForWeekday(dow: number): number {
    return DIFFICULTY_MOVE_LIMIT[difficultyForWeekday(dow)];
}

/** 解长比例区间：易 ≤0.6×步数，中 ≤0.8×，难 ≤1.0×；且 ≥0.3× */
export function solutionRatioRange(difficulty: DailyDifficulty): { min: number; max: number } {
    switch (difficulty) {
        case 'easy':
            return { min: 0.3, max: 0.6 };
        case 'medium':
            return { min: 0.3, max: 0.8 };
        case 'mediumPlus':
            return { min: 0.3, max: 0.9 };
        case 'hard':
            return { min: 0.3, max: 1.0 };
        default:
            return { min: 0.3, max: 1.0 };
    }
}

/** day-of-year（1–365）→ 月/日（2027 非闰年） */
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function monthDayFromDayOfYear(dayOfYear: number): { month: number; day: number } {
    let remaining = Math.max(1, Math.min(365, dayOfYear));
    for (let m = 0; m < MONTH_DAYS.length; m++) {
        if (remaining <= MONTH_DAYS[m]) return { month: m + 1, day: remaining };
        remaining -= MONTH_DAYS[m];
    }
    return { month: 12, day: 31 };
}

export function dayOfYearFromDate(date: Date): number {
    const month = date.getMonth();
    const earlierDays = MONTH_DAYS.slice(0, month).reduce((sum, days) => sum + days, 0);
    return earlierDays + Math.min(date.getDate(), MONTH_DAYS[month]);
}

/** 本地日期键（存档用；时钟回拨只会重玩，不重复计连续） */
export function dateKey(date: Date): string {
    const y = date.getFullYear();
    const m = date.getMonth() + 1;
    const d = date.getDate();
    const mm = m < 10 ? `0${m}` : `${m}`;
    const dd = d < 10 ? `0${d}` : `${d}`;
    return `${y}-${mm}-${dd}`;
}

export function dateFromKey(key: string): Date | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
    const [year, month, day] = key.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return dateKey(date) === key ? date : null;
}

export function dailyGoalText(goal: DailyGoal): string {
    if (goal.type === 'score') return `得分达到 ${goal.target}`;
    if (goal.type === 'dual') return `消除 ${goal.target} 格，并得 ${goal.scoreTarget} 分`;
    return `消除 ${goal.target} 格`;
}
