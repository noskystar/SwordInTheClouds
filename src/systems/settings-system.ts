import { EventEmitter } from '../utils/event-emitter';

export const SETTINGS_KEY = 'sword_in_the_clouds_settings';

export interface GameSettings {
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  textSpeed: number; // 0=slow, 1=normal, 2=fast
  battleSpeed: number; // 0=slow, 1=normal, 2=fast
}

export const DEFAULT_SETTINGS: GameSettings = {
  masterVolume: 0.8,
  musicVolume: 0.7,
  sfxVolume: 1.0,
  textSpeed: 1,
  battleSpeed: 1,
};

export class SettingsSystem {
  private eventEmitter = new EventEmitter();
  private settings: GameSettings;

  constructor() {
    this.settings = this.loadFromStorage();
  }

  on(event: string, callback: (data: unknown) => void): void {
    this.eventEmitter.on(event, callback);
  }

  off(event: string, callback: (data: unknown) => void): void {
    this.eventEmitter.off(event, callback);
  }

  private emit(event: string, data?: unknown): void {
    this.eventEmitter.emit(event, data);
  }

  getSettings(): GameSettings {
    return { ...this.settings };
  }

  get<K extends keyof GameSettings>(key: K): GameSettings[K] {
    return this.settings[key];
  }

  set<K extends keyof GameSettings>(key: K, value: GameSettings[K]): void {
    this.settings[key] = value;
    this.saveToStorage();
    this.emit('changed', { key, value });
    this.emit(`changed:${key as string}`, value);
  }

  reset(): void {
    this.settings = { ...DEFAULT_SETTINGS };
    this.saveToStorage();
    this.emit('changed', { settings: this.settings });
    // Mirror set(): per-key listeners (e.g. AudioSystem volume updates) must
    // also react when everything is reset to defaults.
    for (const key of Object.keys(this.settings) as (keyof GameSettings)[]) {
      this.emit(`changed:${key as string}`, this.settings[key]);
    }
  }

  private saveToStorage(): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore storage errors
    }
  }

  private loadFromStorage(): GameSettings {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        return this.sanitize(JSON.parse(raw));
      }
    } catch {
      // ignore parse errors
    }
    return { ...DEFAULT_SETTINGS };
  }

  // 反序列化容错：仅接受有限数值，音量钳制到 [0,1]，速度钳制到 [0,2]，非法值回退默认
  private sanitize(parsed: unknown): GameSettings {
    const result = { ...DEFAULT_SETTINGS };
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return result;
    }
    const raw = parsed as Record<string, unknown>;
    const clamp = (value: number, min: number, max: number): number =>
      Math.min(max, Math.max(min, value));

    for (const key of ['masterVolume', 'musicVolume', 'sfxVolume'] as const) {
      const value = raw[key];
      if (typeof value === 'number' && Number.isFinite(value)) {
        result[key] = clamp(value, 0, 1);
      }
    }
    for (const key of ['textSpeed', 'battleSpeed'] as const) {
      const value = raw[key];
      if (typeof value === 'number' && Number.isFinite(value)) {
        result[key] = clamp(value, 0, 2);
      }
    }
    return result;
  }
}
