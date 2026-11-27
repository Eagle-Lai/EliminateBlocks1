import { WECHAT_ADS, type AdPlacement, type AdUnitIds, type BannerPage, type RewardPlacement } from '../config/WechatAds';
import { Logger } from '../utils/Logger';

export type FullPlacement = RewardPlacement | 'interstitial';
interface FullAd {
    onLoad(cb: () => void): void;
    onClose(cb: (value?: { isEnded?: boolean }) => void): void;
    onError(cb: (error: unknown) => void): void;
    offLoad(cb: () => void): void;
    offClose(cb: (value?: { isEnded?: boolean }) => void): void;
    offError(cb: (error: unknown) => void): void;
    load(): Promise<void>;
    show(): Promise<void>;
    destroy?(): void;
}
interface Size { width: number; height: number }
interface BannerAd {
    style: { left: number; top: number; realWidth?: number; realHeight?: number };
    onLoad(cb: () => void): void;
    onResize?(cb: (size: Size) => void): void;
    onError(cb: (error: unknown) => void): void;
    hide(): void | Promise<void>;
    show(): void | Promise<void>;
    destroy(): void;
}
interface BannerOptions {
    adUnitId: string;
    style: { left: number; top: number; width: number; fixed?: boolean };
}
interface WindowInfo {
    windowWidth: number; windowHeight: number;
    screenTop?: number;
    safeArea?: { left: number; right: number; bottom: number };
}
interface WxAds {
    getWindowInfo?(): WindowInfo;
    getSystemInfoSync?(): WindowInfo;
    createBannerAd?(options: BannerOptions): BannerAd;
    createCustomAd?(options: BannerOptions): BannerAd;
    createRewardedVideoAd?(options: { adUnitId: string; multiton: boolean; disableFallbackSharePage: boolean }): FullAd;
    createInterstitialAd?(options: { adUnitId: string }): FullAd;
}
interface Slot {
    ad: FullAd;
    adUnitId: string;
    ready: boolean;
    release(): void;
    finish?: (ended: boolean) => void;
    shown?: () => void;
}
export interface AdResult { shown: boolean; ended: boolean }
const skipped = (): AdResult => ({ shown: false, ended: false });

/** 每次展示消费一个已预载实例。监听只认当前实例，过期事件不会命中新请求。 */
export class WechatAds {
    private unitIds: AdUnitIds | null = null;
    private requested = new Set<FullPlacement>();
    private slots = new Map<FullPlacement, Slot>();
    private banner: BannerAd | null = null;
    private active: Slot | null = null;
    private rounds = 0;
    private sessionRounds = 0;

    constructor(private wx: () => WxAds | null,
                private onFullScreen: (visible: boolean) => void,
                private lastImpression: () => number,
                private saveImpression: (time: number) => void) {}

    private unitId(key: AdPlacement): string {
        return this.unitIds?.[key] ?? WECHAT_ADS[key].adUnitId;
    }

    applyAdUnits(ids: AdUnitIds): BannerPage[] {
        const changedPages = (['home', 'chapterMap'] as const).filter(page => this.unitId(page) !== ids[page]);
        const changedFull = Array.from(this.requested).filter(key => this.unitId(key) !== ids[key]);
        this.unitIds = { ...ids };
        for (const key of changedFull) {
            const slot = this.slots.get(key);
            if (slot && this.active === slot) continue;
            slot?.release();
            this.prepare(key);
        }
        return changedPages;
    }

    prepare(key: FullPlacement): void {
        const config = WECHAT_ADS[key];
        this.requested.add(key);
        const adUnitId = this.unitId(key);
        if (!WECHAT_ADS.enabled || !config.enabled || !adUnitId || this.slots.has(key)) return;
        const wx = this.wx();
        try {
            const ad = key === 'interstitial'
                ? wx?.createInterstitialAd?.({ adUnitId })
                : wx?.createRewardedVideoAd?.({ adUnitId, multiton: true, disableFallbackSharePage: true });
            if (!ad) return;
            const current = () => this.slots.get(key) === slot;
            const loadTimeout = setTimeout(() => {
                if (current() && !slot.ready && !slot.finish) slot.release();
            }, 15_000);
            const loaded = () => {
                if (!current() || slot.finish) return;
                clearTimeout(loadTimeout);
                slot.ready = true;
            };
            const closed = (value?: { isEnded?: boolean }) => {
                if (!current() || !slot.finish) return;
                slot.shown?.();
                slot.finish(value?.isEnded === true);
            };
            const failed = (error: unknown) => {
                if (!current()) return;
                Logger.warn('WechatAds', key, error);
                if (slot.finish) slot.finish(false);
                else slot.release();
            };
            const slot: Slot = { ad, adUnitId, ready: false, release: () => {
                clearTimeout(loadTimeout);
                this.slots.delete(key);
                try {
                    ad.offLoad(loaded);
                    ad.offClose(closed);
                    ad.offError(failed);
                    ad.destroy?.();
                } catch (err) { Logger.warn('WechatAds', key, err); }
            } };
            this.slots.set(key, slot);
            try {
                ad.onLoad(loaded);
                ad.onClose(closed);
                ad.onError(failed);
                Promise.resolve(ad.load()).then(loaded, failed);
            } catch (err) { failed(err); }
        } catch (err) { Logger.warn('WechatAds', key, err); }
    }

