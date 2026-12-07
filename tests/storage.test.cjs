/** Exercise the game services with an isolated, quota-limited localStorage. */
const assert = require('node:assert/strict');
const Module = require('node:module');
require('tsx/cjs');

const disk = new Map();
let quotaExceeded = false;
const localStorage = {
    getItem: key => disk.get(key) ?? null,
    setItem(key, value) {
        if (quotaExceeded) throw new Error('quota exceeded');
        disk.set(key, value);
    },
    removeItem(key) {
        if (quotaExceeded) throw new Error('storage unavailable');
        disk.delete(key);
    },
};
const load = Module._load;
Module._load = function (name, ...args) {
    return name === 'cc' ? { sys: { localStorage } } : load.call(this, name, ...args);
};
const { storage, StorageKey } = require('../assets/scripts/service/StorageService.ts');
const { replayStore: records } = require('../assets/scripts/service/ReplayStore.ts');
Module._load = load;

assert.equal(storage.getNumber('missing', 7), 7);
storage.setJson(StorageKey.Coins, 30);
assert.equal(storage.getNumber(StorageKey.Coins), 30);
storage.set(StorageKey.Coins, 15);
quotaExceeded = true;
storage.set(StorageKey.Coins, 45);
assert.equal(storage.getNumber(StorageKey.Coins), 45);
quotaExceeded = false;
storage.set(StorageKey.Coins, 10);
assert.equal(disk.get(StorageKey.Coins), '10');
storage.set('obsolete', 'old');
quotaExceeded = true;
storage.set(StorageKey.EndlessBest, 240);
storage.remove('obsolete');
storage.set('latest', 'first');
storage.set('latest', 'last');
assert.equal(storage.getString('obsolete'), '');
quotaExceeded = false;
storage.set('unrelated', 'ok');
assert.equal(disk.get(StorageKey.EndlessBest), '240');
assert.equal(disk.get('latest'), 'last');
assert.equal(disk.has('obsolete'), false);
const restarted = new storage.constructor();
assert.equal(restarted.endlessBest(), 240);
assert.equal(restarted.getString('obsolete'), '');
assert.equal(restarted.getString('latest'), 'last');
disk.delete(StorageKey.EndlessBest);
storage.setJson(StorageKey.LevelStars, { stars: { 2: 0, 3: 3 } });
assert.deepEqual(storage.levelProgress(), { unlocked: 4, stars: { 2: 1, 3: 3 } });
storage.setJson(StorageKey.LevelStars, { unlocked: 4 });
assert.deepEqual(storage.levelProgress(), { unlocked: 4, stars: {} });

