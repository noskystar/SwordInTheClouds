export type FiveElement = 'metal' | 'wood' | 'earth' | 'water' | 'fire';

export type TargetType = 'single' | 'all' | 'self';

export type BuffType =
  | 'atk_up'
  | 'atk_down'
  | 'def_up'
  | 'def_down'
  | 'spd_up'
  | 'spd_down'
  | 'regen'
  | 'poison'
  | 'stun';

/** Buffs a support skill applies when it resolves. */
export interface SkillBuff {
  type: BuffType;
  value: number;
  duration: number;
  /** `self` (default) applies to the caster, `allies` to every living ally unit. */
  target?: 'self' | 'allies';
}

export interface SkillData {
  id: string;
  name: string;
  description: string;
  mpCost: number;
  power: number;
  targetType: TargetType;
  element: FiveElement;
  isUltimate: boolean;
  /** Optional buffs applied after the skill's damage/heal resolves (support skills). */
  applyBuffs?: SkillBuff[];
}

export interface EnemyData {
  id: string;
  name: string;
  level: number;
  maxHp: number;
  maxMp: number;
  attack: number;
  defense: number;
  speed: number;
  element: FiveElement;
  expReward: number;
  dropItems: DropItem[];
  skills: string[];
  color: number;
}

export interface DropItem {
  itemId: string;
  chance: number;
  minQuantity: number;
  maxQuantity: number;
}

export interface BattleGroupData {
  id: string;
  name: string;
  enemies: string[];
  backgroundColor: number;
  /** Optional companion ids that join the player in this battle (data-driven). */
  companionIds?: string[];
}

export interface BattleReward {
  exp: number;
  drops: { itemId: string; quantity: number }[];
}

export interface Buff {
  type: BuffType;
  value: number;
  duration: number;
  sourceId: string;
}

export interface BattleEntity {
  id: string;
  name: string;
  isPlayer: boolean;
  /** True for ally units that are not the player (auto-acted by the scene). */
  isCompanion?: boolean;
  /** Optional sprite key for companion units. */
  spriteKey?: string;
  /** Critical-hit chance in [0, 1]; defaults to the system default when omitted. */
  critRate?: number;
  /** Critical-hit damage multiplier; defaults to the system default when omitted. */
  critDamage?: number;
  level: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  attack: number;
  defense: number;
  speed: number;
  element: FiveElement;
  atbGauge: number;
  isAlive: boolean;
  buffs: Buff[];
  skills: string[];
  color: number;
  swordIntent: number;
  originalEnemyId?: string;
}

/**
 * Data-driven companion definition (src/data/companions.json).
 * A companion fights on the player's side: it accumulates ATB, auto-acts on
 * its turn, can be targeted by enemies and never prevents victory/defeat.
 */
export interface CompanionData {
  id: string;
  name: string;
  title?: string;
  description?: string;
  element: FiveElement;
  level: number;
  maxHp: number;
  maxMp: number;
  attack: number;
  defense: number;
  speed: number;
  color: number;
  /** Phaser texture key used for the battle card (falls back to a colour block). */
  spriteKey?: string;
  /** Skill ids resolved from skills.json (and `extraSkills`). */
  skills: string[];
  /** Skill definitions exclusive to this companion (e.g. support buff skills). */
  extraSkills?: SkillData[];
  /** Story flag that unlocks this companion (optional gating). */
  unlockFlag?: string;
  /** Battle group ids this companion joins when no explicit companionIds is passed. */
  battleGroups?: string[];
  critRate?: number;
  critDamage?: number;
}

export type BattleAction =
  | { type: 'attack'; targetId: string }
  | { type: 'defend' }
  | { type: 'flee' }
  | { type: 'skill'; skillId: string; targetId?: string }
  | { type: 'ultimate'; targetId?: string }
  | { type: 'item'; itemId: string; targetId?: string };

export type BattleResult = 'victory' | 'defeat' | 'fled';

export interface ComboCondition {
  requiredElements: FiveElement[];
  requiredBuffs?: BuffType[];
  minSwordIntent?: number;
}

export interface ComboSkillData {
  id: string;
  name: string;
  description: string;
  power: number;
  element: FiveElement;
  condition: ComboCondition;
}

export type BattleEvent =
  | { type: 'turn_ready'; entityId: string }
  | { type: 'action_executed'; entityId: string; action: BattleAction }
  | { type: 'damage_dealt'; sourceId: string; targetId: string; damage: number; isCritical?: boolean }
  | { type: 'heal'; targetId: string; amount: number }
  | { type: 'mp_changed'; entityId: string; delta: number }
  | { type: 'sword_intent_changed'; entityId: string; value: number }
  | { type: 'buff_applied'; targetId: string; buff: Buff }
  | { type: 'buff_removed'; targetId: string; buffType: BuffType }
  | { type: 'buff_tick'; targetId: string; buffType: BuffType; damage?: number; heal?: number }
  | { type: 'entity_defeated'; entityId: string }
  | { type: 'battle_ended'; result: BattleResult; rewards?: BattleReward }
  | { type: 'flee_attempted'; success: boolean }
  | {
      type: 'combo_triggered';
      comboId: string;
      entityIds: string[];
      /** Target that took the extra combo damage (absent when no enemy was alive). */
      targetId?: string;
      /** Extra damage dealt by the combo. */
      damage?: number;
      isCritical?: boolean;
    }
  | { type: 'defend'; entityId: string };
