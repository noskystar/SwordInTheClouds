import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  BattleSystem,
  matchComboSequence,
  isComboReady,
  resolveCompanions,
  type ComboContext,
  type PlayerBattleStats,
} from '../src/systems/battle-system';
import type {
  BattleEvent,
  ComboSkillData,
  CompanionData,
  EnemyData,
  SkillData,
} from '../src/types/battle';
import comboSkillsData from '../src/data/combo-skills.json';
import companionsData from '../src/data/companions.json';
import battleGroupsData from '../src/data/battle-groups.json';
import skillsData from '../src/data/skills.json';

// ---------- Shipped data ----------

const REAL_COMBOS = comboSkillsData as unknown as ComboSkillData[];
const REAL_COMPANIONS = companionsData as unknown as CompanionData[];
const REAL_SKILLS = skillsData as unknown as SkillData[];
const XUETUAN = REAL_COMPANIONS.find((c) => c.id === 'xuetuan')!;
const COMBO = {
  metalWood: REAL_COMBOS.find((c) => c.id === 'metal_wood_combo')!,
  fireWater: REAL_COMBOS.find((c) => c.id === 'fire_water_combo')!,
  earthMetal: REAL_COMBOS.find((c) => c.id === 'earth_metal_combo')!,
};

type ComboTriggeredEvent = Extract<BattleEvent, { type: 'combo_triggered' }>;
type DamageDealtEvent = Extract<BattleEvent, { type: 'damage_dealt' }>;

// ---------- Helpers ----------

let originalRandom: typeof Math.random;

function mockRandom(values: number[]) {
  let i = 0;
  Math.random = () => {
    const v = values[i % values.length];
    i += 1;
    return v;
  };
}

beforeEach(() => {
  originalRandom = Math.random;
  // 默认固定 0.5：浮动 1.0、不暴击、敌人不偏向同伴，便于精确断言。
  mockRandom([0.5]);
});

afterEach(() => {
  Math.random = originalRandom;
  vi.restoreAllMocks();
});

function makePlayer(overrides: Partial<PlayerBattleStats> = {}): PlayerBattleStats {
  return {
    id: 'player',
    name: '测试弟子',
    level: 1,
    maxHp: 300,
    maxMp: 300,
    attack: 20,
    defense: 10,
    speed: 100,
    element: 'metal',
    skills: ['slash_metal', 'flame_burst', 'stone_slam', 'heal_spring'],
    color: 0x4a90d9,
    ...overrides,
  };
}

function makeEnemy(overrides: Partial<EnemyData> = {}): EnemyData {
  return {
    id: 'dummy',
    name: '试炼木桩',
    level: 1,
    maxHp: 500,
    maxMp: 10,
    attack: 1,
    defense: 8,
    speed: 1,
    element: 'water',
    expReward: 0,
    dropItems: [],
    skills: [],
    color: 0x884422,
    ...overrides,
  };
}

interface BattleSetup {
  player?: Partial<PlayerBattleStats>;
  enemy?: Partial<EnemyData>;
  extraEnemies?: EnemyData[];
  companions?: CompanionData[];
}

function setupBattle(setup: BattleSetup = {}) {
  const player = makePlayer(setup.player);
  const enemy = makeEnemy(setup.enemy);
  const companions = setup.companions ?? [];
  const bs = new BattleSystem(
    player,
    [enemy, ...(setup.extraEnemies ?? [])],
    REAL_SKILLS,
    REAL_COMBOS,
    companions
  );
  bs.startBattle();
  return { bs, playerId: player.id, enemyId: bs.getAliveEnemies()[0].id };
}

function recordEvents(bs: BattleSystem): BattleEvent[] {
  const events: BattleEvent[] = [];
  for (const name of ['combo_triggered', 'damage_dealt', 'buff_applied', 'buff_removed', 'entity_defeated', 'battle_ended']) {
    bs.on(name, (event: BattleEvent) => events.push(event));
  }
  return events;
}

function comboEvents(events: BattleEvent[]): ComboTriggeredEvent[] {
  return events.filter((e): e is ComboTriggeredEvent => e.type === 'combo_triggered');
}

// ==========================================================================
// 1. 合击条件纯函数
// ==========================================================================

