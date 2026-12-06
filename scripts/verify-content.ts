import { verifyDaily, type Move } from './gen-content/daily-proof';
import { RunBootstrapper } from '../assets/scripts/controller/RunBootstrapper';
import { levelConfig } from '../assets/scripts/app/GameMode';
import { GreedyBot } from '../assets/scripts/core/Solver';
/**
 * 内容门：180 关 / 365 题 / 每月 3 类普通方块目标 / 唯一性 / 索引无空洞。
 * 运行：npx tsx scripts/verify-content.ts
 */
import { LEVELS, CHAPTERS } from '../assets/scripts/config/LevelTable';
import { DAILY_INDEX } from '../assets/scripts/config/DailyIndex';
import { PUZZLES_2027_01 } from '../assets/scripts/config/daily/2027-01';
import { PUZZLES_2027_02 } from '../assets/scripts/config/daily/2027-02';
import { PUZZLES_2027_03 } from '../assets/scripts/config/daily/2027-03';
import { PUZZLES_2027_04 } from '../assets/scripts/config/daily/2027-04';
import { PUZZLES_2027_05 } from '../assets/scripts/config/daily/2027-05';
import { PUZZLES_2027_06 } from '../assets/scripts/config/daily/2027-06';
import { PUZZLES_2027_07 } from '../assets/scripts/config/daily/2027-07';
import { PUZZLES_2027_08 } from '../assets/scripts/config/daily/2027-08';
import { PUZZLES_2027_09 } from '../assets/scripts/config/daily/2027-09';
import { PUZZLES_2027_10 } from '../assets/scripts/config/daily/2027-10';
import { PUZZLES_2027_11 } from '../assets/scripts/config/daily/2027-11';
import { PUZZLES_2027_12 } from '../assets/scripts/config/daily/2027-12';
import { findGroups } from '../assets/scripts/core/MatchFinder';
import { BGM_PATHS } from '../assets/scripts/config/AssetKeys';
import { packDailyQueue, type DailyPuzzleData } from '../assets/scripts/core/DailyPuzzle';
import { readFileSync, existsSync } from 'node:fs';

const MONTHS = [
    PUZZLES_2027_01, PUZZLES_2027_02, PUZZLES_2027_03, PUZZLES_2027_04,
    PUZZLES_2027_05, PUZZLES_2027_06, PUZZLES_2027_07, PUZZLES_2027_08,
    PUZZLES_2027_09, PUZZLES_2027_10, PUZZLES_2027_11, PUZZLES_2027_12,
] as const;
const DAILY: DailyPuzzleData[] = MONTHS.reduce<DailyPuzzleData[]>((a, m) => a.concat(m.slice()), []);

const errors: string[] = [];
const ok = (cond: boolean, msg: string): void => {
    if (!cond) errors.push(msg);
};

