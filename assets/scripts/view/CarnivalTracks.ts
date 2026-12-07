import type { Node, UIOpacity, UITransform, Vec3 } from 'cc';

export interface Ornament {
    node: Node;
    origin: Vec3;
    scale: Vec3;
    angle: number;
    opacity: UIOpacity | null;
    alpha: number;
}

interface TrackSpace {
    spanX: number;
    spanY: number;
    hostSize: UITransform | null;
    readonly accentStrength: number;
}

type Track = (art: Ornament, t: number, index: number, space: TrackSpace) => void;
const turn = Math.PI * 2;
const limit = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => { const v = limit(x); return v * v * (3 - 2 * v); };
const envelope = (t: number) => Math.min(1, t * 9, (1 - t) * 9);

function place(art: Ornament, x: number, y: number, sx: number, sy: number, rotation: number, alpha = 1): void {
    art.node.setPosition(art.origin.x + x, art.origin.y + y, art.origin.z);
    art.node.setScale(art.scale.x * sx, art.scale.y * sy, art.scale.z);
    art.node.angle = art.angle + rotation;
    if (art.opacity) art.opacity.opacity = Math.round(art.alpha * limit(alpha));
}

// The printed five-block logo changes from a stack to a wide arch, then lands in a ripple.
const fanX = [-263, 133, -133, 0, 263];
const fanY = [420, 465, 465, 497, 420];
function poseJelly(art: Ornament, t: number, i: number, shadow: boolean): void {
    const fan = smooth((t - 0.12) / 0.30) * (1 - smooth((t - 0.51) / 0.26));
    const leap = Math.sin(Math.PI * fan);
    const preload = 0.55 * Math.sin(Math.PI * limit(t / 0.18)) ** 2;
    const landing = smooth((t - 0.67) / 0.09) * (1 - smooth((t - 0.79) / 0.10));
    const press = preload + landing;
    const rebound = Math.sin(Math.PI * limit((t - 0.80) / 0.20)) ** 2;
    const x = (fanX[i] - art.origin.x) * fan;
    const ground = (fanY[i] - art.origin.y) * fan;
    if (shadow) {
        const airborne = Math.min(1, leap + 0.68 * rebound);
        place(art, x + 5, ground - 44, 1.05 + 0.28 * press - 0.30 * airborne,
            1 - 0.33 * airborne, 0, 0.76 + 0.22 * press - 0.46 * airborne);
        return;
    }
    const y = ground + (i < 2 ? 30 : 48) * leap - 17 * press + 34 * rebound;
    place(art, x, y, 1 + 0.40 * press - 0.13 * leap, 1 - 0.37 * press + 0.19 * leap,
        (i % 2 ? -1 : 1) * (24 * fan + 14 * leap - 9 * rebound));
}
const formation: Track = (art, t, i) => poseJelly(art, t, i, false);
const jellyShadow: Track = (art, t, i) => poseJelly(art, t, i, true);

const lettering: Track = (art, t) => {
    const accent = Math.sin(Math.PI * Math.min(1, t / 0.52));
    const settle = Math.sin(t * turn * 2) * (1 - t);
    place(art, 15 * settle, 13 * accent, 0.975 + 0.13 * accent, 1 + 0.105 * settle, 4.5 * settle);
};

const express: Track = (art, t, _, {spanX, spanY}) => {
    const bob = Math.sin(t * turn * 6);
    place(art, (t - 0.5) * spanX, spanY * Math.sin(t * turn) + 3 * bob,
        1, 1 + 0.05 * bob, 3 * Math.cos(t * turn), envelope(t));
};

const swoop: Track = (art, t, _, {spanX, spanY, accentStrength}) => {
    const a = turn * t;
    place(art, (t - 0.5) * spanX, spanY * Math.sin(a), 0.90 + 0.15 * Math.sin(Math.PI * t) + 0.12 * accentStrength,
        0.91 + 0.13 * Math.cos(a) + 0.16 * accentStrength,
        Math.atan2(turn * spanY * Math.cos(a), spanX) * 180 / Math.PI + 8 * accentStrength, envelope(t));
};

