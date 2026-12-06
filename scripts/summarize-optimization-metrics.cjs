const fs = require('node:fs');
const path = require('node:path');

const directory = process.argv[2];
if (!directory) throw Error('Pass a directory with captured *-metrics.json files');
const sessions = fs.readdirSync(directory).filter(name => /-metrics\.json$/.test(name)).map(name => {
    const data = JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
    if (data.schema !== 1 || !Array.isArray(data.events)) throw Error('Bad metrics format: ' + name);
    return data.events;
});
const events = sessions.flat();
const fields = name => events.filter(event => event.name === name).map(event => event.fields);
const totals = (name, key) => fields(name).reduce((counts, record) => {
    counts[record[key]] = (counts[record[key]] ?? 0) + 1;
    return counts;
}, {});
const coinTotals = fields('coins').reduce((totals, record) => {
    totals[record.reason] = (totals[record.reason] ?? 0) + record.amount;
    return totals;
}, {});
const firstClear = fields('first_clear_result');
const official = session => session.filter(event => event.fields.mode !== 'weekly');
const withRounds = sessions.filter(session => official(session).some(event => event.name === 'round_ready'));

console.log(JSON.stringify({
    sessions: sessions.length,
    firstClear: { completed: firstClear.filter(record => record.completed).length,
        skipped: firstClear.filter(record => !record.completed).length,
        completedMs: firstClear.filter(record => record.completed).map(record => record.ms) },
    firstRound: { started: withRounds.length,
        settled: withRounds.filter(session => official(session).some(event => event.name === 'round_result')).length,
        startedSecond: withRounds.filter(session => official(session).filter(event => event.name === 'round_ready').length >= 2).length },
    daily: { entries: fields('daily_entry').length, hints: totals('daily_hint', 'free'), actions: totals('result_action', 'label') },
    wallet: coinTotals,
    leaderboardReads: totals('leaderboard_read', 'success'),
    startupMs: fields('home_ready').map(record => record.ms),
    audioFirstCalls: totals('audio_first_play', 'key'),
    adPlacementOutcomes: totals('native_ad_layout', 'result'),
    weekly: { entries: fields('weekly_entry').length, results: fields('weekly_result').length,
        repeated: fields('weekly_result').filter(record => record.attempt > 1).length,
        serverChecks: totals('weekly_verify', 'accepted') },
}, null, 2));
