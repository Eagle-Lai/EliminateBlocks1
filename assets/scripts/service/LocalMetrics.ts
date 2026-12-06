/** Bounded, session-local development evidence. */
type Field = string | number | boolean;

const events: { name: string; at: number; fields: Record<string, Field> }[] = [];

export function metric(name: string, fields: Record<string, Field> = {}): void {
    events.push({ name, at: Date.now(), fields });
    if (events.length > 1000) events.shift();
}

export function exportMetrics(): string {
    return JSON.stringify({ schema: 1, events });
}

export function exposeLocalMetrics(): void {
    if (typeof location !== 'undefined' && ['localhost', '127.0.0.1'].indexOf(location.hostname) >= 0) {
        (globalThis as { exportGameMetrics?: () => string }).exportGameMetrics = exportMetrics;
    }
}
