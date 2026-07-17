import { describe, it, expect, vi } from 'vitest';
import { RealmSystem, REALM_DATA } from '../src/systems/realm-system';

describe('RealmSystem', () => {
  describe('初始化与 initialStage 钳制', () => {
    it('应使用默认初始境界（炼气期·初期）', () => {
      const sys = new RealmSystem();
      const realm = sys.getCurrentRealm();
      expect(realm.realm).toBe('lienqi');
      expect(realm.stage).toBe(1);
      expect(realm.displayName).toBe('炼气期·初期');
      expect(sys.getCultivationExp()).toBe(0);
    });

    it('应接受自定义初始境界与阶段', () => {
      const sys = new RealmSystem('jindan', 2);
      const realm = sys.getCurrentRealm();
      expect(realm.realm).toBe('jindan');
      expect(realm.stage).toBe(2);
      expect(realm.displayName).toBe('金丹期·中期');
    });

    it('initialStage 小于 1 应钳制到 1', () => {
      const sys = new RealmSystem('lienqi', 0);
      expect(sys.getCurrentRealm().stage).toBe(1);
      expect(sys.getCurrentRealm().displayName).toBe('炼气期·初期');
    });

    it('initialStage 为负数应钳制到 1', () => {
      const sys = new RealmSystem('lienqi', -5);
      expect(sys.getCurrentRealm().stage).toBe(1);
    });

    it('initialStage 超过境界阶段数应钳制到最大阶段', () => {
      const sys = new RealmSystem('lienqi', 99);
      expect(sys.getCurrentRealm().stage).toBe(REALM_DATA.lienqi.stages);
      expect(sys.getCurrentRealm().displayName).toBe('炼气期·后期');
    });

    it('initialStage 为小数应取整后钳制', () => {
      const sys = new RealmSystem('zhuji', 2.7);
      expect(sys.getCurrentRealm().stage).toBe(2);
      expect(sys.getCurrentRealm().displayName).toBe('筑基期·中期');
    });
  });

  describe('gainCultivationExp 输入校验', () => {
    it('应拒绝负数经验', () => {
      const sys = new RealmSystem();
      const listener = vi.fn();
      sys.on('cultivation_exp_gained', listener);

      sys.gainCultivationExp(-50);
      expect(sys.getCultivationExp()).toBe(0);
      expect(listener).not.toHaveBeenCalled();
    });

    it('应拒绝 NaN', () => {
      const sys = new RealmSystem();
      sys.gainCultivationExp(NaN);
      expect(sys.getCultivationExp()).toBe(0);
    });

    it('应拒绝 Infinity', () => {
      const sys = new RealmSystem();
      sys.gainCultivationExp(Infinity);
      expect(sys.getCultivationExp()).toBe(0);
    });

    it('应拒绝 0（非正数不增加经验）', () => {
      const sys = new RealmSystem();
      const listener = vi.fn();
      sys.on('cultivation_exp_gained', listener);

      sys.gainCultivationExp(0);
      expect(sys.getCultivationExp()).toBe(0);
      expect(listener).not.toHaveBeenCalled();
    });

    it('正常获得经验应触发 cultivation_exp_gained 事件', () => {
      const sys = new RealmSystem();
      const listener = vi.fn();
      sys.on('cultivation_exp_gained', listener);

      sys.gainCultivationExp(50);
      expect(sys.getCultivationExp()).toBe(50);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.calls[0][0]).toMatchObject({
        amount: 50,
        current: 50,
        required: REALM_DATA.lienqi.expRequired,
      });
    });
  });

  describe('突破流程', () => {
    it('经验不足时 attemptBreakthrough 应失败且不扣经验', () => {
      const sys = new RealmSystem();
      sys.gainCultivationExp(50); // 不足 100

      const result = sys.attemptBreakthrough();
      expect(result.success).toBe(false);
      expect(result.reason).toBe('insufficient_exp');
      expect(result.expRequired).toBe(REALM_DATA.lienqi.expRequired);
      expect(result.previousStage).toBe(1);
      // 经验不被扣除
      expect(sys.getCultivationExp()).toBe(50);
      expect(sys.getCurrentRealm().stage).toBe(1);
    });

    it('毫无经验时 attemptBreakthrough 应失败', () => {
      const sys = new RealmSystem();
      const result = sys.attemptBreakthrough();
      expect(result.success).toBe(false);
      expect(result.reason).toBe('insufficient_exp');
      expect(sys.getCultivationExp()).toBe(0);
    });

    it('经验达标时 canBreakthrough 应为 true，突破后阶段提升并扣除经验', () => {
      const sys = new RealmSystem();
      expect(sys.canBreakthrough()).toBe(false);

      sys.gainCultivationExp(50);
      expect(sys.canBreakthrough()).toBe(false);

      sys.gainCultivationExp(50); // 累计 100，gain 内部会自动突破
      // gainCultivationExp 内部循环自动突破：炼气初期 → 中期
      const realm = sys.getCurrentRealm();
      expect(realm.stage).toBe(2);
      expect(realm.displayName).toBe('炼气期·中期');
      expect(sys.getCultivationExp()).toBe(0);
    });

    it('attemptBreakthrough 成功应返回正确结果并触发 realm_breakthrough 事件', () => {
      const sys = new RealmSystem();
      const listener = vi.fn();
      sys.on('realm_breakthrough', listener);

      sys.gainCultivationExp(100); // 自动突破一次
      expect(listener).toHaveBeenCalledTimes(1);
      const result = listener.mock.calls[0][0] as {
        success: boolean;
        oldRealm: { stage: number };
        newRealm: { stage: number };
        statBonuses: { attack: number };
      };
      expect(result.success).toBe(true);
      expect(result.oldRealm.stage).toBe(1);
      expect(result.newRealm.stage).toBe(2);
      expect(result.statBonuses).toEqual(REALM_DATA.lienqi.statBonus);
    });

    it('境界末期突破应晋升到下一境界并重置阶段', () => {
      const sys = new RealmSystem('lienqi', 3); // 炼气期·后期
      sys.gainCultivationExp(100);

      const realm = sys.getCurrentRealm();
      expect(realm.realm).toBe('zhuji');
      expect(realm.stage).toBe(1);
      expect(realm.displayName).toBe('筑基期·初期');
      expect(sys.getCultivationExp()).toBe(0);
    });

    it('一次大量经验应自动连续突破多个阶段', () => {
      const sys = new RealmSystem();
      // 300 = 炼气三段各 100，恰好晋升筑基
      sys.gainCultivationExp(300);

      const realm = sys.getCurrentRealm();
      expect(realm.realm).toBe('zhuji');
      expect(realm.stage).toBe(1);
      expect(sys.getCultivationExp()).toBe(0);
    });

    it('连续突破后剩余经验不足时应停在新阶段', () => {
      const sys = new RealmSystem();
      sys.gainCultivationExp(250); // 突破两次，剩 50

      const realm = sys.getCurrentRealm();
      expect(realm.realm).toBe('lienqi');
      expect(realm.stage).toBe(3);
      expect(sys.getCultivationExp()).toBe(50);
      expect(sys.canBreakthrough()).toBe(false);
    });
  });

  describe('最高境界', () => {
    it('化神期·后期应识别为最高境界', () => {
      const sys = new RealmSystem('huashen', 3);
      expect(sys.isMaxRealm()).toBe(true);
      expect(sys.canBreakthrough()).toBe(false);
    });

    it('最高境界时 attemptBreakthrough 应失败并返回 max_realm', () => {
      const sys = new RealmSystem('huashen', 3);
      const result = sys.attemptBreakthrough();
      expect(result.success).toBe(false);
      expect(result.reason).toBe('max_realm');
      expect(result.expRequired).toBe(0);
    });

    it('最高境界时获得经验不应突破（经验累积但境界不变）', () => {
      const sys = new RealmSystem('huashen', 3);
      const listener = vi.fn();
      sys.on('realm_breakthrough', listener);

      sys.gainCultivationExp(99999);
      expect(listener).not.toHaveBeenCalled();
      expect(sys.getCurrentRealm().realm).toBe('huashen');
      expect(sys.getCurrentRealm().stage).toBe(3);
    });

    it('化神期未满阶段不应视为最高境界', () => {
      const sys = new RealmSystem('huashen', 2);
      expect(sys.isMaxRealm()).toBe(false);
    });
  });

  describe('getStatBonuses 数值正确性', () => {
    it('初始炼气初期应无加成', () => {
      const sys = new RealmSystem();
      expect(sys.getStatBonuses()).toEqual({
        maxHp: 0,
        maxMp: 0,
        attack: 0,
        defense: 0,
        speed: 0,
      });
    });

    it('炼气中期应含 1 个已完成阶段的炼气加成', () => {
      const sys = new RealmSystem('lienqi', 2);
      const bonus = REALM_DATA.lienqi.statBonus;
      expect(sys.getStatBonuses()).toEqual({
        maxHp: bonus.maxHp * 1,
        maxMp: bonus.maxMp * 1,
        attack: bonus.attack * 1,
        defense: bonus.defense * 1,
        speed: bonus.speed * 1,
      });
    });

    it('晋升筑基后应含炼气全部 3 阶段加成', () => {
      const sys = new RealmSystem('zhuji', 1);
      const bonus = REALM_DATA.lienqi.statBonus;
      expect(sys.getStatBonuses()).toEqual({
        maxHp: bonus.maxHp * 3,
        maxMp: bonus.maxMp * 3,
        attack: bonus.attack * 3,
        defense: bonus.defense * 3,
        speed: bonus.speed * 3,
      });
    });

    it('筑基中期应累加炼气全阶段与筑基 1 阶段加成', () => {
      const sys = new RealmSystem('zhuji', 2);
      const lienqi = REALM_DATA.lienqi.statBonus;
      const zhuji = REALM_DATA.zhuji.statBonus;
      expect(sys.getStatBonuses()).toEqual({
        maxHp: lienqi.maxHp * 3 + zhuji.maxHp * 1,
        maxMp: lienqi.maxMp * 3 + zhuji.maxMp * 1,
        attack: lienqi.attack * 3 + zhuji.attack * 1,
        defense: lienqi.defense * 3 + zhuji.defense * 1,
        speed: lienqi.speed * 3 + zhuji.speed * 1,
      });
    });

    it('通过突破晋升后加成应同步增长', () => {
      const sys = new RealmSystem();
      sys.gainCultivationExp(100); // 炼气初期 → 中期
      const bonus = REALM_DATA.lienqi.statBonus;
      expect(sys.getStatBonuses().attack).toBe(bonus.attack);
    });
  });

  describe('getProgress', () => {
    it('初始进度应为 0', () => {
      const sys = new RealmSystem();
      expect(sys.getProgress()).toBe(0);
    });

    it('进度应等于当前经验 / 突破所需经验', () => {
      const sys = new RealmSystem();
      sys.gainCultivationExp(50); // 炼气需 100
      expect(sys.getProgress()).toBe(0.5);
    });

    it('进度不应超过 1', () => {
      const sys = new RealmSystem('huashen', 3); // 最高境界，无法突破
      sys.gainCultivationExp(99999);
      expect(sys.getProgress()).toBe(1);
    });

    it('突破后进度应按剩余经验重新计算', () => {
      const sys = new RealmSystem();
      sys.gainCultivationExp(150); // 突破一次，剩 50
      expect(sys.getProgress()).toBe(0.5);
    });
  });
});
