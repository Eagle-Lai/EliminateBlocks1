/** Run against a current Cocos web-mobile debug build. The DOM element models only the native touch surface. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const url = process.argv[2] || 'http://127.0.0.1:8176/';
const out = process.env.SHOT_OUT;
const dailySolution = require('./gen-content/daily-solutions.json')['332'].moves;
const ids = JSON.parse(fs.readFileSync('docs/wechat-ad-config.json')).adUnits;

function mockWechat(delay) {
    const calls = window.calls = { create: [], show: 0, hide: 0, destroy: 0, load: 0, touches: 0,
        listeners: [], interstitial: [], rewarded: [] };
    window.deliveries = [];
    const info = () => ({ windowWidth: innerWidth, windowHeight: innerHeight,
        screenWidth: innerWidth, screenHeight: innerHeight,
        safeArea: { left: 0, right: innerWidth, top: 0, bottom: innerHeight - (window.mockInset ?? (innerHeight > 700 ? 24 : 0)) } });
    const full = rewarded => {
        let close;
        return { load: async () => {}, onLoad() {}, onClose(cb) { close = cb; }, onError() {},
            offLoad() {}, offError() {}, offClose() {}, destroy() {}, show() {
                if (!rewarded && window.allowInterstitial) {
                    window.closeInterstitial = () => { window.closeInterstitial = null; close(); };
                    return Promise.resolve();
                }
                if (!rewarded || !window.allowReward) return Promise.reject(Error('no fill'));
                window.closeReward = isEnded => { window.closeReward = null; close({ isEnded }); };
                return Promise.resolve();
            } };
    };
    window.wx = { getSystemInfoSync: info, getWindowInfo: info,
        onWindowResize(cb) { window.notifyWindowResize = cb; }, offWindowResize() {},
        createInterstitialAd({adUnitId}) { calls.interstitial.push(adUnitId); return full(); },
        createRewardedVideoAd({adUnitId}) { calls.rewarded.push(adUnitId); return full(true); },
        createBannerAd() { throw Error('Unexpected ordinary banner'); },
        createCustomAd(opts) {
            if (document.querySelector('#mock-custom-ad')) throw Error('Previous screen still owns a native ad');
            calls.create.push(opts.adUnitId);
            const el = document.createElement('div');
            el.id = 'mock-custom-ad';
            el.style.cssText = 'position:fixed;z-index:9999;display:none;box-sizing:border-box;background:#f4fbf6;color:#24473c;border:1px solid #88ad99;border-radius:5px;align-items:center;justify-content:center;font:600 13px sans-serif;touch-action:none;user-select:none';
            el.innerText = '广告  ·  本地模板模拟';
            el.addEventListener('touchstart', () => calls.touches++);
            document.body.appendChild(el);
            let loaded, resized;
            const style = new Proxy({...opts.style}, {set(o,k,v) { o[k] = v; el.style[k] = v + 'px'; return true; }});
            const ad = window.mockAd = { style,
                onLoad(cb) { loaded = cb; calls.listeners.push('load'); },
                onResize(cb) { resized = cb; calls.listeners.push('resize'); },
                onError() { calls.listeners.push('error'); },
                hide() { calls.hide++; el.style.display = 'none'; },
                destroy() { calls.destroy++; el.remove(); },
                load() { calls.load++; }, show() { calls.show++; el.style.display = 'flex'; return Promise.resolve(); },
            };
            const resizeCreative = window.resizeCreative = (width,height) => {
                el.style.width = width + 'px'; el.style.height = height + 'px'; resized({width,height});
            };
            const deliver = () => {
                loaded();
                const gameplay = ['endless', 'level', 'daily', 'weekly'].includes(window.entry?._adScreen);
                // The WeChat simulator reports its native dimensions after onLoad.
                if (gameplay) resizeCreative(300,104.4);
                else resizeCreative(182,48);
            };
            window.deliveries.push(deliver);
            if (!delay) setTimeout(deliver, 25);
            return ad;
        }
    };
}

async function session(browser, delayed) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const viewport = (width,height) => page.setViewport({width,height,hasTouch:true,isMobile:true,deviceScaleFactor:1});
    await viewport(390,844);
    await page.evaluateOnNewDocument(mockWechat, delayed);
    await page.goto(url);
    await page.waitForFunction(() => window.calls.create.length, {timeout:60000});
    await page.evaluate(() => {
        const type = name => cc.js.getClassByName(name);
        window.ui = type('UIManager').instance;
        const canvas = cc.director.getScene().getComponentsInChildren(type('cc.Canvas'))[0].node;
        window.entry = canvas.getComponent(type('GameEntry'));
        window.gameCtrl = () => ui.get('gameScreen').node.getComponent(type('GameController'));
        window.bounds = node => {
            const local = canvas.getComponent(type('cc.UITransform')).convertToNodeSpaceAR(node.worldPosition);
            const l = entry._layout;
            const scale = Math.min(innerWidth / l.width, innerHeight / l.height);
            const t = node.getComponent(type('cc.UITransform'));
            const w = t.width * node.worldScale.x * scale, h = t.height * node.worldScale.y * scale;
            return {x:innerWidth/2+local.x*scale, y:innerHeight/2-local.y*scale, w,h};
        };
    });
    const tap = async expr => {
        const {x,y} = await page.evaluate('bounds(' + expr + ')');
        await page.touchscreen.tap(x,y);
    };
    const screen = name => page.waitForFunction(n => entry._adScreen === n, {}, name);
    const state = s => page.waitForFunction(s => ui.get('gameScreen') && gameCtrl()._fsm.state === s, {}, s);
    const visibleAd = () => page.waitForFunction(() => document.querySelector('#mock-custom-ad')?.style.display === 'flex');
    const deliverCurrent = async () => {
        if (delayed) await page.evaluate(() => deliveries.at(-1)());
        await visibleAd();
    };
    const checkBottom = async () => {
        const box = await page.evaluate(() => {
            const panel = entry._adView;
            const controls = [panel.bestLabel, panel.hintLabel, panel.hintBtn, panel.backBtn, panel.rewardBtn].filter(Boolean);
            const bottom = Math.max(...controls.map(c => { const b = bounds(c.node); return b.y + b.h/2; }));
            const bg = bounds(panel.node.getChildByName('Bg'));
            const rect = document.querySelector('#mock-custom-ad').getBoundingClientRect();
            const safe = wx.getWindowInfo().safeArea;
            return { scale: panel.node.scale.x, gap: rect.top - bottom, bottomDelta: safe.bottom - rect.bottom,
                coversScreen: bg.x - bg.w/2 <= 1 && bg.x + bg.w/2 >= innerWidth - 1 &&
                    bg.y - bg.h/2 <= 1 && bg.y + bg.h/2 >= innerHeight - 1,
                centerDelta: (safe.left + safe.right - rect.left - rect.right) / 2 };
        });
        assert.ok(box.scale === 1 && box.coversScreen && box.gap >= 0 && Math.abs(box.bottomDelta) < 1 &&
            Math.abs(box.centerDelta) < 1, JSON.stringify(box));
    };
    const shot = async name => {
        await wait(350);
        if (out && !delayed) {
            fs.mkdirSync(out,{recursive:true});
            await page.screenshot({path:path.join(out,name+'.png')});
        }
    };
    if (delayed) {
        await page.evaluate(async () => {
            const lateHome = deliveries[0];
            await Promise.all([entry._openChapter(1),entry._openHome(),entry._startEndless()]);
            lateHome();
        });
        assert.equal(await page.evaluate(() => calls.show), 0);
    } else {
        await page.waitForFunction(() => calls.show === 1);
        await checkBottom();
        await page.evaluate(() => { window.mockInset = 40; notifyWindowResize(); });
        await page.waitForFunction(() => Math.abs(mockAd.style.top + 48 - (innerHeight - 40)) < 1);
        await page.evaluate(() => { delete window.mockInset; notifyWindowResize(); });
        await page.waitForFunction(() => Math.abs(mockAd.style.top + 48 - (innerHeight - 24)) < 1);
        const originalHint = await page.evaluate(() => ui.get('home').hintLabel.node.position.y);
        await page.evaluate(() => { window.mockInset = 34; notifyWindowResize(); resizeCreative(300,104.4); });
        await visibleAd();
        await checkBottom();
        await page.evaluate(() => resizeCreative(390,400));
        await page.waitForFunction(() => document.querySelector('#mock-custom-ad').style.display === 'none');
        assert.equal(await page.evaluate(() => ui.get('home').hintLabel.node.position.y), originalHint);
        await page.evaluate(() => resizeCreative(300,104.4));
        await visibleAd();
        await checkBottom();
        await shot('home');
        await viewport(320,568);
        await page.evaluate(() => { window.mockInset = 0; notifyWindowResize(); });
        await page.waitForFunction(() => entry._layout.height === 1334 &&
            document.querySelector('#mock-custom-ad').style.display === 'none');
        assert.equal(await page.evaluate(() => ui.get('home').node.scale.x), 1);
        await page.evaluate(() => resizeCreative(182,48));
        await visibleAd();
        await checkBottom();
        await viewport(360,828);
        await page.evaluate(() => { window.mockInset = 34; notifyWindowResize(); resizeCreative(300,104.4); });
        await page.waitForFunction(() => entry._layout.height === 1725);
        await visibleAd();
        await checkBottom();
        await viewport(390,844);
        await page.evaluate(() => notifyWindowResize());
        await page.waitForFunction(() => entry._layout.height === Math.round(750*844/390));
        for (const [button,popup] of [['settingsBtn','settings'], ['leaderboardBtn','leaderboard']]) {
            await tap("ui.get('home')." + button + ".node");
            await page.waitForFunction(k => ui.get(k)?.backBtn?.onClick, {}, popup);
            await page.waitForFunction(() => document.querySelector('#mock-custom-ad')?.style.display === 'none');
            await wait(300);
            await tap("ui.get('" + popup + "').backBtn.node");
            await page.waitForFunction(k => !ui.get(k), {}, popup);
            await visibleAd();
        }
        await tap("ui.get('home').levelsBtn.node");
        await screen('chapterMap');
        await visibleAd();
        await page.evaluate(() => resizeCreative(300,104.4));
        await visibleAd();
        await shot('chapter-map');
        await checkBottom();
        await tap("ui.get('chapterMap').backBtn.node");
        await screen('home');
        await visibleAd();
        await viewport(375,667);
        await page.evaluate(() => { delete window.mockInset; notifyWindowResize(); });
        await page.waitForFunction(() => entry._layout.height === 1334);
        await tap("ui.get('home').endlessBtn.node");
    }
    await screen('endless');
    await deliverCurrent();
    await state('playing');
    await tap("ui.get('gameScreen').hud.practiceSkip.node");
    await state('playing');
    const gameAdPosition = () => page.evaluate(() => {
        const btn = bounds(gameCtrl()._view.pad.dropBtn.node);
        const board = bounds(gameCtrl()._view.board.frame.node);
        const r = document.querySelector('#mock-custom-ad').getBoundingClientRect();
        return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,boardBottom:board.y+board.h/2,
            dropTop:btn.y-btn.h/2,dropBottom:btn.y+btn.h/2,dropX:btn.x,dropWidth:btn.w,dropHeight:btn.h,
            centerDelta:Math.abs((r.left+r.right)/2-btn.x),boardX:board.x,boardY:board.y};
    });
    const checkGameAd = pos => {
        assert.ok(Math.abs(pos.dropX - pos.boardX) < 1 && pos.centerDelta < 1, JSON.stringify(pos));
        assert.ok(pos.dropTop > pos.boardBottom && pos.top > pos.dropBottom, JSON.stringify(pos));
    };
    const pos = await gameAdPosition();
    checkGameAd(pos);
    assert.ok(Math.abs(pos.bottom - pos.top - 104.4) < 0.1 && pos.dropWidth >= 190 && pos.dropHeight >= 66);
    await shot('endless');
    const pose = () => page.evaluate(() => { const g=gameCtrl(); return [g._piece.x,g._piece.y,g._piece.rotation]; });
    const initial = await pose();
    await page.touchscreen.tap(pos.left+20,pos.top+20);
    assert.equal((await pose())[2], initial[2]);
    assert.equal(await page.evaluate(() => calls.touches),1);
    const x=pos.boardX, y=pos.boardY;
    const finger = await page.touchscreen.touchStart(x,y); await finger.move(x+42,y); await finger.end();
    assert.ok((await pose())[0] > initial[0]);
    await page.touchscreen.tap(x,y); assert.notEqual((await pose())[2],initial[2]);
    const beforeHold = await pose();
    const hold = await page.touchscreen.touchStart(x,y);
    await page.waitForFunction(y => gameCtrl()._piece.y >= y+2,{timeout:1800},beforeHold[1]);
    await hold.end();
    await tap("gameCtrl()._view.pad.dropBtn.node");
    await page.waitForFunction(() => gameCtrl()._run.lockCount === 1);
    await state('playing');
    await tap("gameCtrl()._view.hud.pauseBtn.node");
    await page.waitForFunction(() => ui.get('dialog')?.primaryBtn.onClick);
    await wait(300);
    await tap("ui.get('dialog').primaryBtn.node");
    await state('playing');
    if (!delayed) {
        await page.evaluate(() => { window.allowReward = true; gameCtrl()._fail('堆到顶了', true); });
        await page.waitForFunction(() => ui.get('dialog')?.primaryBtn.label?.string === '看视频复活');
        await page.waitForFunction(() => document.querySelector('#mock-custom-ad')?.style.display === 'none');
        await wait(350);
        await tap("ui.get('dialog').primaryBtn.node");
        await page.waitForFunction(() => !!window.closeReward);
        await page.evaluate(() => closeReward(true));
        await state('playing');
        assert.equal(await page.evaluate(() => gameCtrl()._run.adRevives), 1);
        await visibleAd();
    }
    await page.evaluate(() => { entry._hideApp(); entry._showApp(); gameCtrl()._fail('堆到顶了'); });
    await page.waitForFunction(() => ui.get('dialog')?.secondaryBtn.onClick);
    await wait(350);
    if (!delayed) {
        await tap("ui.get('dialog').primaryBtn.node");
        await state('playing');
        await page.evaluate(() => gameCtrl()._fail('堆到顶了'));
        await page.waitForFunction(() => ui.get('dialog')?.secondaryBtn.onClick);
        await wait(350);
    }
    await tap("ui.get('dialog').secondaryBtn.node");
    await screen('home');
    await deliverCurrent();
    await tap("ui.get('home').weeklyBtn.node");
    await page.waitForFunction(() => ui.get('dialog')?.tagLabel.string === '周挑战' &&
        document.querySelector('#mock-custom-ad')?.style.display === 'none');
    await wait(300);
    await tap("ui.get('dialog').primaryBtn.node");
    await screen('weekly');
    await state('playing');
    await deliverCurrent();
    assert.equal(await page.evaluate(() => calls.create.at(-1)), ids.home);
    checkGameAd(await gameAdPosition());
    await shot('weekly');
    await tap("gameCtrl()._view.hud.pauseBtn.node");
    await page.waitForFunction(() => ui.get('dialog')?.primaryBtn.onClick &&
        document.querySelector('#mock-custom-ad')?.style.display === 'none');
    await wait(300);
    await tap("ui.get('dialog').primaryBtn.node");
    await state('playing');
    await visibleAd();
    // The delayed session has finished one endless round. Its second weekly result qualifies.
    await page.evaluate(enabled => { window.allowInterstitial = enabled; }, delayed);
    for (let round = 0; round < (delayed ? 2 : 1); round++) {
        await page.evaluate(() => gameCtrl()._fail('挑战完成'));
        await page.waitForFunction(() => ui.get('dialog')?.isResult && ui.get('dialog').tagLabel.string === '周挑战');
        await visibleAd();
        await wait(350);
        const resultFits = await page.evaluate(() => {
            const card = bounds(ui.get('dialog').card);
            return document.querySelector('#mock-custom-ad').getBoundingClientRect().top >= card.y + card.h / 2;
        });
        assert.ok(resultFits, '周挑战原生广告应在结算卡下方');
        if (delayed && round === 0) {
            await tap("ui.get('dialog').primaryBtn.node");
            await state('playing');
            await visibleAd();
            checkGameAd(await gameAdPosition());
        } else {
            await tap("ui.get('dialog').secondaryBtn.node");
            if (delayed) {
                await page.waitForFunction(() => !!window.closeInterstitial &&
                    document.querySelector('#mock-custom-ad')?.style.display === 'none');
                await page.evaluate(() => closeInterstitial());
            }
        }
    }
    await screen('home');
    await page.evaluate(() => { window.allowInterstitial = false; });
    await page.evaluate(async () => {
        for (let i=0;i<4;i++) await Promise.all([entry._openChapter(1),entry._openHome()]);
        await entry._startEndless();
    });
    await deliverCurrent();
    await state('playing');
    const geometry = () => page.evaluate(() => [
        bounds(gameCtrl()._view.pad.dropBtn.node), bounds(gameCtrl()._view.board.frame.node)
    ]);
    if (!delayed) {
        await viewport(320,568);
        await page.evaluate(() => notifyWindowResize());
        const placementResized = () => page.waitForFunction(() => {
            const ad = document.querySelector('#mock-custom-ad').getBoundingClientRect();
            return Math.abs(ad.bottom - wx.getWindowInfo().safeArea.bottom) < 1;
        });
        await placementResized();
        await visibleAd();
        checkGameAd(await gameAdPosition());
        await shot('endless-320');
        await viewport(375,667);
        await page.evaluate(() => notifyWindowResize());
        await placementResized();
        await visibleAd();
    }
    const original = await geometry();
    await page.evaluate(() => resizeCreative(320,48));
    await visibleAd();
    const wide = await gameAdPosition();
    checkGameAd(wide);
    assert.deepEqual(await geometry(), original);
    await page.evaluate(() => resizeCreative(320,160));
    await page.waitForFunction(() => document.querySelector('#mock-custom-ad')?.style.display === 'none');
    assert.deepEqual(await geometry(), original);
    await page.evaluate(() => resizeCreative(182,48));
    await visibleAd();
    checkGameAd(await gameAdPosition());
    assert.deepEqual(await geometry(), original);
    await page.evaluate(() => entry._startLevel(1));
    await screen('level');
    await deliverCurrent();
    for (const mode of ['level', 'daily', 'dailyWin']) {
        if (mode !== 'level') {
            await page.evaluate(() => entry._openDaily());
            await screen('dailyPanel');
            await deliverCurrent();
            await checkBottom();
            await page.evaluate(id => entry._startDaily(id), mode === 'dailyWin' ? 332 : 2);
            await screen('daily');
            await deliverCurrent();
        }
        const coins = await page.evaluate(() => { window.allowReward = true; return entry._coins(); });
        if (mode === 'dailyWin') {
            for (const move of dailySolution) {
                await state('playing');
                await page.evaluate(([rotation, column]) => {
                    const game = gameCtrl();
                    for (let i = 0; i < rotation; i++) game.rotate();
                    while (game._piece.x !== column) {
                        if (!game.tryMove(Math.sign(column - game._piece.x), 0)) throw Error('每日题参考解横移失败');
                    }
                    game.hardDrop();
                }, move);
            }
            await state('over');
            assert.ok(await page.evaluate(() => gameCtrl()._run.goal.done));
        } else {
            await page.evaluate(() => gameCtrl()._fail('步数用尽'));
        }
        await page.waitForFunction(() => ui.get('dialog')?.rewardBtn.node.active);
        await wait(350);
        await visibleAd();
        const layout = await page.evaluate(() => {
            const d = ui.get('dialog'), card = bounds(d.card), reward = bounds(d.rewardBtn.node);
            const native = document.querySelector('#mock-custom-ad').getBoundingClientRect();
            return { inside: reward.y + reward.h / 2 < card.y + card.h / 2,
                below: native.top >= card.y + card.h / 2, gold: d.backdrops[0].active,
                text: d.rewardBtn.label.string };
        });
        const bonus = mode === 'dailyWin' ? 10 : 5;
        assert.ok(layout.inside && layout.below, JSON.stringify(layout));
        assert.equal(layout.gold, mode === 'dailyWin');
        assert.equal(layout.text, '看视频领 ' + bonus + ' 金币');
        if (out && !delayed) await page.waitForFunction(() => !ui.get('toast'));
        await shot(mode + '-result-ad');
        if (!delayed && mode === 'level') {
            await page.evaluate(() => { window.allowReward = false; });
            await tap("ui.get('dialog').rewardBtn.node");
            await wait(300);
            assert.equal(await page.evaluate(() => entry._coins()), coins);
            assert.ok(await page.evaluate(() => ui.get('dialog').rewardBtn.interactable && !window.closeReward));
            // The next request prepares a replacement after a failed SDK show.
            await page.evaluate(() => { window.allowReward = true; });
            await tap("ui.get('dialog').rewardBtn.node");
            await wait(300);
        }
        await tap("ui.get('dialog').rewardBtn.node");
        await page.waitForFunction(() => !!window.closeReward &&
            document.querySelector('#mock-custom-ad')?.style.display === 'none');
        await page.evaluate(() => closeReward(false));
        await visibleAd();
        assert.equal(await page.evaluate(() => entry._coins()), coins);
        await page.waitForFunction(() => {
            const reward = ui.get('dialog').rewardBtn;
            return reward.node.active && reward.interactable && Date.now() - reward._lastClickAt > 120;
        });
        await tap("ui.get('dialog').rewardBtn.node");
        await page.waitForFunction(() => !!window.closeReward);
        await page.evaluate(() => closeReward(true));
        await page.waitForFunction(target => entry._coins() === target, {}, coins + bonus);
        assert.ok(await page.evaluate(() => !ui.get('dialog').rewardBtn.interactable));
        await tap("ui.get('dialog').rewardBtn.node");
        assert.equal(await page.evaluate(() => window.closeReward), null);
    }
    if (!delayed) {
        await page.evaluate(() => entry._startEndless());
        await state('playing');
        await visibleAd();
        const purse = await page.evaluate(() => {
            const run = gameCtrl()._run;
            if (run.config.talents) throw Error('正式无尽模式应禁用天赋');
            // Only this isolated run exercises the optional talent screen.
            run.config = { ...run.config, talents: true };
            return entry._coins();
        });
        for (const [groups, skip] of [[6, false], [12, true]]) {
            await page.evaluate(groups => {
                const g = gameCtrl(); g._run.groupCount = groups;
                void g._maybeTalent(g._run);
            }, groups);
            await page.waitForFunction(() => ui.get('talentPicker')?._cards?.length === 3);
            await page.waitForFunction(() => document.querySelector('#mock-custom-ad')?.style.display === 'none');
            await wait(500);
            await tap(skip ? "ui.get('talentPicker').skipBtn.node" : "ui.get('talentPicker')._cards[0].button.node");
            await state('playing');
            await visibleAd();
            assert.equal(await page.evaluate(() => gameCtrl()._run.talents.owned.length), 1);
            assert.equal(await page.evaluate(() => entry._coins()), purse + (skip ? 15 : 0));
        }
        await page.evaluate(() => {
            window.allowInterstitial = true;
            gameCtrl()._fail('堆到顶了');
        });
        await page.waitForFunction(() => ui.get('dialog')?.isResult);
        await wait(350);
        await tap("ui.get('dialog').secondaryBtn.node");
        await page.waitForFunction(() => !!window.closeInterstitial);
        assert.ok(await page.evaluate(() => ui.get('dialog')?.isResult &&
            document.querySelector('#mock-custom-ad')?.style.display === 'none'));
        await page.evaluate(() => closeInterstitial());
        await screen('home');
        await visibleAd();
    }
    const trace = await page.evaluate(() => calls);
    assert.ok(trace.create.length >= 6);
    assert.equal(trace.create.length, trace.destroy + 1);
    assert.equal(trace.create[0], ids.home);
    if (!delayed) assert.equal(trace.create[1], ids.chapterMap);
    assert.ok(trace.rewarded.includes(ids.bonus));
    assert.equal(trace.load, 0);
    assert.equal(trace.listeners.length, trace.create.length * 3);
    assert.ok(trace.rewarded.includes(ids.revive) && trace.rewarded.includes(ids.bonus) && trace.interstitial.includes(ids.interstitial));
    assert.deepEqual(errors,[]);
    console.log(delayed?'delayed SDK callback':'navigation',JSON.stringify({trace,pos,wide}));
    await context.close();
}

(async () => {
    const browser = await puppeteer.launch({executablePath:process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
        headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']});
    try { await session(browser,false); await session(browser,true); } finally { await browser.close(); }
})().catch(e => {console.error(e);process.exitCode=1;});
