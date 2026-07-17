import { describe, it, expect, vi } from 'vitest';
import { CultivationSystem } from '../src/systems/cultivation-system';
import type { CultivationArt } from '../src/types/cultivation';

const swordArt: CultivationArt = {
  id: 'basic_sword_art',
  name: '基础剑诀',
  description: '入门剑修功法',
  element: 'metal',
  levelRequirement: 1,
  statGrowth: {
    hpPerLevel: 10,
    mpPerLevel: 5,
    attackPerLevel: 3,
    defensePerLevel: 2,
    speedPerLevel: 1,
  },
  bonusStats: { attack: 5, critRate: 0.02 },
  skills: ['sword_slash'],
  passiveEffects: [],
};

const fireArt: CultivationArt = {
  id: 'flame_heart_sutra',
  name: '焰心真经',
  description: '火属性心法',
  element: 'fire',
  levelRequirement: 5,
  statGrowth: {
    hpPerLevel: 20,
    mpPerLevel: 15,
    attackPerLevel: 5,
    defensePerLevel: 1,
    speedPerLevel: 2,
  },
  bonusStats: { attack: 12, maxMp: 30 },
  skills: ['fireball', 'flame_shield'],
  passiveEffects: ['burn_resist'],
};

function createSystem(): CultivationSystem {
  return new CultivationSystem([swordArt, fireArt]);
}

