import assert from 'node:assert/strict';
import { RunBootstrapper } from '../assets/scripts/controller/RunBootstrapper';
import { BoardModel } from '../assets/scripts/core/BoardModel';
import { collides, findDropY } from '../assets/scripts/core/CollisionService';
import { drawStage, progressStage, selectThreshold, variation } from '../assets/scripts/core/ProgressivePieces';
import { packDailyQueue, unpackDailyQueue } from '../assets/scripts/core/DailyPuzzle';
import { PieceFactory } from '../assets/scripts/core/PieceFactory';
import { QueuePieceSource, type PieceSpec } from '../assets/scripts/core/PieceSource';
import { tryRotate } from '../assets/scripts/core/Rotator';
import { placementsFor } from '../assets/scripts/core/Solver';
import { simulateLock, simulateSettle } from '../assets/scripts/core/Simulator';
import { InputRecorder, isReplayData, trimReplay, replayBytes } from '../assets/scripts/core/InputRecorder';
import { ReplayPlayer } from '../assets/scripts/core/ReplayPlayer';
import { endlessConfig } from '../assets/scripts/app/GameMode';
import { Rng } from '../assets/scripts/utils/Rng';
import { TUNING } from '../assets/scripts/config/GameTuning';
import { endlessRiseRow, endlessRiseEvents, endlessRisePreview, nextEndlessRise } from '../assets/scripts/core/EndlessPressure';
import { settleFragments } from '../assets/scripts/core/GravityResolver';

function custom(triples: number[][]): PieceSpec {
    return { shape: -1, color: triples[0][2], cells: triples.map(([r,c,color]) => ({ r, c, color })) };
}
const threshold = { score: 500, locks: 10 };
assert.equal(drawStage(threshold, 499, 9, 0), -1);
for (const [score, locks] of [[500,9],[499,10],[500,10],[700,11]]) assert.equal(drawStage(threshold,score,locks,1),1);
const thresholds = new Set(Array.from({length: 500}, (_,i) => selectThreshold(i,TUNING.progressive.endless).locks));
assert.deepEqual([...thresholds].sort((a,b) => a-b), [8,9,10,11,12]);
const config = endlessConfig(89);
assert.deepEqual([...new Set(Array.from({ length: 500 }, (_, i) => endlessConfig(i).threshold!.locks))].sort((a,b) => a-b), [8,9,10]);
const rises = [16,26,36,46,54,62,70,78,86,92,98,104];
for (let lock = 1; lock <= 104; lock++) {
    const rise = nextEndlessRise(lock, null);
    assert.equal(rise.lock, rises.find(n => n >= lock));
    const row = endlessRiseRow(11, 10, rise);
    const blocks = row.filter(Boolean);
    assert.equal(10 - blocks.length, rise.lock < 86 ? 3 : 2);
    assert.deepEqual(new Set(blocks.map(b => b!.type)), new Set([0,1,2,3,4]));
    assert.ok(blocks.every(b => !b!.kind && !b!.anchored && b!.stoneColor === undefined));
    assert.deepEqual(row, endlessRiseRow(11, 10, rise));
}
for (const revivedAt of [1,16,24,36,55,61,100]) {
    assert.ok(nextEndlessRise(revivedAt + 1, revivedAt).lock >= revivedAt + 7);
}
assert.equal(nextEndlessRise(31, 30).lock, 46);
for (const revive of [null, 22, 49, 82]) {
    const rng = new Rng(19);
    const before = rng.getState();
    for (let locks = 0; locks < 110; locks++) {
        const rise = nextEndlessRise(locks + 1, revive);
        const preview = endlessRisePreview(19, 10, locks, revive);
        const remaining = rise.lock - locks;
        if (remaining > TUNING.endlessPressure.previewLocks) assert.equal(preview, null);
        else {
            const board = new BoardModel(10, 16);
            endlessRiseEvents(board, 19, rise.lock, revive);
            const gaps = board.grid[15].flatMap((block, col) => block ? [] : [col]);
            assert.deepEqual(preview, { remaining, gaps });
        }
    }
    assert.equal(rng.getState(), before);
}

