/** Rebuild the progressive-piece tuning report from the shipped configurations and witnesses. */
import { readFileSync, writeFileSync } from 'node:fs';
import { endlessConfig, levelConfig } from '../../assets/scripts/app/GameMode';
import { puzzleForDay } from '../../assets/scripts/app/DailyRepo';
import { LEVELS } from '../../assets/scripts/config/LevelTable';
import { RunBootstrapper } from '../../assets/scripts/controller/RunBootstrapper';
import { PieceFactory } from '../../assets/scripts/core/PieceFactory';
import { visiblyDifferent } from '../../assets/scripts/core/ProgressivePieces';
import { GreedyBot } from '../../assets/scripts/core/Solver';
import { Rng } from '../../assets/scripts/utils/Rng';
import { replayDaily, type Move } from './daily-proof';

const report = ['# 渐进骨牌调参记录', '', '规则版本 3。无尽与关卡每次只预取一张，每日使用发布月包。', '',
    '## 已解锁的随机牌', '',
    '五色、10 × 16 棋盘，每个模式每档独立抽取 50,000 张。外观不同指格数、逐格色或任一旋转下的轮廓有别于单色四格基础牌。',
    '无尽四组样本分别在已落定 0（假定已解锁）、10、30、60 块时抽取。后三组使用落块数决定概率。尺寸和颜色列只统计进入变化生成的牌。', '',
    '| 模式 | 档 | 种子 | 进入变化生成 | 非经典轮廓 | 可辨变化 | 2～4 格 | 5～6 格 | 单色 | 双色 | 三色以上 |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'];
const pct = (n: number, total: number) => (100*n/total).toFixed(2) + '%';
function sampleStage(mode: 'endless' | 'level', stage: number) {
    const seed = 73000 + stage;
    const source = new PieceFactory(new Rng(seed), 10, 5, [], 16, mode);
    let entries = 0, nonClassic = 0, visible = 0, small = 0, large = 0;
    const shades = [0,0,0];
    for (let i = 0; i < 50000; i++) {
        const piece = source.next(stage, [0,10,30,60][stage]);
        if (piece.shapeIndex >= 0) continue;
        entries++;
        if (piece.cells.length !== 4) nonClassic++;
        if (visiblyDifferent(piece.cells,piece.color)) visible++;
        if (piece.cells.length >= 2 && piece.cells.length <= 4) small++;
        if (piece.cells.length >= 5) large++;
        const count = new Set(piece.cells.map(p => p.color)).size;
        shades[Math.min(count,3) - 1]++;
    }
    report.push('| ' + [mode === 'endless' ? '无尽' : '关卡',stage,seed,pct(entries,50000),pct(nonClassic,50000),pct(visible,50000),pct(small,entries),pct(large,entries),
        ...shades.map(n => pct(n,entries))].join(' | ') + ' |');
}

for (const mode of ['endless', 'level'] as const) {
    for (let stage = 0; stage < 4; stage++) sampleStage(mode, stage);
}

interface Timing { unlockHand: number | null; previewHand: number | null; variationHand: number | null; steps: number }
const range = (values: (number | null)[]) => {
    const sorted = values.filter((n): n is number => n !== null).sort((a,b) => a-b);
    return sorted.length ? [sorted[0],sorted[Math.floor(sorted.length/2)],sorted[sorted.length-1]].join(' / ') : '—';
};
report.push('', '## 参考路径的手序', '',
    '表内分别给出最早、中位、最晚手序。预览列记录出现时已经落定的块数。各列只统计达到对应事件的局。',
    '无尽使用种子 221～252，最多 120 手或 20,000 分，糖能满时可释放。关卡使用正式种子，每日复放随题解答。', '',
    '| 模式 | 样本 | 结束前未解锁 | 看见变化预览 | 操作变化牌 | 达标手 | 首预览时已落 | 首次操作手 | 总步数 |',
    '|---|---:|---:|---:|---:|---|---|---|---|');
function summarize(label: string, data: Timing[]) {
    report.push('| ' + [label,data.length,data.filter(r => r.unlockHand === null).length,
        data.filter(r => r.previewHand !== null).length,data.filter(r => r.variationHand !== null).length,
        range(data.map(r => r.unlockHand)),range(data.map(r => r.previewHand)),range(data.map(r => r.variationHand)),
        range(data.map(r => r.steps))].join(' | ') + ' |');
}
const endless = Array.from({ length:32 }, (_,i) => {
    const config = { ...endlessConfig(221+i), goal: {type:'score' as const,target:20000} };
    return GreedyBot.playLevel(config,RunBootstrapper.buildBoard(config),120);
});
summarize('无尽',endless);
const levels = LEVELS.map(level => {
    const config = levelConfig(level);
    return GreedyBot.playLevel(config,RunBootstrapper.buildBoard(config));
});
summarize('关卡',levels);
const solutions = JSON.parse(readFileSync('scripts/gen-content/daily-solutions.json','utf8'));
let fixed = 0, custom = 0, small = 0;
const colors = [0,0,0];
const daily = Array.from({length:365}, (_,i) => {
    const puzzle = puzzleForDay(i+1)!;
    const moves: Move[] = solutions[i+1].moves;
    const steps = replayDaily(puzzle,moves);
    const policy = puzzle.threshold!;
    const unlock = steps.findIndex((s,j) => j+1 >= policy.locks || s.score >= policy.score);
    const first = puzzle.queue.findIndex(p => p.cells && visiblyDifferent(p.cells,p.color));
    for (const p of puzzle.queue) {
        fixed++;
        if (!p.cells) continue;
        custom++;
        if (p.cells.length >= 2 && p.cells.length <= 4) small++;
        colors[Math.min(3,new Set(p.cells.map(c => c.color)).size) - 1]++;
    }
    return { unlockHand:unlock >= 0 ? unlock+1 : null, previewHand:first >= 0 && first-1 < steps.length ? first-1 : null,
        variationHand:first >= 0 && first < steps.length ? first+1 : null, steps:steps.length };
});
summarize('每日',daily);
report.push('', `固定题包共 ${fixed} 张，含 ${custom} 张变化牌，其中 ${small} 张为 2～4 格。单色、双色、三色以上分别有 ${colors.join('、')} 张。`,
    '', '## 复现样例', '',
    `- 无尽模式的种子 221 落块门槛为 ${endlessConfig(221).threshold!.locks} 块。见证在第 ${endless[0].unlockHand} 手达标，第 ${endless[0].previewHand} 手后预览变化，第 ${endless[0].variationHand} 手操作。普通开局使用新种子。`,
    `- 第 5 关首落后在下一块卡片上看到五格双色牌，第 3 手操作。正式机器人第 ${levels[4].steps} 手完成 18 格目标。`,
    `- 每日第 332 题（11 月 28 日）固定 6 步。见证第 ${daily[331].unlockHand} 手达标，第 ${daily[331].previewHand} 手后预览，第 ${daily[331].variationHand} 手操作变化牌，第 ${daily[331].steps} 手完成双目标。`,
    '', '本报告按落块数模拟。无尽基础落速从 850 毫秒起；实际对局累计有效操作 35 秒、85 秒后，下落间隔上限分别是 420、250 毫秒。三分钟模拟见 npm run benchmark:endless:time。关卡目标和每日用步比例在 0%、25%、50%、75% 对应 850、820、790、760 毫秒。',
    '', '真人手感待测。重点观察初见双色的辨色、旋转后色序预判、450 毫秒档移宽牌到边缘的时间，以及架桥和残段下落后的连锁是否容易预判。', '');
writeFileSync('docs/progressive-pieces-report.md',report.join('\n'));
