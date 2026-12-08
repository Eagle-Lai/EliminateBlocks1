#!/usr/bin/env node
/**
 * 上线冒烟（v4 换皮验收）：真实坐标点击驱动全部主流程 + 关键弹窗 + 异常/边界态，覆盖 6 种屏幕。
 *
 *   前置：npm run serve:build（或任意静态服务指向 build/web-mobile）
 *   用法：node scripts/smoke-release.cjs [url] [outDir]
 *
 * 每个视口检查：
 *   - 启动 → 首页；首页/局内/弹窗关键节点全部落在可视画布内（适配越界检测）
 *   - 无尽：拖动、轻点旋转、直落生效，设置返回同局；暂停/继续；切后台自动暂停；重开确认；堆顶判负 → 结算 → 返回首页
 *   - 关卡：章节页 → 锁定章节提示 → 第 1 关开局 → 暂停 → 返回首页
 *   - 每日：面板 → 开始挑战 → 暂停 → 返回首页
 *   - 设置：音乐和音效独立开关、返回
 *   - 日历选框、目标和实际开局日期一致；首页无回放入口
 *   - 全程 pageerror / console.error 为 0
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const URL = process.argv[2] || 'http://127.0.0.1:8123/';
const OUT = path.resolve(process.argv[3] || path.join(__dirname, '../.tmp_shot/release'));
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VIEWPORTS = [
    { name: '750x1334', w: 750, h: 1334, dpr: 1, shots: true },
    { name: 'iphone13-390x844', w: 390, h: 844, dpr: 3, mobile: true, shots: true },
    { name: 'android-360x640', w: 360, h: 640, dpr: 2, mobile: true, shots: true },
    { name: 'tall-360x828', w: 360, h: 828, dpr: 2, mobile: true },
    { name: 'ipad-768x1024', w: 768, h: 1024, dpr: 2, mobile: true, shots: true },
    { name: 'desktop-1280x720', w: 1280, h: 720, dpr: 1, shots: true },
];

/** 注入页面的工具：按节点路径找节点、算屏幕坐标、读状态 */
const HELPERS = `
window.__sm = (() => {
  const cc = window.cc;
  const K = (n) => cc.js.getClassByName(n);
  const UIT = K('cc.UITransform');
  const LBL = K('cc.Label');
  const scene = () => cc.director.getScene();
  const find = (root, name) => {
    if (!root) return null;
    if (root.name === name && root.activeInHierarchy && root.getComponent(UIT)) return root;
    for (const c of root.children) { const r = find(c, name); if (r) return r; }
    return null;
  };
  const byPath = (p) => {
    const parts = p.split('/');
    let cur = find(scene(), parts[0]);
    for (let i = 1; cur && i < parts.length; i++) cur = cur.children.find((c) => c.name === parts[i] && c.activeInHierarchy) || null;
    return cur;
  };
  // 画布节点尺寸 = 可视设计尺寸（GameEntry._syncCanvas 同步）
  const visible = () => { const c = scene().children.find((n) => n.getComponent(K('cc.Canvas'))); const u = c.getComponent(UIT); return { width: u.width, height: u.height }; };
  const rectOf = (node) => {
    const ut = node.getComponent(UIT);
    if (!ut) return null;
    const b = ut.getBoundingBoxToWorld();
    const canvas = document.querySelector('#GameCanvas');
    const cr = canvas.getBoundingClientRect();
    const vis = visible();
    const sx = cr.width / vis.width, sy = cr.height / vis.height;
    return { x: cr.left + b.x * sx, y: cr.bottom - (b.y + b.height) * sy, w: b.width * sx, h: b.height * sy, canvas: { x: cr.left, y: cr.top, w: cr.width, h: cr.height } };
  };
  const ctrl = () => {
    const k = cc.js.getClassByName('GameController');
    let found = null;
    const walk = (n) => { const c = k && n.getComponent(k); if (c) found = c; n.children.forEach(walk); };
    walk(scene());
    return found;
  };
  const ui = () => cc.js.getClassByName('UIManager').instance;
  return {
    rect(p) { const n = byPath(p); return n ? rectOf(n) : null; },
    stack() { const m = ui(); return m ? m.debugStack() : []; },
    state() {
      const c = ctrl();
      if (!c || !c._fsm) return { ok: false };
      return { ok: true, state: c._fsm.state, score: c._score.score, x: c._piece ? c._piece.x : null, y: c._piece ? c._piece.y : null, rot: c._piece ? c._piece.rotation : null };
    },
    label(p) { const n = byPath(p); const l = n && n.getComponent(LBL); return l ? l.string : null; },
    active(p) { return !!byPath(p); },
    hide() { (cc.game || window.cc.game).emit('game_on_hide'); },
    show() { (cc.game || window.cc.game).emit('game_on_show'); },
    open(key, data) { return ui().open(key, data).then(() => true); },
  };
})();
`;