describe('combo condition helpers', () => {
  it('matches required elements as an ordered subsequence', () => {
    expect(matchComboSequence(['metal', 'wood'], ['metal', 'wood'])).toEqual([0, 1]);
    expect(matchComboSequence(['metal', 'wood'], ['metal', 'fire', 'wood'])).toEqual([0, 2]);
    expect(matchComboSequence(['metal', 'wood'], ['wood', 'metal'])).toBeNull();
    expect(matchComboSequence(['metal', 'wood'], ['metal', 'earth'])).toBeNull();
    expect(matchComboSequence(['earth', 'metal'], ['wood', 'earth', 'water', 'metal'])).toEqual([1, 3]);
    expect(matchComboSequence([], ['fire'])).toEqual([]);
  });

  it('exposes the three shipped combos with the documented condition structure', () => {
    expect(REAL_COMBOS.map((c) => c.name)).toEqual(['金木交辉', '水火相济', '土生金锐']);
    expect(COMBO.metalWood.condition).toEqual({ requiredElements: ['metal', 'wood'], minSwordIntent: 30 });
    expect(COMBO.fireWater.condition).toEqual({ requiredElements: ['fire', 'water'], minSwordIntent: 40 });
    expect(COMBO.earthMetal.condition).toEqual({
      requiredElements: ['earth', 'metal'],
      requiredBuffs: ['def_up'],
      minSwordIntent: 20,
    });
  });

  it('requires the sword intent threshold', () => {
    const base: ComboContext = { elementSequence: ['metal', 'wood'], swordIntent: 30, buffs: [] };
    expect(isComboReady(COMBO.metalWood, base)).toBe(true);
    expect(isComboReady(COMBO.metalWood, { ...base, swordIntent: 29 })).toBe(false);
    expect(isComboReady(COMBO.metalWood, { ...base, swordIntent: 0 })).toBe(false);
    expect(isComboReady(COMBO.fireWater, { elementSequence: ['fire', 'water'], swordIntent: 40, buffs: [] })).toBe(true);
    expect(isComboReady(COMBO.fireWater, { elementSequence: ['fire', 'water'], swordIntent: 39, buffs: [] })).toBe(false);
  });

  it('requires the element sequence to be present and ordered', () => {
    expect(isComboReady(COMBO.metalWood, { elementSequence: ['wood', 'metal'], swordIntent: 100, buffs: [] })).toBe(false);
    expect(isComboReady(COMBO.metalWood, { elementSequence: ['metal'], swordIntent: 100, buffs: [] })).toBe(false);
    expect(isComboReady(COMBO.metalWood, { elementSequence: ['metal', 'fire', 'wood'], swordIntent: 30, buffs: [] })).toBe(true);
    expect(isComboReady(COMBO.fireWater, { elementSequence: ['water', 'fire'], swordIntent: 100, buffs: [] })).toBe(false);
    expect(isComboReady(COMBO.fireWater, { elementSequence: ['fire', 'earth', 'water'], swordIntent: 100, buffs: [] })).toBe(true);
  });

  it('requires every buff listed in requiredBuffs', () => {
    const ready: ComboContext = { elementSequence: ['earth', 'metal'], swordIntent: 20, buffs: ['def_up'] };
    expect(isComboReady(COMBO.earthMetal, ready)).toBe(true);
    expect(isComboReady(COMBO.earthMetal, { ...ready, buffs: [] })).toBe(false);
    expect(isComboReady(COMBO.earthMetal, { ...ready, buffs: ['atk_up', 'spd_up'] })).toBe(false);
    expect(isComboReady(COMBO.earthMetal, { ...ready, buffs: ['def_up', 'atk_up'] })).toBe(true);
    expect(isComboReady(COMBO.earthMetal, { ...ready, swordIntent: 19 })).toBe(false);
    // 不带 requiredBuffs 的合击不受其它 buff 影响
    expect(isComboReady(COMBO.metalWood, { elementSequence: ['metal', 'wood'], swordIntent: 30, buffs: ['atk_down'] })).toBe(true);
  });
});

// ==========================================================================
// 2. 战斗内合击结算
// ==========================================================================

