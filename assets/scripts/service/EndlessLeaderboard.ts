import { metric } from './LocalMetrics';

export interface LeaderboardRow {
    rank: number;
    name: string;
    score: number;
    isMe: boolean;
}

export interface LeaderboardPage {
    top: LeaderboardRow[];
    me: LeaderboardRow | null;
}

export type LeaderboardRequest = { action: 'submit'; score: number } | { action: 'list' };

interface LocalRecords {
    getBest(): number;
    saveBest(score: number): void;
    getSynced(): number;
    saveSynced(score: number): void;
}

export class EndlessLeaderboard {
    private uploading: Promise<void> | null = null;
    private readonly synced = new Set<() => void>();

    constructor(private local: LocalRecords, private call: (request: LeaderboardRequest) => Promise<unknown>) {}

    record(score: number): void {
        if (Number.isSafeInteger(score) && score >= 0 && score > this.local.getBest()) this.local.saveBest(score);
    }

    get pending(): boolean { return this.best > this.local.getSynced(); }
    get best(): number { return this.local.getBest(); }

    onSynced(listener: () => void): () => void {
        this.synced.add(listener);
        return () => this.synced.delete(listener);
    }

    async sync(): Promise<void> {
        if (this.uploading) return this.uploading;
        if (this.local.getBest() <= this.local.getSynced()) return;
        this.uploading = this.uploadBest();
        try {
            await this.uploading;
        } finally {
            this.uploading = null;
        }
    }

    private async uploadBest(): Promise<void> {
        for (;;) {
            const score = this.local.getBest();
            if (!Number.isSafeInteger(score) || score < 0 || score <= this.local.getSynced()) return;
            const result = await this.call({ action: 'submit', score }) as { accepted?: boolean } | null;
            if (result?.accepted !== true) throw new Error('Score submission failed');
            if (score > this.local.getSynced()) this.local.saveSynced(score);
            metric('leaderboard_sync', { success: true });
            for (const listener of this.synced) listener();
        }
    }

    async list(): Promise<LeaderboardPage> {
        const page = await this.call({ action: 'list' }) as LeaderboardPage | null;
        if (!page || !Array.isArray(page.top) || page.top.length > 5 || page.me === undefined)
            throw new Error('Invalid leaderboard response');
        return page;
    }
}
