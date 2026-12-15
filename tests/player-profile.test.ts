import { describe, it, expect } from 'vitest';
import {
  PLAYER_NAME,
  STARTER_SKILLS,
  buildBattleStats,
  createDefaultProfile,
  expToNextLevel,
  gainExperience,
  getRealmDisplay,
  getSwordHeartRank,
  profileFromSave,
  profileToSave,
} from '../src/systems/player-profile';
import type { PlayerSaveData } from '../src/types/save';

describe('PlayerProfile', () => {
  it('默认角色为 Lv.1、满状态且掌握三式初始剑诀', () => {
    const p = createDefaultProfile();
    expect(p.name).toBe(PLAYER_NAME);
    expect(p.level).toBe(1);
    expect(p.exp).toBe(0);
    expect(p.expToNext).toBe(expToNextLevel(1));
    expect(p.hp).toBe(p.maxHp);
    expect(p.mp).toBe(p.maxMp);
    expect(p.skills).toEqual(STARTER_SKILLS);
    expect(p.swordHeart).toBe(50);
  });

  it('存档往返保留等级、经验、属性、技能与位置', () => {
    const p = createDefaultProfile();
    p.level = 3;
    p.exp = 25;
    p.hp = 88;
    p.mp = 31;
    p.skills.push('tidal_wave');
    const pos = { scene: 'back_mountain', x: 123, y: 234 };
    const saved = profileToSave(p, pos) as PlayerSaveData & { skills: string[] };
    const restored = profileFromSave(saved);
    expect(restored.level).toBe(3);
    expect(restored.exp).toBe(25);
    expect(restored.hp).toBe(88);
    expect(restored.mp).toBe(31);
    expect(restored.skills).toContain('tidal_wave');
    expect(restored.skills).toContain('slash_metal');
    expect(saved.position).toEqual(pos);
  });

  it('空存档/损坏数值回退到默认值，生命灵力被钳制', () => {
    expect(profileFromSave(null).level).toBe(1);
    expect(profileFromSave({} as PlayerSaveData).hp).toBe(createDefaultProfile().maxHp);

    const restored = profileFromSave({
      name: '',
      level: -4,
      exp: Number.NaN,
      stats: {
        hp: 9999, maxHp: 80, mp: -5, maxMp: 20,
        attack: 0, defense: -1, speed: 0,
        critRate: 2, critDamage: 0, element: 'wood',
      },
      position: { scene: 'gate', x: 0, y: 0 },
    } as unknown as PlayerSaveData);
    expect(restored.level).toBe(1);
    expect(restored.exp).toBe(0);
    expect(restored.hp).toBe(80);
    expect(restored.mp).toBe(0);
    expect(restored.attack).toBe(1);
    expect(restored.defense).toBe(0);
    expect(restored.speed).toBe(1);
    expect(restored.element).toBe('wood');
  });

  it('战斗经验可触发升级并提升属性、回满状态', () => {
    const p = createDefaultProfile();
    const required = p.expToNext;
    const beforeMaxHp = p.maxHp;
    const beforeAttack = p.attack;
    p.hp = 12;
    p.mp = 3;

    const result = gainExperience(p, required);
    expect(result.levelsGained).toBe(1);
    expect(p.level).toBe(2);
    expect(p.exp).toBe(0);
    expect(p.expToNext).toBe(expToNextLevel(2));
    expect(p.maxHp).toBe(beforeMaxHp + 14);
    expect(p.attack).toBe(beforeAttack + 3);
    expect(p.hp).toBe(p.maxHp);
    expect(p.mp).toBe(p.maxMp);
  });

  it('一次获得大量经验可连续升级，负数/非法经验被忽略', () => {
    const p = createDefaultProfile();
    const result = gainExperience(p, 10_000);
    expect(result.levelsGained).toBeGreaterThan(1);
    expect(p.level).toBeGreaterThan(2);
    const snapshot = p.level;
    gainExperience(p, -50);
    gainExperience(p, Number.NaN);
    expect(p.level).toBe(snapshot);
    expect(p.exp).toBeGreaterThanOrEqual(0);
  });

  it('装备加成计入战斗属性，战斗当前生命不超过上限', () => {
    const p = createDefaultProfile();
    p.hp = 50;
    p.mp = 10;
    const stats = buildBattleStats(p, { attack: 5, defense: 2, maxHp: 10, maxMp: 15, speed: 3 });
    expect(stats.attack).toBe(p.attack + 5);
    expect(stats.defense).toBe(p.defense + 2);
    expect(stats.maxHp).toBe(p.maxHp + 10);
    expect(stats.maxMp).toBe(p.maxMp + 15);
    expect(stats.speed).toBe(p.speed + 3);
    expect(stats.hp).toBe(50);
    expect(stats.mp).toBe(10);
    expect(stats.skills).toEqual(p.skills);
  });

  it('境界与剑心称号随进度变化', () => {
    const p = createDefaultProfile();
    expect(getRealmDisplay(p)).toBe('炼气期·初期');
    p.level = 7;
    expect(getRealmDisplay(p)).toBe('炼气期·后期');
    p.level = 12;
    expect(getRealmDisplay(p)).toBe('金丹期·初期');
    expect(getSwordHeartRank(10)).toBe('剑心未定');
    expect(getSwordHeartRank(50)).toBe('剑意通明');
    expect(getSwordHeartRank(95)).toBe('剑心通明');
  });
});
