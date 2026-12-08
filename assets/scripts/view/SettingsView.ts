/** 音频、动效及其他操作偏好。 */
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
    @property(UIButton) musicBtn: UIButton | null = null;
    @property(UIButton) effectsBtn: UIButton | null = null;
    @property(UIButton) lowMotionBtn: UIButton | null = null;
    @property(UIButton) contrastBtn: UIButton | null = null;
    @property(UIButton) vibrationBtn: UIButton | null = null;
    @property(Node) unsupported: Node | null = null;
    @property(UIButton) backBtn: UIButton | null = null;

    onOpen(): void {
        this.assertRefs([['musicBtn', this.musicBtn], ['effectsBtn', this.effectsBtn], ['backBtn', this.backBtn]]);
        this._preference(this.musicBtn, StorageKey.Music, storage.soundEnabled(StorageKey.Music),
            enabled => audio.setMusicEnabled(enabled));
        if (this.effectsBtn) this.effectsBtn.playClickSound = false;
        this._preference(this.effectsBtn, StorageKey.Effects, storage.soundEnabled(StorageKey.Effects), enabled => {
            audio.setEffectsEnabled(enabled);
            if (enabled) audio.play('ui_toggle', .7);
        });
        if (this.unsupported) this.unsupported.active = !haptic.supported;
        this._preference(this.lowMotionBtn, StorageKey.LowMotion, storage.getBool(StorageKey.LowMotion),
            enabled => CandyAmbience.applyPreference(enabled));
        this._preference(this.contrastBtn, StorageKey.Contrast, storage.getBool(StorageKey.Contrast));
        this._preference(this.vibrationBtn, StorageKey.Vibration, storage.getBool(StorageKey.Vibration, true),
            enabled => haptic.setEnabled(enabled));
    }

    bind(handlers: { onBack: () => void }): void {
        if (this.backBtn) this.backBtn.onClick = handlers.onBack;
    }

    private _preference(btn: UIButton | null, key: string, enabled: boolean, apply?: (enabled: boolean) => void): void {
        if (!btn) return;
        if (key === StorageKey.Vibration && !haptic.supported) {
            this._switch(btn, false);
            btn.setInteractable(false);
            return;
        }
        btn.onClick = () => {
            enabled = !enabled;
            storage.set(key, enabled);
            apply?.(enabled);
            this._switch(btn, enabled);
        };
        btn.setInteractable(true);
        this._switch(btn, enabled);
    }

    private _switch(button: UIButton | null, enabled: boolean): void {
        const on = button?.node.getChildByName('On');
        if (on) on.active = enabled;
    }
}
