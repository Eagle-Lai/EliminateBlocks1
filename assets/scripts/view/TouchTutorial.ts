import { Label, Node, Sprite, UITransform, UIOpacity, Vec3 } from 'cc';
import { rotateCellsClockwise, shapeHeight, shapeWidth } from '../config/PieceShapeTable';
import { TUNING } from '../config/GameTuning';
import { BoardInput } from '../controller/BoardInput';
import { UIButton } from '../ui/UIButton';
import type { LayoutInfo } from '../ui/LayoutAdapter';
import type { GameScreenView } from './GameScreenView';

const { cols: COLS, rows: ROWS } = TUNING.board;
const OPENING = [{ r: 0, c: 1 }, { r: 1, c: 0 }, { r: 1, c: 1 }, { r: 1, c: 2 }];
const HINTS = ['左右拖动，移动落块', '轻点屏幕，旋转落块', '按住屏幕，加速下落', '点「直落」，立即落到底'];

export class TouchTutorial {
    readonly root: Node;
    private readonly input: BoardInput;
    private readonly piece: Node;
    private readonly gesture: Node;
    private readonly hand: Node;
    private readonly ripple: Node;
    private readonly rippleAlpha: UIOpacity;
    private readonly instruction: Node;
    private readonly hint: Label;
    private readonly progress: Label;
    private readonly shade: UITransform[];
    private readonly drop: UIButton;
    private readonly pad: Node;
    private readonly dropPosition: Vec3;
    private readonly targetLayer: Node;
    private readonly hiddenLayers: Node[] = [];
    private layoutInfo!: LayoutInfo;
    private cell = 60;
    private cells = OPENING;
    private col = 3;
    private row = 4;
    private step = 0;
    private moved = false;
    private softSteps = 0;
    private acc = 0;
    private landed = false;
    private phaseMs = 0;

    constructor(private readonly view: GameScreenView, private readonly finish: () => void) {
        const root = this.root = view.tutorialHost!;
        this.piece = root.getChildByName('PracticePiece')!;
        this.gesture = root.getChildByName('Gesture')!;
        this.hand = this.gesture.getChildByName('Hand')!;
        this.ripple = this.gesture.getChildByName('Ripple')!;
        this.rippleAlpha = this.ripple.getComponent(UIOpacity) ?? this.ripple.addComponent(UIOpacity);
        this.instruction = root.getChildByName('Instruction')!;
        this.hint = this.instruction.getChildByName('Hint')!.getComponent(Label)!;
        this.progress = this.instruction.getChildByName('Progress')!.getComponent(Label)!;
        const shade = root.getChildByName('Shade')!;
        this.shade = ['Top', 'Bottom', 'Left', 'Right', 'Spot'].map(n =>
            shade.getChildByName(n)!.getComponent(UITransform)!);
        this.drop = view.pad!.dropBtn!;
        this.pad = this.drop.node.parent!;
        this.dropPosition = this.drop.node.position.clone();
        this.targetLayer = root.getChildByName('Target')!;
        root.getChildByName('Skip')!.getComponent(UIButton)!.onClick = finish;
        root.getChildByName('RestartGuide')!.getComponent(UIButton)!.onClick = () => this.open();
        this.input = new BoardInput(root, () => this.cell, {
            canInput: () => root.activeInHierarchy,
            gravityDir: () => 1,
            onMove: dx => {
                if (this.step !== 0 || !dx) return;
                const col = Math.max(0, Math.min(COLS - shapeWidth(this.cells), this.col + dx));
                if (col === this.col) return;
                this.col = col;
                this.moved = true;
                this.draw();
            },
            onRotate: () => {
                if (this.step !== 1) return;
                this.cells = rotateCellsClockwise(this.cells);
                this.col = Math.min(this.col, COLS - shapeWidth(this.cells));
                this.showStep(2);
            },
            onRelease: () => {
                if (this.step === 0 && this.moved) this.showStep(1);
                else if (this.step === 2 && this.softSteps >= 2) this.showStep(3);
                else if (this.step === 2) this.acc = 0;
            },
        });
    }

    layout(layout: LayoutInfo): void {
        this.layoutInfo = layout;
        this.cell = layout.cell;
        this.root.getComponent(UITransform)!.setContentSize(layout.width, layout.height);
        const help = this.view.hud!.helpBtn!.node;
        this.root.getChildByName('RestartGuide')!.setWorldPosition(help.worldPosition);
        const helpPos = this.root.getComponent(UITransform)!.convertToNodeSpaceAR(help.worldPosition);
        const skip = this.root.getChildByName('Skip')!;
        const gap = (help.getComponent(UITransform)!.width + skip.getComponent(UITransform)!.width) / 2 + 14;
        skip.setPosition(helpPos.x + gap, helpPos.y);
        for (const block of this.piece.children) block.getComponent(UITransform)!.setContentSize(this.cell, this.cell);
        this.draw();
    }

    open(): void {
        this.input.cancel();
        if (!this.root.active) {
            // Borrow only the board surface. The settled pile, fog and live piece return together.
            for (const node of [this.view.piece!.node, this.view.board!.blockLayer, this.view.board!.fogLayer]) {
                if (node?.active) {
                    this.hiddenLayers.push(node);
                    node.active = false;
                }
            }
        }
        this.root.active = true;
        this.cells = OPENING;
        this.col = 3;
        this.row = 4;
        this.moved = false;
        this.softSteps = 0;
        this.landed = false;
        this.acc = 0;
        this.showStep(0);
    }

    private returnDrop(): void {
        this.targetLayer.active = false;
        if (this.drop.node.parent !== this.targetLayer) return;
        this.drop.node.setParent(this.pad);
        this.drop.node.setPosition(this.dropPosition);
    }

