/** 每日残局日历。日期卡、题目说明和开局共用同一个选中日期。 */
import { _decorator, Label, Layout, Node, Prefab, Sprite, Tween, instantiate, tween } from 'cc';
import { UIView } from '../ui/UIView';
import { UIButton } from '../ui/UIButton';
import { DayCellView, GOAL_SCENE } from './DayCellView';
import { revealGrid, setLabel } from './ViewUtils';
import { popArt, scatter } from './UIMotion';
import { FestivalParade } from './FestivalParade';
import { RibbonFlight } from './RibbonFlight';
import { assets } from '../service/AssetService';
import { ART } from '../config/AssetKeys';
import { DAILY_INDEX, indexForDay } from '../config/DailyIndex';
import { dailyGoalText, dateKey, dayOfYearFromDate } from '../core/DailyPuzzle';
import { puzzleForDay } from '../app/DailyRepo';
import { replayStore } from '../service/ReplayStore';

const { ccclass, property } = _decorator;
const DIFFICULTY = { easy: '简单', medium: '普通', mediumPlus: '进阶', hard: '困难' };

@ccclass('DailyPanelView')
export class DailyPanelView extends UIView {
    @property(Node) calendar: Node | null = null;
    @property(Prefab) dayCellPrefab: Prefab | null = null;
    @property(Sprite) detailArt: Sprite | null = null;
    @property(Node) dateSparks: Node | null = null;
    @property(Label) goalLabel: Label | null = null;
    @property(Label) streakLabel: Label | null = null;
    @property(Label) monthLabel: Label | null = null;
    @property(Label) statusLabel: Label | null = null;
    @property(UIButton) playBtn: UIButton | null = null;
    @property(UIButton) hintBtn: UIButton | null = null;
    @property(UIButton) backBtn: UIButton | null = null;

    private _cells = new Map<number, DayCellView>();
    private _selected = 1;
    private _today = 1;
    private _calendarDate = '';
    private _displayedYear = 0;
    private _done = new Set<number>();
    private _artRequest = 0;

    onOpen(): void {
        this.assertRefs([['calendar', this.calendar], ['playBtn', this.playBtn]]);
        const today = new Date();
        this._done = new Set(replayStore.dailyDone(today));
        this._today = dayOfYearFromDate(today);
        this._displayedYear = today.getFullYear();
        this._calendarDate = dateKey(today);
        this.unschedule(this._refreshDate);
        this.schedule(this._refreshDate, 1);
        setLabel(this.streakLabel, `连续 ${replayStore.streak(today)} 天`);
        const prefab = this.dayCellPrefab ?? assets.getPrefab('prefabs/ui/DayCell');
        if (!this.calendar || !prefab) return;
        for (const cell of this._cells.values()) {
            cell.node.removeFromParent();
            cell.node.destroy();
        }
        this._cells.clear();
        const month = indexForDay(this._today)!.month;
        setLabel(this.monthLabel, `${month} 月`);
        for (const entry of DAILY_INDEX.filter(item => item.month === month)) {
            const node = instantiate(prefab);
            node.setParent(this.calendar);
            node.name = `Day_${entry.day}`;
            const cell = node.getComponent(DayCellView)!;
            cell.onOpen();
            const day = entry.dayOfYear;
            cell.setDay(entry, this._today, this._done.has(day));
            cell.bind(() => this.select(day));
            this._cells.set(day, cell);
        }
        this.calendar.getComponent(Layout)?.updateLayout();
        this.select(this._today);
        revealGrid(this.calendar, 7);
    }

    private _refreshDate(): void {
        const now = new Date();
        if (dateKey(now) !== this._calendarDate) {
            this.onOpen();
        }
    }

    onClose(): void {
        this.unschedule(this._refreshDate);
        ++this._artRequest;
        this.dateSparks?.children.forEach(spark => {
            Tween.stopAllByTarget(spark);
            spark.setScale(0, 0, 1);
        });
    }

    private select(day: number): void {
        const entry = indexForDay(day);
        if (day > this._today || !entry || !this._cells.has(day)) return;
        const changed = this._selected !== day;
        this._cells.get(this._selected)?.setSelected(false);
        this._selected = day;
        this._cells.get(day)?.setSelected(true);
        popArt(this._cells.get(day)?.selection, 0, 1.16);
        const dial = this.node.getChildByName('SunDial');
        if (dial) {
            // 每个日期在日晷上占一个刻度，快速改选从当前角度继续转动。
            Tween.stopAllByTarget(dial);
            const destination = (entry.day - 1) * 360 / this._cells.size;
            const arc = ((destination - dial.angle) % 360 + 540) % 360 - 180;
            tween(dial).to(0.48, { angle: dial.angle + arc }, { easing: 'cubicOut' }).start();
        }
        if (changed) {
            RibbonFlight.at(this.node)?.between(this._cells.get(day)?.node, this.detailArt?.node, -54);
            this.node.getChildByName('FestivalParade')?.getComponent(FestivalParade)?.cheer();
            const origin = entry.day - 1;
            for (const [key, cell] of this._cells) {
                const slot = origin + key - day;
                const distance = Math.abs(slot % 7 - origin % 7) + Math.abs(Math.floor(slot / 7) - Math.floor(origin / 7));
                if (distance <= 2) popArt(cell.artwork?.node, distance * 0.062, distance ? 0.75 : 1.32);
            }
        }
        scatter(this.dateSparks, 111, 63);
        const request = ++this._artRequest;
        assets.loadSpriteFrame(ART.chapterScene(GOAL_SCENE[entry.goalType])).then(frame => {
            if (request === this._artRequest && frame && this.detailArt?.isValid) {
                this.detailArt.spriteFrame = frame;
                popArt(this.detailArt.node, 0, 0.87);
            }
        });
        const puzzle = puzzleForDay(day)!;
        setLabel(this.goalLabel, dailyGoalText(puzzle.goal));
        setLabel(this.statusLabel, `${entry.month} 月 ${entry.day} 日 · ${DIFFICULTY[entry.difficulty]} · 限 ${puzzle.moveLimit} 步`);
    }

    bind(handlers: { onPlay: (day: number, year: number) => void; onHint: () => void; onBack: () => void }): void {
        if (this.playBtn) this.playBtn.onClick = () => handlers.onPlay(this._selected, this._displayedYear);
        if (this.hintBtn) this.hintBtn.onClick = handlers.onHint;
        if (this.backBtn) this.backBtn.onClick = handlers.onBack;
    }

    get selectedDay(): number { return this._selected; }

    markDone(day: number): void {
        this._done.add(day);
        const entry = indexForDay(day);
        if (entry) this._cells.get(day)?.setDay(entry, this._today, true);
    }
}
