/** Run against a freshly built web-mobile URL. Uses an isolated Chromium profile. */
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer-core');
require('tsx/cjs');
const { LEVELS } = require('../assets/scripts/config/LevelTable.ts');
const { levelConfig, endlessConfig } = require('../assets/scripts/app/GameMode.ts');
const { GreedyBot } = require('../assets/scripts/core/Solver.ts');
const { RunBootstrapper } = require('../assets/scripts/controller/RunBootstrapper.ts');

async function main() {
    const browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
        headless: true,
        args: ['--enable-unsafe-swiftshader', '--no-sandbox'],
    });
    try {
        const page = await browser.newPage();
        await page.setViewport({ width: 375, height: 667 });
        if (process.env.SHOT_OUT) {
            const fs = require('node:fs');
            const path = require('node:path');
            fs.mkdirSync(process.env.SHOT_OUT, { recursive: true });
            await page.exposeFunction('captureSample', name => page.screenshot({
                path: path.join(process.env.SHOT_OUT, name + '.png'),
            }).then(() => undefined));
        }
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(process.argv[2] || 'http://127.0.0.1:8123/');
        await page.waitForFunction(() => window.cc?.js.getClassByName('UIManager')?.instance?.get('home'), { timeout: 60000 });
        const paths = {};
        for (const id of [121, 179, 180]) {
            const config = levelConfig(LEVELS[id - 1]);
            const run = GreedyBot.playLevel(config, RunBootstrapper.buildBoard(config));
            assert.equal(run.done, true);
            paths[id] = run;
        }
        const config = endlessConfig(221);
        const opening = GreedyBot.playLevel({ ...config, goal: {type:'score', target:20000} }, RunBootstrapper.buildBoard(config), 40);
        const dailyMoves = require('./gen-content/daily-solutions.json')['332'].moves;
        const results = await page.evaluate(async (paths, dailyMoves, opening) => {
            const component = name => cc.js.getClassByName(name);
            const ui = component('UIManager').instance;
            const entry = cc.director.getScene().getComponentsInChildren(component('GameEntry'))[0];
            const controller = () => ui.get('gameScreen')?.node.getComponent(component('GameController'));
            const results = [];
            const check = (condition, detail) => {
                if (!condition) throw Error(detail);
                results.push(detail);
            };
            const wait = async (predicate, label) => {
                const deadline = Date.now() + 15000;
                while (!predicate()) {
                    if (Date.now() > deadline) throw Error('等待超时 ' + label + ' ' + ui.debugStack());
                    await new Promise(resolve => setTimeout(resolve, 20));
                }
            };
            async function capture(name) {
                if (!window.captureSample) return;
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                await window.captureSample(name);
            }
            const playing = () => controller()?._fsm.state === 'playing' && controller()._piece;
            const ready = () => wait(playing, 'playing');
            const over = () => wait(() => controller()?._fsm.state === 'over' && ui.get('dialog')?.titleLabel?.string, 'over');
            async function home() { await entry._openHome(); await wait(() => ui.get('home'), 'home'); }

            localStorage.setItem('tm.touchTutorial.seen', 'true');
            ui.get('home').levelsBtn.onClick();
            await wait(() => ui.get('chapterMap'), 'chapter');
            ui.get('chapterMap').levelGrid.children[0].getComponent(component('LevelNodeView')).button.onClick();
            await ready();
            check(controller()._config.mode === 'level' && controller()._config.levelId === 1, '章节地图的首关以关卡模式开始');

            const first = controller();
            const hud = first._view.hud;
            check(hud.goalValueLabel.string === '还需消除 6 格' && !first._view.sugarRail.node.activeInHierarchy,
                '窄屏首关显示消除目标并收起糖能轨');
            await capture('tutorial');
            first.hardDrop();
            await wait(() => first._view.rimLights?.accentStrength > 0 && first._view.cornerLights?.accentStrength > 0
                && first._view.enamelLights?.accentStrength > 0, '首关普通三消点亮棋盘边框、光尾和四角光环');
            await ready();
            check(first._run.goal.cleared === 3 && first._score.score === 60 && hud.goalValueLabel.string === '还需消除 3 格',
                '真实 T 形首块在默认落点恰好消除三格');
            await capture('tutorial-after-drop');
            await first.startRun({ ...first._config, piecePrefix: [{shape:2, color:0, x:3}, {shape:2, color:0, x:3}] });
            while (first._piece.x < 7) {
                if (!first.tryMove(1, 0)) throw Error('首块无法移到右侧');
            }
            const overhangPid = first._piece.pid;
            first.hardDrop();
            await ready();
            const boardViewAtLanding = first._view.board;
            const bridgeIntact = () => [[14, 7], [15, 8], [14, 9], [14, 8]].every(([r, c]) => {
                const block = first._model.get(r, c);
                const view = boardViewAtLanding._views.get(block);
                const pos = boardViewAtLanding.cellToLocal(r, c);
                return block?.pid === overhangPid && view?.node.activeInHierarchy &&
                    Math.abs(view.node.scale.y - 1) < 0.005 && Math.abs(view.node.scale.x - 1) < 0.005 &&
                    Math.abs(view.node.position.y - pos.y) < 1 && Math.abs(view.node.position.x - pos.x) < 1;
            });
            await wait(bridgeIntact, 'T 形落定后的位置与尺寸');
            check(first._score.score === 0 && !first._model.get(15, 7) && !first._model.get(15, 9),
                'T 形零消除落定时两翼保持原形，下方两个空位保留');
            await capture('bridge-before-score');
            first.hardDrop();
            await ready();
            check(first._score.score === 60 && bridgeIntact() && !first._model.get(15, 7) && !first._model.get(15, 9),
                '左侧三消得到 60 分后，右侧 T 形和两处旧空洞都留在原位');
            await capture('bridge-after-score');
            // Reported red rectangle: an isolated orange over a blue pair, and a blue over the floor.
            await first.startRun({ ...first._config, colorCount: 5,
                initialBoard: [...Array(12).fill('..........'), '...1......', '..........', '...3.3....', '...3..00..'],
                piecePrefix: [{shape:2, color:0, x:7}] });
            const loose = [[12, 3], [14, 5]].map(([r, c]) => first._model.get(r, c));
            await capture('red-box-before');
            first.hardDrop();
            await ready();
            const supported = () => [[13, 3], [15, 5]].every(([r, c], i) => {
                const block = first._model.get(r, c);
                const node = boardViewAtLanding._views.get(block)?.node;
                const goal = boardViewAtLanding.cellToLocal(r, c);
                return block === loose[i] && node?.activeInHierarchy && Math.abs(node.position.y - goal.y) < 1;
            });
            await wait(supported, '红框内两格到达各自支撑位置');
            check(first._score.score === 60 && first._model.get(14, 3)?.type === 3, '别处三消后，橙格落在蓝格上，独立蓝格落到底行');
            await capture('red-box-after');
            await entry._startLevel(2);
            await ready();
            const scoring = controller();
            scoring.hardDrop();
            await wait(() => scoring._view.floats._slots.some(slot => slot.busy && slot.label.string === '+80'), '首消飘分');
            check(scoring._fsm.state === 'resolving' && scoring._view.hud.goalValueLabel.string === '得分 80 / 200' &&
                !scoring._view.hud.scoreLabel.node.activeInHierarchy, '第2关首消飘出 +80 的同一轮，目标卡同步到 80 / 200');
            await capture('score-after-drop');
            await ready();
            await entry._startLevel(5);
            await ready();
            const lesson = controller();
            lesson.hardDrop();
            await ready();
            const preview = lesson._nextPiece;
            const previewHud = lesson._view.hud;
            const previewSlots = [previewHud.next0, previewHud.next1, previewHud.next2, previewHud.next3, ...previewHud._extraNext];
            check(preview.cells.length === 5 && previewSlots.filter(s => s.node.active).length === 5 &&
                preview.cells.every((p,i) => previewSlots[i].spriteFrame === lesson._frames[p.color]),
                '第5关首落后显示完整的五格双色预览');
            lesson.hardDrop();
            await ready();
            check(lesson._piece === preview, '第三手兑现同一张五格预览');
            const before = preview.cells.map(p => ({...p}));
            lesson.rotate();
            const pv = lesson._view.piece;
            check(preview.rotation === 1 && preview.cells.every((p,i) =>
                p.r === before[i].c && p.c === Math.max(...before.map(q => q.r)) - before[i].r &&
                p.color === before[i].color && pv._cells[i].base.spriteFrame === lesson._frames[p.color] &&
                pv._ghosts[i].node.active), '旋转后五格的坐标、糖果纹理和落点虚影一致');
            lesson.hardDrop();
            await wait(() => playing() || lesson._fsm.state === 'over', '五格双色牌落定');
            if (playing() && lesson._piece.cells.length < 5) check(!pv._cells[4].node.active &&
                !pv._ghosts[4].node.active, '大牌切小后第五格与虚影收起');

            const orders = [
                { moves: [[1,6],[3,4],[2,4],[0,5],[2,3],[3,7],[0,3],[3,7]], partial: ['已完成 · 消除 30 格', '得分 600 / 630'] },
                { moves: [[1,1],[0,3],[0,1],[2,2],[3,6],[3,0],[1,3]], partial: ['还需消除 3 格', '已完成 · 得分 630 / 630'] },
            ];
            for (const {moves, partial} of orders) {
                await entry._startLevel(12);
                await ready();
                const game = controller();
                const card = game._view.hud;
                check(card.goalLabel.string === '完成以下两项目标' && !card.scoreLabel.node.activeInHierarchy &&
                    !card.levelLabel.node.activeInHierarchy && card.nextCard.activeInHierarchy, '双目标卡和下一块同时可见');
                await capture('dual-goal');
                for (let i = 0; i < moves.length; i++) {
                    const [rotation, x] = moves[i];
                    for (let turn = 0; turn < rotation; turn++) game.rotate();
                    while (game._piece.x !== x) {
                        if (!game.tryMove(Math.sign(x - game._piece.x), 0)) throw Error('样关横移被阻挡');
                    }
                    game.hardDrop();
                    if (i === moves.length - 1) await over();
                    else await ready();
                    if (i === moves.length - 2) {
                        check(card.goalValueLabel.string === partial.join('\n') && !game._run.goal.done,
                            '只完成一项仍可继续：' + partial.join('，'));
                        await capture(partial[0].startsWith('已完成') ? 'cells-first' : 'score-first');
                    }
                }
                const result = ui.get('dialog');
                await wait(() => Number(result.scoreLabel.string) === game._score.score, '结算分数动画');
                check(result.backdrops[0].active && result.starRow._count > 0 &&
                    result.rewardBtn.label.string === '看视频领 ' + (5 * result.starRow._count) + ' 金币',
                    '关卡通关显示胜利画面和对应的视频奖励入口');
                await capture('level-result');
                check(game._run.goal.done && result.subtitleLabel.string.includes(game._run.goal.cleared + ' 格') &&
                    Number(result.scoreLabel.string.replace(/,/g, '')) === game._score.score, '双目标最后一落结算实际格数和分数');
            }

            const setSave = (unlocked, stars) => localStorage.setItem('tm.level', JSON.stringify({ v: 1, data: {unlocked, stars} }));
            const pageButton = () => ui.get('chapterMap').pageBtn;
            const tab = i => ui.get('chapterMap').tabsRoot.children[i].getComponent(component('ChapterTabView'));
            const card = i => ui.get('chapterMap').levelGrid.children[i].getComponent(component('LevelNodeView'));
            async function playWitness(id) {
                await ready();
                const game = controller();
                check(game._config.levelId === id && game._run.lockCount === 0, '进入第 ' + id + ' 关并重置进度');
                for (const action of paths[id].actions) {
                    for (let i = 0; i < action.rotation; i++) game.rotate();
                    while (game._piece.x !== action.x) {
                        if (!game.tryMove(Math.sign(action.x - game._piece.x), 0)) throw Error('正式关卡横移被阻挡 ' + id);
                    }
                    game.hardDrop();
                    await wait(() => playing() || game._fsm.state === 'over', '落块结算');
                }
                await over();
                check(game._run.goal.done && game._run.lockCount === paths[id].steps &&
                    game._score.score === paths[id].score && game._run.goal.cleared === paths[id].cleared,
                    '第 ' + id + ' 关最后一落的格数、分数与机器人一致');
            }
            async function resourcesLoaded(theme, clip) {
                const game = controller();
                const bundle = cc.assetManager.getBundle('ch' + theme);
                await wait(() => {
                    const bg = cc.assetManager.getBundle('candy-ui')?.get('game/spriteFrame', cc.SpriteFrame);
                    const audio = cc.director.getScene().getComponentsInChildren(component('cc.AudioSource')).find(a => a.node.name === 'BgmHost');
                    return bg && bg === game._view.bg.spriteFrame &&
                        audio?.clip && audio.clip === bundle?.get(clip, cc.AudioClip);
                }, '章节主题、背景与音乐 ' + theme);
            }
            setSave(21, Object.fromEntries(Array.from({length:20}, (_, i) => [i+1, 1])));
            await entry._openChapter(1);
            const chapter = ui.get('chapterMap'), beforeClaim = entry._coins();
            chapter.rankBtn.onClick();
            await wait(() => ui.get('leaderboard')?.backBtn.onClick, '章节排行入口');
            ui.get('leaderboard').backBtn.onClick();
            check(ui.get('chapterMap') === chapter && chapter._chapter === 1, '章节排行返回原章节');
            chapter.rewardBtn.onClick();
            chapter.rewardBtn.onClick();
            check(entry._coins() === beforeClaim + 30 && !chapter.rewardBtn.interactable, '本章20关完成后章节奖励只发一次');
            setSave(120, {119: 2});
            await entry._openChapter(6);
            check(card(19).button.interactable && !tab(1).button.interactable, '旧档可选120，尚未通关时未额外开放121');
            setSave(120, {119: 2, 120: 3});
            await entry._openChapter(1);
            pageButton().onClick();
            check(pageButton().label.string === '上一页' && tab(1).button.interactable, '手机章节翻页可选第七章');
            tab(1).button.onClick();
            card(0).button.onClick();
            await ready();
            await resourcesLoaded(1, 'ch1_musicbox');
            await playWitness(121);
            const saved = JSON.parse(localStorage.getItem('tm.level')).data;
            check(saved.stars[120] === 3 && saved.stars[121] >= 1 && saved.unlocked === 122, '120历史星级保留并写入121星级');
            await entry._openChapter(7);
            check(card(0).earned.filter(star => star.active).length === saved.stars[121] && card(1).button.interactable, '重新打开选关读取121星级及122解锁');
            setSave(179, {120: 3, 121: saved.stars[121], 140: 2, 160: 1, 178: 1});
            await entry._openChapter(1);
            pageButton().onClick();
            tab(2).button.onClick();
            card(0).button.onClick();
            await ready();
            await resourcesLoaded(5, 'ch5_synth');
            await entry._openChapter(8);
            tab(3).button.onClick();
            check(tab(3).selection.active && ui.get('chapterMap').indexLabel.string === '第 9 章', '第九章页签选中');
            await capture('chapter-nine');
            card(18).button.onClick();
            await ready();
            await resourcesLoaded(6, 'ch6_ensemble');
            await playWitness(179);
            await new Promise(resolve => setTimeout(resolve, 300));
            ui.get('dialog').primaryBtn.onClick();
            await wait(() => playing() && controller()._config.levelId === 180, '179进入180');
            await playWitness(180);
            await wait(() => Number(ui.get('dialog').scoreLabel.string) === paths[180].score, '末关分数');
            await capture('final-level');
            ui.get('dialog').primaryBtn.onClick();
            await wait(() => ui.get('chapterMap')?._chapter === 9, '末关返回选关');
            check(card(19).earned.filter(star => star.active).length >= 1 && pageButton().label.string === '上一页',
                '第180关结算返回第九章并显示本关星级');

            await home();
            ui.get('home').dailyBtn.onClick();
            await wait(() => ui.get('dailyPanel')?.goalLabel?.string && ui.get('dailyPanel').selectedDay > 0, '每日残局日历');
            const calendar = ui.get('dailyPanel');
            check(/得分|消除/.test(calendar.goalLabel.string) && /限 [0-9]+ 步/.test(calendar.statusLabel.string),
                '日历标明所选题的目标和步数上限');
            const today = calendar.selectedDay;
            calendar.previousBtn.onClick();
            check(calendar.selectedDay !== today && calendar.todayBtn.label.string === '返回今天', '浏览往月后可见返回今天');
            calendar.todayBtn.onClick();
            check(calendar.selectedDay === today && !calendar.nextBtn.interactable, '返回今天恢复选中日期并禁用未来月份');
            await capture('daily-calendar');
            await entry._startDaily(332);
            await ready();
            const daily = controller();
            const rail = daily._view.sugarRail;
            const goalHud = daily._view.hud;
            const config = daily._config;
            const ordinaryBoard = () => daily._model.grid.flat().every(block =>
                !block || ((!block.kind || block.kind === 'normal') && !block.special && block.type >= 0));
            check(config.mode === 'daily' && !config.specials && !config.sugar && !config.talents &&
                !daily._run.mutation && ordinaryBoard() && !daily._model.fullRows().length, '双目标每日题从稳定的普通方块盘面开始');
            check(rail.hintBtn.node.activeInHierarchy && !rail.track.node.activeInHierarchy && !rail.burstBtn.node.activeInHierarchy &&
                !rail.talentDots.activeInHierarchy && !rail.undoBtn.node.activeInHierarchy, '每日题保留首步灯泡并收起特殊玩法按钮');
            check(goalHud.goalLabel.string === '双目标 · 余 ' + config.moveLimit + ' 步' &&
                daily._run.goal.levelLines().every(line => goalHud.goalValueLabel.string.includes(line)) && goalHud.nextCard.activeInHierarchy,
                '窄屏双目标每日题同时显示格数、得分、步数和下一块');
            await capture('daily-goal');
            const occupied = () => daily._model.grid.flat().filter(Boolean).length;
            const beforeDrop = occupied();
            daily.hardDrop();
            await ready();
            check(daily._run.lockCount === 1 && occupied() === beforeDrop + 4 && daily._run.goal.cleared === 0 &&
                daily._score.score === 0 && !rail.hintBtn.node.activeInHierarchy &&
                goalHud.goalLabel.string === '双目标 · 余 ' + (config.moveLimit - 1) + ' 步',
                '默认首落只消耗一步，灯泡收起，两项进度保持为零');
            await daily.startRun(daily._config);
            for (const [rotation, column] of dailyMoves) {
                await ready();
                for (let i = 0; i < rotation; i++) daily.rotate();
                while (daily._piece.x !== column) {
                    if (!daily.tryMove(Math.sign(column - daily._piece.x), 0)) throw Error('残局见证横移被阻挡');
                }
                daily.hardDrop();
            }
            await over();
            const dailyResult = ui.get('dialog');
            await wait(() => Number(dailyResult.scoreLabel.string.replace(/,/g, '')) === daily._score.score, '每日结算分数动画');
            check(daily._run.goal.done && daily._run.lockCount === dailyMoves.length && ordinaryBoard() &&
                daily._run.goal.cleared >= config.goal.target && daily._score.score >= config.goal.scoreTarget &&
                dailyResult.subtitleLabel.string === '消除 ' + daily._run.goal.cleared + ' 格 · 用了 ' + dailyMoves.length + ' 步',
                '重试同题后在限步内同时达标，结算显示实际格数、分数和用步');
            check(dailyResult.backdrops[0].active && !dailyResult.starRow.node.active &&
                dailyResult.rewardBtn.node.active && dailyResult.rewardBtn.label.string === '看视频领 10 金币',
                '每日通关使用胜利画面、显示十金币视频入口');
            await capture('daily-result');
            await home();
            const now = Date.now;
            try {
                Date.now = () => 221;
                await entry._startEndless();
            } finally { Date.now = now; }
            await ready();
            const endless = controller();
            for (const a of opening.actions) {
                if (endless._run.lockCount + 1 === opening.variationHand) break;
                if (a.type === 'burst') { await endless.tryBurst(); continue; }
                for (let i = 0; i < a.rotation; i++) endless.rotate();
                while (endless._piece.x !== a.x) {
                    if (!endless.tryMove(Math.sign(a.x - endless._piece.x), 0)) throw Error('无尽见证横移受阻');
                }
                endless.hardDrop();
                await ready();
            }
            check(endless._piece.shapeIndex === -1 && endless._run.lockCount + 1 === opening.variationHand,
                '种子 221 的无尽模式在见证手序实际操控变化牌');
            // Isolate the burst: one supporting color under a second color, with no full row.
            endless._model.reset();
            endless._model.set(10,0,{type:4,pid:900});
            endless._model.set(13,0,{type:1,pid:901});
            endless._model.set(14,0,{type:2,pid:902});
            endless._model.set(15,1,{type:2,pid:903});
            const boardView = endless._view.board;
            await boardView.rebuild(endless._model, 0);
            const fallingBlock = endless._model.get(13,0);
            const fallingView = boardView._views.get(fallingBlock);
            const startY = fallingView.node.position.y;
            endless._run.sugar.restore(100,0);
            const locks = endless._run.lockCount;
            await endless.tryBurst();
            check(endless._model.get(15,0) === fallingBlock && !endless._model.get(13,0) &&
                endless._model.get(14,0)?.pid === 900 && !endless._model.get(11,0) &&
                boardView._views.get(fallingBlock) === fallingView && fallingView.node.position.y < startY &&
                endless._run.lockCount === locks && endless._fsm.state === 'playing', '糖爆后两个独立残段跨过空洞叠放到底部');
            // Fixture: permanently block the spawn edge; hard drop leads to defeat.
            while (endless.tryMove(-1, 0)) { /* Move the current piece out of the spawn column. */ }
            const spawnCol = endless._nextPiece.x + Math.max(...endless._nextPiece.cells.map(p => p.c));
            for (let r = 0; r < endless._model.rows; r++) {
                endless._model.set(r, spawnCol, { type: -1, pid: -1 - r, kind: 'stone' });
            }
            for (let tries = 0; tries < 5 && endless._fsm.state !== 'over'; tries++) {
                endless.hardDrop();
                await wait(() => playing() || endless._fsm.state === 'over', 'spawn edge');
            }
            await over();
            await new Promise(resolve => setTimeout(resolve, 300));
            ui.get('dialog').primaryBtn.onClick();
            await ready();
            check(controller()._config.mode === 'endless' && controller()._view.pad.dropBtn.interactable, '失败重试恢复直落按钮');
            return results;
        }, paths, dailyMoves, opening);
        for (const size of [[390, 844], [1280, 720], [375, 667]]) {
            await page.setViewport({ width: size[0], height: size[1] });
            await page.waitForFunction(([w, h]) => {
                const canvas = document.getElementById('GameCanvas');
                const scene = cc.director.getScene();
                const entry = scene.getComponentsInChildren(cc.js.getClassByName('GameEntry'))[0];
                const game = scene.getComponentsInChildren(cc.js.getClassByName('GameController'))[0];
                const expectH = Math.round(750 * Math.min(2.3, Math.max(1334 / 750, h / w)));
                return entry._layout.height === expectH && game._layout.height === expectH &&
                    (w < h || canvas.clientWidth < canvas.clientHeight);
            }, { timeout: 8000 }, size);
            await page.evaluate(() => {
                const game = cc.director.getScene().getComponentsInChildren(cc.js.getClassByName('GameController'))[0];
                const hud = game._view.hud;
                const card = hud.nextCard.getComponent('cc.UITransform');
                for (const [width, height] of [[6,1],[1,6],[1,1]]) {
                    const model = game._piece.clone();
                    model.cells = Array.from({length: width*height}, (_, i) => ({
                        r: Math.floor(i/width), c: i%width, color:i%5,
                    }));
                    hud.setNext(model,game._frames);
                    const slots = [hud.next0,hud.next1,hud.next2,hud.next3,...hud._extraNext].filter(s => s.node.active);
                    if (slots.length !== model.cells.length) throw Error('预览格数与模型不同');
                    for (const sprite of slots) {
                        const ui = sprite.node.getComponent('cc.UITransform');
                        const pos = sprite.node.position;
                        if (sprite.node.parent !== hud.nextCard || Math.abs(pos.x) + ui.width/2 > card.width/2 ||
                            Math.abs(pos.y) + ui.height/2 > card.height/2) throw Error('长条预览超出卡片');
                    }
                }
                hud.setNext(game._nextPiece,game._frames);
            });
        }
        results.push('375×667、390×844、1280×720 下六格宽牌、六格高牌、单格预览均在卡片内，棋盘随窗口调整');
        await page.evaluate(async () => {
            const realDate = window.Date;
            let shownDate = new realDate(2026, 11, 31, 23, 59);
            window.Date = class extends realDate {
                constructor(...args) { super(...(args.length ? args : [shownDate.getTime()])); }
            };
            try {
                const entry = cc.director.getScene().getComponentsInChildren(cc.js.getClassByName('GameEntry'))[0];
                const ui = cc.js.getClassByName('UIManager').instance;
                await entry._openDaily();
                const panel = ui.get('dailyPanel');
                if (panel.selectedDay !== 365) throw Error('跨年测试没有从12月31日开始');
                shownDate = new realDate(2027, 0, 1, 0, 1);
                const deadline = realDate.now() + 5000;
                while (panel.selectedDay !== 1) {
                    if (realDate.now() > deadline) throw Error('日历没有自动刷新到1月1日');
                    await new Promise(resolve => setTimeout(resolve, 50));
                }
                panel.playBtn.onClick();
                while (realDate.now() < deadline + 10000) {
                    const game = ui.get('gameScreen')?.node.getComponent(cc.js.getClassByName('GameController'));
                    if (game?._config?.mode === 'daily') {
                        if (game._config.dailyId !== 1 || game._config.dailyYear !== 2027) throw Error('开题年份或题号错误');
                        return;
                    }
                    await new Promise(resolve => setTimeout(resolve, 50));
                }
                throw Error('跨年后未打开每日对局');
            } finally {
                window.Date = realDate;
            }
        });
        results.push('日历跨年停留后，元旦当日题绑定新年');
        await page.reload();
        await page.waitForFunction(() => window.cc?.js.getClassByName('UIManager')?.instance?.get('home'), { timeout: 60000 });
        const reloaded = await page.evaluate(async () => {
            const type = name => cc.js.getClassByName(name);
            const ui = type('UIManager').instance;
            const entry = cc.director.getScene().getComponentsInChildren(type('GameEntry'))[0];
            const counts = [];
            for (const [chapter, slot] of [[7, 1], [9, 20]]) {
                await entry._openChapter(chapter);
                counts.push(ui.get('chapterMap').levelGrid.children[slot - 1].getComponent(type('LevelNodeView')).earned.filter(star => star.active).length);
            }
            const saved = JSON.parse(localStorage.getItem('tm.level')).data;
            return counts.every((stars, i) => stars > 0 && stars === saved.stars[[121, 180][i]]) && saved.unlocked === 180;
        });
        assert.equal(reloaded, true);
        results.push('网页重载后第121、180关星级与解锁进度保持');
        for (const result of results) console.log('✓', result);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
