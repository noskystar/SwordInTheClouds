import { EventEmitter } from '../utils/event-emitter';
import type {
  BattleEntity,
  BattleAction,
  BattleEvent,
  BattleResult,
  BattleReward,
  Buff,
  BuffType,
  CompanionData,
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
export const DEFAULT_CRIT_RATE = 0.1;
export const DEFAULT_CRIT_DAMAGE = 1.5;
export const ENEMY_CRIT_RATE = 0.05;
export const COMPANION_LOW_HP_RATIO = 0.45;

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
  critRate?: number;
  critDamage?: number;
}

/** Snapshot of the player's side used to evaluate combo (合击) conditions. */
export interface ComboContext {
  /** Elements of ally skills used so far, in chronological order. */
  elementSequence: FiveElement[];
  swordIntent: number;
  /** Active buff types on the player. */
  buffs: BuffType[];
}

/**
 * Ordered subsequence match: every required element must appear in
 * `elementSequence` in the same order (other elements in between are ignored).
 * Returns the indices of the matched elements in `elementSequence`, or null.
 */
export function matchComboSequence(
  requiredElements: readonly FiveElement[],
  elementSequence: readonly FiveElement[]
): number[] | null {
  if (requiredElements.length === 0) return [];
  const matched: number[] = [];
  let cursor = 0;
  for (let i = 0; i < elementSequence.length && cursor < requiredElements.length; i++) {
    if (elementSequence[i] === requiredElements[cursor]) {
      matched.push(i);
      cursor += 1;
    }
  }
  return cursor === requiredElements.length ? matched : null;
}

/** Pure predicate: are the combo's element sequence, sword intent and buff conditions met? */
export function isComboReady(combo: ComboSkillData, context: ComboContext): boolean {
  const { condition } = combo;
  if (typeof condition.minSwordIntent === 'number' && context.swordIntent < condition.minSwordIntent) {
    return false;
  }
  for (const requiredBuff of condition.requiredBuffs ?? []) {
    if (!context.buffs.includes(requiredBuff)) return false;
  }
  return matchComboSequence(condition.requiredElements, context.elementSequence) !== null;
}

export interface CompanionResolveOptions {
  /** Explicit companion ids (highest priority, e.g. passed by the overworld by story flag). */
  companionIds?: readonly string[];
  battleGroupId?: string;
  /** When provided, group-matched companions additionally require their unlockFlag to be true. */
  storyFlags?: Record<string, boolean | number | string>;
}

/**
 * Pick the companions that join a battle.
 * - `companionIds` (if defined) wins and is used verbatim.
 * - Otherwise companions whose `battleGroups` contains the current group join;
 *   when `storyFlags` is supplied their `unlockFlag` must also be truthy.
 */
