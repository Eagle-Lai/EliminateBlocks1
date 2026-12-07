/* 背景生成器 2.0：黄昏糖果游园，强明暗对比 + 多层景深 */

function rnd(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

const CONF = ['#FF6B4A', '#FFB020', '#12D6A8', '#4E9BFF', '#A868FF', '#FF4D8D', '#FFE45C', '#FFFFFF'];

/* ---------- 纸屑 ---------- */
function confetti(r, n, avoid) {
  let out = '';
  for (let i = 0; i < n; i++) {
    let x, y, k = 0;
    do { x = r() * 750; y = r() * 1334; k++; }
    while (avoid.some((a) => x > a[0] - 34 && x < a[2] + 34 && y > a[1] - 34 && y < a[3] + 34) && k < 30);
    const w = 14 + r() * 19;
    const round = r() > 0.56;
    const h = round ? w : w * (0.52 + r() * 0.4);
    const c = CONF[Math.floor(r() * CONF.length)];
    const rot = -80 + r() * 160;
    const op = 0.55 + r() * 0.45;
    const far = r() > 0.7 ? 'filter:blur(2.4px);' : '';
    const halo = r() > 0.8 ? 'box-shadow:0 0 14px 3px rgba(255,255,255,.6);' : '';
    out += `<i class="cf" style="left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;width:${w.toFixed(0)}px;height:${h.toFixed(0)}px;`
      + `background:${c};border-radius:${round ? '50%' : '3px'};transform:rotate(${rot.toFixed(0)}deg);opacity:${op.toFixed(2)};${far}${halo}"></i>`;
  }
  return out;
}

/* ---------- 星光 ---------- */
function sparkles(r, n, avoid) {
  let out = '';
  for (let i = 0; i < n; i++) {
    let x, y, k = 0;
    do { x = r() * 750; y = r() * 1334; k++; }
    while (avoid.some((a) => x > a[0] - 40 && x < a[2] + 40 && y > a[1] - 40 && y < a[3] + 40) && k < 30);
    const s = 16 + r() * 26;
    const gold = r() > 0.58;
    out += `<i class="spark" style="left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;width:${s.toFixed(0)}px;height:${s.toFixed(0)}px;`
      + `background:${gold ? '#FFE9A0' : '#fff'};opacity:${(0.6 + r() * 0.4).toFixed(2)};`
      + `filter:drop-shadow(0 0 ${(8 + r() * 10).toFixed(0)}px rgba(255,210,120,1))"></i>`;
  }
  return out;
}

/* ---------- 大光斑 bokeh ---------- */
function bokeh(r, n) {
  let out = '';
  for (let i = 0; i < n; i++) {
    const s = 110 + r() * 210;
    const x = r() * 800 - 40, y = r() * 1240 - 60;
    const c = r() > 0.5 ? '255,246,206' : '255,206,224';
    out += `<i class="bk" style="left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;width:${s.toFixed(0)}px;height:${s.toFixed(0)}px;`
      + `background:rgba(${c},${(0.22 + r() * 0.22).toFixed(2)});filter:blur(${(18 + r() * 18).toFixed(0)}px)"></i>`;
  }
  return out;
}

/* ---------- 体积云：阴影层 + 主体 + 顶部高光 ---------- */
function cloudVol(x, y, w, op, rot) {
  const h = w * 0.42;
  return `<div class="cloud" style="left:${x}px;top:${y}px;width:${w}px;opacity:${op};transform:rotate(${rot}deg)">`
    + `<svg width="${w}" height="${h.toFixed(0)}" viewBox="0 0 240 100">`
    + `<g fill="#D6BEEA" opacity=".5"><ellipse cx="58" cy="72" rx="56" ry="24"/><ellipse cx="120" cy="74" rx="86" ry="20"/><ellipse cx="178" cy="72" rx="50" ry="22"/></g>`
    + `<g fill="#FFFFFF"><ellipse cx="58" cy="62" rx="56" ry="28"/><ellipse cx="118" cy="44" rx="50" ry="36"/>`
    + `<ellipse cx="178" cy="62" rx="52" ry="26"/><ellipse cx="118" cy="70" rx="86" ry="22"/></g>`
    + `<g fill="#FFF8E8" opacity=".95"><ellipse cx="108" cy="28" rx="28" ry="15"/><ellipse cx="62" cy="44" rx="18" ry="11"/></g>`
    + `</svg></div>`;
}

/* ---------- 气球 ---------- */
function balloon(x, y, w, c1, c2, rot) {
  const h = w * 2.1;
  return `<div class="fl" style="left:${x}px;top:${y}px;width:${w}px;transform:rotate(${rot}deg)">`
    + `<svg width="${w}" height="${h.toFixed(0)}" viewBox="0 0 60 126">`
    + `<ellipse cx="30" cy="34" rx="25" ry="30" fill="${c1}"/>`
    + `<ellipse cx="30" cy="34" rx="25" ry="30" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1.6"/>`
    + `<path d="M26 62 l4 9 4-9z" fill="${c2}"/>`
    + `<path d="M30 71 q11 16 3 30 q-6 12 3 22" stroke="${c2}" stroke-width="2.2" fill="none" stroke-linecap="round" opacity=".5"/>`
    + `<ellipse cx="19" cy="23" rx="6.5" ry="9.5" fill="#fff" opacity=".6" transform="rotate(-20 19 23)"/>`
    + `</svg></div>`;
}

/* ---------- 棒棒糖 ---------- */
function lolli(x, y, w, c1, c2, rot) {
  const h = w * 2.5;
  return `<div class="fl" style="left:${x}px;top:${y}px;width:${w}px;transform:rotate(${rot}deg);opacity:.92">`
    + `<svg width="${w}" height="${h.toFixed(0)}" viewBox="0 0 60 150">`
    + `<rect x="27" y="52" width="6" height="96" rx="3" fill="#FFF4E2"/>`
    + `<rect x="27" y="52" width="2.4" height="96" rx="1.2" fill="#FFFFFF"/>`
    + `<circle cx="30" cy="34" r="28" fill="${c1}"/>`
    + `<circle cx="30" cy="34" r="22" fill="none" stroke="${c2}" stroke-width="5" opacity=".55"/>`
    + `<circle cx="30" cy="34" r="13" fill="none" stroke="${c2}" stroke-width="5" opacity=".55"/>`
    + `<ellipse cx="21" cy="22" rx="7" ry="10" fill="#fff" opacity=".55" transform="rotate(-24 21 22)"/>`
    + `</svg></div>`;
}

/* ---------- 摩天轮（深紫描边 + 彩色座舱 + 亮边） ---------- */
function ferris() {
  const R = 124, CX = 150, CY = 150;
  const POD = ['#FF6B4A', '#FFB020', '#12D6A8', '#4E9BFF', '#A868FF', '#FF4D8D'];
  let spokes = '', pods = '';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    const px = CX + Math.cos(a) * R, py = CY + Math.sin(a) * R;
    spokes += `<line x1="${CX}" y1="${CY}" x2="${px.toFixed(1)}" y2="${py.toFixed(1)}"/>`;
    pods += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="9" fill="${POD[i % POD.length]}" stroke="#FFFFFF" stroke-width="2.5" stroke-opacity=".85"/>`;
  }
  return `<div class="ferris"><svg width="310" height="310" viewBox="0 0 300 300" fill="none">`
    + `<g stroke="#7B3F8E" stroke-opacity=".72" stroke-width="4">`
    + `<circle cx="${CX}" cy="${CY}" r="${R}"/><circle cx="${CX}" cy="${CY}" r="102" stroke-width="2" stroke-opacity=".5"/>`
    + `<g stroke-width="2.4" stroke-opacity=".6">${spokes}</g>`
    + `<circle cx="${CX}" cy="${CY}" r="12" fill="#7B3F8E" fill-opacity=".55" stroke="none"/>`
    + `</g>`
    + `<circle cx="${CX}" cy="${CY}" r="${R}" stroke="#FFD9F0" stroke-opacity=".55" stroke-width="1.6"/>`
    + `${pods}</svg></div>`;
}

/* ---------- 帐篷 ---------- */
function tent(x, y, w) {
  const h = w * 0.86;
  return `<g transform="translate(${x},${y})">`
    + `<path d="M${-w / 2} ${h} L0 0 L${w / 2} ${h}Z" fill="#E8628F"/>`
    + `<path d="M${-w / 2} ${h} L0 0 L0 ${h}Z" fill="#FF8FB4"/>`
    + `<path d="M${-w / 2} ${h} L0 0 L${w / 2} ${h}" stroke="#FFD9EC" stroke-width="3" stroke-opacity=".8" fill="none"/>`
    + `<path d="M0 0 L0 ${-h * 0.16}" stroke="#7B3F8E" stroke-width="3"/>`
    + `<path d="M0 ${-h * 0.16} l14 6 -14 6z" fill="#FFC94A"/>`
    + `<path d="M${-w * 0.16} ${h} L${-w * 0.16} ${h * 0.62} a${w * 0.16} ${w * 0.18} 0 0 1 ${w * 0.32} 0 L${w * 0.16} ${h}Z" fill="#5E2B4E" opacity=".55"/>`
    + `</g>`;
}

/* ---------- 树丛（深色剪影 + 顶部亮边） ---------- */
function bush(cx, cy, s, c, rim) {
  return `<g>`
    + `<ellipse cx="${cx}" cy="${cy}" rx="${s}" ry="${s * 0.92}" fill="${c}"/>`
    + `<ellipse cx="${cx - s * 0.55}" cy="${cy + s * 0.18}" rx="${s * 0.62}" ry="${s * 0.58}" fill="${c}"/>`
    + `<ellipse cx="${cx + s * 0.58}" cy="${cy + s * 0.2}" rx="${s * 0.58}" ry="${s * 0.54}" fill="${c}"/>`
    + `<path d="M${cx - s} ${cy - s * 0.1} a${s} ${s} 0 0 1 ${s * 1.1} ${-s * 0.78}" stroke="${rim}" stroke-width="3.2" stroke-opacity=".55" fill="none" stroke-linecap="round"/>`
    + `</g>`;
}

/* ---------- 天际线 ---------- */
function scenery(opt) {
  const trees = `
  <g>
    ${bush(72, 336, 40, '#A8436E', '#FFC2DE')}
    ${bush(126, 348, 26, '#93385F', '#FFC2DE')}
    ${bush(690, 342, 36, '#A8436E', '#FFC2DE')}
    ${bush(642, 352, 23, '#93385F', '#FFC2DE')}
    <rect x="68" y="352" width="9" height="34" rx="4.5" fill="#7E2E52" opacity=".85"/>
    <rect x="686" y="358" width="8" height="30" rx="4" fill="#7E2E52" opacity=".85"/>
  </g>`;

  const bulb = (x, y, c) => `<circle cx="${x}" cy="${y}" r="7" fill="${c}"/><circle cx="${x}" cy="${y}" r="7" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="1.6"/>`;
  const lamps = `<g>
    <path d="M0 268 Q120 316 250 278 T500 282 T750 270" stroke="#B9547E" stroke-width="2.4" fill="none" opacity=".7"/>
    ${bulb(46, 286, '#FFE08A')}${bulb(112, 302, '#FF7FA8')}${bulb(178, 302, '#6FE8CC')}${bulb(242, 282, '#FFE08A')}
    ${bulb(432, 288, '#FF7FA8')}${bulb(500, 282, '#FFE08A')}${bulb(568, 284, '#6FE8CC')}${bulb(638, 274, '#FF7FA8')}${bulb(706, 276, '#FFE08A')}
  </g>`;

  const candy = `<g opacity=".9">
    <circle cx="196" cy="372" r="8" fill="#FFE08A"/><circle cx="228" cy="382" r="5" fill="#6FE8CC"/>
    <circle cx="300" cy="366" r="6" fill="#FF7FA8"/><circle cx="470" cy="374" r="7" fill="#FFE08A"/>
    <circle cx="540" cy="384" r="5" fill="#A868FF"/><circle cx="600" cy="368" r="6" fill="#6FE8CC"/>
    <circle cx="256" cy="392" r="4" fill="#FFFFFF"/><circle cx="352" cy="386" r="5" fill="#FFC94A"/>
    <circle cx="420" cy="392" r="4" fill="#6FE8CC"/><circle cx="508" cy="390" r="4.5" fill="#FF7FA8"/>
    <circle cx="660" cy="384" r="5" fill="#FFE08A"/><circle cx="96" cy="388" r="4.5" fill="#FFFFFF"/>
  </g>`;

  return `<div class="scenery">
  <svg width="750" height="400" viewBox="0 0 750 400" fill="none" style="width:750px;height:400px">
    <path d="M0 178 Q110 128 232 172 T470 160 T750 178 L750 400 L0 400Z" fill="#FFC6E0" opacity=".80"/>
    <path d="M0 178 Q110 128 232 172 T470 160 T750 178" stroke="#FFFFFF" stroke-width="11" stroke-opacity=".22" fill="none"/>
    <path d="M0 178 Q110 128 232 172 T470 160 T750 178" stroke="#FFFFFF" stroke-width="3" stroke-opacity=".9" fill="none"/>
    <path d="M0 232 Q140 188 288 226 T568 220 T750 232 L750 400 L0 400Z" fill="#E87AA8" opacity=".90"/>
    <path d="M0 232 Q140 188 288 226 T568 220 T750 232" stroke="#FFF2FA" stroke-width="13" stroke-opacity=".26" fill="none"/>
    <path d="M0 232 Q140 188 288 226 T568 220 T750 232" stroke="#FFFFFF" stroke-width="3.4" stroke-opacity=".92" fill="none"/>
    <path d="M0 288 Q150 258 300 282 T600 278 T750 288 L750 400 L0 400Z" fill="#B8436E" opacity=".94"/>
    <path d="M0 288 Q150 258 300 282 T600 278 T750 288" stroke="#FFE0F0" stroke-width="15" stroke-opacity=".30" fill="none"/>
    <path d="M0 288 Q150 258 300 282 T600 278 T750 288" stroke="#FFF0F8" stroke-width="3.6" stroke-opacity=".9" fill="none"/>
    <path d="M0 334 Q180 314 360 328 T750 324 L750 400 L0 400Z" fill="#FF9CC4" opacity=".95"/>
    <path d="M0 334 Q180 314 360 328 T750 324" stroke="#FFFFFF" stroke-width="16" stroke-opacity=".32" fill="none"/>
    <path d="M0 334 Q180 314 360 328 T750 324" stroke="#FFFFFF" stroke-width="3.8" stroke-opacity=".92" fill="none"/>
    ${candy}
    ${trees}
    ${opt.tent ? tent(590, 262, 96) : ''}
    <g opacity=".95">
      <rect x="146" y="326" width="5" height="62" rx="2.5" fill="#FFF4E2"/>
      <circle cx="148.5" cy="318" r="24" fill="#FF6B4A"/>
      <circle cx="148.5" cy="318" r="17" fill="none" stroke="#FFE0A8" stroke-width="4" opacity=".7"/>
      <circle cx="148.5" cy="318" r="9" fill="none" stroke="#FFE0A8" stroke-width="4" opacity=".7"/>
      <ellipse cx="141" cy="309" rx="6" ry="8" fill="#fff" opacity=".5" transform="rotate(-24 141 309)"/>
    </g>
    <g opacity=".95">
      <rect x="612" y="332" width="4.5" height="56" rx="2.2" fill="#FFF4E2"/>
      <circle cx="614" cy="324" r="21" fill="#12D6A8"/>
      <circle cx="614" cy="324" r="15" fill="none" stroke="#FFFFFF" stroke-width="3.6" opacity=".7"/>
      <circle cx="614" cy="324" r="8" fill="none" stroke="#FFFFFF" stroke-width="3.6" opacity=".7"/>
      <ellipse cx="607" cy="316" rx="5" ry="7" fill="#fff" opacity=".55" transform="rotate(-24 607 316)"/>
    </g>
  </svg>
  ${opt.ferris ? ferris() : ''}
</div>`;
}

/* ---------- 彩旗串 ---------- */
function bunting() {
  const COL = ['#FF6B4A', '#FFB020', '#12D6A8', '#4E9BFF', '#A868FF', '#FF4D8D'];
  const x0 = -30, y0 = 1168, x1 = 780, y1 = 1108;
  const sag = 40;
  let flags = '';
  const N = 17;
  for (let i = 0; i < N; i++) {
    const t = (i + 0.5) / N;
    const px = x0 + (x1 - x0) * t;
    const py = y0 + (y1 - y0) * t + Math.sin(Math.PI * t) * sag;
    const c = COL[i % COL.length];
    const w = 32, h = 46;
    const tilt = ((i % 3) - 1) * 7 + (i % 2 ? 3 : -3);
    flags += `<g transform="rotate(${tilt} ${px.toFixed(1)} ${py.toFixed(1)})">`
      + `<path d="M${(px - w / 2).toFixed(1)} ${py.toFixed(1)} L${(px + w / 2).toFixed(1)} ${py.toFixed(1)} L${px.toFixed(1)} ${(py + h).toFixed(1)} Z" fill="${c}" opacity=".94"/>`
      + `<path d="M${(px - w / 2).toFixed(1)} ${py.toFixed(1)} L${px.toFixed(1)} ${(py + h).toFixed(1)}" stroke="#fff" stroke-opacity=".45" stroke-width="1.8"/>`
      + `</g>`;
  }
  return `<svg class="bunting" width="750" height="1334" viewBox="0 0 750 1334" fill="none">`
    + `<path d="M${x0} ${y0} Q${(x0 + x1) / 2} ${(y0 + y1) / 2 + sag * 2} ${x1} ${y1}" stroke="#B9547E" stroke-opacity=".6" stroke-width="2.6" fill="none"/>`
    + flags + `</svg>`;
}

/* ---------- 风线 ---------- */
function wind() {
  return `<svg class="wind" width="750" height="1334" viewBox="0 0 750 1334" fill="none">`
    + `<path d="M-30 322 C 130 268, 250 372, 402 314 S 646 258, 790 336" stroke="#FFFFFF" stroke-opacity=".55" stroke-width="3.4" stroke-linecap="round" stroke-dasharray="34 24"/>`
    + `<path d="M-30 792 C 150 738, 268 842, 420 784 S 660 728, 800 806" stroke="#FFFFFF" stroke-opacity=".38" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="24 28"/>`
    + `</svg>`;
}

/* ---------- 漂浮糖果块 ---------- */
function floatBlocks(r, n) {
  const cls = ['c-pink', 'c-orange', 'c-green', 'c-blue', 'c-purple'];
  const spots = [
    [26, 300], [662, 250], [48, 640], [650, 560], [92, 980], [616, 940],
    [40, 1180], [670, 1140], [176, 1084], [524, 1032],
  ];
  let out = '';
  for (let i = 0; i < n && i < spots.length; i++) {
    const [x, y] = spots[i];
    const s = 40 + r() * 32;
    const c = cls[Math.floor(r() * cls.length)];
    const rot = -30 + r() * 60;
    out += `<div class="fl" style="left:${x}px;top:${y}px;width:${s.toFixed(0)}px;height:${s.toFixed(0)}px;`
      + `transform:rotate(${rot.toFixed(0)}deg);opacity:${(0.5 + r() * 0.34).toFixed(2)};filter:blur(${r() > 0.5 ? 2 : 0.8}px)">`
      + `<div class="blk ${c}" style="width:${s.toFixed(0)}px;height:${s.toFixed(0)}px;border-radius:${(s * 0.28).toFixed(0)}px"></div></div>`;
  }
  return out;
}

