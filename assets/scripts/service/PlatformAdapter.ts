/**
 * 平台隔离层：所有微信 API 只出现在这里，业务层不感知平台差异。
 * 非微信环境（浏览器预览 / 编辑器）全部走空实现，保证同一套代码可跑。
 */
import { CloudAdConfig, type AdConfigCloud } from './CloudAdConfig';
import { AD_CONFIG_CLOUD, type BannerPage } from '../config/WechatAds';
import { WechatAds } from './WechatAds';
import { audio } from './AudioService';
import { storage, StorageKey } from './StorageService';
import type { RewardPlacement } from '../config/WechatAds';
import { sys } from 'cc';
import { Logger } from '../utils/Logger';

interface SafeInsets {
    top: number;
    bottom: number;
}

class PlatformAdapterImpl {
    private get _wx(): any {
        return (globalThis as any).wx ?? null;
    }

    get isWechat(): boolean {
        return !!this._wx || sys.platform === sys.Platform.WECHAT_GAME;
    }

    get releaseVersion(): string {
        try {
            const info = this._wx?.getAccountInfoSync?.().miniProgram;
            return typeof info?.version === 'string' ? info.version.trim() : '';
        } catch {
            return '';
        }
    }

    /**
     * 计算安全区内边距（设计分辨率单位）。
     * 竖屏 FIXED_WIDTH 下，横向缩放比 = 设计宽 / 屏幕物理宽。
     */
    getSafeInsets(designWidth: number): SafeInsets {
        const wx = this._wx;
        if (!wx || typeof wx.getSystemInfoSync !== 'function') {
            return { top: 0, bottom: 0 };
        }
        try {
            const info = wx.getSystemInfoSync();
            const screenWidth = info.screenWidth || info.windowWidth || designWidth;
            const screenHeight = info.screenHeight || info.windowHeight || 0;
            const scale = designWidth / screenWidth;
            const safeArea = info.safeArea;
            const topPx = safeArea ? safeArea.top : info.statusBarHeight || 0;
            const bottomPx = safeArea ? Math.max(0, screenHeight - safeArea.bottom) : 0;
            return {
                top: Math.max(0, topPx * scale),
                bottom: Math.max(0, bottomPx * scale),
            };
        } catch (err) {
            Logger.warn('Platform', '读取安全区失败', err);
            return { top: 0, bottom: 0 };
        }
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

    adConfigSync(bannerChanged: (pages: BannerPage[]) => void): CloudAdConfig | null {
        const wx = this._wx;
        if (!wx) return null;
        const cloud: AdConfigCloud = wx.cloud;
        if (!cloud?.init || !cloud.database) return null;
        const cacheKey = 'tm.ads.units.v1.' + (AD_CONFIG_CLOUD.env || 'default');
        return new CloudAdConfig(cloud, () => storage.getJson(cacheKey, null),
            doc => storage.setJson(cacheKey, doc), ids => bannerChanged(this.ads.applyAdUnits(ids)));
    }

    async showRewardedVideo(placement: RewardPlacement = 'revive'): Promise<boolean> {
        return (await this.ads.present(placement)).ended;
    }

    /** 预留：开放数据域排行榜 */
    openLeaderboard(): void {
        Logger.info('Platform', '排行榜为二期功能');
    }

    enableShareMenu(): void {
        const wx = this._wx;
        if (!wx || typeof wx.showShareMenu !== 'function') return;
        try {
            wx.showShareMenu({ withShareTicket: false, menus: ['shareAppMessage'] });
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
