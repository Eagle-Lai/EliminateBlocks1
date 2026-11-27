import { AD_CONFIG_CLOUD, AD_PLACEMENTS, type AdUnitIds } from '../config/WechatAds';
import { Logger } from '../utils/Logger';

interface AdDocument {
    schemaVersion: 1;
    adUnits: AdUnitIds;
}

function parseDocument(data: unknown): AdDocument | null {
    const doc = data as Partial<AdDocument> | null;
    if (!doc || doc.schemaVersion !== 1 || typeof doc.adUnits !== 'object' || !doc.adUnits) return null;
    const ids = {} as AdUnitIds;
    for (const key of AD_PLACEMENTS) {
        const id = doc.adUnits[key];
        if (typeof id !== 'string' || (id !== '' && !/^adunit-[a-zA-Z0-9]{1,64}$/.test(id))) return null;
        ids[key] = id;
    }
    return { schemaVersion: 1, adUnits: ids };
}

export interface AdConfigCloud {
    init(options: { env?: string }): void | Promise<void>;
    database(): { collection(name: string): { doc(id: string): { get(): Promise<{ data: unknown }> } } };
}

export class CloudAdConfig {
    private initialized = false;
    private stopped = false;
    private loading = false;
    private lastAttempt = -Infinity;
    private current: AdDocument | null = null;

    constructor(private cloud: AdConfigCloud, private readCache: () => unknown,
                private writeCache: (doc: AdDocument) => void, private apply: (ids: AdUnitIds) => void) {}

    start(): void {
        this.current = parseDocument(this.readCache());
        if (this.current) this.apply(this.current.adUnits);
        void this.refresh();
    }

    /** 启动、回前台和前台定时共用一次请求；短时间切换前台不会重复读取。 */
    async refresh(): Promise<void> {
        if (this.stopped || this.loading || Date.now() - this.lastAttempt < 30_000) return;
        this.loading = true;
        this.lastAttempt = Date.now();
        let timer: ReturnType<typeof setTimeout>;
        try {
            const timeout = new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error('配置请求超时')), 8000);
            });
            const raw = await Promise.race([this.readCloud(), timeout]);
            if (this.stopped) return;
            const next = parseDocument(raw);
            if (!next) throw new Error('配置格式无效，请检查 schemaVersion 和五个 adUnits 字段');
            if (this.current && AD_PLACEMENTS.every(key => next.adUnits[key] === this.current.adUnits[key])) return;
            this.apply(next.adUnits);
            this.current = next;
            this.writeCache(next);
        } catch (err) {
            if (!this.stopped) Logger.warn('CloudAdConfig', '读取广告配置失败，保留当前配置', err);
        } finally {
            clearTimeout(timer);
            this.loading = false;
        }
    }

    private async readCloud(): Promise<unknown> {
        if (!this.initialized) {
            await this.cloud.init(AD_CONFIG_CLOUD.env ? { env: AD_CONFIG_CLOUD.env } : {});
            this.initialized = true;
        }
        const doc = this.cloud.database().collection(AD_CONFIG_CLOUD.collection).doc(AD_CONFIG_CLOUD.document);
        return (await doc.get()).data;
    }

    stop(): void {
        this.stopped = true;
    }
}
