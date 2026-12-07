/** 章节页签：Icon / Name / Stars / Lock。 */
import { _decorator, Color, Label, Node, Sprite } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { ART } from '../config/AssetKeys';
import { loadSprite, setActive, setLabel } from './ViewUtils';

const { ccclass, property } = _decorator;

@ccclass('ChapterTabView')
export class ChapterTabView extends UIView {
    @property(Node) selection: Node | null = null;
    @property(Label) nameLabel: Label | null = null;
    @property(Label) starsLabel: Label | null = null;
    @property(Node) lock: Node | null = null;
    @property(UIButton) button: UIButton | null = null;

    onOpen(): void {
        this.assertRefs([['nameLabel', this.nameLabel], ['button', this.button]]);
    }

    setPager(page: number, total: number): void {
        this.setChapter('', page === total ? '上一页' : '下一页', 0, true, false);
        setLabel(this.starsLabel, page + ' / ' + total);
    }

    setChapter(icon: string, name: string, stars: number, unlocked: boolean, selected: boolean): void {
        const dot = this.node.getChildByName('Dot');
        setActive(dot, !!icon);
        if (dot && icon) loadSprite(dot.getComponent(Sprite), ART.icon(icon));
        setLabel(this.nameLabel, name);
        setLabel(this.starsLabel, stars + '/60 ★');
        setActive(this.lock, !unlocked);
        setActive(this.selection, selected);
        this.button?.setInteractable(unlocked);
        if (this.nameLabel) this.nameLabel.color = selected ? Color.WHITE : new Color(51, 32, 63);
        if (this.starsLabel) this.starsLabel.color = selected ? Color.WHITE : new Color(156, 135, 168);
    }

    bind(onClick: () => void): void {
        if (this.button) this.button.onClick = onClick;
    }
}
