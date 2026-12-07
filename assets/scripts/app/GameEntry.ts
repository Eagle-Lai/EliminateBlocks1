/**
 * 游戏入口：设置分辨率与安全区 → 预载资源 → 启动页 → 首页 → 各模式。
 * 不再创建背景 / splash / GameRoot：所有界面都来自 Prefab，由 UIRoot 的四层承载。
 */
import {
    _decorator,
    Canvas,
    Game,
    game,
    UITransform,
    Color,
    Component,
    Node,
    ResolutionPolicy,
    SpriteFrame,
    profiler,
    screen,
    sys,
    view,
} from 'cc';
import { AD_CONFIG_CLOUD, WECHAT_ADS, type NativePage } from '../config/WechatAds';
import type { NativeLayout } from '../service/WechatAds';
import type { CloudAdConfig } from '../service/CloudAdConfig';
import { TUNING } from '../config/GameTuning';
import { THEME } from '../config/ThemeConfig';
import { LayoutAdapter, type LayoutInfo } from '../ui/LayoutAdapter';
import { assets } from '../service/AssetService';
import { haptic } from '../service/HapticService';
import { audio, CRITICAL_SFX } from '../service/AudioService';
import { platform } from '../service/PlatformAdapter';
import { replayStore } from '../service/ReplayStore';
import { dateFromKey, dateKey, dayOfYearFromDate, monthDayFromDayOfYear } from '../core/DailyPuzzle';
import { exposeLocalMetrics, metric } from '../service/LocalMetrics';
import { storage, StorageKey } from '../service/StorageService';
import { Logger } from '../utils/Logger';
import { UIManager } from '../ui/UIManager';
import { UIView } from '../ui/UIView';
import { GameScreenView } from '../view/GameScreenView';
import { BootView } from '../view/BootView';
import { DialogView } from '../view/DialogView';
import { WEEKLY, weeklyWindow } from '../core/WeeklyChallenge';
import { weeklyBest } from '../service/WeeklyResults';
import { LeaderboardView } from '../view/LeaderboardView';
import { HomeView } from '../view/HomeView';
import { ChapterMapView } from '../view/ChapterMapView';
import { DailyPanelView } from '../view/DailyPanelView';
import { SettingsView } from '../view/SettingsView';
import { GameController } from '../controller/GameController';
import { nav, setNavigator } from './Navigator';
import { endlessConfig, dailyConfig, levelConfig, weeklyConfig, type RunConfig } from './GameMode';
import { CHAPTERS, LEVELS } from '../config/LevelTable';
import { puzzleForDay } from './DailyRepo';
import { BOOT_PREFABS } from '../config/UIPrefabs';
import { ART, PRELOAD_FRAMES } from '../config/AssetKeys';

const { ccclass, disallowMultiple, property } = _decorator;

@ccclass('GameEntry')
@disallowMultiple
export class GameEntry extends Component {
    @property(Node) uiRoot: Node | null = null;

    private _layout: LayoutInfo | null = null;
    private _booted = false;
    private _booting = false;
    private _retryDelay = 1;
    private readonly _retryBoot = () => { void this._boot(); };
    private readonly _bootAt = Date.now();
    private _frames: (SpriteFrame | null)[] = [];
    private _route = 0;
    private _adScreen: NativePage | null = null;
    private _adView: UIView | null = null;
    private _hasGameAdSlot = false;
    private _windowScale = 1;
    private _lastChapter = 1;
    private _hidden = false;
    private _stopRankNetwork?: () => void;
    private _stopWindowResize?: () => void;
    private _ownsAds = false;
    private _adConfig: CloudAdConfig | null = null;
    private _portraitCanvas = false;

    private static _portraitPolicy(): ResolutionPolicy {
        return new ResolutionPolicy(
            ResolutionPolicy.ContainerStrategy.PROPORTION_TO_FRAME,
            ResolutionPolicy.ContentStrategy.SHOW_ALL,
        );
    }

    private static _fillPolicy(): ResolutionPolicy {
        return new ResolutionPolicy(
            ResolutionPolicy.ContainerStrategy.EQUAL_TO_FRAME,
            ResolutionPolicy.ContentStrategy.SHOW_ALL,
        );
    }

