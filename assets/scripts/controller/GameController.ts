/**
 * 主控制器：唯一能修改模型的地方。
 * 只做生命周期与编排；结算表现、输入、糖爆、界面分别交给 Presenter / BoardInput / SugarBurst / Prefab 视图。
 */
import {
    _decorator,
    Component,
    EventKeyboard,
    Input,
    KeyCode,
    Node,
    SpriteFrame,
    Vec3,
    instantiate,
    isValid,
    input,
    game,
    Game,
} from 'cc';
import { CHAPTERS, LEVELS, levelById } from '../config/LevelTable';
import { TUNING } from '../config/GameTuning';
import { drawStage, progressStage } from '../core/ProgressivePieces';
import { endlessRiseEvents, endlessRisePreview } from '../core/EndlessPressure';
import { rotateCellsClockwise } from '../config/PieceShapeTable';
import { THEME } from '../config/ThemeConfig';
import { ART } from '../config/AssetKeys';
import { HighlightView } from '../view/HighlightView';
import { BoardModel } from '../core/BoardModel';
import { settleFragments } from '../core/GravityResolver';
import { PieceModel } from '../core/PieceModel';
import { legalPose, dropYForPose } from '../core/CollisionService';
import { tryRotate } from '../core/Rotator';
import { ScoreService } from '../core/ScoreService';
import { LevelService } from '../core/LevelService';
import type { PieceSource } from '../core/PieceSource';
import type { LayoutInfo } from '../ui/LayoutAdapter';
import { GameScreenView } from '../view/GameScreenView';
import { platform } from '../service/PlatformAdapter';
import { WECHAT_ADS } from '../config/WechatAds';
import { DialogView, type DialogOptions } from '../view/DialogView';
import { UIManager } from '../ui/UIManager';
import { BurstPool } from '../fx/BurstPool';
import { audio } from '../service/AudioService';
import { haptic } from '../service/HapticService';
import { storage, StorageKey } from '../service/StorageService';
import { assets } from '../service/AssetService';
import { Logger } from '../utils/Logger';
import { lastLockCell, writePiece } from '../core/Simulator';
import { FogVision } from '../core/FogVision';
import type { ShadowState } from '../core/ShadowTrack';
import { ColorPickerView } from '../view/ColorPickerView';
import { GameFSM } from '../app/GameFSM';
import { RunContext } from '../app/RunContext';
import { endlessConfig, starsFor, type RunConfig } from '../app/GameMode';
import { nav } from '../app/Navigator';
import { RunBootstrapper } from './RunBootstrapper';
import { WEEKLY, weeklyWindow, type WeeklyAction } from '../core/WeeklyChallenge';
import { recordWeekly } from '../service/WeeklyResults';
import { metric } from '../service/LocalMetrics';
import { dateKey } from '../core/DailyPuzzle';
import { TouchTutorial } from '../view/TouchTutorial';
import { BoardInput } from './BoardInput';
import { ResolvePresenter } from './ResolvePresenter';
import { SugarBurst } from './SugarBurst';
import { captureUndo, type UndoSnapshot } from './UndoSnapshot';
import { replayStore } from '../service/ReplayStore';
import { MutationIntroView } from '../view/MutationIntroView';

const { ccclass } = _decorator;

export interface GameBootOptions {
    view: GameScreenView;
    layout: LayoutInfo;
    frames: (SpriteFrame | null)[];
    config: RunConfig;
    best: number;
    firstClearTarget?: RunConfig;
}

@ccclass('GameController')
export class GameController extends Component {
    private _layout!: LayoutInfo;
    private _frames: (SpriteFrame | null)[] = [];
    private _view!: GameScreenView;
    private _config!: RunConfig;
    private _best = 0;
    private _firstClearTarget?: RunConfig;
    private _practiceMs = 0;
    private _pool!: BurstPool;
    private _presenter!: ResolvePresenter;
    private _sugarBurst!: SugarBurst;
    private _input: BoardInput | null = null;

    private _tutorial: TouchTutorial | null = null;
    private _tutorialRequested = false;

    private _fsm = new GameFSM();
    private _model!: BoardModel;
    private _score = new ScoreService();
    private _level = new LevelService();
    private _run: RunContext | null = null;
    private _source!: PieceSource;
    private _piece: PieceModel | null = null;
    private _nextPiece: PieceModel | null = null;
    private _dropAcc = 0;
    private _interval: number = TUNING.speed.startMs;
    private _pauseRequested = false;
    private _appHidden = false;
    private _resumeRevive: (() => void) | null = null;
    private _backgroundRequest = 0;
    private _elapsed = 0;
    private _lastSample = 0;
    private _locking = false;
    private _mirrorColor = 0;
    private _lastMoveSoundAt = 0;
    private _undoSnapshot: UndoSnapshot | null = null;
    private _undoUsed = 0;
    private _undoRun: ReturnType<GameController['_captureRun']> | null = null;
    private _highlightNodes: Node[] = [];


    boot(opts: GameBootOptions): void {
        this._layout = opts.layout;
        this._frames = opts.frames;
        this._view = opts.view;
        this._config = opts.config;
        this._best = opts.best;
        this._firstClearTarget = opts.firstClearTarget;
        this._practiceMs = 0;

        this._model = new BoardModel(TUNING.board.cols, TUNING.board.rows);
        this._pool = new BurstPool(this._view.fxLayer ?? this._view.node);
        void this._pool.preload();

        this._view.board?.init(this._frames);
        this._view.piece?.init(this._frames);
        this.relayout(this._layout);
        this._setBackground();

        this._tutorial?.destroy();
        this._tutorial = new TouchTutorial(this._view, () => this._finishTutorial());
        this._view.hud?.bind(() => this.requestPause(), () => this.requestRestart(), () => this.requestTutorial(), () => this.requestSettings());
        this._view.pad?.bind(() => {
            if (this._fsm.state === 'tutorial') this._tutorial?.dropPracticePiece();
            else this.hardDrop();
        });
        this._view.sugarRail?.bind(() => void this.tryBurst(), () => this.undo(), () => void this.tryHint());
        this._view.sugarRail?.setHintVisible(!!this._config.hint);

        this._input?.destroy();
        this._input = new BoardInput(this._view.node, () => this._view.board!.cell, {
            canInput: () => this._fsm.canAcceptInput(),
            gravityDir: () => this._run?.mutation?.dir ?? 1,
            onMove: (dx, dy) => this.tryMove(dx, dy),
            onRotate: () => this.rotate(),
        });
        input.off(Input.EventType.KEY_DOWN, this._onKeyDown, this);
        game.off(Game.EVENT_HIDE, this._onAppHide, this);
        game.off(Game.EVENT_SHOW, this._onAppShow, this);
        input.on(Input.EventType.KEY_DOWN, this._onKeyDown, this);
        game.on(Game.EVENT_HIDE, this._onAppHide, this);
        game.on(Game.EVENT_SHOW, this._onAppShow, this);
        void this.startRun(this._config);
    }

    relayout(layout: LayoutInfo): void {
        this._layout = layout;
        if (!this._view || !this._model) return;
        this._view.board?.layout(this._model.cols, this._model.rows, layout.cell);
        this._view.piece?.layout(layout.cell, layout.boardW, layout.boardH);
        this._view.applyLayout(this._config.basicRules ? { ...layout, boardCenterX: 0 } : layout);
        if (this._tutorial?.root.active) this._tutorial.layout(layout);
        if (this._run) {
            void this._view.board?.rebuild(this._model, 0, this._fogOpts());
            if (!this._tutorial?.root.active) this.syncPiece();
        }
    }

