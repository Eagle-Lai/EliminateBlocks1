import { WEEKLY, weeklyWindow, type WeeklyReplay } from '../core/WeeklyChallenge';
import { storage } from './StorageService';

const key = 'tm.weekly.' + WEEKLY.id + '.v' + WEEKLY.version;

export interface WeeklyBest {
    best: number;
    submitted: number;
    attempts: number;
    pending?: { score: number; replay: WeeklyReplay };
}

export function weeklyBest(): WeeklyBest {
    return storage.getJson(key, { best: 0, submitted: -1, attempts: 0 });
}

export function recordWeekly(score: number, actions: string, eligible: boolean): WeeklyBest {
    const data = weeklyBest();
    data.best = Math.max(data.best, score);
    data.attempts++;
    if (eligible && weeklyWindow(Date.now()) && actions.length > 0 && actions.length <= WEEKLY.maxActions &&
        score > Math.max(data.submitted, data.pending?.score ?? -1)) {
        data.pending = { score, replay: { version: WEEKLY.version, challenge: WEEKLY.id, actions } };
    }
    storage.setJson(key, data);
    return data;
}

export function acknowledgeWeekly(score: number): void {
    const data = weeklyBest();
    data.submitted = Math.max(score, data.submitted);
    if (data.pending && data.pending.score <= data.submitted) delete data.pending;
    storage.setJson(key, data);
}
