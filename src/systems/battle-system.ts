import { EventEmitter } from '../utils/event-emitter';
import type {
  BattleEntity,
  BattleAction,
  BattleEvent,
  BattleResult,
  BattleReward,
  Buff,
  BuffType,
  ComboSkillData,
  EnemyData,
  FiveElement,
  SkillData,
} from '../types/battle';
import type { ItemEffect } from '../types/inventory';

export const ATB_GAUGE_MAX = 1000;
export const ATB_FACTOR = 0.01;
export const SWORD_INTENT_MAX = 100;
export const SWORD_INTENT_ON_ATTACK = 10;
export const SWORD_INTENT_ON_TAKE_DAMAGE = 5;
export const SWORD_INTENT_ON_SKILL = 5;
export const DEFEND_DAMAGE_REDUCTION = 0.5;
export const ELEMENT_ADVANTAGE = 1.3;
export const ELEMENT_DISADVANTAGE = 0.7;
export const BASE_FLEE_CHANCE = 0.5;
export const FLEE_CHANCE_MIN = 0.1;
export const FLEE_CHANCE_MAX = 0.9;
export const FLEE_LEVEL_FACTOR = 0.05;
export const ENEMY_SKILL_CHANCE = 0.4;
export const ULTIMATE_BASE_POWER = 80;
export const ULTIMATE_POWER_PER_LEVEL = 5;

const DAMAGE_VARIANCE_MIN = 0.9;
const DAMAGE_VARIANCE_RANGE = 0.2;

const ELEMENT_ADVANTAGE_MAP: Record<FiveElement, FiveElement> = {
  metal: 'wood',
  wood: 'earth',
  earth: 'water',
  water: 'fire',
  fire: 'metal',
};

export type BattleTurnState = 'idle' | 'waiting_for_player' | 'executing' | 'ended';

export interface RecentAction {
  entityId: string;
  element: FiveElement;
  actionType: string;
}

export interface PlayerBattleStats {
  id: string;
  name: string;
  level: number;
  maxHp: number;
  maxMp: number;
  /** Current HP carried over from the overworld (defaults to maxHp). */
  hp?: number;
  /** Current MP carried over from the overworld (defaults to maxMp). */
  mp?: number;
  attack: number;
  defense: number;
  speed: number;
  element: FiveElement;
  skills: string[];
  color: number;
}

export class BattleSystem {
  private static readonly STAT_BUFF_TYPES: Record<
    'attack' | 'defense' | 'speed',
    { up: BuffType; down: BuffType }
  > = {
    attack: { up: 'atk_up', down: 'atk_down' },
    defense: { up: 'def_up', down: 'def_down' },
    speed: { up: 'spd_up', down: 'spd_down' },
  };

  private eventEmitter = new EventEmitter();
  private entities = new Map<string, BattleEntity>();
  private playerId: string;
  private turnState: BattleTurnState = 'idle';
  private battleResult?: BattleResult;
  private rewards?: BattleReward;
  private skillData = new Map<string, SkillData>();
  private comboData = new Map<string, ComboSkillData>();
  private recentActions: RecentAction[] = [];
  private defendingEntities = new Set<string>();
  private pendingTurnEntityId?: string;
  private currentActionType?: string;
  private enemyDataList: EnemyData[] = [];

