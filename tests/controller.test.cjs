/** Drive the real turn controller and resolver, replacing Cocos rendering and animation time only. */
const assert = require('node:assert/strict');
const Module = require('node:module');
require('tsx/cjs');

const dialogs = [];
let selectedColor = 3;
let activeDialog;
const manager = {
    open: async key => {
        if (key === 'dialog') {
            activeDialog = { show: opts => dialogs.push(opts), setActionsEnabled() {}, setRewardClaimed() { this.claimed = true; } };
            return activeDialog;
        }
        if (key === 'colorPicker') return { play: async () => selectedColor };
        if (key === 'talentPicker') return { play: async () => null };
        return null;
    },
    close(key) { if (key === 'dialog') activeDialog = null; },
    get: key => key === 'dialog' ? activeDialog : null,
    toast: async () => {},
};
const presentation = {
    'cc': { _decorator: { ccclass: () => type => type, property: () => () => {} }, Component: class {}, Vec3: class {}, sys: {}, instantiate: prefab => prefab, isValid: obj => !!obj && obj.valid !== false },
    '../ui/UIManager': { UIManager: { instance: manager } },
    '../view/CandyAmbience': { CandyAmbience: { showPage() {} } },
    '../config/ThemeConfig': { THEME: { clearHighlights: [], blockColors: [] } },
    '../service/AudioService': { audio: { play() {}, playBgm() {} } },
    '../service/HapticService': { haptic: { light() {}, medium() {} } },
    '../service/AssetService': { assets: {} },
    '../ui/UIView': { UIView: class {} },
    '../utils/Anim': { wait: async () => {} },
};
const load = Module._load;
Module._load = function (name, ...args) {
    if (presentation[name]) return presentation[name];
    if (name.startsWith('../view/') || name === '../fx/BurstPool') return {};
    return load.call(this, name, ...args);
};
const { UIManager } = require('../assets/scripts/ui/UIManager.ts');
const { GameEntry } = require('../assets/scripts/app/GameEntry.ts');
const { GameController } = require('../assets/scripts/controller/GameController.ts');
const { dailyConfig, levelConfig, endlessConfig } = require('../assets/scripts/app/GameMode.ts');
const { platform } = require('../assets/scripts/service/PlatformAdapter.ts');
const { LayoutAdapter } = require('../assets/scripts/ui/LayoutAdapter.ts');
const { LEVELS } = require('../assets/scripts/config/LevelTable.ts');
const { endlessRiseRow, nextEndlessRise } = require('../assets/scripts/core/EndlessPressure.ts');
const { findGroups } = require('../assets/scripts/core/MatchFinder.ts');
const { placementsFor } = require('../assets/scripts/core/PiecePlacement.ts');
const { simulateLock, writePiece } = require('../assets/scripts/core/Simulator.ts');
const { dropYForPose } = require('../assets/scripts/core/CollisionService.ts');
const { ReplayPlayer } = require('../assets/scripts/core/ReplayPlayer.ts');
const { replayStore } = require('../assets/scripts/service/ReplayStore.ts');
const { storage, StorageKey } = require('../assets/scripts/service/StorageService.ts');
Module._load = load;

async function start(config) {
    const game = new GameController();
    game._pool = { play() {}, clear() {} };
    const hud = new Proxy({ setTitle: text => { game.title = text; } }, { get: (view, key) => view[key] ?? (() => {}) });
    game._view = { hud, clearScoreStars() {}, pad: { setEnabled: flag => { game.padEnabled = flag; } } };
    await game.startRun(config);
    return game;
}

async function place(game, rotation, col) {
    for (let n = 0; n < rotation; n++) game.rotate();
    while (game._piece.x !== col) assert.ok(game.tryMove(Math.sign(col - game._piece.x), 0));
    assert.equal(game._piece.rotation, rotation);
    const score = game._score.score;
    let rigidLanding;
    if (game._config.basicRules) {
        const board = game._model.clone();
        const piece = game._piece;
        const y = dropYForPose(board, piece.cells, col, piece.y, null);
        writePiece(board, piece.cells, col, y, piece.color, piece.pid, 1);
        if (!findGroups(board).length && !board.fullRows().length) rigidLanding = board;
    }
    game.hardDrop();
    await new Promise(resolve => setImmediate(resolve));
    assert.notEqual(game._fsm.state, 'resolving');
    if (rigidLanding) {
        assert.equal(game._score.score, score);
        assert.deepEqual(game._model.grid, rigidLanding.grid);
    }
}

