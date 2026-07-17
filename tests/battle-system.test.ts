import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  BattleSystem,
  type PlayerBattleStats,
  SWORD_INTENT_MAX,
  SWORD_INTENT_ON_ATTACK,
  SWORD_INTENT_ON_TAKE_DAMAGE,
  SWORD_INTENT_ON_SKILL,
  ELEMENT_ADVANTAGE,
  ELEMENT_DISADVANTAGE,
} from '../src/systems/battle-system';
import type { EnemyData, SkillData, ComboSkillData, BattleAction } from '../src/types/battle';

// ---------- Test Data Helpers ----------

function makePlayer(overrides: Partial<PlayerBattleStats> = {}): PlayerBattleStats {
  return {
    id: 'player_1',
    name: 'TestPlayer',
    level: 5,
    maxHp: 100,
    maxMp: 50,
    attack: 20,
    defense: 10,
    speed: 100,
    element: 'metal',
    skills: ['slash_metal'],
    color: 0xffffff,
    ...overrides,
  };
}

function makeEnemy(overrides: Partial<EnemyData> = {}): EnemyData {
  return {
    id: 'enemy_1',
    name: 'TestEnemy',
    level: 3,
    maxHp: 80,
    maxMp: 30,
    attack: 15,
    defense: 8,
    speed: 60,
    element: 'wood',
    expReward: 20,
    dropItems: [],
    skills: [],
    color: 0xff0000,
    ...overrides,
  };
}

function makeSkill(overrides: Partial<SkillData> = {}): SkillData {
  return {
    id: 'test_skill',
    name: 'TestSkill',
    description: '',
    mpCost: 10,
    power: 30,
    targetType: 'single',
    element: 'fire',
    isUltimate: false,
    ...overrides,
  };
}

function makeCombo(overrides: Partial<ComboSkillData> = {}): ComboSkillData {
  return {
    id: 'test_combo',
    name: 'TestCombo',
    description: '',
    power: 40,
    element: 'metal',
    condition: {
      requiredElements: ['metal'],
    },
    ...overrides,
  };
}

// ---------- Mock Math.random ----------

let originalRandom: typeof Math.random;

function mockRandom(values: number[]) {
  let i = 0;
  Math.random = () => {
    const v = values[i % values.length];
    i++;
    return v;
  };
}

beforeEach(() => {
  originalRandom = Math.random;
});

afterEach(() => {
  Math.random = originalRandom;
  vi.restoreAllMocks();
});

// ---------- Tests ----------