    private showStep(index: number): void {
        this.step = index;
        this.phaseMs = 0;
        this.progress.string = `操作指引  ·  ${index + 1} / 4`;
        this.hint.string = HINTS[index];
        if (index === 3) {
            // Activate after reparenting so Cocos sorts this button ahead of the full-screen input layer.
            this.drop.node.setParent(this.targetLayer, true);
            this.targetLayer.active = true;
        } else {
            this.returnDrop();
        }
        this.gesture.active = true;
        this.draw();
    }

    dropPracticePiece(): void {
        if (this.step !== 3 || this.landed) return;
        this.landed = true;
        this.acc = 0;
        this.row = ROWS - shapeHeight(this.cells);
        this.draw();
        this.gesture.active = false;
    }

    private draw(): void {
        const layout = this.layoutInfo;
        if (!layout) return;
        const ui = this.root.getComponent(UITransform)!;
        const center = ui.convertToNodeSpaceAR(this.view.boardHost!.worldPosition);
        const cell = this.cell;
        const w = shapeWidth(this.cells), h = shapeHeight(this.cells);
        const x = center.x + (this.col + w / 2 - COLS / 2) * cell;
        const y = center.y + (ROWS / 2 - this.row - h / 2) * cell;
        this.piece.setPosition(x, y);
        this.cells.forEach((c, i) => this.piece.children[i].setPosition(
            (c.c + 0.5 - w / 2) * cell, (h / 2 - c.r - 0.5) * cell));

        let focusX = x, focusY = y;
        let rx = (w / 2 + (this.step === 0 ? 1.8 : 1.15)) * cell;
        let ry = (h / 2 + 1.05) * cell;
        let textY = y - 3.65 * cell;
        if (this.step === 2) textY = center.y + layout.boardH / 2 - 1.15 * cell;
        if (this.step === 3) {
            const dropWorld = this.pad.getComponent(UITransform)!.convertToWorldSpaceAR(this.dropPosition);
            this.drop.node.setWorldPosition(dropWorld);
            const button = ui.convertToNodeSpaceAR(dropWorld);
            textY = button.y + 2.7 * cell;
            if (!this.landed) {
                const size = this.drop.node.getComponent(UITransform)!;
                focusX = button.x;
                focusY = button.y;
                rx = size.width * 0.8;
                ry = size.height * 0.98;
            }
        }
        this.spotlight(focusX, focusY, rx, ry);
        this.instruction.setPosition(0, textY);
        this.gesture.setPosition(focusX, focusY);
        this.animateHand();
    }

    /** Soft-edged window plus four matching flat fills cover the full visible play area. */
    private spotlight(x: number, y: number, rx: number, ry: number): void {
        const halfW = this.layoutInfo.width / 2, halfH = this.layoutInfo.height / 2;
        const left = Math.max(-halfW, x - rx), right = Math.min(halfW, x + rx);
        const bottom = Math.max(-halfH, y - ry), top = Math.min(halfH, y + ry);
        const rect = (ui: UITransform, l: number, b: number, r: number, t: number) => {
            ui.setContentSize(Math.max(0, r - l), Math.max(0, t - b));
            ui.node.setPosition((l + r) / 2, (b + t) / 2);
        };
        const [above, below, before, after, spot] = this.shade;
        rect(above, -halfW, top, halfW, halfH);
        rect(below, -halfW, -halfH, halfW, bottom);
        rect(before, -halfW, bottom, left, top);
        rect(after, right, bottom, halfW, top);
        rect(spot, x - rx, y - ry, x + rx, y + ry);
    }

    private animateHand(): void {
        const slide = this.step === 0, hold = this.step === 2, drop = this.step === 3;
        const t = (this.phaseMs % (hold ? 2000 : 1500)) / (hold ? 2000 : 1500);
        const contact = hold || slide ? t : Math.min(1, t * 2.6);
        const touch = Math.min(1, contact * 6, (1 - contact) * 5);
        // The fingertip is the sprite anchor, so the ripple stays at the point of contact.
        const dx = slide ? -Math.cos(t * Math.PI * 2) * this.cell * 0.9 : 0;
        const y = drop ? 6 : -this.cell * 0.18;
        const lift = (1 - touch) * 13;
        const scale = (1 - 0.12 * touch) * (drop ? -1 : 1);
        this.hand.setScale(scale, scale, 1);
        this.hand.setPosition(dx - (drop ? -lift : lift), y + (drop ? -lift : lift));
        const pulse = hold || slide ? t : Math.min(1, t * 1.8);
        const ringSize = 0.38 + pulse * (hold ? 1.15 : 0.82);
        this.ripple.setPosition(dx, y);
        this.ripple.setScale(ringSize, ringSize, 1);
        this.rippleAlpha.opacity = Math.round(230 * (1 - pulse));
    }

    update(ms: number): void {
        this.phaseMs += ms;
        this.animateHand();
        if (this.landed) {
            this.acc += ms;
            if (this.acc >= 350) this.finish();
        } else if (this.step === 2 && this.input.softDropping) {
            this.acc += ms;
            if (this.acc >= TUNING.input.softDropMs) {
                this.acc = 0;
                if (this.row < ROWS - shapeHeight(this.cells) - 1) {
                    this.row++;
                    this.softSteps++;
                    this.draw();
                }
                if (this.softSteps >= 2) this.hint.string = '松开手指，恢复正常速度';
            }
        }
    }

    cancelTouch(): void { this.input.cancel(); }

    close(): void {
        this.input.cancel();
        this.returnDrop();
        for (const node of this.hiddenLayers) node.active = true;
        this.hiddenLayers.length = 0;
        this.root.active = false;
    }

    destroy(): void { this.input.destroy(); }
}