async function main() {
    // Use the real boot and Home routing paths with a failed first Home request.
    const bootEntry = new GameEntry();
    bootEntry.isValid = true;
    const bootDelays = new Map();
    bootEntry.scheduleOnce = (fn, seconds) => bootDelays.set(fn, seconds);
    bootEntry.unschedule = fn => bootDelays.delete(fn);
    bootEntry._preloadHome = async () => {};
    bootEntry._placeAd = () => {};
    let clickRetry;
    let tip;
    let homeLoads = 0;
    let homeBindings = 0;
    const bootView = { node: { off() { clickRetry = null; }, once(event, fn) { clickRetry = fn; } },
        setProgress(value, text) { tip = text; } };
    const bootManager = { get: () => bootView, closeLayer() {}, open: async () =>
        ++homeLoads === 1 ? null : { bind() { homeBindings++; } } };
    bootEntry.uiRoot = { getComponent: () => bootManager };
    const managerType = presentation['../ui/UIManager'].UIManager;
    managerType.instance = bootManager;
    presentation.cc.Node = { EventType: { TOUCH_END: 'touch-end' } };
    const bootAssets = presentation['../service/AssetService'].assets;
    let bundles = 0;
    bootAssets.loadBundle = async () => ++bundles > 1;
    try {
        await bootEntry._boot();
        assert.equal(bootEntry._booted, false);
        assert.equal(bootDelays.get(clickRetry), 1);
        await bootEntry._boot();
        assert.equal(homeLoads, 1);
        assert.match(tip, /重试/);
        assert.equal(bootEntry._booted, false);
        assert.equal(bootDelays.get(clickRetry), 2);
        clickRetry();
        await bootEntry._boot(); // a second tap while loading must not open another Home
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(homeBindings, 1);
        assert.equal(bootEntry._booted, true);
        assert.equal(bootDelays.has(bootEntry._retryBoot), false);
    } finally {
        managerType.instance = manager;
        delete bootAssets.loadBundle;
        delete presentation.cc.Node;
    }
    const onboarding = new GameEntry();
    for (const target of [endlessConfig(71), levelConfig(LEVELS[0]), dailyConfig({
        id: 1, moveLimit: 6, goal: { type: 'cells', target: 12 },
        board: Array(16).fill('..........'), queue: [{ shape: 0, color: 1 }],
    })]) {
        storage.remove(StorageKey.FirstClear);
        storage.remove(StorageKey.TouchTutorialSeen);
        const options = onboarding._runOptions(target);
        assert.equal(options.firstClearTarget, target);
        const game = await start(options.config);
        const coins = storage.getNumber(StorageKey.Coins);
        const before = storage.levelProgress();
        game._firstClearTarget = options.firstClearTarget;
        game.scheduleOnce = callback => callback();
        await place(game, 0, game._piece.x);
        assert.equal(game._config, target);
        assert.equal(storage.getString(StorageKey.FirstClear), 'completed');
        assert.equal(storage.getNumber(StorageKey.Coins), coins);
        assert.deepEqual(storage.levelProgress(), before);
    }
    storage.remove(StorageKey.FirstClear);
    const skip = onboarding._runOptions(endlessConfig(17));
    const exercise = await start(skip.config);
    exercise._firstClearTarget = skip.firstClearTarget;
    exercise._finishFirstClear(false);
    assert.equal(exercise._config.mode, 'endless');
    assert.equal(storage.getString(StorageKey.FirstClear), 'skipped');
    storage.remove(StorageKey.FirstClear);
    storage.set(StorageKey.TouchTutorialSeen, true);
    assert.equal(onboarding._runOptions(levelConfig(LEVELS[0])).config.firstClearPractice, undefined);

    const returningTarget = endlessConfig(73);
    const account = { envVersion: 'release', version: '1.0.0' };
    globalThis.wx = { getAccountInfoSync: () => ({ miniProgram: account }), getDeviceInfo: () => ({ platform: 'ios' }) };
    try {
        // An old save with only the gesture tutorial flag has no release recorded yet.
        const firstRelease = onboarding._runOptions(returningTarget);
        assert.equal(firstRelease.firstClearTarget, returningTarget);
        const practice = await start(firstRelease.config);
        assert.equal(storage.getString(StorageKey.FirstClearVersion.release), '');
        practice._firstClearTarget = firstRelease.firstClearTarget;
        practice._finishFirstClear(false);
        assert.equal(practice._config, returningTarget);
        assert.equal(storage.getString(StorageKey.FirstClearVersion.release), '1.0.0');
        assert.equal(onboarding._runOptions(returningTarget).config, returningTarget);

        account.version = '1.1.0';
        const upgrade = onboarding._runOptions(returningTarget);
        const upgradedPractice = await start(upgrade.config);
        upgradedPractice._firstClearTarget = upgrade.firstClearTarget;
        upgradedPractice.scheduleOnce = callback => callback();
        await place(upgradedPractice, 0, upgradedPractice._piece.x);
        assert.equal(upgradedPractice._config, returningTarget);
        assert.equal(storage.getString(StorageKey.FirstClearVersion.release), '1.1.0');
        assert.equal(onboarding._runOptions(returningTarget).config, returningTarget);

        for (const channel of ['develop', 'trial']) {
            account.envVersion = channel;
            for (const [reported, buildId, expected] of [
                ['', '101', 'build-101'], ['', '102', 'build-102'], [' 1.2.0 ', '102', '1.2.0'],
            ]) {
                account.version = reported;
                globalThis.__eliminateBlocksBuildId = buildId;
                const options = onboarding._runOptions(returningTarget);
                assert.equal(options.firstClearTarget, returningTarget);
                assert.deepEqual(options.config.firstClearVersion, { channel, version: expected });
                const currentPractice = await start(options.config);
                currentPractice._firstClearTarget = options.firstClearTarget;
                currentPractice._finishFirstClear(false);
                assert.equal(currentPractice._config, returningTarget);
                assert.equal(storage.getString(StorageKey.FirstClearVersion[channel]), expected);
                assert.equal(onboarding._runOptions(returningTarget).config, returningTarget);
            }
        }
        for (const envVersion of ['develop', 'trial', 'release']) {
            Object.assign(account, { envVersion, version: envVersion === 'release' ? '1.1.0' : '1.2.0' });
            assert.equal(onboarding._runOptions(returningTarget).config, returningTarget);
        }
        for (const [envVersion, version, device] of [
            ['develop', '', 'devtools'], ['trial', '', 'devtools'],
            ['release', '1.2.0', 'devtools'], ['release', '   ', 'android'],
        ]) {
            Object.assign(account, { envVersion, version });
            globalThis.wx.getDeviceInfo = () => ({ platform: device });
            assert.equal(onboarding._runOptions(returningTarget).config, returningTarget);
        }
        globalThis.wx.getAccountInfoSync = () => { throw Error('unavailable'); };
        assert.equal(onboarding._runOptions(returningTarget).config, returningTarget);
        assert.equal(storage.getString(StorageKey.FirstClearVersion.release), '1.1.0');
    } finally {
        delete globalThis.wx;
        delete globalThis.__eliminateBlocksBuildId;
        for (const key of Object.values(StorageKey.FirstClearVersion)) storage.remove(key);
    }

    const straight = await start({ ...levelConfig(LEVELS[0]), goal: { type: 'cells', target: 99 },
        initialBoard: Array(16).fill('..........'), piecePrefix: [{ shape: 0, color: 0, x: 0 }, { shape: 0, color: 0, x: 4 }] });
    await place(straight, 0, 0);
    assert.equal(straight._score.score, 0);
    await place(straight, 0, 4);
    assert.equal(straight._score.score, 160);

    // The rise schedule and regular cell behavior depend on placement count at any active time.
    const timed = await start({ ...endlessConfig(221),
        piecePrefix: [{ shape: 0, color: 0 }, { shape: 0, color: 1 }, { shape: 0, color: 2 }] });
    timed._run.lockCount = 15;
    timed._elapsed = 119990;
    timed._fsm.force('paused');
    timed.update(10);
    assert.equal(timed._elapsed, 119990);
    timed._fsm.force('playing');
    timed.update(0.05);
    await place(timed, 0, 0);
    assert.deepEqual(timed._model.grid.at(-1), endlessRiseRow(221, 10, nextEndlessRise(16, null)));
    assert.equal(timed._interval, 850);
    timed._model.reset();
    timed._run.lockCount = 24;
    timed._level.setLevel(15);
    await place(timed, 0, 5);
    assert.equal(timed._interval, 850);
    assert.equal(timed._model.grid.at(-1).filter(b => b?.pid < 0).length, 0);
    await place(timed, 0, 0);
    assert.deepEqual(timed._model.grid.at(-1), endlessRiseRow(221, 10, nextEndlessRise(26, null)));

    // A newly risen ordinary block shares a match with a vertical I piece.
    const seed = 221;
    const riseRow = endlessRiseRow(seed, 10, nextEndlessRise(86, null));
    const riseCol = riseRow.findIndex(Boolean);
    const riseColor = riseRow[riseCol].type;
    const mixed = await start({ ...endlessConfig(seed),
        piecePrefix: [{ shape: 1, color: (riseColor + 1) % 5 }, { shape: 0, color: riseColor }] });
    mixed._run.lockCount = 85;
    await place(mixed, 0, 8);
    assert.deepEqual(mixed._model.get(15, riseCol), riseRow[riseCol]);
    const { cells, x, y } = placementsFor(mixed._model, mixed._piece).find(p => p.rotation === 1 && p.x === riseCol);
    const expected = simulateLock(mixed._model.clone(), cells, x, y, riseColor, mixed._piece.pid, { specials: false });
    assert.equal(expected.groups, 1);
    assert.equal(expected.gain, 100);
    await place(mixed, 1, riseCol);
    assert.equal(mixed._score.score, expected.gain);
    assert.equal(mixed._model.get(15, riseCol), null);
    const nextCol = riseRow.findIndex((block, col) => col > riseCol && block);
    assert.deepEqual(mixed._model.get(15, nextCol), riseRow[nextCol]);

    // The first successful lock gives the next new preview a scoring opportunity.
    const assisted = await start({ ...endlessConfig(4),
        piecePrefix: [{ shape: 1, color: 2 }, { shape: 1, color: 1 }] });
    await place(assisted, 0, 0);
    const assistedPreview = assisted._nextPiece.clone();
    await place(assisted, 0, 8);
    assert.deepEqual(assisted._piece, assistedPreview);
    const scoringLanding = placementsFor(assisted._model, assisted._piece).find(({ cells, x, y }) =>
        simulateLock(assisted._model.clone(), cells, x, y, assistedPreview.color, assistedPreview.pid).gain > 0);
    assert.ok(scoringLanding, '盘面辅助预览应有可得分的落点');
    const scoreBeforeAssist = assisted._score.score;
    await place(assisted, scoringLanding.rotation, scoringLanding.x);
    assert.ok(assisted._score.score > scoreBeforeAssist);

    // Capsule clearance applies to the title and card row independently of the left controls.
    assert.deepEqual(platform.getSafeInsets(750, 1688), { top: 0, bottom: 0, capsuleBottom: 0, windowScale: 1 });
    const windowInfo = { windowWidth: 375, windowHeight: 844, screenTop: 20, statusBarHeight: 44,
        safeArea: { top: 44, bottom: 830 } };
    globalThis.wx = {
        getWindowInfo: () => windowInfo,
        getMenuButtonBoundingClientRect: () => ({ top: 52, bottom: 84 }),
    };
    try {
        const insets = platform.getSafeInsets(750, 1688);
        assert.deepEqual(insets, { top: 48, bottom: 68, capsuleBottom: 144, windowScale: 0.5 });
        assert.equal(platform.getSafeInsets(750).top, insets.top);
        const titleOffset = insets.capsuleBottom - insets.top;
        const base = LayoutAdapter.compute(750, 1688, insets.top, insets.bottom);
        const entry = new GameEntry();
        entry._layout = LayoutAdapter.compute(750, 1688, insets.top, insets.bottom, titleOffset);
        assert.equal(entry._layout.headerCenterY, base.headerCenterY);
        assert.equal(entry._layout.cardsCenterY, base.cardsCenterY - titleOffset);
        assert.deepEqual(platform.getSafeInsets(750, 1334), { top: 0, bottom: 0, capsuleBottom: 0, windowScale: 0.5 });

        // Older base libraries can return an empty rectangle or throw from the capsule API.
        delete globalThis.wx.getWindowInfo;
        globalThis.wx.getSystemInfoSync = () => windowInfo;
        globalThis.wx.getMenuButtonBoundingClientRect = () => ({ top: 0, bottom: 0 });
        assert.deepEqual(platform.getSafeInsets(750, 1688), { top: 48, bottom: 68, capsuleBottom: 160, windowScale: 0.5 });
        globalThis.wx.getMenuButtonBoundingClientRect = () => { throw new Error('unsupported'); };
        assert.deepEqual(platform.getSafeInsets(750, 1688), { top: 48, bottom: 68, capsuleBottom: 160, windowScale: 0.5 });
    } finally {
        delete globalThis.wx;
    }

    // Award exactly the missing points on a real lock. Hand two is already promised.
    const base = { shape: 1, color: 1 };
    const single = { shape: -1, color: 1, cells: [{ r: 0, c: 0, color: 1 }] };
    const config = { ...endlessConfig(29), threshold: { score: 500, locks: 10 },
        initialBoard: [...Array(15).fill('..........'), '00........'],
        piecePrefix: [{ shape: 0, color: 0 }, base, single] };
    const scoring = await start(config);
    const promisedSecond = scoring._nextPiece.clone();
    scoring._score.score = 380;
    await place(scoring, 0, 2);
    assert.equal(scoring._score.score, 500);
    assert.equal(scoring._run.lockCount, 1);
    assert.deepEqual(scoring._piece, promisedSecond);
    assert.equal(scoring._nextPiece.cells.length, 1);

    // The daily queue and automatic drop interval stay fixed as the score and hand number rise.
    const { puzzleForDay: fixedDay } = require('../assets/scripts/app/DailyRepo.ts');
    const fixed = fixedDay(332);
    const fixedMoves = require('../scripts/gen-content/daily-solutions.json')[332].moves;
    const slow = await start(dailyConfig({ ...fixed, goal:{type:'cells',target:999} }));
    const fast = await start(dailyConfig({ ...fixed, goal:{type:'cells',target:999} }));
    fast._score.score = 3000;
    for (let i = 0; i < fixedMoves.length; i++) {
        assert.deepEqual(fast._piece,slow._piece);
        assert.deepEqual(fast._nextPiece,slow._nextPiece);
        assert.equal(fast._interval, 850);
        assert.equal(slow._interval,fast._interval);
        await place(slow,...fixedMoves[i]);
        await place(fast,...fixedMoves[i]);
    }

    // A promised preview survives both score and lock thresholds and a rewind across the boundary.
    const lesson = await start(levelConfig(LEVELS[4]));
    lesson._run.talents.mods.undoCharges = 1;
    const promised = lesson._nextPiece.clone();
    const state = lesson._run.rng.getState();
    assert.equal(lesson._run.lockCount, 0);
    assert.equal(lesson._source.capture(), 2);
    lesson.syncPiece();
    assert.equal(lesson._run.rng.getState(), state);
    await place(lesson, 0, lesson._piece.x);
    assert.deepEqual(lesson._piece, promised);
    const five = lesson._nextPiece.clone();
    assert.equal(five.cells.length, 5);
    lesson.undo();
    assert.equal(lesson._run.lockCount, 0);
    assert.equal(lesson._score.score, 0);
    assert.equal(lesson._interval, 850);
    assert.equal(lesson._source.capture(), 2);
    assert.equal(lesson._run.rng.getState(), state);
    assert.deepEqual(lesson._nextPiece, promised);
    await place(lesson, 0, lesson._piece.x);
    assert.deepEqual(lesson._nextPiece, five);
    await place(lesson, 0, lesson._piece.x);
    await place(lesson, 1, lesson._piece.x);
    assert.equal(lesson._run.lockCount, 3);
    assert.ok(ReplayPlayer.verify(lesson._run.recorder.finalize(lesson._score.score)));

    const tutorial = await start(levelConfig(LEVELS[0]));
    await place(tutorial, 0, tutorial._piece.x);
    assert.deepEqual(tutorial._run.goal.levelLines(), ['还需消除 3 格']);
    assert.equal(tutorial._score.score, 60);
    await tutorial.startRun(tutorial._config);
    await place(tutorial, 0, 7);
    assert.equal(tutorial._run.goal.cleared, 0);
    assert.deepEqual([7, 8, 9].map(c => tutorial._model.get(14, c)?.pid), [1, 1, 1]);
    assert.equal(tutorial._model.get(15, 8)?.pid, 1);
    assert.equal(tutorial._model.get(15, 7), null);
    assert.equal(tutorial._model.get(15, 9), null);
    assert.equal(tutorial._piece.pid, 2);
    assert.equal(tutorial._nextPiece.pid, 3);
    assert.equal(tutorial._source.remaining, Infinity);
    // Recreate the occupied cells in the reported bottom five rows, then lock by gravity.
    const reported = await start({ ...endlessConfig(29),
        initialBoard: [...Array(11).fill('..........'), '.3......00', '33...4..0.',
            '32.2.4..02', '22.2..1122', '4.....1123'],
        piecePrefix: [{ shape: 0, color: 1, x: 0 }] });
    const bridges = [[12, 5], [13, 5], [13, 3], [14, 3]];
    const suspended = bridges.map(([r, c]) => reported._model.get(r, c));
    const current = reported._piece;
    for (let step = 0; step <= reported._model.rows && reported._piece === current; step++) reported.stepDown();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reported._run.lockCount, 1);
    assert.equal(reported._run.sugar.bursts, 0);
    assert.equal(reported._score.score, 60);
    const landing = [[14, 5], [15, 5], [14, 3], [15, 3]];
    for (const [i, [r, c]] of landing.entries()) {
        assert.ok(suspended[i]);
        assert.equal(reported._model.get(r, c), suspended[i]);
    }

    const scenarios = [
        // One horizontal and one vertical line share the centre.
        { bottom: ['..1.......', '.111......', '..1.......'], removed: 5, score: 100 },
        // Fill the four middle gaps with a horizontal I.
        { bottom: ['010....010'], removed: 10, score: 200, x: 3 },
    ];
    for (const { bottom, removed, score, x = 6 } of scenarios) {
        const cfg = { ...levelConfig(LEVELS[0]), colorCount: 3, goal: { type: 'cells', target: 200 },
            initialBoard: [...Array(16 - bottom.length).fill('..........'), ...bottom],
            piecePrefix: [{ shape: 0, color: 2, x }] };
        const game = await start(cfg);
        await place(game, 0, x);
        assert.equal(game._run.goal.cleared, removed);
        assert.equal(game._score.score, score);
    }
    const chain = await start(levelConfig(LEVELS[4]));
    await place(chain, 0, chain._piece.x);
    assert.equal(chain._run.goal.cleared, 7);
    assert.equal(chain._score.score, 170);
    // Fill the next spawn edge while leaving a scoring landing at the left.
    for (const [target, won] of [[3, true], [4, false]]) {
        const cfg = { ...levelConfig(LEVELS[0]), goal: { type: 'dual', target, scoreTarget: 60 },
            initialBoard: ['....2.....', ...Array(14).fill('..........'), '00........'],
            piecePrefix: [{ shape: 2, color: 0, x: 1 }, { shape: 1, color: 1, x: 4 }] };
        const game = await start(cfg);
        // Make a stable tower in alternating colors so gravity after the match preserves the obstruction.
        for (let r = 0; r < 16; r++) game._model.set(r, 4, { type: 1 + r % 2, pid: -100 - r });
        await place(game, 0, 1);
        assert.equal(game._fsm.state, 'over');
        assert.equal(game._run.goal.done, won);
        assert.equal(game._run.goal.cleared, 3);
        assert.equal(dialogs.at(-1).title, won ? '通关成功' : '堆到顶了');
        const coins = storage.getNumber(StorageKey.Coins);
        await game._complete(game._run);
        assert.equal(storage.getNumber(StorageKey.Coins), coins);
    }
    // Exact initial board, seed, goal and three legal moves of the pre-fix level 112.
    const original112 = {
        ...endlessConfig(886928), mode: 'level', levelId: 112, shadow: false, mutations: [2],
        mutationTier: 'strong', specials: true, star2: 1160, star3: 1585, goal: { type: 'stone', target: 1 },
        initialBoard: [...Array(15).fill('..........'), 'SS.S......'],
    };
    const stones = await start(original112);
    await place(stones, 0, 4);
    await place(stones, 0, 7);
    await place(stones, 1, 1);
    assert.equal(stones._run.rowsCleared, 1);
    assert.equal(stones._run.stoneCleared, 3);
    assert.equal(stones._run.goal.value, 3);
    assert.equal(stones._run.lockCount, 3);
    assert.equal(stones._fsm.state, 'over');
    assert.equal(stones._piece, null);
    assert.ok(storage.levelProgress().stars[112] >= 1);
    assert.ok(ReplayPlayer.verify(replayStore.latest()));

    const burst = await start({ ...endlessConfig(87109), goal: { type: 'burst', target: 1 } });
    burst._run.sugar.bonus(100);
    burst._model.set(15, 1, { type: 2, pid: 901 });
    burst._model.set(14, 1, { type: 3, pid: 902 });
    burst._model.set(15, 2, { type: 2, pid: 903 });
    await burst.tryBurst();
    assert.equal(burst._run.lockCount, 0);
    assert.equal(burst._run.goal.done, true);
    assert.equal(burst._fsm.state, 'over');
    assert.equal(burst._model.get(14, 1), null);
    assert.equal(burst._model.get(15, 1).pid, 902);
    assert.ok(ReplayPlayer.verify(replayStore.latest()));

    // The burst aligns three blocks from different pieces. Clearing them drops the cap a second time.
    const cascade = await start(endlessConfig(87109));
    const active = cascade._piece;
    const preview = cascade._nextPiece;
    for (let c = 0; c < 4; c++) cascade._model.set(15, c, { type: 0, pid: 920 + c });
    cascade._model.set(14, 0, { type: 0, pid: 924 });
    cascade._model.set(14, 2, { type: 0, pid: 925 });
    cascade._model.set(13, 2, { type: 0, pid: 926 });
    for (const [c, r] of [13, 14, 12].entries()) cascade._model.set(r, c, { type: 1, pid: 930 + c });
    cascade._model.set(12, 0, { type: 4, pid: 940 });
    cascade._model.set(10, 5, { type: 3, pid: 941 });
    cascade._run.sugar.bonus(100);
    await cascade.tryBurst();
    assert.equal(cascade._model.blockCount(), 2);
    assert.equal(cascade._model.get(15, 5)?.pid, 941);
    assert.equal(cascade._model.get(11, 5), null);
    assert.equal(cascade._model.get(15, 0)?.pid, 940);
    assert.equal(cascade._score.score, 7 * 5 + 3 * 20);
    assert.equal(cascade._run.lockCount, 0);
    assert.equal(cascade._piece, active);
    assert.equal(cascade._nextPiece, preview);

    const daily = dailyConfig({
        id: 2, board: [...Array(15).fill('..........'), '....11....'],
        goal: { type: 'dual', target: 6, scoreTarget: 120 }, moveLimit: 1, queue: [{ shape: 0, color: 1 }],
    });
    storage.setJson(StorageKey.Daily, { streak: 4 });
    const last = await start(daily);
    assert.equal(last._run.movesLeft, 1);
    await place(last, 0, 6);
    assert.equal(last._run.movesLeft, 0);
    assert.equal(last._fsm.state, 'over');
    assert.equal(dialogs.at(-1).title, '通关成功');
    assert.equal(last._score.score, 120);
    assert.equal(last._run.goal.cleared, 6);
    await last.startRun({ ...daily, goal: { type: 'dual', target: 6, scoreTarget: 130 } });
    await place(last, 0, 6);
    assert.equal(dialogs.at(-1).title, '步数用尽');
    assert.equal(last.padEnabled, false);
    await last.startRun(last._config);
    assert.equal(last.padEnabled, true);
    assert.equal(last._run.lockCount, 0);

    const unlimited = await start(endlessConfig(10));
    for (let i = 0; i < 3; i++) {
        unlimited._run.sugar.bonus(100);
        await unlimited.tryBurst();
    }
    assert.deepEqual(unlimited._run.recorder.actions.map(a => a.level), [1, 2, 3]);
    assert.equal(unlimited._fsm.state, 'playing');

    // Drive real result buttons, the same-run guard, recording, and wallet writes.
    const ads = platform.ads;
    const rankRecords = [];
    const recordBest = platform.leaderboard.record.bind(platform.leaderboard);
    platform.leaderboard.record = score => { rankRecords.push(score); recordBest(score); };
    const originalPresent = ads.present;
    const originalReady = ads.ready;
    const originalPrepare = ads.prepare;
    const originalLeave = ads.leaveResult;
    let finishAd;
    let presentations = 0;
    let exits = 0;
    let adReady = true;
    const prepared = [];
    const tick = () => new Promise(resolve => setImmediate(resolve));
    ads.ready = () => adReady;
    ads.prepare = placement => prepared.push(placement);
    ads.present = () => { presentations++; return new Promise(resolve => { finishAd = resolve; }); };
    ads.leaveResult = async rewarded => { assert.ok(rewarded); exits++; };
    try {
        const game = await start({ ...endlessConfig(44), piecePrefix: [{ shape: 1, color: 1 }, { shape: 1, color: 2 }] });
        const run = game._run;
        const blockedPiece = game._nextPiece;
        while (game._piece.x > 0) assert.ok(game.tryMove(-1, 0));
        const clearedCells = [[0, blockedPiece.x], [1, blockedPiece.x + 1], [3, 2], [3, 3], [5, 2], [5, 3]];
        clearedCells.forEach(([r, c], i) => game._model.set(r, c, { type: i % 2 + 3, pid: 67 + i }));
        const survivor = { type: 0, pid: 73 };
        game._model.set(5, 9, survivor);
        game._score.score = 140;
        const previousRecord = replayStore.latest()?.id;
        await place(game, 0, 0);
        assert.equal(game._fsm.isOver, true);
        const scoreBeforeRevive = game._score.score;
        const beforeRevive = game._model.clone();
        assert.equal(beforeRevive.blockCount(), 11);
        const expected = beforeRevive.clone();
        for (const [r, c] of clearedCells) expected.set(r, c, null);
        expected.set(5, 9, null);
        expected.set(15, 9, survivor);
        assert.equal(run.cancelled, false);
        assert.equal(replayStore.latest()?.id, previousRecord);
        assert.deepEqual(rankRecords, [], '等待复活时保留本局');
        const offer = dialogs.at(-1);
        assert.equal(offer.subtitle, '看完视频清除一半方块，继续本局');
        offer.buttons[0].onClick();
        offer.buttons[0].onClick();
        offer.buttons[1].onClick();
        assert.equal(presentations, 1);
        assert.deepEqual(game._model.grid, beforeRevive.grid);
        game._onAppHide();
        finishAd({ ended: true, shown: true });
        await tick();
        assert.equal(game._fsm.canAcceptInput(), false);
        game._onAppShow();
        assert.equal(game._fsm.canAcceptInput(), true);
        assert.equal(game._piece, blockedPiece);
        assert.deepEqual(game._model.grid, expected.grid);
        assert.equal(game._model.blockCount(), 5);
        assert.equal(game._score.score, scoreBeforeRevive);
        assert.equal(run.adRevives, 1);
        assert.equal(game._run, run);
        assert.equal(run.recorder.actions.at(-1).t, 'revive');
        game._fail('堆到顶了', true);
        await tick();
        assert.equal(run.cancelled, true);
        const replay = replayStore.latest();
        assert.ok(ReplayPlayer.verify(replay));
        assert.deepEqual(ReplayPlayer.renderAt(replay, replay.actions.length).board.grid, expected.grid);
        assert.deepEqual(rankRecords, [scoreBeforeRevive]);
        const endDialog = dialogs.at(-1);
        assert.equal(endDialog.leaderboard.text, '全服排行');
        assert.equal(endDialog.onReplay, undefined);
        assert.equal(endDialog.score, String(game._score.score));
        assert.deepEqual(endDialog.buttons.map(button => button.text), ['再来一局', '返回首页']);
        dialogs.at(-1).buttons[0].onClick();
        dialogs.at(-1).buttons[1].onClick();
        await tick();
        assert.equal(exits, 1);

        const level = await start(original112);
        const coinsBefore = storage.getNumber(StorageKey.Coins);
        await level._complete(level._run);
        const base = storage.getNumber(StorageKey.Coins) - coinsBefore;
        const result = dialogs.at(-1);
        assert.equal(result.leaderboard, undefined);
        assert.deepEqual(rankRecords, [scoreBeforeRevive], '关卡结算不提交无尽成绩');
        assert.ok(base > 0);
        assert.ok(result.reward.text.includes(String(base)));
        result.reward.onClick();
        result.buttons[0].onClick();
        result.reward.onClick();
        assert.equal(presentations, 2);
        assert.equal(exits, 1);
        finishAd({ shown: true, ended: true });
        await tick();
        result.reward.onClick();
        assert.equal(storage.getNumber(StorageKey.Coins), coinsBefore + 2 * base);
        assert.equal(presentations, 2);
        await level.startRun(original112);
        await level._complete(level._run);
        dialogs.at(-1).reward.onClick();
        const wallet = storage.getNumber(StorageKey.Coins);
        await level.startRun(original112);
        finishAd({ shown: true, ended: true });
        await tick();
        assert.equal(storage.getNumber(StorageKey.Coins), wallet);

        for (const [config, success, expected] of [[original112, false, 5], [daily, false, 5], [daily, true, 10]]) {
            const round = await start(config);
            assert.equal(prepared.at(-1), 'bonus');
            const before = storage.getNumber(StorageKey.Coins);
            if (success) await round._complete(round._run);
            else { round._fail('步数用尽'); await tick(); }
            const result = dialogs.at(-1);
            assert.equal(result.reward.text, `看视频领 ${expected} 金币`);
            const attempts = presentations;
            adReady = false;
            result.reward.onClick();
            assert.equal(presentations, attempts);
            assert.equal(prepared.at(-1), 'bonus');
            adReady = true;
            result.reward.onClick();
            finishAd({ shown: false, ended: false });
            await tick();
            result.reward.onClick();
            finishAd({ shown: true, ended: false });
            await tick();
            assert.equal(storage.getNumber(StorageKey.Coins), before);
            result.reward.onClick();
            finishAd({ shown: true, ended: true });
            await tick();
            assert.ok(activeDialog.claimed);
            assert.equal(round._run.rewardAdShown, true);
            result.reward.onClick();
            assert.equal(presentations, attempts + 3);
            assert.equal(storage.getNumber(StorageKey.Coins), before + expected);
        }

        for (const watch of [false, true]) {
            await game.startRun(endlessConfig(55));
            game._model.set(0, 0, { type: 0, pid: 1 });
            const beforeAd = game._model.clone();
            game._fail('堆到顶了', true);
            await tick();
            dialogs.at(-1).buttons[watch ? 0 : 1].onClick();
            if (watch) finishAd({ shown: true, ended: false });
            await tick();
            assert.equal(game._run.cancelled, true);
            assert.equal(game._run.adRevives, 0);
            assert.deepEqual(game._model.grid, beforeAd.grid);
        }

        // The HUD promises the actual holes, and a rise can offer the same one-use revive.
        await game.startRun(endlessConfig(221));
        const pressureRun = game._run;
        let warning;
        game._view.hud.setGoal = (_visible, heading, detail) => { warning = [heading, detail]; };
        game._view.hud.showRunGoal = () => { warning = undefined; };
        pressureRun.lockCount = 12;
        game._refreshProgress(pressureRun);
        assert.equal(warning[0], '再落 4 块升行');
        pressureRun.lockCount = 14;
        await place(game, 0, 0);
        assert.equal(warning[0], '再落 1 块升行');
        const promisedHoles = warning[1];
        const preview = game._nextPiece;
        game._model.set(0, 9, { type: 1, pid: 900 });
        await place(game, 0, 0);
        const holes = game._model.grid.at(-1).flatMap((b, i) => b ? [] : [i + 1]);
        assert.equal(holes.length, 3);
        assert.equal(promisedHoles, '缺口列 ' + holes.join('、'));
        assert.equal(dialogs.at(-1).title, '被升行挤出');
        assert.equal(game._fsm.isOver, true);
        dialogs.at(-1).buttons[0].onClick();
        finishAd({ shown: true, ended: true });
        await tick();
        assert.equal(pressureRun.adRevives, 1);
        assert.equal(game._piece, preview);
        assert.equal(warning, undefined);
        for (let lock = 17; lock <= 26; lock++) {
            // Isolate the timer from unrelated clears and spawn collisions.
            game._model.grid.forEach(row => row.fill(null));
            await place(game, 0, 0);
            const risen = game._model.grid.at(-1).some(b => b?.pid < 0);
            assert.equal(risen, lock === 26);
        }

        await game.startRun(endlessConfig(221));
        game._run.lockCount = 84;
        await place(game, 0, 0);
        assert.equal(warning[0], '再落 1 块升行');
        game._model.set(0, 9, { type: 1, pid: 900 });
        await place(game, 0, 0);
        assert.equal(dialogs.at(-1).title, '被升行挤出');
        assert.deepEqual(game._model.grid.at(-1), endlessRiseRow(221, 10, nextEndlessRise(86, null)));
        const occupied = game._model.blockCount();
        dialogs.at(-1).buttons[0].onClick();
        finishAd({ shown: true, ended: true });
        await tick();
        assert.ok(game._fsm.canAcceptInput());
        assert.equal(game._run.adRevives, 1);
        assert.equal(game._model.blockCount(), Math.floor(occupied / 2));
        assert.ok(game._model.grid.at(-1).some(b => b?.pid < 0));
        assert.equal(warning, undefined);
    } finally {
        platform.leaderboard.record = recordBest;
        ads.present = originalPresent;
        ads.ready = originalReady;
        ads.prepare = originalPrepare;
        ads.leaveResult = originalLeave;
    }

    const mirror = await start({ ...endlessConfig(166299), mutations: [3] });
    mirror._piece.cells = [{ r: 0, c: 0 }, { r: 0, c: 1 }, { r: 1, c: 0 }, { r: 1, c: 1 }];
    mirror._piece.x = 0;
    mirror._piece.y = 13;
    mirror._model.set(15, 9, { type: 2, pid: 501 });
    assert.equal(dropYForPose(mirror._model, mirror._piece.cells, 0, 13, mirror._run.mutation), 13);
    mirror.stepDown();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(mirror._model.get(15, 9)?.pid, 501);

    const rewind = await start({
        ...endlessConfig(221), mode: 'level', goal: { type: 'rows', target: 8 }, shadow: false,
    });
    rewind._run.talents.mods.undoCharges = 1;
    rewind._run.goal.onRowClear(2);
    rewind._model.set(15, 9, { type: 3, pid: 44, special: 'bomb', specialOrder: 2 });
    const original = rewind._piece.clone();
    const originalPreview = rewind._nextPiece.clone();
    const sourceIndex = rewind._source.capture();
    const beforeRandom = rewind._run.rng.getState();
    const board = rewind._model.clone();
    await place(rewind, 0, 0);
    rewind.undo();
    assert.deepEqual(rewind._model.grid, board.grid);
    assert.deepEqual(rewind._piece.cells, original.cells);
    assert.equal(rewind._piece.pid, original.pid);
    assert.equal(rewind._nextPiece.pid, originalPreview.pid);
    assert.equal(rewind._run.goal.value, 2);
    assert.equal(rewind._run.recorder.actions.length, 0);
    assert.equal(rewind._run.rng.getState(), beforeRandom);
    assert.equal(rewind._source.capture(), sourceIndex);
    assert.equal(rewind._undoUsed, 1);
    await place(rewind, 0, 0);
    assert.equal(rewind._piece.pid, originalPreview.pid);
    assert.ok(ReplayPlayer.verify(rewind._run.recorder.finalize(rewind._score.score)));

    // An unbroken stone column reaches the ceiling while a separate three-cell group clears.
    // Lock 9 is the first frost event in the light tier. The full-meter lock bonus adds 5.
    for (const [target, initialEnergy, score, energy, won] of [
        [65, 100, 65, 100, true], [66, 100, 65, 100, false],
        [60, 0, 60, 10, true], [61, 0, 60, 10, false],
    ]) {
        const frost = await start({
            ...endlessConfig(55433), mode: 'level', mutations: [1], star2: 1755, star3: 1950, goal: { type: 'score', target },
            initialBoard: [...Array(15).fill('.........S'), '222......S'],
            pieceQueue: [{ shape: 0, color: 1, x: 4 }, { shape: 0, color: 3, x: 3 }],
        });
        frost._run.sugar.bonus(initialEnergy);
        frost._run.lockCount = 8;
        await place(frost, 0, 4);
        assert.equal(frost._run.lockCount, 9);
        assert.equal(frost._score.score, score);
        assert.equal(frost._run.sugar.value, energy);
        assert.equal(frost._fsm.state, 'over');
        assert.equal(frost._run.goal.done, won);
        assert.equal(dialogs.at(-1).title, won ? '通关成功' : '被霜降挤出');
        assert.ok(ReplayPlayer.verify(replayStore.latest()));
        // Compare the whole recorded terminal board, including the actual inserted row on failure.
        assert.deepEqual(ReplayPlayer.renderAt(replayStore.latest(), 1).board.grid, frost._model.grid);
    }

    for (const type of ['stone', 'color']) {
        const bottom = type === 'stone' ? '.......1.S' : '.......1.3';
        const shield = await start({
            ...endlessConfig(55433), mode: 'level', star2: 1755, star3: 1950,
            goal: { type, color: 3, target: 1 },
            initialBoard: [...Array.from({ length: 15 }, (_, r) => `.......${r % 2}..`), bottom],
            pieceQueue: [{ shape: 0, color: 0, x: 0 }, { shape: 1, color: 2, x: 7 }],
        });
        shield._run.talents.mods.shieldCharges = 1;
        await place(shield, 0, 0);
        assert.equal(shield._run.shieldsUsed, 1, type);
        assert.equal(shield._run.rowsCleared, 0, type);
        assert.equal(shield._run.goal.value, 1, type);
        assert.equal(shield._run.lockCount, 1);
        assert.equal(shield._fsm.state, 'over');
        assert.equal(shield._piece, null);
        assert.ok(ReplayPlayer.verify(replayStore.latest()));
    }

    const protectedRun = await start(endlessConfig(71));
    protectedRun._run.talents.mods.shieldCharges = 1;
    const obstacle = protectedRun._nextPiece;
    const blockCol = obstacle.x + obstacle.cells[0].c;
    protectedRun._model.set(obstacle.cells[0].r, blockCol, { type: 4, pid: 785 });
    protectedRun.spawnNext();
    assert.equal(protectedRun._run.shieldsUsed, 1);
    assert.equal(protectedRun._fsm.state, 'playing');
    assert.equal(protectedRun._model.get(obstacle.cells[0].r + 2, blockCol).pid, 785);

    const pending = await start(endlessConfig(33));
    let resume;
    pending._view.board = { rebuild: () => new Promise(resolve => { resume = resolve; }) };
    const old = pending.lock();
    pending._view.board = undefined;
    await pending.startRun(original112);
    const currentPiece = pending._piece;
    resume();
    await old;
    assert.equal(pending._piece, currentPiece);
    assert.equal(pending._run.lockCount, 0);
    assert.equal(pending._fsm.state, 'playing');
    const hidden = await start(endlessConfig(12));
    hidden.hardDrop();
    hidden._onAppHide();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(hidden._fsm.state, 'paused');
    assert.equal(dialogs.at(-1).title, '已暂停');
    hidden.resume();
    assert.equal(hidden._fsm.state, 'playing');

    const background = new GameController();
    const loads = [];
    presentation['../service/AssetService'].assets.loadSpriteFrameFromBundle =
        () => new Promise(resolve => loads.push(resolve));
    const bg = {};
    background._view = { bg };
    background._config = endlessConfig(1);
    background._setBackground();
    background._config = levelConfig(LEVELS[90]);
    background._setBackground();
    loads[1]('new');
    await Promise.resolve();
    loads[0]('stale');
    await Promise.resolve();
    assert.equal(bg.spriteFrame, 'new');
    background._setBackground();
    background._view = null;
    loads[2]('released');
    await Promise.resolve();
    assert.equal(bg.spriteFrame, 'new');
    background._view = { bg };
    background._setBackground();
    loads[3](null);
    await Promise.resolve();
    loads[4]('chapter fallback');
    await Promise.resolve();
    assert.equal(bg.spriteFrame, 'chapter fallback');

    const route = new GameEntry();
    route._layout = {};
    const bundleCompletions = [];
    const started = [];
    route._loadBundleSafe = () => new Promise(resolve => bundleCompletions.push(resolve));
    route._openGameScreen = async () => ({
        node: { getComponent: () => ({ boot: opts => started.push(opts.config) }) },
    });
    const toEndless = route._startEndless();
    const toLevel = route._startLevel(1);
    bundleCompletions[1](true);
    await toLevel;
    bundleCompletions[0](true);
    await toEndless;
    assert.deepEqual(started.map(config => config.mode), ['level']);
    assert.equal(started[0].goal.type, 'cells');

    // Two level requests both reach the real UI manager before either prefab finishes loading.
    const deferredUi = new UIManager();
    deferredUi.layerScene = { children: [] };
    const viewModule = presentation['../ui/UIManager'].UIManager;
    viewModule.instance = deferredUi;
    const prefabLoads = [];
    presentation['../service/AssetService'].assets.loadPrefab = () => new Promise(resolve => prefabLoads.push(resolve));
    const notices = [];
    deferredUi.toast = async msg => { notices.push(msg); };
    const racing = new GameEntry();
    racing._layout = {};
    racing._loadBundleSafe = async () => true;
    let homes = 0;
    racing._openHome = async () => { homes++; racing._route++; };
    const newGames = [];
    const gameView = { onOpen() {}, onClose() {}, releaseNativeAd() { this.nativeAd?.dispose(); this.nativeAd = null; } };
    const prefab = {
        setParent() {}, setPosition() {}, setSiblingIndex() {}, destroy() {},
        getComponent(type) {
            if (type === GameController) return { boot: opts => newGames.push((opts.firstClearTarget ?? opts.config).levelId) };
            if (type?.name === 'UIView') return gameView;
            return null;
        },
    };
    gameView.node = prefab;
    const toOne = racing._startLevel(1);
    await Promise.resolve();
    const toTwo = racing._startLevel(2);
    await Promise.resolve();
    assert.equal(prefabLoads.length, 2);
    prefabLoads[0](prefab);
    await toOne;
    prefabLoads[1](prefab);
    await toTwo;
    assert.equal(homes, 0);
    assert.equal(notices.length, 0);
    assert.deepEqual(newGames, [2]);
    const missingBoard = racing._startLevel(1);
    await Promise.resolve();
    prefabLoads[2](null);
    await missingBoard;
    assert.equal(homes, 1);
    assert.deepEqual(notices, ['棋盘加载失败，请重试']);
    viewModule.instance = manager;

    // Crossing midnight keeps check-in eligibility on the original day.
    const NativeDate = Date;
    let clock = new NativeDate(2026, 11, 31, 23, 59);
    global.Date = class extends NativeDate {
        constructor(...args) { super(...(args.length ? args : [clock.getTime()])); }
        static now() { return clock.getTime(); }
    };
    try {
        const lastOfYear = dailyConfig({ ...daily, id: 365, board: daily.initialBoard, queue: daily.pieceQueue });
        assert.equal(lastOfYear.dailyYear, 2026);
        const yearEnd = await start(lastOfYear);
        clock = new NativeDate(2027, 0, 1, 0, 1);
        await place(yearEnd, 0, 6);
        assert.equal(replayStore.bestMoves(365, new Date(2026, 11, 31)), 1);
        assert.equal(replayStore.bestMoves(365, new Date()), 0);
        await yearEnd.startRun(lastOfYear);
        await place(yearEnd, 0, 6);
        assert.equal(replayStore.bestMoves(365, new Date()), 0);
        assert.equal(replayStore.streak(new Date()), 1);
    } finally { global.Date = NativeDate; }

    const { puzzleForDay } = require('../assets/scripts/app/DailyRepo.ts');
    const solutions = require('../scripts/gen-content/daily-solutions.json');
    for (let day = 1; day <= 365; day++) {
        const puzzle = puzzleForDay(day);
        const game = await start(dailyConfig(puzzle));
        const moves = solutions[day].moves;
        const progress = require('../scripts/gen-content/daily-proof.ts').replayDaily(puzzle, moves, true);
        assert.equal(moves.length, puzzle.solutionLength);
        for (const [index, [rotation, col]] of moves.entries()) {
            const context = 'day ' + day + ', move ' + (index + 1);
            assert.equal(game._fsm.state, 'playing', context);
            assert.equal(game._run.goal.done, false, context);
            assert.equal(game._piece.shapeIndex, puzzle.queue[index].shape, context);
            assert.equal(game._piece.color, puzzle.queue[index].color, context);
            await place(game, rotation, col);
            assert.equal(game._run.goal.cleared, progress[index].cells, context);
            assert.equal(game._score.score, progress[index].score, context);
            assert.deepEqual(game._model.grid, progress[index].board, context);
            assert.equal(game._run.sugar.value, 0, context);
            assert.ok(game._model.grid.flat().every(b => !b || (!b.special && b.type >= 0)), context);
        }
        assert.equal(game._run.goal.done, true, 'day ' + day);
        assert.equal(game._fsm.state, 'over', 'day ' + day);
        assert.equal(dialogs.at(-1).title, '通关成功', 'day ' + day);
        assert.equal(game._run.lockCount, puzzle.solutionLength);
    }
    const { GreedyBot } = require('../assets/scripts/core/Solver.ts');
    const { RunBootstrapper } = require('../assets/scripts/controller/RunBootstrapper.ts');
    for (const level of LEVELS) {
        const config = levelConfig(level);
        const board = RunBootstrapper.buildBoard(config);
        const witness = GreedyBot.playLevel(config, board);
        const context = 'level ' + level.id;
        assert.equal(witness.done, true, context + ' has no winning witness');
        const game = await start(config);
        for (const [index, action] of witness.actions.entries()) {
            assert.equal(game._fsm.state, 'playing', context + ' action ' + index);
            if (action.type === 'lock') await place(game, action.rotation, action.x);
            else {
                selectedColor = action.color;
                assert.equal(game._run.sugar.full, true, context + ' action ' + index);
                await game.tryBurst();
            }
        }
        assert.equal(game._run.goal.done, true, context);
        assert.equal(game._fsm.state, 'over', context);
        assert.equal(game._run.lockCount, witness.steps, context + ' steps');
        assert.equal(game._score.score, witness.score, context + ' score');
        assert.equal(game._run.goal.cleared, witness.cleared, context + ' cleared');
        assert.ok(dialogs.at(-1).stars >= 1, context + ' stars');
    }
    console.log('180 个正式关卡种子的见证通过控制器验证，通关步数与分数均一致');
    const stars = require('../scripts/gen-content/level-star-witnesses.json');
    const starOrder = [...LEVELS].sort((a, b) => Number(b.chapter === 1 || b.slot === 20) - Number(a.chapter === 1 || a.slot === 20));
    for (const level of starOrder) {
        for (const rating of [2, 3]) {
            const context = 'level ' + level.id + ', stars ' + rating;
            const witness = stars[level.id]?.[rating];
            assert.ok(witness, context);
            const game = await start(levelConfig(level));
            for (const [rotation, col] of witness.moves) {
                assert.equal(game._fsm.state, 'playing', context);
                assert.equal(game._run.goal.done, false, context);
                await place(game, rotation, col);
            }
            assert.equal(game._fsm.state, 'over', context);
            assert.equal(game._run.lockCount, witness.moves.length, context);
            assert.equal(game._score.score, witness.score, context);
            assert.equal(dialogs.at(-1).stars, rating, context);
        }
    }
    console.log('360 条二星／三星见证已通过正式控制器重放');
    const { weeklyConfig } = require('../assets/scripts/app/GameMode.ts');
    const weekly = require('../assets/scripts/core/WeeklyChallenge.ts');
    const cloudWeekly = require('../build-templates/wechatgame/cloudfunctions/weeklyChallenge/leaderboard.js');
    const { memoryDatabase } = require('./leaderboard.test.cjs');
    const db = memoryDatabase();
    const identity = { APPID: 'test-app', OPENID: 'test-player' };
    let replay;
    for (const style of [0, 1, 2, 3]) {
        const game = await start(weeklyConfig());
        for (let index = 0; !game._fsm.isOver && index < weekly.WEEKLY.pieces; index++) {
            const poses = placementsFor(game._model, game._piece);
            assert.ok(poses.length);
            const choice = index === 0 && style === 0
                ? poses.find(pose => pose.x === 3 && pose.rotation === 0)
                : poses[(index * 11 + style * 5) % poses.length];
            await place(game, choice.rotation, choice.x);
            if (index === 0 && style === 0) assert.ok(game._model.grid.flat().some(block => block?.special));
        }
        assert.equal(game._fsm.state, 'over');
        const payload = { challenge: weekly.WEEKLY.id, version: weekly.WEEKLY.version, actions: game._run.weeklyActions };
        const verified = weekly.replayWeekly(payload);
        assert.equal(verified.score, game._score.score);
        assert.equal(verified.locks, game._run.lockCount);
        assert.equal(verified.board, game._model.dump());
        assert.equal(game._run.adRevives, 0);
        assert.equal(dialogs.at(-1).buttons[0].text, '再试一次');
        if (!replay) replay = { ...payload, score: verified.score };
    }
    const submit = { ...replay, action: 'submit', score: 100000000 };
    const time = weekly.WEEKLY.opens;
    const scores = await Promise.all([submit, submit, submit].map(payload => cloudWeekly.invokeWeekly(db, identity, payload, time)));
    assert.deepEqual(scores, Array(3).fill({ accepted: true, score: replay.score }));
    const list = await cloudWeekly.invokeWeekly(db, identity, { ...replay, action: 'list' }, time);
    assert.equal(list.me.score, replay.score);
    assert.equal(list.me.rank, 1);
    assert.equal((await cloudWeekly.invokeWeekly(db, { ...identity, APPID: 'other' }, { ...replay, action: 'list' }, time)).me, null);
    await assert.rejects(cloudWeekly.invokeWeekly(db, identity, submit, weekly.WEEKLY.closes), /closed/);
    await assert.rejects(cloudWeekly.invokeWeekly(db, identity, { ...submit, version: 0 }, time), /version/);
    await assert.rejects(cloudWeekly.invokeWeekly(db, identity, { ...submit, actions: 'LLLLLLLLL!' }, time), /movement/);
    await assert.rejects(cloudWeekly.invokeWeekly(db, identity, { ...submit, actions: '!' }, time), /Incomplete/);
    assert.throws(() => weekly.replayWeekly({ ...replay, actions: replay.actions + '!' }), /after round/);
    console.log('固定种子周挑战：正式控制器与本地云函数复算一致，窗口、版本、非法动作、重复写入和身份隔离通过');
    const hintAssets = presentation['../service/AssetService'].assets;
    const previousPrefab = hintAssets.getPrefab;
    const now = new Date(2028, 0, 1, 12);
    global.Date = class extends NativeDate {
        constructor(...args) { super(...(args.length ? args : [now.getTime()])); }
        static now() { return now.getTime(); }
    };
    try {
        storage.remove(StorageKey.Daily);
        storage.set(StorageKey.Coins, 29);
        const hintGame = async () => {
            const game = await start(dailyConfig(puzzleForDay(1)));
            game.scheduleOnce = () => {};
            game._view.fxLayer = {};
            game._view.board = { cellToLocal: () => ({ x: 0, y: 0 }) };
            return game;
        };
        const first = await hintGame();
        hintAssets.getPrefab = () => null;
        await first.tryHint();
        assert.equal(storage.wallet().freeHintUsed, false);
        hintAssets.getPrefab = () => ({ isValid: true, setParent() {}, setPosition() {}, getComponent() { return null; }, destroy() {} });
        await Promise.all([first.tryHint(), first.tryHint()]);
        assert.equal(storage.wallet().freeHintUsed, true);
        assert.equal(storage.getNumber(StorageKey.Coins), 29);
        assert.equal(storage.wallet().lastHintDate, '2028-01-01');
        now.setDate(2);
        const second = await hintGame();
        await second.tryHint();
        assert.equal(storage.getNumber(StorageKey.Coins), 29);
        assert.equal(storage.wallet().lastHintDate, '2028-01-01');
        storage.changeCoins(1);
        await second.tryHint();
        second._run.cancel();
        assert.equal(storage.getNumber(StorageKey.Coins), 0);
        const reopened = await hintGame();
        await reopened.tryHint();
        assert.equal(reopened._highlightNodes.length, 0);
        assert.equal(storage.wallet().lastHintDate, '2028-01-02');
    } finally {
        global.Date = NativeDate;
        hintAssets.getPrefab = previousPrefab;
    }
    console.log('每日提示：正式控制器通过不可用、首次免费、重复、余额不足、余额刚好和扣费后退出');
    console.log('365 道每日残局均经控制器旋转、横移与直落，在见证的最后一步通关');
    console.log('控制器回归通过：原第112关三次落子、糖爆立即通关、末步胜负、同模式重试、糖爆三级、镜像阻挡、旧局取消、实录回放');
}
if (require.main === module) main().catch(err => { console.error(err); process.exitCode = 1; });
module.exports = { start, dialogs, animation: presentation['../utils/Anim'], manager };
