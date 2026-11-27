/** 设置：静音 / 返回。 */
import { _decorator, Node } from 'cc';
import { animateMeter, popArt } from './UIMotion';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { audio } from '../service/AudioService';

const { ccclass, property } = _decorator;

@ccclass('SettingsView')
export class SettingsView extends UIView {
    @property(UIButton) muteBtn: UIButton | null = null;
    @property(UIButton) backBtn: UIButton | null = null;
    @property(Node) meter: Node | null = null;
    @property(Node) soundTrace: Node | null = null;

    onOpen(data?: unknown): void {
        this.assertRefs([['muteBtn', this.muteBtn], ['backBtn', this.backBtn]]);
        const info = data as { muted?: boolean } | undefined;
        this.setMuted(info?.muted ?? false);
        popArt(this.node.getChildByName('Card'), 0, 0.92);
    }

    bind(handlers: { onToggleMute: () => boolean; onBack: () => void }): void {
        if (this.muteBtn) {
            this.muteBtn.playClickSound = false;
            this.muteBtn.onClick = () => {
                const muted = handlers.onToggleMute();
                this.setMuted(muted);
                if (!muted) audio.play('ui_toggle', 0.7);
            };
        }
        if (this.backBtn) this.backBtn.onClick = handlers.onBack;
    }

    setMuted(muted: boolean): void {
        if (this.soundTrace) this.soundTrace.active = !muted;
        this.muteBtn?.setText(muted ? '音效：关' : '音效：开');
        animateMeter(this.meter, !muted);
    }
}
