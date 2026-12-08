"""Courtyard Sessions. Bars are written in eighth notes, C = C4, c = C5.
A dash holds the preceding note and a dot is an eighth rest.
"""
from dataclasses import dataclass

import numpy as np

from music_voices import play_note, brushes
from voices import RATE


# Bass note and an independently voiced upper chord, low string to high string.
CHORDS = {
    "C6": (36, (55, 60, 64, 69)), "CE": (40, (55, 60, 64, 67)),
    "C9": (36, (55, 59, 62, 64)), "F6": (41, (53, 57, 62, 65)),
    "F9": (41, (55, 57, 60, 64)), "Dm": (38, (53, 57, 60, 64)),
    "Em": (40, (55, 59, 62, 67)), "Am": (45, (55, 59, 60, 64)),
    "A7": (45, (55, 57, 61, 64)), "G6": (43, (55, 59, 62, 64)),
    "Gs": (43, (53, 57, 60, 62)), "G7": (43, (53, 59, 62, 67)),
    "Bb": (34, (53, 57, 62, 65)), "Fm6": (41, (53, 56, 60, 62)),
}
PITCH = dict(zip("CDEFGABcdefgab", (60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83), strict=True))


@dataclass(frozen=True)
class Chart:
    bpm: int
    groove: str
    lead: str
    chords: str
    melody: str


SCORES = {
    "home": Chart(98, "bossa", "nylon",
        "C6 CE F9 Gs Em A7 Dm G7 F9 Fm6 CE Am Dm G7 C6 Gs",
        ".Gce-dc-|B--G-.EG|Ac-e-dc-|A---..GA|Bde-g-e-|e--d-.cA|Fc-e-dA-|G---..EG|"
        "Ac-f--ed|c---d-c-|BG-E--GA|c--B-AEG|FAc-d-e-|d--B-G-D|EG-c--A-|G---..ED"),
    "endless": Chart(114, "samba", "piano",
        "Am Dm G6 C9 F9 Em Dm G7 Am Em F9 C6 Dm G7 Em A7",
        "A-.ce-cA|d--A-.FA|B-d-e-dB|G--E-.EG|Ac-e-g-e|d-B-G--E|FA-cd--A|B---.GAB|"
        "c--eg--a|g-ed-B-G|Ac-f--e-|g--e-cGE|F-Ad--cA|G-.Bd--f|e--d-B-G|A--E-.GE"),
    "daily": Chart(82, "picking", "piano",
        "F9 CE Dm Am Bb F9 Dm Gs F9 Em Dm Am F9 Gs CE C6",
        "..Ac--G-|E---..GE|F--A-c--|B-A---..|F--d-cA-|G---..FE|D-F-A---|G-----..|"
        "A--c-e--|d---B-G-|A--F-D--|E-----..|.GAc--A-|G--D--F-|E---..DG|C-----.."),
    "ch1_musicbox": Chart(103, "bossa", "vibes",
        "C6 Am Dm G7 CE F9 Dm Gs F9 G6 Em Am Dm G7 C6 G7",
        "EG-c--GE|A--E-.EG|FA-d--cA|B--G-.DG|EG-B-c-e|c--A-.GF|D-FA--c-|G---..CD|"
        "F-Ac-f-e|d-G--B-d|e--d-B-G|c--A--GE|F--Ac--d|B-d-G--B|c--G-E--|D---..GD"),
    "ch2_bells": Chart(94, "picking", "vibes",
        "Dm G7 CE Am Dm Em F9 Gs F9 CE Dm Am Bb F9 Gs G7",
        "D-A-d---|d-B-G-..|E-G-c---|c-A-E-..|F-A-d--e|d-B-G---|c--A-G-F|D-----..|"
        ".Ac-e--c|B--G-.EG|.FA-d--A|c--B-A--|d--c-A-F|G-A-c---|A---G-D-|G---..FE"),
    "ch3_waltz": Chart(116, "waltz", "nylon",
        "Dm Am Bb F9 Dm G7 CE A7 Dm F9 CE Am Bb G7 Dm A7",
        "D-Ad-F|E--A--|FD-Fd-|c--A--|.FAd-e|d-B-G-|E-Gc--|A---.E|"
        "F-Ad-f|e-c-A-|G-EG-c|B-A-E-|F--d-c|B-G-D-|F-Ad--|E---.A"),
    "ch4_pads": Chart(86, "picking", "flute",
        "Am Em F9 CE Dm Am F9 Gs F9 G6 Em Am Bb F9 Dm Gs",
        ".EGA--c-|B---G---|A--GE-F-|E-----..|.DFA--c-|B--A-.GE|F---A-G-|D-----..|"
        "A--c-e--|d---B-G-|G--B-d--|c---A---|.FAd--c-|A--G-.EF|D--F-A--|G----.GE"),
    "ch5_synth": Chart(110, "samba", "vibes",
        "Em Am F9 G6 CE Dm Gs G7 Am Em F9 C6 Dm G7 CE Gs",
        ".GBd--BG|A-.ce-cA|.FAc--Ac|B-d-G---|E-.GB--c|A-c-d--A|G-.Ac--A|B---..GD|"
        "e--cA-ce|d--BG-Bd|c--AF-Ac|G-E-G--E|F-A-cd-c|B--G-.DG|E-G-Bc--|A--G--D-"),
    "ch6_ensemble": Chart(106, "bossa", "flute",
        "C6 Dm Em F9 Am Dm Gs G7 F9 G6 Em A7 Dm G7 C6 Gs",
        "G-c-e--d|c-A-F--A|B-d-g--e|c---A---|E-A-c--e|f-e-d--A|G-c-d--c|B---..DG|"
        "A-c-f--e|d--B-.Gd|g--e-dB-|e--A--GA|F-A-d--c|B-d-f--d|e-c-G---|A---G---"),
    "result": Chart(80, "ballad", "piano",
        "C6 CE F9 Gs C6 Am Dm G7 F9 Fm6 CE Am Dm Gs C6 C6",
        "..G-c-e-|d---G---|A-c--A-G|D-----..|E-G-c---|B--A--..|F--A-D--|G-----..|"
        "A--c-f--|d---c---|G--E-G--|A---E---|F--A-c--|G---D---|E-G-C---|......DE"),
}