const crest: Track = (art, t, _, {spanX, spanY}) => {
    const beat = Math.sin(t * turn);
    const lift = (1 - Math.cos(t * turn)) * 0.5;
    place(art, spanX * beat, spanY * lift, 1.12 - 0.23 * lift, 0.86 + 0.36 * lift, 19 * beat);
};

const expandingRing: Track = (art, t) => {
    const r = 0.53 + 0.76 * (1 - (1 - t) ** 2);
    place(art, 0, 0, r, r, 115 * t, envelope(t) * (1 - smooth((t - 0.6) / 0.4)));
};

// The launcher reaches the burst origin at the exact phase where the blossom opens.
const ignition = 0.34;
const launch: Track = (art, t, _, {spanX, spanY}) => {
    const u = limit(t / ignition);
    const size = t < ignition ? (0.45 + 0.55 * u) * Math.min(1, u * 8) : 0;
    place(art, (u - 1) * spanX, (u - 1) * spanY, size, size,
        Math.atan2(spanY, spanX) * 180 / Math.PI - 12);
};
const blossom: Track = (art, t) => {
    const u = limit((t - ignition) / (1 - ignition));
    const r = 1.25 * smooth(u / 0.54);
    place(art, 0, -27 * u * u, r, r, 9 * u, 1 - smooth((u - 0.48) / 0.52));
};

const afterglow: Track = (art, t) => {
    const u = limit((t - 0.55) / 0.45);
    const size = 0.74 + 0.92 * smooth(u / 0.68);
    const alpha = smooth(u / 0.19) * (1 - smooth((u - 0.64) / 0.36));
    place(art, 0, -38 * u * u, size, size, 12 - 25 * u, alpha);
};

const meteor: Track = (art, t, _, {spanX, spanY}) => {
    const u = t * (0.45 + 0.55 * t);
    place(art, (u - 0.5) * spanX, (0.5 - u) * spanY, 0.65 + 0.60 * t, 1,
        -Math.atan2(spanY, spanX) * 180 / Math.PI - 12, envelope(t));
};

const meter: Track = (art, t) => {
    const wave = 0.5 + 0.5 * Math.cos(t * turn);
    place(art, 0, 0, 1, 0.26 + 1.04 * smooth(wave), 0);
};

// A row crests together, with a short left-to-right delay before the next row takes over.
export const tilePhase = (t: number, x: number, y: number) => (4 + t - x / 4200 + y / 825) % 1;
export function tileLift(t: number): number {
    if (t < 0.59) return smooth(t / 0.25) * (1 - smooth((t - 0.31) / 0.28));
    if (t < 0.88) return 0.28 * Math.sin(Math.PI * (t - 0.59) / 0.29) ** 2;
    return 0;
}
export const tileLean = (t: number, lift: number) => lift * Math.cos(turn * t + 0.35);

const cardWave: Track = (art, t, _, {spanX, spanY}) => {
    const local = tilePhase(t, art.origin.x, art.origin.y);
    const lift = tileLift(local);
    const tilt = spanX * tileLean(local, lift);
    place(art, tilt * 0.48, spanY * lift, 0.96 + 0.04 * lift, 0.96 + 0.04 * lift, tilt, lift);
};

