import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SaveSystem, SAVE_KEY, SAVE_VERSION } from '../src/systems/save-system';
import type { GameSaveData } from '../src/types/save';

function makeSaveData(overrides: Partial<GameSaveData> = {}): GameSaveData {
  return {
    version: SAVE_VERSION,
    timestamp: Date.now(),
    player: {
      name: '主角',
      level: 1,
      exp: 0,
      stats: {
        hp: 100, maxHp: 100, mp: 50, maxMp: 50,
        attack: 10, defense: 5, speed: 10,
        critRate: 0.05, critDamage: 1.5, element: 'metal',
      },
      position: { scene: 'gate', x: 100, y: 100 },
    },
    inventory: { slots: [], equipped: {} },
    quests: { active: [], completed: [] },
    world: { unlockedAreas: ['gate'], currentTime: 360, currentPhase: 'day' },
    story: {
      flags: {}, choices: [], charactersHelped: [],
      itemsCollected: [], morality: 0, swordHeart: 0, affection: {},
    },
    ...overrides,
  } as GameSaveData;
}

describe('SaveSystem', () => {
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

  it('初始状态应无存档', () => {
    const sys = new SaveSystem();
    expect(sys.hasSave()).toBe(false);
    expect(sys.getSaveData()).toBeNull();
  });

  it('save 后 hasSave 应返回 true', () => {
    const sys = new SaveSystem();
    const data = makeSaveData();
    const result = sys.save(data);

    expect(result).toBe(true);
    expect(sys.hasSave()).toBe(true);
    expect(storage[SAVE_KEY]).toBeDefined();
  });

  it('save 应写入正确的版本号和时间戳', () => {
    const sys = new SaveSystem();
    const before = Date.now();
    sys.save(makeSaveData());
    const after = Date.now();

    const raw = JSON.parse(storage[SAVE_KEY]);
    expect(raw.version).toBe(SAVE_VERSION);
    expect(raw.timestamp).toBeGreaterThanOrEqual(before);
    expect(raw.timestamp).toBeLessThanOrEqual(after);
  });

  it('load 应返回缓存的存档数据', () => {
    const sys = new SaveSystem();
    const data = makeSaveData({ player: { ...makeSaveData().player, level: 5 } });
    sys.save(data);

    const loaded = sys.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.player.level).toBe(5);
  });

  it('delete 应清除存档', () => {
    const sys = new SaveSystem();
    sys.save(makeSaveData());
    expect(sys.hasSave()).toBe(true);

    const result = sys.delete();
    expect(result).toBe(true);
    expect(sys.hasSave()).toBe(false);
    expect(storage[SAVE_KEY]).toBeUndefined();
  });

  it('exportToJSON 应返回格式化的 JSON 字符串', () => {
    const sys = new SaveSystem();
    expect(sys.exportToJSON()).toBeNull();

    sys.save(makeSaveData());
    const json = sys.exportToJSON();
    expect(json).not.toBeNull();
    expect(JSON.parse(json!)).toHaveProperty('version');
  });

  it('importFromJSON 应解析并保存有效数据', () => {
    const sys = new SaveSystem();
    const data = makeSaveData();
    const json = JSON.stringify(data);

    const result = sys.importFromJSON(json);
    expect(result).toBe(true);
    expect(sys.hasSave()).toBe(true);
    expect(sys.getSaveData()!.player.name).toBe('主角');
  });

  it('importFromJSON 应拒绝无效数据', () => {
    const sys = new SaveSystem();
    expect(sys.importFromJSON('not json')).toBe(false);
    expect(sys.importFromJSON(JSON.stringify({}))).toBe(false);
    expect(sys.importFromJSON(JSON.stringify({ version: '1.0' }))).toBe(false);
  });

  it('save 失败时应返回 false', () => {
    const sys = new SaveSystem();
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => { throw new Error('quota exceeded'); },
      removeItem: () => {},
    });

    const result = sys.save(makeSaveData());
    expect(result).toBe(false);
  });

  it('应正确触发 saved 事件', () => {
    const sys = new SaveSystem();
    const listener = vi.fn();
    sys.on('saved', listener);

    sys.save(makeSaveData());
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toHaveProperty('timestamp');
  });

  it('应正确触发 loaded 事件', () => {
    const sys = new SaveSystem();
    sys.save(makeSaveData());

    const listener = vi.fn();
    sys.on('loaded', listener);
    sys.load();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toHaveProperty('data');
  });

  it('应正确触发 deleted 事件', () => {
    const sys = new SaveSystem();
    sys.save(makeSaveData());

    const listener = vi.fn();
    sys.on('deleted', listener);
    sys.delete();

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('getSaveData 应返回深拷贝', () => {
    const sys = new SaveSystem();
    sys.save(makeSaveData());

    const a = sys.getSaveData();
    const b = sys.getSaveData();
    expect(a).not.toBe(b);
    expect(a!.player).not.toBe(b!.player);
  });
});
