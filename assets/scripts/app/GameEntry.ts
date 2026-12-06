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
import { AD_CONFIG_CLOUD, type NativePage } from '../config/WechatAds';
import type { NativeLayout } from '../service/WechatAds';
import type { CloudAdConfig } from '../service/CloudAdConfig';
import { TUNING } from '../config/GameTuning';
import { THEME } from '../config/ThemeConfig';
import { LayoutAdapter, type LayoutInfo } from '../ui/LayoutAdapter';
import { assets } from '../service/AssetService';
import { audio, CRITICAL_SFX } from '../service/AudioService';
import { platform } from '../service/PlatformAdapter';
import { exposeLocalMetrics, metric } from '../service/LocalMetrics';
import { storage, StorageKey } from '../service/StorageService';
import { Logger } from '../utils/Logger';
import { UIManager } from '../ui/UIManager';
import { UIView } from '../ui/UIView';
import { GameScreenView } from '../view/GameScreenView';
import { BootView } from '../view/BootView';
import { LeaderboardView } from '../view/LeaderboardView';
import { HomeView } from '../view/HomeView';
import { ChapterMapView } from '../view/ChapterMapView';
import { DailyPanelView } from '../view/DailyPanelView';
import { SettingsView } from '../view/SettingsView';
import { GameController } from '../controller/GameController';
import { nav, setNavigator } from './Navigator';
import { endlessConfig, dailyConfig, levelConfig } from './GameMode';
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
    private readonly _bootAt = Date.now();
    private _frames: (SpriteFrame | null)[] = [];
    private _route = 0;
    private _adScreen: NativePage | 'otherGame' | 'dailyPanel' | null = null;
    private _gameAdInset = 0;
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
        if (this._booted) return;
        this._booted = true;
        const root = this.uiRoot ?? this.node.getChildByName('UIRoot');
        if (!root) {
            Logger.error('GameEntry', '场景缺少 UIRoot');
            return;
        }
        const manager = root.getComponent(UIManager);
        if (!manager) {
            Logger.error('GameEntry', 'UIRoot 缺少 UIManager');
            return;
        }

        exposeLocalMetrics();
        audio.init(this.node);
        audio.unlock();
        const muted = storage.getBool(StorageKey.Muted, false);
        audio.setMuted(muted);

        const boot = await manager.open<BootView>('boot');
        const total = PRELOAD_FRAMES.length + CRITICAL_SFX.length + BOOT_PREFABS.length + 1;
        let finished = 0;
        const advance = () => boot?.setProgress(++finished / total);

        await Promise.all([
            assets.preloadFrames(PRELOAD_FRAMES, advance),
            audio.preload(CRITICAL_SFX, advance),
        ]);
        boot?.setProgress(finished / total, '布置棋盘…');
        await assets.preloadPrefabs(BOOT_PREFABS, advance);

        const blockFrames = await Promise.all(ART.blocks.map((p) => assets.loadSpriteFrame(p)));
        this._frames = blockFrames;
        boot?.setProgress(1, '准备就绪');

        this._registerNavigator();
        await this._openHome();
        metric("home_ready", { ms: Date.now() - this._bootAt });
        this.scheduleOnce(() => void audio.preload(), 0.4);
        // 本地预览直接进入样关，仍经过正式启动、结算与存档。
        if (sys.isBrowser && typeof location !== 'undefined' && typeof URLSearchParams === 'function' &&
            ['localhost', '127.0.0.1', '[::1]'].indexOf(location.hostname) >= 0) {
            const id = Number(new URLSearchParams(location.search).get('sample'));
            if ([1, 2, 3, 4, 5, 12].indexOf(id) >= 0) await this._startLevel(id);
        }
    }

    private _registerNavigator(): void {
        setNavigator({
            toHome: () => void this._openHome(),
            toChapter: (chapter?: number) => void this._openChapter(chapter ?? this._lastChapter),
            toDaily: () => void this._openDaily(),
            startLevel: (id: number) => this._startLevel(id),
            startDaily: (day: number) => void this._startDaily(day),
            startEndless: () => void this._startEndless(),
            openSettings: () => void this._openSettings(),
            openLeaderboard: back => void this._openLeaderboard(back),
        });
    }

    private _beginRoute(): number {
        this._adScreen = null;
        this._gameAdInset = 0;
        platform.ads.placeNative(null, null);
        return ++this._route;
    }

    private _hideApp(): void {
        this._hidden = true;
    }

    private _refreshAdConfig(): void {
        if (!this._hidden) void this._adConfig?.refresh();
    }

    private _showApp(): void {
        this._hidden = false;
        platform.syncLeaderboard();
        this._refreshAdConfig();
        this._onResize();
    }

    private _placeAd(screen: typeof this._adScreen): void {
        this._adScreen = screen;
        const page = screen === 'otherGame' || screen === 'dailyPanel' ? null : screen;
        platform.ads.placeNative(page, screen ? bounds => this._nativePosition(bounds) : null);
    }

    private _nativePosition({ window, safe, size, previous }: NativeLayout): { left: number; top: number } | null {
        const layout = this._layout;
        const manager = UIManager.instance;
        if (this._hidden) return previous;
        if (!layout || !manager || !this._adScreen) return null;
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
        if (this._adScreen === 'endless' || this._adScreen === 'otherGame') {
            const game = manager.get<GameScreenView>('gameScreen');
            const drop = game?.pad?.dropBtn?.node;
            const board = game?.board?.frame?.node ?? game?.boardHost;
            if (!game || !drop || !board) return null;
            let btn = bounds(drop);
            const field = bounds(board);
            const preserve = this._adScreen === 'otherGame' && previous && previous.top >= field.bottom + gap &&
                (previous.right + gap <= btn.left || previous.left >= btn.right + gap || previous.top >= btn.bottom + gap) &&
                previous.left >= safe.left && previous.right <= safe.right &&
                previous.top >= safe.top && previous.bottom <= safe.bottom;
            if (preserve) return previous;
            const sideLeft = Math.max(safe.left, (window.width - layout.width * scale) / 2) + gap;
            const sideRight = Math.min(safe.right, btn.left - gap);
            // When a creative shrinks, test the original board geometry before removing its extra inset.
            const baseEdge = this._gameAdInset
                ? window.height / 2 - (layout.boardCenterY - layout.boardH / 2 - 12) * scale : field.bottom;
            const top = Math.max(baseEdge + gap, safe.top);
            if (size.width <= sideRight - sideLeft && size.height <= safe.bottom - top) {
                if (this._gameAdInset) {
                    this._gameAdInset = 0;
                    game.node.getComponent(GameController)?.relayout(layout);
                    btn = bounds(drop);
                }
                return { left: (sideLeft + sideRight - size.width) / 2,
                    top: Math.max(top, Math.min(bottom, (btn.top + btn.bottom - size.height) / 2)) };
            }
            // A fixed-width creative can exceed the entire left slot. Reserve a separate strip below the pad.
            const inset = Math.ceil((size.height + gap) / scale);
            if (inset !== this._gameAdInset) {
                this._gameAdInset = inset;
                game.node.getComponent(GameController)?.relayout(this._gameLayout());
            }
            return { left, top: bottom };
        }
        const panel = manager.get<HomeView | ChapterMapView | DailyPanelView>(this._adScreen);
        if (!panel) return null;
        let control: Node | undefined;
        if (this._adScreen === 'home') {
            control = (panel as HomeView).hintLabel?.node;
            control?.setPosition(0, -448, 0);
        } else if (this._adScreen === 'chapterMap') {
            const map = panel as ChapterMapView;
            const back = map.backBtn?.node;
            back?.setPosition(back.position.x, 578, 0);
            control = map.levelGrid;
        } else {
            control = (panel as DailyPanelView).backBtn?.node;
        }
        if (!control) return null;
        const retain = this._adScreen === 'dailyPanel' && previous;
        const top = retain ? Math.min(bottom, Math.max(safe.top, previous.top)) : bottom;
        const x = retain ? Math.min(safe.right - size.width, Math.max(safe.left, previous.left)) : left;
        const mid = window.height / 2;
        const depth = (bounds(control).bottom - mid) / panel.node.scale.y;
        if (!(depth > 0)) return null;
        const fit = Math.min(1, (top - gap - mid) / depth);
        if (fit <= 0) return null;
        if (panel.node.scale.y !== fit) panel.node.setScale(fit, fit, 1);
        return { left: x, top };
    }

    private _gameLayout(): LayoutInfo {
        const l = this._layout!;
        return this._gameAdInset
            ? LayoutAdapter.compute(l.width, l.height, l.safeTop, l.safeBottom + this._gameAdInset, l.titleOffset)
            : l;
    }

    private _coins(): number {
        return storage.getNumber(StorageKey.Coins, 0);
    }

    private async _openHome(): Promise<void> {
        const route = this._beginRoute();
        const manager = UIManager.instance;
        if (!manager) return;
        manager.closeLayer('popup');
        manager.closeLayer('scene');
        const view = await manager.open<HomeView>('home', {
            coins: this._coins(),
            best: storage.getNumber(StorageKey.BestScore, 0),
        });
        if (route !== this._route) return;
        view?.bind({
            onEndless: () => nav.startEndless(),
            onLevels: () => nav.toChapter(),
            onDaily: () => nav.toDaily(),
            onSettings: () => nav.openSettings(),
            onLeaderboard: () => nav.openLeaderboard(),
        });
        this._placeAd('home');
        audio.playBgm('home', 500);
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
        this._placeAd('chapterMap');
    }

    private async _openDaily(): Promise<void> {
        const route = this._beginRoute();
        const manager = UIManager.instance;
        manager?.closeLayer('scene');
        const view = await manager?.open<DailyPanelView>('dailyPanel');
        if (route !== this._route) return;
        this._placeAd('dailyPanel');
        view?.bind({
            onPlay: (day, year) => void this._startDaily(day, year),
            onHint: () => void manager?.toast('开始挑战后，点棋盘右侧的灯泡查看提示'),
            onBack: () => nav.toHome(),
        });
    }

    private async _openLeaderboard(back?: () => void): Promise<void> {
        const manager = UIManager.instance;
        const route = this._route;
        const onBack = () => {
            if (route !== this._route) return;
            manager?.close('leaderboard');
            back?.();
        };
        const view = await manager?.open<LeaderboardView>('leaderboard', { onBack });
        if (!view && route === this._route && !manager?.get('leaderboard')) onBack();
    }

    private async _openSettings(): Promise<void> {
        const manager = UIManager.instance;
        const route = this._route;
        const view = await manager?.open<SettingsView>('settings', { muted: audio.muted });
        if (route !== this._route || !view) return;
        view.bind({
            onToggleMute: () => {
                const next = !audio.muted;
                audio.setMuted(next);
                storage.set(StorageKey.Muted, next);
                return next;
            },
            onBack: () => {
                manager?.close('settings');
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
        this._placeAd(manager?.get('chapterMap') ? 'chapterMap' : manager?.get('home') ? 'home' : null);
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
            layout: this._layout,
            frames: this._frames,
            config: endlessConfig(Date.now()),
            best: storage.getNumber(StorageKey.BestScore, 0),
        });
        this._placeAd('endless');
        audio.playBgm('ch1', 400);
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
            layout: this._layout,
            frames: this._frames,
            config: levelConfig(level),
            best: storage.getNumber(StorageKey.BestScore, 0),
        });
        this._placeAd('otherGame');
        audio.playBgm(chapter.bgm, 400);
    }

    private async _startDaily(day: number, puzzleYear = new Date().getFullYear()): Promise<void> {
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
            layout: this._layout,
            frames: this._frames,
            config: dailyConfig(puzzle, puzzleYear),
            best: storage.getNumber(StorageKey.BestScore, 0),
        });
        this._placeAd('otherGame');
        audio.playBgm('home', 400);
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
            previous?.safeBottom !== insets.bottom || previous?.titleOffset !== titleOffset;
        this._portraitCanvas = portrait;
        if (layoutChanged) this._layout = LayoutAdapter.compute(width, height, insets.top, insets.bottom, titleOffset);
        if (resolutionChanged) view.setDesignResolutionSize(width, height, portrait ? GameEntry._portraitPolicy() : GameEntry._fillPolicy());
        this._syncCanvas();
        if (layoutChanged && this._layout) {
            UIManager.instance?.get<GameScreenView>('gameScreen')?.node.getComponent(GameController)?.relayout(this._gameLayout());
        }
        platform.ads.refreshNative();
    }

    onDestroy(): void {
        view.off('canvas-resize', this._onResize, this);
        if (this._ownsAds) {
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
