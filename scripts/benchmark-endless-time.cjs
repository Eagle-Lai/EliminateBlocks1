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
    const landmarks = new Map();
    let failure = '';
    let locksBeforeFailure = 0;
    animation.wait = async duration => { ms += duration; };
    const game = await start(endlessConfig(seed));
    const fail = game._fail.bind(game);
    game._fail = (...args) => {
        [failure] = args;
        locksBeforeFailure = game._run.lockCount;
        return fail(...args);
    };
    const originalOpen = manager.open;
    manager.open = async key => key === 'colorPicker'
        ? { play: async () => SugarEnergy.targetColor(game._model) } : originalOpen(key);
    game._view.flyScoreStars = () => {};
    game._view.flashArena = () => {};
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
            const locks = game._run.lockCount;
            if ([16, 30, 60].includes(locks) && !landmarks.has(locks)) {
                const top = game._model.grid.findIndex(row => row.some(Boolean));
                landmarks.set(locks, { alive: !game._fsm.isOver, height: top < 0 ? 0 : game._model.rows - top });
            }
        }
        if (game._fsm.isOver) assert.equal(dialogs.at(-1)?.buttons[0].text, '看视频复活');
        const finished = game._fsm.isOver && ms <= limitMs;
        return { landmarks, failure: finished ? failure : '', locksBeforeFailure,
            seconds: ms / 1000, finished, revived: game._run.adRevives > 0 };
    } finally {
        manager.open = originalOpen;
        game._run.cancel();
        dialogs.length = 0;
    }
}

(async () => {
    platform.ads.ready = () => true;
    for (const mode of ['natural', 'casual', 'survival']) {
        const outcomes = [];
        for (let seed = 1001; seed <= 1064; seed++) outcomes.push(await simulate(seed, mode));
        const failures = {};
        for (const outcome of outcomes.filter(result => result.finished)) {
            const phase = outcome.locksBeforeFailure < 16 ? 'beforeRise' : 'afterRise';
            const key = phase + '/' + outcome.failure;
            failures[key] = (failures[key] ?? 0) + 1;
        }
        const landmarks = [16, 30, 60].map(locks => {
            const samples = outcomes.map(result => result.landmarks.get(locks)).filter(Boolean);
            const failedEarlier = outcomes.filter(result => result.finished && result.locksBeforeFailure < locks).length;
            const alive = samples.filter(sample => sample.alive).length;
            const observed = samples.length + failedEarlier;
            return { locks, observed, alive, survival: observed ? alive / observed : null,
                meanHeight: samples.length ? samples.reduce((sum, sample) => sum + sample.height, 0) / samples.length : null };
        });
        console.log(JSON.stringify({ mode, seeds: outcomes.length, failures, landmarks,
            censored: outcomes.filter(outcome => !outcome.finished).length,
            revives: outcomes.filter(outcome => outcome.revived).length,
            minSeconds: Math.min(...outcomes.map(outcome => outcome.seconds)), limitSeconds: limitMs / 1000 }));

    }
})().catch(err => { console.error(err); process.exitCode = 1; });