    private _setBackground(): void {
        const request = ++this._backgroundRequest;
        const view = this._view;
        const chapter = CHAPTERS[(levelById(this._config.levelId ?? 1)?.chapter ?? 1) - 1];
        const bundle = this._config.mode === 'daily' ? 'daily' : chapter.bundle;
        const path = this._config.mode === 'daily' ? 'bg_daily' : chapter.background;
        const isCurrent = () => request === this._backgroundRequest && view === this._view &&
            isValid(this, true) && isValid(view, true);
        const apply = (sf: SpriteFrame | null) => {
            if (sf && isCurrent() && view.bg && isValid(view.bg, true)) view.bg.spriteFrame = sf;
        };
        const pavilion = ART.arenaBackground;
        void assets.loadSpriteFrameFromBundle(pavilion.bundle, pavilion.path).then((sf) => {
            if (!isCurrent()) return;
            if (sf) apply(sf);
            else void assets.loadSpriteFrameFromBundle(bundle, path).then(apply);
        });
    }

    async startRun(config: RunConfig = this._config): Promise<void> {
        if (this._run) this._run.cancel();
        this._resumeRevive = null;
        this._tutorial?.close();
        this._tutorialRequested = false;
        this._fsm.force('ready');
        this._input?.cancel();
        this._clearHints();
        this._pauseRequested = false;
        const previous = this._config;
        this._config = config;
        const target = (config.firstClearPractice ? this._firstClearTarget : undefined) ?? config;
        const music = target.mode === 'level' ? CHAPTERS[(levelById(target.levelId ?? 1)?.chapter ?? 1) - 1].bgm
            : target.mode === 'weekly' ? 'endless' : target.mode;
        void audio.playBgm(music);
        if (previous && previous !== config && this._layout) {
            this._view.applyLayout?.(config.basicRules ? { ...this._layout, boardCenterX: 0 } : this._layout);
            if (this._view.bg) this._setBackground();
        }
        if (!config.firstClearPractice) {
            platform.ads.prepare('interstitial');
            if (config.mode === 'endless') platform.ads.prepare('revive');
            else if (config.mode === 'level' || config.mode === 'daily') platform.ads.prepare('bonus');
        }
        this._locking = false;
        const boot = RunBootstrapper.create(config);
        const run = this._run = boot.run;
        if (config.dailyDate) run.dailyStreakEligible = replayStore.beginDailyDate(config.dailyDate, run.startedAt);
        if (config.shadow) {
            const saved = storage.getJson<ShadowState | null>(StorageKey.Shadow, null);
            if (saved && Array.isArray(saved.samples) && Number.isFinite(saved.bestScore)) {
                run.shadow.load(saved);
                run.shadowBest = saved.bestScore;
            }
        }
        this._model = boot.model;
        this._source = boot.source;

        this._score.reset();
        this._level.reset();
        this._dropAcc = 0;
        this._elapsed = 0;
        this._lastSample = 0;
        this._undoSnapshot = null;
        this._undoUsed = 0;
        this._undoRun = null;
        this._piece = null;
        this._nextPiece = null;

        this._presenter = new ResolvePresenter(this._view, this._model, this._score, this._level, this._pool);
        this._sugarBurst = new SugarBurst(this._view, this._model, this._score, this._presenter, this._pool);

        this._pool?.clear();
        this._view.clearScoreStars();
        this._view.board?.clearAll();
        this._view.piece?.setVisible(false);
        this._view.floats?.clear();
        this._view.banner?.clear();
        this._view.hud?.setScore(0);
        this._view.hud?.setLevel(1);
        this._view.hud?.setProgress(0);
        this._renderBest();
        this._setTitle(run);
        this._view.hud?.setBasicLayout(!!config.basicRules);
        this._view.sugarRail?.setSugarVisible(config.sugar, !!config.hint);
        this._view.sugarRail?.setHintPrice(this._hintPrice(run).cost);
        this._view.hud?.showRunGoal(run);
        this._view.hud?.setPractice(!!config.firstClearPractice, () => this._finishFirstClear(false));
        this._view.pad?.setEnabled(false);
        this._view.sugarRail?.setUndoEnabled(false);
        if (this._view.shadowBar) this._view.shadowBar.node.active = config.shadow;
        this._view.sugarRail?.setValue(0);
        this._view.sugarRail?.setTalentCount(0);
        this._view.shadowBar?.reset();

        const mutation = this._run.mutation;
        this._view.hud?.setMutationVisible(!!mutation);
        if (mutation) {
            this._fsm.force('mutationIntro');
            this._view.mutationBadge?.setMutation(mutation.def.id, mutation.params.every, 0);
            const intro = await UIManager.instance?.open<MutationIntroView>('mutationIntro');
            if (run.cancelled) return;
            if (intro) {
                audio.play(`mutation_${mutation.def.id}` as never);
                await intro.play(mutation.def.id, mutation.tier);
                if (run.cancelled) return;
                UIManager.instance?.close('mutationIntro');
            }
        }

        await this._view.board?.rebuild(this._model, 0, this._fogOpts());
        if (run.cancelled) return;
        audio.play('start');
        this._nextTurn();
        metric(config.firstClearPractice ? 'first_clear_ready' : 'round_ready', { mode: this._firstClearTarget?.mode ?? config.mode, run: run.runId, date: config.dailyDate ?? '' });
    }

    private _nextTurn(retryPiece?: PieceModel): void {
        this._fsm.force('playing');
        this._view.pad?.setEnabled(true);
        this._locking = false;
        this._dropAcc = 0;
        this.spawnNext(retryPiece);
        if (this._pauseRequested || this._appHidden) this.requestPause();
        else if (this._tutorialRequested) this.requestTutorial();
    }

    requestTutorial(): void {
        if (this._fsm.state === 'resolving') {
            this._tutorialRequested = true;
            return;
        }
        if (!this._tutorial || !this._piece || !this._fsm.canAcceptInput()) return;
        this._tutorialRequested = false;
        this._fsm.transition('tutorial');
        this._input?.cancel();
        this._tutorial.open();
        this._tutorial.layout(this._layout);
    }

    private _finishTutorial(): void {
        if (this._fsm.state !== 'tutorial') return;
        this._tutorial?.close();
        storage.set(StorageKey.TouchTutorialSeen, true);
        this._view.pad?.setEnabled(true);
        this._fsm.transition('playing');
    }

    private _clearHints(): void {
        for (const node of this._highlightNodes) if (node.isValid) node.destroy();
        this._highlightNodes = [];
    }

