import type { GameModeKind } from '../app/GameMode';
import { QueuePieceSource, type PieceDrawContext, type PieceSpec } from './PieceSource';
import { SHAPES, shapeHeight, shapeWidth } from '../config/PieceShapeTable';
import { TUNING } from '../config/GameTuning';
import { endlessVariationChance, variation } from './ProgressivePieces';
import type { BoardModel } from './BoardModel';
import type { PieceModel } from './PieceModel';
import { placementsFor } from './PiecePlacement';
import { findGroups } from './MatchFinder';
import { writePiece } from './Simulator';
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

    next(stage = -1, completedLocks = 0, context?: PieceDrawContext): PieceModel {
        return this.create(stage, completedLocks, context);
    }

    create(stage = -1, completedLocks = 0, context?: PieceDrawContext): PieceModel {
        const fixed = this.prefix[this._seq];
        if (fixed) {
            if (stage < 0 && fixed.cells) throw Error('Variation before threshold');
            return this.build(fixed);
        }

        const endlessChance = this.mode === 'endless' ? endlessVariationChance(completedLocks + 1) : undefined;
        const chance = endlessChance ?? this.variationChances[stage];
        const isVariation = stage >= 0 && this.rng.next() < chance;
        const piece = this.build(this.sample(this.rng, stage, isVariation));
        return this.mode === 'endless' && context ? this.assist(piece, stage, isVariation, context) : piece;
    }

    createByShape(shapeIndex: number, color = 0): PieceModel {
        return this.build({ shape: shapeIndex, color });
    }

    private sample(rng: Rng, stage: number, isVariation: boolean): PieceSpec {
        return isVariation ? variation(rng, stage, this.colorCount, this.cols, this.rows)
            : { shape: rng.pick(this.available), color: rng.int(this.colorCount) };
    }

    private assist(piece: PieceModel, stage: number, isVariation: boolean, context: PieceDrawContext): PieceModel {
        const { board, minGroupSize } = context;
        const { chance, extraCandidates } = TUNING.endlessDrawAssist;
        // 辅助抽样单独使用随机流，保持主随机流供原有发牌和天赋使用。
        const rng = new Rng(this.rng.getState() ^ piece.pid);
        if (rng.next() >= chance || !board.grid.some(row => row.some(Boolean))) return piece;

        const probe = board.clone();
        if (hasScoringPlacement(board, probe, piece, minGroupSize)) return piece;
        for (let i = 0; i < extraCandidates; i++) {
            const spec = this.sample(rng, stage, isVariation);
            const candidate = QueuePieceSource.build(spec, this.cols, piece.pid, this.rows, this.colorCount);
            if (hasScoringPlacement(board, probe, candidate, minGroupSize)) return candidate;
        }
        return piece;
    }

    private build(spec: PieceSpec): PieceModel {
        const piece = QueuePieceSource.build(spec, this.cols, this._seq + 1, this.rows, this.colorCount);
        this._seq++;
        return piece;
    }
}

function hasScoringPlacement(board: BoardModel, probe: BoardModel, piece: PieceModel, minGroupSize: number): boolean {
    for (const { cells, x, y } of placementsFor(board, piece)) {
        writePiece(probe, cells, x, y, piece.color, piece.pid, 1);
        const scores = cells.some(cell => probe.grid[y + cell.r].every(Boolean)) ||
            findGroups(probe, minGroupSize, TUNING.rules.requireTwoPieces, ['stone', 'brittle'])
                .some(group => group.cells.some(({ r, c }) => !board.get(r, c)));
        for (const cell of cells) probe.set(y + cell.r, x + cell.c, null);
        if (scores) return true;
    }
    return false;
}
