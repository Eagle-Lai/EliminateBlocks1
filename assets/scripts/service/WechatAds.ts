import { WECHAT_ADS, type AdPlacement, type AdUnitIds, type NativePage, type RewardPlacement } from '../config/WechatAds';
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
interface CustomAd {
    style: { left: number; top: number; realWidth?: number; realHeight?: number };
    onLoad(cb: () => void): void;
    onResize?(cb: (size: Size) => void): void;
    onError(cb: (error: unknown) => void): void;
    show(): void | Promise<void>;
}
interface CustomOptions {
    adUnitId: string;
    adIntervals: number;
    style: { left: number; top: number; width: number };
}
export interface AdArea { left: number; top: number; right: number; bottom: number }
export interface NativeLayout {
    window: Size;
    safe: AdArea;
    size: Size;
    previous: AdArea | null;
}
export type NativePosition = (layout: NativeLayout) => { left: number; top: number } | null;

interface WindowInfo {
    windowWidth: number; windowHeight: number;
    screenTop?: number;
    safeArea?: { top?: number; left: number; right: number; bottom: number };
}
interface WxAds {
    getWindowInfo?(): WindowInfo;
    getSystemInfoSync?(): WindowInfo;
    createCustomAd?(options: CustomOptions): CustomAd;
    createRewardedVideoAd?(options: { adUnitId: string; multiton: boolean; disableFallbackSharePage: boolean }): FullAd;
    createInterstitialAd?(options: { adUnitId: string }): FullAd;
}
interface Slot {
    ad: FullAd;
    adUnitId: string;
    ready: boolean;
    load(): void;
    release(): void;
    finish?: (ended: boolean, closed?: boolean) => void;
}
export interface AdResult { shown: boolean; ended: boolean }
const skipped = (): AdResult => ({ shown: false, ended: false });

/** 激励视频按广告位复用实例，原生模板在整个进程内共享。 */
export class WechatAds {
    private unitIds: AdUnitIds | null = null;
    private requested = new Set<FullPlacement>();
    private slots = new Map<FullPlacement, Slot>();
    private native: CustomAd | null = null;
    private nativePage: NativePage | null = null;
    private position: NativePosition | null = null;
    private nativeSize: Size | null = null;
    private nativeRequestedWidth = 0;
    private nativeLoaded = false;
    private nativeLayoutWarning = '';
    // Set before calling show(), including the interval before its promise resolves.
    private nativePresented = false;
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

