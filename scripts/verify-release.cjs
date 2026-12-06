#!/usr/bin/env node
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const repo = path.resolve(__dirname, '..');
const types = {
    '.html': 'text/html; charset=utf-8', '.js': 'application/javascript',
    '.json': 'application/json', '.css': 'text/css', '.wasm': 'application/wasm',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2',
};

async function files(dir, prefix = '') {
    const results = [];
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const name = prefix + entry.name;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) results.push(...await files(full, name + '/'));
        if (entry.isFile()) {
            const stat = await fs.stat(full);
            results.push({ name, bytes: stat.size, modifiedAt: stat.mtime.toISOString() });
        }
    }
    return results;
}

async function artifact(root, platform) {
    const inventory = await files(root);
    const groups = {};
    for (const file of inventory) {
        const [first, second] = file.name.split('/');
        const group = ['assets', 'subpackages', 'src'].includes(first) && second ? first + '/' + second : first;
        groups[group] = (groups[group] ?? 0) + file.bytes;
    }
    const configFile = inventory.find(file => /^src\/settings(?:\.[\w-]+)?\.json$/.test(file.name));
    const entry = platform === 'web' ? 'index.html' : 'game.js';
    const entryContents = await fs.readFile(path.join(root, entry)).catch(() => null);
    const config = configFile ? JSON.parse(await fs.readFile(path.join(root, configFile.name), 'utf8')) : {};
    const metadata = await fs.readFile(path.join(root, 'build-provenance.json'), 'utf8').then(JSON.parse, () => ({}));
    return {
        path: root, platform, entryModifiedAt: inventory.find(file => file.name === entry)?.modifiedAt ?? null,
        entryHash: entryContents ? createHash('sha256').update(entryContents).digest('hex') : null,
        builtAt: metadata.builtAt ?? null, git: metadata.git ?? null, dirty: metadata.dirty ?? null,
        settingsFile: configFile?.name ?? null, buildId: metadata.buildId ?? config.assets?.bundleVers ?? null,
        engine: metadata.engine ?? config.CocosEngine ?? null,
        enginePlatform: config.engine?.platform ?? null,
        debug: metadata.debug ?? config.engine?.debug ?? null,
        diskBytes: inventory.reduce((sum, file) => sum + file.bytes, 0),
        sourceMapBytes: inventory.filter(file => file.name.endsWith('.map')).reduce((sum, file) => sum + file.bytes, 0),
        groups,
    };
}

async function serve(root) {
    const server = http.createServer(async (request, response) => {
        try {
            const url = new URL(request.url, 'http://localhost');
            const file = path.resolve(root, '.' + decodeURIComponent(url.pathname), ...(url.pathname.endsWith('/') ? ['index.html'] : []));
            if (!file.startsWith(root + path.sep)) throw new Error('Outside build');
            const data = await fs.readFile(file);
            response.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream');
            response.end(data);
        } catch {
            response.writeHead(404).end();
        }
    });
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    return server;
}

async function verifyStage(report, name, script, args, env = process.env) {
    let output = '';
    const status = await new Promise(resolve => {
        const child = spawn(process.execPath, [path.join(__dirname, script), ...args], { cwd: repo, env });
        child.stdout.on('data', chunk => { process.stdout.write(chunk); output += chunk; });
        child.stderr.on('data', chunk => { process.stderr.write(chunk); output += chunk; });
        child.on('error', error => { output += String(error); });
        child.on('close', code => resolve(code ?? 1));
    });
    report.stages.push({ name, status, output });
    if (status) process.exitCode = 1;
    return status === 0;
}

async function main(argv) {
    const options = {};
    const report = { checkedAt: new Date().toISOString(),
        verifierGit: spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout?.trim() || null,
        limitsMiB: { webMain: 3.9, wechatMain: 3.9, wechatSubpackage: 4, totalReference: 10.5 },
        artifacts: {}, stages: [], screenshots: [] };
    let reportPath;
    try {
        for (let i = 0; i < argv.length; i += 2) {
            const key = argv[i];
            if (!['--web', '--wechat', '--report'].includes(key) || options[key] || !argv[i + 1] || argv[i + 1].startsWith('--'))
                throw new Error('Usage: verify:release -- --web <dir> --wechat <dir> --report <file>');
            options[key] = path.resolve(argv[i + 1]);
        }
        for (const key of ['--web', '--wechat']) {
            const platform = key.slice(2);
            try {
                if (!options[key]) throw new Error('Required artifact: ' + key);
                report.artifacts[platform] = await artifact(options[key], platform);
            } catch (error) {
                process.exitCode = 1;
                report.stages.push({ name: platform + ' inventory', status: 1, output: String(error) });
            }
        }
        reportPath = options['--report'];
        if (!reportPath) throw new Error('Required argument: --report');
        if (options['--web']) await verifyStage(report, 'Web 包体', 'verify-package.cjs', [options['--web']]);
        if (options['--wechat']) await verifyStage(report, '微信包体', 'verify-wechat-package.cjs', [options['--wechat']]);
        if (report.artifacts.web?.entryModifiedAt && report.artifacts.web.settingsFile) {
            const screenshots = path.join(reportPath + '.screenshots', report.checkedAt.replace(/[:.]/g, '-'));
            await fs.mkdir(screenshots, { recursive: true });
            report.screenshotDirectory = screenshots;
            const server = await serve(options['--web']);
            try {
                const url = 'http://127.0.0.1:' + server.address().port + '/';
                await Promise.all([
                    verifyStage(report, 'Web 六视口', 'smoke-release.cjs', [url, screenshots]),
                    verifyStage(report, 'Web 模拟微信广告', 'smoke-native-ads.cjs', [url],
                        { ...process.env, SHOT_OUT: path.join(screenshots, 'native-ads') }),
                ]);
                report.screenshots = (await files(screenshots)).filter(file => /\.png$/i.test(file.name))
                    .map(file => path.join(screenshots, file.name));
            } finally {
                server.close();
            }
        }
    } catch (error) {
        process.exitCode = 1;
        report.stages.push({ name: '发布验证', status: 1, output: String(error) });
        console.error(String(error));
    } finally {
        reportPath ??= options['--report'];
        if (reportPath) {
            await fs.mkdir(path.dirname(reportPath), { recursive: true });
            await fs.writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
        }
    }
}

if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { serve };