describe('combo triggers in battle', () => {
  it('triggers 金木交辉 after 金锋斩 → 雪团藤蔓缚 → 玩家追击, then consumes the sequence', () => {
    mockRandom([0.5]);
    const { bs, playerId, enemyId } = setupBattle({ enemy: { element: 'water', maxHp: 500 }, companions: [XUETUAN] });
    const events = recordEvents(bs);
    const player = bs.getPlayer();
    const enemy = bs.getEntity(enemyId)!;

    // 玩家：金系技能 金锋斩（25 + 20 - 8 = 37），剑意 +10
    bs.executeAction(playerId, { type: 'skill', skillId: 'slash_metal', targetId: enemyId });
    expect(enemy.hp).toBe(500 - 37);
    expect(bs.getComboContext().elementSequence).toEqual(['metal']);
    expect(player.swordIntent).toBe(10);

    // 雪团识别出金系起手，自动用木系藤蔓缚衔接（20 + 12 - 8 = 24）
    const companionAction = bs.getCompanionAction('xuetuan');
    expect(companionAction).toMatchObject({ type: 'skill', skillId: 'vine_bind', targetId: enemyId });
    bs.executeAction('xuetuan', companionAction);
    expect(enemy.hp).toBe(500 - 37 - 24);
    expect(bs.getComboContext().elementSequence).toEqual(['metal', 'wood']);
    expect(player.swordIntent).toBe(15);
    // 合击只在玩家行动中结算，同伴自己的行动不触发
    expect(comboEvents(events)).toHaveLength(0);

    // 玩家普攻（32）：剑意 15 + 10 + 5 = 30，恰好满足门槛 → 金木交辉（50 + 20 - 8 = 62）
    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    const combos = comboEvents(events);
    expect(combos).toHaveLength(1);
    expect(combos[0]).toMatchObject({
      comboId: 'metal_wood_combo',
      targetId: enemyId,
      damage: 62,
      isCritical: false,
      entityIds: [playerId, 'xuetuan'],
    });
    expect(enemy.hp).toBe(500 - 37 - 24 - 32 - 62);
    // 序列已被消耗，避免同一套连招反复触发
    expect(bs.getComboContext().elementSequence).toEqual([]);
    expect(player.swordIntent).toBe(35); // 30 + 合击伤害回馈 5

    // 再普攻一次：不会重复触发
    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    expect(comboEvents(events)).toHaveLength(1);
    expect(enemy.hp).toBe(500 - 37 - 24 - 32 - 62 - 32);
  });

  it('does not trigger below the sword intent threshold and keeps the sequence for later', () => {
    mockRandom([0.5]);
    const { bs, playerId, enemyId } = setupBattle({ enemy: { element: 'water', maxHp: 500 }, companions: [XUETUAN] });
    const events = recordEvents(bs);
    const player = bs.getPlayer();
    const enemy = bs.getEntity(enemyId)!;

    bs.executeAction(playerId, { type: 'skill', skillId: 'slash_metal', targetId: enemyId });
    bs.executeAction('xuetuan', bs.getCompanionAction('xuetuan')); // 藤蔓缚
    expect(bs.getComboContext().elementSequence).toEqual(['metal', 'wood']);

    // 人为压低剑意：普攻 +15 → 15 < 30，不触发且不消耗序列
    player.swordIntent = 0;
    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    expect(comboEvents(events)).toHaveLength(0);
    expect(bs.getComboContext().elementSequence).toEqual(['metal', 'wood']);
    expect(enemy.hp).toBe(500 - 37 - 24 - 32);

    // 补足剑意后，下一次进攻行动触发
    player.swordIntent = 30;
    bs.executeAction(playerId, { type: 'attack', targetId: enemyId }); // 30 + 15 = 45 ≥ 30
    const combos = comboEvents(events);
    expect(combos).toHaveLength(1);
    expect(combos[0]).toMatchObject({ comboId: 'metal_wood_combo', damage: 62 });
    expect(enemy.hp).toBe(500 - 37 - 24 - 32 - 32 - 62);
  });

  it('does not fire on defensive actions; the next offensive action can still trigger it', () => {
    mockRandom([0.5]);
    const { bs, playerId, enemyId } = setupBattle({ enemy: { element: 'water', maxHp: 500 }, companions: [XUETUAN] });
    const events = recordEvents(bs);
    const player = bs.getPlayer();

    bs.executeAction(playerId, { type: 'skill', skillId: 'slash_metal', targetId: enemyId });
    bs.executeAction('xuetuan', bs.getCompanionAction('xuetuan'));
    player.swordIntent = 30;

    bs.executeAction(playerId, { type: 'defend' });
    expect(comboEvents(events)).toHaveLength(0);
    expect(bs.getComboContext().elementSequence).toEqual(['metal', 'wood']);

    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    expect(comboEvents(events)).toHaveLength(1);
  });

  it('triggers 水火相济 after 烈焰爆 → 雪团水涛涌 → 玩家追击 (swordIntent ≥ 40)', () => {
    mockRandom([0.5]);
    const { bs, playerId, enemyId } = setupBattle({ enemy: { element: 'wood', maxHp: 500 }, companions: [XUETUAN] });
    const events = recordEvents(bs);
    const player = bs.getPlayer();
    const enemy = bs.getEntity(enemyId)!;

    // 烈焰爆（35 + 20 - 8 = 47），剑意 +10（此时 <20，雪团不会先放守御）
    bs.executeAction(playerId, { type: 'skill', skillId: 'flame_burst', targetId: enemyId });
    expect(enemy.hp).toBe(500 - 47);
    expect(bs.getComboContext().elementSequence).toEqual(['fire']);
    expect(player.swordIntent).toBe(10);

    // 雪团用克水的火系起手 → 自动选水涛涌（18 + 12 - 8 = 22）
    const companionAction = bs.getCompanionAction('xuetuan');
    expect(companionAction).toMatchObject({ type: 'skill', skillId: 'tidal_wave' });
    bs.executeAction('xuetuan', companionAction);
    expect(enemy.hp).toBe(500 - 47 - 22);
    expect(bs.getComboContext().elementSequence).toEqual(['fire', 'water']);
    expect(player.swordIntent).toBe(15);
    expect(comboEvents(events)).toHaveLength(0);

    // 第一次追击：剑意 15 + 15 = 30 < 40 → 不触发（金属克木：32 × 1.3 = 41）
    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    expect(comboEvents(events)).toHaveLength(0);
    expect(enemy.hp).toBe(500 - 47 - 22 - 41);

    // 第二次追击：剑意 30 + 15 = 45 ≥ 40 → 水火相济（55 + 20 - 8 = 67）
    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    const combos = comboEvents(events);
    expect(combos).toHaveLength(1);
    expect(combos[0]).toMatchObject({
      comboId: 'fire_water_combo',
      targetId: enemyId,
      damage: 67,
      entityIds: [playerId, 'xuetuan'],
    });
    expect(enemy.hp).toBe(500 - 47 - 22 - 41 - 41 - 67);
  });

  it('triggers 土生金锐 after 雪团灵狐守御(土 + 防御↑) → 玩家金锋斩', () => {
    mockRandom([0.5]);
    const { bs, playerId, enemyId } = setupBattle({ enemy: { element: 'earth', maxHp: 500 }, companions: [XUETUAN] });
    const events = recordEvents(bs);
    const player = bs.getPlayer();
    const enemy = bs.getEntity(enemyId)!;
    const companion = bs.getEntity('xuetuan')!;

    // 两次普攻蓄剑意：金属克土？不，土生金，金 vs 土为 1.0：32 + 32 = 64；剑意 15 + 15 = 30
    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    expect(enemy.hp).toBe(500 - 64);
    expect(bs.getComboContext().elementSequence).toEqual([]);
    expect(player.swordIntent).toBe(30);

    // 雪团见玩家剑意足够且缺少防御↑ → 土系支援技 灵狐守御（给全体己方 防御↑ 3 回合）
    const supportAction = bs.getCompanionAction('xuetuan');
    expect(supportAction).toEqual({ type: 'skill', skillId: 'spirit_earth_ward' });
    bs.executeAction('xuetuan', supportAction);
    expect(bs.getComboContext().elementSequence).toEqual(['earth']);
    expect(player.buffs.find((b) => b.type === 'def_up')).toMatchObject({ value: 8, duration: 3 });
    expect(companion.buffs.some((b) => b.type === 'def_up')).toBe(true);
    expect(bs.getEffectiveStat(player, 'defense')).toBe(18); // 10 + 8
    expect(comboEvents(events)).toHaveLength(0);

    // 玩家金锋斩（25 + 20 - 8 = 37）：earth → metal 序列 + 防御↑ + 剑意 40 ≥ 20 → 土生金锐（45 + 20 - 8 = 57）
    bs.executeAction(playerId, { type: 'skill', skillId: 'slash_metal', targetId: enemyId });
    const combos = comboEvents(events);
    expect(combos).toHaveLength(1);
    expect(combos[0]).toMatchObject({
      comboId: 'earth_metal_combo',
      targetId: enemyId,
      damage: 57,
      entityIds: [playerId, 'xuetuan'],
    });
    expect(enemy.hp).toBe(500 - 64 - 37 - 57);
    expect(bs.getComboContext().elementSequence).toEqual([]);
    // 合击后防御↑ 仍在生效
    expect(bs.getEffectiveStat(player, 'defense')).toBe(18);
  });

  it('requires def_up for 土生金锐 and lets a later buff enable the next offensive action', () => {
    mockRandom([0.5]);
    const { bs, playerId, enemyId } = setupBattle({
      player: { skills: ['stone_slam', 'slash_metal'] },
      enemy: { element: 'earth', maxHp: 800 },
    });
    const events = recordEvents(bs);
    const enemy = bs.getEntity(enemyId)!;

    // 岩崩击（30 + 20 - 8 = 42）→ 金锋斩（37），剑意 10 → 20，序列 earth → metal 已就绪
    bs.executeAction(playerId, { type: 'skill', skillId: 'stone_slam', targetId: enemyId });
    expect(bs.getComboContext().elementSequence).toEqual(['earth']);
    bs.executeAction(playerId, { type: 'skill', skillId: 'slash_metal', targetId: enemyId });
    expect(bs.getComboContext().elementSequence).toEqual(['earth', 'metal']);
    // 缺少 requiredBuffs: ['def_up'] → 不触发（即使顺序与剑意都满足）
    expect(comboEvents(events)).toHaveLength(0);
    expect(enemy.hp).toBe(800 - 42 - 37);

    // 别的 buff 不算数；防御动作也不触发
    bs.applyBuff(playerId, { type: 'spd_up', value: 10, duration: 3, sourceId: playerId });
    bs.executeAction(playerId, { type: 'defend' });
    expect(comboEvents(events)).toHaveLength(0);

    // 补上防御↑（例如雪团支援）后，下一次进攻行动即可触发
    bs.applyBuff(playerId, { type: 'def_up', value: 8, duration: 3, sourceId: 'xuetuan' });
    bs.executeAction(playerId, { type: 'attack', targetId: enemyId }); // 普攻 32
    const combos = comboEvents(events);
    expect(combos).toHaveLength(1);
    expect(combos[0]).toMatchObject({ comboId: 'earth_metal_combo', targetId: enemyId, damage: 57 });
    expect(enemy.hp).toBe(800 - 42 - 37 - 32 - 57);
  });

  it('also lets the player chain 水火相济 alone (烈焰爆 → 甘露回春)', () => {
    mockRandom([0.5]);
    const { bs, playerId, enemyId } = setupBattle({ enemy: { element: 'wood', maxHp: 500 } });
    const events = recordEvents(bs);
    const player = bs.getPlayer();
    const enemy = bs.getEntity(enemyId)!;
    player.swordIntent = 40;

    // 烈焰爆：47，剑意 50；此时只有 fire，不满足 fire → water
    bs.executeAction(playerId, { type: 'skill', skillId: 'flame_burst', targetId: enemyId });
    expect(bs.getComboContext().elementSequence).toEqual(['fire']);
    expect(comboEvents(events)).toHaveLength(0);

    // 甘露回春（水系自疗技能，回 40 + 1×2 = 42）补上 water，当场触发合击（67）
    player.hp = 50;
    bs.executeAction(playerId, { type: 'skill', skillId: 'heal_spring' });
    expect(player.hp).toBe(50 + 42);
    expect(bs.getComboContext().elementSequence).toEqual([]);
    const combos = comboEvents(events);
    expect(combos).toHaveLength(1);
    expect(combos[0]).toMatchObject({
      comboId: 'fire_water_combo',
      targetId: enemyId,
      damage: 67,
      entityIds: [playerId],
    });
    expect(enemy.hp).toBe(500 - 47 - 67);
  });

  it('skips combo resolution when the triggering blow already ended the battle', () => {
    mockRandom([0.5]);
    const { bs, playerId, enemyId } = setupBattle({ enemy: { element: 'water', maxHp: 500 }, companions: [XUETUAN] });
    const events = recordEvents(bs);
    const enemy = bs.getEntity(enemyId)!;
    const player = bs.getPlayer();

    // 先凑齐 metal → wood 序列：金锋斩(37) → 藤蔓缚(24)
    bs.executeAction(playerId, { type: 'skill', skillId: 'slash_metal', targetId: enemyId });
    bs.executeAction('xuetuan', bs.getCompanionAction('xuetuan'));
    expect(bs.getComboContext().elementSequence).toEqual(['metal', 'wood']);
    player.swordIntent = 30;

    // 敌人只剩 1 点生命：玩家追击直接终结战斗，不再追加合击结算
    enemy.hp = 1;
    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    expect(enemy.hp).toBe(0);
    expect(bs.getBattleResult()).toBe('victory');
    expect(comboEvents(events)).toHaveLength(0);
    // 战斗已结束，被消耗的不是序列而是战斗本身（序列仍留在历史中，但无后续行动）
    expect(bs.getComboContext().elementSequence).toEqual(['metal', 'wood']);
  });
});