    private spawnNext(retryPiece?: PieceModel): void {
        const run = this._run;
        if (!run || run.cancelled) return;
        const stage = progressStage(run.config, this._score.score, run.lockCount, run.goal?.ratio ?? 0);
        const context = run.config.mode === 'endless' && !run.mutation
            ? { board: this._model, minGroupSize: run.config.minGroupSize } : undefined;
        const draw = () => this._source.next(run.config.threshold
            ? drawStage(run.config.threshold, this._score.score, run.lockCount, stage) : -1, run.lockCount, context);
        const piece = retryPiece ?? this._nextPiece ?? draw();
        if (!retryPiece) {
            this._nextPiece = null;
            this._interval = this._level.dropIntervalMs * run.mods.dropIntervalMul;
        }
        if (!piece) {
            this._fail('步数用尽');
            return;
        }
        const dir = run.mutation?.dir ?? 1;
        // 出牌源已为无尽/关卡居中，并保留残局指定的初始列。
        piece.y = dir === 1 ? 0 : this._model.rows - 1;
        this._piece = piece;
        if (!retryPiece) run.pieces++;

        const valid = () => legalPose(this._model, piece.cells, piece.x, piece.y, run.mutation);
        if (!valid() && run.shieldsUsed < run.mods.shieldCharges) {
            this._useShield(run, dir);
            run.recorder?.recordFrame(this._model, this._score.score);
            void this._view.board?.rebuild(this._model, 0, this._fogOpts(piece.color));
            if (run.goal?.done) {
                void this._complete(run);
                return;
            }
        }
        if (!valid()) {
            this._piece = null;
            this._view.piece?.setVisible(false);
            this._fail('堆到顶了', true, piece);
            return;
        }
        if (!this._nextPiece && this._source.remaining > 0) this._nextPiece = draw();
        this._mirrorColor = run.mutation?.params.independentColor ? run.rng.int(run.config.colorCount) : piece.color;
        if (run.mutation?.fogRows) this._view.board?.setFog(this._model, this._fogOpts(piece.color));
        this._view.hud?.setNext(this._nextPiece, this._frames);
        this.syncPiece();
    }

    private _useShield(run: RunContext, dir: 1 | -1): void {
        run.shieldsUsed++;
        const edge = dir === 1 ? this._model.rows - 1 : 0;
        const rows = [edge, edge - dir];
        for (const row of rows) {
            for (let col = 0; col < this._model.cols; col++) {
                const block = this._model.get(row, col);
                if (block) run.recordCleared([block]);
            }
        }
        this._model.clearRows(rows, dir);
        this._refreshProgress(run);
        this._view.banner?.show('护盾生效', 'level');
        audio.play('shield', 0.65);
    }

    private syncPiece(slide = false): void {
        const piece = this._piece;
        const run = this._run;
        if (!piece || !run) {
            this._view.piece?.setVisible(false);
            return;
        }
        const dir = run.mutation?.dir ?? 1;
        const ghostY = dropYForPose(this._model, piece.cells, piece.x, piece.y, run.mutation);
        let mirrorX: number | null = null;
        if (run.mutation && run.mutation.mirrors > 0) {
            mirrorX = run.mutation.mirrorOf(piece.cells, piece.x, this._model.cols).x;
        }
        const mirrorColor = run.mutation?.params.independentColor ? this._mirrorColor : undefined;
        this._view.piece?.sync(piece, ghostY, dir, mirrorX, mirrorColor, slide);
    }

    private _recordWeeklyAction(run: RunContext, action: WeeklyAction): void {
        if (run.config.mode === 'weekly' && run.weeklyActions.length <= WEEKLY.maxActions) run.weeklyActions += action;
    }

    private tryMove(dx: number, dy: number): boolean {
        const piece = this._piece;
        const run = this._run;
        if (!piece || !run || !this._fsm.canAcceptInput()) return false;
        if (!legalPose(this._model, piece.cells, piece.x + dx, piece.y + dy, run.mutation)) return false;
        piece.x += dx;
        piece.y += dy;
        this._recordWeeklyAction(run, dx < 0 ? 'L' : dx > 0 ? 'R' : 'D');
        this.syncPiece(dx === 0 && dy !== 0);
        const now = Date.now();
        if (now - this._lastMoveSoundAt > 55) {
            this._lastMoveSoundAt = now;
            audio.play('move', 0.5);
        }
        return true;
    }

    rotate(): void {
        const piece = this._piece;
        const run = this._run;
        if (!piece || !run || !this._fsm.canAcceptInput()) return;
        if (tryRotate(piece, this._model, run.mutation?.dir ?? 1, (cells, x, y) => legalPose(this._model, cells, x, y, run.mutation))) {
            this.syncPiece();
            this._recordWeeklyAction(run, 'T');
            this._view.piece?.playRotate();
            audio.play('rotate');
        }
    }

    hardDrop(): void {
        const piece = this._piece;
        const run = this._run;
        if (!piece || !run || !this._fsm.canAcceptInput()) return;
        const targetY = dropYForPose(this._model, piece.cells, piece.x, piece.y, run.mutation);
        const inputY = piece.y;
        const fell = targetY !== piece.y;
        if (fell) {
            this._view.board?.showDropTrail(piece, targetY);
            piece.y = targetY;
            this.syncPiece();
        }
        void this.lock(fell, inputY);
    }

    update(dt: number): void {
        if (this._fsm.state === 'tutorial') {
            if (!this._appHidden) this._tutorial?.update(Math.min(dt * 1000, TUNING.input.frameClampMs));
            return;
        }
        if (!this._fsm.canAcceptInput() || !this._piece) return;
        const run = this._run;
        if (!run) return;
        const clamped = Math.min(dt * 1000, TUNING.input.frameClampMs);
        if (run.config.firstClearPractice) {
            this._practiceMs += clamped;
            if (!this._input?.softDropping) return;
        }
        this._dropAcc += clamped;
        this._elapsed += clamped;
        const interval = this._input?.softDropping ? Math.min(this._interval, TUNING.input.softDropMs) : this._interval;
        if (this._dropAcc >= interval) {
            this._dropAcc = 0;
            this.stepDown();
        }
        this._tickShadow();
    }

    private _tickShadow(): void {
        const run = this._run;
        if (!run || !run.config.shadow) return;
        if (this._elapsed - this._lastSample < TUNING.shadow.sampleMs) return;
        this._lastSample = this._elapsed;
        run.shadow.sample(this._elapsed, this._score.score);
        if (run.shadow.feed(this._elapsed, this._score.score)) {
            this._view.banner?.show('反超影子！', 'level');
            this._view.shadowBar?.pulse();
            audio.play('shadow_overtake');
            haptic.light();
        }
        const total = Math.max(1, run.shadowBest, this._score.score);
        this._view.shadowBar?.setProgress(this._score.score / total, run.shadow.at(this._elapsed) / total);
    }

    private stepDown(): void {
        const piece = this._piece;
        const run = this._run;
        if (!piece || !run) return;
        const dir = run.mutation?.dir ?? 1;
        if (legalPose(this._model, piece.cells, piece.x, piece.y + dir, run.mutation)) {
            piece.y += dir;
            this._recordWeeklyAction(run, 'D');
            this.syncPiece(true);
        } else {
            void this.lock();
        }
    }

