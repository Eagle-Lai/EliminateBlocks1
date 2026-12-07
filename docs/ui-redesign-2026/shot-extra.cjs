const puppeteer = require('puppeteer-core');
const path = require('path');
const OUT = path.resolve(__dirname, 'current');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({
    headless: true,
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--enable-unsafe-swiftshader', '--no-sandbox'],
  });
  const page = await b.newPage();
  await page.setViewport({ width: 750, height: 1334, deviceScaleFactor: 1 });
  await page.goto('http://127.0.0.1:8123/');
  await page.waitForFunction(() => window.cc?.js?.getClassByName('UIManager')?.instance?.get('home'), { timeout: 60000 });
  const wait = (k) => page.waitForFunction((key) => !!cc.js.getClassByName('UIManager').instance.get(key), { timeout: 8000 }, k);
  async function tap(key, p) {
    const pt = await page.evaluate(([key, p]) => {
      const n = cc.js.getClassByName('UIManager').instance.get(key).node.getChildByPath(p);
      const bb = n.getComponent(cc.js.getClassByName('cc.UITransform')).getBoundingBoxToWorld();
      const cv = cc.director.getScene().getComponentsInChildren(cc.js.getClassByName('cc.Canvas'))[0].node.getComponent(cc.js.getClassByName('cc.UITransform'));
      const r = document.querySelector('#GameCanvas').getBoundingClientRect();
      return [r.left + (bb.x + bb.width / 2) * r.width / cv.width, r.bottom - (bb.y + bb.height / 2) * r.height / cv.height];
    }, [key, p]);
    await page.mouse.click(pt[0], pt[1]);
  }
  // 排行榜
  await tap('home', 'Btn_Leaderboard');
  await wait('leaderboard');
  await sleep(1200);
  await page.screenshot({ path: path.join(OUT, '750x1334-leaderboard.png') });
  await tap('leaderboard', 'Card/Btn_Back');
  await wait('home');
  // 进入关卡对局
  await tap('home', 'Btn_Levels');
  await wait('chapterMap');
  const cell = await page.evaluate(() => cc.js.getClassByName('UIManager').instance.get('chapterMap').levelGrid.children[0].name);
  await tap('chapterMap', 'LevelGrid/' + cell);
  await wait('gameScreen');
  await sleep(3500);
  await page.screenshot({ path: path.join(OUT, '750x1334-gameplay.png') });
  console.log('done');
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
