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
import { indexForDay } from '../config/DailyIndex';
import { dailyGoalText, dateKey, dateFromKey, dayOfYearFromDate } from '../core/DailyPuzzle';
import { puzzleForDay } from '../app/DailyRepo';
import { replayStore } from '../service/ReplayStore';
import { metric } from '../service/LocalMetrics';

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
    private _today = new Date();
    private _month = new Date();
    private _activeDate = "";
    @property(UIButton) previousBtn: UIButton | null = null;
    @property(UIButton) todayBtn: UIButton | null = null;
    @property(UIButton) nextBtn: UIButton | null = null;
    private _calendarDate = '';
    private _artRequest = 0;

    onOpen(): void {
        this.assertRefs([['calendar', this.calendar], ['playBtn', this.playBtn]]);
        this._today = new Date();
        this._calendarDate = dateKey(this._today);
        this.unschedule(this._refreshDate);
        this.schedule(this._refreshDate, 1);
        if (this.previousBtn) this.previousBtn.onClick = () => this.browse(-1);
        if (this.nextBtn) this.nextBtn.onClick = () => this.browse(1);
        if (this.todayBtn) this.todayBtn.onClick = () => this.openMonth(this._today, this._today.getDate());
        this.openMonth(this._today, this._today.getDate());
    }

    private browse(delta: number): void {
        const month = new Date(this._month.getFullYear(), this._month.getMonth() + delta, 1);
        if (month > this._today) return;
        this.openMonth(month, 1);
    }

    private openMonth(date: Date, selected: number): void {
        this._month = new Date(date.getFullYear(), date.getMonth(), 1);
        const currentMonth = this._month.getFullYear() === this._today.getFullYear() && this._month.getMonth() === this._today.getMonth();
        this.nextBtn?.setInteractable(!currentMonth);
        setLabel(this.streakLabel, `连续 ${replayStore.streak(this._today)} 天`);
        const prefab = this.dayCellPrefab ?? assets.getPrefab('prefabs/ui/DayCell');
        if (!this.calendar || !prefab) return;
        for (const cell of this._cells.values()) {
            cell.node.removeFromParent();
            cell.node.destroy();
        }
        this._cells.clear();
        const year = this._month.getFullYear();
        const month = this._month.getMonth();
        setLabel(this.monthLabel, `${year} 年 ${month + 1} 月`);
        const count = new Date(year, month + 1, 0).getDate();
        for (let day = 1; day <= count; day++) {
            const date = new Date(year, month, day);
            const entry = indexForDay(dayOfYearFromDate(date))!;
            const key = dateKey(date);
            const node = instantiate(prefab);
            node.setParent(this.calendar);
            node.name = `Day_${day}`;
            const cell = node.getComponent(DayCellView)!;
            cell.onOpen();
            cell.setDay({ ...entry, day }, key === this._calendarDate, key > this._calendarDate, replayStore.dailyStatus(key, this._today).done);
            cell.bind(() => this.select(day));
            this._cells.set(day, cell);
        }
        this.calendar.getComponent(Layout)?.updateLayout();
        this.select(selected);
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
        const date = new Date(this._month.getFullYear(), this._month.getMonth(), day);
        const key = dateKey(date);
        const id = dayOfYearFromDate(date);
        const entry = indexForDay(id);
        if (key > this._calendarDate || !entry || !this._cells.has(day)) return;
        this._activeDate = key;
        const changed = this._selected !== day;
        this._cells.get(this._selected)?.setSelected(false);
        this._selected = day;
        this._cells.get(day)?.setSelected(true);
        popArt(this._cells.get(day)?.selection, 0, 1.16);
        const dial = this.node.getChildByName('SunDial');
        if (dial) {
            // 每个日期在日晷上占一个刻度，快速改选从当前角度继续转动。
            Tween.stopAllByTarget(dial);
            const destination = (day - 1) * 360 / this._cells.size;
            const arc = ((destination - dial.angle) % 360 + 540) % 360 - 180;
            tween(dial).to(0.48, { angle: dial.angle + arc }, { easing: 'cubicOut' }).start();
        }
        if (changed) {
            RibbonFlight.at(this.node)?.between(this._cells.get(day)?.node, this.detailArt?.node, -54);
            this.node.getChildByName('FestivalParade')?.getComponent(FestivalParade)?.cheer();
            const origin = day - 1;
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
        const puzzle = puzzleForDay(id)!;
        const status = replayStore.dailyStatus(key, this._today);
        if (changed && status.done) metric('daily_best_view', { date: key, moves: status.moves });
        setLabel(this.goalLabel, dailyGoalText(puzzle.goal));
        setLabel(this.statusLabel, `${entry.month} 月 ${day} 日 · ${DIFFICULTY[entry.difficulty]} · 限 ${puzzle.moveLimit} 步\n${status.moves ? "最佳 " + status.moves + " 步" : status.done ? "已完成" : "未完成"}`);
    }

    bind(handlers: { onPlay: (date: string) => void; onHint: () => void; onBack: () => void }): void {
        if (this.playBtn) this.playBtn.onClick = () => handlers.onPlay(this._activeDate);
        if (this.hintBtn) this.hintBtn.onClick = handlers.onHint;
        if (this.backBtn) this.backBtn.onClick = handlers.onBack;
    }

    get selectedDay(): number { return dayOfYearFromDate(dateFromKey(this._activeDate) ?? this._today); }
}
