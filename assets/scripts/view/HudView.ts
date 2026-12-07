/**
 * 顶部 HUD：左侧操作按钮与异变角标、右侧品牌，以及下方的对局卡片。
 */
import { _decorator, Label, Node, Sprite, SpriteFrame, Tween, Vec3, instantiate, tween } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { setLabel, setActive, setPos, setSize, fmt } from './ViewUtils';
import { TUNING } from '../config/GameTuning';
import { storage, StorageKey } from '../service/StorageService';
import { BLOCK_SYMBOLS } from '../config/ThemeConfig';
import type { RunContext } from '../app/RunContext';
import type { PieceModel } from '../core/PieceModel';
import { popArt } from './UIMotion';

const { ccclass, property } = _decorator;

@ccclass('HudView')
export class HudView extends UIView {
    @property(UIButton) settingsBtn: UIButton | null = null;
    @property(Node) basicDeck: Node | null = null;
    @property(Node) deck: Node | null = null;
    @property(Label) titleLabel: Label | null = null;
    @property(Label) scoreLabel: Label | null = null;
    @property(Label) bestLabel: Label | null = null;
    @property(Label) levelLabel: Label | null = null;
    @property(Label) goalLabel: Label | null = null;
    @property(Label) goalValueLabel: Label | null = null;
    @property(Sprite) progressFill: Sprite | null = null;
    @property(Node) goalCard: Node | null = null;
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

    onOpen(): void {
        this.assertRefs([
            ['scoreLabel', this.scoreLabel],
            ['levelLabel', this.levelLabel],
            ['progressFill', this.progressFill],
            ['helpBtn', this.helpBtn],
            ['settingsBtn', this.settingsBtn],
            ['basicDeck', this.basicDeck],
            ['pauseBtn', this.pauseBtn],
            ['restartBtn', this.restartBtn],
        ]);
    }

    bind(onPause: () => void, onRestart: () => void, onHelp: () => void, onSettings: () => void): void {
        if (this.settingsBtn) this.settingsBtn.onClick = onSettings;
        if (this.helpBtn) this.helpBtn.onClick = onHelp;
        if (this.pauseBtn) this.pauseBtn.onClick = onPause;
        if (this.restartBtn) this.restartBtn.onClick = onRestart;
    }

    alignControls(capsuleOffset: number): void {
        for (const button of [this.settingsBtn, this.helpBtn, this.restartBtn, this.pauseBtn, this.practiceSkip]) {
            if (button) setPos(button.node, button.node.position.x, 53 + capsuleOffset);
        }
    }

    setTitle(text: string): void {
        setLabel(this.titleLabel, text);
    }

    setScore(score: number): void {
        if (this._lastScore === score) return;
        const gained = this._lastScore >= 0 && score > this._lastScore;
        this._lastScore = score;
        setLabel(this.scoreLabel, score.toLocaleString('en-US'));
        if (gained) {
            popArt(this.scoreLabel?.node, 0, 1.16);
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
        setLabel(this.levelLabel, '等级 ' + level);
    }

    setProgress(p: number): void {
        const value = Math.max(0, Math.min(1, this._goalRatio ?? p));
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

    private _goalRatio: number | null = null;

    showRunGoal(run: RunContext): void {
        const goal = run.goal;
        if (!goal) {
            this._goalRatio = null;
            this.setGoal(false);
            return;
        }
        const lines = goal.levelLines();
        let heading = lines.length === 2 ? '完成以下两项目标' : '本关目标';
        if (run.config.mode === 'daily') heading = (lines.length === 2 ? '双目标' : '本题目标') + ' · 余 ' + run.movesLeft + ' 步';
        else if (run.config.levelId === 1 && !run.lockCount) heading = '把不同落块的同色格横竖连成 3 格';
        const value = run.config.basicRules ? lines.join('\n') : goal.progressText();
        if (!run.config.basicRules) heading = goal.text();
        const changed = !!this.goalValueLabel?.string && this.goalValueLabel.string !== value;
        this.setGoal(true, heading, value);
        if (changed && !storage.getBool(StorageKey.LowMotion)) popArt(this.goalValueLabel?.node, 0, 1.05);
        this._goalRatio = goal.ratio;
        this.setProgress(goal.ratio);
    }

    setBasicLayout(basic: boolean): void {
        setActive(this.deck, !basic);
        setActive(this.basicDeck, basic);
        for (const item of [this.scoreLabel, this.bestLabel, this.progressFill]) setActive(item?.node ?? null, !basic);
        setPos(this.goalCard, basic ? -96 : 32, -51);
        setSize(this.goalCard, basic ? 468 : 234, 106);
        setSize(this.goalLabel?.node ?? null, basic ? 456 : 221, 30);
        setPos(this.goalLabel?.node ?? null, 0, basic ? 33 : 32);
        setSize(this.goalValueLabel?.node ?? null, basic ? 456 : 226, basic ? 62 : 31);
        setPos(this.goalValueLabel?.node ?? null, 0, basic ? -14 : 0);
        if (this.goalValueLabel) {
            this.goalValueLabel.fontSize = basic ? 24 : 18;
            this.goalValueLabel.lineHeight = basic ? 28 : 21;
        }
        this._goalRatio = null;
        this._lastProgress = -1;
    }

    onDisable(): void {
        if (this.progressFill) Tween.stopAllByTarget(this.progressFill);
    }

    setGoal(visible: boolean, text = '', value = ''): void {
        setActive(this.goalCard, visible);
        setActive(this.levelLabel?.node ?? null, !visible);
        if (!visible) return;
        setLabel(this.goalLabel, text);
        setLabel(this.goalValueLabel, value);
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
        const mode = this.titleLabel?.node.parent;
        if (mode) {
            setPos(mode, visible ? 242 : 159, 53);
            mode.setScale(visible ? 0.65 : 1, 1, 1);
        }
    }
}
