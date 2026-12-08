/** Export the editable December design layers as Cocos sprite assets at design resolution. */
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const crypto = require('node:crypto');
const puppeteer = require('puppeteer-core');
const { makeBg } = require('../../docs/ui-redesign-2026/bg.cjs');

const root = path.resolve(__dirname, '../..');
const design = path.join(root, 'docs/ui-redesign-2026');
const dest = path.join(root, 'assets/bundles/candy-ui');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, obj) => fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
const sample = read(path.join(root, 'assets/resources/art/blocks/block_0.png.meta'));
const layout = {};
const box = (rect, pad) => {
    const x = Math.max(0, Math.floor(rect.x - pad));
    const y = Math.max(0, Math.floor(rect.y - pad));
    return { x, y, width: Math.min(750, Math.ceil(rect.x + rect.width + pad)) - x,
        height: Math.min(1334, Math.ceil(rect.y + rect.height + pad)) - y };
};

function meta(file, width, height) {
    const m = structuredClone(sample);
    const uuid = fs.existsSync(file + '.meta') ? read(file + '.meta').uuid : crypto.randomUUID();
    const name = path.parse(file).name;
    const out = JSON.parse(JSON.stringify(m).replaceAll(m.uuid, uuid).replaceAll('block_0', name));
    out.files = ['.json', path.extname(file)];
    const u = out.subMetas.f9941.userData;
    Object.assign(u, { width, height, rawWidth: width, rawHeight: height, trimType: 'none', packable: width < 500 && height < 500 });
    const x = width / 2, y = height / 2;
    Object.assign(u.vertices, { rawPosition: [-x,-y,0,x,-y,0,-x,y,0,x,y,0],
        uv: [0,height,width,height,0,0,width,0], minPos: [-x,-y,0], maxPos: [x,y,0] });
    write(file + '.meta', out);
}

