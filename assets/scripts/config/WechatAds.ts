/** 包内 ID 是首次获取云配置前的默认值。空 ID 禁用该点位的商业广告。 */
export const AD_CONFIG_CLOUD = {
    env: 'cloud1-d8g1xesjb255c7ee2', // 留空使用当前小游戏默认云环境；多个环境时在首次发布前指定生产环境 ID。
    collection: 'game_config',
    document: 'wechat_ads',
    refreshSeconds: 300,
};
export const AD_PLACEMENTS = ['home', 'chapterMap', 'interstitial', 'revive', 'bonus'] as const;
export type AdPlacement = typeof AD_PLACEMENTS[number];
export type AdUnitIds = Record<AdPlacement, string>;

const nativeId = 'adunit-28cc7f597f75a941';
const videoId = 'adunit-355a38c00bc73d58';

export const WECHAT_ADS = {
    enabled: true,
    // Height in WeChat window pixels. The 300-wide native template measures 104.4 high.
    gameNativeHeight: 112,
    home: { enabled: true, adUnitId: nativeId },
    chapterMap: { enabled: true, adUnitId: nativeId },
    interstitial: { enabled: true, adUnitId: 'adunit-a522681def3db571', rounds: 3, cooldownMs: 180_000 },
    revive: { enabled: true, adUnitId: videoId, maxPerRun: 1 },
    bonus: { enabled: true, adUnitId: videoId, multiplier: 1, dailyClearCoins: 10, failureCoins: 5 },
};
export type NativePage = 'home' | 'chapterMap' | 'dailyPanel' | 'endless' | 'level' | 'daily' | 'weekly';
export type RewardPlacement = 'revive' | 'bonus';
