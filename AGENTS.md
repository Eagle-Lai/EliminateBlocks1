# EliminateBlocks 项目指南

《落块乐消消》是使用 Cocos Creator 3.8.8 和 TypeScript 开发的竖屏落块消除游戏。启动、构建和文档索引见 [README.md](README.md)。玩法和命令以当前源码、配置和 `package.json` 为准。

## 工程约定

- 唯一场景是 `assets/scenes/Main.scene`。`GameEntry` 序列化在 Canvas 上，`Bootstrap.ts` 在入口缺失时补挂。编辑场景或 Prefab 的自定义组件时，`__type__` 使用脚本 `.meta` UUID 对应的压缩 `cid`。
- 保持 `assets/scripts/core/` 为可在 Node 中运行的纯 TypeScript 模型与结算逻辑。对局状态和模型更新由 `GameController` 协调。数值集中在 `GameTuning.ts`，三模式配置入口是 `GameMode.ts`。
- UI 来源是 `assets/resources/prefabs/`。分辨率为 750×1334、`fitWidth`，由 `LayoutAdapter` 计算布局并由 `GameEntry` 同步 Canvas。宽窗口保持竖屏画布居中，Canvas 上避免四边拉伸的 `Widget`。样式入口是 `ThemeConfig.ts` 和 `scripts/ui/restyle-v4.py`。详见 [UI 视觉规范](docs/ui-style-aurora.md)。

## 玩法和内容

- 基础棋盘为 10×16、五色。普通消除逐条检测横向或纵向连续同色线，默认至少 3 格且每条线至少跨两个骨牌来源。普通落定保留骨牌形状和下方空洞。消除后按骨牌与正交连接拆分残段并基于底部支撑落稳，再复查同色线和满行。满行先整体下移上方各行。结算入口为 `ResolvePipeline`。
- 三种模式为无尽、关卡和每日残局。当前关卡九章共 180 关，以 `LevelTable` 为准。每日残局为 365 道固定初盘与牌序的限步题。内容生成和验证见 [关卡报告](docs/level-report.md)、[每日残局报告](docs/daily-report.md) 和 [渐进骨牌报告](docs/progressive-pieces-report.md)。
- 手势由 `BoardInput` 管理，支持横拖、沿重力方向逐格移动、轻点旋转、长按软降和按钮直落。互动教学入口见 `TouchTutorial`。

## 验证和发布

- `npm run typecheck` 和 `npm test` 是基础验证。类型检查使用 Creator 在 `temp/` 下生成的项目配置和引擎声明。没有 Creator 的环境可以单独运行 Node 测试。
- `npm run verify:content` 验证关卡和每日残局的数据及参考解。`npm run verify:all` 还检查资产、Prefab、UI、字体和包体。Web Mobile 构建后可用 `npm run smoke`、`npm run smoke:ui` 和 `npm run smoke:release` 进行冒烟验证。
- 微信小游戏保持竖屏和本地分包。构建后运行 `node scripts/verify-wechat-package.cjs <微信构建目录>`。原生广告和无尽全服榜的部署与真机验收见 [微信广告](docs/wechat-ads.md) 和 [全服排行榜](docs/wechat-global-leaderboard.md)。