// ==========================================================================
// 3. 暴击
// ==========================================================================

describe('critical hits', () => {
  it('turns the top 10% of the damage roll into a 1.5x critical hit', () => {
    mockRandom([0.5]);
    const { bs, enemyId } = setupBattle({ enemy: { element: 'water', maxHp: 500 } });
    const player = bs.getPlayer();
    const enemy = bs.getEntity(enemyId)!;
    expect(bs.calculateDamage(player, enemy, 20, 'metal')).toBe(32); // 20 + 20 - 8 = 32，浮动 1.0

    mockRandom([0.95]);
    // 32 × 浮动 1.09 = 34.88 → 34；落入最高 10% → 暴击 ×1.5 → 51
    expect(bs.calculateDamage(player, enemy, 20, 'metal')).toBe(51);

    mockRandom([0.89]);
    // 未达 0.9 门槛：32 × 1.078 = 34.496 → 34，不暴击
    expect(bs.calculateDamage(player, enemy, 20, 'metal')).toBe(34);
  });

  it('emits isCritical on damage_dealt when the player crits', () => {
    mockRandom([0.95]);
    const { bs, playerId, enemyId } = setupBattle({ enemy: { element: 'water', maxHp: 500 } });
    const events = recordEvents(bs);

    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    const dmg = events.find((e): e is DamageDealtEvent => e.type === 'damage_dealt')!;
    expect(dmg).toMatchObject({ sourceId: playerId, targetId: enemyId, damage: 51, isCritical: true });
    expect(bs.getEntity(enemyId)!.hp).toBe(500 - 51);
  });

  it('lets enemies crit at their lower 5% rate and keeps non-crits at isCritical false', () => {
    // 敌方 15 + 15 - 10 = 20；木克金为 0.7 → 14
    mockRandom([0.97]);
    const crit = setupBattle({
      player: { element: 'metal', maxHp: 300, defense: 10 },
      enemy: { element: 'wood', attack: 15, maxHp: 500 },
    });
    const critEvents = recordEvents(crit.bs);
    crit.bs.executeAction(crit.enemyId, { type: 'attack', targetId: crit.playerId });
    // 14 × 浮动 1.094 = 15.316 → 15；0.97 ≥ 0.95 → 暴击 ×1.5 → 22
    const critDmg = critEvents.find((e): e is DamageDealtEvent => e.type === 'damage_dealt')!;
    expect(critDmg).toMatchObject({ targetId: crit.playerId, damage: 22, isCritical: true });
    expect(crit.bs.getPlayer().hp).toBe(300 - 22);

    mockRandom([0.5]);
    const normal = setupBattle({
      player: { element: 'metal', maxHp: 300, defense: 10 },
      enemy: { element: 'wood', attack: 15, maxHp: 500 },
    });
    const normalEvents = recordEvents(normal.bs);
    normal.bs.executeAction(normal.enemyId, { type: 'attack', targetId: normal.playerId });
    const normalDmg = normalEvents.find((e): e is DamageDealtEvent => e.type === 'damage_dealt')!;
    expect(normalDmg).toMatchObject({ targetId: normal.playerId, damage: 14, isCritical: false });
    expect(normal.bs.getPlayer().hp).toBe(300 - 14);
  });
});

