/**
 * 365 道每日残局生成器。
 * 按日期生成固定盘面与有限牌序，按星期设定步数。
 * 每题用 beam search 求出可解路径，按实解得分为目标定标，再用回放校验。
 *
 * 用法：npx tsx scripts/gen-content/daily.ts [--fast]；复核已发布内容用 npm run verify:content。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BoardModel } from '../../assets/scripts/core/BoardModel';
import { solveGoal, placementsFor } from '../../assets/scripts/core/Solver';
import { meetsGoal, replayDaily, verifyDaily, type Move } from './daily-proof';
import { QueuePieceSource } from '../../assets/scripts/core/PieceSource';
import { puzzleForDay } from '../../assets/scripts/app/DailyRepo';
import { selectThreshold, variation } from '../../assets/scripts/core/ProgressivePieces';
import { TUNING } from '../../assets/scripts/config/GameTuning';
import { packDailyQueue, difficultyForWeekday, DIFFICULTY_MOVE_LIMIT, solutionRatioRange, monthDayFromDayOfYear } from '../../assets/scripts/core/DailyPuzzle';
import type { DailyGoal, DailyPuzzleData } from '../../assets/scripts/core/DailyPuzzle';
import { Rng } from '../../assets/scripts/utils/Rng';
import { buildQueue, buildStableBoard, hashSpec, quantile } from './lib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const YEAR = 2027;

function dateFor(dayOfYear: number): Date {
    return new Date(Date.UTC(YEAR, 0, 1) + (dayOfYear - 1) * 86400000);
}

interface Built {
    puzzle: DailyPuzzleData;
    witness: Move[];
    nodes: number;
}

function buildOne(dayOfYear: number, seen: Set<string>, previousMoves: Move[]): Built {
    const { month, day } = monthDayFromDayOfYear(dayOfYear);
    const difficulty = difficultyForWeekday(dateFor(dayOfYear).getUTCDay());
    const moveLimit = DIFFICULTY_MOVE_LIMIT[difficulty];
    const range = solutionRatioRange(difficulty);
    const minSteps = Math.ceil(moveLimit * range.min);
    const maxSteps = Math.floor(moveLimit * range.max);
    const dual = dateFor(dayOfYear).getUTCDay() === 0;
    const goalType = dual ? 'dual' : dayOfYear % 2 === 0 ? 'score' : 'cells';
    const colorCount = difficulty === 'easy' ? 3 : difficulty === 'hard' ? 5 : 4;
    const previous = puzzleForDay(dayOfYear)!;
    const threshold = selectThreshold(dayOfYear, TUNING.progressive.short);
    const demo = dayOfYear % 2 === 0 || dayOfYear === 1;
    if (previous.threshold && previousMoves) {
        const key = hashSpec(previous.board, previous.queue);
        if (!seen.has(key)) {
            try {
                verifyDaily(previous, previousMoves);
                seen.add(key);
                return { puzzle: previous, witness: previousMoves, nodes: 0 };
            } catch { /* Recalibrate when the current witness no longer solves the puzzle. */ }
        }
    }
    let nodes = 0;
    for (let attempt = 0; attempt < 256; attempt++) {
        const rng = new Rng(dayOfYear * 7919 + attempt * 104729);
        const spec = buildStableBoard(rng, {
            density: 0.32 + rng.next() * 0.13,
            stoneCount: 0,
            colorCount,
        });
        const board = attempt === 0 ? previous.board : spec.rows;
        const queue = attempt === 0 ? previous.queue.slice() : buildQueue(rng, moveLimit, colorCount);
        const firstVariation = threshold.locks + 1;
        if (demo && (attempt !== 0 || !previous.threshold)) {
            // A different cell count or a second color makes the lesson visible.
            const custom = variation(rng, 0, colorCount, 10, 16);
            if (custom.cells!.length === 4 && custom.cells!.every(c => c.color === custom.color)) {
                custom.cells![1].color = (custom.color + 1) % colorCount;
            }
            queue[firstVariation] = custom;
        }
        const key = hashSpec(board, queue);
        if (seen.has(key)) continue;
        const probe: DailyGoal = { type: goalType === 'cells' ? 'cells' : 'score', target: 999999 };
        const puzzle = { id: dayOfYear, dayOfYear, month, day, difficulty, moveLimit, goal: probe, board, queue, threshold };
        const center = QueuePieceSource.build(queue[0], board[0].length, 1).x;
        if (replayDaily(puzzle, [[0, center]])[0].cells) continue;
        if (attempt === 0 && previousMoves && (!demo || previousMoves.length > firstVariation)) {
            const candidate = { ...previous, threshold, queue };
            try {
                verifyDaily(candidate, previousMoves);
                seen.add(key);
                return { puzzle: candidate, witness: previousMoves, nodes };
            } catch { /* Search for a legal witness under the new rules. */ }
        }
        const initial = BoardModel.fromPattern(board);
        const earliest = Math.max(minSteps, demo ? firstVariation + 1 : 1);
        if (attempt === 0 && previous.threshold) {
            // Try to keep the published board, queue and target by changing only the solution.
            const retry = solveGoal(initial, queue, previous.goal, { beamWidth: 24, minSteps: earliest, maxSteps, basicRules: true });
            nodes += retry.nodes;
            if (retry.solved && retry.steps >= earliest) {
                const witness: Move[] = retry.actions.map(a => [a.rotation, a.x]);
                const [rotation, x] = witness[0];
                const candidate = { ...previous, solutionLength: retry.steps, hint: { shape: queue[0].shape, rotation, x } };
                try {
                    verifyDaily(candidate, witness);
                    seen.add(key);
                    return { puzzle: candidate, witness, nodes };
                } catch { /* The witness must also pass the opening and replay checks. */ }
            }
        }
        const openings = placementsFor(initial, queue[0]).map(p => replayDaily(puzzle, [[p.rotation, p.x]])[0]);
        const result = solveGoal(initial, queue, probe, { beamWidth: 5, maxSteps, basicRules: true });
        nodes += result.nodes;
        const moves: Move[] = result.actions.map(a => [a.rotation, a.x]);
        const steps = replayDaily(puzzle, moves);
        if (steps.length < minSteps) continue;
        const final = steps[steps.length - 1];
        const before = steps[earliest - 2] ?? {cells: 0, score: 0};
        const cells = Math.max(Math.ceil(final.cells * 0.75), before.cells + 1, ...openings.map(p => p.cells + 1));
        const points = Math.max(final.score * 0.8, before.score + 1, ...openings.map(p => p.score + 1));
        const score = Math.ceil(Math.max(points, dual ? cells * 20 + 10 : 0) / 10) * 10;
        let goal: DailyGoal = goalType === 'dual' ? { type: 'dual', target: cells, scoreTarget: score } :
            { type: goalType, target: goalType === 'cells' ? cells : score };
        const oldLength = steps.findIndex(p => meetsGoal(previous.goal, p)) + 1;
        if (attempt === 0 && oldLength >= earliest && oldLength <= maxSteps &&
            openings.every(p => !meetsGoal(previous.goal, p))) goal = previous.goal;
        const length = steps.findIndex(p => meetsGoal(goal, p)) + 1;
        if (length < earliest || length > maxSteps) continue;
        const witness = moves.slice(0, length);
        const [rotation, x] = witness[0];
        seen.add(key);
        return {
            puzzle: { ...puzzle, goal, solutionLength: length, hint: { shape: queue[0].shape, rotation, x }, verified: true },
            witness, nodes,
        };
    }
    throw Error(`第 ${dayOfYear} 题未找到符合开局与限步条件的解答`);
}

