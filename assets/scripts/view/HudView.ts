/**
 * 顶部 HUD：左侧操作按钮与异变角标、右侧品牌，以及下方的对局卡片。
 */
import { _decorator, Label, Node, Sprite, SpriteFrame, Tween, UITransform, Vec3, instantiate, tween } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { setLabel, setActive, setSize, setPos, fmt } from './ViewUtils';
import { TUNING } from '../config/GameTuning';
import { storage, StorageKey } from '../service/StorageService';
import { BLOCK_SYMBOLS, THEME } from '../config/ThemeConfig';
import type { RunContext } from '../app/RunContext';
import type { PieceModel } from '../core/PieceModel';
import { popArt, scatter } from './UIMotion';
import { RibbonFlight } from './RibbonFlight';

const { ccclass, property } = _decorator;
const CARDS_Y = -42;

@ccclass('HudView')
export class HudView extends UIView {
    @property(Sprite) artwork: Sprite | null = null;
    @property(Node) deck: Node | null = null;
    @property(Node) scoreSparks: Node | null = null;
    @property(Label) brandLabel: Label | null = null;
    @property(Label) titleLabel: Label | null = null;
    @property(Label) scoreLabel: Label | null = null;
    @property(Label) bestLabel: Label | null = null;
    @property(Label) levelLabel: Label | null = null;
    @property(Label) goalLabel: Label | null = null;
    @property(Label) goalValueLabel: Label | null = null;
    @property(Sprite) progressFill: Sprite | null = null;
    @property(Node) goalCard: Node | null = null;
    @property(Sprite) goalGlint: Sprite | null = null;
    @property(Node) mutationBadgeHost: Node | null = null;
    @property(Node) nextCard: Node | null = null;
    @property(Sprite) next0: Sprite | null = null;
    @property(Sprite) next1: Sprite | null = null;
    @property(Sprite) next2: Sprite | null = null;
    @property(Sprite) next3: Sprite | null = null;
    @property(UIButton) practiceSkip: UIButton | null = null;
    @property(UIButton) helpBtn: UIButton | null = null;
    @property(UIButton) pauseBtn: UIButton | null = null;
    @property(UIButton) restartBtn: UIButton | null = null;

    private _lastScore = -1;
    private _lastLevel = -1;
    private _lastProgress = -1;
    private _titleOffset = 0;
    private _goalValue: string | null = null;
    private _goalFlash = THEME.goalGlint.clone();

    onOpen(): void {
        this.assertRefs([
            ['scoreLabel', this.scoreLabel],
            ['levelLabel', this.levelLabel],
            ['progressFill', this.progressFill],
            ['pauseBtn', this.pauseBtn],
            ['restartBtn', this.restartBtn],
        ]);
    }

    bind(onPause: () => void, onRestart: () => void, onHelp: () => void): void {
        if (this.helpBtn) this.helpBtn.onClick = onHelp;
        if (this.pauseBtn) this.pauseBtn.onClick = onPause;
        if (this.restartBtn) this.restartBtn.onClick = onRestart;
    }

    setTitle(text: string): void {
        setLabel(this.titleLabel, text);
    }

    setTitleOffset(offset: number): void {
        const shift = offset - this._titleOffset;
        if (!shift) return;
        this._titleOffset = offset;
        const nodes = [this.artwork?.node, this.deck, this.brandLabel?.node, this.titleLabel?.node,
            this.scoreLabel?.node.parent, this.levelLabel?.node.parent, this.goalCard, this.nextCard];
        for (const node of nodes) {
            if (node) setPos(node, node.position.x, node.position.y - shift);
        }
    }

    setScore(score: number): void {
        if (this._lastScore === score) return;
        const gained = this._lastScore >= 0 && score > this._lastScore;
        this._lastScore = score;
        setLabel(this.scoreLabel, fmt(score));
        if (gained) {
            popArt(this.scoreLabel?.node, 0, 1.16);
            scatter(this.scoreSparks, 80, 28);
        }
    }

