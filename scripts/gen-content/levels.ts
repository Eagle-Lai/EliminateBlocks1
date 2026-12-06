/** 九章关卡表与实玩计分校准报告；六个已确认的样关保留原开局。 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { levelConfig, type LevelLike } from '../../assets/scripts/app/GameMode';
import { LEVELS } from '../../assets/scripts/config/LevelTable';
import { RunBootstrapper } from '../../assets/scripts/controller/RunBootstrapper';
import { GreedyBot } from '../../assets/scripts/core/Solver';
import { Rng } from '../../assets/scripts/utils/Rng';

const ROOT = resolve(__dirname, '../..');

if (process.argv.includes('--witnesses')) {
    const order = [...LEVELS].sort((a, b) => Number(b.chapter === 1 || b.slot === 20) - Number(a.chapter === 1 || a.slot === 20));
    const witnesses: Record<number, Record<number, { score: number; moves: number[][] }>> = {};
    for (const level of order) {
        const config = levelConfig(level);
        const board = RunBootstrapper.buildBoard(config);
        const result = witnesses[level.id] = {};
        for (let attempt = 0; attempt <= 1800 && (!result[2] || !result[3]); attempt++) {
            const strategy = attempt === 0 ? undefined : attempt <= 12 ? attempt * 131 : 17000 + attempt - 12;
            const run = GreedyBot.playLevel(config, board, 120, strategy);
            if (!run.done || run.score < level.star2) continue;
            const stars = run.score >= level.star3 ? 3 : 2;
            const moves = run.actions.map(action => {
                if (action.type !== 'lock') throw Error('Unexpected level witness action');
                return [action.rotation, action.x];
            });
            result[stars] ??= { score: run.score, moves };
        }
        if (!result[2] || !result[3]) console.warn('星级见证未找到', level.id, Object.keys(result));
    }
    const content = Object.entries(witnesses).map(([level, result]) => '  "' + level + '": ' + JSON.stringify(result)).join(',\n');
    writeFileSync(resolve(ROOT, 'scripts/gen-content/level-star-witnesses.json'), '{\n' + content + '\n}\n');
    const complete = Object.values(witnesses).filter(result => result[2] && result[3]).length;
    console.log('二星和三星见证', complete, '/', LEVELS.length);
    process.exit(complete === LEVELS.length ? 0 : 1);
}

const chapters = [
    ['糖霜庭院', '庭院', 1], ['镜厅回廊', '回廊', 2], ['倒悬工坊', '工坊', 3],
    ['迷雾糖林', '糖林', 4], ['棱镜实验室', '实验室', 5], ['终局剧场', '剧场', 6],
    ['星光花园', '花园', 1], ['彩虹长廊', '长廊', 5], ['月光舞台', '舞台', 6],
] as const;
const prefixes = ['初雪','糖霜','薄荷','蜜橘','青柠','汽水','葡萄','星屑','月牙','云朵',
    '风铃','暖阳','微光','涟漪','琥珀','珊瑚','银河','棉花','极光','终章'];

const ordinary: ('cells' | 'score')[] = ['cells', 'score', 'cells'];
const rng = new Rng(7919);
for (let i = ordinary.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [ordinary[i], ordinary[j]] = [ordinary[j], ordinary[i]];
}

function sample(id: number, name: string, shape: number, color: number, x: number,
    bottom: string[], colors: number, cells: number, points: number): LevelLike {
    const goalType = id === 1 ? 'cells' : id === 2 ? 'score' : id === 12 ? 'dual' : ordinary[id - 3];
    return { id, chapter: 1, slot: id, name, seed: id * 7919,
        goalType, target: goalType === 'score' ? points : cells, ...(goalType === 'dual' ? { scoreTarget: points } : {}),
        star2: 1, star3: 2, opening: { colors, board: [...Array(16 - bottom.length).fill('..........'), ...bottom],
            prefix: [{ shape, color, x }] } };
}

const samples = [
    sample(1, '初雪庭院', 2, 0, 3, ['..00......'], 2, 6, 0),
    sample(2, '糖霜庭院', 1, 1, 4, ['..11...00.'], 2, 0, 200),
    sample(3, '薄荷庭院', 2, 0, 2, ['.00.00..11'], 3, 14, 280),
    sample(4, '蜜橘庭院', 0, 1, 3, ['...1......','00.1...22.'], 3, 16, 320),
    sample(5, '青柠庭院', 1, 0, 5, ['...11.....','..100.....'], 3, 18, 360),
    sample(12, '暖阳庭院', 2, 0, 3, ['.22..1....','.001.12.22'], 3, 30, 630),
];
function makeLevel(id: number): LevelLike {
    const chapter = 1 + Math.floor((id - 1) / 20);
    const slot = 1 + (id - 1) % 20;
    const seed = id * 7919;
    const rng = new Rng(seed);
    const goalType = slot === 12 || slot === 20 ? 'dual' : rng.pick<'cells' | 'score'>(['cells', 'score']);
    const colors = chapter < 4 ? 3 : chapter < 8 ? 4 : 5;
    const rows = Array.from({ length: 4 }, () => Array<string>(10).fill('.'));
    const gap = rng.int(9);
    for (let c = 0; c < 10; c++) {
        if (c === gap || c === gap + 1) continue;
        const height = rng.int(2 + Math.min(3, Math.floor(chapter / 2)));
        for (let h = 0; h < height; h++) {
            const r = rows.length - h - 1;
            const available = Array.from({ length: colors }, (_, i) => String(i)).filter(color =>
                !(rows[r][c - 1] === color && rows[r][c - 2] === color) &&
                !(rows[r + 1]?.[c] === color && rows[r + 2]?.[c] === color));
            rows[r][c] = rng.pick(available);
        }
    }
    const cells = 14 + chapter * 5 + Math.floor(slot * 0.85);
    const points = Math.round(cells * (goalType === 'dual' ? 21.5 : 20) / 10) * 10;
    return { id, chapter, slot, seed, name: prefixes[slot - 1] + chapters[chapter - 1][1], goalType,
        target: goalType === 'score' ? points : cells, ...(goalType === 'dual' ? {scoreTarget: points} : {}),
        opening: { colors, board: [...Array(12).fill('..........'), ...rows.map(row => row.join(''))], prefix: [] },
        star2: 1, star3: 2 };
}
const levels = Array.from({ length: chapters.length * 20 }, (_, i) => samples.find(l => l.id === i + 1) ?? makeLevel(i + 1));
// A guaranteed five-cell, two-color lesson on the third hand of level five.
levels[4].threshold = { score: 150, locks: 1 };
levels[4].opening.prefix.push({ shape: 2, color: 1 }, { shape: -1, color: 0,
    cells: [{r:0,c:0,color:0},{r:1,c:0,color:1},{r:1,c:1,color:0},{r:1,c:2,color:0},{r:2,c:2,color:1}] });
const report = ['# 九章 180 关 · 正式种子通关验证', '',
    '首页 → 关卡 → 糖霜庭院。独立试玩可在本地预览网址末尾添加 ?sample=1（也可填 2、3、4、5、12），请使用隐私窗口以隔离进度。', '',
    '| 关 | 目标 | 落块数 | 消除格数 | 实得分 | 二星 | 三星 | 达标手 | 首次预览变化时已落块 | 首次操作变化 |', '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|'];
const lengths: number[] = [];
for (const level of levels) {
    const config = levelConfig(level);
    level.threshold = config.threshold;
    const board = RunBootstrapper.buildBoard(config);
    const run = GreedyBot.playLevel(config, board);
    if (!run.done || run.steps <= 1) throw Error(`第 ${level.id} 关正式种子路径异常`);
    lengths.push(run.steps);
    const wins = [run.score];
    for (let i = 1; i <= (samples.indexOf(level) >= 0 ? 12 : 5); i++) {
        const trial = GreedyBot.playLevel(config, board, 120, i * 131);
        if (trial.done) wins.push(trial.score);
    }
    // Star thresholds must be reachable on the shipped seed, including its progress-dependent draws.
    const floor = level.goalType === 'score' ? level.target + 1 : 1;
    const distinctWins = () => Array.from(new Set(wins)).sort((a, b) => a - b);
    for (let i = 1; i <= 150 && distinctWins().filter(s => s >= floor).length < 3; i++) {
        const trial = GreedyBot.playLevel(config, board, 120, 7000 + i);
        if (trial.done) wins.push(trial.score);
    }
    const published = LEVELS.find(entry => entry.id === level.id);
    const reproducesStars = () => published && wins.some(s => s >= published.star2 && s < published.star3)
        && wins.some(s => s >= published.star3);
    for (let i = 1; published && i <= 160 && !reproducesStars(); i++) {
        const trial = GreedyBot.playLevel(config, board, 120, 17000 + i);
        if (trial.done) wins.push(trial.score);
    }
    wins.sort((a, b) => a - b);
    const attainable = distinctWins().filter(s => s >= floor);
    if (attainable.length < 2) throw Error(`第 ${level.id} 关缺少可区分的星级见证`);
    level.star2 = Math.min(attainable[attainable.length - 2], Math.max(attainable[0], wins[Math.floor(wins.length / 2)]));
    level.star3 = Math.max(attainable[attainable.indexOf(level.star2) + 1], wins[Math.floor(wins.length * 0.85)]);
    if (published && reproducesStars()) {
        level.star2 = published.star2;
        level.star3 = published.star3;
    }
    const targets = level.goalType === 'dual' ? `${level.target} 格且 ${level.scoreTarget} 分` :
        `${level.target} ${level.goalType === 'score' ? '分' : '格'}`;
    report.push(`| ${level.id} | ${targets} | ${run.steps} | ${run.cleared} | ${run.score} | ${level.star2} | ${level.star3} | ${run.unlockHand ?? "—"} | ${run.previewHand ?? "—"} | ${run.variationHand ?? "—"} |`);
}
report.push('', `正式种子机器人 1★ 可达率 ${levels.length}/${levels.length}，落块数范围 ${Math.min(...lengths)}～${Math.max(...lengths)}。每行均为同一局实际落块、格数与得分。保留已验证可达的已发布二星、三星门槛。需重新校准时，使用同一出牌种子的实得分数。`,
    `一落即过：${lengths.filter(n => n === 1).length} 关。超过 40 落的复查关号：${levels.filter((_,i) => lengths[i] > 40).map(l => l.id).join('、') || '无'}。`,
    '', '真人试玩待记录。请重点观察第 1 关能否看懂落点、第 2 关普通消除次数，以及第 12 关先达成一项后能否辨认另一项。',
    '', '第 12 关初算 30 格、1,500 分。普通消除每格 20 分，清 30 格约得 600 分，该关保留 630 分目标。只达成格数或分数其中一项时仍可继续操作。', '');
if (process.argv.includes('--fast')) { console.log(report.join('\n')); process.exit(0); }
writeFileSync(resolve(ROOT, 'docs/level-report.md'), report.join('\n'));
const columns = ['id','chapter','slot','name','goalType','target','star2','star3','seed','scoreTarget','opening','threshold'] as const;
function csvField(value: unknown): string {
    if (typeof value === 'object') return '"' + JSON.stringify(value).replace(/"/g, '""') + '"';
    return String(value ?? '');
}
writeFileSync(resolve(ROOT, 'docs/level-plan.csv'), [columns.join(','),
    ...levels.map(l => columns.map(key => csvField(l[key])).join(','))].join('\n'));

const lines = ['/** 关卡表由 scripts/gen-content/levels.ts 生成。 */',
    "import type { LevelLike } from '../app/GameMode';", 'export type LevelEntry = LevelLike;', '',
    'export const LEVELS: readonly LevelEntry[] = ['];