    private async lock(hardDropped = false, inputY = this._piece?.y): Promise<void> {
        const run = this._run;
        const piece = this._piece;
        if (!run || !piece || this._fsm.state !== 'playing' || this._locking) return;
        this._locking = true;
        this._recordWeeklyAction(run, '!');
        const dir = run.mutation?.dir ?? 1;
        this._clearHints();
        this._view.sugarRail?.setHintVisible(false);
        if (run.mods.undoCharges > this._undoUsed) {
            this._undoRun = this._captureRun(run, piece);
            this._undoRun.piece.y = inputY ?? piece.y;
            this._undoSnapshot = captureUndo(this._model, this._score, this._level, run);
        }
        this._input?.cancel();
        this._view.pad?.setEnabled(false);
        this._fsm.transition('resolving');
        this._piece = null;
        this._view.piece?.setVisible(false);
        this._dropAcc = 0;
        const outside = () => piece.cells.some(c => !this._model.inBounds(piece.y + dir * c.r, piece.x + c.c));
        if (outside() && run.shieldsUsed < run.mods.shieldCharges) {
            this._useShield(run, dir);
            piece.y = dropYForPose(this._model, piece.cells, piece.x, piece.y, run.mutation);
        }
        if (outside()) {
            if (run.goal?.done) await this._complete(run);
            else this._fail(dir === 1 ? '堆到顶了' : '触顶了', true, piece);
            return;
        }
        run.lockCount++;
        if (run.config.mode === 'endless' && [16, 30, 60].indexOf(run.lockCount) >= 0) {
            const first = this._model.grid.findIndex(row => row.some(Boolean));
            metric('endless_landmark', { run: run.runId, locks: run.lockCount,
                height: first < 0 ? 0 : this._model.rows - first, revived: run.adRevives > 0 });
        }
        run.recorder?.recordLock({ shape: piece.shapeIndex, color: piece.color, cells: piece.shapeIndex === -1 ? piece.cells.map(p => ({ ...p, color: p.color! })) : undefined,
            rotation: piece.rotation, x: piece.x, y: piece.y });

        writePiece(this._model, piece.cells, piece.x, piece.y, piece.color, piece.pid, dir);
        if (run.mutation && run.mutation.mirrors > 0) {
            const mirrored = run.mutation.mirrorOf(piece.cells, piece.x, this._model.cols);
            for (const cell of mirrored.cells) {
                const r = dir === 1 ? piece.y + cell.r : piece.y - cell.r;
                if (r < 0 || r >= this._model.rows) continue;
                if (!this._model.get(r, mirrored.x + cell.c)) {
                    this._model.set(r, mirrored.x + cell.c, { type: run.mutation.params.independentColor ? this._mirrorColor : cell.color ?? piece.color, pid: -2 * piece.pid - 1 });
                }
            }
        }

        audio.play(hardDropped ? 'hard_drop' : 'lock', 0.7);
        try {
            await this._view.board?.rebuild(this._model, 0, {
                ...this._fogOpts(piece.color), landing: { pid: piece.pid, dir, hardDropped },
            });
            if (run.cancelled) return;
            await this._settle(run, piece);
            if (!run.cancelled && !this._fsm.isOver) this._nextTurn();
        } catch (err) {
            if (run.cancelled) return;
            Logger.error('GameController', '结算异常', err);
            this._fail('结算中断，请重试');
        }
    }

    private _setTitle(run: RunContext): void {
        const cfg = run.config;
        let title = cfg.title;
        if (cfg.firstClearPractice) title = '首消练习 · 对准落点后直落';
        else if (cfg.mode === 'level') {
            const detail = cfg.levelId === 1 && !run.lockCount ? '对准落点后直落' : cfg.title;
            title = '第 ' + cfg.levelId + ' 关 · ' + detail;
        }
        this._view.hud?.setTitle(title);
    }

    private _refreshProgress(run: RunContext): void {
        if (run.config.basicRules && run.config.levelId === 1) this._setTitle(run);
        run.goal?.syncScore(this._score.score);
        const preview = run.config.mode === 'endless' && !run.mutation
            ? endlessRisePreview(run.config.seed, this._model.cols, run.lockCount, run.revivedAtLock) : null;
        this._view.board?.showRiseGaps?.(preview?.gaps ?? []);
        if (preview) {
            this._view.hud?.setGoal(true, '再落 ' + preview.remaining + ' 块升行',
                '缺口列 ' + preview.gaps.map(col => col + 1).join('、'));
        } else this._view.hud?.showRunGoal(run);
        this._view.hud?.setScore(this._score.score);
        this._view.hud?.setProgress(this._level.progress(this._score.score));
        this._view.sugarRail?.setValue(run.sugar.value);
        this._view.sugarRail?.setUndoEnabled(!!this._undoSnapshot, Math.max(0, run.mods.undoCharges - this._undoUsed));
    }

    private async _settle(run: RunContext, piece: PieceModel): Promise<void> {
        const mutation = run.mutation;
        const wasFull = run.sugar.full;
        const anchor = lastLockCell(piece.cells, piece.x, piece.y, mutation?.dir ?? 1);
        this._presenter.prepare(run.config.specials, anchor, piece.color);
        const first = await this._presenter.run(run);
        run.token.throwIfCancelled();
        if (run.config.firstClearPractice) {
            if (first.removedCells > 0) this._finishFirstClear(true);
            else {
                this._view.banner?.show('试试按原落点直落', 'level');
                await this.startRun(run.config);
            }
            return;
        }
        let removed = first.removedCells;
        let chainSum = first.chainSum;
        const lockBonus = run.config.sugar && wasFull ? TUNING.sugar.lockBonus : 0;
        // 本锁已取得的目标先于随后发生的环境动作。
        run.goal?.syncScore(this._score.score + lockBonus);
        let pushedOut = false;
        if (!run.goal?.done && (mutation || run.config.mode === 'endless')) {
            const events = mutation ? mutation.onLock(this._model, run.lockCount, piece.color)
                : endlessRiseEvents(this._model, run.config.seed, run.lockCount, run.revivedAtLock);
            for (const event of events) {
                if (event.type === 'frostRain' && event.pushedOut > 0) {
                    pushedOut = true;
                    await this._view.board?.rebuild(this._model, TUNING.settle.dropMs, this._fogOpts(piece.color));
                    run.token.throwIfCancelled();
                    break;
                }
                if (event.type === 'fog') continue;
                if (event.type === 'frostRain') {
                    audio.play('frost_insert');
                    this._view.banner?.show(mutation ? '霜降插行' : '底部升行', 'row');
                }
                if (event.type === 'magnet' && event.shifted) audio.play('magnet_shift', 0.7);
                if (event.type === 'brittle') audio.play('brittle_break', 0.8);
                await this._view.board?.rebuild(this._model, TUNING.settle.dropMs, this._fogOpts(piece.color));
                run.token.throwIfCancelled();
                if (event.type === 'backflowFlush' || event.type === 'frostRain' || (event.type === 'magnet' && event.shifted)) {
                    this._presenter.prepare(run.config.specials && event.type !== 'frostRain', anchor, piece.color);
                    const after = await this._presenter.run(run, event.type);
                    run.token.throwIfCancelled();
                    removed += after.removedCells;
                    chainSum += after.chainSum;
                }
            }
            if (mutation) this._view.mutationBadge?.setCountdown(mutation.params.every, run.lockCount);
        }
        if (run.config.sugar) {
            this._score.add(lockBonus);
            run.sugar.add(removed, chainSum, run.mods.sugarGainMul);
            run.sugar.bonus(run.mods.sugarPerLock);
            if (!wasFull && run.sugar.full) audio.play('sugar_full', 0.6);
        }
        this._level.tryLevelUp(this._score.score);
        this._view.hud?.setLevel(this._level.level);
        this._refreshProgress(run);
        run.recorder?.recordFrame(this._model, this._score.score);
        if (pushedOut) {
            this._fail(mutation ? '被霜降挤出' : '被升行挤出', run.config.mode === 'endless');
        } else if (run.goal?.done) {
            await this._complete(run);
        } else if (run.movesLeft <= 0) {
            this._fail(run.config.mode === 'weekly' ? '挑战完成' : '步数用尽');
        } else if (this._nextPiece && run.shieldsUsed >= run.mods.shieldCharges &&
            !legalPose(this._model, this._nextPiece.cells, this._nextPiece.x,
                mutation?.dir === -1 ? this._model.rows - 1 : 0, mutation)) {
            this._fail('堆到顶了', true);
        } else {
            await this._maybeTalent(run);
        }
    }

    private _fogOpts(activeColor = this._piece?.color ?? -1): { fogRows?: number; visible?: boolean[][] } {
        const fogRows = this._run?.mutation?.fogRows ?? 0;
        return fogRows ? { fogRows, visible: FogVision.compute(this._model, fogRows, activeColor) } : {};
    }