/* ---------- 前景景深：大块虚化糖果 ---------- */
function foreground() {
  const items = [
    [-70, 1160, 200, 'c-pink', -18],
    [660, 96, 176, 'c-blue', 14],
    [-56, 742, 150, 'c-orange', 8],
  ];
  return items.map(([x, y, s, c, rot]) =>
    `<div class="fg" style="left:${x}px;top:${y}px;width:${s}px;height:${s}px;transform:rotate(${rot}deg);`
    + `filter:blur(11px);opacity:.55"><div class="blk ${c}" style="width:${s}px;height:${s}px;border-radius:${(s * 0.3).toFixed(0)}px"></div></div>`
  ).join('');
}

const PRESET = {
  home: { conf: 46, sp: 14, bk: 6, clouds: 5, balloons: 4, blocks: 8, ferris: false, tent: true, avoid: [[100, 176, 650, 356]] },
  map: { conf: 30, sp: 9, bk: 4, clouds: 4, balloons: 2, blocks: 5, ferris: true, tent: true, avoid: [[26, 110, 724, 430]] },
  daily: { conf: 30, sp: 9, bk: 4, clouds: 4, balloons: 3, blocks: 5, ferris: false, tent: true, avoid: [[26, 110, 724, 430]] },
  game: { conf: 24, sp: 9, bk: 3, clouds: 3, balloons: 0, blocks: 5, ferris: false, tent: false, avoid: [[70, 210, 680, 1160]] },
  modal: { conf: 26, sp: 9, bk: 4, clouds: 4, balloons: 2, blocks: 6, ferris: true, tent: true, avoid: [[50, 190, 700, 1170]] },
};

