import type { Scene } from 'phaser';
import { SettingsSystem } from './settings-system';

/**
 * Original BGM tracks synthesized by scripts/generate_bgm.py and shipped in
 * public/assets/audio/. Keys match the file names (without .mp3).
 */
export const BGM_TRACKS = [
  'bgm_title',
  'bgm_overworld',
  'bgm_town',
  'bgm_meditation',
  'bgm_battle',
  'bgm_boss',
  'bgm_ending',
  'bgm_sorrow',
] as const;

export type BgmKey = (typeof BGM_TRACKS)[number];

/** Base URL (relative to the Vite `public/` root) of the BGM tracks. */
export const BGM_BASE_PATH = 'assets/audio';

export function bgmAudioPath(key: BgmKey): string {
  return `${BGM_BASE_PATH}/${key}.mp3`;
}

/** Per-map ambient BGM. Unknown maps fall back to the overworld theme. */
const MAP_BGM: Record<string, BgmKey> = {
  yunlai_town: 'bgm_town',
  baicheng: 'bgm_town',
  white_city: 'bgm_town',
  meditation_room: 'bgm_meditation',
  alchemy_hall: 'bgm_meditation',
  library: 'bgm_meditation',
  sword_tomb: 'bgm_sorrow',
  seal_chamber: 'bgm_sorrow',
  seal_grounds: 'bgm_sorrow',
  memory_space: 'bgm_sorrow',
};

export function selectMapBgm(mapId: string): BgmKey {
  return MAP_BGM[mapId] ?? 'bgm_overworld';
}

/** Enemy ids that mark a story/boss encounter even if the group id is odd. */
const BOSS_ENEMY_IDS = new Set(['xiaohan_sword_clone']);

/**
 * Pick battle music from the encounter group. Boss fights (group id contains
 * `boss`, or the group fields a known boss enemy) get the tense boss theme;
 * everything else gets the standard battle theme.
 */
export function selectBattleBgm(groupId: string, enemyIds: string[] = []): BgmKey {
  const isBoss =
    groupId.toLowerCase().includes('boss') ||
    enemyIds.some((id) => BOSS_ENEMY_IDS.has(id) || id.toLowerCase().includes('boss'));
  return isBoss ? 'bgm_boss' : 'bgm_battle';
}

type BgmSound =
  | Phaser.Sound.WebAudioSound
  | Phaser.Sound.HTML5AudioSound
  | Phaser.Sound.NoAudioSound;

export class AudioSystem {
  private scene: Scene;
  private settingsSystem: SettingsSystem;
  private currentBgm?: BgmSound;
  private currentBgmKey?: string;
  private readonly handleVolumeChange = (): void => this.updateVolumes();

  // Synth tones for placeholder SFX
  private readonly sfxTones: Record<string, number> = {
    ui_click: 880,
    ui_confirm: 1320,
    ui_cancel: 440,
    ui_open: 660,
    ui_close: 330,
    attack: 220,
    hit: 110,
    crit: 1760,
    heal: 990,
    buff: 770,
    debuff: 550,
    flee: 330,
    victory: 528,
    defeat: 165,
    skill_fire: 880,
    skill_water: 660,
    skill_wood: 770,
    skill_metal: 990,
    skill_earth: 550,
    sword_intent: 1320,
    step: 55,
  };

  constructor(scene: Scene, settingsSystem: SettingsSystem) {
    this.scene = scene;
    this.settingsSystem = settingsSystem;

    this.settingsSystem.on('changed:masterVolume', this.handleVolumeChange);
    this.settingsSystem.on('changed:musicVolume', this.handleVolumeChange);
    this.settingsSystem.on('changed:sfxVolume', this.handleVolumeChange);
  }

  playSFX(key: string, duration = 150): void {
    const sfxVol = this.settingsSystem.get('sfxVolume');
    const masterVol = this.settingsSystem.get('masterVolume');
    const volume = sfxVol * masterVol;
    if (volume <= 0 || duration <= 0) return;

    const freq = this.sfxTones[key] ?? 440;
    this.playTone(freq, duration, volume);
  }

  playBGM(key: string): void {
    // Same track already playing (e.g. re-entering the same map) → keep the
    // current instance and its playback position instead of restarting.
    if (this.currentBgm && this.currentBgmKey === key && this.currentBgm.isPlaying) {
      return;
    }

    this.stopBGM();

    // Tolerate missing audio assets: when the key was never loaded (or the
    // file failed to decode), silently skip instead of throwing.
    if (!this.scene.cache.audio.exists(key)) return;

    try {
      const bgm = this.scene.sound.add(key, { loop: true }) as BgmSound;
      this.currentBgm = bgm;
      this.currentBgmKey = key;
      this.updateVolumes();
      bgm.play();
    } catch {
      // Never let audio failures break gameplay
      this.currentBgm = undefined;
      this.currentBgmKey = undefined;
    }
  }

  stopBGM(): void {
    if (this.currentBgm) {
      try {
        this.currentBgm.stop();
        this.currentBgm.destroy();
      } catch {
        // The scene's sound manager may already have torn the sound down.
      }
      this.currentBgm = undefined;
    }
    this.currentBgmKey = undefined;
  }

  /** The BGM key currently owned by this system (undefined when silent). */
  getCurrentBgmKey(): string | undefined {
    return this.currentBgmKey;
  }

  /**
   * Release listeners registered on the settings system and stop any BGM.
   * Call this when the owning scene shuts down to avoid leaking listeners.
   */
  destroy(): void {
    this.settingsSystem.off('changed:masterVolume', this.handleVolumeChange);
    this.settingsSystem.off('changed:musicVolume', this.handleVolumeChange);
    this.settingsSystem.off('changed:sfxVolume', this.handleVolumeChange);
    this.stopBGM();
  }

  private playTone(frequency: number, duration: number, volume: number): void {
    const sound = this.scene.sound as Phaser.Sound.WebAudioSoundManager;
    if (!sound.context) return;
    try {
      const ctx = sound.context;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(frequency, ctx.currentTime);
      gain.gain.setValueAtTime(volume * 0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration / 1000);
      osc.connect(gain);
      gain.connect(ctx.destination);
      // Release the audio graph nodes once the tone has finished playing
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
      osc.start();
      osc.stop(ctx.currentTime + duration / 1000);
    } catch {
      // ignore audio context errors
    }
  }

  private updateVolumes(): void {
    const musicVol = this.settingsSystem.get('musicVolume');
    const masterVol = this.settingsSystem.get('masterVolume');
    this.currentBgm?.setVolume(musicVol * masterVol);
  }
}
