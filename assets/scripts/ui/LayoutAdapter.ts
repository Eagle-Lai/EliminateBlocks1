/**
 * 布局适配：把屏幕尺寸换算成「顶栏 / 棋盘 / 控制区」的具体坐标与格子边长。
 * 所有 UI 都基于这里的结果摆放，任何分辨率下不出现硬编码像素。
 */
import { view } from 'cc';
import { TUNING } from '../config/GameTuning';

export interface LayoutInfo {
    width: number;
    height: number;
    safeTop: number;
    safeBottom: number;
    /** 右侧标题避开微信胶囊时，标题与卡片行的下移量。 */
    titleOffset: number;
    /** 左侧操作按钮行中心 Y */
    headerCenterY: number;
    /** 顶栏卡片行中心 Y */
    cardsCenterY: number;
    /** 棋盘中心 Y */
    boardCenterY: number;
    boardCenterX: number;
    outerGap: number;
    boardW: number;
    boardH: number;
    cell: number;
    /** 控制区中心 Y */
    padCenterY: number;
    /** 底部提示中心 Y */
    hintCenterY: number;
    /** 顶栏卡片可用总宽 */
    contentWidth: number;
}

const HEADER_H = 52;
const HEADER_GAP = 16;
const CARDS_H = 96;

export class LayoutAdapter {
    /**
     * 设计单位下的真实可视区域。
     * `SHOW_ALL` 在窗口比例宽于设计比例时会左右留边，此时相机实际渲染的范围比设计框更大，
     * 全屏元素（背景、弹窗遮罩）要按这个尺寸铺，否则留边处会露出清屏色/亮边。
     */
    static viewport(designW: number, designH: number): { width: number; height: number } {
        const frame = view.getFrameSize();
        const scale = Math.min(frame.width / designW, frame.height / designH);
        if (!(scale > 0)) return { width: designW, height: designH };
        return {
            width: Math.max(designW, Math.round(frame.width / scale)),
            height: Math.max(designH, Math.round(frame.height / scale)),
        };
    }

    static compute(width: number, height: number, safeTop: number, safeBottom: number, titleOffset = 0): LayoutInfo {
        const margin = TUNING.ui.margin;
        const contentWidth = width - margin * 2;

        const top = height / 2 - safeTop;
        const bottom = -height / 2 + safeBottom;

        const headerCenterY = top - HEADER_H / 2;
        const cardsCenterY = top - titleOffset - HEADER_H - HEADER_GAP - CARDS_H / 2;

        const hintCenterY = bottom + TUNING.ui.hintHeight / 2;
        const padBottom = bottom + TUNING.ui.hintHeight;
        // Keep the drop artwork's 42-unit shadow padding inside the canvas on devices without a bottom inset.
        const padCenterY = Math.max(padBottom + 32, -height / 2 + 48) + TUNING.ui.padHeight / 2;

        // Reserve the header, tray border and drop control in design units.
        const boardTop = top - titleOffset - 260;
        // The tray artwork extends 58.5 units past the cells. Leave room above the touch target.
        const boardBottom = padCenterY + TUNING.ui.padHeight / 2 + 76;
        const boardAreaH = boardTop - boardBottom;
        const preferredCell = Math.max(TUNING.ui.cellMin, Math.min(55, (contentWidth - 140) / TUNING.board.cols));
        const cell = Math.max(1, Math.min(preferredCell, boardAreaH / TUNING.board.rows));

        return {
            width,
            height,
            safeTop,
            safeBottom,
            titleOffset,
            headerCenterY,
            cardsCenterY,
            outerGap: Math.max(0, (boardAreaH - cell * TUNING.board.rows) / 2 - 8),
            boardCenterX: 0,
            boardCenterY: (boardTop + boardBottom) / 2,
            boardW: cell * TUNING.board.cols,
            boardH: cell * TUNING.board.rows,
            cell,
            padCenterY,
            hintCenterY,
            contentWidth,
        };
    }
}
