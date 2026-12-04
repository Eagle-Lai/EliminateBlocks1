import type { GameModeKind } from '../app/GameMode';
import { QueuePieceSource, type PieceSpec } from './PieceSource';
import { SHAPES, shapeHeight, shapeWidth } from '../config/PieceShapeTable';
import { TUNING } from '../config/GameTuning';
import { variation } from './ProgressivePieces';
import { endlessPressureTier } from './EndlessPressure';
import { PieceModel } from './PieceModel';
import { Rng } from '../utils/Rng';

export class PieceFactory {
    private _seq = 0;
    private readonly available: number[];
    private readonly variationChances: readonly number[];

    constructor(private readonly rng: Rng, private readonly cols: number,
        private readonly colorCount: number, private readonly prefix: readonly PieceSpec[] = [],
        private readonly rows: number = TUNING.board.rows, private readonly mode: GameModeKind = 'level') {
        this.variationChances = mode === 'endless' ? TUNING.progressive.endlessChance : TUNING.progressive.chance;
        if (!Number.isInteger(colorCount) || colorCount < 1 || colorCount > TUNING.board.colorCount) throw Error('Invalid palette');
        this.available = SHAPES.map((_,i) => i).filter(i =>
            shapeWidth(SHAPES[i].base) <= cols && shapeHeight(SHAPES[i].base) <= rows);
        if (!this.available.length) throw Error('No base piece fits this board');
    }

    get remaining(): number { return Infinity; }
    reset(): void { this._seq = 0; }
    capture(): number { return this._seq; }
    restore(state: number): void { this._seq = state; }
    get lastPid(): number { return this._seq; }

    next(stage = -1, completedLocks = 0): PieceModel { return this.create(stage, completedLocks); }

    create(stage = -1, completedLocks = 0): PieceModel {
        let spec = this.prefix[this._seq];
        if (spec && stage < 0 && spec.cells) throw Error('Variation before threshold');
        if (!spec) {
            const tier = this.mode === 'endless' ? endlessPressureTier(completedLocks + 1) : undefined;
            const chance = tier?.chance ?? this.variationChances[stage];
            spec = stage >= 0 && this.rng.next() < chance
                ? variation(this.rng, stage, this.colorCount, this.cols, this.rows)
                : { shape: this.rng.pick(this.available), color: this.rng.int(this.colorCount) };
        }
        return this.build(spec);
    }

    createByShape(shapeIndex: number, color = 0): PieceModel {
        return this.build({ shape: shapeIndex, color });
    }

    private build(spec: PieceSpec): PieceModel {
        const piece = QueuePieceSource.build(spec, this.cols, this._seq + 1, this.rows, this.colorCount);
        this._seq++;
        return piece;
    }
}
