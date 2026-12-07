#!/usr/bin/env python3
"""Render the game's music and one-shots into their Cocos bundles."""
import argparse
from pathlib import Path
import subprocess
import tempfile
import wave
import zlib

import numpy as np

from score import SCORES, render
from voices import RATE, air, bend, clock, drum, envelope, layer, note, pcm

BUNDLES = Path(__file__).resolve().parents[2] / "assets" / "bundles"


def riff(pitches, times, length, voice):
    return layer(*[(t, note(pitch, length, voice)) for t, pitch in zip(times, pitches, strict=True)])


def puff(rng, duration, band="brush", attack=.003):
    t = clock(duration)
    return air(rng, duration, band) * np.exp(-2.6*t/duration) * envelope(t, attack, .020)


# (voice, pitches, onsets in ms, release length in ms, peak). UI, rewards and
# transitions use the same C/A pitch palette as the score, with different accents.
PHRASES = {
    "ui_click": ("mallet", (76,), (0,), 44, .34),
    "ui_back": ("keys", (72, 67), (0, 33), 69, .39),
    "ui_close": ("mallet", (67, 60), (0, 22), 54, .36),
    "ui_error": ("reed", (58, 57), (0, 66), 76, .47),
    "ui_coin": ("glass", (83, 88), (0, 40), 118, .48),
    "ui_star": ("glass", (72, 79, 84), (0, 55, 138), 190, .58),
    "ui_unlock": ("keys", (64, 67, 74, 76), (0, 43, 113, 166), 170, .54),
    "ui_toggle": ("mallet", (69, 76), (0, 28), 64, .39),
    "ui_hint": ("glass", (79, 74, 81), (0, 108, 167), 143, .43),
    "ui_countdown": ("mallet", (72, 84), (0, 14), 86, .49),
    "start": ("mallet", (60, 67, 72, 76), (0, 46, 119, 169), 135, .58),
    "over": ("keys", (72, 67, 64, 60), (0, 78, 175, 282), 226, .54),
    "levelup": ("reed", (67, 72, 76, 79), (0, 60, 107, 214), 157, .63),
    "talent_appear": ("glass", (64, 71, 76), (0, 83, 115), 170, .51),
    "talent_pick": ("keys", (69, 76, 79, 81), (0, 46, 96, 164), 178, .58),
    "talent_skip": ("mallet", (69, 64), (0, 55), 97, .42),
    "sugar_full": ("glass", (72, 76, 79, 84), (0, 47, 113, 178), 156, .61),
    "shadow_overtake": ("mallet", (67, 74, 79, 86), (0, 37, 88, 125), 132, .59),
    "daily_done": ("keys", (72, 76, 79, 74, 84), (0, 58, 116, 224, 307), 236, .66),
    "chapter_unlock": ("reed", (60, 67, 72, 76, 79), (0, 48, 141, 195, 282), 224, .65),
    "shield": ("pad", (59, 62, 67, 74), (0, 20, 46, 78), 275, .59),
}


def pop(tier):
    pitch = (72, 76, 79)[tier]
    tones = [(0, bend(430, 154, .058)), (.006, .83*note(pitch, .118, "mallet"))]
    if tier >= 1:
        tones.append((.038, .52*note(pitch+7, .107, "glass")))
    if tier == 2:
        tones.append((.080, .42*note(88, .113, "glass")))
    return layer(*tones)


def chain(third):
    pitches, times = ((72, 76, 79, 84), (0, .040, .093, .171)) if third else ((72, 76, 79), (0, .047, .115))
    return layer((0, .70*bend(320, 125, .094)),
                 (0, riff(pitches, times, .155, "glass")),
                 (times[-1], .48*note(pitches[-1]-12, .17, "keys")))


# The creation cue hints at the special block's interval. Each activation has
# its own silhouette: stripe sweep, cross double strike, bomb, rainbow run, prism echo.
SPECIALS = {"stripe": (67, 74), "cross": (72, 79), "bomb": (48, 55),
            "rainbow": (76, 84), "prism": (74, 81)}


