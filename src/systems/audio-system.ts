import type { Scene } from 'phaser';
import { SettingsSystem } from './settings-system';

type BgmSound =
  | Phaser.Sound.WebAudioSound
  | Phaser.Sound.HTML5AudioSound
  | Phaser.Sound.NoAudioSound;

export class AudioSystem {
  private scene: Scene;
  private settingsSystem: SettingsSystem;
  private currentBgm?: BgmSound;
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
    this.stopBGM();

    // Tolerate missing audio assets: when the key was never loaded (or the
    // file failed to decode), silently skip instead of throwing.
    if (!this.scene.cache.audio.exists(key)) return;

    try {
      const bgm = this.scene.sound.add(key, { loop: true }) as BgmSound;
      this.currentBgm = bgm;
      this.updateVolumes();
      bgm.play();
    } catch {
      // Never let audio failures break gameplay
      this.currentBgm = undefined;
    }
  }

  stopBGM(): void {
    if (this.currentBgm) {
      this.currentBgm.stop();
      this.currentBgm.destroy();
      this.currentBgm = undefined;
    }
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