const riseBoard = new BoardModel(10, 16);
endlessRiseEvents(riseBoard, 11, 78, null);
const earlyBlocks = riseBoard.grid[15].filter(Boolean);
assert.equal(earlyBlocks.length, 7);
assert.deepEqual(endlessRiseEvents(riseBoard, 11, 85, null), []);
endlessRiseEvents(riseBoard, 11, 86, null);
assert.deepEqual(riseBoard.grid[14].filter(Boolean), earlyBlocks);
const newBlocks = riseBoard.grid[15].filter(Boolean);
assert.equal(newBlocks.length, 8);
assert.equal(new Set([...newBlocks, ...earlyBlocks].map(b => b!.pid)).size, 15);
const riseGravity = new BoardModel(3, 4);
riseGravity.set(2, 0, newBlocks[0]);
riseGravity.set(2, 1, newBlocks[1]);
riseGravity.set(3, 0, { type: 0, pid: 1 });
settleFragments(riseGravity);
assert.equal(riseGravity.get(2, 0), newBlocks[0]);
assert.equal(riseGravity.get(3, 1), newBlocks[1]);

const floating = BoardModel.fromPattern(['0...', '....', 'FS..', '....', '....']);
settleFragments(floating);
assert.equal(floating.dump(), ['....', '0...', 'F...', '....', '.S..'].join('\n'));
const chipped = BoardModel.fromPattern(['S..F.', '...F.', '.000.', '.....']);
simulateSettle(chipped);
assert.equal(chipped.dump(), ['...F.', '.....', '.....', 'S....'].join('\n'));
const fullFrostRow = BoardModel.fromPattern(['F...', '....', 'F01S', '....']);
assert.equal(simulateSettle(fullFrostRow).rows, 1);
assert.equal(fullFrostRow.dump(), ['....', 'F...', '....', '....'].join('\n'));
for (const mode of ['daily','level'] as const) {
    for (const [locks,stage] of [[0,0],[24,0],[25,1],[50,2],[75,3],[100,3]]) {
        assert.equal(progressStage({...config, mode, moveLimit:100},9000,locks,locks/100),stage);
    }
}

// Exercise the real source selection at both sides of each probability cutoff.
for (const mode of ['endless', 'level'] as const) {
    const { run, source } = RunBootstrapper.create({ ...config, mode });
    const chances = mode === 'endless' ? [0.30, 0.35, 0.40, 0.45] : [0.20, 0.25, 0.30, 0.35];
    for (const [stage, chance] of chances.entries()) {
        run.rng.next = () => chance - 0.000001;
        assert.equal(source.next(stage)!.shapeIndex, -1);
        run.rng.next = () => chance;
        assert.ok(source.next(stage)!.shapeIndex >= 0);
    }
    for (const [locks, pressureChance] of [[10,0.40],[29,0.40],[30,0.50],[59,0.50],[60,0.60],[120,0.60]]) {
        for (const stage of [0,3]) {
            const chance = mode === 'endless' ? pressureChance : chances[stage];
            run.rng.next = () => chance - 0.000001;
            assert.equal(source.next(stage, locks)!.shapeIndex, -1);
            run.rng.next = () => chance;
            assert.ok(source.next(stage, locks)!.shapeIndex >= 0);
        }
    }
}

// A row with frost can still score. Candidate checks leave the original board and RNG intact.
const rowAssistBoard = BoardModel.fromPattern([...Array(15).fill('..........'), 'FF..FFFFFF']);
const rowAssistSnapshot = rowAssistBoard.clone();
const baseRng = new Rng(7);
const assistRng = new Rng(7);
const baseDraw = new PieceFactory(baseRng, 10, 5, [], 16, 'endless');
const assistDraw = new PieceFactory(assistRng, 10, 5, [], 16, 'endless');
baseDraw.restore(2);
assistDraw.restore(2);
const canClearRow = (piece: ReturnType<PieceFactory['next']>) => placementsFor(rowAssistBoard, piece).some(({ cells, x, y }) =>
    simulateLock(rowAssistBoard.clone(), cells, x, y, piece.color, piece.pid).rows > 0);
