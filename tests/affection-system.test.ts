import { describe, it, expect, vi } from 'vitest';
import { AffectionSystem } from '../src/systems/affection-system';
import type { AffectionEvent, CharacterData } from '../src/types/affection';

function createMockCharacter(overrides: Partial<CharacterData> = {}): CharacterData {
  return {
    id: 'char_test',
    name: '测试角色',
    title: '测试称号',
    description: '用于测试的角色',
    iconColor: 0xffffff,
    defaultAffection: 0,
    ...overrides,
  };
}

function createMockEvent(overrides: Partial<AffectionEvent> = {}): AffectionEvent {
  return {
    id: 'evt_test',
    characterId: 'ling',
    description: '测试好感度事件',
    affectionChange: 10,
    ...overrides,
  };
}

describe('AffectionSystem', () => {
  it('应能正常增减好感度并更新等级', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 30 })]);

    const state = system.changeAffection('ling', 15);

    expect(state).toEqual({ characterId: 'ling', value: 45, level: 'friend' });
    expect(system.getAffectionValue('ling')).toBe(45);
    expect(system.getAffectionLevel('ling')).toBe('friend');
  });

  it('未知角色查询应返回安全默认值', () => {
    const system = new AffectionSystem();

    expect(system.getAffection('nobody')).toBeUndefined();
    expect(system.getAffectionValue('nobody')).toBe(0);
    expect(system.getAffectionLevel('nobody')).toBe('stranger');
    expect(system.changeAffection('nobody', 10)).toBeUndefined();
    expect(system.getEventHistory('nobody')).toEqual([]);
  });

  it('loadCharacters 应追加新角色但不重置已有角色', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 10 })]);
    system.changeAffection('ling', 30); // 10 -> 40

    system.loadCharacters([
      createMockCharacter({ id: 'ling', defaultAffection: 90 }),
      createMockCharacter({ id: 'yun', defaultAffection: 50 }),
    ]);

    expect(system.getAffectionValue('ling')).toBe(40);
    expect(system.getAffectionValue('yun')).toBe(50);
    expect(system.getAllCharacters()).toHaveLength(2);
  });

  it('好感度增加超出上限时应钳制到 100，事件 delta 为实际变化量', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'yun', defaultAffection: 95 })]);
    const listener = vi.fn();
    system.on('affection_changed', listener);

    const result = system.changeAffection('yun', 20);

    expect(result?.value).toBe(100);
    expect(system.getAffectionValue('yun')).toBe(100);
    expect(listener).toHaveBeenCalledWith({ characterId: 'yun', oldValue: 95, newValue: 100, delta: 5 });
  });

  it('好感度减少低于下限时应钳制到 0，事件 delta 为实际变化量', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 5 })]);
    const listener = vi.fn();
    system.on('affection_changed', listener);

    const result = system.changeAffection('ling', -20);

    expect(result?.value).toBe(0);
    expect(system.getAffectionValue('ling')).toBe(0);
    expect(listener).toHaveBeenCalledWith({ characterId: 'ling', oldValue: 5, newValue: 0, delta: -5 });
  });

  it('变化被完全钳制时不触发 affection_changed 与 affection_level_changed', () => {
    const system = new AffectionSystem([
      createMockCharacter({ id: 'mo', defaultAffection: 100 }),
      createMockCharacter({ id: 'stone', defaultAffection: 0 }),
    ]);
    const changeListener = vi.fn();
    const levelListener = vi.fn();
    system.on('affection_changed', changeListener);
    system.on('affection_level_changed', levelListener);

    const high = system.changeAffection('mo', 10);
    const low = system.changeAffection('stone', -10);

    expect(high?.value).toBe(100);
    expect(low?.value).toBe(0);
    expect(changeListener).not.toHaveBeenCalled();
    expect(levelListener).not.toHaveBeenCalled();
  });

  it('钳制后仍跨级时应按新等级触发 affection_level_changed', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'yun', defaultAffection: 95 })]);
    const listener = vi.fn();
    system.on('affection_level_changed', listener);

    system.changeAffection('yun', 20); // 95 -> 100（钳制），intimate -> soulmate

    expect(listener).toHaveBeenCalledWith({ characterId: 'yun', oldLevel: 'intimate', newLevel: 'soulmate' });
  });

  it('应按阈值正确计算初始等级（含边界值）', () => {
    const system = new AffectionSystem([
      createMockCharacter({ id: 'c0', defaultAffection: 0 }),
      createMockCharacter({ id: 'c19', defaultAffection: 19 }),
      createMockCharacter({ id: 'c20', defaultAffection: 20 }),
      createMockCharacter({ id: 'c40', defaultAffection: 40 }),
      createMockCharacter({ id: 'c60', defaultAffection: 60 }),
      createMockCharacter({ id: 'c80', defaultAffection: 80 }),
      createMockCharacter({ id: 'c99', defaultAffection: 99 }),
      createMockCharacter({ id: 'c100', defaultAffection: 100 }),
    ]);

    expect(system.getAffectionLevel('c0')).toBe('stranger');
    expect(system.getAffectionLevel('c19')).toBe('stranger');
    expect(system.getAffectionLevel('c20')).toBe('acquaintance');
    expect(system.getAffectionLevel('c40')).toBe('friend');
    expect(system.getAffectionLevel('c60')).toBe('close_friend');
    expect(system.getAffectionLevel('c80')).toBe('intimate');
    expect(system.getAffectionLevel('c99')).toBe('intimate');
    expect(system.getAffectionLevel('c100')).toBe('soulmate');
  });

  it('isLevelAtLeast 应基于阈值数值双向比较', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'hero', defaultAffection: 60 })]);

    expect(system.isLevelAtLeast('hero', 'stranger')).toBe(true);
    expect(system.isLevelAtLeast('hero', 'friend')).toBe(true);
    expect(system.isLevelAtLeast('hero', 'close_friend')).toBe(true);
    expect(system.isLevelAtLeast('hero', 'intimate')).toBe(false);
    expect(system.isLevelAtLeast('hero', 'soulmate')).toBe(false);
  });

  it('isLevelAtLeast 对未知角色按 stranger 处理', () => {
    const system = new AffectionSystem();

    expect(system.isLevelAtLeast('nobody', 'stranger')).toBe(true);
    expect(system.isLevelAtLeast('nobody', 'acquaintance')).toBe(false);
  });

  it('跨越等级阈值时应触发 affection_level_changed', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 15 })]);
    const listener = vi.fn();
    system.on('affection_level_changed', listener);

    system.changeAffection('ling', 10); // 15 -> 25，stranger -> acquaintance

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ characterId: 'ling', oldLevel: 'stranger', newLevel: 'acquaintance' });
  });

  it('同级内变化不触发 affection_level_changed', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 15 })]);
    const listener = vi.fn();
    system.on('affection_level_changed', listener);

    system.changeAffection('ling', 3); // 15 -> 18，仍为 stranger

    expect(listener).not.toHaveBeenCalled();
  });

  it('满足条件的事件应生效、写入历史并触发 affection_event_triggered', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 30 })]);
    const listener = vi.fn();
    system.on('affection_event_triggered', listener);
    const event = createMockEvent({ id: 'evt_1', affectionChange: 15, minAffectionRequired: 20, maxAffectionAllowed: 50 });

    const result = system.processEvent(event);

    expect(result).toBe(true);
    expect(system.getAffectionValue('ling')).toBe(45);
    expect(system.getEventHistory('ling')).toEqual([event]);
    expect(listener).toHaveBeenCalledWith({ event, state: { characterId: 'ling', value: 45, level: 'friend' } });
  });

  it('好感度低于 minAffectionRequired 时事件不生效且无副作用', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 10 })]);
    const changeListener = vi.fn();
    const triggerListener = vi.fn();
    system.on('affection_changed', changeListener);
    system.on('affection_event_triggered', triggerListener);

    const result = system.processEvent(createMockEvent({ minAffectionRequired: 20 }));

    expect(result).toBe(false);
    expect(system.getAffectionValue('ling')).toBe(10);
    expect(system.getEventHistory('ling')).toEqual([]);
    expect(changeListener).not.toHaveBeenCalled();
    expect(triggerListener).not.toHaveBeenCalled();
  });

  it('好感度等于 minAffectionRequired 时事件可触发（边界）', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 20 })]);

    const result = system.processEvent(createMockEvent({ minAffectionRequired: 20, affectionChange: 5 }));

    expect(result).toBe(true);
    expect(system.getAffectionValue('ling')).toBe(25);
  });

  it('好感度高于 maxAffectionAllowed 时事件不生效且无副作用', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 60 })]);
    const triggerListener = vi.fn();
    system.on('affection_event_triggered', triggerListener);

    const result = system.processEvent(createMockEvent({ maxAffectionAllowed: 50, affectionChange: -10 }));

    expect(result).toBe(false);
    expect(system.getAffectionValue('ling')).toBe(60);
    expect(system.getEventHistory('ling')).toEqual([]);
    expect(triggerListener).not.toHaveBeenCalled();
  });

  it('好感度等于 maxAffectionAllowed 时事件可触发（边界）', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 50 })]);

    const result = system.processEvent(createMockEvent({ maxAffectionAllowed: 50, affectionChange: -5 }));

    expect(result).toBe(true);
    expect(system.getAffectionValue('ling')).toBe(45);
  });

  it('未知角色的事件返回 false 且不产生副作用', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 30 })]);
    const triggerListener = vi.fn();
    system.on('affection_event_triggered', triggerListener);

    const result = system.processEvent(createMockEvent({ characterId: 'nobody' }));

    expect(result).toBe(false);
    expect(system.getEventHistory('nobody')).toEqual([]);
    expect(triggerListener).not.toHaveBeenCalled();
  });

  it('affectionChange 为 0 的事件仍算触发并记录，但不发 affection_changed', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 30 })]);
    const changeListener = vi.fn();
    const triggerListener = vi.fn();
    system.on('affection_changed', changeListener);
    system.on('affection_event_triggered', triggerListener);
    const event = createMockEvent({ id: 'evt_chat', affectionChange: 0 });

    const result = system.processEvent(event);

    expect(result).toBe(true);
    expect(system.getAffectionValue('ling')).toBe(30);
    expect(system.getEventHistory('ling')).toEqual([event]);
    expect(changeListener).not.toHaveBeenCalled();
    expect(triggerListener).toHaveBeenCalledTimes(1);
  });

  it('changeAffection 返回的是快照，修改返回值不影响内部状态', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 30 })]);

    const snapshot = system.changeAffection('ling', 10);
    if (!snapshot) throw new Error('应返回状态快照');
    snapshot.value = 999;
    snapshot.level = 'soulmate';

    expect(system.getAffectionValue('ling')).toBe(40);
    expect(system.getAffectionLevel('ling')).toBe('friend');
  });

  it('affection_event_triggered 携带的状态快照不受后续变化影响', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 30 })]);
    let captured: { value: number; level: string } | undefined;
    system.on('affection_event_triggered', (data) => {
      captured = (data as { state: { value: number; level: string } }).state;
    });

    system.processEvent(createMockEvent({ affectionChange: 10 })); // 30 -> 40
    expect(captured?.value).toBe(40);

    system.changeAffection('ling', 50); // 40 -> 90
    expect(captured?.value).toBe(40);
    expect(captured?.level).toBe('friend');
  });

  it('getEventHistory 返回副本，外部修改不影响内部历史', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 30 })]);
    system.processEvent(createMockEvent({ id: 'evt_1' }));

    const history = system.getEventHistory('ling');
    expect(history).toHaveLength(1);
    history.push(createMockEvent({ id: 'evt_fake' }));

    expect(system.getEventHistory('ling')).toHaveLength(1);
  });
});
