import assert from 'node:assert/strict';
import { WECHAT_ADS } from '../assets/scripts/config/WechatAds';
import { WechatAds } from '../assets/scripts/service/WechatAds';

class FakeFullAd {
    closed?: (value?: { isEnded: boolean }) => void;
    error?: (error: unknown) => void;
    loads = 0;
    shows = 0;
    destroyed = false;
    failShow = false;
    private loaded = false;
    private dispatchingClose = false;
    async load() {
        assert.equal(this.dispatchingClose, false);
        assert.equal(this.destroyed, false);
        this.loads++;
        this.loaded = true;
    }
    async show() {
        assert.equal(this.loaded, true);
        this.loaded = false;
        this.shows++;
        if (this.failShow) throw Error('no fill');
    }
    emitClose(value?: { isEnded: boolean }) {
        this.dispatchingClose = true;
        try { this.closed?.(value); }
        finally { this.dispatchingClose = false; }
    }
    onClose(cb: typeof this.closed) { this.closed = cb; }
    onLoad() {}
    onError(cb: typeof this.error) { this.error = cb; }
    offLoad() {}
    offClose() {}
    offError() {}
    destroy() {
        assert.equal(this.dispatchingClose, false);
        this.destroyed = true;
    }
}

class FakeCustom {
    loaded?: () => void;
    resized?: (size: { width: number; height: number }) => void;
    shows = 0;
    hides = 0;
    destroyed = false;
    constructor(readonly style: { left: number; top: number }) {}
    onLoad(cb: () => void) { this.loaded = cb; }
    onError() {}
    onResize(cb: typeof this.resized) { this.resized = cb; }
    show() { this.shows++; }
    hide() { this.hides++; }
    destroy() { this.destroyed = true; }
}