// ==========================================================================
// 4. Buff / Debuff 参与实际计算
// ==========================================================================

describe('buff / debuff calculation', () => {
  it('applies atk_up / atk_down to outgoing attack damage', () => {
    mockRandom([0.5]);
    const { bs, playerId, enemyId } = setupBattle({ enemy: { element: 'water', maxHp: 500, defense: 8 } });
    const enemy = bs.getEntity(enemyId)!;

    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    expect(enemy.hp).toBe(500 - 32); // 20 + 20 - 8

    bs.applyBuff(playerId, { type: 'atk_up', value: 10, duration: 3, sourceId: playerId });
    expect(bs.getEffectiveStat(bs.getPlayer(), 'attack')).toBe(30);
    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    expect(enemy.hp).toBe(500 - 32 - 42); // 20 + 30 - 8

    bs.applyBuff(playerId, { type: 'atk_down', value: 5, duration: 3, sourceId: enemyId });
    expect(bs.getEffectiveStat(bs.getPlayer(), 'attack')).toBe(25);
    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    expect(enemy.hp).toBe(500 - 32 - 42 - 37); // 20 + 25 - 8
  });

  it('applies atk_up / atk_down to skill damage too', () => {
    mockRandom([0.5]);
    const { bs, playerId } = setupBattle({ enemy: { element: 'water', maxHp: 500, defense: 8 } });
    const enemy = bs.getEntity(enemyIdOf(bs))!;

    bs.applyBuff(playerId, { type: 'atk_up', value: 10, duration: 3, sourceId: playerId });
    // 金锋斩：25 + 30 - 8 = 47
    bs.executeAction(playerId, { type: 'skill', skillId: 'slash_metal', targetId: enemy.id });
    expect(enemy.hp).toBe(500 - 47);
  });

  it('applies def_up / def_down / atk_down to incoming damage', () => {
    mockRandom([0.5]);
    const { bs, playerId, enemyId } = setupBattle({
      player: { element: 'earth' },
      enemy: { element: 'earth', attack: 15, maxHp: 500 },
    });
    const player = bs.getPlayer();
    const enemy = bs.getEntity(enemyId)!;
    const hit = () => bs.calculateDamage(enemy, player, enemy.attack, enemy.element);
    expect(hit()).toBe(20); // 15 + 15 - 10，土 vs 土 1.0

    bs.applyBuff(playerId, { type: 'def_up', value: 10, duration: 3, sourceId: playerId });
    expect(bs.getEffectiveStat(player, 'defense')).toBe(20);
    expect(hit()).toBe(10); // 15 + 15 - 20

    bs.applyBuff(playerId, { type: 'def_down', value: 5, duration: 3, sourceId: enemyId });
    expect(bs.getEffectiveStat(player, 'defense')).toBe(15);
    expect(hit()).toBe(15); // 15 + 15 - 15

    bs.applyBuff(enemyId, { type: 'atk_down', value: 5, duration: 3, sourceId: playerId });
    expect(bs.getEffectiveStat(enemy, 'attack')).toBe(10);
    expect(hit()).toBe(10); // 15 + 10 - 15
  });

  it('makes spd_up / spd_down change ATB fill speed', () => {
    const base = setupBattle({ player: { speed: 100 } });
    base.bs.tick(100);
    expect(base.bs.getPlayer().atbGauge).toBe(100);

    const hasted = setupBattle({ player: { speed: 100 } });
    hasted.bs.applyBuff(hasted.playerId, { type: 'spd_up', value: 50, duration: 3, sourceId: hasted.playerId });
    hasted.bs.tick(100);
    expect(hasted.bs.getPlayer().atbGauge).toBe(150); // (100 + 50) × 100 × 0.01

    const slowed = setupBattle({ player: { speed: 100 } });
    slowed.bs.applyBuff(slowed.playerId, { type: 'spd_down', value: 40, duration: 3, sourceId: 'enemy' });
    slowed.bs.tick(100);
    expect(slowed.bs.getPlayer().atbGauge).toBe(60); // (100 - 40) × 100 × 0.01
  });

  it('expires buffs at turn start and restores base stats', () => {
    const { bs, playerId } = setupBattle({ player: { defense: 10, speed: 100 } });
    bs.applyBuff(playerId, { type: 'def_up', value: 10, duration: 1, sourceId: playerId });
    expect(bs.getEffectiveStat(bs.getPlayer(), 'defense')).toBe(20);

    bs.tick(2000); // 回合开始：回合数 1 → 0，移除
    expect(bs.getPlayer().buffs).toHaveLength(0);
    expect(bs.getEffectiveStat(bs.getPlayer(), 'defense')).toBe(10);
  });

  it('clamps effective stats to at least 1', () => {
    const { bs, playerId } = setupBattle();
    bs.applyBuff(playerId, { type: 'atk_down', value: 999, duration: 3, sourceId: 'enemy' });
    bs.applyBuff(playerId, { type: 'def_down', value: 999, duration: 3, sourceId: 'enemy' });
    expect(bs.getEffectiveStat(bs.getPlayer(), 'attack')).toBe(1);
    expect(bs.getEffectiveStat(bs.getPlayer(), 'defense')).toBe(1);
  });
});

