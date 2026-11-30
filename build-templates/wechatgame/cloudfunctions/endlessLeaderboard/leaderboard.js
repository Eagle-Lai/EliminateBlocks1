const { createHash } = require('node:crypto');

const COLLECTION = 'endless_scores';
const TOP_COUNT = 5;

// Fixed-width inverted scores sort from highest to lowest with one index scan.
// The account digest gives equal scores a stable, unique order across devices.
function positionKey(score, playerId) {
    return String(Number.MAX_SAFE_INTEGER - score).padStart(16, '0') + '-' + playerId;
}

async function saveBest(db, appId, playerId, score) {
    const scores = db.collection(COLLECTION);
    const update = { score, positionKey: positionKey(score, playerId) };
    const improve = () => scores.where({ _id: playerId, score: db.command.lt(score) }).update({ data: update });
    if ((await improve()).stats.updated) return;
    const existing = () => scores.where({ _id: playerId, appId }).limit(1).get();
    const [previous] = (await existing()).data;
    if (previous) {
        // A first submission may have arrived between update and lookup.
        if (previous.score < score) await improve();
        return;
    }
    try {
        await scores.add({ data: { _id: playerId, appId, ...update } });
    } catch (error) {
        // Only recover when a concurrent insert really created this player's row.
        if (!(await existing()).data.length) throw error;
        await improve();
    }
}

function publicRow(row, rank, playerId) {
    return { rank, score: row.score, name: '玩家 ' + row._id.slice(0, 8).toUpperCase(), isMe: row._id === playerId };
}

async function handleLeaderboard(db, identity, event) {
    const { APPID: appId, OPENID: openId } = identity;
    if (!appId || !openId) throw new Error('Missing WeChat game identity');
    const playerId = createHash('sha256').update(appId + ':' + openId).digest('hex').slice(0, 32);
    if (event.action === 'submit') {
        if (!Number.isSafeInteger(event.score) || event.score < 0) throw new Error('Invalid endless score');
        await saveBest(db, appId, playerId, event.score);
        return { accepted: true };
    }
    if (event.action !== 'list') throw new Error('Unknown leaderboard action');
    const scores = db.collection(COLLECTION);
    const [leaders, own] = await Promise.all([
        scores.where({ appId }).orderBy('positionKey', 'asc').limit(TOP_COUNT).get(),
        scores.where({ _id: playerId, appId }).limit(1).get(),
    ]);
    const top = leaders.data.map((row, i) => publicRow(row, i + 1, playerId));
    let me = top.find(row => row.isMe) ?? null;
    if (!me && own.data.length) {
        const row = own.data[0];
        const ahead = await scores.where({ appId, positionKey: db.command.lt(row.positionKey) }).count();
        me = publicRow(row, ahead.total + 1, playerId);
    }
    return { top, me };
}

module.exports = { handleLeaderboard };
