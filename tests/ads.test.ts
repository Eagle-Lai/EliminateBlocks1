import assert from 'node:assert/strict';
import { WECHAT_ADS } from '../assets/scripts/config/WechatAds';
import { WechatAds } from '../assets/scripts/service/WechatAds';

class FakeFullAd {
    closed?: (value?: { isEnded: boolean }) => void;
    error?: (error: unknown) => void;
    shows = 0;
    destroyed = false;
    failShow = false;
    async load() {}
    async show() { this.shows++; if (this.failShow) throw Error('no fill'); }
    onClose(cb: typeof this.closed) { this.closed = cb; }
    onLoad() {}
    onError(cb: typeof this.error) { this.error = cb; }
    offLoad() {}
    offClose() {}
    offError() {}
    destroy() { this.destroyed = true; }
}

class FakeBanner {
    loaded?: () => void;
    resized?: (size: { width: number; height: number }) => void;
    shows = 0;
    destroyed = false;
    constructor(readonly style: { left: number; top: number }) {}
    onLoad(cb: () => void) { this.loaded = cb; }
    onError() {}
    onResize(cb: typeof this.resized) { this.resized = cb; }
    show() { this.shows++; }
    hide() {}
    destroy() { this.destroyed = true; }
}

async function main() {
    let full: FakeFullAd;
    let banner: FakeBanner;
    let customCount = 0;
    const wx = {
        createRewardedVideoAd: () => full = new FakeFullAd(),
        createInterstitialAd: () => full = new FakeFullAd(),
        createBannerAd: opts => banner = new FakeBanner(opts.style),
        createCustomAd: opts => { customCount++; return banner = new FakeBanner(opts.style); },
        getWindowInfo: () => ({ windowWidth: 400, windowHeight: 900, safeArea: { left: 4, right: 396, bottom: 878 } }),
    };
    let last = 0;
    const visibility: boolean[] = [];
    const ads = new WechatAds(() => wx, showing => visibility.push(showing), () => last, t => { last = t; });
    for (const page of ['home', 'chapterMap'] as const) {
        assert.equal(ads.bannerEnabled(page), false);
        ads.showBanner(page, 560, { width: 750, height: 1650 });
    }
    for (const key of ['interstitial', 'revive', 'bonus'] as const) {
        ads.prepare(key);
        assert.equal(ads.ready(key), false);
        assert.deepEqual(await ads.present(key), { shown: false, ended: false });
    }
    assert.equal(banner, undefined);
    assert.equal(full, undefined);
    assert.deepEqual(visibility, []);

    // Exercise native SDK arguments across live ID changes, even when a video is on screen.
    const units = { home: 'adunit-h', chapterMap: '', interstitial: 'adunit-i', revive: 'adunit-a', bonus: '' };
    const natives: { id: string; ad: FakeFullAd }[] = [];
    let bannerId = '';
    const native = (opts: { adUnitId: string }) => {
        const ad = new FakeFullAd();
        natives.push({ id: opts.adUnitId, ad });
        return ad;
    };
    const live = new WechatAds(() => ({ ...wx, createRewardedVideoAd: native, createInterstitialAd: native,
        createBannerAd: opts => { bannerId = opts.adUnitId; return new FakeBanner(opts.style); } }),
        () => {}, () => 0, () => {});
    live.prepare('interstitial');
    live.prepare('revive');
    assert.deepEqual(live.applyAdUnits(units), ['home']);
    live.showBanner('home', 560, { width: 750, height: 1650 });
    assert.equal(bannerId, units.home);
    assert.deepEqual(natives.map(x => x.id), [units.interstitial, units.revive]);
    const first = natives[1].ad;
    await Promise.resolve();
    const reward = live.present('revive');
    const update = { ...units, home: '', interstitial: '', revive: 'adunit-b' };
    assert.deepEqual(live.applyAdUnits(update), ['home']);
    assert.equal(live.bannerEnabled('home'), false);
    assert.ok(natives[0].ad.destroyed);
    assert.equal(first.destroyed, false);
    assert.equal(natives.length, 2);
    first.closed?.({ isEnded: true });
    assert.deepEqual(await reward, { shown: true, ended: true });
    assert.ok(first.destroyed);
    assert.equal(natives[2].id, 'adunit-b');
    assert.deepEqual(live.applyAdUnits({ ...update, revive: 'adunit-c' }), []);
    assert.ok(natives[2].ad.destroyed);
    await Promise.resolve();
    assert.equal(natives[3].id, 'adunit-c');
    const rewardC = live.present('revive');
    first.closed?.({ isEnded: true });
    natives[3].ad.closed?.({ isEnded: false });
    assert.deepEqual(await rewardC, { shown: true, ended: false });
    live.dispose();

    for (const key of ['revive', 'bonus', 'interstitial', 'home', 'chapterMap'] as const) WECHAT_ADS[key].adUnitId = key;
    const ready = async (key: 'revive' | 'bonus' | 'interstitial') => {
        ads.prepare(key);
        await Promise.resolve();
        assert.ok(ads.ready(key));
    };
    await ready('revive');
    const early = ads.present('revive');
    assert.deepEqual(await ads.present('revive'), { shown: false, ended: false });
    const old = full;
    old.closed?.();
    assert.deepEqual(await early, { shown: true, ended: false });
    assert.ok(old.destroyed);
    await ready('bonus');
    const complete = ads.present('bonus');
    old.closed?.({ isEnded: true });
    assert.equal(full.destroyed, false);
    full.closed?.({ isEnded: true });
    full.closed?.({ isEnded: false });
    assert.deepEqual(await complete, { shown: true, ended: true });
    await ready('revive');
    full.failShow = true;
    assert.deepEqual(await ads.present('revive'), { shown: false, ended: false });

    // Native show resolves but no close/error ever arrives. Run the watchdog deterministically.
    await ready('revive');
    const originalTimer = globalThis.setTimeout;
    let expire: () => void;
    try {
        globalThis.setTimeout = (cb => { expire = cb; return 0; }) as typeof setTimeout;
        const hung = ads.present('revive');
        await Promise.resolve();
        expire();
        assert.deepEqual(await hung, { shown: true, ended: false });
    } finally { globalThis.setTimeout = originalTimer; }
    assert.deepEqual(visibility, [true, false, true, false, true, false, true, false]);

    await ready('interstitial');
    for (let i = 0; i < 2; i++) {
        ads.finishRound();
        await ads.leaveResult(false);
        assert.equal(full.shows, 0);
    }
    ads.finishRound();
    await ads.leaveResult(true);
    assert.equal(full.shows, 0);
    ads.finishRound();
    const leaving = ads.leaveResult(false);
    assert.equal(full.shows, 1);
    full.closed?.();
    await leaving;
    assert.ok(last > 0);
    await ready('interstitial');
    for (let i = 0; i < 3; i++) ads.finishRound();
    await ads.leaveResult(false);
    assert.equal(full.shows, 0);
    last -= WECHAT_ADS.interstitial.cooldownMs;
    const next = ads.leaveResult(false);
    full.closed?.();
    await next;

    const design = { width: 750, height: 1650 };
    ads.showBanner('home', 560, design);
    const stale = banner;
    ads.hideBanner(); // Navigate to board before the first onLoad.
    stale.resized?.({ width: 320, height: 80 });
    stale.loaded?.();
    assert.equal(stale.shows, 0);
    WECHAT_ADS.chapterMap.kind = 'custom';
    ads.showBanner('chapterMap', 560, design);
    banner.loaded?.();
    banner.resized?.({ width: 300, height: 80 });
    assert.equal(customCount, 1);
    assert.deepEqual([banner.style.left, banner.style.top, banner.shows], [50, 798, 1]);
    banner.resized?.({ width: 300, height: 170 });
    assert.equal(banner.destroyed, true);
    ads.dispose();
    console.log('微信广告适配通过：实例隔离、完整观看、无填充、关闭超时、插屏频控、安全区和延迟 Banner');
}
main().catch(err => { console.error(err); process.exitCode = 1; });
