const { createHash } = require('node:crypto');
const { WEEKLY, replayWeekly, weeklyWindow } = require('./rules.cjs');

const COLLECTION = 'weekly_challenge_scores';

async function invokeWeekly(db, identity, event, now = Date.now()) {
    const { APPID: appId, OPENID: openId } = identity;
    if (!appId || !openId) throw new Error('Missing game identity');
    if (event?.challenge !== WEEKLY.id || event.version !== WEEKLY.version) throw new Error('Challenge version mismatch');
    const scope = { appId, challenge: WEEKLY.id, version: WEEKLY.version };
    const playerId = createHash('sha256').update(JSON.stringify([appId, WEEKLY.id, WEEKLY.version, openId])).digest('hex').slice(0, 32);
    const scores = db.collection(COLLECTION);
    const mine = { ...scope, _id: playerId };
    const readMine = async () => (await scores.where(mine).limit(1).get()).data[0] ?? null;
    if (event.action === 'submit') {
        if (!weeklyWindow(now)) throw new Error('Challenge is closed');
        const result = replayWeekly(event);
        const score = result.score;
        const position = String(Number.MAX_SAFE_INTEGER - score).padStart(16, '0') + '-' + playerId;
        const data = { score, position };
        const improve = () => scores.where({ ...mine, score: db.command.lt(score) }).update({ data });
        if (!(await improve()).stats.updated) {
            const before = await readMine();
            if (!before) {
                try {
                    await scores.add({ data: { ...mine, ...data } });
                } catch (error) {
                    if (!await readMine()) throw error;
                    await improve();
                }
            } else if (before.score < score) await improve();
        }
        return { accepted: true, score };
    }
    if (event.action !== 'list') throw new Error('Unknown challenge action');
    const row = (data, rank) => ({ rank, score: data.score, name: '玩家 ' + data._id.slice(0, 8).toUpperCase(),
        isMe: data._id === playerId });
    const [leaders, own] = await Promise.all([scores.where(scope).orderBy('position', 'asc').limit(5).get(), readMine()]);
    const top = leaders.data.map((entry, index) => row(entry, index + 1));
    let me = top.find(entry => entry.isMe) ?? null;
    if (own && !me) {
        const ahead = await scores.where({ ...scope, position: db.command.lt(own.position) }).count();
        me = row(own, ahead.total + 1);
    }
    return { top, me };
}

module.exports = { invokeWeekly };
