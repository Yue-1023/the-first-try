# Synthesize gentle music-box loops for the Christmas tree page.
# Pure numpy, no external assets, no licensing issues.
import os
import wave
import numpy as np

SR = 32000
OUT = os.path.join(os.path.dirname(__file__), "music-out")
os.makedirs(OUT, exist_ok=True)

NOTE_IDX = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}


def midi(name):
    n = name[:-1]
    octv = int(name[-1])
    return 12 * (octv + 1) + NOTE_IDX[n]


def bell(freq, dur_s, amp=1.0, decay=0.55):
    """Music-box style struck tone: inharmonic partials with fast attacks and exponential decay."""
    n = int(SR * dur_s)
    t = np.arange(n) / SR
    partials = [(1.0, 1.0, 1.0), (2.0, 0.42, 0.55), (3.0, 0.2, 0.38), (4.0, 0.11, 0.3), (5.4, 0.07, 0.22), (2.76, 0.09, 0.2)]
    out = np.zeros(n)
    for ratio, g, dscale in partials:
        f = freq * ratio
        if f > SR * 0.45:
            continue
        out += g * np.sin(2 * np.pi * f * t) * np.exp(-t / (decay * dscale))
    # tiny click transient
    na = max(1, int(SR * 0.004))
    out[:na] *= np.linspace(0, 1, na)
    return out * amp


def build(name, notes, bpm, bass=None, tempo_map_low_octave=True, bass_gain=0.26, gain=1.0, tail_pad_beats=0.0):
    """notes: list of (midi, beats). Seamless loop: tails wrap around."""
    beat_s = 60.0 / bpm
    total_beats = sum(b for _, b in notes) + tail_pad_beats
    total_s = total_beats * beat_s
    M = int(round(total_s * SR))
    mix = np.zeros((M, 2))
    rng = np.random.default_rng(7)
    pos = 0.0
    for pitch, beats in notes:
        f = 440.0 * 2 ** ((pitch - 69) / 12)
        dur_s = min(4.5, max(1.6, beats * beat_s * 2.2))
        tone = bell(f, dur_s, amp=gain)
        if beats >= 2 and tempo_map_low_octave:
            lo = bell(f / 2, dur_s * 1.3, amp=gain * 0.3, decay=0.8)
            tone = tone + np.pad(lo, (0, max(0, len(lo) - len(tone))))[: len(tone)]
        pan = rng.uniform(0.35, 0.65)
        s0 = int(pos * SR) % M
        idx = (s0 + np.arange(len(tone))) % M
        mix[idx, 0] += tone * np.sqrt(1 - pan)
        mix[idx, 1] += tone * np.sqrt(pan)
        pos += beats * beat_s
    if bass:
        bpos = 0.0
        for pitch, beats in bass:
            f = 440.0 * 2 ** ((pitch - 69) / 12)
            tone = bell(f, min(5.0, beats * beat_s * 2.6), amp=gain * bass_gain, decay=1.1)
            s0 = int(bpos * SR) % M
            idx = (s0 + np.arange(len(tone))) % M
            mix[idx, 0] += tone * 0.707
            mix[idx, 1] += tone * 0.707
            bpos += beats * beat_s
    # circular stereo reverb (feedback delays wrapped around the loop)
    rev = np.zeros_like(mix)
    for delay_ms, g, cross in [(37, 0.26, True), (61, 0.2, False), (97, 0.14, True), (149, 0.1, False), (223, 0.06, True)]:
        d = int(SR * delay_ms / 1000)
        src = mix[:, ::-1] if cross else mix
        rev += np.roll(src, d, axis=0) * g
    mix = mix + rev
    mix *= 0.7 / max(1e-9, np.max(np.abs(mix)))
    mix = np.tanh(mix * 1.15)
    mix *= 0.92 / max(1e-9, np.max(np.abs(mix)))
    pcm = np.int16(np.clip(mix, -1, 1) * 32767)
    path = os.path.join(OUT, name + ".wav")
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print(f"{name}: {total_s:.1f}s, {M/SR:.2f}s loop, {os.path.getsize(path)/1e6:.2f} MB, peak {np.max(np.abs(mix)):.2f}")


def seq(s):
    out = []
    for item in s.split():
        name, beats = item.split(":")
        out.append((midi(name), float(beats)))
    return out


W = dict

# 1) Silent Night (key C, 3/4 feel, gentle)
silent = seq(
    "G4:1 A4:1 G4:1 E4:3 G4:1 A4:1 G4:1 E4:3 D5:1 D5:1 B4:3 C5:1 C5:1 G4:3 "
    "A4:1 A4:1 C5:1 B4:1 A4:3 G4:1 A4:1 G4:1 E4:3 A4:1 A4:1 C5:1 B4:1 A4:3 G4:1 A4:1 G4:1 C5:3"
)
build("silent-night", silent, bpm=78)

# 2) Jingle Bells (key C, brisk but soft)
p1 = "E4:1 E4:1 E4:2 E4:1 E4:1 E4:2"
p2 = "E4:1 G4:1 C4:1 D4:1 E4:4"
p3 = "F4:1 F4:1 F4:1 F4:1 F4:1 E4:1 E4:1 E4:1 E4:1 D4:1 D4:1 E4:1 D4:1 G4:3"
p2b = "E4:1 G4:1 C4:1 D4:1 E4:2 G4:1 G4:1 F4:1 D4:1 C4:4"
jingle = seq(" ".join([p1, p2, p3, p1, p2b]))
build("jingle-bells", jingle, bpm=108)

# 3) Snowy Night Lullaby (original piece, 3/4 waltz in C)
bars = [
    "C4:1 E4:1 G4:1", "A4:2 G4:1", "F4:1 A4:1 C5:1", "A4:3",
    "G4:1 E4:1 G4:1", "C5:2 B4:1", "A4:1 G4:1 E4:1", "C4:2 D4:1",
    "A4:1 C5:1 A4:1", "F4:2 A4:1", "G4:1 B4:1 G4:1", "E4:2 D4:1",
    "C4:1 E4:1 G4:1", "C5:2 A4:1", "F4:1 E4:1 D4:1", "C4:3",
]
melody = seq(" ".join(bars))
bass_names = ["C3", "C3", "F3", "F3", "G3", "G3", "A3", "G3", "F2", "F2", "G2", "G2", "C3", "C3", "F2", "C3"]
bass = [(midi(b), 3) for b in bass_names]
build("snowy-night-lullaby", melody, bpm=74, bass=bass)