    onLoad(): void {
        const siblings = this.node.getComponents(GameEntry);
        if (siblings.length > 1 && siblings[0] !== this) {
            Logger.warn('GameEntry', `节点上存在 ${siblings.length} 个 GameEntry，已忽略重复组件`);
            this.destroy();
            return;
        }
        this._ownsAds = true;
        this._adConfig = platform.adConfigSync();
        if (this._adConfig) {
            this._adConfig.start();
            this.schedule(this._refreshAdConfig, AD_CONFIG_CLOUD.refreshSeconds);
        }
        platform.syncLeaderboard();
        this._stopRankNetwork = platform.watchLeaderboardNetwork();
        game.on(Game.EVENT_HIDE, this._hideApp, this);
        game.on(Game.EVENT_SHOW, this._showApp, this);
        profiler.hideStats();

        this._onResize();

        this._paintPageBackdrop();
        this._paintBackdrop();
        platform.enableShareMenu();
        platform.onMemoryWarning(() => Logger.warn('Memory', '收到内存告警'));
        view.on('canvas-resize', this._onResize, this);
        this._stopWindowResize = platform.watchWindowResize(() => this.scheduleOnce(this._onResize, 0));

        exposeLocalMetrics();
        audio.init(this.node);
        audio.unlock();
        const muted = storage.getBool(StorageKey.Muted, false);
        audio.setMuted(muted);
        haptic.setEnabled(storage.getBool(StorageKey.Vibration, true));

        void this._boot();
    }

    private _syncCanvas(): void {
        const size = view.getVisibleSize();
        const transform = this.getComponent('cc.UITransform') as unknown as {
            setContentSize: (w: number, h: number) => void;
        } | null;
        if (transform) transform.setContentSize(Math.round(size.width), Math.round(size.height));
        this.node.setPosition(size.width / 2, size.height / 2, 0);
    }

    private _paintBackdrop(): void {
        const canvas = this.getComponent(Canvas);
        const camera = canvas ? canvas.cameraComponent : null;
        if (camera) camera.clearColor = THEME.bgEdge;
    }

    private _paintPageBackdrop(): void {
        if (!sys.isBrowser) return;
        const doc = (globalThis as { document?: Document }).document;
        if (!doc) return;
        const css = `rgb(${THEME.bgEdge.r}, ${THEME.bgEdge.g}, ${THEME.bgEdge.b})`;
        doc.title = '落块乐消消';
        doc.documentElement.style.backgroundColor = css;
        if (doc.body) doc.body.style.backgroundColor = css;
    }

    private async _boot(): Promise<void> {
        if (this._booted || this._booting || !this.isValid) return;
        this.unschedule(this._retryBoot);
        const root = this.uiRoot ?? this.node.getChildByName('UIRoot');
        const manager = root?.getComponent(UIManager);
        if (!manager) {
            Logger.error('GameEntry', '场景缺少 UIRoot 或 UIManager');
            return;
        }
        this._booting = true;
        try {
            const boot = manager.get<BootView>('boot') ?? await manager.open<BootView>('boot');
            if (!this.isValid) return;
            boot?.node.off(Node.EventType.TOUCH_END, this._retryBoot, this);
            if (!(await assets.loadBundle('candy-ui'))) throw new Error('candy-ui 加载失败');
            if (!this.isValid) return;
            await this._preloadHome(boot);
            if (!this.isValid) return;
            this._registerNavigator();
            if (!await this._openHome()) throw new Error('首页加载失败');
            this._booted = true;
        } catch (error) {
            if (!this.isValid) return;
            Logger.warn('GameEntry', '启动失败，等待重试', error);
            try {
                const boot = manager.get<BootView>('boot') ?? await manager.open<BootView>('boot');
                if (!this.isValid) return;
                boot?.setProgress(0, '加载失败，点此重试');
                boot?.node.once(Node.EventType.TOUCH_END, this._retryBoot, this);
            } catch (viewError) {
                Logger.warn('GameEntry', '加载失败', viewError);
            } finally {
                if (this.isValid) this.scheduleOnce(this._retryBoot, this._retryDelay);
                this._retryDelay = Math.min(30, this._retryDelay * 2);
            }
            return;
        } finally {
            this._booting = false;
        }
        metric("home_ready", { ms: Date.now() - this._bootAt });
        this.scheduleOnce(() => void audio.preload(), 0.4);
        // 本地预览直接进入样关，仍经过正式启动、结算与存档。
        if (sys.isBrowser && typeof location !== 'undefined' && typeof URLSearchParams === 'function' &&
            ['localhost', '127.0.0.1', '[::1]'].indexOf(location.hostname) >= 0) {
            const id = Number(new URLSearchParams(location.search).get('sample'));
            if ([1, 2, 3, 4, 5, 12].indexOf(id) >= 0) await this._startLevel(id);
        }
    }

