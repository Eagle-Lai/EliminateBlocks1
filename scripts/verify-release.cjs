#!/usr/bin/env node
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');

const { sourceSnapshot, readRuntime, readProvenance, assertSameSource } = require('../extensions/release-provenance/provenance');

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
    const target = platform === 'web' ? 'web-mobile' : 'wechatgame';
    const { settings, settingsFile, runtimeHash } = readRuntime(root, target);
    const metadata = readProvenance(root, target, runtimeHash);
    const entry = platform === 'web' ? 'index.html' : 'game.js';
    return {
        path: root, entryModifiedAt: inventory.find(file => file.name === entry).modifiedAt,
        entryHash: createHash('sha256').update(await fs.readFile(path.join(root, entry))).digest('hex'),
        ...metadata, platform, settingsFile, buildId: runtimeHash,
        engine: settings.CocosEngine, enginePlatform: settings.engine.platform, debug: settings.engine.debug,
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
        reportPath = options['--report'];
        if (!reportPath) throw new Error('Required argument: --report');
        report.verifierSource = sourceSnapshot(repo);
        report.verifierGit = report.verifierSource.git;
        for (const key of ['--web', '--wechat']) {
            const platform = key.slice(2);
            try {
                if (!options[key]) throw new Error('Required artifact: ' + key);
                report.artifacts[platform] = await artifact(options[key], platform);
                const item = report.artifacts[platform];
                item.sourceComparedToWorkspace = item.git === report.verifierGit &&
                    item.sourceHash === report.verifierSource.sourceHash ? 'current' : 'historical';
            } catch (error) {
                process.exitCode = 1;
                report.stages.push({ name: platform + ' inventory', status: 1, output: String(error) });
            }
        }
        if (options['--web']) await verifyStage(report, 'Web 包体', 'verify-package.cjs', [options['--web']]);
        if (options['--wechat']) await verifyStage(report, '微信包体', 'verify-wechat-package.cjs', [options['--wechat']]);
        const web = report.artifacts.web;
        const wechat = report.artifacts.wechat;
        if (!web || !wechat) throw Error('构建入口、运行配置或来源检查失败，发布验证未完成');
        assertSameSource(web, wechat);
        report.stages.push({ name: '双端构建来源', status: 0, output: web.sourceHash });
        const screenshots = path.join(reportPath + '.screenshots', report.checkedAt.replace(/[:.]/g, '-'));
        await fs.mkdir(screenshots, { recursive: true });
        report.screenshotDirectory = screenshots;
        const server = await serve(options['--web']);
        try {
            const url = 'http://127.0.0.1:' + server.address().port + '/';
            const passed = await Promise.all([
                verifyStage(report, 'Web 六视口', 'smoke-release.cjs', [url, screenshots]),
                verifyStage(report, 'Web 模拟微信广告', 'smoke-native-ads.cjs', [url],
                    { ...process.env, SHOT_OUT: path.join(screenshots, 'native-ads') }),
            ]);
            report.screenshots = (await files(screenshots)).filter(file => /\.png$/i.test(file.name))
                .map(file => path.join(screenshots, file.name));
            if (!passed.every(Boolean) || !report.screenshots.length) throw Error('浏览器发布检查未通过或没有生成截图');
        } finally {
            server.close();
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
