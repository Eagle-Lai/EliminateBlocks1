/**
 * 关卡 / 残局目标进度（纯逻辑）。
 * 6 类目标：score / rows / color / special / burst / stone。
 * HUD 每帧只在数值变化时刷新，这里负责"算一次、缓存"。
 */
import type { GoalType } from '../config/GameTuning';
import type { BlockData, BlockKind } from './BoardModel';

export interface GoalDef {
    type: GoalType;
    target: number;
    /** color 目标的目标色 */
    color?: number;
}

export interface TrackedGoal {
    type: GoalType | 'cells' | 'dual';
    target: number;
    color?: number;
    /** 双目标的 target 是格数，scoreTarget 是分数。 */
    scoreTarget?: number;
}

export interface GoalSnapshot {
    type: TrackedGoal['type'];
    cleared: number;
    score: number;
    target: number;
    value: number;
    ratio: number;
    done: boolean;
}

const COLOR_NAMES = ['草莓', '蜜橙', '青柠', '汽水', '葡萄'];

export class GoalTracker {
    private _value = 0;
    private _score = 0;
    private _cleared = 0;

    constructor(readonly goal: TrackedGoal) {}

    get value(): number {
        return this.goal.type === 'cells' || this.goal.type === 'dual' ? this._cleared : this._value;
    }

    get target(): number {
        return this.goal.target;
    }

    get done(): boolean {
        return this.value >= this.target &&
            (this.goal.type !== 'dual' || this.score >= this.goal.scoreTarget!);
    }

    get ratio(): number {
        if (this.goal.target <= 0) return 1;
        const primary = this.value / this.target;
        return Math.max(0, Math.min(1, primary, this.goal.type === 'dual' ? this.score / this.goal.scoreTarget! : 1));
    }

    reset(): void {
        this._value = 0;
        this._score = 0;
        this._cleared = 0;
    }

    restore(snapshot: GoalSnapshot): void {
        this._value = snapshot.value;
        this._cleared = snapshot.cleared;
        this._score = snapshot.score;
    }

    /** 同步总分（score 目标用） */
    syncScore(score: number): void {
        this._score = score;
        if (this.goal.type === 'score') this._value = score;
    }

    get cleared(): number { return this._cleared; }

    get score(): number {
        return this._score;
    }

    /** 一次消除：统计颜色格与石块 */
    onPop(removed: readonly BlockData[], stoneDamageBonus = 0): void {
        this._cleared += removed.length;
        if (this.goal.type === 'color') {
            const color = this.goal.color ?? 0;
            for (const b of removed) {
                if (b.kind === 'stone') continue;
                if (b.type === color) this._value++;
            }
        } else if (this.goal.type === 'stone') {
            for (const b of removed) {
                if (b.kind === 'stone') this._value += 1 + stoneDamageBonus;
            }
        }
    }

    onRowClear(rows: number): void {
        if (this.goal.type === 'rows') this._value += rows;
    }

    onSpecialCreated(count = 1): void {
        if (this.goal.type === 'special') this._value += count;
    }

    onBurst(count = 1): void {
        if (this.goal.type === 'burst') this._value += count;
    }

    snapshot(): GoalSnapshot {
        return {
            type: this.goal.type,
            target: this.goal.target,
            value: this.value,
            score: this.score,
            cleared: this.cleared,
            ratio: this.ratio,
            done: this.done,
        };
    }

    levelLines(): string[] {
        const { type, target, scoreTarget } = this.goal;
        const cells = this.cleared >= target ? `已完成 · 消除 ${target} 格` : `还需消除 ${target - this.cleared} 格`;
        if (type === 'cells') return [cells];
        const threshold = type === 'dual' ? scoreTarget! : target;
        const score = `${this.score >= threshold ? '已完成 · ' : ''}得分 ${this.score.toLocaleString('en-US')} / ${threshold.toLocaleString('en-US')}`;
        return type === 'dual' ? [cells, score] : [score];
    }

    /** HUD 文案："目标 3200" / "消 8 行" / "清 12 个蜜橙" / "造 4 个特殊糖" / "糖爆 2 次" / "清 10 块霜石" */
    text(): string {
        const t = this.goal.target;
        switch (this.goal.type) {
            case 'score':
                return `目标 ${t}`;
            case 'rows':
                return `消 ${t} 行`;
            case 'color':
                return `清 ${t} 个${COLOR_NAMES[this.goal.color ?? 0] ?? '同色'}`;
            case 'special':
                return `造 ${t} 个特殊糖`;
            case 'burst':
                return `糖爆 ${t} 次`;
            case 'stone':
                return `清 ${t} 块霜石`;
            default:
                return `目标 ${t}`;
        }
    }

    /** 进度文案："3/8" */
    progressText(): string {
        const v = Math.min(this.goal.type === 'score' ? this._score : this._value, this.goal.target);
        return `${v}/${this.goal.target}`;
    }
}

/** 目标定义合法性（内容表校验用） */
export function validateGoal(goal: GoalDef): string | null {
    if (!goal || ['score', 'rows', 'color', 'special', 'burst', 'stone'].indexOf(goal.type) < 0) return '未知目标';
    if (!Number.isInteger(goal.target) || goal.target <= 0) return `目标值必须为正：${goal.type}=${goal.target}`;
    if (goal.type === 'color' && (!Number.isInteger(goal.color) || goal.color < 0 || goal.color > 4)) {
        return `color 目标缺少合法颜色：${goal.color}`;
    }
    return null;
}

export function goalKindLabel(kind: BlockKind): string {
    return kind === 'stone' ? '霜石' : kind === 'brittle' ? '脆霜' : '方块';
}
