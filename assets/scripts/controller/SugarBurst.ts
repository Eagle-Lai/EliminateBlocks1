/**
 * 糖爆：蓄力 → 目标色脉冲 → 清除 → 下落 → 再结算 → 归零。
 * 不增加 lockCount、不免疫堆顶。
 */
import type { BurstPool } from '../fx/BurstPool';
import { applyBurst } from '../core/Simulator';
import { SugarEnergy } from '../core/SugarEnergy';
import { TUNING } from '../config/GameTuning';
import { THEME } from '../config/ThemeConfig';
import { wait } from '../utils/Anim';
import { audio } from '../service/AudioService';
import { haptic } from '../service/HapticService';
import type { RunContext } from '../app/RunContext';
import type { BoardModel } from '../core/BoardModel';
import type { GameScreenView } from '../view/GameScreenView';
import type { ResolvePresenter } from './ResolvePresenter';
import type { ScoreService } from '../core/ScoreService';

export class SugarBurst {
    constructor(
        private readonly view: GameScreenView,
        private readonly model: BoardModel,
        private readonly score: ScoreService,
        private readonly presenter: ResolvePresenter,
        private readonly pool: BurstPool,
    ) {}

    /** @param color 指定色（Lv3）；null 用最多颜色 */
    async run(run: RunContext, color: number | null = null): Promise<void> {
        if (!run.sugar.full) return;
        const level = run.sugar.consume();
        run.burstsUsed++;
        run.recorder?.recordBurst(level);

        audio.play('sugar_burst');
        haptic.medium();
        this.view.banner?.show(`${level} 级糖爆`, 'level');
        await wait(TUNING.sugar.slowMoMs);

        run.token.throwIfCancelled();
        const target = color ?? SugarEnergy.targetColor(this.model);
        const tint = THEME.blockColors[target];
        const board = this.view.board;
        if (board) {
            this.view.flashArena(3, tint);
            await wait(TUNING.sugar.chargePulseMs);
            run.token.throwIfCancelled();
        }
        const radius = level >= 2 ? TUNING.sugar.burstRadius + run.mods.burstRadiusBonus : 0;
        const removed = applyBurst(this.model, target, radius, blocks => run.recordCleared(blocks), run.mutation?.dir ?? 1);
        const bonus = Math.round(removed.length * 5 * level * run.mods.burstScoreMul * run.mods.scoreMul);
        this.score.add(bonus);
        this.view.hud?.setScore(this.score.score);

        if (board && removed.length) {
            const count = Math.min(removed.length, level + 1);
            for (let i = 0; i < count; i++) {
                const cell = removed[Math.floor((i + 0.5) * removed.length / count)];
                const pos = board.cellToLocal(cell.r, cell.c);
                this.pool.play('burstFx', pos.x, pos.y, 680, {
                    cell: board.cell, span: 3, tier: level, color: tint, highlight: THEME.clearGold,
                    wings: level === 3 && i === Math.floor(count / 2),
                });
            }
            const middle = removed[Math.floor(removed.length / 2)];
            const anchor = board.cellToLocal(middle.r, middle.c);
            this.view.flyScoreStars(anchor, 3, THEME.clearGold, level === 3);
            this.view.floats?.spawn(`+${bonus}`, anchor, THEME.clearGold, level);
        }
        run.goal?.onBurst(1);
        run.goal?.syncScore(this.score.score);

        const fogRows = run.mutation?.fogRows ?? 0;
        await this.view.board?.rebuild(this.model, TUNING.settle.dropMs, { fogRows });
        run.token.throwIfCancelled();
        this.presenter.prepare(run.config.specials);
        await this.presenter.run(run, 'burst');
        run.token.throwIfCancelled();
        this.view.sugarRail?.setValue(0);
        run.deferredLocks = 0;
    }
}
