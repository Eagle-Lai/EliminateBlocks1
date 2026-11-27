/** 包内 ID 是首次获取云配置前的默认值。空 ID 禁用该点位的商业广告。 */
export const AD_CONFIG_CLOUD = {
    env: '', // 留空使用当前小游戏默认云环境；多个环境时在首次发布前指定生产环境 ID。
    collection: 'game_config',
    document: 'wechat_ads',
    refreshSeconds: 300,
};
export const AD_PLACEMENTS = ['home', 'chapterMap', 'interstitial', 'revive', 'bonus'] as const;
export type AdPlacement = typeof AD_PLACEMENTS[number];
export type AdUnitIds = Record<AdPlacement, string>;

export const WECHAT_ADS = {
    enabled: true,
    home: { enabled: true, kind: 'banner' as 'banner' | 'custom', adUnitId: '' },
    chapterMap: { enabled: true, kind: 'banner' as 'banner' | 'custom', adUnitId: '' },
    interstitial: { enabled: true, adUnitId: '', rounds: 3, cooldownMs: 180_000 },
    revive: { enabled: true, adUnitId: '', maxPerRun: 1, clearRows: 4 },
    bonus: { enabled: true, adUnitId: '', multiplier: 1 },
};
export type BannerPage = 'home' | 'chapterMap';
export type RewardPlacement = 'revive' | 'bonus';
