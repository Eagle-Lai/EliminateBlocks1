import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AD_CONFIG_CLOUD, AD_PLACEMENTS, WECHAT_ADS, type AdUnitIds } from '../assets/scripts/config/WechatAds';
import { CloudAdConfig, type AdConfigCloud } from '../assets/scripts/service/CloudAdConfig';

const sample = JSON.parse(readFileSync('docs/wechat-ad-config.json', 'utf8'));
const empty: AdUnitIds = { home: '', chapterMap: '', interstitial: '', revive: '', bonus: '' };
const cached = { schemaVersion: 1, adUnits: { ...empty, revive: 'adunit-aaa' } };
const next = { schemaVersion: 1, adUnits: { ...empty, revive: 'adunit-bbb' } };
const tick = () => new Promise<void>(done => setImmediate(done));

async function main() {
    let requests = 0;
    let inits = 0;
    let getDocument = async (): Promise<unknown> => next;
    const db = { collection(name: string) {
        assert.equal(name, AD_CONFIG_CLOUD.collection);
        return { doc(id: string) {
            assert.equal(id, sample._id);
            return { async get() { requests++; return { data: await getDocument() }; } };
        } };
    } };
    const cloud: AdConfigCloud = { init() { inits++; }, database: () => db };
    let cache: unknown = cached;
    const applied: AdUnitIds[] = [];
    const sync = new CloudAdConfig(cloud, () => cache, doc => { cache = doc; }, ids => applied.push(ids));
    const originalNow = Date.now;
    let now = originalNow();
    Date.now = () => now;
    try {
        sync.start();
        assert.deepEqual(applied, [cached.adUnits]);
        await sync.refresh();
        await tick();
        assert.deepEqual(applied, [cached.adUnits, next.adUnits]);
        assert.deepEqual(cache, next);
        await sync.refresh();
        assert.equal(requests, 1);
        now += 30_000;
        await sync.refresh();
        assert.equal(requests, 2);
        assert.equal(applied.length, 2);
        for (const bad of [null, { ...next, schemaVersion: 2 }, { ...next, adUnits: { revive: '' } },
            { ...next, adUnits: { ...empty, revive: 'adunit-?' } }, { ...next, adUnits: { ...empty, home: 2 } }]) {
            now += 30_000;
            getDocument = async () => bad;
            await sync.refresh();
            assert.deepEqual(cache, next);
        }
        now += 30_000;
        getDocument = async () => { throw new Error('offline'); };
        await sync.refresh();
        assert.equal(applied.length, 2);
        assert.deepEqual(cache, next);
        now += 30_000;
        getDocument = async () => sample;
        await sync.refresh();
        assert.deepEqual(applied[2], sample.adUnits);
        for (const key of AD_PLACEMENTS) assert.equal(applied[2][key], WECHAT_ADS[key].adUnitId);
        assert.deepEqual(cache, { schemaVersion: 1, adUnits: sample.adUnits });
        now += 30_000;
        getDocument = async () => ({ schemaVersion: 1, adUnits: empty });
        await sync.refresh();
        assert.deepEqual(applied[3], empty);
        now += 30_000;
        let finish: (data: unknown) => void;
        getDocument = () => new Promise(resolve => { finish = resolve; });
        const pending = sync.refresh();
        const before = requests;
        now += 30_000;
        await sync.refresh();
        assert.equal(requests, before);
        sync.stop();
        finish(next);
        await pending;
        assert.equal(applied.length, 4);
        assert.equal(inits, 1);
        const offline = new CloudAdConfig(cloud, () => cache, () => assert.fail('offline write'), ids => applied.push(ids));
        getDocument = async () => { throw new Error('offline'); };
        offline.start();
        await tick();
        assert.deepEqual(applied[4], empty);
        offline.stop();
        console.log('云广告位配置通过：导入模板、缓存、整条校验、刷新节流、离线恢复、停用和迟到响应');
    } finally {
        sync.stop();
        Date.now = originalNow;
    }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