for (const [record, unlocked] of [
    [{ unlocked: 120, stars: {119: 2} }, 120],
    [{ unlocked: 120, stars: {120: 2} }, 121],
    [{ unlocked: 122, stars: {120: 3, 121: 2} }, 122],
    [{ unlocked: 179, stars: {179: 1} }, 180],
    [{ unlocked: 180, stars: {180: 3, 181: 2} }, 180],
]) {
    disk.set(StorageKey.LevelStars, JSON.stringify({v: 1, data: record}));
    const loaded = storage.levelProgress();
    assert.equal(loaded.unlocked, unlocked);
    assert.equal(loaded.stars[121], record.stars[121]);
    assert.equal(loaded.stars[181], undefined);
}
const dec = new Date(2026, 11, 31);
const jan = new Date(2027, 0, 1);
storage.setJson(StorageKey.Daily, { lastDoneDate: '364', streak: 99, done: [363, 364], bestMoves: { 364: 8 } });
assert.equal(records.streak(dec), 2);
records.markDailyDone(365, 6, dec);
records.markDailyDone(365, 4, dec);
records.markDailyDone(360, 5, dec);
assert.equal(records.streak(dec), 3);
assert.equal(records.bestMoves(365, dec), 4);
assert.deepEqual(records.dailyDone(jan), []);
records.markDailyDone(1, 7, jan);
assert.equal(records.streak(jan), 4);
assert.deepEqual(records.dailyDone(jan), [1]);
assert.equal(records.bestMoves(364, dec), 8);
records.markDailyDone(365, 3, jan, dec.getFullYear());
assert.equal(records.bestMoves(365, dec), 3);
assert.equal(records.bestMoves(365, jan), 0);
assert.equal(records.streak(jan), 4);
assert.equal(records.streak(new Date(2027, 0, 3)), 0);
assert.equal(records.canUseHint(jan), true);
records.markHintUsed(jan);
assert.equal(records.canUseHint(jan), false);
assert.equal(records.canUseHint(dec), false);
assert.equal(records.canUseHint(new Date(2027, 0, 2)), true);
storage.setJson(StorageKey.Daily, { streak: 4 });
assert.doesNotThrow(() => records.markDailyDone(1, 2, jan));
const leap28 = new Date(2028, 1, 28);
records.markDailyDone(59, 4, leap28);
records.markDailyDone(59, 3, new Date(2028, 1, 29));
records.markDailyDone(60, 4, new Date(2028, 2, 1));
assert.equal(records.streak(new Date(2028, 2, 1)), 3);
assert.equal(records.dailyStatus('2028-02-28', leap28).moves, 4);
assert.equal(records.dailyStatus('2028-02-29', leap28).moves, 3);
assert.equal(records.streak(leap28), 1);
storage.setJson(StorageKey.Daily, { years: { 2028: { done: [59], bestMoves: { 59: 7 } } } });
assert.equal(records.dailyStatus('2028-02-28', leap28).moves, 7);
assert.equal(records.dailyStatus('2028-02-29', leap28).done, false);
records.markDailyDateDone('2028-02-29', 5, true, new Date(2028, 1, 29, 23, 59));
records.markDailyDateDone('2028-02-28', 3, false, new Date(2028, 2, 1));
assert.equal(records.dailyStatus('2028-02-28', leap28).moves, 3);
assert.equal(records.dailyStatus('2028-02-29', leap28).moves, 5);
const march = new Date(2028, 2, 1, 23, 59);
assert.equal(records.beginDailyDate('2028-03-01', march), true);
assert.equal(records.beginDailyDate('2028-02-29', new Date(2028, 1, 29)), false);
assert.equal(records.beginDailyDate('2028-02-28', march), false);

storage.set(StorageKey.BestScore, 99999);
assert.equal(storage.endlessBest(), -1);
storage.setJson(StorageKey.Shadow, { bestScore: 333 });
assert.equal(storage.endlessBest(), 333);
storage.setJson(StorageKey.Shadow, { bestScore: 444 });
assert.equal(storage.endlessBest(), 333);
assert.equal(storage.getNumber(StorageKey.BestScore), 99999);
assert.equal(storage.wallet().freeHintUsed, false);
assert.equal(storage.useDailyHint('2026-12-06', 0, true), true);
assert.equal(storage.getNumber(StorageKey.Coins), 10);
assert.equal(storage.useDailyHint('2026-12-06', 0, true), false);
assert.equal(storage.useDailyHint('2026-12-07', 30, false), false);
assert.equal(storage.changeCoins(20), 20);
assert.equal(storage.useDailyHint('2026-12-07', 30, false), true);
assert.equal(storage.getNumber(StorageKey.Coins), 0);
assert.equal(storage.wallet().freeHintUsed, true);
assert.equal(storage.useDailyHint('2026-12-06', 0, false), false);

function replay(id, score) {
    return { id, score, seed: 1, version: 1, createdAt: score, mode: 'endless', initialBoard: [], actions: [], snapshots: [] };
}
records.save(replay('a', 400));
records.save(replay('b', 100));
records.save(replay('b', 120));
assert.equal(records.list().length, 2);
assert.equal(records.latest().id, 'b');
storage.remove(StorageKey.ReplayPrefix + 'b');
assert.equal(records.latest().id, 'a');
// The chapter bonus and its claim marker share a single wallet write.
storage.set(StorageKey.Coins, 19);
assert.equal(storage.claimChapterReward(1, 30), true);
assert.equal(storage.claimChapterReward(1, 30), false);
storage.changeCoins(-5);
assert.equal(storage.getNumber(StorageKey.Coins), 44);
assert.deepEqual(storage.wallet().chapterRewards, [1]);

console.log('存档回归通过：金币、旧星级、断签、跨年、重玩、补打、闰日、提示和对局记录');
