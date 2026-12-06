/** 回放与每日记录存档：最近 10 局 FIFO，单条 ≤30KB。 */
import { storage, StorageKey } from './StorageService';
import { trimReplay, replayBytes, isReplayData, type ReplayData } from '../core/InputRecorder';
import { TUNING } from '../config/GameTuning';
import { Logger } from '../utils/Logger';
import { dateFromKey, dateKey, dayOfYearFromDate, monthDayFromDayOfYear } from '../core/DailyPuzzle';

export interface ReplayIndexEntry {
    id: string;
    score: number;
    at: number;
    mode: string;
}

interface YearProgress {
    bestMoves: Record<number, number>;
    done: number[];
}

interface DailySave {
    dates: Record<string, number>;
    qualified: string[];
    lastHintDate: string;
    latestEligibleStart: string;
}

interface LegacyDailySave extends YearProgress {
    lastDoneDate: string;
    streak: number;
    lastHintDate: string;
    years: Record<string, YearProgress>;
}

function readYear(raw?: Partial<YearProgress>): YearProgress {
    const done = Array.isArray(raw?.done)
        ? raw!.done.filter(day => Number.isInteger(day) && day >= 1 && day <= 365) : [];
    const bestMoves: Record<number, number> = {};
    for (const day of done) {
        const moves = raw?.bestMoves?.[day];
        if (typeof moves === 'number' && Number.isInteger(moves) && moves > 0) bestMoves[day] = moves;
    }
    return { done: Array.from(new Set(done)), bestMoves };
}

function yesterday(date: Date): string {
    return dateKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1));
}

class ReplayStoreImpl {
    save(record: ReplayData): void {
        const data = trimReplay(record, TUNING.replay.maxBytes);
        if (replayBytes(data) > TUNING.replay.maxBytes) {
            Logger.warn('Replay', '回放超限，已丢弃');
            return;
        }
        const index = this.list().filter(entry => entry.id !== data.id);
        index.unshift({ id: data.id, score: data.score, at: data.createdAt, mode: data.mode });
        while (index.length > TUNING.replay.maxRecords) {
            const dropped = index.pop();
            if (dropped) storage.remove(`${StorageKey.ReplayPrefix}${dropped.id}`);
        }
        storage.setJson(`${StorageKey.ReplayPrefix}${data.id}`, data);
        storage.setJson(StorageKey.ReplayIndex, index);
    }

    list(): ReplayIndexEntry[] {
        const entries = storage.getJson<ReplayIndexEntry[]>(StorageKey.ReplayIndex, []);
        return Array.isArray(entries) ? entries.filter(entry => entry && typeof entry.id === 'string' && Number.isFinite(entry.score)) : [];
    }

    get(id: string): ReplayData | null {
        const record = storage.getJson<ReplayData | null>(`${StorageKey.ReplayPrefix}${id}`, null);
        return isReplayData(record) && record.id === id ? record : null;
    }

    latest(): ReplayData | null {
        for (const entry of this.list()) {
            const record = this.get(entry.id);
            if (record) return record;
        }
        return null;
    }