export function resolveCompanions(
  companions: readonly CompanionData[],
  options: CompanionResolveOptions = {}
): CompanionData[] {
  const byId = new Map(companions.map((companion) => [companion.id, companion]));
  if (options.companionIds !== undefined) {
    return options.companionIds
      .map((id) => byId.get(id))
      .filter((companion): companion is CompanionData => companion !== undefined);
  }
  return companions.filter((companion) => {
    if (
      companion.battleGroups &&
      companion.battleGroups.length > 0 &&
      (!options.battleGroupId || !companion.battleGroups.includes(options.battleGroupId))
    ) {
      return false;
    }
    if (options.storyFlags && companion.unlockFlag) {
      return options.storyFlags[companion.unlockFlag] === true;
    }
    return true;
  });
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
    combos: ComboSkillData[],
    companions: CompanionData[] = []
  ) {
    this.playerId = player.id;
    this.enemyDataList = enemies;

    for (const skill of skills) {
      this.skillData.set(skill.id, skill);
    }
    for (const combo of combos) {
      this.comboData.set(combo.id, combo);
    }
    for (const companion of companions) {
      for (const extraSkill of companion.extraSkills ?? []) {
        this.skillData.set(extraSkill.id, extraSkill);
      }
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
      critRate: player.critRate ?? DEFAULT_CRIT_RATE,
      critDamage: player.critDamage ?? DEFAULT_CRIT_DAMAGE,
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
        critRate: ENEMY_CRIT_RATE,
        critDamage: DEFAULT_CRIT_DAMAGE,
      };
      this.entities.set(enemyEntity.id, enemyEntity);
    }

    // Companions fight on the player's side: they count as allies (isPlayer is
    // the "ally side" flag everywhere in the system) and are auto-acted by the
    // scene instead of opening the player command menu.
    for (const companion of companions) {
      const companionEntity: BattleEntity = {
        id: companion.id,
        name: companion.name,
        isPlayer: true,
        isCompanion: true,
        spriteKey: companion.spriteKey,
        level: companion.level,
        hp: companion.maxHp,
        maxHp: companion.maxHp,
        mp: companion.maxMp,
        maxMp: companion.maxMp,
        attack: companion.attack,
        defense: companion.defense,
        speed: companion.speed,
        element: companion.element,
        atbGauge: 0,
        isAlive: true,
        buffs: [],
        skills: [...companion.skills],
        color: companion.color,
        swordIntent: 0,
        critRate: companion.critRate ?? DEFAULT_CRIT_RATE,
        critDamage: companion.critDamage ?? DEFAULT_CRIT_DAMAGE,
      };
      this.entities.set(companionEntity.id, companionEntity);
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

      // Speed buffs/debuffs (spd_up / spd_down) accelerate or slow ATB fill.
      entity.atbGauge += this.getEffectiveStat(entity, 'speed') * delta * ATB_FACTOR;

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

      if (entity.isPlayer && !entity.isCompanion) {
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

    // Only the player's own offensive actions can trigger a combo (合击);
    // companion set-up skills are consumed by the player's follow-up.
    const canTriggerCombo =
      entity.isPlayer &&
      !entity.isCompanion &&
      (action.type === 'attack' || action.type === 'skill' || action.type === 'ultimate');
    if (canTriggerCombo) {
      const targetId = 'targetId' in action ? action.targetId : undefined;
      this.checkComboTrigger(entity, targetId);
    }
    this.endTurn(entityId);
  }

  private handleAttack(source: BattleEntity, targetId: string): void {
    const target = this.entities.get(targetId);
    if (!target || !target.isAlive) return;

    const { damage, isCritical } = this.rollDamage(source, target, source.attack, source.element);
    this.applyDamage(source.id, target, damage, isCritical);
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
        const { damage, isCritical } = this.rollDamage(source, target, skill.power, skill.element);
        this.applyDamage(source.id, target, damage, isCritical);
      }
    } else {
      const target = targetId ? this.entities.get(targetId) : null;
      if (target && target.isAlive) {
        const { damage, isCritical } = this.rollDamage(source, target, skill.power, skill.element);
        this.applyDamage(source.id, target, damage, isCritical);
      }
    }

    this.applySkillBuffs(source, skill);
    this.addSwordIntent(source.id, SWORD_INTENT_ON_SKILL);
    this.recordAction(source.id, skill.element, 'skill');
  }

  /** Apply the optional buffs declared on a support skill (e.g. 灵狐守御 → 防御↑). */
  private applySkillBuffs(source: BattleEntity, skill: SkillData): void {
    const buffDefs = skill.applyBuffs;
    if (!buffDefs || buffDefs.length === 0) return;

    for (const buffDef of buffDefs) {
      const recipients = buffDef.target === 'allies' ? this.getAliveAllies() : [source];
      for (const recipient of recipients) {
        if (!recipient.isAlive) continue;
        this.applyBuff(recipient.id, {
          type: buffDef.type,
          value: buffDef.value,
          duration: buffDef.duration,
          sourceId: source.id,
        });
      }
    }
  }

  private handleUltimate(source: BattleEntity, targetId?: string): void {
    if (source.swordIntent < SWORD_INTENT_MAX) return;

    source.swordIntent = 0;
    this.emit('sword_intent_changed', { type: 'sword_intent_changed', entityId: source.id, value: 0 } as BattleEvent);

    const power = ULTIMATE_BASE_POWER + source.level * ULTIMATE_POWER_PER_LEVEL;
    const target = targetId ? this.entities.get(targetId) : null;

    if (target && target.isAlive) {
      const { damage, isCritical } = this.rollDamage(source, target, power, source.element);
      this.applyDamage(source.id, target, damage, isCritical);
    } else {
      const enemies = this.getAliveEnemies();
      if (enemies.length > 0) {
        const randomTarget = enemies[Math.floor(Math.random() * enemies.length)];
        const { damage, isCritical } = this.rollDamage(source, randomTarget, power, source.element);
        this.applyDamage(source.id, randomTarget, damage, isCritical);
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

  /**
   * Full damage roll. One random roll drives both the 0.9–1.1 variance and the
   * critical hit: rolling in the top `critRate` slice of the range crits
   * (default 10% for the player, 5% for enemies) and multiplies the damage.
   * This keeps `calculateDamage` deterministic under a mocked Math.random.
   */
  private rollDamage(
    source: BattleEntity,
    target: BattleEntity,
    power: number,
    element: FiveElement
  ): { damage: number; isCritical: boolean } {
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

    const roll = Math.random();
    const variance = DAMAGE_VARIANCE_MIN + roll * DAMAGE_VARIANCE_RANGE;
    damage = Math.max(1, Math.floor(damage * variance));

    const critRate = Math.max(0, Math.min(1, source.critRate ?? DEFAULT_CRIT_RATE));
    const isCritical = critRate > 0 && roll >= 1 - critRate;
    if (isCritical) {
      damage = Math.max(1, Math.floor(damage * (source.critDamage ?? DEFAULT_CRIT_DAMAGE)));
    }

    return { damage, isCritical };
  }

  calculateDamage(
    source: BattleEntity,
    target: BattleEntity,
    power: number,
    element: FiveElement
  ): number {
    return this.rollDamage(source, target, power, element).damage;
  }

  getElementModifier(attackerElement: FiveElement, targetElement: FiveElement): number {
    if (attackerElement === targetElement) return 1.0;
    if (ELEMENT_ADVANTAGE_MAP[attackerElement] === targetElement) return ELEMENT_ADVANTAGE;
    if (ELEMENT_ADVANTAGE_MAP[targetElement] === attackerElement) return ELEMENT_DISADVANTAGE;
    return 1.0;
  }

  private applyDamage(sourceId: string, target: BattleEntity, damage: number, isCritical = false): void {
    target.hp = Math.max(0, target.hp - damage);
    this.emit('damage_dealt', {
      type: 'damage_dealt',
      sourceId,
      targetId: target.id,
      damage,
      isCritical,
    } as BattleEvent);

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
    // 剑意只属于玩家本体：同伴虽然属于己方（isPlayer=true），但不累积剑意，
    // 否则会污染玩家的剑意条与合击判定。
    if (!entity || !entity.isPlayer || entity.isCompanion) return;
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
      return { type: 'skill', skillId: skill.id, targetId: this.pickEnemyTarget().id };
    }

    return { type: 'attack', targetId: this.pickEnemyTarget().id };
  }

  /** Enemies may strike the player or any companion still standing. */
  private pickEnemyTarget(): BattleEntity {
    const allies = this.getAliveAllies();
    if (allies.length === 0) return this.entities.get(this.playerId)!;
    return allies[Math.floor(Math.random() * allies.length)] ?? allies[0];
  }

  private recordAction(entityId: string, element: FiveElement, actionType: string): void {
    this.recentActions.push({ entityId, element, actionType });
    if (this.recentActions.length > 10) {
      this.recentActions.shift();
    }
  }

  /** Ally (player + companions) skill elements in chronological order. */
  private getAllySkillElementSequence(): FiveElement[] {
    return this.recentActions
      .filter((action) => action.actionType === 'skill' && this.entities.get(action.entityId)?.isPlayer)
      .map((action) => action.element);
  }

  /** Snapshot of the combo conditions (also handy for tests and debug UI). */
  getComboContext(): ComboContext {
    const player = this.entities.get(this.playerId);
    return {
      elementSequence: this.getAllySkillElementSequence(),
      swordIntent: player?.swordIntent ?? 0,
      buffs: player ? player.buffs.map((buff) => buff.type) : [],
    };
  }

  /**
   * Evaluate combos after the player's offensive action. The first combo whose
   * conditions hold fires: its matched skill sequence is consumed, extra damage
   * is dealt to the preferred (or first living) enemy, and `combo_triggered`
   * is emitted for the scene's banner/log/float.
   */
  private checkComboTrigger(entity: BattleEntity, preferredTargetId?: string): void {
    if (!entity.isPlayer || entity.isCompanion) return;
    if (this.turnState === 'ended') return;

    const player = this.entities.get(this.playerId);
    if (!player || !player.isAlive) return;

    const aliveEnemies = this.getAliveEnemies();
    if (aliveEnemies.length === 0) return;

    const context = this.getComboContext();
    for (const combo of this.comboData.values()) {
      if (!isComboReady(combo, context)) continue;
      const matched = matchComboSequence(combo.condition.requiredElements, context.elementSequence);
      if (!matched) continue;

      // Consume the matched skill actions so one sequence cannot fire twice.
      const skillActions = this.recentActions.filter(
        (action) => action.actionType === 'skill' && this.entities.get(action.entityId)?.isPlayer
      );
      const consumed = new Set(matched.map((index) => skillActions[index]));
      this.recentActions = this.recentActions.filter((action) => !consumed.has(action));

      const preferred = preferredTargetId ? this.entities.get(preferredTargetId) : undefined;
      const target =
        preferred && !preferred.isPlayer && preferred.isAlive ? preferred : aliveEnemies[0];

      const { damage, isCritical } = this.rollDamage(player, target, combo.power, combo.element);
      this.applyDamage(player.id, target, damage, isCritical);

      const actorIds = new Set<string>([player.id]);
      for (const index of matched) actorIds.add(skillActions[index].entityId);

      this.emit('combo_triggered', {
        type: 'combo_triggered',
        comboId: combo.id,
        entityIds: Array.from(actorIds),
        targetId: target.id,
        damage,
        isCritical,
      } as BattleEvent);
      break;
    }
  }

  /**
   * Deterministic AI for companion units:
   * 1. heal self when badly hurt, 2. grant buffs a combo is waiting for,
   * 3. use an attack skill that completes a combo's element sequence,
   * 4. fall back to AoE / single-target skill / basic attack.
   */
  getCompanionAction(entityId: string): BattleAction {
    const companion = this.entities.get(entityId);
    if (!companion || !companion.isAlive || !companion.isCompanion) return { type: 'defend' };

    const enemies = this.getAliveEnemies();
    if (enemies.length === 0) return { type: 'defend' };

    const player = this.entities.get(this.playerId);
    const usableSkills = companion.skills
      .map((sid) => this.skillData.get(sid))
      .filter((s): s is SkillData => s !== undefined && companion.mp >= s.mpCost);

    // 1. Self-preservation: heal up when badly hurt.
    const healSkill = usableSkills.find(
      (s) => s.targetType === 'self' && s.power > 0 && s.element === 'water'
    );
    if (healSkill && companion.hp <= companion.maxHp * COMPANION_LOW_HP_RATIO) {
      return { type: 'skill', skillId: healSkill.id, targetId: companion.id };
    }

    // 2. Team support: grant a buff that a ready combo still requires (e.g. 土生金锐 needs 防御↑).
    const supportSkill = usableSkills.find((s) => (s.applyBuffs?.length ?? 0) > 0 && s.power === 0);
    if (supportSkill && player && player.isAlive) {
      const comboNeedsBuff = [...this.comboData.values()].some((combo) => {
        const requiredBuffs = combo.condition.requiredBuffs ?? [];
        if (requiredBuffs.length === 0) return false;
        if (player.swordIntent < (combo.condition.minSwordIntent ?? 0)) return false;
        return requiredBuffs.some(
          (buffType) =>
            !player.buffs.some((buff) => buff.type === buffType) &&
            (supportSkill.applyBuffs ?? []).some((applied) => applied.type === buffType)
        );
      });
      if (comboNeedsBuff) return { type: 'skill', skillId: supportSkill.id };
    }

    // 3. Combo set-up: use an attack skill whose element completes a required sequence.
    const sequence = this.getAllySkillElementSequence();
    const attackSkills = usableSkills.filter((s) => s.power > 0 && s.targetType !== 'self');
    for (const candidate of attackSkills) {
      const nextSequence = [...sequence, candidate.element];
      const completesCombo = [...this.comboData.values()].some((combo) => {
        if (matchComboSequence(combo.condition.requiredElements, sequence) !== null) return false;
        if (matchComboSequence(combo.condition.requiredElements, nextSequence) === null) return false;
        return (combo.condition.requiredBuffs ?? []).every((buffType) =>
          player ? player.buffs.some((buff) => buff.type === buffType) : false
        );
      });
      if (completesCombo) {
        return {
          type: 'skill',
          skillId: candidate.id,
          targetId: candidate.targetType === 'all' ? undefined : enemies[0].id,
        };
      }
    }

    // 4. Default routine: AoE when outnumbered, else single-target skill, else basic attack.
    const aoeSkill = attackSkills.find((s) => s.targetType === 'all');
    if (aoeSkill && enemies.length >= 2) return { type: 'skill', skillId: aoeSkill.id };
    const singleSkill = attackSkills.find((s) => s.targetType === 'single');
    if (singleSkill) return { type: 'skill', skillId: singleSkill.id, targetId: enemies[0].id };
    return { type: 'attack', targetId: enemies[0].id };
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

  /** All companion units (alive or fallen) that joined this battle. */
  getCompanions(): BattleEntity[] {
    return Array.from(this.entities.values()).filter((e) => e.isCompanion);
  }

  /** Living ally-side units: the player plus any companions. */
  getAliveAllies(): BattleEntity[] {
    return Array.from(this.entities.values()).filter((e) => e.isPlayer && e.isAlive);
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
