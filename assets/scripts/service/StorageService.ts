/** 本地存档：读写封装 + JSON + 版本 + 异常降级（读写失败不影响游戏）。 */
import { sys } from 'cc';
import { LEVELS } from '../config/LevelTable';
import { Logger } from '../utils/Logger';

const VERSION = 1;

interface Wallet {
    balance: number;
    chapterRewards: number[];
    freeHintUsed: boolean;
    lastHintDate: string;
}

class StorageServiceImpl {
    private _memory = new Map<string, string>();
    private _pending = new Set<string>();

    private get _store(): Storage | null {
        try {
            return sys.localStorage ?? null;
        } catch {
            return null;
        }
    }

    getNumber(key: string, fallback = 0): number {
        const raw = this.getString(key, '');
        if (!raw.trim()) return fallback;
        // Early builds wrote earned coins with setJson and spent them with set.
        const data = raw.startsWith('{') ? this.getJson<unknown>(key, fallback) : Number(raw);
        const value = key === StorageKey.Coins && data && typeof data === 'object' ? (data as Wallet).balance : data;
        return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
    }

    getString(key: string, fallback = ''): string {
        const store = this._store;
        if (!store || this._pending.has(key)) return this._memory.get(key) ?? fallback;
        try {
            const v = store.getItem(key);
            return v === null ? fallback : v;
        } catch (err) {
            Logger.warn('Storage', '读取失败', err);
            return this._memory.get(key) ?? fallback;
        }
    }

    set(key: string, value: string | number | boolean): void {
        const raw = String(value);
        this._memory.set(key, raw);
        this._pending.add(key);
        this.flushPending();
    }

    /** 保留失败的键；删除也排队，恢复后只提交该键的最新状态。 */
    flushPending(): void {
        if (!this._pending.size) return;
        const store = this._store;
        if (!store) return;
        // 先释放空间，再补写可能因配额不足而失败的记录。
        const keys = Array.from(this._pending);
        for (const key of keys.filter(k => !this._memory.has(k)).concat(keys.filter(k => this._memory.has(k)))) {
            try {
                const value = this._memory.get(key);
                if (value === undefined) store.removeItem(key);
                else store.setItem(key, value);
                this._pending.delete(key);
            } catch (err) {
                Logger.warn('Storage', '存档待同步', key, err);
            }
        }
    }

    getBool(key: string, fallback = false): boolean {
        const raw = this.getString(key, '');
        if (raw === '') return fallback;
        return raw === 'true' || raw === '1';
    }

    soundEnabled(key: typeof StorageKey.Music | typeof StorageKey.Effects): boolean {
        return this.getBool(key, !this.getBool(StorageKey.Muted));
    }

    /** 读 JSON：损坏时清坏键并回退默认值 */
    getJson<T>(key: string, fallback: T): T {
        const raw = this.getString(key, '');
        if (!raw) return fallback;
        try {
            const parsed = JSON.parse(raw) as { v?: number; data?: T };
            if (parsed && typeof parsed === 'object' && 'v' in parsed && 'data' in parsed) {
                if (parsed.v !== VERSION) return fallback;
                return parsed.data as T;
            }
            return parsed as unknown as T;
        } catch (err) {
            Logger.warn('Storage', `JSON 损坏，已清理：${key}`, err);
            this.remove(key);
            return fallback;
        }
    }

    setJson<T>(key: string, data: T): void {
        try {
            this.set(key, JSON.stringify({ v: VERSION, data }));
        } catch (err) {
            Logger.warn('Storage', `JSON 写入失败：${key}`, err);
        }
    }

    remove(key: string): void {
        this._memory.delete(key);
        this._pending.add(key);
        this.flushPending();
    }