    private _daily(date: Date): DailySave {
        const raw = storage.getJson<Partial<DailySave & LegacyDailySave> | null>(StorageKey.Daily, null);
        const data: DailySave = {
            dates: raw?.dates ?? {},
            qualified: Array.isArray(raw?.qualified) ? raw.qualified : [],
            lastHintDate: typeof raw?.lastHintDate === 'string' ? raw.lastHintDate : '',
            latestEligibleStart: typeof raw?.latestEligibleStart === 'string' ? raw.latestEligibleStart : '',
        };
        if (!raw || raw.dates) return data;

        const last = Number(raw.lastDoneDate);
        const year = date.getFullYear() - (last > dayOfYearFromDate(date) ? 1 : 0);
        const years = raw.years ?? { [year]: readYear(raw) };
        for (const key of Object.keys(years)) {
            const progress = readYear(years[key]);
            for (const id of progress.done) {
                const { month, day } = monthDayFromDayOfYear(id);
                data.dates[dateKey(new Date(Number(key), month - 1, day))] = progress.bestMoves?.[id] ?? 0;
            }
        }
        if (raw.years && raw.lastDoneDate && dateFromKey(raw.lastDoneDate)) {
            let key = raw.lastDoneDate;
            for (let i = 0; i < (raw.streak ?? 0) && i < 3660; i++) {
                data.qualified.push(key);
                key = yesterday(dateFromKey(key)!);
            }
        } else if (readYear(raw).done.indexOf(last) >= 0) {
            for (let id = last; readYear(raw).done.indexOf(id) >= 0; id--) {
                const { month, day } = monthDayFromDayOfYear(id);
                data.qualified.push(dateKey(new Date(year, month - 1, day)));
            }
        }
        storage.setJson(StorageKey.Daily, data);
        return data;
    }

    beginDailyDate(key: string, started: Date): boolean {
        if (key !== dateKey(started)) return false;
        const data = this._daily(started);
        const latest = data.qualified.reduce((date, item) => item > date ? item : date, data.latestEligibleStart);
        if (key < latest) return false;
        if (key !== data.latestEligibleStart) {
            data.latestEligibleStart = key;
            storage.setJson(StorageKey.Daily, data);
        }
        return true;
    }

    markDailyDateDone(key: string, moves: number, qualified: boolean, started = new Date()): void {
        if (!dateFromKey(key) || !Number.isSafeInteger(moves) || moves < 1 || key > dateKey(started)) return;
        const data = this._daily(started);
        data.dates[key] = Math.min(data.dates[key] || moves, moves);
        if (qualified && key === dateKey(started) && data.qualified.indexOf(key) < 0) data.qualified.push(key);
        storage.setJson(StorageKey.Daily, data);
    }

    markDailyDone(day: number, moves: number, date = new Date(), puzzleYear = date.getFullYear()): void {
        const sameDay = puzzleYear === date.getFullYear() && day === dayOfYearFromDate(date);
        const { month, day: dayOfMonth } = monthDayFromDayOfYear(day);
        this.markDailyDateDone(sameDay ? dateKey(date) : dateKey(new Date(puzzleYear, month - 1, dayOfMonth)), moves, sameDay, date);
    }

    dailyStatus(key: string, date = new Date()): { done: boolean; moves: number } {
        const moves = this._daily(date).dates[key];
        return { done: moves !== undefined, moves: moves ?? 0 };
    }

    dailyDone(date = new Date()): number[] {
        return Object.keys(this._daily(date).dates).filter(key => key.startsWith(date.getFullYear() + '-'))
            .map(key => dateFromKey(key)).filter(item => item !== null).map(dayOfYearFromDate)
            .filter((day, index, items) => items.indexOf(day) === index);
    }

    streak(date = new Date()): number {
        const qualified = new Set(this._daily(date).qualified);
        let key = dateKey(date);
        if (!qualified.has(key)) key = yesterday(date);
        let streak = 0;
        while (qualified.has(key)) {
            streak++;
            key = yesterday(dateFromKey(key)!);
        }
        return streak;
    }

    bestMoves(day: number, date = new Date()): number {
        const { month, day: dayOfMonth } = monthDayFromDayOfYear(day);
        const key = day === dayOfYearFromDate(date) ? dateKey(date) : dateKey(new Date(date.getFullYear(), month - 1, dayOfMonth));
        return this.dailyStatus(key, date).moves;
    }

    canUseHint(date = new Date()): boolean {
        return this._daily(date).lastHintDate < dateKey(date);
    }

    markHintUsed(date = new Date()): void {
        const data = this._daily(date);
        data.lastHintDate = dateKey(date);
        storage.setJson(StorageKey.Daily, data);
    }
}

export const replayStore = new ReplayStoreImpl();