    private async _maybeTalent(run: RunContext): Promise<void> {
        if (!run.config.talents || !run.talents.shouldOffer(run.groupCount)) return;
        if (this._fsm.isOver) return;
        this._fsm.force('talentPick');
        const pickerView = await UIManager.instance?.open('talentPicker');
        if (run.cancelled) return;
        if (!pickerView) {
            this._fsm.force('playing');
            return;
        }
        const picker = pickerView as unknown as { play: (o: unknown[], round: number) => Promise<number | null> };
        const offers = run.talents.offer(run.rng, false, { allowHints: !!run.config.hint, allowStoneBonus: run.goal?.goal.type === 'stone' });
        audio.play('talent_appear');
        const chosen = await picker.play(offers as unknown[], run.talents.offersUsed + 1);
        if (run.cancelled) return;
        const startSugarBefore = run.mods.startSugar;
        if (chosen === null) {
            metric('coins', { reason: 'talent_skip', amount: storage.changeCoins(run.talents.skip()) });
            audio.play('talent_skip');
        } else if (run.talents.pick(chosen)) {
            audio.play('talent_pick');
            run.sugar.bonus(run.mods.startSugar - startSugarBefore);
            run.recorder?.recordTalent(chosen);
            run.recorder?.recordFrame(this._model, this._score.score);
        }
        this._view.sugarRail?.setTalentCount(run.talents.owned.length);
        this._refreshProgress(run);
        UIManager.instance?.close('talentPicker');
        this._fsm.force('playing');
        this._dropAcc = 0;
    }

    private async _complete(run: RunContext): Promise<void> {
        if (run.cancelled || this._run !== run) return;
        this._fsm.force('over');
        run.cancel();
        const goal = run.config.goal;
        const stars = goal && run.config.mode === 'level' ? starsFor(this._score.score, goal, run.config.star2!, run.config.star3!) : undefined;
        this._piece = null;
        this._view.piece?.setVisible(false);
        this._view.pad?.setEnabled(false);
        audio.play(run.config.mode === 'daily' ? 'daily_done' : 'ui_star');
        platform.ads.finishRound();
        let baseCoins = 0;
        let saved = true;
        try {
            if (run.config.mode === 'level' && run.config.levelId) baseCoins = this._saveLevel(run.config.levelId, stars ?? 1);
            if (run.config.mode === 'daily' && run.config.dailyId) {
                if (run.config.dailyDate) replayStore.markDailyDateDone(run.config.dailyDate, run.lockCount,
                    run.dailyStreakEligible, run.startedAt);
                else replayStore.markDailyDone(run.config.dailyId, run.lockCount, run.startedAt,
                    run.config.dailyYear ?? run.startedAt.getFullYear());
            }
            this._saveRun(run);
        } catch (err) {
            saved = false;
            Logger.error('GameController', '通关记录保存失败', err);
        }
        const dialog = await UIManager.instance?.open<DialogView>('dialog');
        if (this._run !== run) return;
        if (!dialog) { nav.toHome(); return; }
        const level = run.config.mode === 'level' ? levelById(run.config.levelId!) : null;
        const next = level && levelById(level.id + 1);
        const difference = level && stars && stars < 3 ?
            (stars === 1 ? level.star2 : level.star3) - this._score.score : 0;
        const bonusCoins = run.config.mode === 'daily' ? WECHAT_ADS.bonus.dailyClearCoins :
            Math.floor(baseCoins * WECHAT_ADS.bonus.multiplier) || WECHAT_ADS.bonus.failureCoins;
        this._showResult(dialog, run, bonusCoins, {
            outcome: 'win', tag: run.config.mode === 'daily' ? '每日挑战' : '关卡结算',
            title: stars === 3 ? '完美通关' : '通关成功',
            score: String(this._score.score),
            subtitle: (run.config.mode === 'daily' ? `消除 ${run.goal!.cleared} 格 · 用了 ${run.lockCount} 步` :
                run.config.basicRules ? `消除 ${run.goal!.cleared} 格` :
                `等级 ${this._level.level} · 消除 ${run.rowsCleared} 行 · 步数 ${run.lockCount}`) + (difference > 0 ? '\n距下一星还差 ' + difference + ' 分' : '') + (saved ? '' : ' · 记录保存失败'),
            stars,
            buttons: [
                {
                    text: next ? '下一关' : level ? '返回选关' : '返回',
                    kind: 'primary',
                    onClick: () => {
                        if (next) {
                            return nav.startLevel(next.id);
                        } else if (level) {
                            UIManager.instance?.close('dialog');
                            nav.toChapter(level.chapter);
                        } else if (run.config.mode === 'daily') {
                            UIManager.instance?.close('dialog');
                            nav.toDaily();
                        } else {
                            UIManager.instance?.close('dialog');
                            nav.toHome();
                        }
                    },
                },
                {
                    text: level ? '返回选关' : '返回首页', kind: 'secondary',
                    onClick: () => {
                        UIManager.instance?.close('dialog');
                        if (level) nav.toChapter(level.chapter);
                        else nav.toHome();
                    },
                },
                ...(level && difference > 0 ? [{ text: '再试一次', onClick: () => nav.startLevel(level.id) }] : []),
            ],
        });
    }

    private _showResult(dialog: DialogView, run: RunContext, bonusCoins: number, opts: DialogOptions): void {
        void audio.playBgm('result', 550);
        let busy = false;
        const current = () => this._run === run && isValid(this, true);
        const leave = async (action: () => void) => {
            if (busy || !current()) return;
            busy = true;
            dialog.setActionsEnabled(false);
            try {
                await platform.ads.leaveResult(run.rewardAdShown);
            } catch (err) { Logger.warn('GameController', '插屏暂不可用', err); }
            metric('result_action', { run: run.runId, mode: run.config.mode, label: opts.buttons.find(button => button.onClick === action)?.text ?? '' });
            if (!current()) return;
            try { await action(); }
            catch (err) { Logger.warn('GameController', '结算页跳转失败', err); }
            // 分包下载失败时玩家仍在原结算页，可再次进入或返回首页。
            if (current() && UIManager.instance?.get('dialog') === dialog) {
                busy = false;
                dialog.restoreNavigation();
            }
        };
        const claim = async () => {
            if (run.resultRewardClaimed || busy || !current()) return;
            if (!platform.ads.ready('bonus')) {
                platform.ads.prepare('bonus');
                void UIManager.instance?.toast('视频暂不可用，请重试');
                return;
            }
            busy = true;
            dialog.setActionsEnabled(false);
            const result = await platform.ads.present('bonus');
            if (!current()) return;
            run.rewardAdShown ||= result.shown;
            if (result.ended) {
                metric('coins', { reason: run.goal?.done ? 'rewarded_win' : 'rewarded_failure',
                    amount: storage.changeCoins(bonusCoins), mode: run.config.mode });
                run.resultRewardClaimed = true;
            }
            busy = false;
            if (UIManager.instance?.get('dialog') !== dialog) return;
            if (result.ended) dialog.setRewardClaimed();
            dialog.setActionsEnabled(true);
            void UIManager.instance?.toast(result.ended ? `已额外领取 ${bonusCoins} 金币` :
                result.shown ? '完整观看后可领取金币' : '视频暂不可用，请重试');
        };
        dialog.show({ ...opts,
            buttons: opts.buttons.map(button => ({ ...button, onClick: () => void leave(button.onClick) })),
            reward: bonusCoins > 0 ? { text: `看视频领 ${bonusCoins} 金币`, onClick: () => void claim() } : undefined,
        });
        if (run.resultRewardClaimed) dialog.setRewardClaimed();
    }

