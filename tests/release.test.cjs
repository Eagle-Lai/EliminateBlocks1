const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { manifestName, sourceSnapshot, readRuntime, readProvenance, assertSameSource } =
    require('../extensions/release-provenance/provenance');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eliminate-release-test-'));
const web = path.join(root, 'web-mobile');
const write = (name, text) => fs.writeFileSync(path.join(web, name), text);
try {
    fs.mkdirSync(path.join(web, 'assets/main'), { recursive: true });
    fs.mkdirSync(path.join(web, 'src'));
    for (const file of ['index.html', 'index.js', 'application.js', 'assets/main/index.js']) write(file, '');
    const report = path.join(root, 'report.json');
    const run = (script, args) => spawnSync(process.execPath, [path.join(__dirname, '../scripts', script), ...args],
        { encoding: 'utf8' });
    assert.equal(run('verify-package.cjs', [web]).status, 1);
    assert.equal(run('verify-release.cjs', ['--web', web, '--wechat', web, '--report', report]).status, 1);
    const { stages } = JSON.parse(fs.readFileSync(report, 'utf8'));
    assert.ok(stages.some(s => s.name === 'web inventory' && s.status === 1));
    write('src/settings.json', '{');
    assert.throws(() => readRuntime(web, 'web-mobile'), SyntaxError);
    write('src/settings.json', JSON.stringify({ engine: { platform: 'web-mobile' }, launch: { launchScene: 'Main' }, assets: {} }));
    assert.throws(() => readRuntime(web, 'web-mobile'), /为空/);
    for (const file of ['index.html', 'index.js', 'application.js', 'assets/main/index.js']) write(file, 'fixture');
    const { runtimeHash } = readRuntime(web, 'web-mobile');
    assert.throws(() => readProvenance(web, 'web-mobile', runtimeHash), /ENOENT/);
    const snapshot = { schema: 1, git: 'a'.repeat(40), dirty: true, sourceHash: 'b'.repeat(64),
        ruleVersion: 'fixture/v1', builtAt: new Date().toISOString(), platform: 'web-mobile', runtimeHash };
    write(manifestName, JSON.stringify(snapshot));
    assert.deepEqual(readProvenance(web, 'web-mobile', runtimeHash), snapshot);
    assert.throws(() => readRuntime(web, 'wechatgame'), /平台/);
    write('assets/main/index.js', 'different compiled game');
    assert.throws(() => readProvenance(web, 'web-mobile', readRuntime(web, 'web-mobile').runtimeHash), /不符/);
    assert.doesNotThrow(() => assertSameSource(snapshot, { ...snapshot, platform: 'wechatgame' }));
    for (const key of ['git', 'sourceHash', 'ruleVersion']) {
        assert.throws(() => assertSameSource(snapshot, { ...snapshot, [key]: 'different' }), /不一致/);
    }
    const checkout = path.join(root, 'source');
    const rules = path.join(checkout, 'build-templates/wechatgame/cloudfunctions/weeklyChallenge');
    fs.mkdirSync(rules, { recursive: true });
    fs.mkdirSync(path.join(checkout, 'assets'));
    fs.writeFileSync(path.join(rules, 'rules.cjs'), "exports.WEEKLY = { id: 'fixture', version: 1, scoring: 'test' };");
    const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { stdio: 'pipe' });
    git('init');
    git('add', 'build-templates');
    git('-c', 'user.name=Test', '-c', 'user.email=test@localhost', '-c', 'commit.gpgsign=false', 'commit', '-m', 'initial');
    const clean = sourceSnapshot(checkout);
    assert.equal(clean.dirty, false);
    const asset = path.join(checkout, 'assets/new.txt');
    fs.writeFileSync(asset, 'first');
    const untracked = sourceSnapshot(checkout);
    fs.writeFileSync(asset, 'second');
    const edited = sourceSnapshot(checkout);
    assert.equal(clean.git, edited.git);
    assert.equal(untracked.dirty, true);
    assert.notEqual(clean.sourceHash, untracked.sourceHash);
    assert.notEqual(untracked.sourceHash, edited.sourceHash);
    console.log('发布回归通过：空包、缺失或损坏配置、构建来源及混用产物');
} finally {
    fs.rmSync(root, { recursive: true, force: true });
}
