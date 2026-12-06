#!/usr/bin/env node
/** 聚合门：按 §16.1 顺序跑全部校验。 */
const { spawnSync } = require('child_process');
const webArg = process.argv.slice(2);
if (webArg.length && (webArg.length !== 2 || webArg[0] !== '--web' || !webArg[1])) {
    console.error('Usage: npm run verify:all -- [--web <dir>]');
    process.exit(1);
}
const steps = [
    ['npm', ['run', 'typecheck']],
    ['npm', ['run', 'test']],
    ['npm', ['run', 'verify:content']],
    ['npm', ['run', 'verify:assets']],
    ['npm', ['run', 'verify:prefabs']],
    ['npm', ['run', 'verify:ui']],
    ['npm', ['run', 'verify:font']],
    [process.execPath, ['scripts/build-weekly-rules.cjs', '--check']],
    ['npm', ['run', 'verify:package', ...(webArg.length ? ['--', webArg[1]] : [])]],
];
let failed = 0;
for (const [cmd, args] of steps) {
    const label = `${cmd} ${args.join(' ')}`;
    console.log(`\n=== ${label} ===`);
    const res = cmd === 'npm' && process.env.npm_execpath
        ? spawnSync(process.execPath, [process.env.npm_execpath, ...args], { stdio: 'inherit' })
        : spawnSync(cmd, args, { stdio: 'inherit', shell: cmd === 'npm' && process.platform === 'win32' });
    if (res.status !== 0) {
        failed++;
        console.error(`[verify-all] 失败：${label}`);
    }
}
if (failed > 0) {
    console.error(`[verify-all] ${failed} 个门未通过`);
    process.exit(1);
}
console.log('\n[verify-all] 全部通过');
