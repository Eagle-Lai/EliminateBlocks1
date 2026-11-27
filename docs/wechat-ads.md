# 微信小游戏广告接入与验收

五个广告位 ID 可以通过微信云开发数据库更新。首次需发布包含云配置读取逻辑的游戏版本，之后编辑数据库记录即可换 ID。现有版本的总开关、点位开关和横幅类型在 `assets/scripts/config/WechatAds.ts` 中设置。

## 首次配置微信云开发

1. 在这个小游戏 AppID 的微信开发者工具中进入「云开发」，创建或选择环境。工程默认使用小游戏的默认云环境。使用多个环境时，请在首次发布前把目标环境 ID 填入 `AD_CONFIG_CLOUD.env`。
2. 在该环境的文档型数据库创建专用集合 `game_config`。新建的 PostgreSQL 环境先在 Document 编辑器启用 `pgdoc`。集合基础权限选择「读取全部数据，不可修改数据」，由管理者在控制台维护。此集合只存公开配置。[腾讯云 Document 插件和权限说明](https://docs.cloudbase.net/database/postgresql/pg-doc-usage)
3. 导入 [wechat-ad-config.json](./wechat-ad-config.json)（每行一个 JSON 文档），或新建同内容的记录。文档 ID 为 `wechat_ads`。模板的五个 ID 均为空，可先验证无广告游玩。无需部署云函数。
4. 拿到流量主广告位后，在控制台编辑同一记录的 `adUnits` 对象。每个值填写此小游戏对应类型的完整 `adunit-…`；暂未开通或需要停用的点位保留空字符串。每次保存完整五个字段，保留 `schemaVersion: 1`。例如只更换通关奖励视频时，仅替换 `adUnits.bonus` 的值。
5. 在已有云配置的版本中，冷启动先读本地缓存，再异步读云端；回前台时检查，持续停留前台时每 5 分钟检查一次，两次读取至少间隔 30 秒。请求超过 8 秒、无权限、记录缺失或字段不合法时，继续使用上次有效配置；首次无缓存则用包内默认值。当有效 ID 为空时，开发者工具和真机均跳过该点位。正在播放的广告允许按原请求完成；之后的展示切换到新 ID。

**验证热更新**：先运行已构建的小游戏，再在云端修改记录。在同一窗口等待下一轮检查，或超过 30 秒后切回前台。首页可观察当前横幅重新加载；激励视频可通过下一次复活或通关入口验证。将 ID 清空并等待刷新，可验证停用；断网重启可验证缓存回退。商业素材是否填充由微信广告平台决定。

| 配置项 | 后台广告位 | 触发条件 |
| --- | --- | --- |
| `home` | Banner 或横幅样式原生模板 | 首页可交互且底部安全区能容纳实际广告 |
| `chapterMap` | Banner 或横幅样式原生模板 | 章节地图可交互且底部空间足够 |
| `interstitial` | 插屏广告 | 结算后点击下一关、返回或重试，且已预载、满足频控 |
| `revive` | 激励视频广告 | 无尽模式堆顶，由玩家选择复活 |
| `bonus` | 激励视频广告 | 关卡通关并已发放基础金币，由玩家选择额外领取 |

横幅点位的 `kind` 应与后台类型一致。传统 Banner 填 `banner`，横幅原生模板填 `custom`。选择可向小游戏报告实际宽高的横幅模板。布局使用窗口逻辑坐标，广告未提供可用尺寸、超出安全区或与按钮重叠时跳过展示。设置弹窗、游戏、回放以及后台均隐藏横幅。

插屏默认首局免展示，距离上次成功展示至少完成 3 局且经过 180 秒。局数按本次游戏会话累计，展示时间保存在本地。本局看过激励视频（包括播放后提前关闭）则跳过插屏。无尽默认每局成功复活 1 次，清底部 4 行，保留分数和等级；清行本身不产生分数。关卡奖励默认再发 1 倍本次基础金币。每日挑战使用原有规则。

## 修改文件

- `assets/scripts/service/CloudAdConfig.ts` 读取云配置，校验五个点位，保存最近一次有效记录。`tests/cloud-ad-config.test.ts` 验证导入模板、离线回退和热更新。
- `assets/scripts/config/WechatAds.ts`、`assets/scripts/service/WechatAds.ts` 及其 Cocos `.meta` 文件负责点位配置和微信广告实例。
- `assets/scripts/service/PlatformAdapter.ts`、`AudioService.ts`、`StorageService.ts` 负责平台入口、全屏广告音频和插屏展示时间。
- `assets/scripts/app/GameEntry.ts`、`Navigator.ts`、`RunContext.ts` 负责页面导航、横幅安全区和本局广告状态。
- `assets/scripts/controller/GameController.ts`、`assets/scripts/core/InputRecorder.ts` 负责复活、发奖、结算离页和复活回放。
- `assets/scripts/view/DialogView.ts`、`assets/resources/prefabs/ui/Dialog.prefab`、`assets/resources/font/game_sc.ttf` 负责结算按钮、Prefab 引用和中文字形。
- `tests/ads.test.ts`、`tests/controller.test.cjs`、`package.json` 接入广告与对局回归测试。工程 `README.md` 链接到本说明。

## 开发者工具与真机验收

1. 在 Cocos Creator 3.8.8 中选择「微信小游戏」构建。构建完成后，将包含 `game.json` 和 `project.config.json` 的输出目录作为小游戏项目导入微信开发者工具。确认 AppID 和后台创建广告位时使用的一致。
2. 先以五个空 ID 运行，确认首页和章节地图没有广告，结算可以直接离开，复活和额外金币的广告入口隐藏。再在云端填入本游戏的真实广告位 ID，等待配置刷新和微信广告加载后，在相应游戏流程中验收。
3. 首页进入设置、返回、进入地图、再立即开始关卡；检查加载较慢的 Banner 没有出现在棋盘上。在全面屏与小屏上检查按钮可点、底部安全区与横幅位置。测试原生模板时核对模板实际回传的尺寸。
4. 连续完成三局以上，在结算页停留不触发插屏。点击下一关或重试才有机会展示。关闭后只执行一次所选操作。继续快速完局，验证冷却；模拟断网或无填充，仍能直接离开结算。
5. 无尽堆顶时分别选择直接结算、提前关闭视频和完整观看。仅完整观看时下移棋盘并继续本局；再堆顶进入最终结算。检查回放能重现复活前后的棋盘。播放时切到后台再返回，检查音量、落块和输入。
6. 关卡通关后记下基础金币与余额。完整观看后余额只增加按钮显示的数额；快速连点、提前关闭、看完再点下一关都不会重复发奖。每日挑战结算没有复活和额外金币入口。
7. 本地运行 `npm run typecheck`、`npm test`、`npm run verify:prefabs`、`npm run verify:ui`、`npm run verify:font`。用 `node scripts/verify-wechat-package.cjs <本次微信构建目录>` 检查实际主包和分包。

微信广告接口可查阅官方文档。[Banner](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createBannerAd.html) · [原生模板](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createCustomAd.html) · [插屏](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createInterstitialAd.html) · [激励视频](https://developers.weixin.qq.com/minigame/dev/api/ad/wx.createRewardedVideoAd.html)
