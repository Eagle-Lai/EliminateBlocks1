/** 导航：把屏幕跳转从 controller 解耦，由 GameEntry 注册实现。 */
export interface NavigatorHandlers {
    toHome: (fresh?: boolean) => void;
    toChapter: (chapter?: number) => void;
    toDaily: () => void;
    startLevel: (id: number) => void | Promise<void>;
    startDaily: (dayOfYear: number) => void;
    startEndless: () => void;
    openSettings: (onBack?: () => void) => void;
    openWeeklyLeaderboard: (back?: () => void) => void;
    openLeaderboard: (back?: () => void) => void;
}

const noop = (): void => {
    /* 未注册 */
};

export const nav: NavigatorHandlers = {
    toHome: noop,
    toChapter: noop,
    toDaily: noop,
    startLevel: noop,
    startDaily: noop,
    startEndless: noop,
    openSettings: noop,
    openWeeklyLeaderboard: noop,
    openLeaderboard: noop,
};

export function setNavigator(handlers: Partial<NavigatorHandlers>): void {
    Object.assign(nav, handlers);
}