assert.equal(canClearRow(baseDraw.next(-1, 1)), false);
const rowAssistPiece = assistDraw.next(-1, 1, { board: rowAssistBoard, minGroupSize: 3 });
assert.ok(canClearRow(rowAssistPiece));
assert.equal(rowAssistPiece.pid, 3);
assert.equal(assistRng.getState(), baseRng.getState());
assert.deepEqual(rowAssistBoard.grid, rowAssistSnapshot.grid);

const bar = custom([[0,0,0],[0,1,1]]);
const square = custom([[0,0,0],[0,1,1],[1,0,2],[1,1,3]]);
const board = new BoardModel(10,16);
for (const spec of [bar, square]) {
    const p = QueuePieceSource.build(spec,10,1);
    const copy = p.clone();
    for (let rot = 0; rot < 4; rot++) assert.ok(tryRotate(p,board));
    assert.deepEqual(p,copy);
    assert.notEqual(p.cells[0],copy.cells[0]);
    const options = placementsFor(board,spec).filter(p => p.x === 2);
    assert.deepEqual(options.map(o => o.rotation),[0,1,2,3]);
    const orientation = spec === bar ? 2 : 1;
    const landing = options[orientation];
    const locked = board.clone();
    simulateLock(locked,landing.cells,2,landing.y,p.color,41);
    assert.equal(locked.get(landing.y,2)?.type,spec === bar ? 1 : 2);
    assert.equal(locked.get(landing.y,2)?.pid,41);
}

const unit = custom([[5,-2,1]]);
const ring = custom([[0,0,0],[0,1,1],[0,2,2],[1,0,0],[1,2,1],[2,0,0],[2,1,1],[2,2,2]]);
const raised = QueuePieceSource.build(unit,10,1);
assert.deepEqual(raised.cells,[{r:0,c:0,color:1}]);
assert.equal(QueuePieceSource.build(ring,10,2).cells.length,8);
for (const bad of [custom([[0,0,0],[1,1,0]]),custom([[0,0,0],[0,0,1]]),custom([[0,0,5]]),
    custom([[0.1,0,0]]),{...bar,x:9},{shape:-1,color:0,cells:[]}]) {
    assert.throws(() => QueuePieceSource.build(bad,10,3));
}
assert.throws(() => new PieceFactory(new Rng(8),10,0));
for (const spec of [bar,ring,unit,{...square,x:3}]) {
    const queue = [{shape:0,color:2},spec];
    assert.deepEqual(unpackDailyQueue(packDailyQueue(queue)),queue);
}
assert.deepEqual(unpackDailyQueue('0213'),[{shape:0,color:2},{shape:1,color:3}]);

const narrow = new BoardModel(3,6);
const atWall = QueuePieceSource.build(bar,3,1);
atWall.x = 1;
atWall.y = 3;
for (let r = 0; r < 6; r++) for (let c = 0; c < 3; c++) narrow.set(r,c,{type:2,pid:7});
const pose = atWall.clone();
assert.equal(tryRotate(atWall,narrow),false);
assert.deepEqual(atWall,pose);
const cavern = new BoardModel(4,6);
cavern.set(2,1,{type:1,pid:7});
assert.equal(findDropY(cavern,raised.cells,1,0),1);
assert.equal(collides(cavern,raised.cells,1,3),false);
assert.equal(findDropY(cavern,raised.cells,2,0),5);

// Clear both completed rows together before settling the surviving pieces.
// Their removal joins three distinct sources vertically and triggers a second scan.
const shifted = BoardModel.fromPattern(['0...','1230','0...','2103','0...']);
const event = simulateSettle(shifted);
assert.equal(event.rows,2);
assert.equal(event.removedCells,11);
assert.equal(event.gain,460);
assert.equal(shifted.blockCount(),0);
const rowBridge = BoardModel.fromPattern(['1.2.', '....', '0123', '..2.']);
assert.equal(simulateSettle(rowBridge).rows, 1);
assert.equal(rowBridge.dump(), ['....', '....', '..2.', '1.2.'].join('\n'));
const matchFirst = BoardModel.fromPattern(['..1.','0001','....']);
assert.equal(simulateSettle(matchFirst).rows,0);
assert.equal(matchFirst.get(2,2)?.type,1);
assert.equal(matchFirst.get(2,3)?.type,1);

