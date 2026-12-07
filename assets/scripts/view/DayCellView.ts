/** 日期的金框表示当前选择，文字和星标表示日期状态。 */
import { _decorator, Color, Label, Node, Sprite } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { ART } from '../config/AssetKeys';
import type { DailyIndexEntry } from '../config/DailyIndex';
import { loadSprite, setActive, setLabel } from './ViewUtils';

const { ccclass, property } = _decorator;

@ccclass('DayCellView')
export class DayCellView extends UIView {
    @property(Label) dayLabel: Label | null = null;
    @property(Sprite) artwork: Sprite | null = null;
    @property(Label) stateLabel: Label | null = null;
    @property(Node) star: Node | null = null;
    @property(Node) selection: Node | null = null;
    @property(UIButton) button: UIButton | null = null;

    onOpen(): void {
        this.assertRefs([['dayLabel', this.dayLabel], ['selection', this.selection]]);
        this.setSelected(false);
    }

    private done = false;

    setDay(day: number, locked: boolean, done: boolean, today: boolean, goal: DailyIndexEntry['goalType']): void {
        this.done = done;
        const icon = { score: 'goal_score', cells: 'goal_color', dual: 'goal_special' }[goal];
        loadSprite(this.artwork, ART.icon(icon));
        setLabel(this.stateLabel, done ? '已完成' : today ? '今天' : locked ? '未开放' : '');
        setLabel(this.dayLabel, String(day));
        setActive(this.star, done);
        this.button?.setInteractable(!locked);
        this.setSelected(false);
    }

    setSelected(selected: boolean): void {
        setActive(this.selection, selected);
        const ink = this.done || selected ? Color.WHITE : new Color(128, 97, 94);
        if (this.dayLabel) this.dayLabel.color = ink;
        if (this.stateLabel) this.stateLabel.color = ink;
    }

    bind(onClick: () => void): void {
        if (this.button) this.button.onClick = onClick;
    }
}
