import { describe, it, expect, vi } from 'vitest';
import { WorldSystem } from '../src/systems/world-system';
import type { AreaData } from '../src/types/world';

function makeArea(overrides: Partial<AreaData> = {}): AreaData {
  return {
    id: 'area_1',
    name: '测试区域',
    description: '用于测试',
    unlockCondition: { type: 'flag', value: 'test_flag' },
    fogRegion: { x: 0, y: 0, width: 100, height: 100 },
    mapFile: 'test.json',
    ...overrides,
  };
}

describe('WorldSystem', () => {
  it('应初始化区域列表', () => {
    const areas = [makeArea({ id: 'a1' }), makeArea({ id: 'a2' })];
    const sys = new WorldSystem(areas);

    expect(sys.getAllAreas()).toHaveLength(2);
    expect(sys.getAreaData('a1')).toBeDefined();
  });

  it('应自动解锁 always_unlocked 区域', () => {
    const areas = [
      makeArea({ id: 'gate', unlockCondition: { type: 'flag', value: 'always_unlocked' } }),
      makeArea({ id: 'hall', unlockCondition: { type: 'flag', value: 'met_elder' } }),
    ];
    const sys = new WorldSystem(areas);

    expect(sys.isAreaUnlocked('gate')).toBe(true);
    expect(sys.isAreaUnlocked('hall')).toBe(false);
  });

  it('unlockArea 应解锁区域并触发事件', () => {
    const sys = new WorldSystem([makeArea({ id: 'hall', name: '大殿' })]);
    const listener = vi.fn();
    sys.on('area_unlocked', listener);

    const result = sys.unlockArea('hall');
    expect(result).toBe(true);
    expect(sys.isAreaUnlocked('hall')).toBe(true);
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ areaId: 'hall', areaName: '大殿' }));
  });

  it('重复解锁同一区域应返回 false', () => {
    const sys = new WorldSystem([makeArea({ id: 'hall' })]);
    sys.unlockArea('hall');
    expect(sys.unlockArea('hall')).toBe(false);
  });

  it('解锁不存在的区域应返回 false', () => {
    const sys = new WorldSystem([]);
    expect(sys.unlockArea('none')).toBe(false);
  });

  it('checkUnlockConditions 应按 flag 解锁', () => {
    const sys = new WorldSystem([
      makeArea({ id: 'a1', unlockCondition: { type: 'flag', value: 'flag_a' } }),
      makeArea({ id: 'a2', unlockCondition: { type: 'flag', value: 'flag_b' } }),
    ]);

    const unlocked = sys.checkUnlockConditions({ flag_a: true }, []);
    expect(unlocked).toContain('a1');
    expect(unlocked).not.toContain('a2');
  });

  it('checkUnlockConditions 应按 quest 解锁', () => {
    const sys = new WorldSystem([
      makeArea({ id: 'a1', unlockCondition: { type: 'quest', value: 'q1' } }),
    ]);

    const unlocked = sys.checkUnlockConditions({}, ['q1']);
    expect(unlocked).toContain('a1');
  });

  it('checkUnlockConditions 应按 story_progress 解锁', () => {
    const sys = new WorldSystem([
      makeArea({ id: 'a1', unlockCondition: { type: 'story_progress', value: 'ch1_done' } }),
    ]);

    const unlocked = sys.checkUnlockConditions({ ch1_done: true }, []);
    expect(unlocked).toContain('a1');
  });

  it('getFogRegions 应返回所有区域的迷雾状态', () => {
    const sys = new WorldSystem([
      makeArea({ id: 'a1', unlockCondition: { type: 'flag', value: 'always_unlocked' } }),
      makeArea({ id: 'a2' }),
    ]);

    const regions = sys.getFogRegions();
    expect(regions).toHaveLength(2);
    expect(regions.find((r) => r.areaId === 'a1')?.isUnlocked).toBe(true);
    expect(regions.find((r) => r.areaId === 'a2')?.isUnlocked).toBe(false);
  });

  it('loadState / getState 应正确存取', () => {
    const sys = new WorldSystem([
      makeArea({ id: 'a1' }),
      makeArea({ id: 'a2' }),
    ]);
    sys.unlockArea('a1');

    const state = sys.getState();
    expect(state).toContain('a1');

    const sys2 = new WorldSystem([makeArea({ id: 'a1' }), makeArea({ id: 'a2' })]);
    sys2.loadState(state);
    expect(sys2.isAreaUnlocked('a1')).toBe(true);
    expect(sys2.isAreaUnlocked('a2')).toBe(false);
  });
});
