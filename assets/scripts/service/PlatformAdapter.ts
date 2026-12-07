/**
 * 平台隔离层：所有微信 API 只出现在这里，业务层不感知平台差异。
 * 非微信环境（浏览器预览 / 编辑器）全部走空实现，保证同一套代码可跑。
 */
import { WEEKLY_PUBLIC_BOARD } from '../config/Experiments';
import { WEEKLY, weeklyWindow } from '../core/WeeklyChallenge';
import { acknowledgeWeekly, weeklyBest } from './WeeklyResults';
import { metric } from './LocalMetrics';
import { EndlessLeaderboard, type LeaderboardRequest } from './EndlessLeaderboard';
import { CloudAdConfig, type AdConfigCloud } from './CloudAdConfig';
import { AD_CONFIG_CLOUD } from '../config/WechatAds';
import { WechatAds } from './WechatAds';
import { audio } from './AudioService';
import { storage, StorageKey } from './StorageService';
import type { RewardPlacement } from '../config/WechatAds';
import { sys } from 'cc';
import { Logger } from '../utils/Logger';

interface SafeInsets {
    windowScale: number;
    top: number;
    bottom: number;
    /** 顶部到微信胶囊下方留白的距离，设计单位。 */
    capsuleBottom: number;
}

const WECHAT_CAPSULE_GAP = 8;
const WECHAT_CAPSULE_FALLBACK_DEPTH = 48;

export interface WechatGameVersion {
    channel: 'develop' | 'trial' | 'release';
    version: string;
}

class PlatformAdapterImpl {
    private get _wx(): any {
        return (globalThis as any).wx ?? null;
    }

    get isWechat(): boolean {
        return !!this._wx || sys.platform === sys.Platform.WECHAT_GAME;
    }

    get releaseVersion(): string {
        const current = this.wechatGameVersion;
        return current?.channel === 'release' ? current.version : '';
    }

    get wechatGameVersion(): WechatGameVersion | undefined {
        try {
            const wx = this._wx;
            const info = wx?.getAccountInfoSync?.()?.miniProgram;
            const channel = info?.envVersion;
            if (channel !== 'release' && channel !== 'develop' && channel !== 'trial') return;
            const device = wx.getDeviceInfo?.()?.platform ?? wx.getSystemInfoSync?.()?.platform;
            if (device === 'devtools') return;
            const reported = typeof info.version === 'string' ? info.version.trim() : '';
            if (reported) return { channel, version: reported };
            // 开发版与体验版通常没有线上版本号，改用 Creator 构建时写入包内的标识。
            const buildId = (globalThis as { __eliminateBlocksBuildId?: string }).__eliminateBlocksBuildId;
            if (channel !== 'release' && buildId) return { channel, version: 'build-' + buildId };
        } catch {
            return undefined;
        }
    }

    /** Convert window safe-area edges and capsule clearance into design units. */
    getSafeInsets(designWidth: number, designHeight?: number): SafeInsets {
        const wx = this._wx;
        try {
            const info = wx?.getWindowInfo?.() ?? wx?.getSystemInfoSync?.();
            if (!info) return { top: 0, bottom: 0, capsuleBottom: 0, windowScale: 1 };
            const w = info.windowWidth || info.screenWidth || designWidth;
            const h = info.windowHeight || info.screenHeight;
            const scale = designHeight && h ? Math.min(w / designWidth, h / designHeight) : w / designWidth;
            const margin = designHeight && h ? Math.max(0, (h - designHeight * scale) / 2) : 0;
            const origin = info.screenTop ?? 0;
            const safeTop = info.safeArea?.top ?? info.statusBarHeight ?? origin;
            const top = safeTop - origin;
            const bottom = info.safeArea && h ? h + origin - info.safeArea.bottom : 0;
            const capsule = designHeight ? this._getCapsuleBottom(info.statusBarHeight ?? safeTop) : 0;
            return {
                windowScale: scale,
                top: Math.max(0, top - margin) / scale,
                bottom: Math.max(0, bottom - margin) / scale,
                capsuleBottom: Math.max(0, capsule - origin - margin) / scale,
            };
        } catch (err) {
            Logger.warn('Platform', '读取安全区失败', err);
            return { top: 0, bottom: 0, capsuleBottom: 0, windowScale: 1 };
        }
    }

    private _getCapsuleBottom(statusBarBottom: number): number {
        try {
            const rect = this._wx?.getMenuButtonBoundingClientRect?.();
            if (rect && Number.isFinite(rect.top) && Number.isFinite(rect.bottom) && rect.top >= 0 && rect.bottom > rect.top) {
                return rect.bottom + WECHAT_CAPSULE_GAP;
            }
        } catch {
            // Some WeChat runtimes expose the API without returning usable bounds.
        }
        return statusBarBottom + WECHAT_CAPSULE_FALLBACK_DEPTH + WECHAT_CAPSULE_GAP;
    }

    watchWindowResize(listener: () => void): () => void {
        const wx = this._wx;
        wx?.onWindowResize?.(listener);
        return () => wx?.offWindowResize?.(listener);
    }