  constructor(
    player: PlayerBattleStats,
    enemies: EnemyData[],
    skills: SkillData[],
    combos: ComboSkillData[]
  ) {
    this.playerId = player.id;
    this.enemyDataList = enemies;

    for (const skill of skills) {
      this.skillData.set(skill.id, skill);
    }
    for (const combo of combos) {
      this.comboData.set(combo.id, combo);
    }

    const playerEntity: BattleEntity = {
      ...player,
      hp: Math.max(1, Math.min(player.maxHp, player.hp ?? player.maxHp)),
      mp: Math.max(0, Math.min(player.maxMp, player.mp ?? player.maxMp)),
      isPlayer: true,
      atbGauge: 0,
      isAlive: true,
      buffs: [],
      swordIntent: 0,
    };
    this.entities.set(player.id, playerEntity);

    for (const enemy of enemies) {
      const enemyEntity: BattleEntity = {
        id: `${enemy.id}_${Math.random().toString(36).slice(2, 7)}`,
        name: enemy.name,
        isPlayer: false,
        level: enemy.level,
        hp: enemy.maxHp,
        maxHp: enemy.maxHp,
        mp: enemy.maxMp,
        maxMp: enemy.maxMp,
        attack: enemy.attack,
        defense: enemy.defense,
        speed: enemy.speed,
        element: enemy.element,
        atbGauge: 0,
        isAlive: true,
        buffs: [],
        skills: [...enemy.skills],
        color: enemy.color,
        swordIntent: 0,
        originalEnemyId: enemy.id,
      };
      this.entities.set(enemyEntity.id, enemyEntity);
    }
  }

  on<T = BattleEvent>(event: string, callback: (data: T) => void): void {
    this.eventEmitter.on(event, callback);
  }

  off<T = BattleEvent>(event: string, callback: (data: T) => void): void {
    this.eventEmitter.off(event, callback);
  }

  private emit(event: string, data?: unknown): void {
    this.eventEmitter.emit(event, data);
  }

  startBattle(): void {
    this.turnState = 'idle';
    this.battleResult = undefined;
    this.rewards = undefined;
  }

  tick(delta: number): string | null {
    if (this.turnState === 'ended' || this.turnState === 'waiting_for_player' || this.turnState === 'executing') {
      return this.pendingTurnEntityId ?? null;
    }

    let readyEntityId: string | null = null;
    let highestGauge = -1;

    for (const entity of this.entities.values()) {
      if (!entity.isAlive) continue;

      entity.atbGauge += entity.speed * delta * ATB_FACTOR;

      if (entity.atbGauge < ATB_GAUGE_MAX) continue;

      if (entity.buffs.some((b) => b.type === 'stun')) {
        // Stunned entities forfeit their turn; tick stun duration so it can expire.
        entity.atbGauge = 0;
        this.tickStunBuffs(entity);
        continue;
      }

      if (entity.atbGauge > highestGauge) {
        highestGauge = entity.atbGauge;
        readyEntityId = entity.id;
      }
    }

    if (readyEntityId) {
      this.pendingTurnEntityId = readyEntityId;
      const entity = this.entities.get(readyEntityId)!;
      entity.atbGauge = 0;

      this.tickBuffsAtTurnStart(entity);
      if (!entity.isAlive) {
        // Entity died at turn start (e.g. poison); keep the state machine clean.
        this.pendingTurnEntityId = undefined;
        return readyEntityId;
      }
      this.applyDefendBonus(entity);

      this.emit('turn_ready', { type: 'turn_ready', entityId: readyEntityId } as BattleEvent);

      if (entity.isPlayer) {
        this.turnState = 'waiting_for_player';
      } else {
        this.turnState = 'executing';
      }
    }

    return readyEntityId;
  }

  executeAction(entityId: string, action: BattleAction): void {
    const entity = this.entities.get(entityId);
    if (!entity || !entity.isAlive || this.turnState === 'ended') return;

    this.currentActionType = action.type;
    this.emit('action_executed', { type: 'action_executed', entityId, action } as BattleEvent);

    switch (action.type) {
      case 'attack':
        this.handleAttack(entity, action.targetId);
        break;
      case 'defend':
        this.handleDefend(entity);
        break;
      case 'flee':
        this.handleFlee(entity);
        if ((this.turnState as string) === 'ended') return;
        break;
      case 'skill':
        this.handleSkill(entity, action.skillId, action.targetId);
        break;
      case 'ultimate':
        this.handleUltimate(entity, action.targetId);
        break;
      case 'item':
        this.handleItem(entity, action.itemId);
        break;
    }

    this.checkComboTrigger(entity);
    this.endTurn(entityId);
  }

