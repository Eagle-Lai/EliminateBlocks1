/** 天赋卡：RarityFrame / Category / Name / Effect / Icon。 */
import { _decorator, Label, Node, Sprite } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { ART } from '../config/AssetKeys';
import { loadSprite, setLabel } from './ViewUtils';
import type { TalentDef } from '../config/TalentTable';
const { ccclass, property } = _decorator;

@ccclass('TalentCardView')
export class TalentCardView extends UIView {
    @property([Node]) skins: Node[] = [];
    @property(Sprite) abilityIcon: Sprite | null = null;
    @property([Node]) glyphs: Node[] = [];
    @property(Label) nameLabel: Label | null = null;
    @property(Label) effectLabel: Label | null = null;
    @property(UIButton) button: UIButton | null = null;

    onOpen(): void {
        this.assertRefs([['nameLabel', this.nameLabel], ['button', this.button]]);
    }

    setTalent(def: TalentDef): void {
        this.skins.forEach((skin, i) => { skin.active = i === ['common', 'rare', 'legendary'].indexOf(def.rarity); });
        setLabel(this.nameLabel, def.name);
        setLabel(this.effectLabel, def.desc);
        const glyph = ['talent_score', 'talent_chain', 'talent_special'].indexOf(def.icon);
        this.glyphs.forEach((icon, i) => { icon.active = i === glyph; });
        if (this.abilityIcon) {
            this.abilityIcon.node.active = glyph < 0;
            const aliases: Record<string, string> = { talent_burst: 'ctrl_burst', talent_undo: 'ctrl_undo',
                talent_hint: 'ctrl_hint', talent_luck: 'icon_star' };
            loadSprite(this.abilityIcon, glyph < 0 ? ART.icon(aliases[def.icon] ?? def.icon) : null);
        }
    }

    bind(onClick: () => void): void {
        if (this.button) this.button.onClick = onClick;
    }
}
