"""晴日游园. Sixteenth-note charts, with concert-pitch MIDI numbers for the hooks."""
from dataclasses import dataclass

import numpy as np

from voices import RATE, drum, note


# Bass and upper voicings are independent so the electric piano moves by small intervals.
CHORDS = {
    "C": (36, (59, 62, 64, 67)), "C6": (36, (57, 60, 64, 67)),
    "Dm": (38, (57, 60, 64, 65)), "Em": (40, (55, 59, 62, 64)),
    "F": (41, (57, 60, 64, 67)), "G": (43, (55, 59, 62, 65)),
    "Gs": (43, (55, 60, 62, 65)), "Am": (45, (55, 60, 64, 69)),
    "Bb": (34, (57, 60, 62, 65)),
}


@dataclass(frozen=True)
class Chart:
    bpm: int
    swing: float              # delay applied only to odd sixteenths, in sixteenths
    voice: str
    chords: str
    kick: tuple
    bass: tuple               # (sixteenth, semitones above bass root)
    comp: tuple               # off-beat chord accents
    hook: tuple               # call and answer, followed by a contrasting B phrase
    backbeat: str = "clap"


SCORES = {
    "home": Chart(112, .14, "reed", "C6 Am Dm G Em Am F Gs",
        (0, 7, 10), ((0, 0), (3, 12), (7, 7), (10, 0), (14, 7)), (2, 6, 11, 14),
        (((0, 67), (3, 72), (6, 76), (11, 74)), ((2, 72), (6, 69), (12, 67)),
         ((0, 76), (6, 79), (9, 76), (14, 74)), ((1, 72), (4, 69), (10, 67)))),
    "endless": Chart(126, .07, "keys", "Am F C G Am Em F Gs",
        (0, 4, 8, 12), ((0, 0), (3, 12), (6, 0), (9, 7), (12, 0), (14, 12)), (2, 7, 10, 14),
        (((2, 69), (5, 72), (8, 76), (14, 72)), ((0, 69), (6, 67), (10, 72)),
         ((0, 76), (3, 79), (7, 81), (12, 79)), ((2, 76), (8, 74), (11, 72)))),
    "daily": Chart(102, .21, "mallet", "F C Dm Am F Em Dm Gs",
        (0, 10), ((0, 0), (7, 7), (10, 12)), (3, 10),
        (((2, 72), (6, 69), (12, 67)), ((0, 64), (9, 67)),
         ((0, 69), (4, 72), (10, 76)), ((3, 74), (9, 69))), "rim"),
    "ch1_musicbox": Chart(116, .16, "mallet", "C6 F Em G C6 Am Dm G",
        (0, 6, 10), ((0, 0), (6, 7), (10, 12), (15, 7)), (2, 6, 12),
        (((0, 72), (3, 76), (7, 79), (12, 76)), ((2, 72), (6, 69), (11, 67)),
         ((1, 67), (4, 72), (8, 76), (14, 79)), ((0, 77), (6, 74), (12, 72))), "rim"),
    "ch2_bells": Chart(120, .04, "glass", "Dm G Em Am F Em Dm G",
        (0, 7, 8, 14), ((0, 0), (4, 12), (7, 7), (10, 0)), (3, 6, 11),
        (((1, 69), (4, 74), (10, 77)), ((1, 77), (4, 74), (10, 69)),
         ((0, 79), (6, 76), (9, 72)), ((0, 72), (6, 76), (9, 79)))),
    "ch3_waltz": Chart(122, .03, "mallet", "Dm Bb F C Dm Am Gs G",
        (0, 6, 12), ((0, 0), (6, 7), (12, 12)), (3, 9, 14),
        (((0, 74), (3, 69), (6, 77), (12, 76)), ((0, 74), (6, 72), (12, 69)),
         ((0, 65), (3, 69), (6, 72), (12, 77)), ((0, 76), (6, 74), (12, 67))), "rim"),
    "ch4_pads": Chart(104, .20, "keys", "Am Em F C Dm Am F Gs",
        (0, 9), ((0, 0), (7, 7), (11, 0)), (2, 10),
        (((3, 76), (8, 72)), ((1, 71), (6, 67), (13, 69)),
         ((2, 72), (7, 74), (12, 76)), ((0, 74), (9, 69))), "rim"),
    "ch5_synth": Chart(130, .02, "glass", "Em Am F G Em C Dm G",
        (0, 4, 8, 12), ((0, 0), (2, 12), (6, 7), (8, 0), (11, 12), (14, 7)), (3, 7, 10, 15),
        (((0, 71), (2, 74), (6, 79), (11, 76)), ((0, 72), (6, 76), (10, 81)),
         ((1, 79), (4, 76), (6, 74), (12, 71)), ((2, 69), (7, 74), (11, 79)))),
    "ch6_ensemble": Chart(124, .12, "reed", "Am Dm F G Am Em F G",
        (0, 6, 8, 14), ((0, 0), (5, 7), (8, 0), (11, 12), (14, 7)), (2, 6, 10, 14),
        (((0, 69), (5, 76), (8, 79), (14, 76)), ((0, 77), (6, 74), (12, 69)),
         ((0, 76), (3, 79), (6, 81), (12, 84)), ((1, 81), (5, 77), (10, 74)))),
    "result": Chart(96, .22, "keys", "C6 Em F Gs Am Em Dm Gs",
        (0, 10), ((0, 0), (9, 7)), (2, 10),
        (((2, 67), (5, 72), (10, 76)), ((0, 74), (9, 67)),
         ((0, 72), (6, 69), (12, 67)), ((2, 65), (8, 62))), "rim"),
}


