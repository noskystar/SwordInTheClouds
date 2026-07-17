import { describe, it, expect, vi } from 'vitest';

// 将阈值表按键逆序注入：正确实现应只比较阈值数值。
// 若实现回退为依赖 Object.keys 的声明顺序，本文件断言将失败。
vi.mock('../src/types/affection', () => ({
  AFFECTION_THRESHOLDS: {
    soulmate: 100,
    intimate: 80,
    close_friend: 60,
    friend: 40,
    acquaintance: 20,
    stranger: 0,
  },
}));

import { AffectionSystem } from '../src/systems/affection-system';
import type { CharacterData } from '../src/types/affection';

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

describe('AffectionSystem（阈值键顺序无关性）', () => {
  it('阈值表键逆序时初始等级计算仍正确', () => {
    const system = new AffectionSystem([
      createMockCharacter({ id: 'c0', defaultAffection: 0 }),
      createMockCharacter({ id: 'c19', defaultAffection: 19 }),
      createMockCharacter({ id: 'c20', defaultAffection: 20 }),
      createMockCharacter({ id: 'c45', defaultAffection: 45 }),
      createMockCharacter({ id: 'c60', defaultAffection: 60 }),
      createMockCharacter({ id: 'c80', defaultAffection: 80 }),
      createMockCharacter({ id: 'c99', defaultAffection: 99 }),
      createMockCharacter({ id: 'c100', defaultAffection: 100 }),
    ]);

    expect(system.getAffectionLevel('c0')).toBe('stranger');
    expect(system.getAffectionLevel('c19')).toBe('stranger');
    expect(system.getAffectionLevel('c20')).toBe('acquaintance');
    expect(system.getAffectionLevel('c45')).toBe('friend');
    expect(system.getAffectionLevel('c60')).toBe('close_friend');
    expect(system.getAffectionLevel('c80')).toBe('intimate');
    expect(system.getAffectionLevel('c99')).toBe('intimate');
    expect(system.getAffectionLevel('c100')).toBe('soulmate');
  });

  it('阈值表键逆序时 changeAffection 后的等级计算仍正确', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 0 })]);

    system.changeAffection('ling', 100);
    expect(system.getAffectionLevel('ling')).toBe('soulmate');

    system.changeAffection('ling', -65); // 100 -> 35
    expect(system.getAffectionLevel('ling')).toBe('acquaintance');
  });

  it('阈值表键逆序时 isLevelAtLeast 比较仍正确', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'hero', defaultAffection: 60 })]);

    expect(system.isLevelAtLeast('hero', 'stranger')).toBe(true);
    expect(system.isLevelAtLeast('hero', 'friend')).toBe(true);
    expect(system.isLevelAtLeast('hero', 'close_friend')).toBe(true);
    expect(system.isLevelAtLeast('hero', 'intimate')).toBe(false);
    expect(system.isLevelAtLeast('hero', 'soulmate')).toBe(false);
  });

  it('阈值表键逆序时跨级事件仍正确触发', () => {
    const system = new AffectionSystem([createMockCharacter({ id: 'ling', defaultAffection: 55 })]);
    const listener = vi.fn();
    system.on('affection_level_changed', listener);

    system.changeAffection('ling', 10); // 55 -> 65，friend -> close_friend

    expect(listener).toHaveBeenCalledWith({ characterId: 'ling', oldLevel: 'friend', newLevel: 'close_friend' });
  });
});