function writeMonthly(all: DailyPuzzleData[]): void {
    mkdirSync(join(ROOT, 'assets/scripts/config/daily'), { recursive: true });
    const months = new Map<number, DailyPuzzleData[]>();
    for (const p of all) {
        const list = months.get(p.month) ?? [];
        list.push(p);
        months.set(p.month, list);
    }
    for (let m = 1; m <= 12; m++) {
        const list = months.get(m) ?? [];
        const mm = m < 10 ? `0${m}` : `${m}`;
        const lines = [
            '/**',
            ` * ${YEAR} 年 ${m} 月每日残局（自动生成，勿手改）。`,
            ' * 生成器：scripts/gen-content/daily.ts',
            ' */',
            "import { unpackDailyBoard, unpackDailyQueue, type DailyPuzzleData } from '../../core/DailyPuzzle';",
            '',
            `export const PUZZLES_${YEAR}_${mm}: readonly DailyPuzzleData[] = [`,
        ];
        for (const p of list) {
            lines.push('    {');
            lines.push(`        id: ${p.id}, dayOfYear: ${p.dayOfYear}, month: ${p.month}, day: ${p.day},`);
            lines.push(`        difficulty: '${p.difficulty}', moveLimit: ${p.moveLimit},`);
            lines.push(`        goal: { type: '${p.goal.type}', target: ${p.goal.target}${p.goal.type === 'dual' ? `, scoreTarget: ${p.goal.scoreTarget}` : ''} },`);
            const packedBoard = p.board.join('').replace(/\.{10}/g, '~');
            const packedQueue = packDailyQueue(p.queue);
            lines.push(`        board: unpackDailyBoard('${packedBoard}'),`);
            lines.push(`        threshold: ${JSON.stringify(p.threshold)}, queue: unpackDailyQueue('${packedQueue}'),`);
            lines.push(`        solutionLength: ${p.solutionLength},`);
            lines.push(`        hint: ${JSON.stringify(p.hint)},`);
            lines.push('        verified: true,');
            lines.push('    },');
        }
        lines.push('];');
        lines.push('');
        writeFileSync(join(ROOT, `assets/scripts/config/daily/${YEAR}-${mm}.ts`), lines.join('\n'), 'utf8');
    }
}

