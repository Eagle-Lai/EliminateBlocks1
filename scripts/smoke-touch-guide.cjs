/** Exercise the four lessons and live controls with a real mobile touch stream. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
    const browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
        headless: true, args: ['--enable-unsafe-swiftshader', '--no-sandbox'],
    });
    try {
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
        await page.goto(process.argv[2] || 'http://127.0.0.1:8136/');
        await page.waitForFunction(() => window.cc?.js.getClassByName('UIManager')?.instance?.get('home'), {timeout: 60000});
        await page.evaluate(() => {
            const type = name => cc.js.getClassByName(name);
            const ui = type('UIManager').instance;
            const canvas = cc.director.getScene().getComponentsInChildren(type('cc.Canvas'))[0].node;
            window.gameController = () => ui.get('gameScreen')?.node.getComponent(type('GameController'));
            window.entry = canvas.getComponent(type('GameEntry'));
            window.touchPoint = (nodePath, viewKey = 'gameScreen') => {
                const node = ui.get(viewKey).node.getChildByPath(nodePath);
                const root = canvas.getComponent(type('cc.UITransform'));
                const local = root.convertToNodeSpaceAR(node.worldPosition);
                const rect = document.querySelector('canvas').getBoundingClientRect();
                return {
                    x: rect.left + (0.5 + local.x / root.width) * rect.width,
                    y: rect.top + (0.5 - local.y / root.height) * rect.height,
                };
            };
            ui.get('home').endlessBtn.onClick();
        });
        const state = name => page.waitForFunction(s => gameController()?._fsm.state === s, {timeout: 10000}, name);
        const step = index => page.waitForFunction(i => gameController()?._tutorial?.step === i, {timeout: 4000}, index);
        const point = (name, viewKey) => page.evaluate((p, k) => touchPoint(p, k || 'gameScreen'), name, viewKey);
        const tap = async (name, viewKey) => {
            const {x,y} = await point(name, viewKey);
            await page.touchscreen.tap(x,y);
        };
        const shot = async name => {
            if (!process.env.SHOT_OUT) return;
            fs.mkdirSync(process.env.SHOT_OUT, { recursive: true });
            await page.screenshot({path:path.join(process.env.SHOT_OUT, name + '.png')});
        };
        const board = () => page.evaluate(() => {
            const g = gameController();
            return JSON.stringify([g._piece, g._nextPiece, g._run.movesLeft, g._score.score, g._run.lockCount]);
        });
        const drag = async (x,y,distance) => {
            const touch = await page.touchscreen.touchStart(x,y);
            await touch.move(x + distance,y);
            await touch.end();
        };
        async function checkSpotlight(onDrop = false) {
            const aligned = await page.evaluate(useDrop => {
                const g = gameController();
                const overlay = g._tutorial.root;
                const target = useDrop ? g._view.pad.dropBtn.node : overlay.getChildByName('PracticePiece');
                const spot = overlay.getChildByPath('Shade/Spot');
                const gesture = overlay.getChildByName('Gesture');
                const alignedWith = n => Math.hypot(n.worldPosition.x - target.worldPosition.x,
                    n.worldPosition.y - target.worldPosition.y) < 1;
                return alignedWith(spot) && alignedWith(gesture) && !g._view.piece.node.active &&
                    (!useDrop || target.parent === overlay.getChildByName('Target'));
            }, onDrop);
            assert.ok(aligned, '聚光与指尖动画对准当前目标');
        }
        async function practice(capture) {
            await state('tutorial');
            await checkSpotlight();
            const restart = await point('TouchTutorial/RestartGuide'), skip = await point('TouchTutorial/Skip');
            assert.ok(skip.x > restart.x && skip.x < page.viewport().width / 2 && Math.abs(skip.y - restart.y) < 2);
            const before = await board();
            const { x, y } = await point('TouchTutorial/PracticePiece');
            if (capture) await shot('guide-move');
            await drag(x,y,45);
            await step(1);
            await page.touchscreen.tap(x,y);
            await step(2);
            const press = await page.touchscreen.touchStart(x,y);
            await page.waitForFunction(() => gameController()._tutorial.softSteps >= 2);
            if (capture) await shot('guide-hold');
            await press.end();
            await step(3);
            await checkSpotlight(true);
            if (capture) await shot('guide-drop');
            assert.equal(await board(), before);
            await tap('TouchTutorial/Target/Btn_Drop');
            await state('playing');
            assert.equal(await board(), before);
            assert.ok(await page.evaluate(() => {
                const g = gameController();
                return g._view.pad.dropBtn.node.parent === g._view.pad.node && g._view.piece.node.active;
            }), '还原正式落块与原直落按钮');
            assert.equal(await page.evaluate(() => localStorage.getItem('tm.touchTutorial.seen')), 'true');
        }
        await state('playing');
        await tap('HUD/Btn_PracticeSkip');
        await page.waitForFunction(() => gameController()?._config.mode === 'endless' && gameController()?._fsm.state === 'playing');
        await tap('HUD/Btn_Help');
        await practice(true);
        await shot('endless-controls');
        // Use the blank area previously occupied by the three controls.
        const drop = await point('Pad/Btn_Drop');
        const x = drop.x - 165;
        const y = drop.y;
        const pose = () => page.evaluate(() => {
            const p = gameController()._piece;
            return [p.x,p.y,p.rotation];
        });
        const initial = await pose();
        await drag(x,y,33);
        assert.ok((await pose())[0] > initial[0]);
        await page.touchscreen.tap(x,y);
        const rotated = await pose();
        assert.notEqual(rotated[2], initial[2]);
        const press = await page.touchscreen.touchStart(x,y);
        await page.waitForFunction(start => gameController()._piece.y >= start + 3, {timeout: 1600}, rotated[1]);
        await press.end();
        const released = await pose();
        await sleep(220);
        assert.deepEqual(await pose(), released);
        assert.equal(released[2], rotated[2]);
        await tap('Pad/Btn_Drop');
        await page.waitForFunction(() => gameController()._run.lockCount === 1);
        await state('playing');

        for (const mode of ['endless','level','daily']) {
            if (mode === 'level') await page.setViewport({width: 360, height: 640, isMobile: true, hasTouch: true});
            if (mode === 'level') await page.evaluate(() => entry._startLevel(1));
            if (mode === 'daily') await page.evaluate(() => entry._startDaily(332, (new Date().getFullYear() - 1) + '-11-28'));
            await state('playing');
            assert.equal(await page.evaluate(() => gameController()._config.mode), mode);
            const left = await point('HUD/Btn_Settings'), help = await point('HUD/Btn_Help');
            const viewport = page.viewport();
            assert.ok(left.x < help.x && help.x < viewport.width / 2 && help.y < viewport.height / 4);
            await tap('HUD/Btn_Settings');
            await state('paused');
            const snapshot = await board();
            await page.waitForFunction(() => !!cc.js.getClassByName('UIManager').instance.get('settings')?.backBtn.onClick);
            await tap('Card/Btn_Contrast', 'settings');
            await sleep(320);
            assert.equal(await board(), snapshot);
            await tap('Card/Btn_Back', 'settings');
            await state('playing');
            assert.ok(await page.evaluate(() => {
                const v = gameController()._view;
                const enabled = localStorage.getItem('tm.settings.highContrast') === 'true';
                const cells = [v.hud.next0, ...v.piece._cells, ...v.piece._ghosts, ...v.board._views.values()];
                return cells.filter(cell => cell.node.activeInHierarchy).every(cell =>
                    cell.node.getChildByName('ColorSymbol')?.active === enabled);
            }), '设置返回后当前块、落点、预览和盘面采用本次对比度');
            await tap('HUD/Btn_Help');
            await state('tutorial');
            const grid = await point('TouchTutorial/PracticePiece');
            await drag(grid.x, grid.y, -44);
            await step(1);
            if (mode === 'daily') {
                await page.setViewport({width: 430, height: 932, isMobile: true, hasTouch: true});
                await page.waitForFunction(() => gameController()._layout.height === Math.round(750 * 932 / 430));
                await checkSpotlight();
            }
            await tap('TouchTutorial/RestartGuide');
            await step(0);
            await tap('TouchTutorial/Skip');
            await state('playing');
            await tap('HUD/Btn_Help');
            await practice(false);
        }
        assert.deepEqual(errors, []);
        console.log('通过：跳过首消进入无尽、四步手势教学、松手恢复、正式直落、三模式反复重看、残局局面与步数保持。');
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
