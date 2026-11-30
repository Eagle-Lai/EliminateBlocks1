/** 章节页签：Icon / Name / Stars / Lock。 */
import { _decorator, Label, Node, Sprite } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { setActive, setLabel } from './ViewUtils';
import { assets } from '../service/AssetService';
import { ART } from '../config/AssetKeys';

const { ccclass, property } = _decorator;

@ccclass('ChapterTabView')
export class ChapterTabView extends UIView {
    @property(Node) selection: Node | null = null;
    @property(Sprite) icon: Sprite | null = null;
    @property(Label) nameLabel: Label | null = null;
    @property(Label) starsLabel: Label | null = null;
    @property(Node) lock: Node | null = null;
    @property(UIButton) button: UIButton | null = null;

    onOpen(): void {
        this.assertRefs([['nameLabel', this.nameLabel], ['button', this.button]]);
    }

    private _iconKey = '';

    setPager(page: number, total: number): void {
        this._iconKey = '';
        setActive(this.icon?.node ?? null, false);
        setActive(this.lock, false);
        setActive(this.selection, false);
        setLabel(this.nameLabel, page === total ? '上一页' : '下一页');
        setLabel(this.starsLabel, `${page} / ${total}`);
        this.button?.setInteractable(true);
    }

    setChapter(iconKey: string, name: string, stars: number, unlocked: boolean, selected: boolean): void {
        setLabel(this.nameLabel, name);
        setLabel(this.starsLabel, `${stars}/60 ★`);
        setActive(this.lock, !unlocked);
        setActive(this.selection, selected);
        this.button?.setInteractable(unlocked);
        this._iconKey = iconKey;
        setActive(this.icon?.node ?? null, true);
        assets.loadSpriteFrame(ART.icon(iconKey)).then((sf) => {
            if (this._iconKey === iconKey && this.icon && this.icon.isValid) this.icon.spriteFrame = sf;
        });
    }

    bind(onClick: () => void): void {
        if (this.button) this.button.onClick = onClick;
    }
}