    private async _preloadHome(boot: BootView | null): Promise<void> {
        const total = PRELOAD_FRAMES.length + CRITICAL_SFX.length + BOOT_PREFABS.length + 1;
        let finished = 0;
        const advance = () => { if (boot?.isValid) boot.setProgress(++finished / total); };

        await Promise.all([
            assets.preloadFrames(PRELOAD_FRAMES, advance),
            audio.preload(CRITICAL_SFX, advance),
        ]);
        if (!this.isValid) return;
        if (boot?.isValid) boot.setProgress(finished / total, '布置棋盘…');
        await assets.preloadPrefabs(BOOT_PREFABS, advance);

        const blockFrames = await Promise.all(ART.blocks.map((p) => assets.loadSpriteFrame(p)));
        this._frames = blockFrames;
    }

    private _registerNavigator(): void {
        setNavigator({
            toHome: () => void this._openHome(),
            toChapter: (chapter?: number) => void this._openChapter(chapter ?? this._lastChapter),
            toDaily: () => void this._openDaily(),
            startLevel: (id: number) => this._startLevel(id),
            startDaily: (day: number) => void this._startDaily(day),
            startEndless: () => void this._startEndless(),
            openSettings: back => void this._openSettings(back),
            openWeeklyLeaderboard: back => void this._openLeaderboard(back, true),
            openLeaderboard: back => void this._openLeaderboard(back),
        });
    }

    private _beginRoute(): number {
        return ++this._route;
    }

    private _hideApp(): void {
        this._hidden = true;
        this._adView?.nativeAd?.refresh();
    }

    private _refreshAdConfig(): void {
        if (!this._hidden) void this._adConfig?.refresh();
    }

    private _showApp(): void {
        this._hidden = false;
        storage.flushPending();
        platform.syncLeaderboard();
        void platform.syncWeekly();
        this._refreshAdConfig();
        this._onResize();
    }

    private _placeAd(screen: NativePage, view: UIView): void {
        if (this._adScreen === screen && this._adView === view && view.nativeAd) {
            view.nativeAd.refresh();
            return;
        }
        this._adView?.releaseNativeAd();
        this._adScreen = screen;
        this._adView = view;
        if (view.layer === 'panel') view.node.setScale(1, 1, 1);
        view.nativeAd = platform.ads.createNativePlacement(screen, bounds => this._nativePosition(screen, view, bounds), () => {
            if (view.layer === 'panel') view.node.setScale(1, 1, 1);
        });
        view.nativeAd.refresh();
    }

    private _nativePosition(screen: NativePage, view: UIView, { window, safe, size }: NativeLayout): { left: number; top: number } | null {
        const layout = this._layout;
        if (this._hidden || !layout || !view.node.activeInHierarchy) return null;
        const scale = Math.min(window.width / layout.width, window.height / layout.height);
        const center = this.node.worldPosition;
        const gap = 12 * scale;
        const bottom = safe.bottom - size.height;
        const left = (safe.left + safe.right - size.width) / 2;
        if (bottom < safe.top || left < safe.left) return null;
        // Use the node's own transform: animated children are not part of a button's touch target.
        const bounds = (node: Node) => {
            const ui = node.getComponent(UITransform)!;
            const x = window.width / 2 + (node.worldPosition.x - center.x) * scale;
            const y = window.height / 2 - (node.worldPosition.y - center.y) * scale;
            const w = ui.width * node.worldScale.x * scale;
            const h = ui.height * node.worldScale.y * scale;
            return { left: x - w * ui.anchorX, right: x + w * (1 - ui.anchorX),
                top: y - h * (1 - ui.anchorY), bottom: y + h * ui.anchorY };
        };
        const popup = UIManager.instance?.activePopup;
        if (popup) {
            if (!(popup instanceof DialogView) || !popup.isResult || !popup.card) return null;
            // Reserve the fully expanded card while its entrance animation is playing.
            const card = popup.card;
            const height = card.getComponent(UITransform)!.height * popup.node.worldScale.y * scale;
            const cardBottom = window.height / 2 - (card.worldPosition.y - center.y) * scale + height / 2;
            return bottom >= cardBottom + gap ? { left, top: bottom } : null;
        }
        if (view instanceof GameScreenView) {
            const drop = view.pad?.dropBtn?.node;
            const board = view.board?.frame?.node ?? view.boardHost;
            if (!drop || !board) return null;
            const btn = bounds(drop);
            const field = bounds(board);
            if (bottom >= Math.max(field.bottom, btn.bottom) + gap) return { left, top: bottom };
            metric('native_ad_layout', { screen, result: 'creative_does_not_fit', width: size.width, height: size.height });
            return null;
        }
        let control: Node | undefined;
        if (screen === 'home') {
            control = (view as HomeView).hintLabel?.node;
        } else if (screen === 'chapterMap') {
            const map = view as ChapterMapView;
            control = map.backBtn?.node;
        } else {
            control = (view as DailyPanelView).hintBtn?.node;
        }
        if (!control) return null;
        const mid = window.height / 2;
        const depth = (bounds(control).bottom - mid) / view.node.scale.y;
        if (!(depth > 0)) return null;
        const fit = Math.min(1, (bottom - gap - mid) / depth);
        if (fit < 0.78) { view.node.setScale(1, 1, 1); return null; }
        if (view.node.scale.y !== fit) view.node.setScale(fit, fit, 1);
        return { left, top: bottom };
    }

