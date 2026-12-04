import { endlessConfig } from '../assets/scripts/app/GameMode';
import { RunBootstrapper } from '../assets/scripts/controller/RunBootstrapper';
import type { BoardModel } from '../assets/scripts/core/BoardModel';
import type { SimLockResult } from '../assets/scripts/core/Simulator';
import { boardScore, GreedyBot } from '../assets/scripts/core/Solver';

// 与调难前的对照实验一致。未堆顶的局按 400 块截尾。
const firstSeed = 1001;
const seeds = 64;
const limit = 400;
const goal = { type: 'score' as const, target: Infinity };

function survivalRank(board: BoardModel, result: SimLockResult): number {
    const first = board.grid.findIndex(row => row.some(Boolean));
    const height = first < 0 ? 0 : board.rows - first;
    return boardScore(board) - height * 4 - Math.max(0, height - 8) ** 2 * 22 + result.removedCells * 0.7;
}

for (const strategy of ['score', 'survival'] as const) {
    const locks: number[] = [];
    let topOuts = 0;
    for (let seed = firstSeed; seed < firstSeed + seeds; seed++) {
        const config = endlessConfig(seed);
        const bot = new GreedyBot(seed, {
            config, minGroupSize: config.minGroupSize, specials: config.specials, sugar: config.sugar,
            rankPlacement: strategy === 'survival' ? survivalRank : undefined,
        });
        const result = bot.play(RunBootstrapper.buildBoard(config), limit, goal, config.colorCount);
        if (!result.topOut && result.steps !== limit) throw new Error(`Unexpected early stop at seed ${seed}`);
        if (result.topOut) topOuts++;
        locks.push(result.steps);
    }
    locks.sort((a, b) => a - b);
    const median = (locks[seeds / 2 - 1] + locks[seeds / 2]) / 2;
    console.log({ strategy, firstSeed, lastSeed: firstSeed + seeds - 1, limit, topOuts, reachedLimit: seeds - topOuts, median });
}
