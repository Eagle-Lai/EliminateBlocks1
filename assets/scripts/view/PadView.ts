/** 对局底部保留立即落定的直落按钮。 */
import { _decorator } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';

const { ccclass, property } = _decorator;

@ccclass('PadView')
export class PadView extends UIView {
    @property(UIButton) dropBtn: UIButton | null = null;

    onOpen(): void {
        this.assertRefs([['dropBtn', this.dropBtn]]);
    }

    bind(onDrop: () => void): void {
        if (!this.dropBtn) return;
        this.dropBtn.playClickSound = false;
        this.dropBtn.onClick = onDrop;
    }

    setEnabled(enabled: boolean): void {
        this.dropBtn?.setInteractable(enabled);
    }
}