    private _saveLevel(id: number, stars: number): number {
        const data = storage.levelProgress();
        const previous = data.stars[id] ?? 0;
        data.stars[id] = Math.max(previous, stars);
        data.unlocked = Math.max(data.unlocked, Math.min(LEVELS.length, id + 1));
        storage.setJson(StorageKey.LevelStars, data);
        const reward = stars * 5;
        if (reward > 0) {
            storage.changeCoins(reward);
            const upgrade = previous ? Math.max(0, stars - previous) * 5 : 0;
            if (reward > upgrade) metric('coins', { reason: previous ? 'level_repeat' : 'level_base', amount: reward - upgrade });
            if (upgrade) metric('coins', { reason: 'level_star_upgrade', amount: upgrade });
        }
        return reward;
    }

    private _renderBest(): void {
        this._view.hud?.setBest(this._best, this._config.mode === 'weekly' ? '挑战最佳' : this._config.mode === 'endless' ? '无尽最高' :
            this._config.mode === 'daily' ? '每日最高' : '关卡最高');
    }

    private _finishFirstClear(completed: boolean): void {
        const target = this._firstClearTarget;
        const run = this._run;
        if (!target || !run?.config.firstClearPractice || run.cancelled) return;
        this._firstClearTarget = undefined;
        run.cancel();
        this._fsm.force('ready');
        this._view.pad?.setEnabled(false);
        this._view.hud?.setPractice(false);
        storage.set(StorageKey.FirstClear, completed ? 'completed' : 'skipped');
        const current = run.config.firstClearVersion;
        if (current) storage.set(StorageKey.FirstClearVersion[current.channel], current.version);
        metric('first_clear_result', { mode: target.mode, completed, ms: Math.round(this._practiceMs) });
        if (completed) {
            void UIManager.instance?.toast('把不同落块的同色格接成一条线');
            this.scheduleOnce(() => { if (this._run === run) void this.startRun(target); }, 0.85);
        } else void this.startRun(target);
    }

    private _saveRun(run: RunContext): void {
        if (run.config.mode === 'weekly') {
            const best = recordWeekly(this._score.score, run.weeklyActions, weeklyWindow(run.startedAt.getTime()));
            this._best = best.best;
            metric('weekly_result', { score: this._score.score, locks: run.lockCount, attempt: best.attempts });
            void platform.syncWeekly();
            return;
        }
        if (run.config.mode === 'endless') {
            platform.leaderboard.record(this._score.score);
            platform.syncLeaderboard();
        }
        run.recorder?.recordFrame(this._model, this._score.score);
        const record = run.recorder?.finalize(this._score.score);
        if (record) replayStore.save(record);
        if (this._score.score > this._best) {
            this._best = this._score.score;
            if (run.config.mode !== 'endless') {
                storage.set(run.config.mode === 'daily' ? StorageKey.DailyBest : StorageKey.LevelBest, this._best);
            }
            this._renderBest();
        }
        metric('round_result', { mode: run.config.mode, run: run.runId, score: this._score.score,
            win: run.goal?.done ?? false, locks: run.lockCount, revived: run.adRevives > 0 });
        if (run.config.shadow && this._score.score > run.shadowBest) {
            run.shadow.sample(this._elapsed, this._score.score);
            storage.setJson(StorageKey.Shadow, run.shadow.toState(this._score.score, run.config.seed, record?.id ?? ''));
        }
    }

    private _fail(reason: string, topOut = false, retryPiece?: PieceModel): void {
        const run = this._run;
        if (!run || run.cancelled || this._fsm.isOver) return;
        if (run.config.firstClearPractice && this._firstClearTarget) {
            void this.startRun(run.config);
            return;
        }
        this._fsm.force('over');
        this._input?.cancel();
        this._piece = null;
        this._view.piece?.setVisible(false);
        this._view.pad?.setEnabled(false);
        if (topOut && run.config.mode === 'endless' && run.adRevives < WECHAT_ADS.revive.maxPerRun &&
            platform.ads.ready('revive')) {
            void this._offerRevive(run, reason, retryPiece).catch(err => {
                Logger.warn('GameController', '复活失败', err);
                this._finishFailure(run, reason);
            });
        } else this._finishFailure(run, reason);
    }

    private async _offerRevive(run: RunContext, reason: string, retryPiece?: PieceModel): Promise<void> {
        const dialog = await UIManager.instance?.open<DialogView>('dialog');
        if (run.cancelled || this._run !== run) return;
        if (!dialog) { this._finishFailure(run, reason); return; }
        let chosen = false;
        const choose = async (watch: boolean) => {
            if (chosen || run.cancelled || this._run !== run) return;
            chosen = true;
            dialog.setActionsEnabled(false);
            if (watch) {
                const result = await platform.ads.present('revive');
                if (run.cancelled || this._run !== run || !isValid(this, true)) return;
                run.rewardAdShown ||= result.shown;
                if (result.ended) {
                    run.adRevives++;
                    run.revivedAtLock = run.lockCount;
                    run.recorder?.recordFrame(this._model, this._score.score);
                    run.recorder?.recordRevive();
                    const board = this._model;
                    const dir = run.mutation?.dir ?? 1;
                    const spawnRow = dir === 1 ? 0 : board.rows - 1;
                    let remaining = Math.ceil(board.blockCount() / 2);
                    for (let r = spawnRow; r >= 0 && r < board.rows && remaining > 0; r += dir) {
                        for (let c = 0; c < board.cols && remaining > 0; c++) {
                            if (!board.get(r, c)) continue;
                            board.set(r, c, null);
                            remaining--;
                        }
                    }
                    settleFragments(board, dir);
                    run.recorder?.recordFrame(this._model, this._score.score);
                    this._undoSnapshot = null;
                    this._undoRun = null;
                    this._refreshProgress(run);
                    this._view.sugarRail?.setUndoEnabled(false);
                    await this._view.board?.rebuild(this._model, 0, this._fogOpts());
                    if (run.cancelled || this._run !== run) return;
                    const resume = () => {
                        if (run.cancelled || this._run !== run) return;
                        UIManager.instance?.close('dialog');
                        this._nextTurn(retryPiece);
                    };
                    if (this._appHidden) this._resumeRevive = resume;
                    else resume();
                    return;
                }
            }
            this._finishFailure(run, reason);
        };
        const select = (watch: boolean) => void choose(watch).catch(err => {
            Logger.warn('GameController', '复活失败', err);
            this._finishFailure(run, reason);
        });
        dialog.show({ title: reason, subtitle: '看完视频清除一半方块，继续本局', buttons: [
            { text: '看视频复活', onClick: () => select(true) },
            { text: '直接结算', onClick: () => select(false) },
        ] });
    }

    private _finishFailure(run: RunContext, reason: string): void {
        if (this._run !== run || run.cancelled) return;
        platform.ads.finishRound();
        run.cancel();
        this._piece = null;
        this._view.piece?.setVisible(false);
        this._view.pad?.setEnabled(false);
        audio.play('over');
        haptic.medium();
        if (run) {
            try { this._saveRun(run); }
            catch (err) { Logger.error('GameController', '结算记录保存失败', err); }
        }
        void this._showFailureResult(run, reason);
    }