ok(LEVELS.length === 180, `关卡数 ${LEVELS.length} ≠ 180`);
ok(CHAPTERS.length === 9, `章节数 ${CHAPTERS.length} ≠ 9`);
ok(new Set(LEVELS.map((l) => l.id)).size === 180, '关卡 id 重复');
ok(new Set(LEVELS.map((l) => l.name)).size === 180, '关卡名重复');
for (let c = 1; c <= 9; c++) ok(LEVELS.filter((l) => l.chapter === c).length === 20, `第 ${c} 章不是 20 关`);
for (const l of LEVELS) {
    ok(l.star2 > 0 && l.star3 > l.star2, `#${l.id} 星级未递增`);
    ok(l.id === LEVELS.indexOf(l) + 1, `#${l.id} 编号不连续`);
    const config = levelConfig(l);
    const board = RunBootstrapper.buildBoard(config);
    ok(!config.mutations.length && !config.specials && !config.sugar && !config.talents && !config.moveLimit,
        `#${l.id} 关卡启用了额外机制`);
    ok(Number.isInteger(l.target) && l.target > 0, `#${l.id} 主目标非法`);
    if (l.goalType === 'dual') ok(Number.isInteger(l.scoreTarget) && l.scoreTarget! > 0, `#${l.id} 分数门槛非法`);
    ok(l.opening.board.length === 16 && l.opening.board.every(row => row.length === 10 &&
        [...row].every(ch => ch === '.' || /^[0-9]$/.test(ch) && +ch < l.opening.colors)), `#${l.id} 初始盘面非法`);
    ok(!board.fullRows().length && !findGroups(board, 3, true).length, `#${l.id} 开局存在预消`);
    const run = GreedyBot.playLevel(config, board);
    ok(run.done && run.steps > 1, `#${l.id} 正式种子路径异常`);
}
for (const chapter of CHAPTERS) {
    const list = LEVELS.filter(l => l.chapter === chapter.id);
    ok(list.filter(l => l.goalType === 'dual').length === 2 && list.some(l => l.goalType === 'score') &&
        list.some(l => l.goalType === 'cells'), `第 ${chapter.id} 章目标分布异常`);
    const bgm = BGM_PATHS[chapter.bgm];
    for (const path of [`assets/bundles/${chapter.bundle}/${chapter.background}.jpg`,
        `assets/bundles/${bgm.bundle}/${bgm.path}.mp3`, `assets/resources/art/icon/${chapter.icon}.png`,
        `assets/resources/art/bg/scene_${chapter.theme}.jpg`]) ok(existsSync(path), '章节资源缺失 ' + path);
}
ok(DAILY.length === 365, `每日题数 ${DAILY.length} ≠ 365`);
ok(DAILY_INDEX.length === 365, `索引数 ${DAILY_INDEX.length} ≠ 365`);
const days = DAILY_INDEX.map((e) => e.dayOfYear).sort((a, b) => a - b);
for (let i = 0; i < 365; i++) ok(days[i] === i + 1, `索引缺 ${i + 1}`);
for (const month of MONTHS) {
    ok(new Set(month.map((p) => p.goal.type)).size === 3, `某月目标类型不足 3 类`);
}
ok(DAILY.every((p) => p.verified), '存在未校验题目');
const witnesses = JSON.parse(readFileSync('scripts/gen-content/daily-solutions.json', 'utf8')) as Record<number, { queue: string; moves: Move[] }>;
ok(Object.keys(witnesses).length === DAILY.length, '参考解数量错误');
const seen = new Set<string>();
for (const p of DAILY) {
    ok(witnesses[p.id]?.queue === packDailyQueue(p.queue), `day ${p.id} 题解牌序不一致`);
    try { verifyDaily(p, witnesses[p.id].moves); } catch (e) { errors.push(`day ${p.id}: ${e}`); }
    const key = `${p.board.join('|')}#${JSON.stringify(p.queue)}`;
    ok(!seen.has(key), `题目重复：day ${p.dayOfYear}`);
    seen.add(key);
    ok(p.board.length === 16 && p.board.every((r) => r.length === 10), `day ${p.dayOfYear} 盘面尺寸错误`);
    ok(p.solutionLength > 0 && p.solutionLength <= p.moveLimit, `day ${p.dayOfYear} 解长越界`);
}

const starWitnesses = JSON.parse(readFileSync('scripts/gen-content/level-star-witnesses.json', 'utf8'));
ok(Object.keys(starWitnesses).length === LEVELS.length, '追星见证数量错误');
for (const level of LEVELS) {
    for (const rating of [2, 3]) {
        const entry = starWitnesses[level.id]?.[rating];
        ok(entry?.score >= (rating === 2 ? level.star2 : level.star3) &&
            (rating === 3 || entry.score < level.star3) &&
            entry.moves?.length > 0, '追星见证档位错误：' + level.id + ' / ' + rating);
    }
}

for (const report of ['docs/level-report.md', 'docs/daily-report.md']) {
    ok(existsSync(report), `缺少报告 ${report}`);
}
if (existsSync('docs/level-report.md')) {
    const text = readFileSync('docs/level-report.md', 'utf8');
    ok(/1★ 可达率/.test(text), '关卡报告缺少可达率');
}
if (existsSync('docs/daily-report.md')) {
    const text = readFileSync('docs/daily-report.md', 'utf8');
    ok(/全部 verified：是/.test(text), '每日报告未标记全部通过');
}

if (errors.length > 0) {
    console.error('[verify-content] 失败：');
    for (const e of errors.slice(0, 30)) console.error(' -', e);
    process.exit(1);
}
console.log(`[verify-content] OK：180 关 / 365 题 / 每月 3 类普通方块目标 / 全部 verified`);
