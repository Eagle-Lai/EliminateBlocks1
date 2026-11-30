/** 关卡格：Index / Name / Stars / Lock / MutationIcon。 */
import { _decorator, Label, Node, Sprite } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { loadSprite, setActive, setLabel } from './ViewUtils';
import { ART } from '../config/AssetKeys';

const { ccclass, property } = _decorator;

@ccclass('LevelNodeView')
export class LevelNodeView extends UIView {
    @property(Sprite) artwork: Sprite | null = null;
    @property(Label) indexLabel: Label | null = null;
    @property(Label) nameLabel: Label | null = null;
    @property(Label) starsLabel: Label | null = null;
    @property(Node) lock: Node | null = null;
    @property(Sprite) mutationIcon: Sprite | null = null;
    @property(UIButton) button: UIButton | null = null;

    onOpen(): void {
        this.assertRefs([['indexLabel', this.indexLabel], ['button', this.button]]);
    }

    setLevel(id: number, name: string, stars: number, unlocked: boolean, theme: number): void {
        loadSprite(this.artwork, ART.chapterScene(theme));
        this.button?.setInteractable(unlocked);
        setActive(this.node.getChildByName('NextLevel'), unlocked && stars === 0);
        setLabel(this.indexLabel, String(id));
        setLabel(this.nameLabel, name);
        setLabel(this.starsLabel, stars > 0 ? '★'.repeat(stars) : '');
        setActive(this.lock, !unlocked);
        setActive(this.mutationIcon?.node ?? null, false);
    }

    bind(onClick: () => void): void {
        if (this.button) this.button.onClick = onClick;
    }
}