    private _coins(): number {
        return storage.getNumber(StorageKey.Coins, 0);
    }

    private _gameLayout(): LayoutInfo {
        const base = this._layout!;
        if (!this._hasGameAdSlot) return base;
        const reserve = Math.ceil(WECHAT_ADS.gameNativeHeight / this._windowScale);
        return LayoutAdapter.compute(base.width, base.height, base.safeTop, base.safeBottom + reserve, base.titleOffset);
    }

    private async _openHome(): Promise<boolean> {
        const route = this._beginRoute();
        const manager = UIManager.instance;
        if (!manager) return false;
        manager.closeLayer('popup');
        manager.closeLayer('scene');
        const view = await manager.open<HomeView>('home', {
            coins: this._coins(),
            best: Math.max(0, storage.endlessBest()),
            dailyDone: replayStore.dailyStatus(dateKey(new Date())).done,
        });
        if (!view || route !== this._route || !this.isValid) return false;
        view.bind({
            onEndless: () => nav.startEndless(),
            onLevels: () => nav.toChapter(),
            onDaily: () => { metric("daily_entry"); nav.toDaily(); },
            onSettings: () => nav.openSettings(),
            onLeaderboard: () => nav.openLeaderboard(),
            onWeekly: () => void this._openWeekly(),
        });
        this._placeAd('home', view);
        audio.playBgm('home', 500);
        return true;
    }

    private async _openChapter(chapter: number): Promise<void> {
        const route = this._beginRoute();
        const manager = UIManager.instance;
        manager?.closeLayer('popup');
        manager?.closeLayer('scene');
        const view = await manager?.open<ChapterMapView>('chapterMap', { ...storage.levelProgress(), chapter });
        if (route !== this._route) return;
        view?.bind({
            onBack: () => nav.toHome(),
            onSelectLevel: (id) => nav.startLevel(id),
            onChapter: id => { this._lastChapter = id; },
        });
        if (view) this._placeAd('chapterMap', view);
        void audio.playBgm('home');
    }

    private async _openDaily(): Promise<void> {
        const route = this._beginRoute();
        const manager = UIManager.instance;
        manager?.closeLayer('scene');
        const view = await manager?.open<DailyPanelView>('dailyPanel');
        if (route !== this._route) return;
        if (view) this._placeAd('dailyPanel', view);
        void audio.playBgm('home');
        view?.bind({
            onPlay: date => void this._startDaily(dayOfYearFromDate(dateFromKey(date) ?? new Date()), date),
            onHint: () => void manager?.toast('第一块落定前点灯泡，每天限一次。首次免费，以后每次 ' + TUNING.daily.hintsCost + ' 金币'),
            onBack: () => nav.toHome(),
        });
    }

    private async _openLeaderboard(back?: () => void, weekly = false): Promise<void> {
        const manager = UIManager.instance;
        const route = this._route;
        const onBack = () => {
            if (route !== this._route) return;
            manager?.close('leaderboard');
            back?.();
        };
        const view = await manager?.open<LeaderboardView>('leaderboard', { onBack, weekly });
        if (!view && route === this._route && !manager?.get('leaderboard')) onBack();
    }