for (const level of levels) {
    const fields = columns.filter(key => level[key] !== undefined).map(key => {
        const value = level[key];
        const literal = typeof value === 'string' ? `'${value}'` : JSON.stringify(value);
        return `${key}: ${literal}`;
    });
    lines.push(`    { ${fields.join(', ')} },`);
}
lines.push('];', '', 'export const CHAPTERS = [');
chapters.forEach(([name, , theme], i) => lines.push(`    { id: ${i+1}, name: '${name}', theme: ${theme}, icon: 'chapter_${theme}', bundle: 'ch${theme}', background: 'bg_ch${theme}', bgm: 'ch${theme}' },`));
lines.push('] as const;', '',
`export function levelById(id: number): LevelEntry | null {
    return LEVELS.find((l) => l.id === id) ?? null;
}

export function chapterCleared(stars: Record<number, number>, chapter: number): number {
    return LEVELS.filter(l => l.chapter === chapter && stars[l.id] > 0).length;
}

export function chapterUnlocked(stars: Record<number, number>, chapter: number): boolean {
    return chapter <= 1 || chapterCleared(stars, chapter - 1) >= 12;
}
`);
writeFileSync(resolve(ROOT, 'assets/scripts/config/LevelTable.ts'), lines.join('\n'));
console.log(`[levels] ${levels.length} 关已生成，正式种子全部通关，落块数 ${Math.min(...lengths)}～${Math.max(...lengths)}。`);