def render(chart, rng):
    bars = chart.melody.split("|")
    chords = chart.chords.split()
    width = 6 if chart.groove == "waltz" else 8
    assert len(bars) == len(chords) and all(len(bar) == width for bar in bars)
    eighth = 30 / chart.bpm
    out = np.zeros(round(len(bars) * width * eighth * RATE))
    kit = brushes(rng)

    def mix(time, sound, gain):
        # Include notes released over the bar line and early attacks before beat one.
        start = round(time * RATE) % len(out)
        first = min(len(sound), len(out) - start)
        out[start:start + first] += sound[:first] * gain
        out[:len(sound) - first] += sound[first:] * gain

    for bar, (phrase, chord_name) in enumerate(zip(bars, chords, strict=True)):
        root, chord = CHORDS[chord_name]
        start = bar * width * eighth
        lifted = 8 <= bar < 14

        def tone(at, pitch, length, voice, gain):
            velocity = rng.uniform(.90, 1.04)
            sound = play_note(voice, pitch, length * eighth, velocity)
            mix(start + at * eighth + rng.uniform(-.006, .007), sound, gain * velocity)

        def strum(at, length, gain):
            for string, pitch in enumerate(chord):
                tone(at + .032 * string, pitch, length, "nylon", gain)

        # A written melodic line, including breaths, held cadences and a pickup.
        for pos, symbol in enumerate(phrase):
            if symbol in ".-":
                continue
            end = pos + 1
            while end < width and phrase[end] == "-":
                end += 1
            tone(pos, PITCH[symbol], (end - pos) * .91, chart.lead, .31 if pos % 2 else .34)

        if chart.groove in ("bossa", "samba"):
            brisk = chart.groove == "samba"
            strum(0 if bar % 2 else 1, 1.9, .102)
            strum(3 if bar % 2 else 4, 1.4, .093)
            if brisk or lifted:
                strum(6.5 if bar % 2 else 7, .80, .072)
            tone(0, root, 2.9, "bass", .43)
            tone(4, root + (7 if root <= 41 else -5), 2.3, "bass", .33)
            if brisk and bar % 2:
                next_root = CHORDS[chords[(bar + 1) % len(chords)]][0]
                tone(7, next_root - 1, .76, "bass", .24)
            for pos in (0, 4):
                mix(start + pos * eighth, kit["foot"], .21 if brisk else .13)
            for pos in ((2, 5, 7) if brisk and bar % 2 else (2, 6)):
                mix(start + pos * eighth + .018, kit["stick"], .16 if pos == 6 else .12)
            for pos in range(8):
                mix(start + pos * eighth + .012, kit["shaker"][pos % 3],
                    (.12 if pos % 2 else .064) * rng.uniform(.8, 1.05))
        elif chart.groove == "waltz":
            tone(0, root, 3.4, "bass", .43)
            strum(2, 1.25, .12)
            strum(4, 1.45, .088)
            mix(start + 2 * eighth, kit["shaker"][0], .11)
            mix(start + 4 * eighth, kit["stick"], .13)
        else:
            tone(0, root, 4.3, "bass", .33)
            positions = (0, 3, 5) if chart.groove == "ballad" else (0, 2, 4, 5, 7)
            strings = (0, 1, 3, 2, 1) if bar % 2 == 0 else (0, 2, 3, 1, 2)
            for pos, string in zip(positions, strings):
                tone(pos, chord[string], 2.95, "nylon", .16 if pos == 0 else .13)
            if lifted and chart.groove == "picking":
                mix(start + 6 * eighth, kit["shaker"][1], .11)

        # A second player takes the low harmony in the bridge, then leaves the return open.
        if lifted and bar % 2 == 0:
            reply = "piano" if chart.lead in ("flute", "vibes") else "vibes"
            tone(width / 2, chord[1], 2.2, reply, .12)
            tone(width - 1, chord[-1], 1.8, reply, .091)

    # Early room reflections, circular so the last phrase rings into the first.
    dry = out.copy()
    for delay, gain in ((.033, .095), (.057, .063), (.089, .049), (.143, .031), (.213, .018)):
        out += gain * np.roll(dry, round(delay * RATE))
    out -= np.mean(out)
    target = .104 if chart.groove in ("ballad", "picking") else .121
    out *= min(.78 / np.max(np.abs(out)), target / np.sqrt(np.mean(out * out)))
    return out
