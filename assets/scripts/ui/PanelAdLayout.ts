import { Node, UITransform } from 'cc';
import { HomeView } from '../view/HomeView';
import { ChapterMapView } from '../view/ChapterMapView';
import { DailyPanelView } from '../view/DailyPanelView';
import type { UIView } from './UIView';

/** All measurements are in the original prefab coordinates. Button hit areas and artwork retain their width. */
function row(node: Node) {
    const { height, anchorY } = node.getComponent(UITransform)!;
    const y = node.position.y;
    return { node, y, top: y + height * (1 - anchorY), bottom: y - height * anchorY };
}

export class PanelAdLayout {
    static forView(view: UIView): PanelAdLayout | null {
        if (view instanceof HomeView) {
            return new PanelAdLayout(view, [view.hintLabel!.node], view.bestLabel!.node,
                view.settingsBtn!.node, view.leaderboardBtn!.node, view.weeklyBtn!.node);
        }
        if (view instanceof ChapterMapView) {
            return new PanelAdLayout(view, [view.backBtn!.node, view.rewardBtn!.node], view.levelGrid!,
                view.topBackBtn!.node);
        }
        if (view instanceof DailyPanelView) {
            return new PanelAdLayout(view, [view.playBtn!.node, view.hintBtn!.node], view.goalLabel!.node.parent!,
                view.backBtn!.node, view.todayBtn!.node);
        }
        return null;
    }

    private readonly footer: ReturnType<typeof row>[];
    private readonly preceding: ReturnType<typeof row>;
    private readonly alternate?: ReturnType<typeof row>;
    private readonly headerTop: number;
    private readonly rightTop: number;
    private readonly backdropBottom: number;

    private constructor(private readonly panel: UIView, footer: Node[], preceding: Node, header: Node,
        rightHeader?: Node, alternate?: Node) {
        this.footer = footer.map(row);
        this.preceding = row(preceding);
        this.alternate = alternate && row(alternate);
        this.headerTop = row(header).top;
        this.rightTop = rightHeader ? row(rightHeader).top : -Infinity;
        this.backdropBottom = row(panel.node.getChildByName('Bg')!).bottom;
    }

    /** Keep the footer above floor, the top controls clear of the safe area, and the backdrop over the bottom edge. */
    fit(floor: number, ceiling: number, capsuleCeiling: number, screenBottom: number): boolean {
        const gap = 8;
        const footerTop = Math.max(...this.footer.map(item => item.top));
        const footerBottom = Math.min(...this.footer.map(item => item.bottom));
        const needed = Math.max(0, floor - footerBottom);
        let lift = Math.min(needed, Math.max(0, this.preceding.bottom - gap - footerTop));
        let lowest = footerBottom + lift;
        // The home hint can also occupy the gap between the weekly button and the printed record badge.
        if (lowest < floor && this.alternate) {
            const middle = (this.alternate.bottom + this.preceding.top) / 2;
            if (this.alternate.bottom - this.preceding.top >= footerTop - footerBottom + gap) {
                lift = middle - (footerTop + footerBottom) / 2;
                lowest = this.preceding.bottom;
            }
        }
        const shift = Math.max(0, floor - lowest);
        const headroom = Math.max(0, Math.min(ceiling - this.headerTop, capsuleCeiling - this.rightTop,
            screenBottom - this.backdropBottom));
        if (shift > headroom) return false;
        this.place(lift, shift);
        return true;
    }

    reset(): void { this.place(0, 0); }

    private place(lift: number, shift: number): void {
        const root = this.panel.node;
        if (root.position.y !== shift) root.setPosition(root.position.x, shift, root.position.z);
        for (const { node, y } of this.footer) {
            if (node.position.y !== y + lift) node.setPosition(node.position.x, y + lift, node.position.z);
        }
    }
}