    private async _showFailureResult(run: RunContext, reason: string): Promise<void> {
        if (this._run !== run || !isValid(this, true)) return;
        const dialog = await UIManager.instance?.open<DialogView>('dialog');
        if (this._run !== run) return;
        if (!dialog) { nav.toHome(); return; }
        if (run.config.mode === 'weekly') {
            this._showResult(dialog, run, 0, {
                outcome: 'weekly', tag: '周挑战',
                title: reason,
                score: String(this._score.score),
                subtitle: '本地最佳 ' + this._best + ' 分 · 已落 ' + run.lockCount + ' 块\n' + WEEKLY.ruleText,
                leaderboard: platform.weeklyAvailable ? {
                    text: '本周排行', onClick: () => nav.openWeeklyLeaderboard(() => void this._showFailureResult(run, reason)),
                } : undefined,
                buttons: [
                    { text: '再试一次', onClick: () => { UIManager.instance?.close('dialog'); this.restartRun(); } },
                    { text: '返回首页', onClick: () => { UIManager.instance?.close('dialog'); nav.toHome(); } },
                ],
            });
            return;
        }
        this._showResult(dialog, run, run.config.mode === 'endless' ? 0 : WECHAT_ADS.bonus.failureCoins, {
            leaderboard: run.config.mode === 'endless' ? {
                text: '全服排行', onClick: () => nav.openLeaderboard(() => void this._showFailureResult(run, reason)),
            } : undefined,
            tip: run.goal ? (run.config.basicRules ? run.goal.levelLines().find(line => line.indexOf('已完成') < 0) : run.goal.text()) : '横竖连接同色块可消除',
            outcome: 'over', tag: '本局结束',
            title: reason,
            score: String(this._score.score),
            subtitle: run.config.mode === 'daily' ? `消除 ${run.goal!.cleared} 格 · 用了 ${run.lockCount} 步` :
                run.config.basicRules ? `消除 ${run.goal!.cleared} 格 · 0 星` : `等级 ${this._level.level} · 消除 ${run?.rowsCleared ?? 0} 行`,
            buttons: [
                { text: '再来一局', kind: 'primary', onClick: () => { UIManager.instance?.close('dialog'); this.restartRun(); } },
                { text: '返回首页', kind: 'secondary', onClick: () => { UIManager.instance?.close('dialog'); nav.toHome(); } },
            ],
        });
    }

    private async tryBurst(): Promise<void> {
        const run = this._run;
        if (!run || !run.config.sugar || !run.sugar.full || !this._fsm.canAcceptInput()) return;
        this._fsm.force('itemSelect');
        this._input?.cancel();
        this._view.pad?.setEnabled(false);
        try {
            let color: number | null = null;
            if (run.sugar.nextLevel === 3) {
                const picker = await UIManager.instance?.open<ColorPickerView>('colorPicker');
                if (run.cancelled || !picker) return;
                color = await picker.play();
                if (run.cancelled) return;
                UIManager.instance?.close('colorPicker');
                if (color === null) return;
            }
            await this._sugarBurst.run(run, color);
            if (run.cancelled) return;
            this._refreshProgress(run);
            run.recorder?.recordFrame(this._model, this._score.score);
            if (run.goal?.done) await this._complete(run);
            else {
                if (this._piece && !legalPose(this._model, this._piece.cells, this._piece.x, this._piece.y, run.mutation)) {
                    this._fail('堆到顶了', true);
                    return;
                }
                this._view.board?.setFog(this._model, this._fogOpts());
                this.syncPiece();
            }
        } catch (err) {
            if (!run.cancelled) {
                Logger.error('GameController', '糖爆结算异常', err);
                this._fail('结算中断，请重试');
            }
        } finally {
            if (!run.cancelled && !this._fsm.isOver) {
                this._view.pad?.setEnabled(true);
                this._fsm.force('playing');
                this._dropAcc = 0;
                if (this._pauseRequested) this.requestPause();
            }
        }
    }

    private _hintPrice(run: RunContext): { cost: number; free: boolean } {
        const free = TUNING.economy.firstSuccessfulDailyHintFree && !storage.wallet().freeHintUsed;
        return { cost: free ? 0 : Math.max(0, TUNING.daily.hintsCost - run.mods.hintDiscount), free };
    }

    private async tryHint(): Promise<void> {
        const run = this._run;
        const hint = run?.config.hint;
        const piece = this._piece;
        if (!run || !hint || !piece || run.lockCount !== 0 || !this._fsm.canAcceptInput()) {
            void UIManager.instance?.toast('提示仅可用于第一步');
            return;
        }
        if (!Number.isInteger(hint.rotation) || hint.rotation < 0 || hint.rotation >= 4) return;
        const day = dateKey(new Date());
        if (!replayStore.canUseHint() || storage.wallet().lastHintDate >= day) {
            void UIManager.instance?.toast('今天的提示已使用');
            return;
        }
        let cells = piece.cells;
        for (let i = 0; i < (4 + hint.rotation - piece.rotation) % 4; i++) cells = rotateCellsClockwise(cells);
        const dir = run.mutation?.dir ?? 1;
        const startY = dir === 1 ? 0 : this._model.rows - 1;
        const prefab = assets.getPrefab('prefabs/game/Highlight');
        const layer = this._view.fxLayer;
        if (!prefab || !layer || hint.shape !== piece.shapeIndex ||
            !legalPose(this._model, cells, hint.x, startY, run.mutation)) {
            void UIManager.instance?.toast('提示当前不可用');
            return;
        }
        const y = dropYForPose(this._model, cells, hint.x, startY, run.mutation);
        const preview = piece.clone();
        const valid = (cells: PieceModel['cells'], x: number, y: number) => legalPose(this._model, cells, x, y, run.mutation);
        while (preview.rotation !== hint.rotation) {
            if (!tryRotate(preview, this._model, dir, valid)) break;
        }
        while (preview.rotation === hint.rotation && preview.x !== hint.x) {
            const x = preview.x + Math.sign(hint.x - preview.x);
            if (!valid(preview.cells, x, preview.y)) break;
            preview.x = x;
        }
        if (preview.rotation !== hint.rotation || preview.x !== hint.x ||
            dropYForPose(this._model, preview.cells, preview.x, preview.y, run.mutation) !== y) {
            void UIManager.instance?.toast('当前落块已错过首步提示位置');
            return;
        }
        const { cost, free } = this._hintPrice(run);
        const coins = storage.getNumber(StorageKey.Coins, 0);
        if (coins < cost) {
            void UIManager.instance?.toast('金币不足（还差 ' + (cost - coins) + '）');
            audio.play('ui_error');
            return;
        }

        for (const cell of cells) {
            const node = instantiate(prefab);
            node.setParent(layer);
            this._highlightNodes.push(node);
            const pos = this._view.board?.cellToLocal(y + dir * cell.r, hint.x + cell.c);
            node.setPosition(pos ?? new Vec3(0, 0, 0));
            const highlight = node.getComponent(HighlightView);
            if (highlight?.border) highlight.border.color = THEME.blockColors[cell.color ?? piece.color];
            highlight?.flash(TUNING.daily.hintMs);
        }
        this.scheduleOnce(() => { if (!run.cancelled) this._clearHints(); }, TUNING.daily.hintMs / 1000 + 0.2);
        if (!storage.useDailyHint(day, cost, free)) {
            this._clearHints();
            void UIManager.instance?.toast('提示已使用或金币不足');
            return;
        }
        metric('daily_hint', { result: 'shown', free, cost, date: run.config.dailyDate ?? day });
        if (cost) metric('coins', { reason: 'daily_hint', amount: -cost });
        this._view.sugarRail?.setHintPrice(this._hintPrice(run).cost);
        audio.play('ui_hint');
        void UIManager.instance?.toast(cost ? '提示已使用（-' + cost + ' 金币）' : '已使用免费提示');
    }

