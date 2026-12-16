import { describe, it, expect } from 'vitest';
import {
  SWORD_HEART_LEVEL_THRESHOLDS,
  alignmentFromMorality,
  computeBondBonus,
  computeStoryCombatBonus,
  createRealmForLevel,
  createStorySwordHeart,
  getBondLevel,
  getBondTier,
  getBondViews,
  getRealmForLevel,
  getSwordHeartLevelFromPoints,
  getSwordHeartStatus,
} from '../src/systems/story-progression';
import { buildBattleStats, createDefaultProfile } from '../src/systems/player-profile';

describe('剧情成长：剑心', () => {
  it('剑心值按阈值映射到 1-10 级，越界值被钳制', () => {
    expect(SWORD_HEART_LEVEL_THRESHOLDS[0]).toBe(0);
    expect(getSwordHeartLevelFromPoints(-20)).toBe(1);
    expect(getSwordHeartLevelFromPoints(0)).toBe(1);
    expect(getSwordHeartLevelFromPoints(50)).toBe(4); // 默认开局 50
    expect(getSwordHeartLevelFromPoints(55)).toBe(5);
    expect(getSwordHeartLevelFromPoints(94)).toBe(9);
    expect(getSwordHeartLevelFromPoints(95)).toBe(10);
    expect(getSwordHeartLevelFromPoints(200)).toBe(10);
  });

  it('剑心等级达到 5/10 时解锁技能池并给出里程碑属性加成', () => {
    const lv4 = getSwordHeartStatus(50);
    expect(lv4.unlockedSkills).toEqual([]);
    expect(lv4.statBonus.attack).toBe(5); // 3 级里程碑：攻击 +5

    const lv5 = getSwordHeartStatus(55);
    expect(lv5.unlockedSkills).toContain('remote_sword_qi');
    expect(lv5.unlockedSkills).not.toContain('sword_domain');
    expect(lv5.statBonus.attack).toBe(15); // 5+10

    const lv10 = getSwordHeartStatus(100);
    expect(lv10.unlockedSkills).toEqual(expect.arrayContaining(['remote_sword_qi', 'sword_domain']));
    expect(lv10.statBonus.attack).toBe(55);
    expect(lv10.statBonus.critRate).toBeCloseTo(0.15);
    expect(lv10.statBonus.critDamage).toBeCloseTo(0.5);
    expect(lv10.nextLevelPoints).toBeNull();
  });

  it('createStorySwordHeart 不触发升级事件且阵营随道德变化', () => {
    const sys = createStorySwordHeart(55, 20);
    expect(sys.getLevel()).toBe(5);
    expect(sys.getAlignment()).toBe('righteous');
    expect(alignmentFromMorality(-20)).toBe('demonic');
    expect(alignmentFromMorality(0)).toBe('neutral');
  });
});

describe('剧情成长：羁绊好感', () => {
  it('好感等级/档位与阈值一致', () => {
    expect(getBondLevel(0)).toBe('stranger');
    expect(getBondLevel(20)).toBe('acquaintance');
    expect(getBondLevel(60)).toBe('close_friend');
    expect(getBondLevel(100)).toBe('soulmate');
    expect(getBondTier(0)).toBe(0);
    expect(getBondTier(19)).toBe(0);
    expect(getBondTier(40)).toBe(2);
    expect(getBondTier(100)).toBe(5);
  });

  it('getBondViews 返回角色关系与已解锁羁绊事件', () => {
    const views = getBondViews({ xiaohan: 65 });
    const xiaohan = views.find((v) => v.id === 'xiaohan')!;
    expect(xiaohan.levelName).toBe('挚友');
    expect(xiaohan.unlockedEvents.map((e) => e.title)).toEqual(['冷面之下', '剑心相照']);
    expect(xiaohan.nextEvent?.title).toBe('生死同门');
    // 未在好感表里的角色回退到默认值，不报错
    const unknown = views.find((v) => v.id === 'yaotong')!;
    expect(unknown.value).toBe(0);
    expect(unknown.unlockedEvents).toEqual([]);
  });

  it('羁绊档位累加为战斗加成，总档位上限 20', () => {
    expect(computeBondBonus({})).toEqual({
      maxHp: 0,
      maxMp: 0,
      attack: 0,
      defense: 0,
      speed: 0,
      critRate: 0,
      critDamage: 0,
    });
    const bonus = computeBondBonus({ xiaohan: 40, hongxiao: 20 });
    // 2 + 1 = 3 档
    expect(bonus.maxHp).toBe(9);
    expect(bonus.maxMp).toBe(6);
    expect(bonus.attack).toBe(1);
    expect(bonus.defense).toBe(1);
    expect(bonus.critRate).toBeCloseTo(0.015);

    const capped = computeBondBonus({
      xiaohan: 100, hongxiao: 100, moyan: 100, baizhi: 100, xuetuan: 100,
      yunshen: 100, chen_meimei: 100, li_shixiong: 100, yaotong: 100,
    });
    expect(capped.maxHp).toBe(60); // 20 档 * 3
  });
});

