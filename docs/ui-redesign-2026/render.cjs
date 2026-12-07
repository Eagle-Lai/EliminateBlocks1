const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { makeBg } = require('./bg.cjs');

const ROOT = __dirname;
const SRC = path.join(ROOT, 'screens');
const OUT = path.join(ROOT, 'out');
const TMP = path.join(ROOT, '.tmp-render');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const VARIANTS = {
  '01-home': 'home',
  '02-chapter': 'map',
  '03-daily': 'daily',
  '04-gameplay': 'game',
  '05-win': 'modal',
  '06-gameover': 'modal',
  '07-talent': 'modal',
  '08-settings': 'modal',
  '09-leaderboard': 'modal',
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(TMP, { recursive: true });
  const only = process.argv[2];
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.html')).filter((f) => !only || f.includes(only)).sort();
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--allow-file-access-from-files', '--font-render-hinting=none', '--disable-lcd-text', '--no-sandbox'],
  });
  for (const f of files) {
    const page = await browser.newPage();
    let html = fs.readFileSync(path.join(SRC, f), 'utf8');
    const key = f.replace(/\.html$/, '');
    if (VARIANTS[key]) {
      html = html.replace(/^([ \t]*)<div class="bg">.*<\/div>[ \t]*$/m, (m, indent) => indent + makeBg(VARIANTS[key]));
      html = html.replace(/[ \t]*<svg class="horizon"[\s\S]*?<\/svg>\s*\n/, '');
    }
    const m = html.match(/<meta\s+name="canvas"\s+content="(\d+)x(\d+)"/);
    const w = m ? +m[1] : 750;
    const h = m ? +m[2] : 1334;
    // 写入与 screens/ 同级的临时目录，使 ../style.css 相对路径依然有效
    const tmpFile = path.join(TMP, f);
    fs.writeFileSync(tmpFile, html, 'utf8');
    await page.setViewport({ width: w, height: h, deviceScaleFactor: f.startsWith('99') ? 1 : 2 });
    await page.goto('file:///' + tmpFile.replace(/\\/g, '/'), { waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 400));
    const out = path.join(OUT, f.replace(/\.html$/, '.png'));
    await page.screenshot({ path: out });
    console.log('shot', path.basename(out), w + 'x' + h);
    await page.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
