// Drive the live controller at 20 FPS. Include the configured pop, shift and burst animation times.
const assert = require('node:assert/strict');
const { start, dialogs, animation, manager } = require('../tests/controller.test.cjs');
const { endlessConfig } = require('../assets/scripts/app/GameMode.ts');
const { platform } = require('../assets/scripts/service/PlatformAdapter.ts');
const { placementsFor, boardScore } = require('../assets/scripts/core/Solver.ts');
const { simulateLock } = require('../assets/scripts/core/Simulator.ts');
const { SugarEnergy } = require('../assets/scripts/core/SugarEnergy.ts');

const limitMs = 180000;
const frameMs = 50;

function placement(game, mode) {
    const board = game._model, piece = game._piece;
    const candidates = placementsFor(board, piece, 1, mode === 'survival');
    let best, bestRank = -Infinity;
    for (const p of candidates) {
        let rank = p.y; // Casual: place flat in a deep column; do not simulate clears.
        if (mode === 'survival') {
            const probe = board.clone();
            const result = simulateLock(probe, p.cells, p.x, p.y, piece.color, piece.pid, { specials: false });
            const first = probe.grid.findIndex(row => row.some(Boolean));
            const h = first < 0 ? 0 : probe.rows - first;
            rank = boardScore(probe) - h * 4 - Math.max(0, h - 8) ** 2 * 22 + result.removedCells * 0.7;
        }
        if (rank > bestRank) { best = p; bestRank = rank; }
    }
    return best;
}

async function simulate(seed, mode) {
    let ms = 0;
    animation.wait = async duration => { ms += duration; };
    const game = await start(endlessConfig(seed));
    const originalOpen = manager.open;
    manager.open = async key => key === 'colorPicker'
        ? { play: async () => SugarEnergy.targetColor(game._model) } : originalOpen(key);
    game._view.flyScoreStars = () => {};
    game._view.board = new Proxy({
        rebuild: async (_model, duration) => { ms += duration || 0; },
        cellToLocal: () => ({ x: 0, y: 0 }),
    }, { get: (view, key) => view[key] ?? (() => {}) });
    try {
        while (ms < limitMs && !game._fsm.isOver) {
            if (game._run.sugar.full) await game.tryBurst();
            if (game._fsm.isOver) break;
            const piece = game._piece;
            const p = placement(game, mode);
            assert.ok(p);
            for (let n = 0; n < p.rotation; n++) game.rotate();
            while (piece.x !== p.x) assert.ok(game.tryMove(Math.sign(p.x - piece.x), 0));
            const dropAfterMs = mode === 'natural' ? Infinity : mode === 'survival' ? 1500 : 3000;
            let thinking = 0;
            while (piece === game._piece && ms < limitMs) {
                ms += frameMs;
                thinking += frameMs;
                game.update(frameMs / 1000);
                if (piece === game._piece && thinking >= dropAfterMs) game.hardDrop();
            }
            await new Promise(resolve => setImmediate(resolve));
        }
        if (game._fsm.isOver) assert.equal(dialogs.at(-1)?.buttons[0].text, '看视频复活');
        return game._fsm.isOver && ms <= limitMs ? ms / 1000 : Infinity;
    } finally {
        manager.open = originalOpen;
        game._run.cancel();
        dialogs.length = 0;
    }
}

(async () => {
    platform.ads.ready = () => true;
    for (const mode of ['natural', 'casual', 'survival']) {
        const times = [];
        for (let seed = 1001; seed <= 1064; seed++) times.push(await simulate(seed, mode));
        times.sort((a, b) => a - b);
        console.log({ mode, seeds: times.length, topOutsBy180s: times.filter(Number.isFinite).length,
            medianSeconds: (times[31] + times[32]) / 2 });
    }
})().catch(err => { console.error(err); process.exitCode = 1; });