describe('剧情成长：境界与战斗属性', () => {
  it('等级映射到境界阶段并提供递增属性加成', () => {
    expect(getRealmForLevel(1)).toEqual({ realm: 'lienqi', stage: 1 });
    expect(getRealmForLevel(4)).toEqual({ realm: 'lienqi', stage: 2 });
    expect(getRealmForLevel(9)).toEqual({ realm: 'zhuji', stage: 1 });
    expect(getRealmForLevel(12)).toEqual({ realm: 'jindan', stage: 1 });
    expect(getRealmForLevel(15)).toEqual({ realm: 'yuanying', stage: 1 });

    expect(createRealmForLevel(1).getStatBonuses()).toEqual({
      maxHp: 0, maxMp: 0, attack: 0, defense: 0, speed: 0,
    });
    const lv12 = createRealmForLevel(12).getStatBonuses();
    // 炼气 3 阶段 + 筑基 3 阶段全部完成
    expect(lv12.maxHp).toBe(3 * 20 + 3 * 50);
    expect(lv12.attack).toBe(3 * 5 + 3 * 12);
    expect(lv12.defense).toBe(3 * 3 + 3 * 8);
  });

  it('computeStoryCombatBonus 汇总剑心、羁绊、境界三类加成', () => {
    const bonus = computeStoryCombatBonus({
      swordHeartPoints: 55,
      affinity: { xiaohan: 40 },
      level: 4,
      morality: 0,
    });
    // 剑心 Lv5 attack+15 critRate+0.05；羁绊 2 档 maxHp+6 attack+1 critRate+0.01；境界 lv4 lienqi 1 阶段完成
    const realm = createRealmForLevel(4).getStatBonuses();
    expect(bonus.attack).toBe(15 + 1 + realm.attack);
    expect(bonus.maxHp).toBe(6 + realm.maxHp);
    expect(bonus.critRate).toBeCloseTo(0.05 + 0.01);
  });

  it('buildBattleStats 输出暴击字段并叠加装备/剧情加成，生命被上限钳制', () => {
    const p = createDefaultProfile();
    p.hp = 50;
    const stats = buildBattleStats(
      p,
      { attack: 5, critRate: 5, critDamage: 10 },
      { maxHp: 20, attack: 3, critRate: 0.05, critDamage: 0.2 }
    );
    expect(stats.attack).toBe(p.attack + 5 + 3);
    expect(stats.maxHp).toBe(p.maxHp + 20);
    expect(stats.hp).toBe(50);
    expect(stats.critRate).toBeCloseTo(0.05 + 0.05 + 0.05);
    expect(stats.critDamage).toBeCloseTo(1.5 + 0.1 + 0.2);
    // 技能池包含通过存档/剧情解锁的技能
    p.skills.push('remote_sword_qi');
    const withSkill = buildBattleStats(p);
    expect(withSkill.skills).toContain('remote_sword_qi');
    expect(withSkill.critRate).toBeCloseTo(0.05);
    expect(withSkill.critDamage).toBeCloseTo(1.5);
  });
});