    applyAdUnits(ids: AdUnitIds): void {
        const changedFull = Array.from(this.requested).filter(key => this.unitId(key) !== ids[key]);
        this.unitIds = { ...ids };
        for (const key of changedFull) {
            const slot = this.slots.get(key);
            if (slot && this.active === slot) continue;
            slot?.release();
            this.prepare(key);
        }
        this.refreshNative();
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
            let loadTimeout: ReturnType<typeof setTimeout> | undefined;
            const loaded = () => {
                if (!current() || this.active === slot) return;
                clearTimeout(loadTimeout);
                loadTimeout = undefined;
                slot.ready = true;
            };
            const closed = (value?: { isEnded?: boolean }) => {
                if (current()) slot.finish?.(value?.isEnded === true, true);
            };
            const failed = (error: unknown) => {
                if (!current()) return;
                Logger.warn('WechatAds', key, error);
                if (this.active === slot) slot.finish?.(false);
                else slot.release();
            };
            const slot: Slot = {
                ad, adUnitId, ready: false,
                load: () => {
                    const timeout = loadTimeout = setTimeout(() => {
                        if (current() && loadTimeout === timeout) slot.release();
                    }, 15_000);
                    try {
                        Promise.resolve(ad.load()).then(
                            () => { if (loadTimeout === timeout) loaded(); },
                            err => { if (loadTimeout === timeout) failed(err); },
                        );
                    } catch (err) { failed(err); }
                },
                release: () => {
                    clearTimeout(loadTimeout);
                    loadTimeout = undefined;
                    this.slots.delete(key);
                    try {
                        ad.offLoad(loaded);
                        ad.offClose(closed);
                        ad.offError(failed);
                        ad.destroy?.();
                    } catch (err) { Logger.warn('WechatAds', key, err); }
                },
            };
            this.slots.set(key, slot);
            try {
                ad.onLoad(loaded);
                ad.onClose(closed);
                ad.onError(failed);
                if (current() && !slot.ready) slot.load();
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
        this.onFullScreen(true);
        return new Promise(resolve => {
            let shown = false;
            const markShown = () => {
                if (shown) return;
                shown = true;
                if (key === 'interstitial') {
                    this.rounds = 0;
                    this.saveImpression(Date.now());
                }
            };
            const timer = setTimeout(() => finish(false), 120_000);
            const finish = (ended: boolean, closed = false) => {
                if (slot.finish !== finish) return;
                clearTimeout(timer);
                slot.finish = undefined;
                if (closed) markShown();
                const reuseReward = closed && key !== 'interstitial';
                const complete = () => {
                    this.active = null;
                    if (this.slots.get(key) === slot) {
                        const unitChanged = slot.adUnitId !== this.unitId(key);
                        if (reuseReward && !unitChanged) slot.load();
                        else {
                            slot.release();
                            if (unitChanged && this.requested.has(key)) this.prepare(key);
                        }
                    }
                    this.onFullScreen(false);
                    this.refreshNative();
                    resolve({ shown, ended });
                };
                // Let the SDK finish dispatching close before touching the rewarded instance.
                if (reuseReward) setTimeout(complete, 0);
                else complete();
            };
            slot.finish = finish;
            try {
                Promise.resolve(slot.ad.show()).then(
                    () => { if (slot.finish === finish) markShown(); },
                    () => finish(false),
                );
            } catch { finish(false); }
        });
    }

    /** A route publishes its current geometry only after navigation commits. */
    placeNative(page: NativePage | null, position: NativePosition | null): void {
        this.nativePage = page;
        this.position = position;
        this.refreshNative();
    }

    refreshNative(): void {
        if (!this.position) return;
        const wx = this.wx();
        if (!wx) return;
        if (typeof wx.createCustomAd !== 'function') {
            if (this.nativeLayoutWarning !== 'createCustomAd') {
                this.nativeLayoutWarning = 'createCustomAd';
                Logger.warn('WechatAds', '当前微信客户端未提供 wx.createCustomAd');
            }
            return;
        }
        const key = this.nativePage === 'chapterMap' ? 'chapterMap' : 'home';
        const canStart = !!this.nativePage && WECHAT_ADS.enabled && WECHAT_ADS[key].enabled && !!this.unitId(key);
        try {
            const info = wx.getWindowInfo?.() ?? wx.getSystemInfoSync?.();
            if (!info) return;
            const { windowWidth: w, windowHeight: h, safeArea } = info;
            const offset = info.screenTop ?? 0;
            const safe = {
                left: Math.max(0, safeArea?.left ?? 0), right: Math.min(w, safeArea?.right ?? w),
                top: Math.max(0, (safeArea?.top ?? offset) - offset),
                bottom: Math.min(h, (safeArea?.bottom ?? h + offset) - offset),
            };
            if (!(safe.right > safe.left && safe.bottom > safe.top)) return;
            if (!this.native) {
                if (!canStart || this.active) return;
                // Request a compact creative on the first page. Some templates ignore width.
                const width = Math.min(safe.right - safe.left, Math.min(w, h * 750 / 1334) * 0.49);
                const ad = wx.createCustomAd({ adUnitId: this.unitId(key), adIntervals: 60,
                    style: { left: safe.left, top: safe.top, width } });
                this.nativeRequestedWidth = width;
                this.native = ad;
                ad.onError(err => Logger.warn('WechatAds', 'custom', err));
                ad.onResize?.(size => {
                    if (!(size.width > 0 && size.height > 0)) return;
                    this.nativeSize = { width: size.width, height: size.height };
                    this.refreshNative();
                });
                ad.onLoad(() => { this.nativeLoaded = true; this.refreshNative(); });
            }
            const ad = this.native;
            if (!this.nativeLoaded || (!this.nativePresented && (!canStart || this.active))) return;
            // Only some templates report onResize or real dimensions. Use the compact slot
            // proportions until the SDK supplies a measurement, including after the first show.
            const size = this.nativeSize ?? (ad.style.realWidth > 0 && ad.style.realHeight > 0
                ? { width: ad.style.realWidth, height: ad.style.realHeight }
                : { width: this.nativeRequestedWidth, height: Math.ceil(this.nativeRequestedWidth * 48 / 182) });
            const previous = this.nativePresented ? {
                left: ad.style.left, top: ad.style.top, right: ad.style.left + size.width, bottom: ad.style.top + size.height,
            } : null;
            const point = this.position({ window: { width: w, height: h }, safe, size, previous });
            if (!point && previous) {
                const details = [this.nativePage, w, h, safe.left, safe.top, safe.right, safe.bottom, size.width, size.height].join(',');
                if (details !== this.nativeLayoutWarning) Logger.warn('WechatAds', '已显示的模板没有合适的新位置（页面、窗口、安全区、模板宽高）', details);
                this.nativeLayoutWarning = details;
            }
            if (!point || point.left < safe.left || point.top < safe.top ||
                point.left + size.width > safe.right + 0.01 || point.top + size.height > safe.bottom + 0.01) return;
            this.nativeLayoutWarning = '';
            if (ad.style.left !== point.left) ad.style.left = point.left;
            if (ad.style.top !== point.top) ad.style.top = point.top;
            if (!previous) {
                this.nativePresented = true;
                const failed = (err: unknown) => {
                    this.nativePresented = false;
                    Logger.warn('WechatAds', 'custom.show', err);
                };
                try { Promise.resolve(ad.show()).then(() => this.refreshNative(), failed); } catch (err) { failed(err); }
            }
        } catch (err) { Logger.warn('WechatAds', 'custom', err); }
    }

    /** The entry can be torn down while the process and its native surface survive. */
    dispose(): void {
        this.requested.clear();
        this.unitIds = null;
        this.placeNative(null, null);
        this.active?.finish?.(false);
        for (const slot of this.slots.values()) slot.release();
    }
}
