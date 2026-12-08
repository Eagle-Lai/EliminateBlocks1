import { WECHAT_ADS, type AdPlacement, type AdUnitIds, type NativePage, type RewardPlacement } from '../config/WechatAds';
import { Logger } from '../utils/Logger';
import { metric } from './LocalMetrics';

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
    offLoad?(cb: () => void): void;
    offResize?(cb: (size: Size) => void): void;
    offError?(cb: (error: unknown) => void): void;
    show(): void | Promise<void>;
    hide(): void | Promise<void>;
    destroy(): void;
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
}
export type NativePosition = (layout: NativeLayout) => { left: number; top: number } | null;
export interface NativeAdPlacement {
    refresh(): void;
    dispose(): void;
}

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

interface NativeSlot {
    ad: CustomAd;
    unit: string;
    width: number;
    size?: Size;
    loaded: boolean;
    visible: boolean;
    changingVisibility: boolean;
    release(): void;
}

/** 全屏广告按广告位预加载，原生模板由展示界面持有。 */
export class WechatAds {
    private unitIds: AdUnitIds | null = null;
    private requested = new Set<FullPlacement>();
    private slots = new Map<FullPlacement, Slot>();
    private nativePlacements = new Set<NativeAdPlacement>();
    private warnedMissingCustomAd = false;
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

    get canPlaceGameNative(): boolean {
        return WECHAT_ADS.enabled && WECHAT_ADS.home.enabled && !!this.unitId('home') &&
            typeof this.wx()?.createCustomAd === 'function';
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
        this.refreshNativePlacements();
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
        this.refreshNativePlacements();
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
                    this.refreshNativePlacements();
                    metric('ad', { placement: key, shown, completed: ended });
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

    createNativePlacement(page: NativePage, position: NativePosition, resetLayout = () => {}): NativeAdPlacement {
        const key = page === 'chapterMap' ? 'chapterMap' : 'home';
        let slot: NativeSlot | null = null;
        let disposed = false;

        const release = () => {
            const previous = slot;
            slot = null;
            try { previous?.release(); }
            catch (err) { Logger.warn('WechatAds', page, err); }
        };
        const setVisible = (current: NativeSlot, visible: boolean) => {
            if (current.changingVisibility || current.visible === visible) return;
            current.changingVisibility = true;
            current.visible = visible;
            const failed = (err: unknown) => {
                if (slot !== current) return;
                current.changingVisibility = false;
                if (visible) {
                    current.visible = false;
                    resetLayout();
                }
                Logger.warn('WechatAds', page, err);
            };
            try {
                Promise.resolve(visible ? current.ad.show() : current.ad.hide()).then(() => {
                    if (slot !== current) return;
                    current.changingVisibility = false;
                    placement.refresh();
                }, failed);
            } catch (err) { failed(err); }
        };
        const refresh = () => {
            if (disposed) return;
            const unit = WECHAT_ADS.enabled && WECHAT_ADS[key].enabled ? this.unitId(key) : '';
            if (slot && slot.unit !== unit) {
                release();
                resetLayout();
            }
            if (!unit) return;
            if (this.active) {
                resetLayout();
                if (slot) setVisible(slot, false);
                return;
            }
            const wx = this.wx();
            if (!wx) return;
            if (!wx.createCustomAd) {
                if (!this.warnedMissingCustomAd) {
                    this.warnedMissingCustomAd = true;
                    Logger.warn('WechatAds', '当前微信客户端未提供 wx.createCustomAd');
                }
                return;
            }
            const info = wx.getWindowInfo?.() ?? wx.getSystemInfoSync?.();
            if (!info) return;
            const { windowWidth: w, windowHeight: h, safeArea } = info;
            const offset = info.screenTop ?? 0;
            const safe = {
                left: Math.max(0, safeArea?.left ?? 0), right: Math.min(w, safeArea?.right ?? w),
                top: Math.max(0, (safeArea?.top ?? offset) - offset),
                bottom: Math.min(h, (safeArea?.bottom ?? h + offset) - offset),
            };
            if (!(safe.right > safe.left && safe.bottom > safe.top)) {
                resetLayout();
                if (slot) setVisible(slot, false);
                return;
            }
            if (!slot) {
                // Some templates ignore the requested width.
                const width = Math.min(safe.right - safe.left, Math.min(w, h * 750 / 1334) * 0.49);
                const ad = wx.createCustomAd({ adUnitId: unit, adIntervals: 60,
                    style: { left: safe.left, top: safe.top, width } });
                const loaded = () => {
                    if (slot !== current) return;
                    current.loaded = true;
                    placement.refresh();
                };
                const resized = (size: Size) => {
                    if (slot !== current || !(size.width > 0 && size.height > 0)) return;
                    current.size = size;
                    placement.refresh();
                };
                const failed = (error: unknown) => {
                    if (slot !== current) return;
                    current.loaded = false;
                    resetLayout();
                    setVisible(current, false);
                    Logger.warn('WechatAds', page, error);
                };
                const current: NativeSlot = {
                    ad, unit, width, loaded: false, visible: false, changingVisibility: false,
                    release: () => {
                        try {
                            ad.offLoad?.(loaded);
                            ad.offResize?.(resized);
                            ad.offError?.(failed);
                        } finally { ad.destroy(); }
                    },
                };
                slot = current;
                try {
                    ad.onError(failed);
                    ad.onResize?.(resized);
                    ad.onLoad(loaded);
                } catch (err) {
                    release();
                    throw err;
                }
                return;
            }
            if (!slot.loaded) {
                setVisible(slot, false);
                return;
            }
            const style = slot.ad.style;
            const realWidth = style.realWidth ?? 0;
            const realHeight = style.realHeight ?? 0;
            const size = slot.size ?? (realWidth > 0 && realHeight > 0
                ? { width: realWidth, height: realHeight }
                : { width: slot.width, height: Math.ceil(slot.width * 48 / 182) });
            const point = position({ window: { width: w, height: h }, safe, size });
            if (!point || point.left < safe.left || point.top < safe.top ||
                point.left + size.width > safe.right + 0.01 || point.top + size.height > safe.bottom + 0.01) {
                resetLayout();
                setVisible(slot, false);
                return;
            }
            if (style.left !== point.left) style.left = point.left;
            if (style.top !== point.top) style.top = point.top;
            setVisible(slot, true);
        };
        const placement: NativeAdPlacement = {
            refresh: () => {
                try { refresh(); }
                catch (err) { Logger.warn('WechatAds', page, err); }
            },
            dispose: () => {
                disposed = true;
                this.nativePlacements.delete(placement);
                release();
                resetLayout();
            },
        };
        this.nativePlacements.add(placement);
        return placement;
    }

    private refreshNativePlacements(): void {
        for (const placement of this.nativePlacements) placement.refresh();
    }

    dispose(): void {
        this.requested.clear();
        this.unitIds = null;
        for (const placement of this.nativePlacements) placement.dispose();
        this.active?.finish?.(false);
        for (const slot of this.slots.values()) slot.release();
    }
}