def render(chart, rng):
    step = 60 / chart.bpm / 4
    bars = 16
    out = np.zeros(round(bars * 16 * step * RATE))
    kit = {name: drum(name, rng) for name in ("kick", "clap", "rim", "hat", "open")}
    changes = chart.chords.split()

    def put(position, sound, gain):
        # Carry releases and delay taps across the repeat, including pickups on the last bar.
        time = position + (chart.swing if int(position) % 2 else 0)
        start = round(time * step * RATE) % len(out)
        first = min(len(sound), len(out)-start)
        out[start:start+first] += gain * sound[:first]
        out[:len(sound)-first] += gain * sound[first:]

    for bar in range(bars):
        start = bar * 16
        root, voicing = CHORDS[changes[bar % len(changes)]]
        # A / answer / two-bar drum break and rebuild / full-band return.
        stripped = bar in (8, 9)
        full = 4 <= bar < 8 or bar >= 12
        for hit in ((0,) if stripped else chart.kick):
            put(start+hit, kit["kick"], .60 if hit % 4 == 0 else .43)
        if not stripped:
            for hit in (4, 12):
                put(start+hit+.06, kit[chart.backbeat], .35 if hit == 12 else .29)
                if chart.backbeat == "clap":
                    put(start+hit, kit["rim"], .115)
            for hit in range(2 if bar % 2 == 0 else 0, 16, 2):
                put(start+hit, kit["open" if full and hit == 14 else "hat"],
                    (.14 if hit % 4 == 2 else .084) * rng.uniform(.86, 1.06))
            if bar in (3, 7, 11, 15):
                put(start+13, kit["rim"], .14)
                put(start+15, kit["clap"], .17)
        bass = chart.bass[:1] if stripped else chart.bass
        for index, (hit, interval) in enumerate(bass):
            next_hit = bass[index+1][0] if index+1 < len(bass) else 16
            dur = min(next_hit-hit-.35, 3.8 if hit == 0 else 2.3) * step
            put(start+hit+.055, note(root+interval, dur, "bass"), .40 if hit == 0 else .31)
        if stripped or (chart.backbeat == "rim" and bar % 2 == 0):
            for pitch in voicing[1:]:
                put(start, note(pitch, step*14, "pad"), .067)
        for hit in (chart.comp[:1] if stripped else chart.comp):
            for i, pitch in enumerate(voicing):
                put(start+hit+.038*i, note(pitch, step*1.65, "keys"), .12 if i in (1, 3) else .088)

        phrase = chart.hook[(2 if 4 <= bar < 12 else 0) + bar % 2]
        for i, (hit, pitch) in enumerate(phrase):
            if stripped and i % 2:  # leave the back half of each call to the piano
                continue
            following = phrase[i+1][0] if i+1 < len(phrase) else 16
            length = min(4.5, following-hit-.18) * step
            lead = note(pitch, length, chart.voice)
            put(start+hit, lead, .25 if i == 0 else .215)
            put(start+hit+3, lead, .043)
        if full and bar % 2:
            # A soft, low answering figure in the gap before the next downbeat.
            for hit, pitch in zip((11, 14), (voicing[2], voicing[1])):
                put(start+hit, note(pitch+12, step*1.5, "mallet"), .12)

    out = np.tanh(out * 1.1)
    # Leave peak headroom and match average level between sparse and busy arrangements.
    out *= min(.70 / np.max(np.abs(out)), .15 / np.sqrt(np.mean(out*out)))
    return out
