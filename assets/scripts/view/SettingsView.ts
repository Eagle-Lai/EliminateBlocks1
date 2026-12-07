/** 设置：静音 / 返回。 */
import { _decorator, Node } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { haptic } from '../service/HapticService';
import { storage, StorageKey } from '../service/StorageService';
import { audio } from '../service/AudioService';
import { CandyAmbience } from './CandyAmbience';

const { ccclass, property } = _decorator;

@ccclass('SettingsView')
export class SettingsView extends UIView {
    @property(UIButton) muteBtn: UIButton | null = null;
    @property(UIButton) lowMotionBtn: UIButton | null = null;
    @property(UIButton) contrastBtn: UIButton | null = null;
    @property(UIButton) vibrationBtn: UIButton | null = null;
    @property(Node) unsupported: Node | null = null;
    @property(UIButton) backBtn: UIButton | null = null;

    onOpen(data?: unknown): void {
        this.assertRefs([['muteBtn', this.muteBtn], ['backBtn', this.backBtn]]);
        const info = data as { muted?: boolean } | undefined;
        this.setMuted(info?.muted ?? false);
        if (this.unsupported) this.unsupported.active = !haptic.supported;
        this._preference(this.lowMotionBtn, StorageKey.LowMotion, false, enabled => CandyAmbience.applyPreference(enabled));
        this._preference(this.contrastBtn, StorageKey.Contrast);
        this._preference(this.vibrationBtn, StorageKey.Vibration, true, enabled => haptic.setEnabled(enabled));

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

    private _preference(btn: UIButton | null, key: string, fallback = false, apply?: (enabled: boolean) => void): void {
        if (!btn) return;
        if (key === StorageKey.Vibration && !haptic.supported) {
            this._switch(btn, false);
            btn.setInteractable(false);
            return;
        }
        let enabled = storage.getBool(key, fallback);
        const update = () => this._switch(btn, enabled);
        btn.onClick = () => {
            enabled = !enabled;
            storage.set(key, enabled);
            apply?.(enabled);
            update();
        };
        btn.setInteractable(true);
        update();
    }

    private _switch(button: UIButton | null, enabled: boolean): void {
        const on = button?.node.getChildByName('On');
        if (on) on.active = enabled;
    }

    setMuted(muted: boolean): void {
        this._switch(this.muteBtn, !muted);
    }
}