    private async _openSettings(back?: () => void): Promise<void> {
        const manager = UIManager.instance;
        const route = this._route;
        const view = await manager?.open<SettingsView>('settings', { muted: audio.muted });
        if (route !== this._route) return;
        if (!view) { back?.(); return; }
        this._adView?.nativeAd?.refresh();
        view.bind({
            onToggleMute: () => {
                const next = !audio.muted;
                audio.setMuted(next);
                storage.set(StorageKey.Muted, next);
                return next;
            },
            onBack: () => {
                if (route !== this._route) return;
                manager?.close('settings');
                this._adView?.nativeAd?.refresh();
                back?.();
            },
        });
    }

    private async _openGameScreen(route: number): Promise<GameScreenView | null> {
        const manager = UIManager.instance;
        if (!manager) return null;
        manager.closeLayer('popup');
        manager.closeLayer('scene');
        const view = await manager.open<GameScreenView>('gameScreen');
        if (route !== this._route) return null;
        if (!view) {
            await this._openHome();
            if (this._route === route + 1) await manager.toast('棋盘加载失败，请重试');
            return null;
        }
        manager.close('home');
        return view;
    }

    /** 资源分包加载：失败给用户明确反馈（此前是未处理 rejection，界面无响应感）。 */
    private async _loadBundleSafe(bundle: string, route: number): Promise<boolean> {
        try {
            if (await assets.loadBundle(bundle)) return true;
        } catch (err) {
            if (route !== this._route) return false;
            Logger.error('GameEntry', `分包加载失败：${bundle}`, err);
        }
        if (route !== this._route) return false;
        const manager = UIManager.instance;
        await manager?.toast('资源加载失败，请重试');
        return false;
    }

    private async _startEndless(): Promise<void> {
        const route = this._beginRoute();
        if (!(await this._loadBundleSafe('ch1', route))) return;
        if (route !== this._route) return;
        const view = await this._openGameScreen(route);
        if (route !== this._route || !view || !this._layout) return;
        const controller = view.node.getComponent(GameController);
        if (!controller) {
            Logger.error('GameEntry', 'GameScreen 缺少 GameController');
            return;
        }
        controller.boot({
            view,
            layout: this._reserveGameAd(),
            frames: this._frames,
            ...this._runOptions(endlessConfig(Date.now())),
        });
        this._placeAd('endless', view);
    }

    private async _startLevel(id: number): Promise<void> {
        const route = this._beginRoute();
        const level = LEVELS.find((l) => l.id === id);
        if (!level) return;
        const chapter = CHAPTERS[level.chapter - 1];
        if (!(await this._loadBundleSafe(chapter.bundle, route))) return;
        if (route !== this._route) return;
        const view = await this._openGameScreen(route);
        if (route !== this._route || !view || !this._layout) return;
        const controller = view.node.getComponent(GameController);
        if (!controller) return;
        this._lastChapter = level.chapter;
        UIManager.instance?.close('chapterMap');
        controller.boot({
            view,
            layout: this._reserveGameAd(),
            frames: this._frames,
            ...this._runOptions(levelConfig(level)),
        });
        this._placeAd('level', view);
    }

    private async _startDaily(day: number, selectedDate?: string): Promise<void> {
        const now = new Date();
        const { month, day: dayOfMonth } = monthDayFromDayOfYear(day);
        const date = selectedDate ? dateFromKey(selectedDate) : dayOfYearFromDate(now) === day ? now :
            new Date(now.getFullYear(), month - 1, dayOfMonth);
        if (!date || dateKey(date) > dateKey(now) || dayOfYearFromDate(date) !== day) {
            void UIManager.instance?.toast('该日期尚未开放');
            return;
        }
        const route = this._beginRoute();
        const puzzle = puzzleForDay(day);
        if (!puzzle) {
            await UIManager.instance?.toast('题目加载失败，请重试');
            return;
        }
        if (!(await this._loadBundleSafe('daily', route))) return;
        if (route !== this._route) return;
        const view = await this._openGameScreen(route);
        if (route !== this._route || !view || !this._layout) return;
        const controller = view.node.getComponent(GameController);
        if (!controller) return;
        UIManager.instance?.close('dailyPanel');
        controller.boot({
            view,
            layout: this._reserveGameAd(),
            frames: this._frames,
            ...this._runOptions({ ...dailyConfig(puzzle, date.getFullYear()), dailyDate: dateKey(date) }),
        });
        this._placeAd('daily', view);
    }