  private handleAttack(source: BattleEntity, targetId: string): void {
    const target = this.entities.get(targetId);
    if (!target || !target.isAlive) return;

    const damage = this.calculateDamage(source, target, source.attack, source.element);
    this.applyDamage(source.id, target, damage);
    this.addSwordIntent(source.id, SWORD_INTENT_ON_ATTACK);
    this.recordAction(source.id, source.element, 'attack');
  }

  private handleDefend(entity: BattleEntity): void {
    this.defendingEntities.add(entity.id);
    this.emit('defend', { type: 'defend', entityId: entity.id } as BattleEvent);
    this.recordAction(entity.id, entity.element, 'defend');
  }

  private handleFlee(entity: BattleEntity): void {
    const aliveEnemies = this.getAliveEnemies();
    // Guard against division by zero when no living enemies remain.
    const avgEnemyLevel =
      aliveEnemies.length > 0
        ? aliveEnemies.reduce((sum, e) => sum + e.level, 0) / aliveEnemies.length
        : entity.level;
    const levelDiff = entity.level - avgEnemyLevel;
    const fleeChance = Math.min(
      FLEE_CHANCE_MAX,
      Math.max(FLEE_CHANCE_MIN, BASE_FLEE_CHANCE + levelDiff * FLEE_LEVEL_FACTOR)
    );
    const success = Math.random() < fleeChance;

    this.emit('flee_attempted', { type: 'flee_attempted', success } as BattleEvent);

    if (success) {
      this.battleResult = 'fled';
      this.turnState = 'ended';
      this.emit('battle_ended', { type: 'battle_ended', result: 'fled' } as BattleEvent);
    }
  }

  private handleSkill(source: BattleEntity, skillId: string, targetId?: string): void {
    const skill = this.skillData.get(skillId);
    if (!skill) return;
    if (source.mp < skill.mpCost) return;

    source.mp -= skill.mpCost;
    this.emit('mp_changed', { type: 'mp_changed', entityId: source.id, delta: -skill.mpCost } as BattleEvent);

    if (skill.targetType === 'self') {
      if (skill.power > 0 && skill.element === 'water') {
        this.applyHeal(source, skill.power + source.level * 2);
      }
    } else if (skill.targetType === 'all') {
      for (const target of this.entities.values()) {
        if (target.id === source.id) continue;
        if (!target.isAlive) continue;
        if (target.isPlayer === source.isPlayer) continue;
        const damage = this.calculateDamage(source, target, skill.power, skill.element);
        this.applyDamage(source.id, target, damage);
      }
    } else {
      const target = targetId ? this.entities.get(targetId) : null;
      if (target && target.isAlive) {
        const damage = this.calculateDamage(source, target, skill.power, skill.element);
        this.applyDamage(source.id, target, damage);
      }
    }

    this.addSwordIntent(source.id, SWORD_INTENT_ON_SKILL);
    this.recordAction(source.id, skill.element, 'skill');
  }

  private handleUltimate(source: BattleEntity, targetId?: string): void {
    if (source.swordIntent < SWORD_INTENT_MAX) return;

    source.swordIntent = 0;
    this.emit('sword_intent_changed', { type: 'sword_intent_changed', entityId: source.id, value: 0 } as BattleEvent);

    const power = ULTIMATE_BASE_POWER + source.level * ULTIMATE_POWER_PER_LEVEL;
    const target = targetId ? this.entities.get(targetId) : null;

    if (target && target.isAlive) {
      const damage = this.calculateDamage(source, target, power, source.element);
      this.applyDamage(source.id, target, damage);
    } else {
      const enemies = this.getAliveEnemies();
      if (enemies.length > 0) {
        const randomTarget = enemies[Math.floor(Math.random() * enemies.length)];
        const damage = this.calculateDamage(source, randomTarget, power, source.element);
        this.applyDamage(source.id, randomTarget, damage);
      }
    }

    this.recordAction(source.id, source.element, 'ultimate');
  }

  private handleItem(source: BattleEntity, itemId: string): void {
    // Item effects are applied by the caller who owns the item data
    // This method just records the action and emits an event
    // The actual effect (heal/buff) should be pre-resolved before calling executeAction
    this.emit('item_used', { type: 'item_used', entityId: source.id, itemId } as unknown as BattleEvent);
    this.recordAction(source.id, source.element, 'item');
  }