function writeIndex(all: DailyPuzzleData[]): void {
    const lines = [
        '/**',
        ' * 365 题索引（自动生成，勿手改）：只放轻量字段，题目正文在 daily/YYYY-MM.ts。',
        ' */',
        'export interface DailyIndexEntry {',
        '    dayOfYear: number;',
        '    month: number;',
        '    day: number;',
        '    difficulty: \'easy\' | \'medium\' | \'mediumPlus\' | \'hard\';',
        "    goalType: 'cells' | 'score' | 'dual';",
        '    scoreTarget?: number;',
        '    target: number;',
        '    monthFile: string;',
        '    puzzleId: number;',
        '}',
        '',
        'export const DAILY_INDEX: readonly DailyIndexEntry[] = [',
    ];
    for (const p of all) {
        const mm = p.month < 10 ? `0${p.month}` : `${p.month}`;
        lines.push(
            `    { dayOfYear: ${p.dayOfYear}, month: ${p.month}, day: ${p.day}, difficulty: '${p.difficulty}', ` +
                `goalType: '${p.goal.type}', target: ${p.goal.target}, monthFile: '${YEAR}-${mm}', puzzleId: ${p.id}` +
                (p.goal.type === 'dual' ? `, scoreTarget: ${p.goal.scoreTarget}` : '') +
                ' },',
        );
    }
    lines.push('];');
    lines.push('');
    lines.push('export function indexForDay(dayOfYear: number): DailyIndexEntry | null {');
    lines.push('    const day = dayOfYear === 366 ? 59 : dayOfYear;');
    lines.push('    return DAILY_INDEX.find((e) => e.dayOfYear === day) ?? null;');
    lines.push('}');
    lines.push('');
    writeFileSync(join(ROOT, 'assets/scripts/config/DailyIndex.ts'), lines.join('\n'), 'utf8');
}