def trigger(kind, rng):
    if kind == "stripe":
        return layer((0, bend(430, 1900, .113, .45)), (.044, .68*puff(rng, .15, "sand")),
                     (.098, .70*note(79, .143, "glass")))
    if kind == "cross":
        return layer((0, bend(210, 75, .156)), (.058, .87*bend(640, 158, .12)),
                     (.056, .55*drum("clap", rng)), (.090, .56*note(79, .15, "mallet")))
    if kind == "bomb":
        return layer((0, drum("kick", rng)), (.005, .83*puff(rng, .24)),
                     (.043, .52*bend(220, 78, .219)))
    if kind == "rainbow":
        return riff((72, 74, 76, 79, 81, 84), (0, .031, .066, .107, .158, .223), .144, "glass")
    return layer((0, riff((81, 74, 86), (0, .068, .145), .19, "glass")),
                 (.092, .37*riff((81, 74, 86), (0, .068, .145), .14, "keys")))


def crumbles(rng, pitches, times):
    return layer(*[(t, note(pitch, .066, "mallet") + .47*puff(rng, .066, "sand"))
                   for t, pitch in zip(times, pitches, strict=True)])


def sugar_burst(rng):
    return layer((0, .67*bend(385, 980, .072, .3)), (.058, .93*drum("kick", rng)),
                 (.059, .68*puff(rng, .18)), (.08, riff((60, 67, 76, 84), (0, .037, .097, .161), .17, "glass")))


# Frost rain, fog, mirror, inversion, monochrome, backflow, brittle, magnet.
MUTATIONS = (
    ("glass", (86, 81, 74), (0, .053, .136)),
    ("pad", (57, 62, 69), (0, .041, .12)),
    ("keys", (72, 79, 72), (0, .072, .144)),
    ("mallet", (81, 74, 62), (0, .087, .138)),
    ("reed", (69, 69, 69), (0, .125, .181)),
    ("glass", (62, 67, 74), (0, .103, .156)),
    ("mallet", (84, 79, 86), (0, .038, .117)),
    ("keys", (62, 73, 74), (0, .094, .155)),
)


def effects(rng):
    # Each factory returns unmastered samples. Peak budgets leave room for overlapping cues.
    cues = {key: (lambda v=v, p=p, t=t, d=d: riff(p, np.array(t)/1000, d/1000, v), peak)
            for key, (v, p, t, d, peak) in PHRASES.items()}
    cues.update({
        "ui_swipe": (lambda: puff(rng, .115, "sand", .036), .32),
        "ui_flip": (lambda: layer((0, puff(rng, .045)), (.021, .70*drum("rim", rng))), .38),
        "move": (lambda: layer((0, note(65, .043, "mallet")), (0, .38*drum("rim", rng))), .38),
        "rotate": (lambda: layer((0, bend(380, 690, .059)), (.035, .75*note(76, .064, "mallet"))), .48),
        "lock": (lambda: layer((0, bend(226, 127, .088)), (0, .60*drum("rim", rng))), .59),
        "hard_drop": (lambda: layer((0, .62*bend(1070, 310, .045)), (.031, drum("kick", rng)),
                                    (.032, .83*drum("rim", rng)), (.039, .42*note(55, .096, "bass"))), .78),
        "pop_low": (lambda: pop(0), .55), "pop_mid": (lambda: pop(1), .60),
        "pop_high": (lambda: pop(2), .64), "chain_2": (lambda: chain(False), .70),
        "chain_3": (lambda: chain(True), .74),
        "row": (lambda: layer((0, .64*bend(370, 1160, .075, .3)), (.062, drum("kick", rng)),
                              (.067, riff((67, 72, 76), (0, .019, .048), .212, "keys")),
                              (.134, .55*note(84, .132, "glass"))), .73),
        "sugar_burst": (lambda: sugar_burst(rng), .78),
        "frost_insert": (lambda: crumbles(rng, (86, 81, 76), (0, .052, .119)), .54),
        "magnet_shift": (lambda: layer((0, bend(230, 690, .096)), (.080, .73*drum("rim", rng))), .57),
        "brittle_break": (lambda: crumbles(rng, (79, 90, 76, 83), (0, .018, .043, .080)), .57),
        "fog_reveal": (lambda: layer((0, puff(rng, .212, "brush", .072)), (.062, .86*note(74, .20, "pad"))), .48),
        "stone_break": (lambda: layer((0, bend(252, 90, .141)), (0, puff(rng, .095)),
                                      (.052, .77*puff(rng, .083))), .67),
        "undo": (lambda: layer((0, bend(980, 365, .122)), (.086, .70*note(67, .106, "keys"))), .49),
    })
    for kind, pitches in SPECIALS.items():
        cues["special_spawn_"+kind] = (lambda p=pitches: riff(p, (0, .052), .15, "glass"), .53)
        cues["special_trigger_"+kind] = (lambda k=kind: trigger(k, rng), .69)
    for i, (voice, pitches, times) in enumerate(MUTATIONS, 1):
        cues[f"mutation_{i}"] = (lambda v=voice, p=pitches, t=times: riff(p, t, .213, v), .55)
    return cues


