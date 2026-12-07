import { _decorator, Color, Label, Node, Sprite, SpriteFrame, Tween, UIOpacity, Vec3, tween } from 'cc';
/** 通用弹窗：遮罩 + 卡片 + 标签/标题/分数/星级/副标题 + 主次按钮（Prefab 静态，不动态建按钮）。 */
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { StarRowView } from './StarRowView';
import { setActive, setLabel, setPos, setSize } from './ViewUtils';
import { playClip } from '../utils/Anim';

const { ccclass, property } = _decorator;

export interface DialogButton {
    text: string;
    onClick: () => void;
    kind?: 'primary' | 'secondary';
}

export interface DialogOptions {
    outcome?: 'win' | 'over' | 'weekly';
    reward?: DialogButton;
    leaderboard?: DialogButton;
    tag?: string;
    title: string;
    score?: string;
    subtitle?: string;
    tip?: string;
    stars?: number;
    buttons: DialogButton[];
}

@ccclass('DialogView')
export class DialogView extends UIView {
    @property(Node) mask: Node | null = null;
    @property(Node) card: Node | null = null;
    @property(Label) tagLabel: Label | null = null;
    @property(Label) titleLabel: Label | null = null;
    @property(Label) scoreLabel: Label | null = null;
    @property(Label) subtitleLabel: Label | null = null;
    @property(StarRowView) starRow: StarRowView | null = null;
    @property(UIButton) primaryBtn: UIButton | null = null;
    @property(UIButton) rewardBtn: UIButton | null = null;
    @property(UIButton) retryBtn: UIButton | null = null;
    @property(UIButton) secondaryBtn: UIButton | null = null;

    @property([Node]) backdrops: Node[] = [];
    @property(Node) paper: Node | null = null;
    @property(Node) tipSurface: Node | null = null;
    @property(Label) tipLabel: Label | null = null;

    @property([SpriteFrame]) goldDigits: SpriteFrame[] = [];
    @property([SpriteFrame]) plumDigits: SpriteFrame[] = [];
    @property([Sprite]) digits: Sprite[] = [];

    @property(SpriteFrame) rewardSkin: SpriteFrame | null = null;
    @property(SpriteFrame) secondarySkin: SpriteFrame | null = null;
    isResult = false;
    private _openedAt = 0;
    private _counter = { value: 0 };
    private _rewardClaimed = false;

    onOpen(): void {
        this.isResult = false;
        this.assertRefs([
            ['card', this.card],
            ['titleLabel', this.titleLabel],
            ['primaryBtn', this.primaryBtn],
        ]);
        this.node.active = true;
    }

