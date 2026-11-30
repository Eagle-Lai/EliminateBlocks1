/** Run against a current Cocos web-mobile debug build. The DOM element models only the native touch surface. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const url = process.argv[2] || 'http://127.0.0.1:8176/';
const out = process.env.SHOT_OUT;
const ids = JSON.parse(fs.readFileSync('docs/wechat-ad-config.json')).adUnits;

function mockWechat(delay) {
    const calls = window.calls = { create: [], show: 0, hide: 0, destroy: 0, load: 0, touches: 0,
        listeners: [], interstitial: [], rewarded: [] };
    const info = () => ({ windowWidth: innerWidth, windowHeight: innerHeight,
        screenWidth: innerWidth, screenHeight: innerHeight,
        safeArea: { left: 0, right: innerWidth, top: 0, bottom: innerHeight - (window.mockInset ?? (innerHeight > 700 ? 24 : 0)) } });
    const full = () => ({ load: async () => {}, onLoad() {}, onClose() {}, onError() {},
        offLoad() {}, offError() {}, offClose() {}, destroy() {}, show: () => Promise.reject(Error('no fill')) });
    window.wx = { getSystemInfoSync: info, getWindowInfo: info,
        onWindowResize(cb) { window.notifyWindowResize = cb; }, offWindowResize() {},
        createInterstitialAd({adUnitId}) { calls.interstitial.push(adUnitId); return full(); },
        createRewardedVideoAd({adUnitId}) { calls.rewarded.push(adUnitId); return full(); },
        createBannerAd() { throw Error('Unexpected ordinary banner'); },
        createCustomAd(opts) {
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
                onError() { calls.listeners.push('error'); }, hide() { calls.hide++; }, destroy() { calls.destroy++; },
                load() { calls.load++; }, show() { calls.show++; el.style.display = 'flex'; return Promise.resolve(); },
            };
            window.resizeCreative = (width,height) => {
                el.style.width = width + 'px'; el.style.height = height + 'px'; resized({width,height});
            };
            window.deliverAd = () => { window.resizeCreative(182,48); loaded(); };
            if (!delay) setTimeout(window.deliverAd, 25);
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
    const checkBottom = async isMap => {
        const box = await page.evaluate(map => {
            const control = bounds(map ? ui.get('chapterMap').levelGrid.children.at(-1) : ui.get('home').dailyBtn.node);
            const rect = document.querySelector('#mock-custom-ad').getBoundingClientRect();
            const safe = wx.getWindowInfo().safeArea;
            return { gap: rect.top - (control.y + control.h/2), bottomDelta: safe.bottom - rect.bottom,
                centerDelta: (safe.left + safe.right - rect.left - rect.right) / 2 };
        }, isMap);
        assert.ok(box.gap >= 0 && Math.abs(box.bottomDelta) < 1 && Math.abs(box.centerDelta) < 1,JSON.stringify(box));
    };
    const shot = async name => {
        await wait(350);
        if (out && !delayed) {
            fs.mkdirSync(out,{recursive:true});
            await page.screenshot({path:path.join(out,name+'.png')});
        }
    };
    if (delayed) {
        await page.evaluate(async () => { await Promise.all([entry._openChapter(1),entry._openHome(),entry._startEndless()]); deliverAd(); });
    } else {
        await page.waitForFunction(() => calls.show === 1);
        await checkBottom(false);
        await page.evaluate(() => { window.mockInset = 40; notifyWindowResize(); });
        await page.waitForFunction(() => Math.abs(mockAd.style.top + 48 - (innerHeight - 40)) < 1);
        await page.evaluate(() => { delete window.mockInset; notifyWindowResize(); });
        await page.waitForFunction(() => Math.abs(mockAd.style.top + 48 - (innerHeight - 24)) < 1);
        await shot('home');
        for (const [button,popup] of [['settingsBtn','settings'], ['leaderboardBtn','leaderboard']]) {
            await tap("ui.get('home')." + button + ".node");
            await page.waitForFunction(k => ui.get(k)?.backBtn?.onClick, {}, popup);
            await wait(300);
            await tap("ui.get('" + popup + "').backBtn.node");
            await page.waitForFunction(k => !ui.get(k), {}, popup);
        }
        await tap("ui.get('home').levelsBtn.node");
        await screen('chapterMap');
        await shot('chapter-map');
        await checkBottom(true);
        await tap("ui.get('chapterMap').backBtn.node");
        await screen('home');
        await viewport(375,667);
        await page.waitForFunction(() => entry._layout.height === 1334);
        await tap("ui.get('home').endlessBtn.node");
    }
    await screen('endless');
    await state('tutorial');
    await tap("ui.get('gameScreen').tutorialHost.getChildByName('Skip')");
    await state('playing');
    const checkSide = () => page.evaluate(() => {
        const btn = bounds(gameCtrl()._view.pad.dropBtn.node);
        const board = bounds(gameCtrl()._view.board.frame.node);
        const r = document.querySelector('#mock-custom-ad').getBoundingClientRect();
        return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,boardBottom:board.y+board.h/2,
            dropLeft:btn.x-btn.w/2,centerDelta:Math.abs((r.top+r.bottom)/2-btn.y)};
    });
    const pos = await checkSide();
    assert.ok(pos.top >= pos.boardBottom && pos.right < pos.dropLeft && pos.centerDelta < 5, JSON.stringify(pos));
    await shot('endless');
    const pose = () => page.evaluate(() => { const g=gameCtrl(); return [g._piece.x,g._piece.y,g._piece.rotation]; });
    const initial = await pose();
    await page.touchscreen.tap(pos.left+20,pos.top+20);
    assert.equal((await pose())[2], initial[2]);
    assert.equal(await page.evaluate(() => calls.touches),1);
    const x=pos.left+65, y=pos.top-45;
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
    await page.evaluate(async () => {
        for (let i=0;i<4;i++) await Promise.all([entry._openChapter(1),entry._openHome()]);
        await entry._startEndless();
        resizeCreative(320,68);
    });
    const wide = await page.evaluate(() => {
        const btn=bounds(gameCtrl()._view.pad.dropBtn.node);
        return {buttonBottom:btn.y+btn.h/2, adTop:mockAd.style.top};
    });
    assert.ok(wide.buttonBottom < wide.adTop, JSON.stringify(wide));
    await page.evaluate(() => resizeCreative(182,48));
    const compact = await checkSide();
    assert.ok(compact.right < compact.dropLeft && compact.top >= compact.boardBottom && compact.centerDelta < 5);
    await page.evaluate(() => entry._startLevel(1));
    await page.waitForFunction(() => calls.rewarded.length >= 2);
    const trace = await page.evaluate(() => calls);
    assert.deepEqual(trace.create,[ids.home]);
    assert.equal(trace.rewarded.at(-1),ids.bonus);
    assert.deepEqual([trace.show,trace.hide,trace.destroy,trace.load],[1,0,0,0]);
    assert.deepEqual(trace.listeners.sort(),['error','load','resize']);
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