def seeded(name):
    # A single-cue export must sound identical to its full-bank counterpart.
    return np.random.default_rng(zlib.crc32(name.encode("ascii")))


def write_effect(name):
    recipe, peak = effects(seeded(name))[name]
    sound = recipe()
    rate = RATE
    # Narrow-band knocks and pitched cues need half the PCM. Keep the full rate
    # when the upper band carries audible glass partials or noise transients.
    energy = np.abs(np.fft.rfft(sound)) ** 2
    upper = np.fft.rfftfreq(len(sound), 1/RATE) >= 6800
    if energy[upper].sum() < 0.0001 * energy.sum():
        taps = np.arange(-32, 33)
        kernel = .46 * np.sinc(.46*taps) * np.hanning(len(taps))
        sound = np.convolve(sound, kernel/kernel.sum(), mode="same")[::2]
        rate //= 2
    with wave.open(str(BUNDLES / "audio-sfx" / (name+".wav")), "wb") as wav:
        wav.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        wav.writeframes(pcm(sound * (peak / np.max(np.abs(sound)))))


def write_score(name):
    bundle = {"endless": "ch1", "daily": "daily"}.get(name, name.split("_")[0] if name.startswith("ch") else "audio-bgm")
    path = BUNDLES / bundle / (name+".mp3")
    buf = render(SCORES[name], seeded(name))
    # A seekable output lets LAME store encoder delay and end padding for gapless decode.
    with tempfile.TemporaryDirectory() as tmp:
        encoded = Path(tmp) / "loop.mp3"
        subprocess.run(["ffmpeg", "-v", "error", "-f", "s16le", "-ar", str(RATE), "-ac", "1",
                        "-i", "pipe:0", "-c:a", "libmp3lame", "-ar", str(RATE), "-q:a", "6.5", str(encoded)],
                       input=pcm(buf), check=True)
        path.write_bytes(encoded.read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    bank = effects(seeded("bank"))
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--sfx", nargs="+", choices=bank, help="只导出指定音效")
    group.add_argument("--bgm", nargs="+", choices=SCORES, help="只导出指定配乐")
    args = parser.parse_args()
    if not args.bgm:
        names = args.sfx or bank
        for name in names:
            write_effect(name)
        print(f"[audio] {len(names)} SFX")
    if not args.sfx:
        names = args.bgm or SCORES
        for name in names:
            write_score(name)
        print(f"[audio] {len(names)} BGM")


if __name__ == "__main__":
    main()
