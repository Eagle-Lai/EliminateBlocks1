/** 首页：Logo / 模式入口 / 金币 / 最高分。 */
import { _decorator, Label } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { UIManager } from '../ui/UIManager';
import { fmt, setLabel } from './ViewUtils';
import { WEEKLY, weeklyWindow } from '../core/WeeklyChallenge';
import { weeklyBest } from '../service/WeeklyResults';
const { ccclass, property } = _decorator;

export interface HomeHandlers {
    onEndless: () => void;
    onLevels: () => void;
    onDaily: () => void;
    onSettings: () => void;
    onWeekly: () => void;
    onLeaderboard: () => void;
}

@ccclass('HomeView')
export class HomeView extends UIView {
    @property(UIButton) endlessBtn: UIButton | null = null;
    @property(UIButton) levelsBtn: UIButton | null = null;
    @property(UIButton) dailyBtn: UIButton | null = null;
    @property(UIButton) settingsBtn: UIButton | null = null;
    @property(UIButton) weeklyBtn: UIButton | null = null;
    @property(UIButton) leaderboardBtn: UIButton | null = null;
    @property(Label) coinLabel: Label | null = null;
    @property(Label) bestLabel: Label | null = null;
    @property(Label) hintLabel: Label | null = null;

    @property(UIButton) coinBtn: UIButton | null = null;
    @property(Label) weeklyLabel: Label | null = null;
    @property(Label) recordLabel: Label | null = null;

    onOpen(data?: unknown): void {
        const info = data as { coins?: number; best?: number; dailyDone?: boolean } | undefined;
        this.setCoins(info?.coins ?? 0);
        this.setBest(info?.best ?? 0);
        const detail = this.dailyBtn?.node.getChildByName('ModeDetail')?.getComponent(Label);
        setLabel(detail ?? null, info?.dailyDone ? '今日已完成' : '今日待挑战');
        const now = Date.now();
        const days = Math.ceil((WEEKLY.closes - now) / 86400000);
        const status = weeklyWindow(now) ? '还剩 ' + days + ' 天' : now < WEEKLY.opens ? '即将开放' : '本期已结束';
        setLabel(this.weeklyLabel, '特殊方块 · ' + status);
        setLabel(this.recordLabel, weeklyBest().best.toLocaleString('en-US') + ' 分');
        if (this.coinBtn) this.coinBtn.onClick = () => void UIManager.instance?.toast('关卡通关获得金币，结算时可看视频再领金币');
    }

    bind(handlers: HomeHandlers): void {
        if (this.endlessBtn) this.endlessBtn.onClick = handlers.onEndless;
        if (this.levelsBtn) this.levelsBtn.onClick = handlers.onLevels;
        if (this.dailyBtn) this.dailyBtn.onClick = handlers.onDaily;
        if (this.weeklyBtn) this.weeklyBtn.onClick = handlers.onWeekly;
        if (this.leaderboardBtn) this.leaderboardBtn.onClick = handlers.onLeaderboard;
        if (this.settingsBtn) this.settingsBtn.onClick = handlers.onSettings;
    }

    setCoins(coins: number): void {
        setLabel(this.coinLabel, coins >= 10000 ? fmt(coins) : coins.toLocaleString('en-US'));
    }

    setBest(best: number): void {
        setLabel(this.bestLabel, '无尽最高  ' + fmt(best));
    }

    setHint(text: string): void {
        setLabel(this.hintLabel, text);
    }
}