/** Small helper for tests that only need the first enemy entity. */
function enemyIdOf(bs: BattleSystem): string {
  return bs.getAliveEnemies()[0].id;
}

// ==========================================================================
// 5. 同伴参战
// ==========================================================================

describe('companion 雪团', () => {
  it('joins as an ally unit with stats, skills and its exclusive support skill registered', () => {
    const { bs } = setupBattle({ companions: [XUETUAN] });
    const companions = bs.getCompanions();
    expect(companions).toHaveLength(1);
    const xuetuan = companions[0];
    expect(xuetuan).toMatchObject({
      id: 'xuetuan',
      name: '雪团',
      isPlayer: true,
      isCompanion: true,
      hp: XUETUAN.maxHp,
      maxHp: XUETUAN.maxHp,
      mp: XUETUAN.maxMp,
      maxMp: XUETUAN.maxMp,
      element: 'wood',
      attack: XUETUAN.attack,
      defense: XUETUAN.defense,
      speed: XUETUAN.speed,
      spriteKey: 'npc_xuetuan',
      atbGauge: 0,
      isAlive: true,
    });
    expect(xuetuan.skills).toEqual(XUETUAN.skills);
    expect(bs.getSkillData('spirit_earth_ward')).toMatchObject({
      name: '灵狐守御',
      element: 'earth',
      targetType: 'self',
      mpCost: 8,
      power: 0,
    });
    // 同伴属于己方：不会出现在敌人列表里，也不是 getPlayer()
    expect(bs.getAliveEnemies().some((e) => e.id === 'xuetuan')).toBe(false);
    expect(bs.getAliveAllies().map((e) => e.id)).toEqual(['player', 'xuetuan']);
    expect(bs.getPlayer().id).toBe('player');
  });

  it('takes ATB turns as an ally (executing, never waiting_for_player) and auto-acts', () => {
    mockRandom([0.5]);
    const fastXuetuan: CompanionData = { ...XUETUAN, speed: 150 };
    const { bs, playerId, enemyId } = setupBattle({
      player: { speed: 100 },
      enemy: { element: 'water', maxHp: 500, speed: 1 },
      companions: [fastXuetuan],
    });
    const events = recordEvents(bs);

    expect(bs.tick(400)).toBeNull(); // 雪团 600，玩家 400
    expect(bs.tick(300)).toBe('xuetuan'); // 雪团 1050 ≥ 1000
    expect(bs.getTurnState()).toBe('executing');
    expect(bs.getPlayer().atbGauge).toBe(700);

    const action = bs.getCompanionAction('xuetuan');
    expect(action).toMatchObject({ type: 'skill', skillId: 'vine_bind', targetId: enemyId });
    bs.executeAction('xuetuan', action);
    expect(bs.getTurnState()).toBe('idle');
    // 藤蔓缚：20 + 12 - 8 = 24；同伴攻击不触发合击，但敌人受伤仍为玩家累积剑意
    expect(bs.getEntity(enemyId)!.hp).toBe(500 - 24);
    expect(comboEvents(events)).toHaveLength(0);
    expect(bs.getPlayer().swordIntent).toBe(5);

    // 玩家随后照常进入自己的指令回合
    expect(bs.tick(300)).toBe(playerId);
    expect(bs.getTurnState()).toBe('waiting_for_player');
  });

  it('heals itself when badly hurt', () => {
    mockRandom([0.5]);
    const { bs } = setupBattle({ companions: [XUETUAN] });
    const xuetuan = bs.getEntity('xuetuan')!;
    xuetuan.hp = 20; // 20 / 72 ≈ 28% ≤ 45%
    const action = bs.getCompanionAction('xuetuan');
    expect(action).toEqual({ type: 'skill', skillId: 'heal_spring', targetId: 'xuetuan' });
    bs.executeAction('xuetuan', action);
    // 甘露回春：40 + 3×2 = 46
    expect(xuetuan.hp).toBe(20 + 46);
    expect(xuetuan.mp).toBe(XUETUAN.maxMp - 14);
  });

  it('does not accrue sword intent for companions: only the player gains it when enemies take damage', () => {
    mockRandom([0.5]);
    const { bs } = setupBattle({
      companions: [XUETUAN],
      extraEnemies: [
        makeEnemy({ id: 'dummy2', name: '木桩二', maxHp: 500, element: 'water' }),
        makeEnemy({ id: 'dummy3', name: '木桩三', maxHp: 500, element: 'water' }),
      ],
    });
    const intents: Extract<BattleEvent, { type: 'sword_intent_changed' }>[] = [];
    bs.on('sword_intent_changed', (event: BattleEvent) => {
      if (event.type === 'sword_intent_changed') intents.push(event);
    });

    // 水涛涌（18 + 12 - 8 = 22）命中 3 个敌人
    bs.executeAction('xuetuan', { type: 'skill', skillId: 'tidal_wave' });
    expect(bs.getAliveEnemies().every((e) => e.hp === 500 - 22)).toBe(true);
    // 每个敌人受伤给玩家 +5 剑意 → 15；同伴自身不累积剑意
    expect(bs.getPlayer().swordIntent).toBe(15);
    expect(bs.getEntity('xuetuan')!.swordIntent).toBe(0);
    // 剑意事件只针对玩家实体发出（否则战斗场景的剑意条会被同伴值覆盖）
    expect(intents.map((e) => e.entityId)).toEqual(['player', 'player', 'player']);
    expect(intents.map((e) => e.value)).toEqual([5, 10, 15]);
  });

  it('uses its earth support skill when a ready combo needs 防御↑', () => {
    mockRandom([0.5]);
    const { bs } = setupBattle({ companions: [XUETUAN] });
    const player = bs.getPlayer();
    player.swordIntent = 20;
    const action = bs.getCompanionAction('xuetuan');
    expect(action).toEqual({ type: 'skill', skillId: 'spirit_earth_ward' });
    bs.executeAction('xuetuan', action);
    // 土系技能记录进己方五行技能序列，并为全体己方（玩家、雪团）附加防御↑
    expect(bs.getComboContext().elementSequence).toEqual(['earth']);
    expect(player.buffs.find((b) => b.type === 'def_up')).toMatchObject({ value: 8, duration: 3 });
    expect(bs.getEntity('xuetuan')!.buffs.some((b) => b.type === 'def_up')).toBe(true);
    // 玩家已拥有防御↑ 后，不再重复放支援技
    player.swordIntent = 30;
    expect(bs.getCompanionAction('xuetuan')).toMatchObject({ type: 'skill', skillId: 'vine_bind' });
  });

  it('sets up combos by choosing the skill element that completes the sequence', () => {
    mockRandom([0.5]);
    // 金系起手：剑意只有 10（<20，不先放守御）→ 雪团用木系藤蔓缚
    const metalSetup = setupBattle({ companions: [XUETUAN] });
    metalSetup.bs.executeAction(metalSetup.playerId, { type: 'skill', skillId: 'slash_metal', targetId: metalSetup.enemyId });
    expect(metalSetup.bs.getPlayer().swordIntent).toBe(10);
    expect(metalSetup.bs.getCompanionAction('xuetuan')).toMatchObject({
      type: 'skill',
      skillId: 'vine_bind',
      targetId: metalSetup.enemyId,
    });

    // 火系起手 → 雪团用水系水涛涌
    const fireSetup = setupBattle({ companions: [XUETUAN] });
    fireSetup.bs.executeAction(fireSetup.playerId, { type: 'skill', skillId: 'flame_burst', targetId: fireSetup.enemyId });
    expect(fireSetup.bs.getPlayer().swordIntent).toBe(10);
    expect(fireSetup.bs.getCompanionAction('xuetuan')).toMatchObject({ type: 'skill', skillId: 'tidal_wave' });
  });

  it('falls back to AoE when outnumbered, single-target skill otherwise, and basic attack without MP', () => {
    mockRandom([0.5]);
    const two = setupBattle({
      companions: [XUETUAN],
      extraEnemies: [makeEnemy({ id: 'dummy2', name: '木桩二', maxHp: 500, element: 'water' })],
    });
    expect(two.bs.getAliveEnemies()).toHaveLength(2);
    expect(two.bs.getCompanionAction('xuetuan')).toEqual({ type: 'skill', skillId: 'tidal_wave' });

    const one = setupBattle({ companions: [XUETUAN] });
    expect(one.bs.getCompanionAction('xuetuan')).toEqual({ type: 'skill', skillId: 'vine_bind', targetId: one.enemyId });

    const noMp = setupBattle({ companions: [XUETUAN] });
    noMp.bs.getEntity('xuetuan')!.mp = 0;
    expect(noMp.bs.getCompanionAction('xuetuan')).toEqual({ type: 'attack', targetId: noMp.enemyId });
  });

  it('returns defend for non-companions and fallen companions', () => {
    const { bs, playerId } = setupBattle({ companions: [XUETUAN] });
    expect(bs.getCompanionAction(playerId)).toEqual({ type: 'defend' });
    bs.getEntity('xuetuan')!.isAlive = false;
    expect(bs.getCompanionAction('xuetuan')).toEqual({ type: 'defend' });
  });

  it('lets enemies target companions, and a fallen companion does not end the battle', () => {
    mockRandom([0.5]);
    const { bs, playerId, enemyId } = setupBattle({
      player: { attack: 300, maxHp: 300 },
      enemy: { attack: 100, maxHp: 100, element: 'water' },
      companions: [XUETUAN],
    });

    // 敌方 AI：无可用技能时只掷一次目标随机数：0.99 → 己方列表索引 1 = 雪团；0.1 → 索引 0 = 玩家
    mockRandom([0.99]);
    expect(bs.getEnemyAction(enemyId)).toEqual({ type: 'attack', targetId: 'xuetuan' });
    mockRandom([0.1]);
    expect(bs.getEnemyAction(enemyId)).toEqual({ type: 'attack', targetId: playerId });

    // 雪团被击倒：战斗不结束，也不算失败
    const xuetuan = bs.getEntity('xuetuan')!;
    xuetuan.hp = 1;
    mockRandom([0.5]);
    bs.executeAction(enemyId, { type: 'attack', targetId: 'xuetuan' });
    expect(xuetuan.isAlive).toBe(false);
    expect(xuetuan.hp).toBe(0);
    expect(bs.getBattleResult()).toBeUndefined();
    expect(bs.getTurnState()).not.toBe('ended');
    expect(bs.getPlayer().isAlive).toBe(true);
    expect(bs.getAliveAllies().map((e) => e.id)).toEqual([playerId]);

    // 玩家击杀敌人仍可正常胜利
    bs.executeAction(playerId, { type: 'attack', targetId: enemyId });
    expect(bs.getBattleResult()).toBe('victory');
    expect(bs.getRewards()).toBeDefined();
  });
});