    private async _openWeekly(): Promise<void> {
        const route = this._route;
        const manager = UIManager.instance;
        const dialog = await manager?.open<DialogView>('dialog');
        if (!dialog || route !== this._route) return;
        metric('weekly_entry', { challenge: WEEKLY.id });
        const open = weeklyWindow(Date.now());
        dialog.show({
            tag: '周挑战',
            title: open ? '特殊方块挑战' : Date.now() < WEEKLY.opens ? '本期尚未开放' : '本期已结束',
            subtitle: WEEKLY.ruleText + '\n固定 ' + WEEKLY.pieces + ' 块 · 本地最佳 ' + weeklyBest().best + ' 分',
            buttons: [
                { text: open ? '开始挑战' : '离线练习', onClick: () => void this._startWeekly() },
                { text: '返回', onClick: () => manager?.close('dialog') },
            ],
        });
    }

    private async _startWeekly(): Promise<void> {
        const route = this._beginRoute();
        if (!(await this._loadBundleSafe('ch1', route)) || route !== this._route) return;
        const view = await this._openGameScreen(route);
        if (!view || route !== this._route || !this._layout) return;
        const controller = view.node.getComponent(GameController);
        if (!controller) return;
        controller.boot({
            view, layout: this._reserveGameAd(), frames: this._frames, config: weeklyConfig(), best: weeklyBest().best,
        });
        this._placeAd('weekly', view);
    }

    private _runOptions(target: RunConfig): { config: RunConfig; best: number; firstClearTarget?: RunConfig } {
        const key = target.mode === 'daily' ? StorageKey.DailyBest : StorageKey.LevelBest;
        const best = target.mode === 'endless' ? Math.max(0, storage.endlessBest()) : storage.getNumber(key);
        const firstTime = !storage.getString(StorageKey.FirstClear) && !storage.getBool(StorageKey.TouchTutorialSeen);
        const current = platform.wechatGameVersion;
        const versionChanged = current && current.version !== storage.getString(StorageKey.FirstClearVersion[current.channel]);
        if (firstTime || versionChanged) {
            const config = { ...levelConfig(LEVELS[0]), firstClearPractice: true, firstClearVersion: current };
            return { config, best, firstClearTarget: target };
        }
        return { config: target, best };
    }

    private _reserveGameAd(): LayoutInfo {
        this._hasGameAdSlot = platform.ads.canPlaceGameNative;
        return this._gameLayout();
    }

    private _onResize(): void {
        const width = TUNING.ui.designWidth;
        const baseRatio = TUNING.ui.designHeight / width;
        const size = screen.windowSize;
        // The CSS canvas itself can already be letterboxed. Measure its window.
        const w = sys.isBrowser && typeof window !== 'undefined' ? window.innerWidth : size.width;
        const h = sys.isBrowser && typeof window !== 'undefined' ? window.innerHeight : size.height;
        const ratio = w > 0 && h > 0 ? h / w : baseRatio;
        const portrait = ratio < baseRatio - 0.005;
        const height = Math.round(width * Math.min(TUNING.ui.maxAspect, Math.max(baseRatio, ratio)));
        const insets = platform.getSafeInsets(width, height);
        const titleOffset = Math.max(0, insets.capsuleBottom - insets.top);
        const previous = this._layout;
        const resolutionChanged = portrait !== this._portraitCanvas || previous?.height !== height;
        const layoutChanged = resolutionChanged || previous?.safeTop !== insets.top ||
            previous?.safeBottom !== insets.bottom || previous?.titleOffset !== titleOffset || insets.windowScale !== this._windowScale;
        this._windowScale = insets.windowScale;
        this._portraitCanvas = portrait;
        if (layoutChanged) this._layout = LayoutAdapter.compute(width, height, insets.top, insets.bottom, titleOffset);
        if (resolutionChanged) view.setDesignResolutionSize(width, height, portrait ? GameEntry._portraitPolicy() : GameEntry._fillPolicy());
        this._syncCanvas();
        if (layoutChanged && this._layout) {
            UIManager.instance?.get<GameScreenView>('gameScreen')?.node.getComponent(GameController)?.relayout(this._gameLayout());
        }
        this._adView?.nativeAd?.refresh();
    }

    onDestroy(): void {
        view.off('canvas-resize', this._onResize, this);
        if (this._ownsAds) {
            this._adView?.releaseNativeAd();
            this._adView = null;
            this.unschedule(this._refreshAdConfig);
            this._adConfig?.stop();
            game.off(Game.EVENT_HIDE, this._hideApp, this);
            game.off(Game.EVENT_SHOW, this._showApp, this);
            this._stopRankNetwork?.();
            this._stopWindowResize?.();
            platform.ads.dispose();
        }
        UIView.host = null;
    }
}
