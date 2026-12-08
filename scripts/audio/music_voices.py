"""Acoustic instruments for the courtyard score. All synthesis runs at export time."""
import numpy as np

from voices import RATE, TAU, air, clock, envelope, hz


def play_note(voice, pitch, held, velocity):
    release = {"nylon": .20, "piano": .25, "vibes": .38, "bass": .13, "flute": .115}[voice]
    t = clock(held + release)
    phase = TAU * hz(pitch) * t
    if voice == "nylon":
        # Position of the pluck shapes partials. Higher modes lose energy first.
        wave = np.zeros_like(t)
        pluck = .19 + .055 * (pitch % 5) / 4
        for h in range(1, 13):
            strength = np.sin(np.pi * pluck * h) / (h ** 1.48)
            wave += strength * np.cos(h * phase) * np.exp(-(1.9 + .57 * h) * t)
        wave += .075 * np.sin(TAU * 196 * t) * np.exp(-32 * t)
        attack = .004
    elif voice == "piano":
        # Slight stretch and slow beating of two strings under a soft hammer attack.
        wave = np.zeros_like(t)
        for h, level in enumerate((1, .52, .26, .11, .074, .03), 1):
            angle = phase * h * np.sqrt(1 + .00008 * h * h)
            wave += level * (np.sin(angle) + .38 * np.sin(angle * 1.0009)) * np.exp(-(1.12 + h * .85) * t)
        wave *= .64
        attack = .006
    elif voice == "vibes":
        wave = (np.sin(phase) + .27 * np.sin(4 * phase) * np.exp(-12 * t)
                + .07 * np.sin(9.4 * phase) * np.exp(-30 * t))
        wave *= np.exp(-2.9 * t) * (.94 + .06 * np.cos(TAU * 4.1 * t))
        attack = .006
    elif voice == "bass":
        wave = (np.sin(phase) + .61 * np.sin(2 * phase) * np.exp(-3 * t)
                + .30 * np.sin(3 * phase) * np.exp(-7 * t) + .13 * np.sin(4 * phase))
        wave *= .76 * np.exp(-2 * t)
        attack = .011
    elif voice == "flute":
        vibrato = .17 * (1 - np.exp(-3.7 * t)) * np.sin(TAU * 4.8 * t)
        angle = phase + vibrato - .45 * (1 - np.exp(-24 * t))
        wave = .73 * (np.sin(angle) + .21 * np.sin(2 * angle) + .085 * np.sin(3 * angle))
        wave *= .86 + .14 * np.sin(np.pi * t / t[-1])
        attack = .058
    return wave * envelope(t, attack / velocity, release)


def brushes(rng):
    t = clock(.17)
    foot = np.sin(TAU * (72 * t + 48 * .024 * (1 - np.exp(-t / .024)))) * np.exp(-24 * t)
    stick_t = clock(.068)
    stick = sum(level * np.sin(TAU * freq * stick_t) for level, freq in ((.52, 630), (.28, 980), (.11, 1540)))
    stick *= np.exp(-66 * stick_t) * envelope(stick_t, .003, .018)
    shakers = []
    for duration in (.086, .108, .093):
        t_shake = clock(duration)
        noise = air(rng, duration, "sand")
        shakers.append(noise * np.exp(-24 * t_shake) * envelope(t_shake, .018, .034))
    return {"foot": foot * envelope(t, .005, .026), "stick": stick, "shaker": shakers}