const rail: Track = (art, t, _, {hostSize, accentStrength}) => {
    if (!hostSize) return;
    const w = hostSize.width + 28, h = hostSize.height + 28;
    const perimeter = 2 * (w + h);
    const d = t * perimeter;
    const side = d < w ? 0 : d < w + h ? 1 : d < 2 * w + h ? 2 : 3;
    const along = d - (side === 0 ? 0 : side === 1 ? w : side === 2 ? w + h : 2 * w + h);
    const length = side % 2 === 0 ? w : h;
    const x = side === 0 ? along - w / 2 : side === 2 ? w / 2 - along : (side === 1 ? w : -w) / 2;
    const y = side === 1 ? h / 2 - along : side === 3 ? along - h / 2 : (side === 0 ? h : -h) / 2;
    // The sprite is anchored at its luminous tip. A clear grows its tail behind the tip.
    const stretch = smooth(along / (190 + 100 * accentStrength))
        * smooth((length - along) / 43);
    place(art, x, y, 0.12 + (1.13 + 0.68 * accentStrength) * stretch,
        1.13 + 0.52 * accentStrength, -90 * side, 0.77 + 0.23 * accentStrength);
};

const enamelEdge: Track = (art, t, i, {hostSize, accentStrength}) => {
    if (!hostSize) return;
    const halfW = hostSize.width / 2 + 14, halfH = hostSize.height / 2 + 14;
    const horizontal = i % 2 === 0;
    const x = horizontal ? 0 : i === 1 ? halfW : -halfW;
    const y = horizontal ? (i === 0 ? halfH : -halfH) : 0;
    const length = 2 * (horizontal ? halfW : halfH);
    const light = 0.50 + 0.08 * Math.cos(turn * t) + 0.42 * accentStrength;
    place(art, x, y, length / 240, 1 + 0.53 * accentStrength, -90 * i, light);
};

const cornerPulse: Track = (art, t, i, {hostSize, accentStrength}) => {
    if (!hostSize) return;
    const x = (i === 0 || i === 3 ? -1 : 1) * (hostSize.width / 2 + 13);
    const y = (i < 2 ? 1 : -1) * (hostSize.height / 2 + 13);
    const echo = Math.abs(Math.sin((1 - accentStrength) * turn)) * Math.sqrt(accentStrength);
    const size = 0.65 + 0.20 * Math.sin(turn * t) + 1.42 * echo;
    place(art, x, y, size, size, 360 * t, 0.58 + 0.42 * accentStrength);
};

const wings: Track = (art, t, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    const beat = Math.sin(turn * t) + 0.24 * Math.sin(2 * turn * t);
    place(art, side * 7 * beat, 5 * beat, 1.03 + 0.23 * beat,
        1 + 0.30 * beat, side * (9 + 31 * beat));
};

const bow: Track = (art, t, i, {spanX, spanY}) => {
    const side = i % 2 === 0 ? -1 : 1;
    const wind = Math.sin(t * turn);
    place(art, side * spanX * wind, spanY * Math.sin(turn * t + 0.7),
        0.91 + 0.19 * wind, 0.76 + 0.39 * Math.sin(turn * t - 0.7), side * (3 + 13 * wind));
};
const spotlight: Track = (art, t, i, {spanX}) => {
    const side = i % 2 === 0 ? -1 : 1;
    place(art, 0, 0, 0.87 + 0.21 * Math.cos(turn * t), 1, side * spanX * Math.sin(turn * t));
};
const drift: Track = (art, t, _, {spanX, spanY}) => {
    place(art, spanX * Math.sin(turn * t), spanY * Math.cos(turn * t), 1, 1, 5 * Math.sin(turn * t));
};
const spindle: Track = (art, t, i, {spanX, spanY}) => {
    const direction = i % 2 === 0 ? -1 : 1;
    const wave = Math.sin(turn * t);
    place(art, direction * spanX * Math.cos(turn * t), spanY * wave,
        0.94 + 0.12 * wave, 0.94 + 0.12 * wave, direction * 360 * t);
};

export const carnivalTracks: Readonly<Partial<Record<string, Track>>> = {
    formation, jellyShadow, lettering, express, swoop, crest, expandingRing, launch, blossom, afterglow, meteor, meter,
    cardWave, rail, enamelEdge, cornerPulse, wings, bow, spotlight, drift, spindle,
};
