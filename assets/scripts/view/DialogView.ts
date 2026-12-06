/** 通用弹窗：遮罩 + 卡片 + 标签/标题/分数/星级/副标题 + 主次按钮（Prefab 静态，不动态建按钮）。 */
import { _decorator, Label, Node, ParticleSystem2D, Tween, UIOpacity, Vec3, tween } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { StarRowView } from './StarRowView';
import { setActive, setLabel, setPos, setSize } from './ViewUtils';
import { scatter } from './UIMotion';
import { playClip } from '../utils/Anim';

const { ccclass, property } = _decorator;

export interface DialogButton {
    text: string;
    onClick: () => void;
    kind?: 'primary' | 'secondary';
}

export interface DialogOptions {
    reward?: DialogButton;
    leaderboard?: DialogButton;
    tag?: string;
    title: string;
    score?: string;
    subtitle?: string;
    stars?: number;
    buttons: DialogButton[];
}

@ccclass('DialogView')
export class DialogView extends UIView {
    @property(Node) mask: Node | null = null;
    @property(Node) card: Node | null = null;
    @property(Node) header: Node | null = null;
    @property(Node) rewardSparks: Node | null = null;
    @property(Node) quietOrbit: Node | null = null;
    @property(Node) victoryRays: Node | null = null;
    @property(Node) resultVortex: Node | null = null;
    @property(Node) fountains: Node | null = null;
    @property(Label) tagLabel: Label | null = null;
    @property(Label) titleLabel: Label | null = null;
    @property(Label) scoreLabel: Label | null = null;
    @property(Label) subtitleLabel: Label | null = null;
    @property(StarRowView) starRow: StarRowView | null = null;
    @property(UIButton) primaryBtn: UIButton | null = null;
    @property(UIButton) rewardBtn: UIButton | null = null;
    @property(UIButton) retryBtn: UIButton | null = null;
    @property(UIButton) secondaryBtn: UIButton | null = null;

    private _openedAt = 0;
    private _counter = { value: 0 };
    private _rewardClaimed = false;

    onOpen(): void {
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
        setSize(this.card, 600, compact ? 460 : extraButton ? 800 : 640);
        setPos(this.header, 0, compact ? 151 : 224);
        setPos(this.titleLabel?.node ?? null, 0, (compact ? 151 : 224) - (opts.tag ? 16 : 0));
        setPos(this.tagLabel?.node ?? null, 0, (compact ? 151 : 224) + 31);
        setPos(this.subtitleLabel?.node ?? null, 0, compact ? 46 : 35);
        setPos(this.primaryBtn?.node ?? null, 0, compact ? -48 : -134);
        const retry = opts.buttons[2] ?? null;
        setPos(this.secondaryBtn?.node ?? null, retry ? 127 : 0, compact ? -141 : -230);
        setPos(this.retryBtn?.node ?? null, -127, -230);
        setPos(this.rewardBtn?.node ?? null, 0, -326);
        setLabel(this.tagLabel, opts.tag ?? '');
        setActive(this.tagLabel?.node ?? null, !!opts.tag);
        setLabel(this.titleLabel, opts.title);
        setLabel(this.scoreLabel, opts.score ?? '');
        Tween.stopAllByTarget(this._counter);
        if (opts.score && /^\d+$/.test(opts.score) && Number(opts.score) > 0) {
            this._counter.value = 0;
            setLabel(this.scoreLabel, '0');
            tween(this._counter).to(0.55, { value: Number(opts.score) }, {
                easing: 'quadOut',
                onUpdate: () => setLabel(this.scoreLabel, String(Math.round(this._counter.value))),
            }).start();
        }
        setActive(this.scoreLabel?.node ?? null, !!opts.score);
        setLabel(this.subtitleLabel, opts.subtitle ?? '');
        setActive(this.subtitleLabel?.node ?? null, !!opts.subtitle);
        setActive(this.starRow?.node ?? null, opts.stars !== undefined);
        if (opts.stars !== undefined) this.starRow?.setStars(opts.stars);
        const won = (opts.stars ?? 0) > 0;
        this.unschedule(this._burstPetals);
        if (won) this.scheduleOnce(this._burstPetals, 0.48);
        setActive(this.node.getChildByName('FestivalParade'), won);
        setActive(this.quietOrbit, !won);
        setActive(this.victoryRays, won);
        setActive(this.resultVortex, won);
        setActive(this.fountains, won);
        if (won) this.fountains?.getComponentsInChildren(ParticleSystem2D).forEach(emitter => emitter.resetSystem());
        setActive(this.rewardSparks, won);
        if (this.rewardSparks?.active) scatter(this.rewardSparks, 230, 82, 0.25);

        const primary = opts.buttons[0] ?? null;
        const secondary = opts.buttons[1] ?? null;
        this._bind(this.primaryBtn, primary, 'primary');
        this._bind(this.secondaryBtn, secondary, 'secondary');
        this._bind(this.retryBtn, retry, 'secondary');
        setSize(this.secondaryBtn?.node ?? null, retry ? 232 : 390, 76);
        this._bind(this.rewardBtn, extraButton ?? null, 'secondary', !!opts.reward);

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

    restoreNavigation(): void {
        setActive(this.primaryBtn?.node ?? null, true);
        setActive(this.secondaryBtn?.node ?? null, true);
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
            if (Date.now() - this._openedAt < 260) return;
            if (!keepVisible) btn.node.active = false;
            data.onClick();
        };
    }

    hide(): void {
        this.node.active = false;
    }

    onDisable(): void {
        this.unschedule(this._burstPetals);
        Tween.stopAllByTarget(this._counter);
    }

    private _burstPetals(): void {
        this.victoryRays?.getChildByName('CurtainBursts')?.getComponentsInChildren(ParticleSystem2D)
            .forEach(emitter => emitter.resetSystem());
    }

    onClose(): void {
        this.node.active = false;
    }
}