(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--enable-unsafe-swiftshader', '--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
    });
    const report = [];
    let totalFail = 0;

    for (const vp of VIEWPORTS) {
        const context = await browser.createBrowserContext();
        const page = await context.newPage();
        const errors = [];
        const fails = [];
        const passes = [];
        const timings = {};
        page.on('console', (m) => {
            const t = m.text();
            if (/favicon|404 \(File not found\)|Failed to load resource/.test(t)) return;
            if (m.type() === 'error') errors.push(t.slice(0, 200));
        });
        page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message.slice(0, 200)));
        await page.setViewport({ width: vp.w, height: vp.h, deviceScaleFactor: vp.dpr, isMobile: !!vp.mobile, hasTouch: !!vp.mobile });

        const ev = (code) => page.evaluate(code);
        const check = (name, cond, detail = '') => (cond ? passes : fails).push(name + (cond ? '' : ` ✗ ${detail}`));
        const shot = async (name) => {
            const english = await page.evaluate(() => cc.director.getScene()
                .getComponentsInChildren(cc.js.getClassByName('cc.Label'))
                .filter(label => label.node.activeInHierarchy && /[A-Za-z]/.test(label.string))
                .map(label => label.string));
            check(name + ' 可见文案为中文', english.length === 0, english.join(', '));
            if (vp.shots) await page.screenshot({ path: path.join(OUT, `${vp.name}-${name}.png`) });
        };
        const rect = (p) => ev(`__sm.rect(${JSON.stringify(p)})`);
        const tap = async (p, wait = 450) => {
            const r = await rect(p);
            if (!r) { fails.push(`tap ${p} ✗ 节点不存在/未激活`); return false; }
            const x = r.x + r.w / 2, y = r.y + r.h / 2;
            if (vp.mobile) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
            await sleep(wait);
            return true;
        };
        const inside = async (label, paths) => {
            const bad = [];
            for (const p of paths) {
                const r = await rect(p);
                if (!r) { bad.push(`${p}(缺失)`); continue; }
                const c = r.canvas;
                if (r.x < c.x - 1 || r.y < c.y - 1 || r.x + r.w > c.x + c.w + 1 || r.y + r.h > c.y + c.h + 1) bad.push(p);
            }
            check(`${label} 节点全部在画布内`, bad.length === 0, bad.join(', '));
        };
        const state = () => ev('__sm.state()');
        const stack = () => ev('__sm.stack()');
        const waitFor = async (fn, ms = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(200); } return false; };
        const toHomeFromGame = async () => {
            await tap('HUD/Btn_Pause', 600);
            const ok = await waitFor(async () => (await stack()).includes('popup:dialog'), 3000);
            if (ok) await tap('Dialog/Card/Btn_Secondary', 900);
            return waitFor(async () => (await stack()).includes('panel:home'), 5000);
        };

        try {
            await page.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
            await page.waitForFunction(() => window.cc?.js?.getClassByName('UIManager')?.instance
                ?.debugStack().includes('panel:home'), { timeout: 30000 });
            await page.evaluate(HELPERS);
            check('启动进入首页', (await stack()).includes('panel:home'));
            await sleep(500);
            timings.homeFromNavigationMs = await page.evaluate(() => Math.round(performance.now()));
            await inside('首页', ['Home/Btn_Endless', 'Home/Btn_Levels', 'Home/Btn_Daily', 'Home/Btn_Settings', 'Home/Best', 'Home/Btn_Coins', 'Home/Hint']);
            await shot('01-home');

            // ── 无尽 ──
            const entryAt = await page.evaluate(() => performance.now());
            await tap('Home/Btn_Endless', 1600);
            const practice = await rect('HUD/Btn_PracticeSkip');
            check('首次进入有首消练习和跳过入口', !!practice);
            if (vp.name === '750x1334') {
                await tap('Pad/Btn_Drop', 1400);
                check('玩家直落取得首消', await ev("JSON.parse(exportGameMetrics()).events.some(e => e.name === 'first_clear_result' && e.fields.completed)"));
            } else {
                await tap('HUD/Btn_PracticeSkip');
                check('跳过后进入所选模式', !!(await waitFor(async () => !(await rect('HUD/Btn_PracticeSkip')), 5000)));
            }
            check('无尽开局 playing', (await waitFor(async () => (await state()).state === 'playing', 5000)));
            timings.firstRouteWithPracticeMs = Math.round(await page.evaluate(() => performance.now()) - entryAt);
            await inside('局内', ['HUD/Btn_Pause', 'HUD/Btn_Restart', 'HUD/Score', 'HUD/NextCard', 'HUD/Btn_Settings', 'HUD/Btn_Help', 'Pad/Btn_Drop', 'SugarRail/Btn_Burst', 'BoardHost/Frame']);
            const board = await rect('BoardHost/Frame');
            const x = board.x + board.w / 2;
            const y = board.y + board.h / 2;
            const cell = await page.evaluate(() => cc.js.getClassByName('UIManager').instance.get('gameScreen').board.cell) * (await rect('Pad')).canvas.w / 750;
            const slide = async (offset) => {
                if (vp.mobile) {
                    const touch = await page.touchscreen.touchStart(x, y);
                    await touch.move(x + offset, y);
                    await touch.end();
                } else {
                    await page.mouse.move(x, y);
                    await page.mouse.down();
                    await page.mouse.move(x + offset, y, { steps: 4 });
                    await page.mouse.up();
                }
            };
            const s0 = await state();
            await slide(-cell);
            const s1 = await state();
            check('左拖一格', s1.x === s0.x - 1);
            await slide(2 * cell);
            const s2 = await state();
            check('右拖两格', s2.x === s1.x + 2);
            if (vp.mobile) await page.touchscreen.tap(x, y);
            else await page.mouse.click(x, y);
            const s3 = await state();
            check('轻点旋转', s3.rot !== s2.rot);
            const controls = await ev(`(() => {
                const screen = cc.js.getClassByName('UIManager').instance.get('gameScreen');
                const children = screen.pad.node.children.map(n => n.name);
                const drop = screen.pad.dropBtn.node;
                const size = drop.getComponent(cc.js.getClassByName('cc.UITransform'));
                return {children, centered: Math.abs(drop.worldPosition.x - screen.boardHost.worldPosition.x) < 1,
                    enlarged: size.width >= 390 && size.height >= 136, left: [screen.hud.settingsBtn, screen.hud.helpBtn].every(b => b.node.position.x < -150)};
            })()`);
            check('底部只保留直落节点与热区', controls.children.join() === 'Btn_Drop');
            check('直落在棋盘正下方居中并使用放大的触控区', controls.centered && controls.enlarged);
            check('设置和问号位于对局左上', controls.left);
            await tap('HUD/Btn_Settings');
            const frozen = await state();
            check('局内设置暂停当前局', frozen.state === 'paused' && (await stack()).includes('popup:settings'));
            await tap('Settings/Card/Btn_Back');
            const resumed = await state();
            check('关闭设置恢复同一落块', resumed.state === 'playing' && resumed.x === frozen.x && resumed.rot === frozen.rot);
            await shot('02-play');
            await tap('Pad/Btn_Drop', 700);
            check('直落后生成新块', (await state()).y !== null);

            await tap('HUD/Btn_Pause', 700);
            check('暂停 → paused + 弹窗', (await state()).state === 'paused' && (await stack()).includes('popup:dialog'));
            await shot('03-pause');
            await tap('Dialog/Card/Btn_Primary', 600);
            check('继续 → playing', (await state()).state === 'playing');

            await ev('__sm.hide()');
            await sleep(700);
            check('切后台自动暂停', (await state()).state === 'paused' && (await stack()).includes('popup:dialog'));
            await ev('__sm.show()');
            await tap('Dialog/Card/Btn_Primary', 600);
            check('切回前台后可继续', (await state()).state === 'playing');

            // 堆顶判负
            let over = false;
            let this_restart_checked = false;
            for (let i = 0; i < 90 && !over; i++) {
                await tap('Pad/Btn_Drop', 330);
                const st = await state();
                if (st.state === 'over') over = true;
                if (i >= 6 && !this_restart_checked && st.score > 0 && st.state === 'playing') {
                    this_restart_checked = true;
                    // 有分数后验证重开确认弹窗
                    await tap('HUD/Btn_Restart', 700);
                    const conf = (await stack()).includes('popup:dialog');
                    check('有分时重开需确认', conf);
                    if (conf) await tap('Dialog/Card/Btn_Secondary', 600);
                }
            }
            check('堆顶判负 → over', over);
            await sleep(900);
            check('结算弹窗', (await stack()).includes('popup:dialog'));
            await inside('结算弹窗', ['Dialog/Card', 'Dialog/Card/Btn_Primary', 'Dialog/Card/Btn_Secondary']);
            await shot('04-over');
            await tap('Dialog/Card/Btn_Secondary', 1200);
            check('结算 → 返回首页', (await waitFor(async () => (await stack()).includes('panel:home'), 5000)));

            // ── 关卡 ──
            await tap('Home/Btn_Levels', 1400);
            check('章节页', (await stack()).includes('panel:chapterMap'));
            await inside('章节页', ['ChapterMap/Title', 'ChapterMap/Tabs', 'ChapterMap/Btn_Back']);
            await shot('05-chapter');
            await tap('ChapterMap/Tabs/Tab_2', 700);
            check('锁定章节不跳转', (await stack()).includes('panel:chapterMap'));
            const firstLevel = await ev(`(() => { const g = __sm.rect('ChapterMap/LevelGrid'); return !!g; })()`);
            check('关卡格渲染', firstLevel);
            // 第 1 关：LevelGrid 的第一个子节点
            const lvRect = await ev(`(() => { const cc = window.cc; const g = (function f(n){ if(n.name==='LevelGrid') return n; for (const c of n.children){ const r=f(c); if(r) return r;} return null; })(cc.director.getScene()); const n = g && g.children[0]; if (!n) return null; const b = n.getComponent(cc.js.getClassByName('cc.UITransform')).getBoundingBoxToWorld(); const cr = document.querySelector('#GameCanvas').getBoundingClientRect(); const cv = cc.director.getScene().children.find((x) => x.getComponent(cc.js.getClassByName('cc.Canvas'))).getComponent(cc.js.getClassByName('cc.UITransform')); const vis = { width: cv.width, height: cv.height }; const sx = cr.width/vis.width, sy = cr.height/vis.height; return { x: cr.left + (b.x + b.width/2)*sx, y: cr.bottom - (b.y + b.height/2)*sy }; })()`);
            if (lvRect) {
                if (vp.mobile) await page.touchscreen.tap(lvRect.x, lvRect.y); else await page.mouse.click(lvRect.x, lvRect.y);
            }
            const lvStarted = await waitFor(async () => ['playing', 'mutationIntro'].includes((await state()).state), 6000);
            check('第 1 关开局', lvStarted, JSON.stringify(await state()));
            if (lvStarted) {
                if ((await state()).state === 'mutationIntro') await tap('MutationIntro/Card/Btn_Skip', 800);
                await inside('关卡局内 HUD', ['HUD/GoalCard', 'HUD/Btn_Pause']);
                await shot('06-level');
                if (vp.name === '750x1334') {
                    const twoStars = require('./gen-content/level-star-witnesses.json')[1][2];
                    for (const [rotation, col] of twoStars.moves) {
                        await page.evaluate(({ rotation, col }) => {
                            const view = cc.js.getClassByName('UIManager').instance.get('gameScreen');
                            const ctrl = view.node.getComponent(cc.js.getClassByName('GameController'));
                            for (let i = 0; i < rotation; i++) ctrl.rotate();
                            while (ctrl._piece.x !== col && ctrl.tryMove(Math.sign(col - ctrl._piece.x), 0)) {}
                        }, { rotation, col });
                        await tap('Pad/Btn_Drop', 520);
                        await waitFor(async () => ['playing', 'over'].includes((await state()).state));
                    }
                    const result = await waitFor(async () => (await stack()).includes('popup:dialog'));
                    check('二星结算显示距三星分差', result &&
                        (await ev("__sm.label('Dialog/Card/Btn_RetryLevel/Label')")) === '再试一次' &&
                        await page.evaluate(() => cc.js.getClassByName('UIManager').instance.get('dialog')
                            .subtitleLabel.string.includes('距下一星')));
                    await page.waitForFunction(() => {
                        const view = cc.js.getClassByName('UIManager').instance.get('dialog');
                        return view?.retryBtn?.interactable && Date.now() - view._openedAt >= 300;
                    }, { timeout: 3500 });
                    await shot('06b-level-stars');
                    await tap('Dialog/Card/Btn_RetryLevel', 850);
                    check('追星再试用同关种子', await waitFor(() => page.evaluate(() => {
                        const view = cc.js.getClassByName('UIManager').instance.get('gameScreen');
                        const ctrl = view?.node.getComponent(cc.js.getClassByName('GameController'));
                        return ctrl?._config.seed === 7919 && ctrl._run.lockCount === 0 && ctrl._fsm.state === 'playing';
                    })));
                }
                check('关卡 → 暂停 → 首页', await toHomeFromGame());
            }

            // ── 每日 ──
            await tap('Home/Btn_Daily', 1400);
            check('每日面板', (await stack()).includes('panel:dailyPanel'));
            await inside('每日面板', ['DailyPanel/Btn_Today', 'DailyPanel/Calendar', 'DailyPanel/Btn_Play', 'DailyPanel/Btn_Back', 'DailyPanel/InfoCard']);
            const selection = () => ev(`(() => {
                const v = cc.js.getClassByName('UIManager').instance.get('dailyPanel');
                const cells = v.calendar.children;
                const selected = cells.filter(n => n.getChildByName('Selected').active);
                return { day: v.selectedDay, today: v._today.getDate(), node: selected.map(n => n.name).join(','),
                    goal: v.goalLabel.string, status: v.statusLabel.string, count: cells.length };
            })()`);
            const initial = await selection();
            const dayOfMonth = Number(initial.node.replace('Day_', ''));
            check('初始金框落在今天', dayOfMonth === initial.today);
            await tap('DailyPanel/Btn_PreviousMonth', 350);
            const previous = await selection();
            check('上个月打开历史首日', previous.node === 'Day_1' && previous.day !== initial.day);
            await tap('DailyPanel/Btn_Today', 350);
            check('返回今天恢复选择', (await selection()).day === initial.day);
            let expectedDay = initial.day;
            if (dayOfMonth > 1) {
                await tap('DailyPanel/Calendar/Day_1', 250);
                const picked = await selection();
                expectedDay = initial.day - dayOfMonth + 1;
                check('切换日期后只有一处金框', picked.day === expectedDay && picked.node === 'Day_1');
                check('日期与难度中文显示', picked.status.includes('月 1 日') && !/[A-Za-z]/.test(picked.status));
                const other = Math.min(2, dayOfMonth);
                await tap('DailyPanel/Calendar/Day_' + other, 250);
                const second = await selection();
                expectedDay += other - 1;
                check('再次点击同步移动选框', second.day === expectedDay && second.node === 'Day_' + other);
            }
            if (dayOfMonth < initial.count) {
                await tap('DailyPanel/Calendar/Day_' + (dayOfMonth + 1), 200);
                check('未开放日期不能改变选择', (await selection()).day === expectedDay);
            }
            const beforePlay = await selection();
            await shot('07-daily');
            await tap('DailyPanel/Btn_Play', 1800);
            const dStarted = await waitFor(async () => ['playing', 'mutationIntro'].includes((await state()).state), 6000);
            check('每日开局', dStarted);
            if (dStarted) {
                const puzzle = await ev(`(() => {
                    const scene = cc.js.getClassByName('UIManager').instance.get('gameScreen');
                    const c = scene.node.getComponent(cc.js.getClassByName('GameController'));
                    return { id: c._config.dailyId, target: c._config.goal.target };
                })()`);
                check('选框、目标卡和实际开局题目一致', puzzle.id === expectedDay && beforePlay.goal.includes(String(puzzle.target)));
                if ((await state()).state === 'mutationIntro') await tap('MutationIntro/Card/Btn_Skip', 800);
                check('每日 → 暂停 → 首页', await toHomeFromGame());
            }

            // ── 设置 ──
            await tap('Home/Btn_Settings', 900);
            check('设置弹窗', (await stack()).includes('popup:settings'));
            const music = 'Settings/Card/Btn_Music';
            const effects = 'Settings/Card/Btn_Effects';
            const audioSwitches = () => ev(`[__sm.active('${music}/On'), __sm.active('${effects}/On')].join(',')`);
            await tap(music, 350);
            check('只关闭音乐', await audioSwitches() === 'false,true');
            await tap(effects, 350);
            check('两项均可关闭', await audioSwitches() === 'false,false');
            await tap(music, 350);
            check('只开启音乐', await audioSwitches() === 'true,false');
            await tap(effects, 350);
            check('两项均可开启', await audioSwitches() === 'true,true');
            await tap('Settings/Card/Btn_LowMotion', 300);
            await tap('Settings/Card/Btn_Contrast', 300);
            check('辅助开关保存', await page.evaluate(() =>
                localStorage.getItem('tm.settings.lowMotion') === 'true' && localStorage.getItem('tm.settings.highContrast') === 'true'));
            await shot('08-settings');
            await tap('Settings/Card/Btn_Back', 700);
            check('设置关闭', !(await stack()).includes('popup:settings'));

            check('有历史对局时首页也不显示回放入口', !(await ev("__sm.active('Home/Btn_Replay')")));

            if (vp.name === '750x1334') {
                await tap('Home/Btn_Weekly', 500);
                check('周挑战说明弹窗', (await stack()).includes('popup:dialog'));
                await tap('Dialog/Card/Btn_Primary', 900);
                check('周挑战开局', await waitFor(async () => (await state()).state === 'playing', 6000));
                await tap('Pad/Btn_Drop', 720);
                const accessibility = await page.evaluate(() => {
                    const ui = cc.js.getClassByName('UIManager').instance;
                    const view = ui.get('gameScreen');
                    const label = cc.js.getClassByName('cc.Label');
                    return {
                        symbols: view.node.getComponentsInChildren(label).filter(component =>
                            component.node.name === 'ColorSymbol' && component.node.activeInHierarchy).length,
                        light: view.pavilionLight?.node.active,
                    };
                });
                check('高对比符号和低动效在棋盘生效', accessibility.symbols > 4 && accessibility.light === false);
                await page.evaluate(() => { document.querySelector('#GameCanvas').style.filter = 'grayscale(1)'; });
                await page.screenshot({ path: path.join(OUT, '750x1334-09-weekly-grayscale.png') });
                await page.evaluate(() => { document.querySelector('#GameCanvas').style.filter = ''; });
                for (let lock = 0; lock < 30 && (await state()).state !== 'over'; lock++) await tap('Pad/Btn_Drop', 390);
                check('周挑战本地结算', (await state()).state === 'over' &&
                    (await ev("__sm.label('Dialog/Card/Btn_Primary/Label')")) === '再试一次');
                await tap('Dialog/Card/Btn_Primary', 500);
                check('周挑战可以同种子重玩', (await state()).state === 'playing' && (await state()).score === 0);
                await toHomeFromGame();

                const board = () => page.evaluate(() => {
                    const view = cc.js.getClassByName('UIManager').instance.get('leaderboard');
                    return view && { name: view.names[0].string, mine: view.mine.string };
                });
                await page.evaluate(() => {
                    localStorage.setItem('tm.rank.endless.best', '235');
                    window.rankRead = false;
                    window.rankSync = false;
                    window.wx = { cloud: { init() {}, async callFunction({ data }) {
                        if (data.action === 'submit') return { result: { accepted: window.rankSync } };
                        if (!window.rankRead) throw new Error('simulated timeout');
                        return { result: { top: [{ rank: 1, name: '糖霜玩家', score: 300, isMe: false }], me: null } };
                    } } };
                });
                await tap('Home/Btn_Leaderboard', 500);
                check('榜单读取失败可重试', (await board())?.mine.includes('暂时无法读取'));
                await page.evaluate(() => { window.rankRead = true; });
                await tap('Leaderboard/Card/Btn_Refresh', 500);
                const loaded = await board();
                check('补传失败仍显示前五与本地待同步', loaded?.name === '糖霜玩家' && loaded.mine.includes('成绩待同步'));
                await tap('Leaderboard/Card/Btn_Back', 500);
                await page.evaluate(() => { delete window.wx; });
            }

            // ── 弹窗兜底渲染（局外打开）──
            await ev(`__sm.open('toast')`);
            await sleep(200);
            check('无页面错误', errors.length === 0, errors.slice(0, 3).join(' | '));
            if (await page.evaluate(() => typeof exportGameMetrics === 'function')) {
                fs.writeFileSync(path.join(OUT, vp.name + '-metrics.json'), await page.evaluate(() => exportGameMetrics()));
            }
        } catch (err) {
            fails.push('异常中断 ✗ ' + String(err).slice(0, 200));
        }
        totalFail += fails.length;
        report.push({ vp: vp.name, pass: passes.length, fail: fails, errors: errors.slice(0, 5), timings });
        console.log(`\n[${vp.name}] 通过 ${passes.length} 项，失败 ${fails.length} 项`);
        for (const f of fails) console.log('   ✗ ' + f);
        await context.close();
    }
    await browser.close();
    fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
    console.log(`\n[smoke:release] ${totalFail === 0 ? 'OK' : 'FAILED'}：${VIEWPORTS.length} 个视口，失败 ${totalFail} 项；截图/报告 → ${OUT}`);
    process.exit(totalFail === 0 ? 0 : 1);
})();