function writeReport(all: DailyPuzzleData[], stats: { puzzles: number; nodes: number }): void {
    const byGoal = new Map<string, number>();
    const byDiff = new Map<string, number>();
    const byMonth = new Map<number, Set<string>>();
    for (const p of all) {
        byGoal.set(p.goal.type, (byGoal.get(p.goal.type) ?? 0) + 1);
        byDiff.set(p.difficulty, (byDiff.get(p.difficulty) ?? 0) + 1);
        const set = byMonth.get(p.month) ?? new Set<string>();
        set.add(p.goal.type);
        byMonth.set(p.month, set);
    }
    const ratios = all.map((p) => p.solutionLength / p.moveLimit);
    const md = [
        '# 365 道每日残局生成报告',
        '',
        `- 题目数：${stats.puzzles}`,
        '- 规则：跨来源同色三连，落定保留骨牌形状和空洞，消除后全盘残段按支撑下落，满行先整行下移，落稳后复查。周日题同时考查格数和得分。',
        `- 目标分布：${Array.from(byGoal.entries()).map(([k, v]) => `${k} ${v}`).join(' / ')}`,
        `- 难度分布：${Array.from(byDiff.entries()).map(([k, v]) => `${k} ${v}`).join(' / ')}`,
        `- 每月目标齐全（3 类）：${Array.from(byMonth.entries()).every(([, s]) => s.size === 3) ? '是' : '否'}`,
        `- 解长比例：中位 ${quantile(ratios, 0.5).toFixed(2)}，P10 ${quantile(ratios, 0.1).toFixed(2)}，P90 ${quantile(ratios, 0.9).toFixed(2)}`,
        `- 参考解实际操作变化牌的题数：${all.filter(p => p.queue.slice(0,p.solutionLength).some(q => q.cells)).length}/${all.length}`,
        `- 此次重新搜索的节点数：${stats.nodes}`,
        `- 全部 verified：${all.every((p) => p.verified) ? '是' : '否'}`,
        '',
        '## 说明',
        '',
        '- 每题初盘按重力堆稳，并留空列。默认首落不触发消除，单次合法候选落点的目标进度均低于目标。',
        '- 参考解从居中出生逐次旋转、逐格平移和硬降，在该题的步数内首次完成全部目标。解长表示这条见证的长度。',
        '- 完整操作存于 scripts/gen-content/daily-solutions.json，可用 npm run verify:content 重新回放。题包及周难度按 2027 日历复用。',
        '',
        '## 每月题数',
        '',
        '| 月 | 题数 | 目标类型数 |',
        '|---|---|---|',
        ...Array.from({ length: 12 }, (_, i) => {
            const m = i + 1;
            const list = all.filter((p) => p.month === m);
            return `| ${m} | ${list.length} | ${byMonth.get(m)?.size ?? 0} |`;
        }),
    ];
    writeFileSync(join(ROOT, 'docs/daily-report.md'), md.join('\n'), 'utf8');
}

function main(): void {
    const fast = process.argv.indexOf('--fast') >= 0;
    const total = fast ? 30 : 365;
    mkdirSync(join(ROOT, 'docs'), { recursive: true });
    const seen = new Set<string>();
    const all: DailyPuzzleData[] = [];
    const previousMoves = JSON.parse(readFileSync(join(ROOT, 'scripts/gen-content/daily-solutions.json'), 'utf8'));
    const witnesses: Record<number, { queue: string; moves: Move[] }> = {};
    let nodes = 0;
    const started = Date.now();

    for (let day = 1; day <= total; day++) {
        const prior = previousMoves[day];
        const built = buildOne(day, seen, Array.isArray(prior) ? prior : prior?.moves);
        if (!built) {
            throw new Error(`第 ${day} 天题目生成失败`);
        }
        verifyDaily(built.puzzle, built.witness);
        all.push(built.puzzle);
        witnesses[day] = { queue: packDailyQueue(built.puzzle.queue), moves: built.witness };
        nodes += built.nodes;
        if (day % 10 === 0 || day === total) {
            const elapsed = ((Date.now() - started) / 1000).toFixed(1);
            console.log(`[daily] ${day}/${total}（${elapsed}s）`);
        }
    }

    if (!fast) {
        if (all.length !== 365) throw new Error(`题目数不足：${all.length}`);
        writeFileSync(join(ROOT, 'scripts/gen-content/daily-solutions.json'), JSON.stringify(witnesses) + '\n');
        writeMonthly(all);
        writeIndex(all);
        writeReport(all, { puzzles: all.length, nodes });
        console.log(`[daily] 365 题完成；节点 ${nodes}`);
    } else {
        console.log(`[daily] 快速模式 ${all.length} 题通过；节点 ${nodes}`);
    }
}

main();