  applyItemEffect(entityId: string, effect: ItemEffect): void {
    const entity = this.entities.get(entityId);
    if (!entity || !entity.isAlive) return;

    switch (effect.type) {
      case 'heal_hp': {
        const healAmount = Math.min(effect.value, entity.maxHp - entity.hp);
        entity.hp += healAmount;
        this.emit('heal', { type: 'heal', targetId: entityId, amount: healAmount } as BattleEvent);
        break;
      }
      case 'heal_mp': {
        const healAmount = Math.min(effect.value, entity.maxMp - entity.mp);
        entity.mp += healAmount;
        this.emit('mp_changed', { type: 'mp_changed', entityId, delta: healAmount } as BattleEvent);
        break;
      }
      case 'buff':
        if (effect.duration) {
          this.applyBuff(entityId, {
            type: 'atk_up',
            value: effect.value,
            duration: effect.duration,
            sourceId: entityId,
          });
        }
        break;
    }
  }

  calculateDamage(
    source: BattleEntity,
    target: BattleEntity,
    power: number,
    element: FiveElement
  ): number {
    // Sanitize power so NaN/Infinity/negative data cannot corrupt entity HP.
    const safePower = Number.isFinite(power) ? Math.max(0, power) : 0;
    const effectiveAttack = this.getEffectiveStat(source, 'attack');
    const effectiveDefense = this.getEffectiveStat(target, 'defense');
    let damage = Math.max(1, Math.floor(safePower + effectiveAttack - effectiveDefense));

    const elementModifier = this.getElementModifier(element, target.element);
    damage = Math.floor(damage * elementModifier);

    if (this.defendingEntities.has(target.id)) {
      damage = Math.floor(damage * DEFEND_DAMAGE_REDUCTION);
    }

    const variance = DAMAGE_VARIANCE_MIN + Math.random() * DAMAGE_VARIANCE_RANGE;
    damage = Math.max(1, Math.floor(damage * variance));

    return damage;
  }

  getElementModifier(attackerElement: FiveElement, targetElement: FiveElement): number {
    if (attackerElement === targetElement) return 1.0;
    if (ELEMENT_ADVANTAGE_MAP[attackerElement] === targetElement) return ELEMENT_ADVANTAGE;
    if (ELEMENT_ADVANTAGE_MAP[targetElement] === attackerElement) return ELEMENT_DISADVANTAGE;
    return 1.0;
  }

  private applyDamage(sourceId: string, target: BattleEntity, damage: number): void {
    target.hp = Math.max(0, target.hp - damage);
    this.emit('damage_dealt', { type: 'damage_dealt', sourceId, targetId: target.id, damage } as BattleEvent);

    if (!target.isPlayer && this.currentActionType !== 'ultimate') {
      const player = this.entities.get(this.playerId)!;
      this.addSwordIntent(player.id, SWORD_INTENT_ON_TAKE_DAMAGE);
    }

    if (target.hp <= 0) {
      target.isAlive = false;
      target.atbGauge = 0;
      this.emit('entity_defeated', { type: 'entity_defeated', entityId: target.id } as BattleEvent);
      this.checkBattleEnd();
    }
  }

  private applyHeal(target: BattleEntity, amount: number): void {
    const actualHeal = Math.min(amount, target.maxHp - target.hp);
    target.hp += actualHeal;
    this.emit('heal', { type: 'heal', targetId: target.id, amount: actualHeal } as BattleEvent);
  }

  private addSwordIntent(entityId: string, amount: number): void {
    const entity = this.entities.get(entityId);
    if (!entity || !entity.isPlayer) return;
    entity.swordIntent = Math.min(SWORD_INTENT_MAX, entity.swordIntent + amount);
    this.emit('sword_intent_changed', { type: 'sword_intent_changed', entityId, value: entity.swordIntent } as BattleEvent);
  }

  private applyDefendBonus(entity: BattleEntity): void {
    this.defendingEntities.delete(entity.id);
  }