    shareScore(score: number, level: number): void {
        const wx = this._wx;
        if (!wx || typeof wx.shareAppMessage !== 'function') return;
        try {
            wx.shareAppMessage({
                title: `我在落块乐消消拿了 ${score} 分，等级 ${level}，来试试？`,
                query: `score=${score}&level=${level}`,
            });
        } catch (err) {
            Logger.warn('Platform', '分享失败', err);
        }
    }

    readonly ads = new WechatAds(() => this._wx, visible => audio.setAdVisible(visible),
        () => storage.getNumber(StorageKey.LastInterstitial), time => storage.set(StorageKey.LastInterstitial, time));

    private cloudReady: Promise<void> | null = null;

    private initCloud(): Promise<void> {
        if (!this.cloudReady) {
            this.cloudReady = Promise.resolve().then(() =>
                this._wx.cloud.init(AD_CONFIG_CLOUD.env ? { env: AD_CONFIG_CLOUD.env } : {})
            ).catch(error => { this.cloudReady = null; throw error; });
        }
        return this.cloudReady;
    }

    get leaderboardAvailable(): boolean {
        return typeof this._wx?.cloud?.callFunction === 'function';
    }

    private readonly syncedKey = 'tm.rank.endless.synced.' + (AD_CONFIG_CLOUD.env || 'default');
    readonly leaderboard = new EndlessLeaderboard({
        getBest: () => storage.endlessBest(),
        saveBest: score => storage.set(StorageKey.EndlessBest, score),
        getSynced: () => storage.getNumber(this.syncedKey, -1),
        saveSynced: score => storage.set(this.syncedKey, score),
    }, request => this.callLeaderboard(request));

    private async callLeaderboard(data: LeaderboardRequest): Promise<unknown> {
        await this.initCloud();
        return (await this._wx.cloud.callFunction({ name: 'endlessLeaderboard', data })).result;
    }

    syncLeaderboard = (): void => {
        if (this.leaderboardAvailable)
            void this.leaderboard.sync().catch(err => {
                metric('leaderboard_sync', { success: false });
                Logger.warn('Leaderboard', '成绩待同步', err);
            });
    };

    get weeklyAvailable(): boolean { return WEEKLY_PUBLIC_BOARD && this.leaderboardAvailable; }

    private weeklyUpload: Promise<void> | null = null;

    syncWeekly(): Promise<void> {
        if (this.weeklyUpload) return this.weeklyUpload;
        if (!this.weeklyAvailable || !weeklyWindow(Date.now()) || !weeklyBest().pending) return Promise.resolve();
        this.weeklyUpload = this.uploadWeekly().catch(error => {
            metric('weekly_verify', { accepted: false });
            Logger.warn('Weekly', '周挑战成绩待同步', error);
        }).then(() => { this.weeklyUpload = null; });
        return this.weeklyUpload;
    }

    private async uploadWeekly(): Promise<void> {
        let pending = weeklyBest().pending;
        while (pending && weeklyWindow(Date.now())) {
            await this.initCloud();
            const { result } = await this._wx.cloud.callFunction({
                name: 'weeklyChallenge', data: { action: 'submit', ...pending.replay },
            });
            if (result?.accepted !== true || result.score !== pending.score) throw Error('Weekly verification mismatch');
            acknowledgeWeekly(result.score);
            metric('weekly_verify', { accepted: true });
            pending = weeklyBest().pending;
        }
    }

    async weeklyPage() {
        await this.initCloud();
        const { result } = await this._wx.cloud.callFunction({ name: 'weeklyChallenge',
            data: { action: 'list', challenge: WEEKLY.id, version: WEEKLY.version } });
        if (!Array.isArray(result?.top) || result.top.length > 5 || result.me === undefined) throw Error('Invalid weekly board');
        return result;
    }

    watchLeaderboardNetwork(): () => void {
        const wx = this._wx;
        const listener = (state: { isConnected: boolean }) => { if (state.isConnected) { this.syncLeaderboard(); void this.syncWeekly(); } };
        wx?.onNetworkStatusChange?.(listener);
        return () => wx?.offNetworkStatusChange?.(listener);
    }

    adConfigSync(): CloudAdConfig | null {
        const wx = this._wx;
        if (!wx) return null;
        const cloud: AdConfigCloud = wx.cloud;
        if (!cloud?.init || !cloud.database) return null;
        const cacheKey = 'tm.ads.units.v1.' + (AD_CONFIG_CLOUD.env || 'default');
        return new CloudAdConfig({ init: () => this.initCloud(), database: () => cloud.database() }, () => storage.getJson(cacheKey, null),
            doc => storage.setJson(cacheKey, doc), ids => this.ads.applyAdUnits(ids));
    }

    async showRewardedVideo(placement: RewardPlacement = 'revive'): Promise<boolean> {
        return (await this.ads.present(placement)).ended;
    }

    enableShareMenu(): void {
        const wx = this._wx;
        if (!wx || typeof wx.showShareMenu !== 'function') return;
        try {
            wx.showShareMenu({ withShareTicket: false, menus: ['shareAppMessage', 'shareTimeline'] });
        } catch {
            /* 静默 */
        }
    }

    onMemoryWarning(cb: () => void): void {
        const wx = this._wx;
        if (!wx || typeof wx.onMemoryWarning !== 'function') return;
        wx.onMemoryWarning(cb);
    }
}

export const platform = new PlatformAdapterImpl();