    private _captureRun(run: RunContext, piece: PieceModel) {
        return {
            piece: piece.clone(), next: this._nextPiece?.clone(), source: this._source.capture(),
            rng: run.rng.getState(), goal: run.goal?.snapshot(), recorder: run.recorder?.capture(),
            talents: run.talents.capture(), mutation: run.mutation?.capture(), pieces: run.pieces,
            interval: this._interval, mirrorColor: this._mirrorColor, shields: run.shieldsUsed, stones: run.stoneCleared,
            skippedCoins: run.talents.skipCoins, bursts: run.burstsUsed,
        };
    }

    private undo(): void {
        const run = this._run;
        if (!run || !this._undoSnapshot || !this._undoRun) return;
        if (this._fsm.state !== 'playing' || this._locking) return;
        if (run.mods.undoCharges - this._undoUsed <= 0) return;
        this._undoUsed++;
        const snap = this._undoSnapshot;
        this._undoSnapshot = null;
        snap.restore(this._model);
        this._score.score = snap.score;
        this._level.setLevel(snap.levelLevel);
        run.sugar.restore(snap.sugarValue, snap.sugarBursts);
        run.groupCount = snap.groupCount;
        run.lockCount = snap.lockCount;
        run.rowsCleared = snap.rowsCleared;
        run.deferredLocks = snap.deferredLocks;
        const before = this._undoRun;
        this._undoRun = null;
        const skipReward = run.talents.skipCoins - before.skippedCoins;
        if (skipReward > 0) metric('coins', { reason: 'undo_talent_skip', amount: storage.changeCoins(-skipReward) });
        run.talents.restore(before.talents);
        run.rng.setState(before.rng);
        this._source.restore(before.source);
        if (before.mutation !== undefined) run.mutation?.restore(before.mutation);
        if (before.recorder) run.recorder?.restore(before.recorder);
        if (before.goal) run.goal?.restore(before.goal);
        run.shieldsUsed = before.shields;
        run.stoneCleared = before.stones;
        run.burstsUsed = before.bursts;
        run.pieces = before.pieces;
        this._interval = before.interval;
        this._mirrorColor = before.mirrorColor;
        this._piece = before.piece;
        this._nextPiece = before.next ?? null;
        this._dropAcc = 0;
        this._pool?.clear();
        this._view.floats?.clear();
        this._view.banner?.clear();
        this._view.clearScoreStars();
        this._view.board?.clearAll();
        void this._view.board?.rebuild(this._model, 0, this._fogOpts());
        this._view.hud?.setNext(this._nextPiece, this._frames);
        this._view.hud?.setLevel(this._level.level);
        this._view.sugarRail?.setTalentCount(run.talents.owned.length);
        if (run.mutation) this._view.mutationBadge?.setCountdown(run.mutation.params.every, run.lockCount);
        this._refreshProgress(run);
        this.syncPiece();
        audio.play('undo');
    }

    private requestSettings(): void {
        const run = this._run;
        if (!run || !this._fsm.canAcceptInput()) return;
        const contrast = storage.getBool(StorageKey.Contrast);
        this._stopInputForPause();
        nav.openSettings(() => {
            if (!this.isValid || this._run !== run || run.cancelled || this._fsm.state !== 'paused') return;
            this._view.applyMotionPreferences();
            if (contrast !== storage.getBool(StorageKey.Contrast)) {
                this._view.board?.refreshBlockStyles();
                this.syncPiece();
                this._view.hud?.setNext(this._nextPiece, this._frames);
            }
            this.resume();
            if (this._appHidden) this.requestPause();
        });
    }

    requestPause(): void {
        if (this._fsm.state !== 'playing') return;
        this._pauseRequested = false;
        const run = this._run;
        this._stopInputForPause();
        void (async () => {
            const dialog = await UIManager.instance?.open<DialogView>('dialog');
            if (this._run !== run || this._fsm.state !== 'paused') return;
            if (!dialog) { this.resume(); return; }
            dialog.show({
                title: '已暂停',
                subtitle: '休息一下，随时回来继续',
                buttons: [
                    { text: '继续游戏', kind: 'primary', onClick: () => { UIManager.instance?.close('dialog'); this.resume(); } },
                    { text: '返回首页', kind: 'secondary', onClick: () => { UIManager.instance?.close('dialog'); nav.toHome(); } },
                ],
            });
        })();
    }

    private _stopInputForPause(): void {
        this._fsm.force('paused');
        this._input?.cancel();
        this._view.pad?.setEnabled(false);
    }

    resume(): void {
        if (this._fsm.state !== 'paused' || this._run?.cancelled) return;
        this._view.pad?.setEnabled(true);
        this._fsm.force('playing');
        this._dropAcc = 0;
        if (this._tutorialRequested) this.requestTutorial();
    }

    private restartRun(): void {
        void this.startRun(this._config.mode === 'endless' ? endlessConfig(Date.now()) : this._config);
    }

    requestRestart(): void {
        if (!this._fsm.canAcceptInput()) return;
        if (this._score.score <= 0 || !TUNING.rules.confirmRestart) {
            this.restartRun();
            return;
        }
        const run = this._run;
        this._stopInputForPause();
        void (async () => {
            const dialog = await UIManager.instance?.open<DialogView>('dialog');
            if (this._run !== run || this._fsm.state !== 'paused') return;
            if (!dialog) { this.resume(); return; }
            dialog.show({
                title: '重新开始？',
                subtitle: '当前进度会清空',
                buttons: [
                    { text: '确认重开', kind: 'primary', onClick: () => { UIManager.instance?.close('dialog'); this.restartRun(); } },
                    { text: '继续游戏', kind: 'secondary', onClick: () => { UIManager.instance?.close('dialog'); this.resume(); } },
                ],
            });
        })();
    }

    private _onKeyDown(e: EventKeyboard): void {
        if (!this._fsm.canAcceptInput()) return;
        switch (e.keyCode) {
            case KeyCode.ARROW_LEFT:
                this.tryMove(-1, 0);
                break;
            case KeyCode.ARROW_RIGHT:
                this.tryMove(1, 0);
                break;
            case KeyCode.ARROW_DOWN:
                if (this.tryMove(0, this._run?.mutation?.dir ?? 1)) this._dropAcc = 0;
                break;
            case KeyCode.ARROW_UP:
            case KeyCode.KEY_X:
                this.rotate();
                break;
            case KeyCode.SPACE:
                this.hardDrop();
                break;
            default:
                break;
        }
    }

    private _onAppShow(): void {
        this._appHidden = false;
        const resume = this._resumeRevive;
        this._resumeRevive = null;
        resume?.();
    }

    private _onAppHide(): void {
        this._appHidden = true;
        if (this._fsm.state === 'tutorial') {
            this._tutorial?.cancelTouch();
            return;
        }
        if (this._fsm.isOver) return;
        if (this._fsm.state === 'playing') this.requestPause();
        else if (this._run && !this._run.cancelled && this._fsm.state !== 'paused') this._pauseRequested = true;
    }

    onDestroy(): void {
        this._backgroundRequest++;
        this._resumeRevive = null;
        input.off(Input.EventType.KEY_DOWN, this._onKeyDown, this);
        game.off(Game.EVENT_HIDE, this._onAppHide, this);
        game.off(Game.EVENT_SHOW, this._onAppShow, this);
        this._input?.destroy();
        this._tutorial?.destroy();
        if (this._run) this._run.cancel();
        this._run = null;
    }
}