// The right end touches a three-cell pillar. The other end stays over the trench.
const uneven = BoardModel.fromPattern(['.....','.....','...1.','...2.','00.1.']);
const overhang = [{ r: 0, c: 0, color: 0 }, { r: 0, c: 1, color: 2 }];
const landing = findDropY(uneven, overhang, 2, 0);
assert.equal(landing, 1);
const settled = simulateLock(uneven, overhang, 2, landing, 0, 8);
assert.equal(settled.gain, 0);
assert.equal(settled.removedCells, 0);
assert.equal(uneven.get(1, 2)?.pid, 8);
assert.equal(uneven.get(4, 2), null);
assert.equal(uneven.get(1, 3)?.pid, 8);
assert.equal(uneven.get(1, 3)?.type, 2);
assert.equal(uneven.blockCount(), 7);

for (const length of [7,10]) {
    const line = BoardModel.fromPattern(['0'.repeat(length)]);
    const res = simulateSettle(line);
    assert.equal(res.gain,length*20);
    assert.equal(res.specials,0);
}

const rng = new Rng(117);
for (let i = 0; i < 500; i++) {
    const palette = 1+i%5;
    const spec = variation(rng,i%4,palette,2,3);
    const piece = QueuePieceSource.build(spec,2,i,3,palette);
    assert.ok(piece.cells.length <= 6 && piece.width <= 2 && piece.height <= 3);
}

const trace = new InputRecorder(712,'endless',board.dump().split('\n'),'progressive-test',threshold);
// Preserve old gray stone frames and record color-only changes at the same coordinates.
board.set(4, 1, { type: -1, pid: -1, kind: 'stone' });
board.set(4, 2, { type: -1, pid: -1, kind: 'stone', stoneColor: 0 });
for (let i = 0; i < 100; i++) {
    const cells = square.cells!.map(p => ({ ...p }));
    trace.recordLock({ ...square, cells, x:0, y:8, rotation:0 });
    cells[0].color = 4;
    for (const p of square.cells!) board.set(8+p.r,p.c,{type:p.color,pid:i+1});
    if (i === 1) board.set(4, 1, { type: -1, pid: -1, kind: 'stone', anchored: true });
    if (i === 2) board.set(4, 1, { type: -1, pid: -1, kind: 'stone', anchored: true, stoneColor: 3 });
    trace.recordFrame(board,0);
}
const data = trace.finalize(0);
assert.equal(ReplayPlayer.renderAt(data, 1).board.get(4, 1)?.anchored, undefined);
assert.equal(ReplayPlayer.renderAt(data, 2).board.get(4, 1)?.anchored, true);
assert.equal(ReplayPlayer.renderAt(data, 2).board.get(4, 1)?.stoneColor, undefined);
assert.equal(ReplayPlayer.renderAt(data, 3).board.get(4, 1)?.stoneColor, 3);
assert.equal(ReplayPlayer.renderAt(data, 3).board.get(4, 2)?.stoneColor, 0);
assert.ok(isReplayData(data) && ReplayPlayer.verify(data));
const trimmed = trimReplay(data,4000);
assert.ok(trimmed.partial && replayBytes(trimmed)<=4000 && isReplayData(trimmed) && ReplayPlayer.verify(trimmed));
assert.equal(ReplayPlayer.simulate(trimmed).locks,100);
assert.equal(ReplayPlayer.simulate(trimmed).dump,board.dump());
assert.deepEqual(ReplayPlayer.renderAt(trimmed, trimmed.actions.length).board.grid, board.grid);
assert.equal(isReplayData({...data, actions:[{...data.actions[0],cells:[{r:0,c:0,color:6}]}],frames:[data.frames![0]]}), false);
console.log('渐进骨牌通过：门槛、四向轮廓、逐格旋转、带色落点、空洞与满行、固定队列、截短回放');