const CLOUDS = [
  [190, -104, 300, 0.46, -1],
  [-130, 132, 240, 0.52, -2],
  [530, 258, 290, 0.48, 3],
  [-80, 512, 190, 0.36, 1],
  [576, 690, 220, 0.26, -2],
];

const BALLOONS = [
  [80, 462, 68, '#FF7FA8', '#C92B5E', -8],
  [568, 382, 62, '#5BC8F5', '#1E7FC4', 7],
  [118, 748, 56, '#FFC94A', '#C97C0C', 5],
  [600, 792, 52, '#B98BFF', '#6A3FE0', -6],
];

function makeBg(variant) {
  const v = PRESET[variant] ? variant : 'home';
  const P = PRESET[v];
  const r = rnd(hash(v));
  const parts = ['<div class="bg">', '<div class="sky"></div>', '<div class="sun-disk"></div>'];

  parts.push(`<div class="beams">`
    + [0, 1, 2, 3].map((i) => `<i style="transform:rotate(${(-16 + i * 13).toFixed(0)}deg);opacity:${(0.9 - i * 0.16).toFixed(2)}"></i>`).join('')
    + `</div>`);

  for (let i = 0; i < P.clouds && i < CLOUDS.length; i++) {
    const c = CLOUDS[i];
    parts.push(cloudVol(c[0], c[1], c[2], c[3], c[4]));
  }

  parts.push(bokeh(r, P.bk));
  parts.push(scenery({ ferris: P.ferris, tent: P.tent }));

  for (let i = 0; i < P.balloons && i < BALLOONS.length; i++) {
    const b = BALLOONS[i];
    parts.push(balloon(b[0], b[1], b[2], b[3], b[4], b[5]));
  }

  parts.push(floatBlocks(r, P.blocks));
  if (v !== 'game') parts.push(bunting());
  parts.push(wind());
  parts.push('<div class="wash"></div>');
  if (P.fg) parts.push(foreground());
  parts.push(confetti(r, P.conf, P.avoid));
  parts.push(sparkles(r, P.sp, P.avoid));
  parts.push('<div class="vig"></div>');
  parts.push('</div>');
  return parts.join('');
}

module.exports = { makeBg };
