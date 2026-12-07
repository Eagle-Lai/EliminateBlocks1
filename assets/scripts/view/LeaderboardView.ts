import { _decorator, Label } from 'cc';
import { THEME } from '../config/ThemeConfig';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { platform } from '../service/PlatformAdapter';
import type { LeaderboardPage } from '../service/EndlessLeaderboard';
import { Logger } from '../utils/Logger';
import { weeklyBest } from '../service/WeeklyResults';
import { metric } from '../service/LocalMetrics';
import { setPos, setSize } from './ViewUtils';

const { ccclass, property } = _decorator;

@ccclass('LeaderboardView')
export class LeaderboardView extends UIView {
    @property([Label]) names: Label[] = [];
    @property([Label]) scores: Label[] = [];
    @property(Label) mine: Label | null = null;
    @property(UIButton) backBtn: UIButton | null = null;
    @property(UIButton) retryBtn: UIButton | null = null;
    @property(Label) rankLabel: Label | null = null;
    private request = 0;
    @property(Label) title: Label | null = null;
    private weekly = false;
    private stopSync?: () => void;
    private page: LeaderboardPage | null = null;

    onOpen(data: { onBack: () => void; weekly?: boolean }): void {
        this.weekly = !!data.weekly;
        const title = this.title ?? this.node.getChildByName('Card')?.getChildByName('Title')?.getComponent(Label);
        if (title) title.string = this.weekly ? '本周排行' : '无尽全服排行';
        this.backBtn!.onClick = data.onBack;
        this.retryBtn!.onClick = () => void this.load();

        this.stopSync?.();
        this.page = null;
        this.stopSync = this.weekly ? undefined : platform.leaderboard.onSynced(() => void this.load(true));
        void this.load();
        if (this.weekly) void platform.syncWeekly().then(() => { if (this.weekly && this.node.activeInHierarchy) void this.load(true); });
        else platform.syncLeaderboard();
    }

    private async load(refresh = false): Promise<void> {
        const request = ++this.request;
        this.retryBtn!.setInteractable(false);
        const available = this.weekly ? platform.weeklyAvailable : platform.leaderboardAvailable;
        this.retryBtn!.node.active = available;
        const back = this.backBtn!;
        const width = available ? 277 : 596;
        setPos(back.node, available ? 151 : 0, -313.5);
        setSize(back.node, width, 100);
        setSize(back.bg?.node ?? null, width + 46, 156);
        setSize(back.label?.node ?? null, width - 8, 88);

        if (!refresh) this.render(null, available ? '正在读取排名…' : '请在微信小游戏中查看');
        if (!available) return;
        try {
            const page = await (this.weekly ? platform.weeklyPage() : platform.leaderboard.list());
            if (request === this.request) {
                this.page = page;
                this.render(page, this.weekly ? '完成本周挑战后上榜' : '完成一局无尽模式后上榜');
                metric(this.weekly ? 'weekly_list' : 'leaderboard_read', { success: true });
            }
        } catch (error) {
            if (request !== this.request) return;
            Logger.warn('Leaderboard', '读取失败', error);
            metric(this.weekly ? 'weekly_list' : 'leaderboard_read', { success: false });
            this.render(this.page, '暂时无法读取，请重试', true);
        } finally {
            if (request === this.request) this.retryBtn!.setInteractable(true);
        }
    }

    private render(page: LeaderboardPage | null, status: string, failed = false): void {
        this.names.forEach((label, index) => {
            const row = page?.top[index];
            label.string = row ? (row.isMe ? row.name + '（我）' : row.name) : page ? '虚位以待' : '—';
            this.scores[index].string = row ? row.score.toLocaleString('en-US') : '—';
            const color = row?.isMe ? THEME.accentOutline : THEME.textPrimary;
            label.color = color;
            this.scores[index].color = color;
        });
        if (this.rankLabel) this.rankLabel.string = page?.me ? page.me.rank.toLocaleString('en-US') : '—';
        const rank = page?.me ? page.me.score.toLocaleString('en-US') : status;
        const local = this.weekly ? weeklyBest() : null;
        const pending = local ? !!local.pending : platform.leaderboardAvailable && platform.leaderboard.pending;
        const syncText = pending ? '\n成绩待同步 · 本地最高 ' + (local?.best ?? platform.leaderboard.best) : '';
        this.mine!.string = rank + (failed && page?.me ? '\n暂时无法刷新，请重试' : '') + syncText;
    }

    onClose(): void { ++this.request; this.stopSync?.(); this.stopSync = undefined; }
}