  private tickBuffsAtTurnStart(entity: BattleEntity): void {
    for (const buff of [...entity.buffs]) {
      buff.duration -= 1;

      if (buff.type === 'poison') {
        const damage = Math.max(1, Math.floor(buff.value));
        entity.hp = Math.max(0, entity.hp - damage);
        this.emit('buff_tick', { type: 'buff_tick', targetId: entity.id, buffType: buff.type, damage } as BattleEvent);
        if (entity.hp <= 0) {
          entity.isAlive = false;
          this.emit('entity_defeated', { type: 'entity_defeated', entityId: entity.id } as BattleEvent);
          this.checkBattleEnd();
          return;
        }
      } else if (buff.type === 'regen') {
        const healAmount = Math.floor(buff.value);
        const actualHeal = Math.min(healAmount, entity.maxHp - entity.hp);
        entity.hp += actualHeal;
        this.emit('buff_tick', { type: 'buff_tick', targetId: entity.id, buffType: buff.type, heal: actualHeal } as BattleEvent);
      }

      if (buff.duration <= 0) {
        entity.buffs = entity.buffs.filter((b) => b !== buff);
        this.emit('buff_removed', { type: 'buff_removed', targetId: entity.id, buffType: buff.type } as BattleEvent);
      }
    }
  }

  /**
   * Decrements stun durations for an entity whose turn was skipped while
   * stunned, so stun can actually expire. Other buffs stay frozen because
   * the entity never got a real turn start.
   */
  private tickStunBuffs(entity: BattleEntity): void {
    for (const buff of [...entity.buffs]) {
      if (buff.type !== 'stun') continue;
      buff.duration -= 1;
      if (buff.duration <= 0) {
        entity.buffs = entity.buffs.filter((b) => b !== buff);
        this.emit('buff_removed', { type: 'buff_removed', targetId: entity.id, buffType: buff.type } as BattleEvent);
      }
    }
  }

  private checkBattleEnd(): void {
    const aliveEnemies = this.getAliveEnemies();
    const player = this.entities.get(this.playerId)!;

    if (!player.isAlive) {
      this.battleResult = 'defeat';
      this.turnState = 'ended';
      this.emit('battle_ended', { type: 'battle_ended', result: 'defeat' } as BattleEvent);
      return;
    }

    if (aliveEnemies.length === 0) {
      this.battleResult = 'victory';
      this.turnState = 'ended';
      this.rewards = this.calculateRewards();
      this.emit('battle_ended', { type: 'battle_ended', result: 'victory', rewards: this.rewards } as BattleEvent);
    }
  }

  private calculateRewards(): BattleReward {
    const enemies = this.getAllEntities().filter((e) => !e.isPlayer);
    let totalExp = 0;
    const drops: { itemId: string; quantity: number }[] = [];

    const enemyDataMap = new Map(this.enemyDataList.map((e) => [e.id, e]));
    for (const enemy of enemies) {
      const enemyData = enemyDataMap.get(enemy.originalEnemyId ?? enemy.id);
      if (enemyData) {
        totalExp += enemyData.expReward;
        for (const drop of enemyData.dropItems) {
          if (Math.random() < drop.chance) {
            const qty = drop.minQuantity + Math.floor(Math.random() * (drop.maxQuantity - drop.minQuantity + 1));
            drops.push({ itemId: drop.itemId, quantity: qty });
          }
        }
      }
    }

    return { exp: totalExp, drops };
  }

  getEnemyAction(entityId: string): BattleAction {
    const entity = this.entities.get(entityId);
    if (!entity || !entity.isAlive) return { type: 'defend' };

    const player = this.entities.get(this.playerId)!;

    if (!player.isAlive) return { type: 'defend' };

    const usableSkills = entity.skills
      .map((sid) => this.skillData.get(sid))
      .filter((s): s is SkillData => s !== undefined && entity.mp >= s.mpCost);

    if (usableSkills.length > 0 && Math.random() < ENEMY_SKILL_CHANCE) {
      const skill = usableSkills[Math.floor(Math.random() * usableSkills.length)];
      if (skill.targetType === 'all' || skill.targetType === 'self') {
        return { type: 'skill', skillId: skill.id };
      }
      return { type: 'skill', skillId: skill.id, targetId: player.id };
    }

    return { type: 'attack', targetId: player.id };
  }