describe('CultivationSystem', () => {
  describe('功法加载', () => {
    it('构造函数应注册初始功法', () => {
      const sys = createSystem();
      expect(sys.getAllArts()).toHaveLength(2);
      expect(sys.getArt('basic_sword_art')?.name).toBe('基础剑诀');
    });

    it('loadArts 应追加新功法', () => {
      const sys = new CultivationSystem();
      expect(sys.getAllArts()).toHaveLength(0);

      sys.loadArts([swordArt]);
      expect(sys.getAllArts()).toHaveLength(1);
      expect(sys.getArt('basic_sword_art')).toEqual(swordArt);
    });

    it('查询不存在的功法应返回 undefined', () => {
      const sys = createSystem();
      expect(sys.getArt('nonexistent')).toBeUndefined();
    });
  });

  describe('功法解锁', () => {
    it('解锁已存在的功法应成功并触发 art_unlocked 事件', () => {
      const sys = createSystem();
      const listener = vi.fn();
      sys.on('art_unlocked', listener);

      expect(sys.unlockArt('basic_sword_art')).toBe(true);
      expect(sys.isArtUnlocked('basic_sword_art')).toBe(true);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.calls[0][0]).toMatchObject({ artId: 'basic_sword_art' });
    });

    it('解锁不存在的功法应失败', () => {
      const sys = createSystem();
      const listener = vi.fn();
      sys.on('art_unlocked', listener);

      expect(sys.unlockArt('nonexistent')).toBe(false);
      expect(sys.isArtUnlocked('nonexistent')).toBe(false);
      expect(listener).not.toHaveBeenCalled();
    });

    it('重复解锁同一功法应失败且不重复触发事件', () => {
      const sys = createSystem();
      const listener = vi.fn();
      sys.on('art_unlocked', listener);

      expect(sys.unlockArt('basic_sword_art')).toBe(true);
      expect(sys.unlockArt('basic_sword_art')).toBe(false);
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('getUnlockedArts 应只包含已解锁的功法', () => {
      const sys = createSystem();
      expect(sys.getUnlockedArts()).toEqual([]);

      sys.unlockArt('basic_sword_art');
      const unlocked = sys.getUnlockedArts();
      expect(unlocked).toHaveLength(1);
      expect(unlocked[0].id).toBe('basic_sword_art');
    });
  });

  describe('功法装备', () => {
    it('装备未解锁的功法应失败', () => {
      const sys = createSystem();
      expect(sys.equipArt('basic_sword_art')).toBe(false);
      expect(sys.getActiveArtId()).toBeNull();
    });

    it('装备不存在的功法应失败', () => {
      const sys = createSystem();
      expect(sys.equipArt('nonexistent')).toBe(false);
    });

    it('装备已解锁的功法应成功并触发 art_equipped 事件', () => {
      const sys = createSystem();
      const listener = vi.fn();
      sys.on('art_equipped', listener);

      sys.unlockArt('basic_sword_art');
      expect(sys.equipArt('basic_sword_art')).toBe(true);
      expect(sys.getActiveArtId()).toBe('basic_sword_art');
      expect(sys.getActiveArt()?.name).toBe('基础剑诀');
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.calls[0][0]).toMatchObject({
        artId: 'basic_sword_art',
        oldArtId: null,
      });
    });

    it('切换功法应在事件中携带旧功法 id', () => {
      const sys = createSystem();
      sys.unlockArt('basic_sword_art');
      sys.unlockArt('flame_heart_sutra');
      sys.equipArt('basic_sword_art');

      const listener = vi.fn();
      sys.on('art_equipped', listener);
      sys.equipArt('flame_heart_sutra');

      expect(sys.getActiveArtId()).toBe('flame_heart_sutra');
      expect(listener.mock.calls[0][0]).toMatchObject({
        artId: 'flame_heart_sutra',
        oldArtId: 'basic_sword_art',
      });
    });

    it('卸下功法应触发 art_unequipped 事件并清空激活状态', () => {
      const sys = createSystem();
      sys.unlockArt('basic_sword_art');
      sys.equipArt('basic_sword_art');

      const listener = vi.fn();
      sys.on('art_unequipped', listener);
      sys.unequipArt();

      expect(sys.getActiveArtId()).toBeNull();
      expect(sys.getActiveArt()).toBeNull();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.calls[0][0]).toMatchObject({ oldArtId: 'basic_sword_art' });
    });

    it('未装备功法时卸下不应触发事件', () => {
      const sys = createSystem();
      const listener = vi.fn();
      sys.on('art_unequipped', listener);

      sys.unequipArt();
      expect(listener).not.toHaveBeenCalled();
    });
  });

  describe('装备效果查询', () => {
    it('未装备功法时成长加成应全为 0', () => {
      const sys = createSystem();
      expect(sys.getGrowthBonus()).toEqual({
        hpPerLevel: 0,
        mpPerLevel: 0,
        attackPerLevel: 0,
        defensePerLevel: 0,
        speedPerLevel: 0,
      });
    });

    it('装备功法后成长加成应来自该功法', () => {
      const sys = createSystem();
      sys.unlockArt('flame_heart_sutra');
      sys.equipArt('flame_heart_sutra');
      expect(sys.getGrowthBonus()).toEqual(fireArt.statGrowth);
    });

    it('未装备功法时属性加成应为空对象', () => {
      const sys = createSystem();
      expect(sys.getStatBonus()).toEqual({});
    });

    it('装备功法后属性加成应来自该功法', () => {
      const sys = createSystem();
      sys.unlockArt('basic_sword_art');
      sys.equipArt('basic_sword_art');
      expect(sys.getStatBonus()).toEqual({ attack: 5, critRate: 0.02 });
    });

    it('未装备功法时技能列表应为空', () => {
      const sys = createSystem();
      expect(sys.getActiveSkills()).toEqual([]);
    });

    it('装备功法后技能列表应来自该功法', () => {
      const sys = createSystem();
      sys.unlockArt('flame_heart_sutra');
      sys.equipArt('flame_heart_sutra');
      expect(sys.getActiveSkills()).toEqual(['fireball', 'flame_shield']);
    });

    it('返回的加成与技能副本不应影响内部状态', () => {
      const sys = createSystem();
      sys.unlockArt('basic_sword_art');
      sys.equipArt('basic_sword_art');

      const skills = sys.getActiveSkills();
      skills.push('hacked_skill');
      expect(sys.getActiveSkills()).toEqual(['sword_slash']);

      const bonus = sys.getStatBonus();
      bonus.attack = 999;
      expect(sys.getStatBonus().attack).toBe(5);
    });
  });
});