    levelProgress(): { unlocked: number; stars: Record<number, number> } {
        const record = this.getJson<{ unlocked?: number; stars?: Record<string, number> } | null>(StorageKey.LevelStars, null);
        const stars: Record<number, number> = {};
        let unlocked = 1;
        for (const key of Object.keys(record?.stars ?? {})) {
            const id = Number(key);
            const rating = record!.stars![key];
            if (!Number.isInteger(id) || id < 1 || id > LEVELS.length || !Number.isInteger(rating) || rating < 0) continue;
            // Only victory wrote an entry. A stored zero is a completed non-score goal.
            stars[id] = Math.min(3, Math.max(1, rating));
            unlocked = Math.max(unlocked, Math.min(LEVELS.length, id + 1));
        }
        if (Number.isInteger(record?.unlocked)) unlocked = Math.max(unlocked, Math.min(LEVELS.length, record!.unlocked!));
        return { unlocked, stars };
    }

    endlessBest(): number {
        const own = this.getNumber(StorageKey.EndlessBest, -1);
        if (Number.isSafeInteger(own) && own >= 0) return own;
        const shadow = this.getJson<{ bestScore?: number } | null>(StorageKey.Shadow, null);
        const index = this.getJson<{ mode: string; score: number }[]>(StorageKey.ReplayIndex, []);
        const candidates = [shadow?.bestScore, ...(Array.isArray(index)
            ? index.filter(item => item?.mode === 'endless').map(item => item.score) : [])];
        const best = Math.max(-1, ...candidates.filter(score => Number.isSafeInteger(score) && score! >= 0));
        if (best >= 0) this.set(StorageKey.EndlessBest, best);
        return best;
    }

    wallet(): Wallet {
        const raw = this.getJson<Partial<Wallet> | number>(StorageKey.Coins, 0);
        return {
            balance: Math.max(0, this.getNumber(StorageKey.Coins)),
            chapterRewards: typeof raw === 'object' && Array.isArray(raw?.chapterRewards) ? raw.chapterRewards : [],
            freeHintUsed: typeof raw === 'object' && raw?.freeHintUsed === true,
            lastHintDate: typeof raw === 'object' ? raw?.lastHintDate ?? '' : '',
        };
    }

    claimChapterReward(chapter: number, amount: number): boolean {
        const wallet = this.wallet();
        if (wallet.chapterRewards.indexOf(chapter) >= 0) return false;
        wallet.balance += amount;
        wallet.chapterRewards.push(chapter);
        this.setJson(StorageKey.Coins, wallet);
        return true;
    }

    changeCoins(amount: number): number {
        const wallet = this.wallet();
        const old = wallet.balance;
        wallet.balance = Math.max(0, wallet.balance + amount);
        this.setJson(StorageKey.Coins, wallet);
        return wallet.balance - old;
    }

    useDailyHint(day: string, price: number, free: boolean): boolean {
        const wallet = this.wallet();
        if (wallet.lastHintDate >= day || wallet.balance < price || (free && wallet.freeHintUsed)) return false;
        wallet.balance -= price;
        wallet.freeHintUsed ||= free;
        wallet.lastHintDate = day;
        this.setJson(StorageKey.Coins, wallet);
        return true;
    }
}

export const storage = new StorageServiceImpl();

export const StorageKey = {
    TouchTutorialSeen: 'tm.touchTutorial.seen',
    EndlessBest: 'tm.rank.endless.best',
    LevelBest: 'tm.level.best',
    DailyBest: 'tm.daily.best',
    FirstClear: 'tm.firstClear',
    FirstClearVersion: {
        release: 'tm.firstClear.releaseVersion',
        develop: 'tm.firstClear.developVersion',
        trial: 'tm.firstClear.trialVersion',
    },
    BestScore: 'tm.best',
    BestLevel: 'tm.best.level',
    Muted: 'tm.muted',
    Music: 'tm.settings.music',
    Effects: 'tm.settings.effects',
    LastInterstitial: 'tm.ads.interstitial.last',
    PlayCount: 'tm.plays',
    Coins: 'tm.coins',
    LevelStars: 'tm.level',
    Daily: 'tm.daily',
    Shadow: 'tm.shadow',
    ReplayIndex: 'tm.replay.index',
    ReplayPrefix: 'tm.replay.',
    Settings: 'tm.settings',
    LowMotion: 'tm.settings.lowMotion',
    Contrast: 'tm.settings.highContrast',
    Vibration: 'tm.settings.vibration',
} as const;