    show(opts: DialogOptions): void {
        this.node.active = true;
        this._openedAt = Date.now();
        this._rewardClaimed = false;
        const compact = opts.score === undefined && opts.stars === undefined;
        const extraButton = opts.reward ?? opts.leaderboard;
        const won = opts.outcome ? opts.outcome === 'win' : (opts.stars ?? 0) > 0;
        this.isResult = !compact;
        const skin = compact ? 2 : won ? 0 : 1;
        this.backdrops.forEach((node, index) => { node.active = index === skin; });
        setActive(this.paper, compact);
        const retry = opts.buttons[2] ?? null;
        setPos(this.tagLabel?.node ?? null, 0, compact ? 197 : won ? 359 : 333);
        if (this.tagLabel) this.tagLabel.color = new Color(compact ? '#AA7851' : won ? '#7A4700' : '#FFFFFF');
        setPos(this.titleLabel?.node ?? null, 0, compact ? 128 : won ? 275 : 249);
        setPos(this.scoreLabel?.node ?? null, 0, won ? 165 : 144);
        if (this.scoreLabel) {
            this.scoreLabel.color = new Color(won ? '#FFCE65' : '#D7C4E9');
            this.scoreLabel.outlineColor = new Color(won ? '#915015' : '#503A63');
        }
        setPos(this.subtitleLabel?.node ?? null, 0, compact ? 47 : won ? 82 : 67);
        setActive(this.tipSurface, !!opts.tip && !compact && !won);
        setActive(this.tipLabel?.node ?? null, !!opts.tip && !compact && !won);
        setLabel(this.tipLabel, opts.tip ?? '');
        const secondaryY = compact ? -176 : extraButton ? -202 : won ? -281 : -263;
        const primaryY = compact ? -56 : extraButton ? -105 : won ? -141 : -124;
        this._placeButton(this.primaryBtn, 0, primaryY, compact ? 458 : 534, compact ? 89 : extraButton ? 92 : 128);
        this._placeButton(this.secondaryBtn, retry ? 142 : 0, secondaryY, retry ? 246 : compact ? 458 : 534, compact || retry || extraButton ? 82 : 112);
        this._placeButton(this.retryBtn, -142, secondaryY, 246, 82);
        this._placeButton(this.rewardBtn, 0, -291, 452, 72);
        if (this.rewardBtn?.bg) this.rewardBtn.bg.spriteFrame = opts.reward ? this.rewardSkin : this.secondarySkin;
        setLabel(this.tagLabel, opts.tag ?? (compact ? '' : won ? 'LEVEL CLEAR' : 'GAME OVER'));
        setActive(this.tagLabel?.node ?? null, !compact || !!opts.tag);
        setLabel(this.titleLabel, opts.title);
        this._showScore(opts.score ?? '', won);
        Tween.stopAllByTarget(this._counter);
        if (opts.score && /^\d+$/.test(opts.score) && Number(opts.score) > 0) {
            this._counter.value = 0;
            this._showScore('0', won);
            tween(this._counter).to(0.55, { value: Number(opts.score) }, {
                easing: 'quadOut',
                onUpdate: () => this._showScore(String(Math.round(this._counter.value)), won),
            }).start();
        }
        setActive(this.scoreLabel?.node ?? null, !!opts.score);
        setLabel(this.subtitleLabel, opts.subtitle ?? '');
        setActive(this.subtitleLabel?.node ?? null, !!opts.subtitle);
        setActive(this.starRow?.node ?? null, opts.stars !== undefined);
        if (opts.stars !== undefined) this.starRow?.setStars(opts.stars);
        const primary = opts.buttons[0] ?? null;
        const secondary = opts.buttons[1] ?? null;
        this._bind(this.primaryBtn, primary, 'primary', !compact);
        this._bind(this.secondaryBtn, secondary, 'secondary', !compact);
        this._bind(this.retryBtn, retry, 'secondary', !compact);

        this._bind(this.rewardBtn, extraButton ?? null, 'secondary', true);
        UIView.host?.refreshNativeAds();

        if (this.card) {
            const op = this.card.getComponent(UIOpacity) || this.card.addComponent(UIOpacity);
            Tween.stopAllByTarget(op);
            Tween.stopAllByTarget(this.card);
            op.opacity = 0;
            tween(op).to(0.16, { opacity: 255 }).start();
            playClip(this.card, 'dialog-in', () => {
                this.card!.setScale(0.88, 0.88, 1);
                tween(this.card!).to(0.22, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
            });
        }
        if (this.mask) {
            const mop = this.mask.getComponent(UIOpacity) || this.mask.addComponent(UIOpacity);
            mop.opacity = 0;
            tween(mop).to(0.2, { opacity: 255 }).start();
        }
    }

    private _showScore(text: string, won: boolean): void {
        const label = this.scoreLabel;
        if (!label) return;
        label.string = text;
        const frames = won ? this.goldDigits : this.plumDigits;
        const useDigits = /^\d+$/.test(text) && text.length <= this.digits.length && frames.length === 10;
        label.enabled = !useDigits;
        const advance = won ? 65 : 60;
        const scale = Math.min(1, 530 / Math.max(1, text.length * advance));
        this.digits.forEach((sprite, i) => {
            sprite.node.active = useDigits && i < text.length;
            if (!sprite.node.active) return;
            const frame = frames[Number(text[i])];
            sprite.spriteFrame = frame;
            setSize(sprite.node, frame.originalSize.width * scale, frame.originalSize.height * scale);
            setPos(sprite.node, (i - (text.length - 1) / 2) * advance * scale, 0);
        });
    }

    private _placeButton(button: UIButton | null, x: number, y: number, width: number, height: number): void {
        if (!button) return;
        setPos(button.node, x, y);
        setSize(button.node, width, height);
        setSize(button.bg?.node ?? null, width + 64, height + 64);
        setSize(button.label?.node ?? null, width - 12, height - 6);
    }

    restoreNavigation(): void {
        this.setActionsEnabled(true);
    }

    setActionsEnabled(enabled: boolean): void {
        this.primaryBtn?.setInteractable(enabled);
        this.secondaryBtn?.setInteractable(enabled);
        this.retryBtn?.setInteractable(enabled);
        this.rewardBtn?.setInteractable(enabled && !this._rewardClaimed);
    }

    setRewardClaimed(): void {
        this._rewardClaimed = true;
        this.rewardBtn?.setText('金币已领取');
        this.rewardBtn?.setInteractable(false);
    }

    private _bind(btn: UIButton | null, data: DialogButton | null, kind: 'primary' | 'secondary', keepVisible = false): void {
        if (!btn) return;
        setActive(btn.node, !!data);
        if (!data) return;
        btn.setKind(data.kind ?? kind);
        btn.setText(data.text);
        btn.setInteractable(true);
        btn.onClick = () => {
            if (!btn.interactable || Date.now() - this._openedAt < 260) return;
            if (!keepVisible) btn.setInteractable(false);
            data.onClick();
        };
    }

    hide(): void {
        this.node.active = false;
    }

    onDisable(): void {
        Tween.stopAllByTarget(this._counter);
    }

    onClose(): void {
        this.node.active = false;
    }
}