    setPractice(active: boolean, onSkip?: () => void): void {
        if (!this.practiceSkip) return;
        this.practiceSkip.node.active = active;
        if (this.pauseBtn) this.pauseBtn.node.active = !active;
        if (this.restartBtn) this.restartBtn.node.active = !active;
        if (onSkip) this.practiceSkip.onClick = onSkip;
    }

    setBest(best: number, caption = '无尽最高'): void {
        setLabel(this.bestLabel, `${caption} ${fmt(best)}`);
    }

    setLevel(level: number): void {
        if (this._lastLevel === level) return;
        this._lastLevel = level;
        setLabel(this.levelLabel, String(level));
    }

    setProgress(p: number): void {
        const value = Math.max(0, Math.min(1, p));
        if (Math.abs(value - this._lastProgress) < 0.005) return;
        this._lastProgress = value;
        if (this.progressFill) {
            this.progressFill.type = Sprite.Type.FILLED;
            this.progressFill.fillType = Sprite.FillType.HORIZONTAL;
            this.progressFill.fillStart = 0;
            Tween.stopAllByTarget(this.progressFill);
            if (value > this.progressFill.fillRange) {
                tween(this.progressFill).to(0.23, { fillRange: value }, { easing: 'quadOut' }).start();
            } else this.progressFill.fillRange = value;
        }
    }

    showRunGoal(run: RunContext): void {
        const goal = run.goal;
        if (!run.config.basicRules || !goal) {
            this.setGoal(!!goal, goal?.text(), goal?.progressText());
            return;
        }
        const tutorial = run.config.levelId === 1 && run.lockCount === 0;
        const lines = goal.levelLines();
        const heading = tutorial ? '把落块接到棋盘上的同色方块，横竖连成 3 格就能消除' :
            lines.length === 2 ? '完成以下两项目标' : '本关目标';
        const dailyHeading = `${lines.length === 2 ? '双目标' : '本题目标'} · 余 ${run.movesLeft} 步`;
        setLabel(this.goalLabel, run.config.mode === 'daily' ? dailyHeading : heading);
        const value = lines.join('\n');
        const changed = this._goalValue !== null && this._goalValue !== value;
        this._goalValue = value;
        setLabel(this.goalValueLabel, value);
        if (changed) this._flashGoal();
    }

    setBasicLayout(basic: boolean): void {
        this._goalValue = null;
        this._clearGoalFlash();
        setActive(this.scoreLabel?.node.parent ?? null, !basic);
        setActive(this.levelLabel?.node.parent ?? null, !basic);
        setSize(this.goalCard, basic ? 558 : 158, 96);
        setSize(this.goalGlint?.node ?? null, basic ? 530 : 160, 90);
        setPos(this.goalCard, basic ? -67 : 135, CARDS_Y - this._titleOffset);
        setPos(this.goalLabel?.node ?? null, 0, basic ? 30 : 14);
        if (this.goalLabel) this.goalLabel.fontSize = basic ? 20 : 18;
        setSize(this.goalLabel?.node ?? null, basic ? 540 : 154, 28);
        setPos(this.goalValueLabel?.node ?? null, 0, basic ? -13 : -24);
        if (this.goalValueLabel) {
            this.goalValueLabel.fontSize = basic ? 25 : 16;
            this.goalValueLabel.lineHeight = basic ? 28 : 20;
        }
        if (!basic) this._layoutScoreCards(false);
        setActive(this.goalCard, basic);
    }

    private _flashGoal(): void {
        const width = this.goalCard?.getComponent(UITransform)?.width;
        if (width) RibbonFlight.at(this.goalCard)?.play(-width * 0.42, -36, width * 0.42, -36, 3);
        const glint = this.goalGlint;
        if (!glint) return;
        Tween.stopAllByTarget(this._goalFlash);
        this._goalFlash.a = 112;
        glint.color = this._goalFlash;
        tween(this._goalFlash).to(0.46, { a: 0 }, {
            easing: 'quadOut',
            onUpdate: () => { glint.color = this._goalFlash; },
        }).start();
    }