async function main() {
    fs.mkdirSync(dest, { recursive: true });
    if (!fs.existsSync(dest + '.meta')) {
        const m = read(path.join(root, 'assets/bundles/bright-park.meta'));
        m.uuid = crypto.randomUUID();
        Object.assign(m.userData, { bundleName: 'candy-ui', priority: 9 });
        write(dest + '.meta', m);
    }
    const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ||
        'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--no-sandbox','--disable-lcd-text','--font-render-hinting=none'] });
    try {
        const page = await browser.newPage();
        await page.setViewport({width:750,height:1334});
        async function open(name, variant) {
            const file = path.join(design, 'screens', name + '.html');
            await page.goto(pathToFileURL(file).href);
            await page.evaluate(bg => {
                document.querySelector('.bg').outerHTML = bg;
                document.querySelector('.horizon')?.remove();
            }, makeBg(variant));
        }
        async function snap(name, selector, hide = '', pad = 12, extra = '') {
            const base = !selector;
            const target = await page.$(selector || '.screen');
            if (!target) throw new Error('Missing layer ' + name);
            await target.evaluate(el => el.setAttribute('data-layer', 'yes'));
            const sheet = await page.addStyleTag({ content:
                (base ? '' : 'body * {visibility:hidden !important} [data-layer=yes], [data-layer=yes] * {visibility:visible !important}') +
                (hide ? ':is(' + hide + '), :is(' + hide + ') * {opacity:0 !important}' : '') + extra });
            const rect = await target.boundingBox();
            const shadowPad = pad >= 8 && rect.width >= 100 ? Math.max(32, pad) : pad;
            const clip = box(rect, base ? 0 : shadowPad);
            const file = path.join(dest, name + (base ? '.jpg' : '.png'));
            if (base && name !== 'game') {
                // Extend the sky and foreground beyond the design frame on tall phones.
                // The central 750 × 1334 composition stays registered to the controls.
                const pixels = await page.screenshot({clip, encoding:'base64'});
                const jpg = await page.evaluate(async data => {
                    const im = new Image();
                    im.src = 'data:image/png;base64,' + data;
                    await im.decode();
                    const c = document.createElement('canvas'), extra = 220;
                    c.width = im.width; c.height = im.height + extra * 2;
                    const ctx = c.getContext('2d');
                    for (const bottom of [false,true]) {
                        ctx.save();
                        ctx.translate(0, bottom ? extra + im.height : extra);
                        ctx.scale(1,-1);
                        ctx.filter = 'blur(12px)';
                        const y = bottom ? -extra : 0;
                        ctx.drawImage(im,0,bottom ? im.height-110 : 0,im.width,110,-18,y-14,im.width+36,extra+28);
                        ctx.restore();
                    }
                    ctx.drawImage(im,0,extra);
                    return c.toDataURL('image/jpeg',0.89).split(',')[1];
                }, pixels);
                fs.writeFileSync(file, Buffer.from(jpg,'base64'));
                clip.y -= 220;
                clip.height += 440;
            } else {
                await page.screenshot({path:file, clip, omitBackground:!base, ...(base ? {quality:89} : {})});
            }
            meta(file, clip.width, clip.height);
            layout[name] = { rect, clip };
            await sheet.evaluate(el => el.remove());
            await target.evaluate(el => el.removeAttribute('data-layer'));
        }
        async function bounds(prefix, selectors) {
            for (const [key, selector] of Object.entries(selectors)) {
                const elements = await page.$$(selector);
                layout[prefix + key] = await Promise.all(elements.map(e => e.boundingBox()));
            }
        }
        async function digits(theme) {
            for (let i = 0; i < 10; i++) {
                await page.evaluate(n => {
                    document.querySelectorAll('.score span').forEach(el => { el.textContent = String(n); });
                }, i);
                await snap(theme + '-digit-' + i, '.score', '', 8);
            }
        }
        async function settingsBackground() {
            await open('08-settings','modal');
            await snap('settings',null,'.switch,.back');
            await bounds('settings-', {rows:'.row',switches:'.switch'});
        }
        if (process.argv.includes('--settings')) {
            await settingsBackground();
            return;
        }
        // Keep the middle flags behind the printed score badge. Animate the two free ends.
        const flags = ',.bunting g:nth-of-type(-n+5),.bunting g:nth-last-of-type(-n+5)';
        await open('01-home','home');
        await snap('home',null,'.cta,.duo,.weekly,.topbar,.best span,.best b,.foot,.motif,.logo'+flags,12,'.best .chip{width:260px;justify-content:center}');
        await snap('title-lettering','.hero .logo','',32);
        await page.goto(pathToFileURL(path.join(design,'carnival-art.html')).href);
        for (const id of await page.$$eval('main > svg', elements => elements.map(el => el.id)))
            await snap('show-'+id, '#'+id, '', 0);
        if (process.argv.includes('--carnival')) return;
        await open('01-home','home');
        for (const color of ['orange','pink','blue','green','purple'])
            await snap('motif-'+color,'.motif .c-'+color,'',20,'[data-layer=yes]{transform:none!important}');
        await snap('wheel','.duo .wheel','',3);
        await snap('levels','.duo .card:first-child','.wheel');
        await snap('calendar-sign','.duo .calendar-sign','',3);
        await snap('daily-entry','.duo .card:last-child','.duo .card:last-child i,.calendar-sign');
        // The permanent ornaments share the small, local candy UI bundle with these surfaces.
        await page.goto(pathToFileURL(path.join(design,'motion-art.html')).href);
        for (const shape of ['bubble','streamer','twinkle','note','petal','pennant'])
            await snap('idle-'+shape,'#'+shape,'',0);
        await open('02-chapter','map');
        await snap('chapter',null,'.tabs,.grid,.bottom,.chap .idx,.chap .name,.chap .meta,.emblem b,.emblem .star,.bar i,.topbar'+flags);
        await open('03-daily','daily');
        await snap('daily',null,'.days,.goal .v,.goal .m,.rt b,.rt svg,.month,.topbar,.acts'+flags);
        await snap('streak-flame','.goal .rt svg','',1);
        if (process.argv.includes('--motion')) return;
        await open('01-home','home');
        await snap('endless','.mode-hero','',32);
        await snap('weekly','.weekly','.tx i,.pg b');
        await snap('ranking','.right .chip');
        await snap('coin-chip','.left .chip','.left b');
        await snap('settings-entry','.right .icon-btn');
        await bounds('home-', {coin:'.left b', best:'.best b', daily:'.duo .card:last-child i', weekly:'.tx i', record:'.pg b', hint:'.hint'});
        await open('02-chapter','map');
        await snap('back','.left .icon-btn');
        await snap('cup','.right .icon-btn');
        await snap('back-wide','.bottom .white');
        await snap('claim','.bottom .gold','.bottom span');
        await snap('tab','.tab:nth-child(2)','.tab > *');
        await snap('tab-selected','.tab.on','.tab > *');
        await snap('lock','.tab .lk','',0);
        for (const [name,cls] of [['level-open','.lv'],['level-current','.lv.cur'],['level-locked','.lv.lock']])
            await snap(name, cls,'.no,.st,.tag',16);
        await snap('star','.emblem .star','',0);
        await snap('empty-star','.lv .star.off','',0);
        await snap('goal-tag','.lv.lock .tag','',0,'[data-layer]{color:transparent!important}');
        await snap('progress','.chap .bar i','',0);
        await bounds('chapter-', {title:'.chap .name', idx:'.chap .idx',meta:'.chap .meta',stars:'.emblem b',bar:'.chap .bar'});
        await open('03-daily','daily');
        await snap('bulb','.right .icon-btn');
        await snap('prev','.month .mv:first-child');
        await snap('next','.month .mv:last-child');
        await snap('day','.dc:not(.blank,.done,.today)','',3,'[data-layer]{color:transparent!important}');
        await snap('day-done','.dc.done','',6,'[data-layer]{color:transparent!important}');
        await snap('day-current','.dc.today','',6,'[data-layer]{color:transparent!important}');
        await snap('play','.acts .coral','',24);
        await snap('hint','.acts .white','.acts span',24);
        await bounds('daily-', {cells:'.dc',goal:'.goal .v',status:'.goal .m',streak:'.rt b',month:'.month .lb'});
        await open('04-gameplay','game');
        await snap('game',null,'.mode-chip,.hud,.top-acts,.board,.rail,.controls');
        await snap('mode','.mode-chip','',12,'[data-layer]{width:323px;box-sizing:border-box}[data-layer], [data-layer] i{color:transparent!important}');
        await snap('hud','.hud','.sec .vl,.sec:nth-child(2) .lb,.bar i,.next');
        await snap('hud-basic','.hud','.sec .vl,.sec .lb,.bar,.next',12,
            '.hud .sec:nth-child(2){border-left-color:transparent!important}.hud .sec:last-child .lb{opacity:1!important}');
        await snap('tutorial-entry','.top-acts > :last-child','svg',12,
            '[data-layer]::before{content:"?";position:absolute;inset:0;z-index:2;display:grid;place-items:center;color:#513752;font:900 40px/1 sans-serif}');
        await snap('restart','.top-acts > :first-child');
        await snap('pause','.top-acts > :last-child');
        await snap('tray','.board','.inner,.combo',36);
        await snap('cell','#grid .cell','',0);
        for (const c of ['pink','orange','green','blue','purple'])
            await snap('jelly-'+c,'#blocks .c-'+c,'',2);
        await snap('ghost','#blocks .ghost','',0);
        await snap('combo','.board .combo','',12,'[data-layer]{color:transparent!important}');
        await snap('rail','.rail','.cap,.fill',5);
        await snap('energy','.rail .fill','',0);
        await snap('burst','.rail .cap','',8);
        await snap('drop','.controls > :last-child','',12);
        await open('05-win','modal');
        // The board underneath the victory card belongs to the live game.
        await snap('win',null,'.panel .title,.score-wrap,.stats,.stars,.acts,.scene .board .blk',12,'.ribbon{color:transparent!important}');
        await snap('primary','.acts .coral','.acts span',18);
        await snap('secondary','.acts .white','.acts span',18);
        await bounds('win-', {title:'.title',score:'.score',stats:'.stats',stars:'.stars',buttons:'.acts .btn'});
        await digits('gold');
        await open('06-gameover','modal');
        await snap('over',null,'.title,.score-wrap,.stats,.tip,.acts',12,'.ribbon{color:transparent!important}');
        await snap('tip','.tip','',6,'[data-layer]{color:transparent!important}');
        await bounds('over-', {title:'.title',score:'.score',stats:'.stats',tip:'.tip',buttons:'.acts .btn'});
        await digits('plum');
        await open('07-talent','modal');
        await snap('talent',null,'.ps,.cards,.skip');
        for (const r of ['common','rare','legend']) {
            await snap('talent-'+r,'.tc.'+r,'.nm,.ef,.ico svg',12);
            await snap('glyph-'+r,'.tc.'+r+' .ico svg','',0);
        }
        await snap('skip','.skip .btn','.skip span',16);
        await bounds('talent-', {cards:'.tc',name:'.tc .nm',effect:'.tc .ef',icon:'.tc .ico',count:'.ps'});
        await settingsBackground();
        await snap('modal',null,'.panel');
        await snap('switch-on','.switch.on','',5);
        await snap('switch-off','.switch:not(.on)','',5);
        await snap('settings-back','.back .btn','',16);
        await snap('paper','.panel','.panel > *',14);
        await open('09-leaderboard','modal');
        await page.evaluate(() => document.querySelector('.list .li:last-child').remove());
        await snap('leaderboard',null,'.pt,.me .rk,.me .sc,.li .nm,.li .sc,.back');
        await snap('rank-back','.back .btn','',16);
        await bounds('rank-', {title:'.pt',rank:'.me .rk',score:'.me .sc',me:'.me',names:'.li .nm',scores:'.li .sc',rows:'.li'});
        const shared = ['pink','orange','green','blue','purple'].map((c,i) => ['jelly-'+c, 'blocks/block_'+i]);
        shared.push(['star','icon/star_filled'], ['empty-star','icon/star_empty']);
        for (const [layer, asset] of shared)
            fs.copyFileSync(path.join(dest,layer+'.png'), path.join(root,'assets/resources/art',asset+'.png'));
        fs.mkdirSync(path.join(root,'temp'),{recursive:true});
        write(path.join(root,'temp/candy-layout.json'),layout);
    } finally { await browser.close(); }
}
main().catch(err => { console.error(err); process.exitCode = 1; });

