import { _decorator, Label } from 'cc';
import { THEME } from '../config/ThemeConfig';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { platform } from '../service/PlatformAdapter';
import type { LeaderboardPage } from '../service/EndlessLeaderboard';
import { Logger } from '../utils/Logger';
import { popArt } from './UIMotion';

const { ccclass, property } = _decorator;

@ccclass('LeaderboardView')
export class LeaderboardView extends UIView {
    @property([Label]) names: Label[] = [];
    @property([Label]) scores: Label[] = [];
    @property(Label) mine: Label | null = null;
    @property(UIButton) backBtn: UIButton | null = null;
    @property(UIButton) retryBtn: UIButton | null = null;
    private request = 0;

    onOpen(data: { onBack: () => void }): void {
        this.backBtn!.onClick = data.onBack;
        this.retryBtn!.onClick = () => void this.load();
        popArt(this.node.getChildByName('Card'), 0, 0.91);
        void this.load();
    }

    private async load(): Promise<void> {
        const request = ++this.request;
        this.retryBtn!.setInteractable(false);
        this.retryBtn!.node.active = platform.leaderboardAvailable;
        this.backBtn!.node.setPosition(platform.leaderboardAvailable ? 116 : 0, -322);
        this.render(null, platform.leaderboardAvailable ? '正在读取排名…' : '请在微信小游戏中查看');
        if (!platform.leaderboardAvailable) return;
        try {
            const page = await platform.leaderboard.list();
            if (request === this.request) this.render(page, '完成一局无尽模式后上榜');
        } catch (error) {
            if (request !== this.request) return;
            Logger.warn('Leaderboard', '读取失败', error);
            this.render(null, '暂时无法读取，请重试');
        } finally {
            if (request === this.request) this.retryBtn!.setInteractable(true);
        }
    }

    private render(page: LeaderboardPage | null, status: string): void {
        this.names.forEach((label, index) => {
            const row = page?.top[index];
            label.string = row ? (row.isMe ? row.name + '（我）' : row.name) : page ? '虚位以待' : '—';
            this.scores[index].string = row ? row.score.toLocaleString('en-US') : '—';
            const color = row?.isMe ? THEME.accentOutline : THEME.textPrimary;
            label.color = color;
            this.scores[index].color = color;
            if (row) popArt(label.node.parent, index * 0.04, 0.93);
        });
        this.mine!.string = page?.me
            ? '第 ' + page.me.rank.toLocaleString('en-US') + ' 名    ·    ' + page.me.score.toLocaleString('en-US') + ' 分'
            : status;
    }

    onClose(): void { ++this.request; }
}
