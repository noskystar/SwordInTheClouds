import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  AudioSystem,
  BGM_TRACKS,
  bgmAudioPath,
  selectMapBgm,
  selectBattleBgm,
} from '../src/systems/audio-system';
import { SettingsSystem } from '../src/systems/settings-system';

function createBgm() {
  const bgm = {
    isPlaying: false,
    play: vi.fn(),
    stop: vi.fn(),
    destroy: vi.fn(),
    setVolume: vi.fn(),
  };
  bgm.play.mockImplementation(() => {
    bgm.isPlaying = true;
  });
  bgm.stop.mockImplementation(() => {
    bgm.isPlaying = false;
  });
  return bgm;
}

function createAudioContext() {
  const osc = {
    type: '',
    frequency: { setValueAtTime: vi.fn() },
    connect: vi.fn(),
    disconnect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    onended: undefined as (() => void) | undefined,
  };
  const gain = {
    gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  const ctx = {
    currentTime: 2,
    destination: {},
    createOscillator: vi.fn(() => osc),
    createGain: vi.fn(() => gain),
  };
  return { ctx, osc, gain };
}

interface SceneOptions {
  available?: (key: string) => boolean;
  addThrows?: boolean;
  withContext?: boolean;
}

function createScene(options: SceneOptions = {}) {
  const bgms: ReturnType<typeof createBgm>[] = [];
  const add = vi.fn((_key: string) => {
    if (options.addThrows) throw new Error('sound manager unavailable');
    const bgm = createBgm();
    bgms.push(bgm);
    return bgm;
  });
  const exists = vi.fn((key: string) =>
    options.available
      ? options.available(key)
      : (BGM_TRACKS as readonly string[]).includes(key)
  );
  const audioCtx = options.withContext ? createAudioContext() : undefined;
  const sound: Record<string, unknown> = { add };
  if (audioCtx) {
    sound.context = audioCtx.ctx;
  }
  const scene = {
    cache: { audio: { exists } },
    sound,
  };
  return {
    scene: scene as unknown as ConstructorParameters<typeof AudioSystem>[0],
    add,
    exists,
    bgms,
    audioCtx,
  };
}

describe('AudioSystem', () => {
  let storage: Record<string, string> = {};

  beforeEach(() => {
    storage = {};
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage[key] ?? null,
      setItem: (key: string, value: string) => {
        storage[key] = value;
      },
      removeItem: (key: string) => {
        delete storage[key];
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // ---------- Track catalogue / selectors ----------

  it('BGM_TRACKS 应包含 8 首唯一曲目且路径指向 assets/audio', () => {
    expect(BGM_TRACKS).toHaveLength(8);
    expect(new Set(BGM_TRACKS).size).toBe(8);
    for (const key of BGM_TRACKS) {
      expect(bgmAudioPath(key)).toBe(`assets/audio/${key}.mp3`);
    }
  });

  it('selectMapBgm 应按地图选择主题，未知地图回退探索主题', () => {
    expect(selectMapBgm('yunlai_town')).toBe('bgm_town');
    expect(selectMapBgm('meditation_room')).toBe('bgm_meditation');
    expect(selectMapBgm('alchemy_hall')).toBe('bgm_meditation');
    expect(selectMapBgm('library')).toBe('bgm_meditation');
    expect(selectMapBgm('sword_tomb')).toBe('bgm_sorrow');
    expect(selectMapBgm('seal_chamber')).toBe('bgm_sorrow');
    expect(selectMapBgm('gate')).toBe('bgm_overworld');
    expect(selectMapBgm('no_such_map')).toBe('bgm_overworld');
  });

  it('selectBattleBgm 应区分普通战斗与 Boss 战', () => {
    expect(selectBattleBgm('ch1_woods')).toBe('bgm_battle');
    expect(selectBattleBgm('ch1_boss_xiaohan_clone')).toBe('bgm_boss');
    expect(selectBattleBgm('ch1_woods', ['xiaohan_sword_clone'])).toBe('bgm_boss');
    expect(selectBattleBgm('ch1_woods', ['some_boss_enemy'])).toBe('bgm_boss');
    expect(selectBattleBgm('ch1_woods', ['wolf', 'bandit'])).toBe('bgm_battle');
  });

  // ---------- BGM lifecycle ----------

  it('缺少音频资源时应静默跳过而不抛错', () => {
    const { scene, add } = createScene({ available: () => false });
    const audio = new AudioSystem(scene, new SettingsSystem());
    expect(() => audio.playBGM('bgm_title')).not.toThrow();
    expect(add).not.toHaveBeenCalled();
    expect(audio.getCurrentBgmKey()).toBeUndefined();
  });

  it('playBGM 应循环播放、按 音乐×主音量 设置音量并记录当前曲目', () => {
    const { scene, add, bgms } = createScene();
    const settings = new SettingsSystem();
    const audio = new AudioSystem(scene, settings);

    audio.playBGM('bgm_title');

    expect(add).toHaveBeenCalledWith('bgm_title', { loop: true });
    expect(bgms).toHaveLength(1);
    expect(bgms[0].play).toHaveBeenCalledTimes(1);
    expect(bgms[0].setVolume).toHaveBeenCalledWith(0.7 * 0.8);
    expect(audio.getCurrentBgmKey()).toBe('bgm_title');
  });

  it('同一曲目仍在播放时重复 playBGM 不应重启', () => {
    const { scene, add, bgms } = createScene();
    const audio = new AudioSystem(scene, new SettingsSystem());

    audio.playBGM('bgm_overworld');
    audio.playBGM('bgm_overworld');

    expect(add).toHaveBeenCalledTimes(1);
    expect(bgms[0].play).toHaveBeenCalledTimes(1);
    expect(bgms[0].stop).not.toHaveBeenCalled();
  });

  it('切换到不同曲目应停止并销毁旧曲目', () => {
    const { scene, bgms } = createScene();
    const audio = new AudioSystem(scene, new SettingsSystem());

    audio.playBGM('bgm_overworld');
    audio.playBGM('bgm_battle');

    expect(bgms[0].stop).toHaveBeenCalledTimes(1);
    expect(bgms[0].destroy).toHaveBeenCalledTimes(1);
    expect(bgms[1].play).toHaveBeenCalledTimes(1);
    expect(audio.getCurrentBgmKey()).toBe('bgm_battle');
  });

  it('当前曲目已停止时，再次播放同曲目应重新创建', () => {
    const { scene, add, bgms } = createScene();
    const audio = new AudioSystem(scene, new SettingsSystem());

    audio.playBGM('bgm_title');
    bgms[0].isPlaying = false;
    audio.playBGM('bgm_title');

    expect(add).toHaveBeenCalledTimes(2);
    expect(audio.getCurrentBgmKey()).toBe('bgm_title');
  });

  it('stopBGM 应停止音乐并清空当前曲目', () => {
    const { scene, bgms } = createScene();
    const audio = new AudioSystem(scene, new SettingsSystem());

    audio.playBGM('bgm_town');
    audio.stopBGM();

    expect(bgms[0].stop).toHaveBeenCalledTimes(1);
    expect(bgms[0].destroy).toHaveBeenCalledTimes(1);
    expect(audio.getCurrentBgmKey()).toBeUndefined();
    expect(() => audio.stopBGM()).not.toThrow();
  });

  it('声音管理器异常时 playBGM 不应崩溃且不记录曲目', () => {
    const { scene } = createScene({ addThrows: true });
    const audio = new AudioSystem(scene, new SettingsSystem());

    expect(() => audio.playBGM('bgm_battle')).not.toThrow();
    expect(audio.getCurrentBgmKey()).toBeUndefined();
  });

  // ---------- Volume sync ----------

  it('修改 musicVolume / masterVolume 时当前 BGM 音量应实时更新', () => {
    const { scene, bgms } = createScene();
    const settings = new SettingsSystem();
    const audio = new AudioSystem(scene, settings);

    audio.playBGM('bgm_overworld');
    bgms[0].setVolume.mockClear();

    settings.set('musicVolume', 0.5);
    expect(bgms[0].setVolume).toHaveBeenLastCalledWith(0.5 * 0.8);

    settings.set('masterVolume', 0.25);
    expect(bgms[0].setVolume).toHaveBeenLastCalledWith(0.5 * 0.25);
  });

  it('reset() 恢复默认音量时当前 BGM 音量应同步', () => {
    const { scene, bgms } = createScene();
    const settings = new SettingsSystem();
    settings.set('masterVolume', 0.1);
    const audio = new AudioSystem(scene, settings);

    audio.playBGM('bgm_meditation');
    bgms[0].setVolume.mockClear();

    settings.reset();
    expect(bgms[0].setVolume).toHaveBeenLastCalledWith(0.7 * 0.8);
  });

  it('destroy 应停止 BGM 并移除设置监听', () => {
    const { scene, bgms } = createScene();
    const settings = new SettingsSystem();
    const audio = new AudioSystem(scene, settings);

    audio.playBGM('bgm_title');
    audio.destroy();

    expect(bgms[0].stop).toHaveBeenCalledTimes(1);
    expect(bgms[0].destroy).toHaveBeenCalledTimes(1);
    expect(audio.getCurrentBgmKey()).toBeUndefined();

    bgms[0].setVolume.mockClear();
    settings.set('musicVolume', 0.1);
    expect(bgms[0].setVolume).not.toHaveBeenCalled();
  });

  // ---------- SFX ----------

  it('playSFX 应生成对应频率与音量的方波音调', () => {
    const { scene, audioCtx } = createScene({ withContext: true });
    const audio = new AudioSystem(scene, new SettingsSystem());

    audio.playSFX('ui_click');

    const { ctx, osc, gain } = audioCtx!;
    expect(ctx.createOscillator).toHaveBeenCalledTimes(1);
    expect(osc.type).toBe('square');
    expect(osc.frequency.setValueAtTime).toHaveBeenCalledWith(880, 2);
    expect(gain.gain.setValueAtTime).toHaveBeenCalledWith(0.8 * 1 * 0.05, 2);
    expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.001, 2 + 0.15);
    expect(osc.start).toHaveBeenCalledTimes(1);
    expect(osc.stop).toHaveBeenCalledWith(2 + 0.15);
    expect(osc.connect).toHaveBeenCalledWith(gain);
    expect(gain.connect).toHaveBeenCalledWith(ctx.destination);
  });

  it('SFX 音量随 master×sfx 变化，静音时不发声', () => {
    const { scene, audioCtx } = createScene({ withContext: true });
    const audio = new AudioSystem(scene, new SettingsSystem());
    const { ctx, gain } = audioCtx!;

    const settings = new SettingsSystem();
    const audio2 = new AudioSystem(scene, settings);
    settings.set('sfxVolume', 0.5);
    settings.set('masterVolume', 0.5);
    audio2.playSFX('heal', 200);
    expect(gain.gain.setValueAtTime).toHaveBeenLastCalledWith(0.25 * 0.05, 2);
    expect(audioCtx!.osc.stop).toHaveBeenLastCalledWith(2 + 0.2);

    settings.set('sfxVolume', 0);
    ctx.createOscillator.mockClear();
    audio2.playSFX('heal');
    expect(ctx.createOscillator).not.toHaveBeenCalled();

    // 默认音量的 AudioSystem 仍可发声音
    ctx.createOscillator.mockClear();
    audio.playSFX('heal');
    expect(ctx.createOscillator).toHaveBeenCalledTimes(1);
  });

  it('未登记的 SFX 使用默认 440Hz，时长为 0 时不发声', () => {
    const { scene, audioCtx } = createScene({ withContext: true });
    const audio = new AudioSystem(scene, new SettingsSystem());
    const { ctx, osc } = audioCtx!;

    audio.playSFX('unknown_sfx');
    expect(osc.frequency.setValueAtTime).toHaveBeenCalledWith(440, 2);

    ctx.createOscillator.mockClear();
    audio.playSFX('attack', 0);
    expect(ctx.createOscillator).not.toHaveBeenCalled();
  });

  it('没有 WebAudio context 时 playSFX 应安全跳过', () => {
    const { scene } = createScene();
    const audio = new AudioSystem(scene, new SettingsSystem());
    expect(() => audio.playSFX('attack')).not.toThrow();
  });
});
