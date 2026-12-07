/** 关卡格：Index / Name / Stars / Lock / MutationIcon。 */
import { _decorator, Label, Node } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { setActive, setLabel } from './ViewUtils';

const { ccclass, property } = _decorator;

@ccclass('LevelNodeView')
export class LevelNodeView extends UIView {
    @property([Node]) earned: Node[] = [];
    @property(Label) indexLabel: Label | null = null;
    @property(Label) nameLabel: Label | null = null;
    @property(Node) lock: Node | null = null;
    @property(UIButton) button: UIButton | null = null;

    onOpen(): void {
        this.assertRefs([['indexLabel', this.indexLabel], ['button', this.button]]);
    }

    setLevel(id: number, name: string, stars: number, unlocked: boolean): void {
        this.button?.setInteractable(unlocked);
        setActive(this.node.getChildByName('NextLevel'), unlocked && stars === 0);
        setActive(this.lock, !unlocked);
        setLabel(this.indexLabel, String(id));
        setLabel(this.nameLabel, name);
        this.earned.forEach((star, i) => { star.active = i < stars; });
    }

    bind(onClick: () => void): void {
        if (this.button) this.button.onClick = onClick;
    }


}
