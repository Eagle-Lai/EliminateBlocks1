const assert = require('node:assert/strict');
require('tsx/cjs');
const { EndlessLeaderboard } = require('../assets/scripts/service/EndlessLeaderboard.ts');
const { handleLeaderboard } = require('../build-templates/wechatgame/cloudfunctions/endlessLeaderboard/leaderboard');

function memoryDatabase() {
    const records = new Map();
    function query(fields, sort, limit = Infinity) {
        const matches = row => Object.entries(fields).every(([k, v]) =>
            typeof v === 'object' ? row[k] < v.lt : row[k] === v);
        return {
            where: fields => query(fields),
            limit: n => query(fields, sort, n),
            orderBy(key, dir) { assert.equal(dir, 'asc'); return query(fields, key, limit); },
            async get() {
                const data = [...records.values()].filter(matches);
                // CloudBase resolves an _id-only filter as a document read.
                if (Object.keys(fields).length === 1 && typeof fields._id === 'string' && !data.length) {
                    throw new Error('collection.get:fail -501001 resource system error. Document not found');
                }
                if (sort) data.sort((a, b) => a[sort].localeCompare(b[sort]));
                return { data: data.slice(0, limit).map(row => ({ ...row })) };
            },
            async count() { return { total: [...records.values()].filter(matches).length }; },
            async update({ data }) {
                const rows = [...records.values()].filter(matches);
                rows.forEach(row => Object.assign(row, data));
                return { stats: { updated: rows.length } };
            },
            async add({ data }) {
                if (records.has(data._id)) throw new Error('duplicate id');
                records.set(data._id, data);
            },
        };
    }
    return { collection: () => query({}), command: { lt: lt => ({ lt }) } };
}

async function main() {
    const db = memoryDatabase();
    const call = (user, event, app = 'game') => handleLeaderboard(db, { OPENID: user, APPID: app }, event);
    const list = user => call(user, { action: 'list' });
    assert.deepEqual(await list('new'), { top: [], me: null });
    await assert.rejects(call('', { action: 'list' }));
    for (const score of [NaN, Infinity, -1, 1.5, '60', Number.MAX_SAFE_INTEGER + 1])
        await assert.rejects(call('a', { action: 'submit', score }));
    const scores = [110, 70, 60, 40, 35, 35, 20, 0];
    await Promise.all(scores.map((score, i) => call(String(i), { action: 'submit', score })));
    await call('other', { action: 'submit', score: 500 }, 'another-game');
    const result = await list('6');
    assert.equal(result.me.rank, 7);
    assert.deepEqual(result.top.map(x => x.score), [110, 70, 60, 40, 35]);
    const tied = await Promise.all(['4', '5'].map(list));
    assert.deepEqual(tied.map(x => x.me.rank).sort(), [5, 6]);
    for (const page of tied)
        assert.equal(page.top.some(row => row.isMe), page.me.rank === 5);
    assert.equal((await list('7')).me.rank, 8);
    await Promise.all([400, 90, 900, 0, 900].map(score => call('race', { action: 'submit', score })));
    const winner = await list('race');
    assert.equal(winner.me.score, 900);
    assert.equal(winner.me.rank, 1);
    assert.equal(winner.top.filter(row => row.isMe).length, 1);
    assert.equal((await list('new')).me, null);

    let best = -1, ack = -1, connected = false, release;
    const sent = [];
    const store = { getBest: () => best, saveBest: n => { best = n; },
        getSynced: () => ack, saveSynced: n => { ack = n; } };
    const remote = async request => {
        if (!connected) throw new Error('offline');
        if (request.action === 'list') return result;
        sent.push(request.score);
        if (request.score === 30) await new Promise(done => { release = done; });
        return { accepted: true };
    };
    const client = new EndlessLeaderboard(store, remote);
    client.record(30);
    await assert.rejects(client.sync());
    assert.equal(ack, -1);
    connected = true;
    const reopened = new EndlessLeaderboard(store, remote);
    const upload = reopened.sync();
    reopened.record(75);
    const alsoReading = reopened.list();
    release();
    await upload;
    assert.deepEqual(await alsoReading, result);
    reopened.record(15);
    await reopened.sync();
    assert.deepEqual(sent, [30, 75]);
    assert.equal(ack, 75);
    const separate = new EndlessLeaderboard(store, async request => {
        if (request.action === 'submit') return { accepted: false };
        return result;
    });
    separate.record(100);
    await Promise.all([assert.rejects(separate.sync()), assert.deepEqual(await separate.list(), result)]);
    assert.equal(separate.pending, true);
    const timeout = new EndlessLeaderboard(store, async () => { throw new Error('timeout'); });
    await assert.rejects(timeout.list(), /timeout/);
    assert.equal(timeout.pending, true);
    console.log('全服排行通过：空榜、八个玩家、同分边界、跨应用隔离、个人名次、并发最高分、断网补传');
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { memoryDatabase };
