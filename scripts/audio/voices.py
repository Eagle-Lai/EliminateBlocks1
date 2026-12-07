"""Mono instruments shared by the score and the board cues. All times are seconds."""
import numpy as np

RATE = 32000
TAU = 2 * np.pi


def clock(seconds):
    return np.arange(round(seconds * RATE)) / RATE


def hz(midi):
    return 440 * 2 ** ((midi - 69) / 12)


def envelope(t, attack, release):
    # Raised-cosine edges also silence partial oscillations at note-off.
    up = np.minimum(1, t / attack)
    down = np.minimum(1, (t[-1] - t) / release)
    return np.sin(0.5 * np.pi * np.minimum(up, down)) ** 2


def note(midi, duration, voice):
    t = clock(duration)
    p = TAU * hz(midi) * t
    if voice == "bass":
        wave = np.sin(p + 0.95 * np.exp(-15*t) * np.sin(p)) + 0.29 * np.sin(2*p)
        return wave * np.exp(-2.6*t) * envelope(t, .004, .040)
    if voice == "keys":
        wave = np.sin(p + 0.85 * np.exp(-10*t) * np.sin(2*p))
        return (wave + 0.18*np.sin(2.003*p)) * np.exp(-4.0*t) * envelope(t, .008, .065)
    if voice == "reed":
        vibrato = 0.10 * (1-np.exp(-5*t)) * np.sin(TAU*5.6*t)
        wave = np.sin(p+vibrato) + 0.25*np.sin(2*p) + 0.21*np.sin(3*p+3*vibrato)
        return wave * np.exp(-2.6*t) * envelope(t, .019, .052)
    if voice == "pad":
        wave = 0.60*np.sin(p) + 0.28*np.sin(1.002*p) + 0.12*np.sin(2*p)
        return wave * envelope(t, .090, .130)
    if voice == "glass":
        wave = np.sin(p + 0.95*np.exp(-18*t)*np.sin(2.5*p)) + 0.18*np.sin(3.01*p)*np.exp(-12*t)
        return wave * np.exp(-6*t) * envelope(t, .003, .060)
    if voice == "mallet":
        wave = np.sin(p) + 0.48*np.sin(3.96*p)*np.exp(-35*t)
        return wave * np.exp(-8*t) * envelope(t, .002, .035)
    raise ValueError(voice)


def air(rng, duration, band):
    t = clock(duration)
    raw = rng.normal(0, 1, len(t))
    if band == "sand":
        return np.convolve(raw, [.3, .22, 0, -.22, -.3], mode="same")
    if band == "brush":
        return np.convolve(raw, np.hanning(13) / 4, mode="same")
    raise ValueError(band)


def bend(start_hz, end_hz, duration, decay=1.4):
    t = clock(duration)
    phase = TAU * np.cumsum(np.geomspace(start_hz, end_hz, len(t))) / RATE
    return np.sin(phase) * np.exp(-decay*t/duration) * envelope(t, .002, .022)


def drum(kind, rng):
    if kind == "kick":
        t = clock(.205)
        phase = TAU * (55*t + 115*.029*(1-np.exp(-t/.029)))
        return (np.sin(phase) + .23*np.sin(2*phase)*np.exp(-18*t)) * np.exp(-19*t) * envelope(t, .002, .034)
    if kind == "rim":
        return .75*bend(710, 465, .046, 3) + .30*bend(1140, 884, .046, 4)
    if kind == "clap":
        t = clock(.125)
        bursts = sum(np.exp(-np.maximum(0, t-delay)*145) * (t >= delay) for delay in (0, .010, .023))
        return air(rng, .125, "sand") * (.58*bursts + .32*np.exp(-30*t)) * envelope(t, .002, .023)
    if kind in ("hat", "open"):
        duration = .052 if kind == "hat" else .145
        t = clock(duration)
        return air(rng, duration, "sand") * np.exp(-3.6*t/duration) * envelope(t, .004, .020)
    raise ValueError(kind)


def layer(*events):
    """Mix (start in seconds, voice) pairs, preserving each voice's release."""
    parts = [(round(start * RATE), sound) for start, sound in events]
    out = np.zeros(max(start + len(sound) for start, sound in parts))
    for start, sound in parts:
        out[start:start+len(sound)] += sound
    return out


def pcm(signal):
    return np.rint(np.clip(signal, -1, 1) * 32767).astype("<i2").tobytes()