// ==========================================================================
// 6. 同伴解析与数据一致性
// ==========================================================================

describe('resolveCompanions', () => {
  it('joins 雪团 only in its configured battle groups (demo battles stay solo)', () => {
    expect(resolveCompanions(REAL_COMPANIONS, { battleGroupId: 'demo_forest' })).toEqual([]);
    expect(resolveCompanions(REAL_COMPANIONS, { battleGroupId: 'ch1_woods' })).toEqual([]);
    expect(resolveCompanions(REAL_COMPANIONS, { battleGroupId: 'ch1_boss_xiaohan_clone' })).toEqual([]);
    expect(resolveCompanions(REAL_COMPANIONS, { battleGroupId: 'ch1_deep_woods' }).map((c) => c.id)).toEqual(['xuetuan']);
    expect(resolveCompanions(REAL_COMPANIONS, { battleGroupId: 'ch1_corruption' }).map((c) => c.id)).toEqual(['xuetuan']);
  });

  it('honours explicit companionIds over the battle group (for overworld flag wiring)', () => {
    expect(
      resolveCompanions(REAL_COMPANIONS, { companionIds: ['xuetuan'], battleGroupId: 'demo_forest' }).map((c) => c.id)
    ).toEqual(['xuetuan']);
    expect(resolveCompanions(REAL_COMPANIONS, { companionIds: [], battleGroupId: 'ch1_deep_woods' })).toEqual([]);
    expect(resolveCompanions(REAL_COMPANIONS, { companionIds: ['missing'] })).toEqual([]);
  });

  it('gates group companions by unlockFlag when story flags are provided', () => {
    expect(resolveCompanions(REAL_COMPANIONS, { battleGroupId: 'ch1_deep_woods', storyFlags: {} })).toEqual([]);
    expect(resolveCompanions(REAL_COMPANIONS, { battleGroupId: 'ch1_deep_woods', storyFlags: { met_xuetuan: false } })).toEqual([]);
    expect(
      resolveCompanions(REAL_COMPANIONS, { battleGroupId: 'ch1_deep_woods', storyFlags: { met_xuetuan: true } }).map((c) => c.id)
    ).toEqual(['xuetuan']);
    // 显式传入时不受 flag 限制
    expect(
      resolveCompanions(REAL_COMPANIONS, { companionIds: ['xuetuan'], storyFlags: {} }).map((c) => c.id)
    ).toEqual(['xuetuan']);
  });

  it('keeps companion data wired to real skills, battle groups and the def_up support buff', () => {
    const skillPool = new Map<string, SkillData>();
    for (const skill of REAL_SKILLS) skillPool.set(skill.id, skill);
    for (const companion of REAL_COMPANIONS) {
      for (const extra of companion.extraSkills ?? []) skillPool.set(extra.id, extra);
    }
    const groups = battleGroupsData as unknown as { id: string; companionIds?: string[] }[];

    for (const companion of REAL_COMPANIONS) {
      for (const skillId of companion.skills) {
        expect(skillPool.has(skillId), `${companion.id} → ${skillId}`).toBe(true);
      }
      for (const groupId of companion.battleGroups ?? []) {
        const group = groups.find((g) => g.id === groupId);
        expect(group, `${companion.id} → ${groupId}`).toBeDefined();
        expect(group!.companionIds ?? []).toContain(companion.id);
      }
    }

    const guard = skillPool.get('spirit_earth_ward')!;
    expect(guard.applyBuffs).toEqual([{ type: 'def_up', value: 8, duration: 3, target: 'allies' }]);
    // 雪团的技能池覆盖金木（木）、水火（水）、土生金锐（土 + 防御↑）三条合击所需元素
    const elements = new Set(companionSkillElements(XUETUAN, skillPool));
    expect(elements.has('wood')).toBe(true);
    expect(elements.has('water')).toBe(true);
    expect(elements.has('earth')).toBe(true);
  });
});

function companionSkillElements(companion: CompanionData, pool: Map<string, SkillData>): string[] {
  return companion.skills
    .map((id) => pool.get(id)?.element)
    .filter((element): element is NonNullable<typeof element> => element !== undefined);
}