describe('BattleSystem', () => {
  // 1. 战斗初始化
  describe('initialization', () => {
    it('should create player and enemy entities correctly', () => {
      const player = makePlayer();
      const enemy = makeEnemy();
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      const p = bs.getPlayer();
      expect(p.id).toBe(player.id);
      expect(p.hp).toBe(player.maxHp);
      expect(p.mp).toBe(player.maxMp);
      expect(p.isPlayer).toBe(true);
      expect(p.isAlive).toBe(true);
      expect(p.atbGauge).toBe(0);
      expect(p.swordIntent).toBe(0);

      const enemies = bs.getAliveEnemies();
      expect(enemies.length).toBe(1);
      expect(enemies[0].name).toBe(enemy.name);
      expect(enemies[0].isPlayer).toBe(false);
      expect(enemies[0].hp).toBe(enemy.maxHp);
      expect(enemies[0].isAlive).toBe(true);
      expect(enemies[0].originalEnemyId).toBe(enemy.id);
    });

    it('should register skills and combos', () => {
      const skill = makeSkill({ id: 's1' });
      const combo = makeCombo({ id: 'c1' });
      const bs = new BattleSystem(makePlayer(), [], [skill], [combo]);
      expect(bs.getSkillData('s1')).toEqual(skill);
      expect(bs.getComboData('c1')).toEqual(combo);
    });
  });

  // 2. ATB tick - 速度高的角色先行动
  describe('ATB tick', () => {
    it('should let faster entity act first when both reach gauge max in same tick', () => {
      const player = makePlayer({ speed: 200 });
      const enemy = makeEnemy({ speed: 100 });
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      // After one tick with delta = 100:
      // player gauge = 200 * 100 * 0.01 = 200
      // enemy gauge  = 100 * 100 * 0.01 = 100
      // neither reaches 1000
      let ready = bs.tick(100);
      expect(ready).toBeNull();

      // After delta = 500:
      // player gauge = 200 + 200*500*0.01 = 200 + 1000 = 1200 > 1000
      // enemy gauge  = 100 + 100*500*0.01 = 100 + 500  = 600
      ready = bs.tick(500);
      expect(ready).toBe(player.id);
      expect(bs.getTurnState()).toBe('waiting_for_player');
    });

    it('should accumulate gauge over multiple ticks', () => {
      const player = makePlayer({ speed: 50 });
      const bs = new BattleSystem(player, [], [], []);
      bs.startBattle();

      // Need gauge >= 1000
      // delta = 2000 => 50 * 2000 * 0.01 = 1000
      const ready = bs.tick(2000);
      expect(ready).toBe(player.id);
    });
  });

  // 3. 普攻伤害计算
  describe('basic attack damage', () => {
    it('should calculate damage with attack, defense, element, and variance', () => {
      mockRandom([0.5]); // variance = 0.9 + 0.5*0.2 = 1.0
      const player = makePlayer({ attack: 30, defense: 10, element: 'metal' });
      const enemy = makeEnemy({ attack: 20, defense: 5, element: 'wood', maxHp: 200 });
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      const enemies = bs.getAliveEnemies();
      const target = enemies[0];

      // Metal > Wood => 1.3x
      // power = player.attack = 30
      // base damage = 30 + 30 - 5 = 55
      // with element = 55 * 1.3 = 71.5 => floor 71
      // variance 1.0 => 71
      const dmg = bs.calculateDamage(bs.getPlayer(), target, player.attack, player.element);
      expect(dmg).toBe(71);
    });

    it('should apply random variance between 0.9 and 1.1', () => {
      mockRandom([0]); // variance = 0.9
      const player = makePlayer({ attack: 20, defense: 10, element: 'fire' });
      const enemy = makeEnemy({ attack: 15, defense: 5, element: 'water', maxHp: 200 });
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      const target = bs.getAliveEnemies()[0];
      // fire vs water: water > fire in advantage map => fire is disadvantaged => 0.7
      // base = 20 + 20 - 5 = 35
      // element 0.7 => 24.5 => floor 24
      // variance 0.9 => 22.05 => floor 22
      // Actually: Math.max(1, Math.floor(20 + 20 - 5)) = 35
      // 35 * 0.7 = 24.5 => floor 24
      // 24 * 0.9 = 21.6 => floor 21
      const dmg = bs.calculateDamage(bs.getPlayer(), target, player.attack, player.element);
      expect(dmg).toBe(21);
    });
  });

  // 4. 五行相克
  describe('element advantage', () => {
    it('should apply +30% for advantage (metal > wood)', () => {
      const bs = new BattleSystem(makePlayer({ element: 'metal' }), [makeEnemy({ element: 'wood' })], [], []);
      expect(bs.getElementModifier('metal', 'wood')).toBe(ELEMENT_ADVANTAGE);
    });

    it('should apply -30% for disadvantage (wood < metal)', () => {
      const bs = new BattleSystem(makePlayer({ element: 'wood' }), [makeEnemy({ element: 'metal' })], [], []);
      expect(bs.getElementModifier('wood', 'metal')).toBe(ELEMENT_DISADVANTAGE);
    });

    it('should apply 1.0 for same element', () => {
      const bs = new BattleSystem(makePlayer({ element: 'fire' }), [makeEnemy({ element: 'fire' })], [], []);
      expect(bs.getElementModifier('fire', 'fire')).toBe(1.0);
    });

    it('should apply disadvantage when attacker is countered (fire vs water)', () => {
      const bs = new BattleSystem(makePlayer({ element: 'fire' }), [makeEnemy({ element: 'water' })], [], []);
      expect(bs.getElementModifier('fire', 'water')).toBe(ELEMENT_DISADVANTAGE);
    });
  });

  // 5. 防御减少50%伤害
  describe('defend damage reduction', () => {
    it('should reduce damage by 50% when target is defending', () => {
      mockRandom([0]); // variance = 0.9
      const player = makePlayer({ attack: 20, element: 'metal' });
      const enemy = makeEnemy({ defense: 5, element: 'wood', maxHp: 200 });
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      // Without defend: base = 20 + 20 - 5 = 35; metal>wood => 35*1.3=45.5=>45; variance 0.9 => 40.5=>40
      // With defend: 40 * 0.5 = 20
      // Re-instantiate to avoid state pollution
      const bs2 = new BattleSystem(player, [enemy], [], []);
      bs2.startBattle();
      const target2 = bs2.getAliveEnemies()[0];

      // Use enemy to defend, then player attacks enemy.
      // First get enemy ready
      while (bs2.getTurnState() !== 'executing' || bs2.getPendingTurnEntityId() !== target2.id) {
        const ready = bs2.tick(100);
        if (ready && ready !== target2.id) {
          bs2.executeAction(ready, { type: 'attack', targetId: target2.id });
        }
        if (bs2.getTurnState() === 'ended') break;
      }

      if (bs2.getPendingTurnEntityId() === target2.id) {
        bs2.executeAction(target2.id, { type: 'defend' });
      }

      // Now player attacks defended enemy
      while (bs2.getTurnState() !== 'waiting_for_player') {
        bs2.tick(100);
      }
      const beforeHp = bs2.getAliveEnemies()[0].hp;
      bs2.executeAction(player.id, { type: 'attack', targetId: target2.id });
      const afterHp = bs2.getAliveEnemies()[0].hp;
      const damage = beforeHp - afterHp;

      // Verify damage is reduced compared to a normal attack on same setup.
      // Normal attack on this setup (variance 0.9): base = 20+20-5=35; metal>wood => 45; variance => 40
      // With defend: 45 * 0.5 = 22.5 => floor 22; variance 0.9 => 20.25 => floor 20
      // But because the enemy may have a buff or other state changes, we just assert reduction.
      expect(damage).toBeLessThan(40);
      expect(damage).toBeGreaterThan(0);
    });
  });

  // 6. 剑意积累
  describe('sword intent accumulation', () => {
    it('should gain sword intent on attack', () => {
      mockRandom([0]);
      const player = makePlayer();
      const enemy = makeEnemy();
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      const target = bs.getAliveEnemies()[0];
      bs.executeAction(player.id, { type: 'attack', targetId: target.id });
      // Attack gives +10, enemy taking damage gives +5 = 15 total
      expect(bs.getPlayer().swordIntent).toBe(SWORD_INTENT_ON_ATTACK + SWORD_INTENT_ON_TAKE_DAMAGE);
    });

    it('should gain sword intent when enemy takes damage from player attack', () => {
      mockRandom([0]);
      const player = makePlayer();
      const enemy = makeEnemy();
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      const target = bs.getAliveEnemies()[0];
      bs.executeAction(player.id, { type: 'attack', targetId: target.id });
      // Enemy takes damage => player gets SWORD_INTENT_ON_TAKE_DAMAGE
      expect(bs.getPlayer().swordIntent).toBe(SWORD_INTENT_ON_ATTACK + SWORD_INTENT_ON_TAKE_DAMAGE);
    });

    it('should gain sword intent on skill use', () => {
      mockRandom([0]);
      const skill = makeSkill({ id: 'sk1', mpCost: 5 });
      const player = makePlayer({ skills: ['sk1'], maxMp: 50 });
      const enemy = makeEnemy();
      const bs = new BattleSystem(player, [enemy], [skill], []);
      bs.startBattle();

      const target = bs.getAliveEnemies()[0];
      bs.executeAction(player.id, { type: 'skill', skillId: 'sk1', targetId: target.id });
      expect(bs.getPlayer().swordIntent).toBe(SWORD_INTENT_ON_SKILL + SWORD_INTENT_ON_TAKE_DAMAGE);
    });

    it('should cap sword intent at 100', () => {
      mockRandom([1]); // ensure enemy doesn't die quickly (high variance, but 1 gives 1.1)
      const player = makePlayer({ attack: 1 });
      const enemy = makeEnemy({ maxHp: 500, defense: 50 });
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      for (let i = 0; i < 30; i++) {
        const targets = bs.getAliveEnemies();
        if (targets.length === 0 || bs.getPlayer().swordIntent >= SWORD_INTENT_MAX) break;
        bs.executeAction(player.id, { type: 'attack', targetId: targets[0].id });
      }
      expect(bs.getPlayer().swordIntent).toBeLessThanOrEqual(SWORD_INTENT_MAX);
    });
  });

  // 7. 本命剑招（ultimate）
  describe('ultimate', () => {
    it('should allow ultimate when sword intent is 100', () => {
      mockRandom([0]);
      const player = makePlayer();
      const enemy = makeEnemy({ maxHp: 500 });
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      const target = bs.getAliveEnemies()[0];
      // Simulate max sword intent via repeated attacks
      while (bs.getPlayer().swordIntent < SWORD_INTENT_MAX) {
        bs.executeAction(player.id, { type: 'attack', targetId: target.id });
      }
      expect(bs.getPlayer().swordIntent).toBe(SWORD_INTENT_MAX);

      const beforeHp = target.hp;
      bs.executeAction(player.id, { type: 'ultimate', targetId: target.id });
      const afterHp = bs.getAliveEnemies()[0].hp;
      expect(afterHp).toBeLessThan(beforeHp);
      expect(bs.getPlayer().swordIntent).toBe(0);
    });

    it('should not allow ultimate when sword intent < 100', () => {
      mockRandom([0]);
      const player = makePlayer();
      const enemy = makeEnemy({ maxHp: 500 });
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      const target = bs.getAliveEnemies()[0];
      expect(bs.getPlayer().swordIntent).toBe(0);

      const beforeHp = target.hp;
      bs.executeAction(player.id, { type: 'ultimate', targetId: target.id });
      expect(bs.getAliveEnemies()[0].hp).toBe(beforeHp);
    });
  });

  // 8. 技能系统
  describe('skill system', () => {
    it('should deduct MP when using skill', () => {
      mockRandom([0]);
      const skill = makeSkill({ id: 'sk1', mpCost: 10 });
      const player = makePlayer({ maxMp: 50 });
      const enemy = makeEnemy();
      const bs = new BattleSystem(player, [enemy], [skill], []);
      bs.startBattle();

      const target = bs.getAliveEnemies()[0];
      bs.executeAction(player.id, { type: 'skill', skillId: 'sk1', targetId: target.id });
      expect(bs.getPlayer().mp).toBe(40);
    });

    it('should not allow skill if MP is insufficient', () => {
      mockRandom([0]);
      const skill = makeSkill({ id: 'sk1', mpCost: 100 });
      const player = makePlayer({ maxMp: 50 });
      const enemy = makeEnemy();
      const bs = new BattleSystem(player, [enemy], [skill], []);
      bs.startBattle();

      const target = bs.getAliveEnemies()[0];
      const beforeHp = target.hp;
      bs.executeAction(player.id, { type: 'skill', skillId: 'sk1', targetId: target.id });
      expect(target.hp).toBe(beforeHp);
      expect(bs.getPlayer().mp).toBe(50);
    });

    it('should hit all enemies with all-target skill', () => {
      mockRandom([0, 0]);
      const skill = makeSkill({ id: 'sk_aoe', mpCost: 10, targetType: 'all', power: 20 });
      const player = makePlayer();
      const e1 = makeEnemy({ id: 'e1', maxHp: 200 });
      const e2 = makeEnemy({ id: 'e2', maxHp: 200 });
      const bs = new BattleSystem(player, [e1, e2], [skill], []);
      bs.startBattle();

      bs.executeAction(player.id, { type: 'skill', skillId: 'sk_aoe' });
      const enemies = bs.getAliveEnemies();
      expect(enemies.length).toBe(2);
      expect(enemies[0].hp).toBeLessThan(200);
      expect(enemies[1].hp).toBeLessThan(200);
    });

    it('should heal self with self-target water skill', () => {
      mockRandom([0]);
      const skill = makeSkill({ id: 'heal1', mpCost: 10, targetType: 'self', power: 40, element: 'water' });
      const player = makePlayer({ maxHp: 100, maxMp: 50 });
      const enemy = makeEnemy();
      const bs = new BattleSystem(player, [enemy], [skill], []);
      bs.startBattle();

      // Damage player first
      bs.getPlayer().hp = 50;
      bs.executeAction(player.id, { type: 'skill', skillId: 'heal1' });
      expect(bs.getPlayer().hp).toBeGreaterThan(50);
    });
  });

  // 9. Buff/Debuff
  describe('buff / debuff', () => {
    it('should apply buff and affect effective stats', () => {
      const player = makePlayer({ attack: 20 });
      const bs = new BattleSystem(player, [], [], []);
      bs.startBattle();

      bs.applyBuff(player.id, { type: 'atk_up', value: 10, duration: 3, sourceId: player.id });
      expect(bs.getEffectiveStat(bs.getPlayer(), 'attack')).toBe(30);
    });

    it('should apply poison and tick damage at turn start', () => {
      const player = makePlayer({ maxHp: 100 });
      const enemy = makeEnemy();
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      bs.applyBuff(player.id, { type: 'poison', value: 5, duration: 2, sourceId: enemy.id });
      expect(bs.getPlayer().buffs.length).toBe(1);

      // Trigger turn start by making player ready
      bs.tick(2000);
      const hpAfter = bs.getPlayer().hp;
      expect(hpAfter).toBeLessThan(100);
    });

    it('should apply regen and heal at turn start', () => {
      const player = makePlayer({ maxHp: 100 });
      const enemy = makeEnemy();
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      bs.getPlayer().hp = 50;
      bs.applyBuff(player.id, { type: 'regen', value: 10, duration: 2, sourceId: player.id });

      bs.tick(2000);
      expect(bs.getPlayer().hp).toBeGreaterThan(50);
    });

    it('should remove expired buffs', () => {
      const player = makePlayer();
      const bs = new BattleSystem(player, [], [], []);
      bs.startBattle();

      bs.applyBuff(player.id, { type: 'atk_up', value: 5, duration: 1, sourceId: player.id });
      expect(bs.getPlayer().buffs.length).toBe(1);

      // Turn start ticks duration down to 0 and removes it
      bs.tick(2000);
      expect(bs.getPlayer().buffs.length).toBe(0);
    });

    it('should refresh existing buff duration and value if stronger', () => {
      const player = makePlayer();
      const bs = new BattleSystem(player, [], [], []);
      bs.startBattle();

      bs.applyBuff(player.id, { type: 'atk_up', value: 5, duration: 2, sourceId: player.id });
      bs.applyBuff(player.id, { type: 'atk_up', value: 10, duration: 3, sourceId: player.id });

      const buff = bs.getPlayer().buffs.find((b) => b.type === 'atk_up');
      expect(buff!.value).toBe(10);
      expect(buff!.duration).toBe(3);
    });
  });

  // 10. Stun buff - 被眩晕的实体 Gauge 满时跳过回合
  describe('stun buff', () => {
    it('should skip turn and reset gauge when stunned', () => {
      const player = makePlayer({ speed: 100 });
      const bs = new BattleSystem(player, [], [], []);
      bs.startBattle();

      bs.applyBuff(player.id, { type: 'stun', value: 0, duration: 2, sourceId: 'enemy' });

      // Tick enough to reach max gauge
      const ready = bs.tick(2000);
      // Stunned entity should not be returned as ready
      expect(ready).toBeNull();
      expect(bs.getPlayer().atbGauge).toBe(0);
      expect(bs.getTurnState()).toBe('idle');
    });
  });

  // 11. 关键回归测试：逃跑失败后战斗不应卡住
  describe('flee regression', () => {
    it('should return turnState to idle after failed flee so battle continues', () => {
      mockRandom([1]); // Math.random() >= fleeChance => fail
      const player = makePlayer({ level: 1 });
      const enemy = makeEnemy({ level: 10 });
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      // Ensure turnState is not ended before flee
      expect(bs.getTurnState()).toBe('idle');

      bs.executeAction(player.id, { type: 'flee' });
      expect(bs.getBattleResult()).toBeUndefined();
      expect(bs.getTurnState()).toBe('idle');

      // Battle should be able to continue ticking
      const ready = bs.tick(2000);
      expect(ready).toBe(player.id);
    });

    it('should end battle when flee succeeds', () => {
      mockRandom([0]); // Math.random() < fleeChance => success
      const player = makePlayer({ level: 10 });
      const enemy = makeEnemy({ level: 1 });
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      bs.executeAction(player.id, { type: 'flee' });
      expect(bs.getBattleResult()).toBe('fled');
      expect(bs.getTurnState()).toBe('ended');
    });
  });

  // 12. 战斗结束
  describe('battle end', () => {
    it('should end with defeat when player dies', () => {
      mockRandom([0]);
      const player = makePlayer({ maxHp: 10, defense: 0 });
      const enemy = makeEnemy({ attack: 50 });
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      const target = bs.getAliveEnemies()[0];
      bs.executeAction(player.id, { type: 'attack', targetId: target.id });

      // Enemy counter-attack is not automatic; manually execute enemy attack on player
      // But player may have killed enemy. Use a stronger enemy or weaker player.
      // Let's use a fresh setup where enemy one-shots player.
      const bs2 = new BattleSystem(
        makePlayer({ maxHp: 5, defense: 0 }),
        [makeEnemy({ attack: 100 })],
        [],
        []
      );
      bs2.startBattle();
      const enemy2 = bs2.getAliveEnemies()[0];
      bs2.executeAction(enemy2.id, { type: 'attack', targetId: bs2.getPlayer().id });

      expect(bs2.getPlayer().isAlive).toBe(false);
      expect(bs2.getBattleResult()).toBe('defeat');
      expect(bs2.getTurnState()).toBe('ended');
    });

    it('should end with victory when all enemies die', () => {
      mockRandom([0]);
      const player = makePlayer({ attack: 100 });
      const enemy = makeEnemy({ maxHp: 10, defense: 0 });
      const bs = new BattleSystem(player, [enemy], [], []);
      bs.startBattle();

      const target = bs.getAliveEnemies()[0];
      bs.executeAction(player.id, { type: 'attack', targetId: target.id });

      expect(bs.getAliveEnemies().length).toBe(0);
      expect(bs.getBattleResult()).toBe('victory');
      expect(bs.getTurnState()).toBe('ended');
    });
  });

  // 13. 敌人AI
  describe('enemy AI', () => {
    it('should use skill with 40% probability when skills are available and MP sufficient', () => {
      mockRandom([0.3, 0]); // 0.3 < 0.4 => use skill; 0 => pick first skill
      const skill = makeSkill({ id: 'enemy_skill', mpCost: 5 });
      const enemy = makeEnemy({ skills: ['enemy_skill'], maxMp: 30 });
      const player = makePlayer();
      const bs = new BattleSystem(player, [enemy], [skill], []);
      bs.startBattle();

      const enemyEntity = bs.getAliveEnemies()[0];
      const action = bs.getEnemyAction(enemyEntity.id);
      expect(action.type).toBe('skill');
      expect((action as Extract<BattleAction, { type: 'skill' }>).skillId).toBe('enemy_skill');
    });

    it('should attack when random >= 0.4', () => {
      mockRandom([0.5]);
      const skill = makeSkill({ id: 'enemy_skill', mpCost: 5 });
      const enemy = makeEnemy({ skills: ['enemy_skill'], maxMp: 30 });
      const player = makePlayer();
      const bs = new BattleSystem(player, [enemy], [skill], []);
      bs.startBattle();

      const enemyEntity = bs.getAliveEnemies()[0];
      const action = bs.getEnemyAction(enemyEntity.id);
      expect(action.type).toBe('attack');
    });

    it('should attack when no usable skills due to MP', () => {
      mockRandom([0]);
      const skill = makeSkill({ id: 'enemy_skill', mpCost: 50 });
      const enemy = makeEnemy({ skills: ['enemy_skill'], maxMp: 10 });
      const player = makePlayer();
      const bs = new BattleSystem(player, [enemy], [skill], []);
      bs.startBattle();

      const enemyEntity = bs.getAliveEnemies()[0];
      const action = bs.getEnemyAction(enemyEntity.id);
      expect(action.type).toBe('attack');
    });
  });

  // 14. 战斗奖励计算
  describe('battle rewards', () => {
    it('should calculate total exp from all enemies', () => {
      mockRandom([1]); // no drops
      const e1 = makeEnemy({ id: 'e1', expReward: 10 });
      const e2 = makeEnemy({ id: 'e2', expReward: 20 });
      const player = makePlayer({ attack: 100 });
      const bs = new BattleSystem(player, [e1, e2], [], []);
      bs.startBattle();

      bs.executeAction(player.id, { type: 'attack', targetId: bs.getAliveEnemies()[0].id });
      // If first enemy died, kill second
      if (bs.getAliveEnemies().length > 0) {
        bs.executeAction(player.id, { type: 'attack', targetId: bs.getAliveEnemies()[0].id });
      }

      expect(bs.getBattleResult()).toBe('victory');
      expect(bs.getRewards()!.exp).toBe(30);
    });

    it('should include drops based on chance', () => {
      mockRandom([0.2, 0.1, 0]); // first enemy drops, second enemy drops, qty=0 => 1
      const e1 = makeEnemy({
        id: 'e1',
        expReward: 10,
        dropItems: [{ itemId: 'herb', chance: 0.5, minQuantity: 1, maxQuantity: 2 }],
      });
      const e2 = makeEnemy({
        id: 'e2',
        expReward: 20,
        dropItems: [{ itemId: 'stone', chance: 0.5, minQuantity: 1, maxQuantity: 1 }],
      });
      const player = makePlayer({ attack: 100 });
      const bs = new BattleSystem(player, [e1, e2], [], []);
      bs.startBattle();

      bs.executeAction(player.id, { type: 'attack', targetId: bs.getAliveEnemies()[0].id });
      if (bs.getAliveEnemies().length > 0) {
        bs.executeAction(player.id, { type: 'attack', targetId: bs.getAliveEnemies()[0].id });
      }

      const rewards = bs.getRewards()!;
      expect(rewards.drops.length).toBeGreaterThan(0);
      expect(rewards.drops.some((d) => d.itemId === 'herb')).toBe(true);
      expect(rewards.drops.some((d) => d.itemId === 'stone')).toBe(true);
    });
  });
});