    private _clearGoalFlash(): void {
        Tween.stopAllByTarget(this._goalFlash);
        this._goalFlash.a = 0;
        if (this.goalGlint) this.goalGlint.color = this._goalFlash;
    }

    onDisable(): void {
        this._clearGoalFlash();
        if (this.progressFill) Tween.stopAllByTarget(this.progressFill);
    }

    setGoal(visible: boolean, text = '', value = ''): void {
        if (this.goalCard && visible !== this.goalCard.active) this._layoutScoreCards(visible);
        setActive(this.goalCard, visible);
        if (!visible) return;
        setLabel(this.goalLabel, text);
        setLabel(this.goalValueLabel, value);
    }

    private _layoutScoreCards(withGoal: boolean): void {
        const score = this.scoreLabel?.node.parent ?? null;
        const level = this.levelLabel?.node.parent ?? null;
        const y = CARDS_Y - this._titleOffset;
        setSize(score, withGoal ? 220 : 292, 96);
        setPos(score, withGoal ? -240 : -204, y);
        setSize(level, withGoal ? 170 : 258, 96);
        setPos(level, withGoal ? -35 : 86, y);
    }

    private _extraNext: Sprite[] = [];

    /** 下一块预览按实际包围盒居中。 */
    setNext(piece: PieceModel | null, frames: (SpriteFrame | null)[]): void {
        const cells = [this.next0, this.next1, this.next2, this.next3, ...this._extraNext];
        while (piece && cells.length < piece.cells.length && this.next0) {
            const node = instantiate(this.next0.node);
            node.setParent(this.next0.node.parent);
            const sprite = node.getComponent(Sprite)!;
            cells.push(sprite);
            this._extraNext.push(sprite);
        }
        for (const sprite of cells) {
            if (!sprite) continue;
            Tween.stopAllByTarget(sprite.node);
            sprite.node.active = false;
        }
        if (!piece) return;

        let maxR = 0;
        let maxC = 0;
        for (const c of piece.cells) {
            maxR = Math.max(maxR, c.r);
            maxC = Math.max(maxC, c.c);
        }
        const cols = maxC + 1;
        const rows = maxR + 1;
        const cellSize = Math.min(TUNING.ui.nextCellMax, TUNING.ui.nextCellBaseline / Math.max(cols, rows));
        const totalW = cols * cellSize;
        const totalH = rows * cellSize;

        for (let i = 0; i < piece.cells.length; i++) {
            const cell = piece.cells[i];
            const sprite = cells[i];
            if (!sprite) continue;
            sprite.node.active = true;
            setSize(sprite.node, cellSize * 0.94, cellSize * 0.94);
            const landing = new Vec3(
                -totalW / 2 + (cell.c + 0.5) * cellSize,
                totalH / 2 - (cell.r + 0.5) * cellSize - TUNING.ui.nextCellShiftY,
                0,
            );
            sprite.node.setPosition(landing.x, landing.y + 9, 0);
            sprite.node.setScale(0.62, 0.62, 1);
            tween(sprite.node).delay(Math.min(i, 4) * 0.019)
                .to(0.21, { position: landing, scale: Vec3.ONE }, { easing: 'backOut' }).start();
            const shade = cell.color ?? piece.color;
            sprite.spriteFrame = frames[shade] ?? null;
            const symbol = sprite.node.getChildByName('ColorSymbol')?.getComponent(Label);
            if (symbol) {
                symbol.node.active = storage.getBool(StorageKey.Contrast);
                symbol.string = BLOCK_SYMBOLS[shade];
                symbol.fontSize = Math.round(cellSize * 0.56);
            }
        }
    }

    setMutationVisible(visible: boolean): void {
        setActive(this.mutationBadgeHost, visible);
    }
}
