/** 关卡格：Index / Name / Stars / Lock / MutationIcon。 */
import { _decorator, Color, Label, Node, Rect, Size, Sprite, SpriteFrame } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { setActive, setLabel } from './ViewUtils';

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

    private _tile: SpriteFrame | null = null;

    /** 同一张浮岛地图跨越二十个关卡窗口，每格只保留自己的纹理区域。 */
    setLevel(id: number, name: string, stars: number, unlocked: boolean): void {
        const sprite = this.artwork;
        if (sprite?.spriteFrame) {
            const texture = sprite.spriteFrame.texture;
            const slot = (id - 1) % 20;
            const w = texture.width / 4;
            const h = texture.height / 5;
            const tile = this._tile ?? (this._tile = new SpriteFrame());
            tile.reset({ texture, rect: new Rect(slot % 4 * w, Math.floor(slot / 4) * h, w, h), originalSize: new Size(w, h) });
            tile.packable = false;
            sprite.spriteFrame = tile;
        }
        this.button?.setInteractable(unlocked);
        const gleam = sprite?.node.getChildByName('PostcardGleam')?.getComponent(Sprite);
        // Blue offsets the shader clock so the postcards catch the sun in succession.
        if (gleam) gleam.color = new Color(255, 255, (id * 53) % 256, unlocked ? 222 : 72);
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

    onDestroy(): void {
        this._tile?.destroy();
    }
}
