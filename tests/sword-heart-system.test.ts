import { describe, it, expect, vi } from 'vitest';
import {
  SwordHeartSystem,
  SWORD_HEART_MAX_LEVEL,
  DEFAULT_MILESTONES,
} from '../src/systems/sword-heart-system';

describe('SwordHeartSystem', () => {
  describe('初始状态', () => {
    it('应使用默认初始状态', () => {
      const sys = new SwordHeartSystem();
      expect(sys.getLevel()).toBe(1);
      expect(sys.getExp()).toBe(0);
      expect(sys.getAlignment()).toBe('neutral');
    });

    it('初始里程碑应为 1 级的剑心初萌', () => {
      const sys = new SwordHeartSystem();
      expect(sys.getCurrentMilestone()?.name).toBe('剑心初萌');
    });
  });

  describe('gainExp 边界', () => {
    it('应拒绝负数经验', () => {
      const sys = new SwordHeartSystem();
      const listener = vi.fn();
      sys.on('sword_heart_exp_gained', listener);

      sys.gainExp(-50);
      expect(sys.getExp()).toBe(0);
      expect(listener).not.toHaveBeenCalled();
    });

    it('应拒绝 NaN', () => {
      const sys = new SwordHeartSystem();
      sys.gainExp(NaN);
      expect(sys.getExp()).toBe(0);
    });

    it('应拒绝 Infinity', () => {
      const sys = new SwordHeartSystem();
      sys.gainExp(Infinity);
      expect(sys.getExp()).toBe(0);
      expect(sys.getLevel()).toBe(1);
    });

    it('0 经验应被接受并触发事件（不升级）', () => {
      const sys = new SwordHeartSystem();
      const listener = vi.fn();
      sys.on('sword_heart_exp_gained', listener);

      sys.gainExp(0);
      expect(sys.getExp()).toBe(0);
      expect(sys.getLevel()).toBe(1);
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('经验达标应升级并触发 sword_heart_level_up 事件', () => {
      const sys = new SwordHeartSystem();
      const listener = vi.fn();
      sys.on('sword_heart_level_up', listener);

      sys.gainExp(100); // 升到 2 级需 100
      expect(sys.getLevel()).toBe(2);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.calls[0][0]).toMatchObject({ newLevel: 2 });
    });

    it('大量经验应连续升级', () => {
      const sys = new SwordHeartSystem();
      // 升级门槛为累计值：L2=100, L3=140, L4=196, L5=274, L6=384, L7=537
      sys.gainExp(436);
      expect(sys.getLevel()).toBe(6);
    });

    it('达到最高等级后不应再升级', () => {
      const sys = new SwordHeartSystem();
      sys.gainExp(100000);
      expect(sys.getLevel()).toBe(SWORD_HEART_MAX_LEVEL);
    });

    it('达到最高等级后继续获得经验应被忽略', () => {
      const sys = new SwordHeartSystem();
      sys.gainExp(100000); // 到满级
      const expAtMax = sys.getExp();

      const listener = vi.fn();
      sys.on('sword_heart_exp_gained', listener);
      sys.gainExp(50);
      expect(sys.getExp()).toBe(expAtMax);
      expect(listener).not.toHaveBeenCalled();
    });
  });

  describe('里程碑解锁顺序', () => {
    it('里程碑应按等级升序逐步成为当前里程碑', () => {
      const sys = new SwordHeartSystem();
      expect(sys.getCurrentMilestone()?.name).toBe('剑心初萌');

      sys.gainExp(100); // 2 级，仍无更高里程碑
      expect(sys.getLevel()).toBe(2);
      expect(sys.getCurrentMilestone()?.name).toBe('剑心初萌');

      sys.gainExp(40); // 3 级
      expect(sys.getLevel()).toBe(3);
      expect(sys.getCurrentMilestone()?.name).toBe('剑意通明');
    });

    it('getMilestoneForLevel 应返回不超过该等级的最高里程碑', () => {
      const sys = new SwordHeartSystem();
      expect(sys.getMilestoneForLevel(4)?.name).toBe('剑意通明');
      expect(sys.getMilestoneForLevel(6)?.name).toBe('剑气化形');
      expect(sys.getMilestoneForLevel(9)?.name).toBe('人剑合一');
      expect(sys.getMilestoneForLevel(10)?.name).toBe('剑心通明');
    });

    it('getUnlockedSkills 应按里程碑等级顺序解锁技能', () => {
      const sys = new SwordHeartSystem();
      expect(sys.getUnlockedSkills()).toEqual([]);

      sys.gainExp(100000); // 直接拉满
      expect(sys.getLevel()).toBe(SWORD_HEART_MAX_LEVEL);
      expect(sys.getUnlockedSkills()).toEqual(['remote_sword_qi', 'sword_domain']);
    });

    it('升级事件应携带对应等级的里程碑', () => {
      const sys = new SwordHeartSystem();
      const listener = vi.fn();
      sys.on('sword_heart_level_up', listener);

      sys.gainExp(140); // 升到 3 级（L2=100，L3=140，L4=196 不到）
      expect(sys.getLevel()).toBe(3);
      const lastCall = listener.mock.calls[listener.mock.calls.length - 1][0] as {
        newLevel: number;
        milestone?: { name: string };
      };
      expect(lastCall.newLevel).toBe(3);
      expect(lastCall.milestone?.name).toBe('剑意通明');
    });

    it('属性加成应累积所有已达里程碑', () => {
      const sys = new SwordHeartSystem();
      sys.gainExp(100000); // 满级
      const bonuses = sys.getStatBonuses();
      // 3 级 +5 攻，5 级 +10 攻/0.05 暴击，7 级 +15 攻/0.2 暴伤，10 级 +25 攻/0.1 暴击/0.3 暴伤
      expect(bonuses.attack).toBe(5 + 10 + 15 + 25);
      expect(bonuses.critRate).toBeCloseTo(0.05 + 0.1);
      expect(bonuses.critDamage).toBeCloseTo(0.2 + 0.3);
    });

    it('自定义里程碑应按等级正确匹配', () => {
      const custom = [
        { level: 2, expRequired: 0, name: '自定义二段', description: '' },
        { level: 4, expRequired: 0, name: '自定义四段', description: '' },
      ];
      const sys = new SwordHeartSystem(custom);
      expect(sys.getMilestoneForLevel(1)).toBeUndefined();
      expect(sys.getMilestoneForLevel(3)?.name).toBe('自定义二段');
      expect(sys.getMilestoneForLevel(4)?.name).toBe('自定义四段');
    });

    it('默认里程碑数组不应被构造函数修改', () => {
      const before = DEFAULT_MILESTONES.map((m) => m.expRequired);
      new SwordHeartSystem();
      expect(DEFAULT_MILESTONES.map((m) => m.expRequired)).toEqual(before);
    });
  });

  describe('阵营漂移', () => {
    it('相同阵营不应变化也不触发事件', () => {
      const sys = new SwordHeartSystem();
      const listener = vi.fn();
      sys.on('alignment_changed', listener);

      sys.gainExp(10, 'neutral');
      expect(sys.getAlignment()).toBe('neutral');
      expect(listener).not.toHaveBeenCalled();
    });

    it('中立到对立阵营应一步直接漂移', () => {
      const sys = new SwordHeartSystem();
      sys.gainExp(10, 'righteous');
      expect(sys.getAlignment()).toBe('righteous');
    });

    it('正邪之间应逐步漂移而非瞬间翻转', () => {
      const sys = new SwordHeartSystem();
      sys.gainExp(10, 'righteous'); // neutral → righteous
      sys.gainExp(10, 'demonic'); // righteous → neutral（不直接到 demonic）
      expect(sys.getAlignment()).toBe('neutral');

      sys.gainExp(10, 'demonic'); // neutral → demonic
      expect(sys.getAlignment()).toBe('demonic');
    });

    it('魔道回归正道也应经过中立过渡', () => {
      const sys = new SwordHeartSystem();
      sys.gainExp(10, 'demonic'); // neutral → demonic
      sys.gainExp(10, 'righteous'); // demonic → neutral
      expect(sys.getAlignment()).toBe('neutral');

      sys.gainExp(10, 'righteous'); // neutral → righteous
      expect(sys.getAlignment()).toBe('righteous');
    });

    it('阵营漂移应触发 alignment_changed 事件', () => {
      const sys = new SwordHeartSystem();
      const listener = vi.fn();
      sys.on('alignment_changed', listener);

      sys.gainExp(10, 'righteous');
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.calls[0][0]).toMatchObject({ alignment: 'righteous' });
    });

    it('无效增益（负数）不应触发阵营漂移', () => {
      const sys = new SwordHeartSystem();
      sys.gainExp(-10, 'righteous');
      expect(sys.getAlignment()).toBe('neutral');
    });
  });

  describe('getProgress 钳制', () => {
    it('初始进度应为 0', () => {
      const sys = new SwordHeartSystem();
      expect(sys.getProgress()).toBe(0);
    });

    it('进度应在 0 到 1 之间', () => {
      const sys = new SwordHeartSystem();
      sys.gainExp(50); // 1 级 → 2 级需 100
      expect(sys.getProgress()).toBe(0.5);
    });

    it('进度不应低于 0', () => {
      const sys = new SwordHeartSystem();
      expect(sys.getProgress()).toBeGreaterThanOrEqual(0);
    });

    it('满级时进度应为 1', () => {
      const sys = new SwordHeartSystem();
      sys.gainExp(100000);
      expect(sys.getProgress()).toBe(1);
    });

    it('满级时 getExpToNextLevel 应为 0', () => {
      const sys = new SwordHeartSystem();
      sys.gainExp(100000);
      expect(sys.getExpToNextLevel()).toBe(0);
    });

    it('未满级时 getExpToNextLevel 应为下一级所需经验', () => {
      const sys = new SwordHeartSystem();
      expect(sys.getExpToNextLevel()).toBe(100); // 2 级需 100
      sys.gainExp(100); // 升 2 级
      expect(sys.getExpToNextLevel()).toBe(140); // 3 级需 140
    });
  });

  describe('processEvent', () => {
    it('应同时处理经验、阵营并触发 sword_heart_event 事件', () => {
      const sys = new SwordHeartSystem();
      const listener = vi.fn();
      sys.on('sword_heart_event', listener);

      sys.processEvent({
        type: 'moral_choice',
        alignment: 'righteous',
        expGain: 50,
        description: '救下村民',
      });

      expect(sys.getExp()).toBe(50);
      expect(sys.getAlignment()).toBe('righteous');
      expect(listener).toHaveBeenCalledTimes(1);
    });
  });
});
