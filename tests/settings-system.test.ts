import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SettingsSystem, SETTINGS_KEY, DEFAULT_SETTINGS } from '../src/systems/settings-system';

describe('SettingsSystem', () => {
  let storage: Record<string, string> = {};

  beforeEach(() => {
    storage = {};
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage[key] ?? null,
      setItem: (key: string, value: string) => { storage[key] = value; },
      removeItem: (key: string) => { delete storage[key]; },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('应加载默认设置', () => {
    const sys = new SettingsSystem();
    const settings = sys.getSettings();
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  it('应能从 localStorage 恢复设置', () => {
    storage[SETTINGS_KEY] = JSON.stringify({ masterVolume: 0.5, textSpeed: 2 });
    const sys = new SettingsSystem();

    expect(sys.get('masterVolume')).toBe(0.5);
    expect(sys.get('textSpeed')).toBe(2);
    expect(sys.get('sfxVolume')).toBe(DEFAULT_SETTINGS.sfxVolume);
  });

  it('set 应更新设置并持久化', () => {
    const sys = new SettingsSystem();
    sys.set('masterVolume', 0.3);

    expect(sys.get('masterVolume')).toBe(0.3);
    expect(storage[SETTINGS_KEY]).toContain('0.3');
  });

  it('reset 应恢复默认值', () => {
    const sys = new SettingsSystem();
    sys.set('masterVolume', 0.1);
    sys.set('textSpeed', 2);
    sys.reset();

    expect(sys.getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('应触发 changed 事件', () => {
    const sys = new SettingsSystem();
    const listener = vi.fn();
    sys.on('changed', listener);

    sys.set('battleSpeed', 2);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toMatchObject({ key: 'battleSpeed', value: 2 });
  });

  it('应触发 changed:key 事件', () => {
    const sys = new SettingsSystem();
    const listener = vi.fn();
    sys.on('changed:sfxVolume', listener);

    sys.set('sfxVolume', 0.5);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toBe(0.5);
  });

  it('reset 应触发 changed 事件并携带全部设置', () => {
    const sys = new SettingsSystem();
    const listener = vi.fn();
    sys.on('changed', listener);

    sys.reset();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toHaveProperty('settings');
  });

  it('getSettings 应返回深拷贝', () => {
    const sys = new SettingsSystem();
    const a = sys.getSettings();
    const b = sys.getSettings();
    expect(a).not.toBe(b);
    expect(a).toEqual(b);
  });

  it('解析错误时应回退到默认值', () => {
    storage[SETTINGS_KEY] = 'not valid json';
    const sys = new SettingsSystem();
    expect(sys.getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('部分设置缺失时应合并默认值', () => {
    storage[SETTINGS_KEY] = JSON.stringify({ masterVolume: 0.2 });
    const sys = new SettingsSystem();
    expect(sys.get('masterVolume')).toBe(0.2);
    expect(sys.get('musicVolume')).toBe(DEFAULT_SETTINGS.musicVolume);
  });
});