  private recordAction(entityId: string, element: FiveElement, actionType: string): void {
    this.recentActions.push({ entityId, element, actionType });
    if (this.recentActions.length > 10) {
      this.recentActions.shift();
    }
  }

  private checkComboTrigger(entity: BattleEntity): void {
    if (!entity.isPlayer) return;

    for (const combo of this.comboData.values()) {
      if (this.checkComboCondition(combo)) {
        this.emit('combo_triggered', { type: 'combo_triggered', comboId: combo.id, entityIds: [entity.id] } as BattleEvent);
        break;
      }
    }
  }

  private checkComboCondition(combo: ComboSkillData): boolean {
    const player = this.entities.get(this.playerId);
    if (!player) return false;

    if (combo.condition.minSwordIntent && player.swordIntent < combo.condition.minSwordIntent) {
      return false;
    }

    const recentElements = new Set(
      this.recentActions
        .filter((a) => a.entityId === this.playerId)
        .map((a) => a.element)
    );

    for (const reqElement of combo.condition.requiredElements) {
      if (!recentElements.has(reqElement)) return false;
    }

    if (combo.condition.requiredBuffs) {
      for (const reqBuff of combo.condition.requiredBuffs) {
        if (!player.buffs.some((b) => b.type === reqBuff)) return false;
      }
    }

    return true;
  }

  applyBuff(targetId: string, buff: Buff): void {
    const target = this.entities.get(targetId);
    if (!target || !target.isAlive) return;

    const existing = target.buffs.find((b) => b.type === buff.type);
    if (existing) {
      existing.duration = Math.max(existing.duration, buff.duration);
      existing.value = Math.max(existing.value, buff.value);
    } else {
      target.buffs.push({ ...buff });
    }

    this.emit('buff_applied', { type: 'buff_applied', targetId, buff } as BattleEvent);
  }

  private endTurn(_entityId: string): void {
    this.pendingTurnEntityId = undefined;
    this.currentActionType = undefined;

    if (this.turnState !== 'ended') {
      this.turnState = 'idle';
    }
  }

  getEffectiveStat(entity: BattleEntity, stat: 'attack' | 'defense' | 'speed'): number {
    const upType = BattleSystem.STAT_BUFF_TYPES[stat].up;
    const downType = BattleSystem.STAT_BUFF_TYPES[stat].down;

    let value = entity[stat];
    for (const buff of entity.buffs) {
      if (buff.type === upType) {
        value += buff.value;
      } else if (buff.type === downType) {
        value -= buff.value;
      }
    }

    return Math.max(1, Math.floor(value));
  }

  getEntity(id: string): BattleEntity | undefined {
    return this.entities.get(id);
  }

  getPlayer(): BattleEntity {
    return this.entities.get(this.playerId)!;
  }

  getAliveEnemies(): BattleEntity[] {
    return Array.from(this.entities.values()).filter((e) => !e.isPlayer && e.isAlive);
  }

  getAllEntities(): BattleEntity[] {
    return Array.from(this.entities.values());
  }

  getTurnState(): BattleTurnState {
    return this.turnState;
  }

  getBattleResult(): BattleResult | undefined {
    return this.battleResult;
  }

  getRewards(): BattleReward | undefined {
    return this.rewards;
  }

  getSkillData(skillId: string): SkillData | undefined {
    return this.skillData.get(skillId);
  }

  getComboData(comboId: string): ComboSkillData | undefined {
    return this.comboData.get(comboId);
  }

  getRecentActions(): RecentAction[] {
    return [...this.recentActions];
  }

  getPendingTurnEntityId(): string | undefined {
    return this.pendingTurnEntityId;
  }

  setRewardsForTest(rewards: BattleReward): void {
    this.rewards = rewards;
  }

  setBattleResultForTest(result: BattleResult): void {
    this.battleResult = result;
    this.turnState = 'ended';
  }
}
