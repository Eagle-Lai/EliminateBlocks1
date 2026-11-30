/** A single touch owns the gesture until release, cancellation or piece lock. */
import { EventTouch, Node, isValid } from 'cc';
import { TUNING } from '../config/GameTuning';

export interface BoardInputHandlers {
    canInput: () => boolean;
    onMove: (dx: number, dy: number) => void;
    gravityDir: () => 1 | -1;
    onRotate: () => void;
    onRelease?: () => void;
}

export class BoardInput {
    private _drag: {
        id: number; x: number; y: number; sx: number; sy: number;
        moved: boolean; held: boolean; at: number;
    } | null = null;

    constructor(
        private readonly host: Node,
        private readonly cellSize: () => number,
        private readonly handlers: BoardInputHandlers,
    ) {
        this.host.on(Node.EventType.TOUCH_START, this._start, this);
        this.host.on(Node.EventType.TOUCH_MOVE, this._move, this);
        this.host.on(Node.EventType.TOUCH_END, this._end, this);
        this.host.on(Node.EventType.TOUCH_CANCEL, this._cancelTouch, this);
    }

    get softDropping(): boolean {
        const drag = this._drag;
        if (!drag || drag.moved || !this.handlers.canInput()) return false;
        if (Date.now() - drag.at >= TUNING.input.tapMaxMs) drag.held = true;
        return drag.held;
    }

    private _start(e: EventTouch): void {
        // Child controls own their touches, including when their action changes the screen.
        if (e.target !== this.host || this._drag || !this.handlers.canInput()) return;
        const { x, y } = e.getUILocation();
        this._drag = { id: e.getID(), x, y, sx: 0, sy: 0, moved: false, held: false, at: Date.now() };
    }

    private _move(e: EventTouch): void {
        const drag = this._drag;
        if (!drag || drag.id !== e.getID() || !this.handlers.canInput() || this.softDropping) return;
        const pos = e.getUILocation();
        const dx = (pos.x - drag.x) / this.cellSize();
        const dy = (drag.y - pos.y) / this.cellSize();
        if (Math.max(Math.abs(dx), Math.abs(dy)) > TUNING.input.tapMaxCellRatio) drag.moved = true;
        const tx = Math.round(dx);
        const dir = this.handlers.gravityDir();
        while (drag.sx !== tx) {
            const step = Math.sign(tx - drag.sx);
            this.handlers.onMove(step, 0);
            drag.sx += step;
        }
        while (drag.sy * dir < Math.round(dy) * dir) {
            this.handlers.onMove(0, dir);
            drag.sy += dir;
        }
    }

    private _end(e: EventTouch): void {
        const drag = this._drag;
        if (!drag || drag.id !== e.getID()) return;
        this._drag = null;
        if (!this.handlers.canInput()) return;
        const pos = e.getUILocation();
        const distance = Math.max(Math.abs(pos.x - drag.x), Math.abs(pos.y - drag.y));
        if (!drag.moved && !drag.held && Date.now() - drag.at < TUNING.input.tapMaxMs &&
            distance <= this.cellSize() * TUNING.input.tapMaxCellRatio) this.handlers.onRotate();
        this.handlers.onRelease?.();
    }

    private _cancelTouch(e: EventTouch): void {
        if (this._drag?.id === e.getID()) this.cancel();
    }

    cancel(): void {
        this._drag = null;
    }

    destroy(): void {
        this.cancel();
        if (!isValid(this.host, true)) return;
        this.host.off(Node.EventType.TOUCH_START, this._start, this);
        this.host.off(Node.EventType.TOUCH_MOVE, this._move, this);
        this.host.off(Node.EventType.TOUCH_END, this._end, this);
        this.host.off(Node.EventType.TOUCH_CANCEL, this._cancelTouch, this);
    }
}
