/** 设置：静音 / 返回。 */
import { _decorator, Node } from 'cc';
import { animateMeter, popArt } from './UIMotion';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { haptic } from '../service/HapticService';
import { storage, StorageKey } from '../service/StorageService';
import { audio } from '../service/AudioService';

const { ccclass, property } = _decorator;

@ccclass('SettingsView')
export class SettingsView extends UIView {
    @property(UIButton) muteBtn: UIButton | null = null;
    @property(UIButton) lowMotionBtn: UIButton | null = null;
    @property(UIButton) contrastBtn: UIButton | null = null;
    @property(UIButton) vibrationBtn: UIButton | null = null;
    @property(UIButton) backBtn: UIButton | null = null;
    @property(Node) meter: Node | null = null;
    @property(Node) soundTrace: Node | null = null;

    onOpen(data?: unknown): void {
        this.assertRefs([['muteBtn', this.muteBtn], ['backBtn', this.backBtn]]);
        const info = data as { muted?: boolean } | undefined;
        this.setMuted(info?.muted ?? false);
        this._preference(this.lowMotionBtn, StorageKey.LowMotion, '低动效');
        this._preference(this.contrastBtn, StorageKey.Contrast, '高对比方块');
        this._preference(this.vibrationBtn, StorageKey.Vibration, '震动', true, enabled => haptic.setEnabled(enabled));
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

    private _preference(btn: UIButton | null, key: string, name: string, fallback = false, apply?: (enabled: boolean) => void): void {
        if (!btn) return;
        if (key === StorageKey.Vibration && !haptic.supported) {
            btn.setText('此设备不支持震动');
            btn.setInteractable(false);
            return;
        }
        let enabled = storage.getBool(key, fallback);
        const update = () => btn.setText(name + (enabled ? '：开' : '：关'));
        btn.onClick = () => {
            enabled = !enabled;
            storage.set(key, enabled);
            apply?.(enabled);
            update();
        };
        btn.setInteractable(true);
        update();
    }

    setMuted(muted: boolean): void {
        if (this.soundTrace) this.soundTrace.active = !muted;
        this.muteBtn?.setText(muted ? '音效：关' : '音效：开');
        animateMeter(this.meter, !muted);
    }
}
