"""Make the reel's sound effects from scratch (no samples, so no licence questions).

    python3 scripts/make-sfx.py   -> brand/sfx/whoosh.wav, brand/sfx/pop.wav
"""
import os
import wave

import numpy as np

SR = 44100
OUT = os.path.join(os.path.dirname(__file__), '..', 'brand', 'sfx')
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)


def save(name, x):
    x = x / (np.max(np.abs(x)) + 1e-9) * 0.9
    stereo = np.stack([x, x], axis=1)
    with wave.open(os.path.join(OUT, name), 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((stereo * 32767).astype('<i2').tobytes())


def whoosh(dur=0.45):
    n = int(SR * dur)
    t = np.linspace(0, 1, n)
    noise = rng.standard_normal(n)
    # Band-pass sweep: a moving one-pole low-pass minus a slower one.
    out = np.zeros(n)
    lp1 = lp2 = 0.0
    for i in range(n):
        c1 = 0.02 + 0.35 * t[i] ** 1.5      # cutoff rises
        c2 = 0.005 + 0.05 * t[i]
        lp1 += c1 * (noise[i] - lp1)
        lp2 += c2 * (noise[i] - lp2)
        out[i] = lp1 - lp2
    env = np.sin(np.pi * t) ** 1.6 * (1 - 0.35 * t)
    return out * env


def pop(dur=0.12):
    n = int(SR * dur)
    t = np.arange(n) / SR
    f = 900 * np.exp(-t * 18) + 380          # quick downward chirp
    phase = 2 * np.pi * np.cumsum(f) / SR
    env = np.exp(-t * 38) * (1 - np.exp(-t * 900))
    return np.sin(phase) * env


save('whoosh.wav', whoosh())
save('pop.wav', pop())
print('-> brand/sfx/whoosh.wav, brand/sfx/pop.wav')