    ready(key: FullPlacement): boolean {
        return !this.active && this.slots.get(key)?.ready === true;
    }

    finishRound(): void {
        this.sessionRounds++;
        this.rounds++;
    }

    async leaveResult(rewardShown: boolean): Promise<void> {
        const config = WECHAT_ADS.interstitial;
        if (rewardShown || this.sessionRounds <= 1 || this.rounds < config.rounds ||
            Date.now() - this.lastImpression() < config.cooldownMs) return;
        await this.present('interstitial');
    }

    present(key: FullPlacement): Promise<AdResult> {
        if (!this.ready(key)) return Promise.resolve(skipped());
        const slot = this.slots.get(key)!;
        slot.ready = false;
        this.active = slot;
        this.hideBanner();
        this.onFullScreen(true);
        return new Promise(resolve => {
            let shown = false;
            slot.shown = () => {
                if (shown || this.active !== slot) return;
                shown = true;
                if (key === 'interstitial') {
                    this.rounds = 0;
                    this.saveImpression(Date.now());
                }
            };
            const timer = setTimeout(() => slot.finish?.(false), 120_000);
            slot.finish = ended => {
                if (this.active !== slot) return;
                clearTimeout(timer);
                this.active = null;
                slot.finish = undefined;
                slot.release();
                if (this.requested.has(key) && slot.adUnitId !== this.unitId(key)) this.prepare(key);
                this.onFullScreen(false);
                resolve({ shown, ended });
            };
            try {
                Promise.resolve(slot.ad.show()).then(() => slot.shown?.(), () => slot.finish?.(false));
            } catch { slot.finish(false); }
        });
    }

    hideBanner(): void {
        const ad = this.banner;
        this.banner = null;
        if (!ad) return;
        try { Promise.resolve(ad.hide()).catch(() => {}); } catch { /* 已失效 */ }
        try { ad.destroy(); } catch { /* 已失效 */ }
    }

    bannerEnabled(page: BannerPage): boolean {
        const config = WECHAT_ADS[page];
        const wx = this.wx();
        return WECHAT_ADS.enabled && config.enabled && !!this.unitId(page) &&
            !!(config.kind === 'custom' ? wx?.createCustomAd : wx?.createBannerAd);
    }

    /** protectedDepth 是画布中心到最后一个控件下缘的设计距离（含间距）。 */
    showBanner(page: BannerPage, protectedDepth: number, design: Size): void {
        this.hideBanner();
        const config = WECHAT_ADS[page];
        if (this.active || !this.bannerEnabled(page)) return;
        const wx = this.wx();
        try {
            const info = wx?.getWindowInfo?.() ?? wx?.getSystemInfoSync?.();
            if (!info) return;
            const { windowWidth: w, windowHeight: h, safeArea } = info;
            const left = Math.max(0, safeArea?.left ?? 0);
            const right = Math.min(w, safeArea?.right ?? w);
            const bottom = Math.min(h, (safeArea?.bottom ?? h + (info.screenTop ?? 0)) - (info.screenTop ?? 0));
            const scale = Math.min(w / design.width, h / design.height);
            const topLimit = h / 2 + protectedDepth * scale;
            if (!(right > left && bottom > topLimit)) return;
            const width = Math.min(right - left, 320);
            const style = { left, top: h, width };
            const opts = { adUnitId: this.unitId(page), style };
            const ad = config.kind === 'custom'
                ? wx.createCustomAd?.({ ...opts, style: { ...style, fixed: true } })
                : wx.createBannerAd?.(opts);
            if (!ad) return;
            this.banner = ad;
            let loaded = false;
            let visible = false;
            let size: Size | undefined;
            const layout = () => {
                if (this.banner !== ad || !loaded) return;
                const aw = size?.width || ad.style.realWidth;
                const ah = size?.height || ad.style.realHeight;
                if (!aw || !ah) return;
                if (aw > right - left || bottom - ah < topLimit) { this.hideBanner(); return; }
                ad.style.left = left + (right - left - aw) / 2;
                ad.style.top = bottom - ah;
                if (!visible) {
                    visible = true;
                    try {
                        Promise.resolve(ad.show()).catch(() => { if (this.banner === ad) this.hideBanner(); });
                    } catch { if (this.banner === ad) this.hideBanner(); }
                }
            };
            ad.onError(err => {
                if (this.banner !== ad) return;
                Logger.warn('WechatAds', page, err);
                this.hideBanner();
            });
            ad.onResize?.(value => { size = value; layout(); });
            ad.onLoad(() => { loaded = true; layout(); });
        } catch (err) { this.hideBanner(); Logger.warn('WechatAds', page, err); }
    }

    dispose(): void {
        this.requested.clear();
        this.unitIds = null;
        this.hideBanner();
        this.active?.finish?.(false);
        for (const slot of this.slots.values()) slot.release();
    }
}
