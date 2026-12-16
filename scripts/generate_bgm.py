#!/usr/bin/env python3
"""云深不知剑 · 原创 BGM 生成器

纯 numpy 合成 8 首循环配乐（标题 / 探索 / 城镇 / 静修 / 战斗 / 首领 / 结局 / 陨落），
再通过 ffmpeg 编码为 mp3 输出到 public/assets/audio/。
所有旋律、和声与音色均在脚本内手写合成，不含任何采样或第三方素材。

用法:
    python3 scripts/generate_bgm.py
    python3 scripts/generate_bgm.py --only bgm_title
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import wave

import numpy as np

SR = 32000
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "public", "assets", "audio")
MINOR_PENT = (0, 3, 5, 7, 10)


# --------------------------------------------------------------------------- #
# 基础工具
# --------------------------------------------------------------------------- #
def freq(midi_note: float) -> float:
    return 440.0 * (2.0 ** ((midi_note - 69.0) / 12.0))


def _t(dur: float) -> np.ndarray:
    return np.arange(int(max(1, dur * SR)), dtype=np.float64) / SR


def _edges(sig: np.ndarray, ms: float = 6.0) -> np.ndarray:
    n = min(int(SR * ms / 1000.0), len(sig) // 2)
    if n > 0:
        ramp = np.linspace(0.0, 1.0, n)
        sig[:n] *= ramp
        sig[-n:] *= ramp[::-1]
    return sig


def add(buf: np.ndarray, start_s: float, sig: np.ndarray) -> None:
    i = int(round(start_s * SR))
    if i >= len(buf):
        return
    n = min(len(sig), len(buf) - i)
    buf[i : i + n] += sig[:n]


# --------------------------------------------------------------------------- #
# 乐器
# --------------------------------------------------------------------------- #
def pluck(note, dur, amp=0.32, decay=4.0, bright=1.0, seed=0):
    """古筝 / 琵琶质感的拨弦：多谐波 + 快速起音 + 指数衰减。"""
    f = freq(note)
    t = _t(dur)
    rng = np.random.default_rng(seed)
    sig = np.zeros_like(t)
    for h in range(1, 7):
        a = (1.0 / (h ** 1.35)) * (bright ** (h - 1))
        detune = 1.0 + 0.0006 * h * h
        sig += a * np.sin(2.0 * np.pi * f * h * detune * t + 0.45 * h + rng.uniform(-0.4, 0.4))
    sig += rng.standard_normal(len(t)) * np.exp(-t * 90.0) * 0.035
    env = np.exp(-decay * t) * np.minimum(1.0, t / 0.006)
    return _edges(amp * env * sig, 4.0)


def bell(note, dur, amp=0.22, decay=1.6, bright=1.0):
    """编钟 / 风铃：非谐波泛音，长衰减。"""
    f = freq(note)
    t = _t(dur)
    sig = (
        1.0 * np.sin(2.0 * np.pi * f * t)
        + 0.34 * np.sin(2.0 * np.pi * f * 2.0 * t) * np.exp(-t * decay * 0.8)
        + 0.20 * np.sin(2.0 * np.pi * f * 2.76 * t) * np.exp(-t * decay * 1.4)
        + 0.10 * bright * np.sin(2.0 * np.pi * f * 4.07 * t) * np.exp(-t * decay * 2.2)
    )
    env = np.minimum(1.0, t / 0.004) * np.exp(-decay * t)
    return _edges(amp * env * sig, 8.0)


def pad(note, dur, amp=0.05, attack=0.5, release=0.8):
    """慢起慢落的弦乐 / 合成铺底。"""
    f = freq(note)
    t = _t(dur)
    env = np.minimum(1.0, t / max(attack, 1e-3))
    env = env * np.clip((dur - t) / max(release, 1e-3), 0.0, 1.0)
    sig = (
        np.sin(2.0 * np.pi * f * t)
        + 0.45 * np.sin(2.0 * np.pi * f * 1.0016 * t + 0.7)
        + 0.18 * np.sin(2.0 * np.pi * f * 2.0 * t + 0.3)
        + 0.07 * np.sin(2.0 * np.pi * f * 3.0 * t + 0.1)
    )
    return amp * env * sig


def bass(note, dur, amp=0.35, kind="sine", decay=2.6):
    f = freq(note)
    t = _t(dur)
    if kind == "saw":
        sig = sum(np.sin(2.0 * np.pi * f * h * t + 0.2 * h) / h for h in range(1, 7))
    elif kind == "square":
        sig = sum(np.sin(2.0 * np.pi * f * h * t) / h for h in range(1, 9, 2))
    else:
        sig = np.sin(2.0 * np.pi * f * t) + 0.22 * np.sin(2.0 * np.pi * 2.0 * f * t)
    env = np.minimum(1.0, t / 0.006) * np.exp(-decay * t)
    env = env * np.clip((dur - t) / 0.02, 0.0, 1.0)
    return _edges(amp * env * sig, 4.0)


def stab(notes, dur, amp=0.06, decay=10.0):
    t = _t(dur)
    sig = np.zeros_like(t)
    for m in notes:
        f = freq(m)
        for h in range(1, 6):
            sig += np.sin(2.0 * np.pi * f * h * t + 0.3 * h) / h
    sig = sig / max(1, len(notes))
    env = np.minimum(1.0, t / 0.004) * np.exp(-decay * t)
    env = env * np.clip((dur - t) / 0.02, 0.0, 1.0)
    return amp * env * sig


# --------------------------------------------------------------------------- #
# 打击乐
# --------------------------------------------------------------------------- #
def kick(amp=0.6, **_kw):
    t = _t(0.22)
    f = 46.0 + 110.0 * np.exp(-t * 26.0)
    phase = 2.0 * np.pi * np.cumsum(f) / SR
    rng = np.random.default_rng(101)
    sig = np.sin(phase) * np.exp(-t * 17.0) + 0.25 * rng.standard_normal(len(t)) * np.exp(-t * 90.0)
    return _edges(amp * sig, 3.0)


def snare(amp=0.4, **_kw):
    t = _t(0.19)
    rng = np.random.default_rng(202)
    noise = rng.standard_normal(len(t))
    noise = np.diff(noise, prepend=0.0)
    sig = 0.7 * noise * np.exp(-t * 26.0) + 0.35 * np.sin(2.0 * np.pi * 185.0 * t) * np.exp(-t * 34.0)
    return _edges(amp * sig, 3.0)


def hat(amp=0.12, **_kw):
    t = _t(0.055)
    rng = np.random.default_rng(303)
    noise = rng.standard_normal(len(t))
    noise = np.diff(noise, prepend=0.0)
    return _edges(amp * noise * np.exp(-t * 95.0), 2.0)


def shaker(amp=0.14, **_kw):
    t = _t(0.085)
    rng = np.random.default_rng(404)
    noise = rng.standard_normal(len(t))
    noise = np.diff(noise, prepend=0.0)
    env = np.minimum(1.0, t / 0.01) * np.exp(-t * 36.0)
    return _edges(amp * noise * env, 3.0)


def wood(amp=0.2, **_kw):
    t = _t(0.11)
    rng = np.random.default_rng(505)
    sig = (
        np.sin(2.0 * np.pi * 1040.0 * t) * np.exp(-t * 70.0)
        + 0.5 * np.sin(2.0 * np.pi * 1560.0 * t) * np.exp(-t * 95.0)
        + 0.15 * rng.standard_normal(len(t)) * np.exp(-t * 160.0)
    )
    return _edges(amp * sig, 2.0)


def crash(amp=0.22, **_kw):
    t = _t(1.4)
    rng = np.random.default_rng(606)
    noise = rng.standard_normal(len(t))
    noise = np.diff(noise, prepend=0.0)
    env = np.minimum(1.0, t / 0.005) * np.exp(-t * 3.4)
    return _edges(amp * noise * env, 10.0)


def tom(amp=0.3, pitch=95.0, **_kw):
    t = _t(0.28)
    f = pitch * 0.55 + pitch * 0.65 * np.exp(-t * 12.0)
    phase = 2.0 * np.pi * np.cumsum(f) / SR
    sig = np.sin(phase) * np.exp(-t * 13.0)
    return _edges(amp * sig, 3.0)


DRUM_FNS = {
    "kick": kick,
    "snare": snare,
    "hat": hat,
    "shaker": shaker,
    "wood": wood,
    "crash": crash,
    "tom": tom,
}


# --------------------------------------------------------------------------- #
# 编曲辅助
# --------------------------------------------------------------------------- #
def voicing(root: int, kind: str) -> list[int]:
    """围绕低音根音的五音和弦排列（根、五、八、三、五）。"""
    third = {"major": 4, "minor": 3, "sus2": 2, "dom": 4}[kind]
    return [root, root + 7, root + 12, root + 12 + third, root + 19]


def scale_ladder(root: int, scale: tuple[int, ...], count: int) -> list[int]:
    return [root + 12 * (i // len(scale)) + scale[i % len(scale)] for i in range(count)]


def with_echo(sig: np.ndarray, delay_s: float, gains=(0.24, 0.14, 0.08)) -> np.ndarray:
    out = sig.copy()
    for i, g in enumerate(gains, start=1):
        k = int(round(delay_s * i * SR))
        if 0 < k < len(sig):
            out[k:] += g * sig[:-k]
    return out


class Track:
    def __init__(self, key: str, bpm: float, bars: int, seed: int = 1):
        self.key = key
        self.bpm = bpm
        self.bars = bars
        self.beat = 60.0 / bpm
        self.total_beats = bars * 4
        self.n = int(round(self.total_beats * self.beat * SR))
        self.mel = np.zeros(self.n)
        self.aux = np.zeros(self.n)
        self.pad = np.zeros(self.n)
        self.bass = np.zeros(self.n)
        self.drum = np.zeros(self.n)
        self._seed = seed
        self._count = 0

    def _next_seed(self) -> int:
        self._count += 1
        return self._seed * 100003 + self._count

    def note(self, beat, midi_note, beats, amp=0.30, decay=4.2, bright=1.0):
        add(self.mel, beat * self.beat, pluck(midi_note, beats * self.beat, amp, decay, bright, self._next_seed()))

    def bell(self, beat, midi_note, beats, amp=0.22, decay=1.6, bright=1.0):
        add(self.aux, beat * self.beat, bell(midi_note, beats * self.beat, amp, decay, bright))

    def pad_chord(self, beat, notes, beats, amp=0.05, attack=0.5, release=0.8):
        for m in notes:
            add(self.pad, beat * self.beat, pad(m, beats * self.beat, amp, attack, release))

    def bass_note(self, beat, midi_note, beats, amp=0.35, kind="sine", decay=2.6):
        add(self.bass, beat * self.beat, bass(midi_note, beats * self.beat, amp, kind, decay))

    def stab(self, beat, notes, beats, amp=0.06, decay=10.0):
        add(self.aux, beat * self.beat, stab(notes, beats * self.beat, amp, decay))

    def hit(self, beat, name, amp=0.5, **kw):
        add(self.drum, beat * self.beat, DRUM_FNS[name](amp, **kw))

    def render(self) -> np.ndarray:
        mix = (
            1.0 * with_echo(self.mel, self.beat * 0.75)
            + 0.9 * with_echo(self.aux, self.beat * 1.0)
            + 0.75 * self.pad
            + 0.95 * self.bass
            + 0.72 * self.drum
        )
        mix = np.tanh(mix * 1.15)
        peak = float(np.max(np.abs(mix))) or 1.0
        mix = mix * (0.9 / peak)
        return _edges(mix, 12.0)


# --------------------------------------------------------------------------- #
# 标题曲：云深不知处（D 宫五声，72 BPM，12 小节）
# --------------------------------------------------------------------------- #
def build_title() -> Track:
    tr = Track("bgm_title", 72, 12, seed=11)
    melody = [
        # A 段（1-4 小节）
        (0, 69, 0.75), (0.75, 74, 0.75), (1.5, 76, 1.0), (2.5, 74, 0.5), (3.0, 71, 0.75), (3.75, 69, 0.75),
        (4, 66, 0.75), (4.75, 69, 0.75), (5.5, 71, 1.0), (6.5, 69, 0.5), (7.0, 66, 1.0),
        (8, 64, 0.75), (8.75, 66, 0.75), (9.5, 69, 1.0), (10.5, 71, 0.5), (11.0, 74, 0.75), (11.75, 71, 0.75),
        (12, 69, 1.5), (13.5, 66, 0.5), (14.0, 64, 0.75), (14.75, 62, 1.25),
        # B 段（5-8 小节）
        (16, 69, 0.75), (16.75, 74, 0.75), (17.5, 78, 1.0), (18.5, 76, 0.5), (19.0, 74, 0.75), (19.75, 71, 0.75),
        (20, 74, 0.75), (20.75, 71, 0.75), (21.5, 69, 1.0), (22.5, 66, 0.5), (23.0, 69, 1.0),
        (24, 64, 0.75), (24.75, 66, 0.75), (25.5, 69, 1.0), (26.5, 71, 0.5), (27.0, 74, 0.75), (27.75, 71, 0.75),
        (28, 69, 1.0), (29.0, 74, 0.5), (29.5, 71, 0.75), (30.25, 69, 1.0), (31.25, 66, 0.5), (31.75, 64, 0.25),
        # C 段（9-12 小节）
        (32, 71, 0.75), (32.75, 74, 0.75), (33.5, 76, 1.0), (34.5, 74, 0.5), (35.0, 71, 0.75), (35.75, 69, 0.75),
        (36, 69, 0.75), (36.75, 66, 0.75), (37.5, 64, 1.0), (38.5, 62, 0.5), (39.0, 64, 0.75), (39.75, 66, 0.75),
        (40, 64, 0.75), (40.75, 66, 0.75), (41.5, 69, 1.0), (42.5, 71, 0.5), (43.0, 74, 0.75), (43.75, 71, 0.75),
        (44, 69, 1.0), (45.0, 66, 0.5), (45.5, 64, 0.75), (46.25, 62, 1.75),
    ]
    for beat, note, beats in melody:
        tr.note(beat, note, beats, amp=0.30, decay=3.6, bright=1.15)

    roots = [50, 50, 47, 45, 50, 50, 43, 45, 47, 43, 45, 50]
    kinds = ["major", "major", "minor", "sus2", "major", "major", "major", "sus2", "minor", "major", "sus2", "major"]
    for bar in range(12):
        b = bar * 4
        r, k = roots[bar], kinds[bar]
        tr.pad_chord(b, voicing(r, k), 4.0, amp=0.042, attack=0.55, release=0.7)
        tr.bass_note(b, r, 1.6, amp=0.38, kind="sine", decay=1.9)
        tr.bass_note(b + 2.0, r, 0.9, amp=0.30, kind="sine", decay=2.6)
        tr.bass_note(b + 3.0, r + 7, 0.8, amp=0.24, kind="sine", decay=3.0)
        tr.hit(b, "kick", 0.20)
        tr.hit(b + 2, "kick", 0.14)
        for off in (0.5, 1.5, 2.5, 3.5):
            tr.hit(b + off, "shaker", 0.085)
        tr.hit(b + 1, "wood", 0.085)
        tr.hit(b + 3, "wood", 0.065)

    for beat, note, amp in ((0, 74, 0.11), (16, 74, 0.10), (32, 69, 0.11)):
        tr.bell(beat, note, 2.4, amp=amp, decay=1.2)
    return tr


# --------------------------------------------------------------------------- #
# 探索曲：山间行（A 羽五声，92 BPM，16 小节）
# --------------------------------------------------------------------------- #
def build_overworld() -> Track:
    tr = Track("bgm_overworld", 92, 16, seed=22)
    phrase = [
        (0, 69, 0.5), (0.5, 72, 0.5), (1, 74, 0.75), (1.75, 72, 0.25), (2, 69, 0.5), (2.5, 67, 0.5), (3, 64, 0.75), (3.75, 67, 0.25),
        (4, 69, 0.5), (4.5, 72, 0.5), (5, 74, 0.5), (5.5, 76, 0.75), (6.25, 74, 0.25), (6.5, 72, 0.5), (7, 69, 1.0),
        (8, 72, 0.5), (8.5, 76, 0.5), (9, 79, 0.75), (9.75, 76, 0.25), (10, 74, 0.5), (10.5, 72, 0.5), (11, 69, 0.75), (11.75, 72, 0.25),
        (12, 74, 0.5), (12.5, 72, 0.5), (13, 69, 0.75), (13.75, 67, 0.25), (14, 64, 0.75), (14.75, 67, 0.25), (15, 69, 1.0),
        (16, 69, 0.5), (16.5, 72, 0.5), (17, 74, 0.75), (17.75, 76, 0.25), (18, 79, 0.5), (18.5, 76, 0.5), (19, 74, 0.75), (19.75, 72, 0.25),
        (20, 69, 0.5), (20.5, 67, 0.5), (21, 64, 0.75), (21.75, 67, 0.25), (22, 69, 0.5), (22.5, 72, 0.5), (23, 74, 1.0),
        (24, 76, 0.5), (24.5, 74, 0.5), (25, 72, 0.75), (25.75, 74, 0.25), (26, 76, 0.5), (26.5, 79, 0.5), (27, 81, 0.75), (27.75, 79, 0.25),
        (28, 76, 0.5), (28.5, 74, 0.5), (29, 72, 0.75), (29.75, 69, 0.25), (30, 67, 0.75), (30.75, 69, 0.25), (31, 69, 1.0),
    ]
    for cycle in range(2):
        off = 32 * cycle
        for beat, note, beats in phrase:
            tr.note(beat + off, note, beats, amp=0.27, decay=4.4, bright=0.95)

    tr.bell(16, 81, 2.0, amp=0.07, decay=1.0)
    tr.bell(48, 81, 2.0, amp=0.07, decay=1.0)

    roots = [45, 45, 48, 43, 45, 45, 41, 43, 45, 45, 48, 43, 41, 43, 45, 45]
    kinds = ["minor", "minor", "major", "major", "minor", "minor", "major", "major", "minor", "minor", "major", "major", "major", "major", "minor", "minor"]
    for bar in range(16):
        b = bar * 4
        r, k = roots[bar], kinds[bar]
        tr.pad_chord(b, voicing(r, k), 4.0, amp=0.034, attack=0.5, release=0.7)
        tr.bass_note(b, r, 1.4, amp=0.40, kind="sine", decay=2.2)
        tr.bass_note(b + 2.0, r, 0.9, amp=0.33, kind="sine", decay=2.8)
        tr.bass_note(b + 3.0, r + 7, 0.8, amp=0.27, kind="sine", decay=3.0)
        tr.hit(b, "kick", 0.22)
        tr.hit(b + 2, "kick", 0.15)
        for off in (0.5, 1.5, 2.5, 3.5):
            tr.hit(b + off, "shaker", 0.095)
        tr.hit(b + 1, "wood", 0.08)
        tr.hit(b + 3, "wood", 0.07)
    return tr


# --------------------------------------------------------------------------- #
# 城镇曲：云来集市（G 宫五声，108 BPM，16 小节）
# --------------------------------------------------------------------------- #
def build_town() -> Track:
    tr = Track("bgm_town", 108, 16, seed=33)
    phrase = [
        (0, 71, 0.5), (0.5, 74, 0.5), (1, 76, 0.75), (1.75, 74, 0.25), (2, 71, 0.5), (2.5, 69, 0.5), (3, 67, 0.75), (3.75, 69, 0.25),
        (4, 71, 0.5), (4.5, 74, 0.5), (5, 76, 0.5), (5.5, 79, 0.75), (6.25, 76, 0.25), (6.5, 74, 0.5), (7, 71, 1.0),
        (8, 76, 0.5), (8.5, 74, 0.5), (9, 71, 0.75), (9.75, 69, 0.25), (10, 67, 0.5), (10.5, 69, 0.5), (11, 71, 0.75), (11.75, 74, 0.25),
        (12, 76, 0.5), (12.5, 74, 0.5), (13, 71, 0.75), (13.75, 69, 0.25), (14, 67, 0.75), (14.75, 69, 0.25), (15, 67, 1.0),
        (16, 74, 0.5), (16.5, 76, 0.5), (17, 79, 0.75), (17.75, 76, 0.25), (18, 74, 0.5), (18.5, 71, 0.5), (19, 69, 0.5), (19.5, 71, 0.5), (19.75, 74, 0.25),
        (20, 76, 0.5), (20.5, 74, 0.5), (21, 71, 0.75), (21.75, 69, 0.25), (22, 71, 0.5), (22.5, 74, 0.5), (23, 76, 1.0),
        (24, 69, 0.5), (24.5, 71, 0.5), (25, 74, 0.75), (25.75, 76, 0.25), (26, 79, 0.5), (26.5, 76, 0.5), (27, 74, 0.75), (27.75, 71, 0.25),
        (28, 69, 0.5), (28.5, 71, 0.5), (29, 74, 0.75), (29.75, 71, 0.25), (30, 67, 0.75), (30.75, 69, 0.25), (31, 67, 1.0),
    ]
    for cycle in range(2):
        off = 32 * cycle
        for beat, note, beats in phrase:
            tr.note(beat + off, note, beats, amp=0.27, decay=4.6, bright=1.1)

    roots = [43, 43, 40, 48, 43, 43, 50, 50, 43, 43, 40, 48, 43, 50, 43, 43]
    kinds = ["major", "major", "minor", "major", "major", "major", "major", "major", "major", "major", "minor", "major", "major", "major", "major", "major"]
    for bar in range(16):
        b = bar * 4
        r, k = roots[bar], kinds[bar]
        tr.pad_chord(b, voicing(r, k), 4.0, amp=0.032, attack=0.35, release=0.6)
        tr.bass_note(b, r, 0.6, amp=0.30, kind="saw", decay=4.6)
        tr.bass_note(b + 1.0, r + 7, 0.5, amp=0.22, kind="saw", decay=5.2)
        tr.bass_note(b + 2.0, r, 0.6, amp=0.28, kind="saw", decay=4.8)
        tr.bass_note(b + 3.0, r + 7, 0.5, amp=0.22, kind="saw", decay=5.2)
        tr.bass_note(b + 3.5, r + 12, 0.4, amp=0.20, kind="saw", decay=5.6)
        tr.hit(b, "kick", 0.23)
        tr.hit(b + 2, "kick", 0.17)
        tr.hit(b + 1, "wood", 0.11)
        tr.hit(b + 3, "wood", 0.10)
        for off in (0.5, 1.5, 2.5, 3.5):
            tr.hit(b + off, "shaker", 0.085)
        for off in (0.25, 0.75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75):
            tr.hit(b + off, "hat", 0.045)

    for bar in (0, 8):
        tr.bell(bar * 4, 79, 2.0, amp=0.09, decay=1.0)
    return tr


# --------------------------------------------------------------------------- #
# 静修曲：静心（A 羽五声，60 BPM，8 小节）
# --------------------------------------------------------------------------- #
def build_meditation() -> Track:
    tr = Track("bgm_meditation", 60, 8, seed=44)
    roots = [45, 45, 48, 43, 45, 45, 41, 45]
    kinds = ["minor", "minor", "major", "major", "minor", "minor", "major", "minor"]
    for bar in range(8):
        b = bar * 4
        r, k = roots[bar], kinds[bar]
        tr.pad_chord(b, voicing(r, k), 4.4, amp=0.048, attack=1.3, release=1.5)
        tr.bass_note(b, r, 3.9, amp=0.22, kind="sine", decay=0.35)
        if bar in (0, 4):
            tr.hit(b, "tom", 0.14, pitch=68.0)

    bells = [
        (0, 69, 2.0), (2, 72, 2.0), (4, 76, 3.0), (7.5, 74, 1.5), (9, 72, 2.0),
        (11.5, 69, 2.5), (14, 76, 2.0), (16, 79, 3.0), (19.5, 76, 1.5), (21, 74, 3.0),
        (24, 72, 2.0), (26.5, 69, 2.0), (28, 67, 3.0), (31, 69, 1.0),
    ]
    for beat, note, beats in bells:
        tr.bell(beat, note, beats, amp=0.24, decay=1.05)

    # 很轻的拨弦点题
    for beat, note in ((0, 57), (16, 57), (8, 52), (24, 57)):
        tr.note(beat, note, 2.0, amp=0.16, decay=2.6, bright=0.8)
    return tr


# --------------------------------------------------------------------------- #
# 战斗曲：剑出鞘（A 羽五声，148 BPM，16 小节）
# --------------------------------------------------------------------------- #
def build_battle() -> Track:
    tr = Track("bgm_battle", 148, 16, seed=55)
    ladder = scale_ladder(69, MINOR_PENT, 8)
    pat_a = [0, 2, 3, 2, 0, 2, 3, 4, 3, 2, 0, 2, 3, 4, 3, 2]
    pat_b = [4, 3, 2, 3, 4, 3, 2, 0, 2, 3, 4, 5, 4, 3, 2, 0]
    pat_c = [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1]
    pat_d = [5, 4, 3, 2, 3, 2, 1, 0, 2, 3, 4, 3, 2, 1, 0, 0]
    arrangement = [pat_a, pat_b, pat_a, pat_c, pat_a, pat_b, pat_a, pat_c, pat_a, pat_b, pat_a, pat_c, pat_a, pat_b, pat_d, pat_c]
    for bar, pat in enumerate(arrangement):
        for j, idx in enumerate(pat):
            tr.note(bar * 4 + j * 0.25, ladder[idx], 0.22, amp=0.21, decay=7.0, bright=1.3)

    roots = [45, 45, 41, 43, 45, 45, 41, 43, 45, 45, 41, 43, 45, 43, 41, 45]
    kinds = ["minor", "minor", "major", "major", "minor", "minor", "major", "major", "minor", "minor", "major", "major", "minor", "major", "major", "minor"]
    bass_offsets = [0, 0, 12, 0, 0, 7, 12, 7]
    for bar in range(16):
        b = bar * 4
        r, k = roots[bar], kinds[bar]
        tr.pad_chord(b, voicing(r, k), 4.0, amp=0.030, attack=0.12, release=0.25)
        for j, off_ in enumerate(bass_offsets):
            tr.bass_note(b + j * 0.5, r + off_, 0.42, amp=0.235, kind="saw", decay=5.2)
        # 鼓
        for pos, amp in ((0, 0.42), (1.5, 0.34), (2.0, 0.40), (2.5, 0.30)):
            tr.hit(b + pos, "kick", amp)
        tr.hit(b + 1, "snare", 0.34)
        tr.hit(b + 3, "snare", 0.36)
        for j in range(16):
            tr.hit(b + j * 0.25, "hat", 0.075 if j % 2 == 0 else 0.05)
        if bar in (0, 8):
            tr.hit(b, "crash", 0.20)
        if bar in (7, 15):
            for pos, pitch in ((3.0, 115.0), (3.25, 100.0), (3.5, 86.0), (3.75, 72.0)):
                tr.hit(b + pos, "tom", 0.30, pitch=pitch)
        if bar % 2 == 0:
            tr.stab(b, voicing(r, k)[1:4], 0.32, amp=0.055, decay=11.0)
    return tr


# --------------------------------------------------------------------------- #
# 首领曲：心魔（D 羽五声，168 BPM，16 小节）
# --------------------------------------------------------------------------- #
def build_boss() -> Track:
    tr = Track("bgm_boss", 168, 16, seed=66)
    ladder = scale_ladder(74, MINOR_PENT, 8)
    pat_a = [0, 2, 3, 2, 0, 2, 3, 4, 3, 2, 0, 2, 3, 4, 3, 2]
    pat_b = [4, 3, 2, 3, 4, 3, 2, 0, 2, 3, 4, 5, 4, 3, 2, 0]
    pat_c = [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1]
    pat_d = [5, 4, 3, 2, 3, 2, 1, 2, 3, 4, 3, 2, 1, 0, 1, 0]
    arrangement = [pat_a, pat_b, pat_a, pat_d, pat_a, pat_b, pat_a, pat_c, pat_a, pat_b, pat_a, pat_d, pat_a, pat_b, pat_d, pat_c]
    for bar, pat in enumerate(arrangement):
        for j, idx in enumerate(pat):
            tr.note(bar * 4 + j * 0.25, ladder[idx], 0.22, amp=0.17, decay=7.8, bright=1.35)

    roots = [50, 50, 46, 45, 50, 50, 48, 45, 50, 50, 46, 45, 50, 48, 46, 45]
    kinds = ["minor", "minor", "major", "major", "minor", "minor", "major", "major", "minor", "minor", "major", "major", "minor", "major", "major", "major"]
    gallop = [(0, 0), (0.5, 0), (0.75, 0), (1, 0), (1.5, 0), (1.75, 0), (2, 0), (2.5, 0), (2.75, 0), (3, 7), (3.5, 7), (3.75, 12)]
    for bar in range(16):
        b = bar * 4
        r, k = roots[bar], kinds[bar]
        tr.pad_chord(b, voicing(r, k), 4.0, amp=0.028, attack=0.10, release=0.2)
        for pos, off_ in gallop:
            tr.bass_note(b + pos, r + off_, 0.26, amp=0.245, kind="saw", decay=7.0)
        for pos, amp in ((0, 0.46), (0.75, 0.32), (1.5, 0.34), (2.0, 0.44), (2.75, 0.32), (3.5, 0.34)):
            tr.hit(b + pos, "kick", amp)
        tr.hit(b + 1, "snare", 0.38)
        tr.hit(b + 3, "snare", 0.40)
        for j in range(16):
            tr.hit(b + j * 0.25, "hat", 0.08 if j % 2 == 0 else 0.055)
        if bar in (0, 8):
            tr.hit(b, "crash", 0.24)
        if bar in (7, 15):
            for pos, pitch in ((2.75, 125.0), (3.0, 110.0), (3.25, 96.0), (3.5, 84.0), (3.75, 70.0)):
                tr.hit(b + pos, "tom", 0.33, pitch=pitch)
        # 铜管重音
        if bar % 2 == 0:
            tr.stab(b, voicing(r, k), 0.42, amp=0.05, decay=9.0)
            tr.stab(b + 2.0, voicing(r, k)[1:], 0.30, amp=0.04, decay=11.0)
    return tr


# --------------------------------------------------------------------------- #
# 结局曲：剑心通明（C 宫五声，70 BPM，12 小节）
# --------------------------------------------------------------------------- #
def build_ending() -> Track:
    tr = Track("bgm_ending", 70, 12, seed=77)
    melody = [
        (0, 76, 0.75), (0.75, 79, 0.75), (1.5, 81, 1.0), (2.5, 79, 0.5), (3.0, 76, 1.0),
        (4, 74, 0.75), (4.75, 76, 0.75), (5.5, 79, 1.0), (6.5, 76, 0.5), (7.0, 74, 1.0),
        (8, 72, 0.75), (8.75, 74, 0.75), (9.5, 76, 1.0), (10.5, 79, 0.5), (11.0, 81, 0.75), (11.75, 79, 0.25),
        (12, 76, 1.0), (13.0, 74, 0.5), (13.5, 72, 0.75), (14.25, 69, 1.25), (15.5, 72, 0.5),
        (16, 79, 0.75), (16.75, 81, 0.75), (17.5, 84, 1.0), (18.5, 81, 0.5), (19.0, 79, 1.0),
        (20, 76, 0.75), (20.75, 79, 0.75), (21.5, 81, 1.0), (22.5, 79, 0.5), (23.0, 76, 1.0),
        (24, 74, 0.75), (24.75, 76, 0.75), (25.5, 79, 1.0), (26.5, 76, 0.5), (27.0, 74, 1.0),
        (28, 72, 1.0), (29.0, 76, 0.5), (29.5, 79, 0.75), (30.25, 84, 1.0), (31.25, 81, 0.75),
        (32, 84, 0.75), (32.75, 81, 0.75), (33.5, 76, 1.0), (34.5, 79, 0.5), (35.0, 76, 0.75), (35.75, 74, 0.75),
        (36, 72, 0.75), (36.75, 74, 0.75), (37.5, 76, 1.0), (38.5, 72, 0.5), (39.0, 69, 0.75), (39.75, 72, 0.75),
        (40, 72, 0.75), (40.75, 76, 0.75), (41.5, 79, 1.0), (42.5, 81, 0.5), (43.0, 84, 0.75), (43.75, 81, 0.75),
        (44, 79, 1.0), (45.0, 76, 0.5), (45.5, 72, 0.75), (46.25, 72, 1.75),
    ]
    for beat, note, beats in melody:
        tr.note(beat, note, beats, amp=0.28, decay=3.0, bright=0.95)

    roots = [48, 43, 45, 41, 48, 43, 41, 48, 45, 41, 48, 48]
    kinds = ["major", "sus2", "minor", "major", "major", "sus2", "major", "major", "minor", "major", "major", "major"]
    for bar in range(12):
        b = bar * 4
        r, k = roots[bar], kinds[bar]
        tr.pad_chord(b, voicing(r, k), 4.2, amp=0.045, attack=0.7, release=0.9)
        tr.bass_note(b, r, 2.0, amp=0.31, kind="sine", decay=1.2)
        tr.bass_note(b + 2.5, r + 7, 1.4, amp=0.20, kind="sine", decay=2.0)
        if bar in (0, 4, 8):
            tr.hit(b, "tom", 0.13, pitch=70.0)

    for beat, note, amp in ((0, 84, 0.12), (16, 84, 0.12), (32, 84, 0.11), (44, 84, 0.10)):
        tr.bell(beat, note, 2.6, amp=amp, decay=1.0)
    for beat, note, amp in ((2, 91, 0.06), (18, 91, 0.06), (34, 91, 0.055)):
        tr.bell(beat, note, 2.2, amp=amp, decay=1.4)
    return tr


# --------------------------------------------------------------------------- #
# 陨落曲：归尘（A 羽五声，56 BPM，8 小节）
# --------------------------------------------------------------------------- #
def build_sorrow() -> Track:
    tr = Track("bgm_sorrow", 56, 8, seed=88)
    roots = [45, 45, 41, 41, 48, 43, 45, 45]
    kinds = ["minor", "minor", "major", "major", "major", "major", "minor", "minor"]
    for bar in range(8):
        b = bar * 4
        r, k = roots[bar], kinds[bar]
        tr.pad_chord(b, voicing(r, k), 4.4, amp=0.046, attack=1.4, release=1.6)
        tr.bass_note(b, r, 3.9, amp=0.19, kind="sine", decay=0.35)
        if bar in (0, 4):
            tr.hit(b, "tom", 0.13, pitch=65.0)

    bells = [
        (0, 69, 2.0), (2, 72, 2.0), (4, 69, 1.5), (5.5, 67, 2.5), (8, 72, 2.0), (10, 76, 2.0),
        (12, 74, 2.0), (14, 72, 2.0), (16, 69, 2.0), (18, 67, 2.0), (20, 64, 2.0), (22, 67, 2.0),
        (24, 69, 3.0), (27, 72, 1.5), (28.5, 69, 3.0),
    ]
    for beat, note, beats in bells:
        tr.bell(beat, note, beats, amp=0.23, decay=0.95)
    for beat, note in ((0, 57), (16, 57)):
        tr.note(beat, note, 2.5, amp=0.16, decay=2.2, bright=0.75)
    return tr


TRACK_BUILDERS = {
    "bgm_title": build_title,
    "bgm_overworld": build_overworld,
    "bgm_town": build_town,
    "bgm_meditation": build_meditation,
    "bgm_battle": build_battle,
    "bgm_boss": build_boss,
    "bgm_ending": build_ending,
    "bgm_sorrow": build_sorrow,
}


def encode(mix: np.ndarray, key: str, out_dir: str, keep_wav: bool = False) -> str:
    os.makedirs(out_dir, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        wav_path = os.path.join(tmp, key + ".wav")
        pcm = (np.clip(mix, -1.0, 1.0) * 32767.0).astype(np.int16)
        with wave.open(wav_path, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(SR)
            w.writeframes(pcm.tobytes())
        mp3_path = os.path.join(out_dir, key + ".mp3")
        subprocess.run(
            [
                "ffmpeg", "-y", "-loglevel", "error", "-i", wav_path,
                "-c:a", "libmp3lame", "-b:a", "96k", "-ar", "44100", mp3_path,
            ],
            check=True,
        )
        if keep_wav:
            shutil.copyfile(wav_path, os.path.join(out_dir, key + ".wav"))
        return mp3_path


def main() -> int:
    parser = argparse.ArgumentParser(description="云深不知剑 · 原创 BGM 生成器")
    parser.add_argument("--only", default=None, help="只生成一首，例如 bgm_title")
    parser.add_argument("--out", default=OUT_DIR, help="输出目录")
    parser.add_argument("--keep-wav", action="store_true", help="同时保留 wav 中间文件")
    args = parser.parse_args()

    if shutil.which("ffmpeg") is None:
        print("未找到 ffmpeg，无法编码 mp3。请先安装 ffmpeg。", file=sys.stderr)
        return 1

    keys = list(TRACK_BUILDERS) if args.only is None else [args.only]
    for key in keys:
        if key not in TRACK_BUILDERS:
            print(f"未知曲目: {key}", file=sys.stderr)
            return 2
        tr = TRACK_BUILDERS[key]()
        mix = tr.render()
        path = encode(mix, key, args.out, keep_wav=args.keep_wav)
        size_kb = os.path.getsize(path) / 1024.0
        print(f"{key}: {len(mix) / SR:6.2f}s -> {os.path.relpath(path, ROOT)} ({size_kb:.0f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
