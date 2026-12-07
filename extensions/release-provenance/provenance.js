const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const manifestName = 'build-provenance.json';
const inputs = ['assets', 'build-templates', 'settings', 'extensions', 'package.json',
    'package-lock.json', 'tsconfig.json', 'engine-mangle-config.json'];

function sourceSnapshot(root) {
    const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const paths = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...inputs);
    const hash = createHash('sha256');
    for (const name of [...new Set(paths.split('\0').filter(Boolean))].sort()) {
        const file = path.join(root, name);
        if (!fs.existsSync(file)) continue; // A tracked deletion is absent from this build.
        hash.update(name).update('\0').update(createHash('sha256').update(fs.readFileSync(file)).digest());
    }
    const rules = path.join(root, 'build-templates/wechatgame/cloudfunctions/weeklyChallenge/rules.cjs');
    delete require.cache[require.resolve(rules)];
    const { WEEKLY } = require(rules);
    return {
        git: git('rev-parse', 'HEAD').trim(),
        dirty: !!git('status', '--porcelain', '--untracked-files=normal', '--', ...inputs).trim(),
        sourceHash: hash.digest('hex'),
        ruleVersion: WEEKLY.id + '/v' + WEEKLY.version + '/' + WEEKLY.scoring,
    };
}

function readRuntime(root, target) {
    const names = fs.readdirSync(path.join(root, 'src')).filter(name => /^settings(?:\.[\w-]+)?\.json$/.test(name));
    if (names.length !== 1) throw Error('构建必须含唯一的 src/settings 配置：' + root);
    const settingsFile = 'src/' + names[0];
    const settings = JSON.parse(fs.readFileSync(path.join(root, settingsFile), 'utf8'));
    if (settings?.engine?.platform !== target || !settings.launch?.launchScene || !settings.assets) {
        throw Error('运行配置的平台、启动场景或资源配置无效：' + settingsFile);
    }
    const entry = target === 'web-mobile' ? 'index.html' : 'game.js';
    const main = fs.readdirSync(path.join(root, 'assets/main')).filter(name => /^index(?:\.[\w-]+)?\.js$/.test(name));
    if (main.length !== 1) throw Error('缺少或存在多个主游戏脚本：' + root);
    const required = [entry, 'application.js', settingsFile, 'assets/main/' + main[0]];
    if (target === 'web-mobile') required.push('index.js');
    else required.push('game.json', 'cloudfunctions/weeklyChallenge/rules.cjs');
    const hash = createHash('sha256');
    for (const name of required) {
        const bytes = fs.readFileSync(path.join(root, name));
        if (!bytes.length || !bytes.toString('utf8').trim()) throw Error('构建文件为空：' + name);
        hash.update(name).update('\0').update(createHash('sha256').update(bytes).digest());
    }
    return { settings, settingsFile, runtimeHash: hash.digest('hex') };
}

function readProvenance(root, target, runtimeHash) {
    const data = JSON.parse(fs.readFileSync(path.join(root, manifestName), 'utf8'));
    if (data?.schema !== 1 || data.platform !== target || data.runtimeHash !== runtimeHash ||
        typeof data.dirty !== 'boolean' || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(data.git) ||
        !/^[a-f0-9]{64}$/.test(data.sourceHash) || typeof data.ruleVersion !== 'string' || !data.ruleVersion ||
        !Number.isFinite(Date.parse(data.builtAt))) throw Error('构建来源缺失、格式无效或与产物不符：' + root);
    return data;
}

function assertSameSource(a, b) {
    if (a.git !== b.git || a.sourceHash !== b.sourceHash || a.ruleVersion !== b.ruleVersion) {
        throw Error('构建来源不一致，请从同一份工作区重新构建双端');
    }
}

module.exports = { manifestName, sourceSnapshot, readRuntime, readProvenance, assertSameSource };
