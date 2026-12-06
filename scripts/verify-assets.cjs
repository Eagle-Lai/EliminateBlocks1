#!/usr/bin/env node
/** 检查图片、图集、音效分包、音乐、字体和 Prefab 引用。 */
const fs = require('fs');
const path = require('path');
require('tsx/cjs');
const { SFX_PATHS } = require('../assets/scripts/config/AssetKeys.ts');

const ROOT = path.resolve(__dirname, '..');
const errors = [];
const ok = (cond, msg) => { if (!cond) errors.push(msg); };
const walk = (dir, out = []) => {
    if (!fs.existsSync(dir)) return out;
    for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        const st = fs.statSync(full);
        if (st.isDirectory()) walk(full, out);
        else out.push(full);
    }
    return out;
};

// 1) 主游戏美术与局内背景。其它小游戏分包有独立的资源库存。
const artRoot = path.join(ROOT, 'assets/resources/art');
const gameArtBundles = ['ch1', 'ch2', 'ch3', 'ch4', 'ch5', 'ch6', 'daily'];
const images = [
    ...walk(artRoot),
    ...gameArtBundles.flatMap(name => walk(path.join(ROOT, 'assets/bundles', name))),
].filter((f) => /\.(png|jpg)$/i.test(f));
// 原有美术、章节插画、启动海报、教学素材和首页主视觉。
const EXPECTED_IMAGES = 112 + 6 + 1 + 2 + 1 + 3 + 4 + 3 + 6 + 3 + 1 + 1; // 含游园动效素材和局内界面底板
ok(images.length === EXPECTED_IMAGES, `图片数 ${images.length} ≠ ${EXPECTED_IMAGES}`);
for (const f of images) ok(fs.statSync(f).size > 0, `0 字节图片：${f}`);

// 2) 以引擎实际使用的分包相对路径逐项核验。
const sfxDir = path.join(ROOT, 'assets/bundles/audio-sfx');
const sfxFiles = walk(sfxDir).filter((f) => f.endsWith('.wav'));
const bgmFiles = [
    ...walk(path.join(ROOT, 'assets/bundles/audio-bgm')),
    ...walk(path.join(ROOT, 'assets/bundles/ch1')),
    ...walk(path.join(ROOT, 'assets/bundles/ch2')),
    ...walk(path.join(ROOT, 'assets/bundles/ch3')),
    ...walk(path.join(ROOT, 'assets/bundles/ch4')),
    ...walk(path.join(ROOT, 'assets/bundles/ch5')),
    ...walk(path.join(ROOT, 'assets/bundles/ch6')),
].filter((f) => f.endsWith('.mp3'));
ok(sfxFiles.length === Object.keys(SFX_PATHS).length, '音效文件数与清单不符');
ok(bgmFiles.length === 8, `BGM ${bgmFiles.length} ≠ 8`);

// 3) 字体
const font = path.join(ROOT, 'assets/resources/font/game_sc.ttf');
ok(fs.existsSync(font) && fs.statSync(font).size > 0, '缺少字体 game_sc.ttf');

// 4) 38 个 Prefab
const prefabs = walk(path.join(ROOT, 'assets/resources/prefabs')).filter((f) => f.endsWith('.prefab'));
ok(prefabs.length === 38, `Prefab ${prefabs.length} ≠ 38`);

// 5) 图集配置 4 张
const atlas = walk(path.join(ROOT, 'assets/resources/art')).filter((f) => f.endsWith('.pac'));
ok(atlas.length === 4, `图集 ${atlas.length} ≠ 4`);

// 6) Prefab 引用的 uuid 都存在
const metaUuids = new Set();
for (const m of walk(path.join(ROOT, 'assets'))) {
    if (!m.endsWith('.meta')) continue;
    try {
        const data = JSON.parse(fs.readFileSync(m, 'utf8'));
        if (data.uuid) metaUuids.add(data.uuid);
        if (data.subMetas) for (const k of Object.keys(data.subMetas)) {
            const sub = data.subMetas[k];
            if (sub && sub.uuid) metaUuids.add(sub.uuid);
        }
    } catch {
        /* 忽略损坏 meta */
    }
}
let refCount = 0;
for (const prefab of prefabs) {
    const text = fs.readFileSync(prefab, 'utf8');
    const matches = text.match(/"__uuid__":\s*"([0-9a-fA-F-]{36})/g) || [];
    for (const m of matches) {
        refCount++;
        const uuid = m.match(/"([0-9a-fA-F-]{36})/)[1];
        ok(metaUuids.has(uuid), `Prefab ${path.basename(prefab)} 引用缺失 uuid ${uuid}`);
    }
}

// 7) 音频 key 全部有文件
for (const key of Object.keys(SFX_PATHS)) {
    const file = path.join(sfxDir, key + '.wav');
    ok(sfxFiles.includes(file) && fs.statSync(file).size > 44, `音效缺失或为空：${key}`);
    ok(fs.existsSync(file + '.meta'), `缺音效 meta：${key}`);
}
const bgmKeys = ['home', 'result', 'ch1_musicbox', 'ch2_bells', 'ch3_waltz', 'ch4_pads', 'ch5_synth', 'ch6_ensemble'];
for (const key of bgmKeys) ok(bgmFiles.some((f) => f.endsWith(key + '.mp3')), `缺 BGM：${key}`);

if (errors.length > 0) {
    console.error('[verify-assets] 失败：');
    for (const e of errors.slice(0, 40)) console.error(' -', e);
    process.exit(1);
}
console.log(`[verify-assets] OK：${EXPECTED_IMAGES} 图 / ${sfxFiles.length} SFX / 8 BGM / 1 字体 / 38 Prefab / 引用 ${refCount} 个全部命中`);