async function main() {
    let full: FakeFullAd;
    let custom: FakeCustom;
    const created: FakeCustom[] = [];
    const wx = {
        createRewardedVideoAd: () => full = new FakeFullAd(),
        createInterstitialAd: () => full = new FakeFullAd(),
        createBannerAd: () => assert.fail('ordinary banner created'),
        createCustomAd: opts => { custom = new FakeCustom(opts.style); created.push(custom); return custom; },
        getWindowInfo: () => ({ windowWidth: 400, windowHeight: 900, safeArea: { left: 4, right: 396, bottom: 878 } }),
    };
    let last = 0;
    const visibility: boolean[] = [];
    const ads = new WechatAds(() => wx, showing => visibility.push(showing), () => last, t => { last = t; });
    const empty = { home: '', chapterMap: '', interstitial: '', revive: '', bonus: '' };
    ads.applyAdUnits(empty);
    const atBottom = ({ safe, size }) => ({ left: safe.left, top: safe.bottom - size.height });
    const disabledHome = ads.createNativePlacement('home', atBottom);
    disabledHome.refresh();
    for (const key of ['interstitial', 'revive', 'bonus'] as const) {
        ads.prepare(key);
        assert.equal(ads.ready(key), false);
        assert.deepEqual(await ads.present(key), { shown: false, ended: false });
    }
    assert.equal(custom, undefined);
    assert.equal(full, undefined);
    assert.deepEqual(visibility, []);

    // CustomAd may only expose style and onLoad. No template dimensions until after show().
    const desktopStyle = { left: 0, top: 0, width: 0, realWidth: 0, realHeight: 0 };
    let onDesktopLoad: () => void;
    let desktopShows = 0;
    const desktop = new WechatAds(() => ({ ...wx, createCustomAd(options) {
        Object.assign(desktopStyle, options.style);
        return { style: desktopStyle, onError() {}, onLoad(cb) { onDesktopLoad = cb; },
            show() { desktopShows++; }, hide() {}, destroy() {} };
    } }), () => {}, () => 0, () => {});
    const desktopHome = desktop.createNativePlacement('home', atBottom);
    desktopHome.refresh();
    assert.equal(desktopShows, 0);
    onDesktopLoad();
    assert.equal(desktopShows, 1);
    assert.ok(desktopStyle.top > 0 && desktopStyle.top < 878);
    Object.assign(desktopStyle, { realWidth: 180, realHeight: 52 });
    desktopHome.refresh();
    assert.equal(desktopStyle.top, 826);
    assert.equal(desktopShows, 1);
    desktop.dispose();

    // Exercise native SDK arguments across live ID changes, even when a video is on screen.
    const units = { home: 'adunit-h', chapterMap: '', interstitial: 'adunit-i', revive: 'adunit-a', bonus: '' };
    const natives: { id: string; ad: FakeFullAd }[] = [];
    const templates: { id: string; ad: FakeCustom }[] = [];
    const native = (opts: { adUnitId: string }) => {
        const ad = new FakeFullAd();
        natives.push({ id: opts.adUnitId, ad });
        return ad;
    };
    const live = new WechatAds(() => ({ ...wx, createRewardedVideoAd: native, createInterstitialAd: native,
        createCustomAd: opts => {
            const ad = new FakeCustom(opts.style);
            templates.push({ id: opts.adUnitId, ad });
            return ad;
        } }),
        () => {}, () => 0, () => {});
    live.applyAdUnits(empty);
    live.prepare('interstitial');
    live.prepare('revive');
    live.applyAdUnits(units);
    const liveHome = live.createNativePlacement('home', atBottom);
    liveHome.refresh();
    assert.equal(templates[0].id, units.home);
    assert.deepEqual(natives.map(x => x.id), [units.interstitial, units.revive]);
    const first = natives[1].ad;
    await Promise.resolve();
    const reward = live.present('revive');
    const update = { ...units, home: '', interstitial: '', revive: 'adunit-b' };
    live.applyAdUnits(update);
    assert.ok(natives[0].ad.destroyed);
    assert.ok(templates[0].ad.destroyed);
    assert.equal(first.destroyed, false);
    assert.equal(natives.length, 2);
    first.emitClose({ isEnded: true });
    assert.equal(first.destroyed, false);
    assert.deepEqual(await reward, { shown: true, ended: true });
    assert.ok(first.destroyed);
    assert.equal(natives[2].id, 'adunit-b');
    live.applyAdUnits({ ...update, revive: 'adunit-c' });
    assert.ok(natives[2].ad.destroyed);
    await Promise.resolve();
    assert.equal(natives[3].id, 'adunit-c');
    const rewardC = live.present('revive');
    first.closed?.({ isEnded: true });
    natives[3].ad.closed?.({ isEnded: false });
    assert.deepEqual(await rewardC, { shown: true, ended: false });
    live.applyAdUnits({ ...update, home: 'adunit-home-new', chapterMap: 'adunit-map' });
    assert.equal(templates[1].id, 'adunit-home-new');
    liveHome.dispose();
    const liveMap = live.createNativePlacement('chapterMap', atBottom);
    liveMap.refresh();
    assert.equal(templates[2].id, 'adunit-map');
    live.dispose();
    assert.ok(templates.every(template => template.ad.destroyed));

    ads.dispose();
    ads.applyAdUnits({ ...units, bonus: units.revive, chapterMap: units.home });
    const ready = async (key: 'revive' | 'bonus' | 'interstitial') => {
        ads.prepare(key);
        await Promise.resolve();
        assert.ok(ads.ready(key));
    };
    await ready('revive');
    const early = ads.present('revive');
    assert.deepEqual(await ads.present('revive'), { shown: false, ended: false });
    const old = full;
    old.emitClose({ isEnded: false });
    assert.equal(old.loads, 1);
    assert.deepEqual(await early, { shown: true, ended: false });
    assert.equal(old.destroyed, false);
    assert.equal(old.loads, 2);
    assert.ok(ads.ready('revive'));

    const retry = ads.present('revive');
    assert.equal(full, old);
    assert.equal(old.shows, 2);
    old.emitClose({ isEnded: true });
    old.emitClose({ isEnded: false });
    assert.deepEqual(await retry, { shown: true, ended: true });
    assert.equal(old.destroyed, false);
    assert.equal(old.loads, 3);

    await ready('bonus');
    const bonus = full;
    const complete = ads.present('bonus');
    old.closed?.({ isEnded: true });
    bonus.emitClose({ isEnded: true });
    bonus.emitClose({ isEnded: false });
    bonus.error?.(new Error('late error while closing'));
    assert.equal(bonus.loads, 1);
    assert.deepEqual(await complete, { shown: true, ended: true });
    assert.equal(bonus.destroyed, false);
    assert.ok(ads.ready('bonus'));
    const replay = ads.present('bonus');
    assert.equal(bonus.shows, 2);
    bonus.emitClose({ isEnded: true });
    assert.deepEqual(await replay, { shown: true, ended: true });

    await ready('revive');
    old.failShow = true;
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
    assert.deepEqual(visibility, [
        true, false, true, false, true, false, true, false, true, false, true, false,
    ]);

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

    const home = ads.createNativePlacement('home', atBottom);
    home.refresh();
    const firstCustom = custom;
    home.dispose();
    assert.ok(firstCustom.destroyed);
    firstCustom.resized?.({ width: 182, height: 48 });
    firstCustom.loaded?.();
    assert.equal(firstCustom.shows, 0);

    let fits = false;
    const endless = ads.createNativePlacement('endless', () => fits ? { left: 20, top: 790 } : null);
    endless.refresh();
    const endlessAd = custom;
    endlessAd.loaded?.();
    assert.equal(endlessAd.shows, 0);
    fits = true;
    endless.refresh();
    assert.deepEqual([endlessAd.style.left, endlessAd.style.top, endlessAd.shows], [20, 790, 1]);
    await Promise.resolve();
    await ready('bonus');
    const video = ads.present('bonus');
    assert.equal(endlessAd.hides, 1);
    bonus.emitClose({ isEnded: false });
    await video;
    assert.equal(endlessAd.shows, 2);
    endless.dispose();

    const map = ads.createNativePlacement('chapterMap', atBottom);
    map.refresh();
    custom.resized?.({ width: 182, height: 55 });
    custom.loaded?.();
    assert.deepEqual([custom.style.left, custom.style.top, custom.shows], [4, 823, 1]);
    assert.deepEqual(created.slice(0, 2), [firstCustom, endlessAd]);
    assert.equal(created.length, 3);
    ads.dispose();
    assert.ok(created.every(ad => ad.destroyed));
    console.log('广告通过：界面独立原生实例、关闭后的延迟回调、尺寸与广告位更新、全屏视频、无填充、插屏频控');
}
main().catch(err => { console.error(err); process.exitCode = 1; });
