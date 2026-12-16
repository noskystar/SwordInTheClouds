import { EventEmitter } from '../utils/event-emitter';
import type { SwordHeartMilestone, SwordHeartEvent } from '../types/sword-heart';

export const SWORD_HEART_BASE_EXP = 100;
export const SWORD_HEART_EXP_MULTIPLIER = 1.4;
export const SWORD_HEART_MAX_LEVEL = 10;

export type SwordHeartAlignment = 'righteous' | 'neutral' | 'demonic';

/**
 * Alignment drifts one step toward the source alignment per event instead of
 * flipping instantly, so moral choices have gradual consequences.
 */
const ALIGNMENT_DRIFT_MAP: Record<
  SwordHeartAlignment,
  Partial<Record<SwordHeartAlignment, SwordHeartAlignment>>
> = {
  righteous: { neutral: 'righteous', demonic: 'neutral' },
  neutral: { righteous: 'righteous', demonic: 'demonic' },
  demonic: { neutral: 'demonic', righteous: 'neutral' },
};

export const DEFAULT_MILESTONES: SwordHeartMilestone[] = [
  {
    level: 1,
    expRequired: 0,
    name: '剑心初萌',
    description: '剑道之心刚刚萌芽，对剑诀有初步领悟',
    passiveEffect: '剑诀伤害+5%',
  },
  {
    level: 3,
    expRequired: 0,
    name: '剑意通明',
    description: '剑意初成，剑招更加凌厉',
    statBonus: { attack: 5 },
    passiveEffect: '暴击率+3%',
  },
  {
    level: 5,
    expRequired: 0,
    name: '剑气化形',
    description: '剑气可离体而出，隔空伤敌',
    unlockedSkill: 'remote_sword_qi',
    statBonus: { attack: 10, critRate: 0.05 },
    passiveEffect: '剑意积累速度+20%',
  },
  {
    level: 7,
    expRequired: 0,
    name: '人剑合一',
    description: '人与剑融为一体，攻防一体',
    statBonus: { attack: 15, critDamage: 0.2 },
    passiveEffect: '受到攻击时20%概率反弹30%伤害',
  },
  {
    level: 10,
    expRequired: 0,
    name: '剑心通明',
    description: '剑心圆满，万剑臣服',
    unlockedSkill: 'sword_domain',
    statBonus: { attack: 25, critRate: 0.1, critDamage: 0.3 },
    passiveEffect: '剑诀伤害+30%，剑意上限+50',
  },
];

export class SwordHeartSystem {
  private eventEmitter = new EventEmitter();
  private level = 1;
  private exp = 0;
  private alignment: SwordHeartAlignment = 'neutral';
  private milestones: SwordHeartMilestone[];
  /** Milestones sorted by level descending, precomputed for cheap lookups. */
  private milestonesByLevelDesc: SwordHeartMilestone[];

  constructor(milestones: SwordHeartMilestone[] = DEFAULT_MILESTONES) {
    this.milestones = milestones.map((m) => ({
      ...m,
      expRequired: this.calculateExpForLevel(m.level),
    }));
    // Stable sort keeps the input order among milestones sharing a level.
    this.milestonesByLevelDesc = [...this.milestones].sort((a, b) => b.level - a.level);
  }

  on(event: string, callback: (data: unknown) => void): void {
    this.eventEmitter.on(event, callback);
  }

  off(event: string, callback: (data: unknown) => void): void {
    this.eventEmitter.off(event, callback);
  }

  private emit(event: string, data?: unknown): void {
    this.eventEmitter.emit(event, data);
  }

  private calculateExpForLevel(level: number): number {
    if (level <= 1) return 0;
    return Math.floor(SWORD_HEART_BASE_EXP * Math.pow(SWORD_HEART_EXP_MULTIPLIER, level - 2));
  }

  getExpToNextLevel(): number {
    if (this.level >= SWORD_HEART_MAX_LEVEL) return 0;
    return this.calculateExpForLevel(this.level + 1);
  }

  getLevel(): number {
    return this.level;
  }

  getExp(): number {
    return this.exp;
  }

  getAlignment(): SwordHeartAlignment {
    return this.alignment;
  }

  getProgress(): number {
    if (this.level >= SWORD_HEART_MAX_LEVEL) return 1;
    const expForCurrentLevel = this.calculateExpForLevel(this.level);
    const expForNextLevel = this.calculateExpForLevel(this.level + 1);
    const span = expForNextLevel - expForCurrentLevel;
    if (span <= 0) return 1;
    return Math.min(1, Math.max(0, (this.exp - expForCurrentLevel) / span));
  }

  gainExp(amount: number, sourceAlignment?: SwordHeartAlignment): void {
    if (this.level >= SWORD_HEART_MAX_LEVEL) return;
    // Ignore negative or non-finite gains; exp must never go backwards.
    if (!Number.isFinite(amount) || amount < 0) return;

    // Alignment drift
    if (sourceAlignment) {
      this.updateAlignment(sourceAlignment);
    }

    this.exp += amount;
    this.emit('sword_heart_exp_gained', { amount, currentExp: this.exp, level: this.level });

    while (this.level < SWORD_HEART_MAX_LEVEL && this.exp >= this.calculateExpForLevel(this.level + 1)) {
      this.levelUp();
    }
  }

  private levelUp(): void {
    if (this.level >= SWORD_HEART_MAX_LEVEL) return;

    this.level += 1;
    const milestone = this.getMilestoneForLevel(this.level);

    this.emit('sword_heart_level_up', {
      newLevel: this.level,
      milestone,
    });
  }

  private updateAlignment(newAlignment: SwordHeartAlignment): void {
    if (this.alignment === newAlignment) return;

    const newState = ALIGNMENT_DRIFT_MAP[this.alignment][newAlignment];
    if (newState && newState !== this.alignment) {
      this.alignment = newState;
      this.emit('alignment_changed', { alignment: this.alignment });
    }
  }

  /** Restore saved progress without emitting level-up events (clamped, NaN-safe). */
  loadProgress(level: number, exp: number, alignment?: SwordHeartAlignment): void {
    this.level = Math.max(1, Math.min(SWORD_HEART_MAX_LEVEL, Math.floor(Number.isFinite(level) ? level : 1)));
    this.exp = Math.max(0, Math.floor(Number.isFinite(exp) ? exp : 0));
    if (alignment) this.alignment = alignment;
  }

  /** Cumulative exp needed to reach a level (public read-only helper for persistence). */
  getExpForLevel(level: number): number {
    return this.calculateExpForLevel(level);
  }

  getMilestoneForLevel(level: number): SwordHeartMilestone | undefined {
    return this.milestonesByLevelDesc.find((m) => m.level <= level);
  }

  getCurrentMilestone(): SwordHeartMilestone | undefined {
    return this.getMilestoneForLevel(this.level);
  }

  getUnlockedSkills(): string[] {
    const skills: string[] = [];
    for (const milestone of this.milestones) {
      if (milestone.level <= this.level && milestone.unlockedSkill) {
        skills.push(milestone.unlockedSkill);
      }
    }
    return skills;
  }

  getStatBonuses(): { attack?: number; critRate?: number; critDamage?: number } {
    const bonuses: { attack?: number; critRate?: number; critDamage?: number } = {};
    for (const milestone of this.milestones) {
      if (milestone.level <= this.level && milestone.statBonus) {
        bonuses.attack = (bonuses.attack ?? 0) + (milestone.statBonus.attack ?? 0);
        bonuses.critRate = (bonuses.critRate ?? 0) + (milestone.statBonus.critRate ?? 0);
        bonuses.critDamage = (bonuses.critDamage ?? 0) + (milestone.statBonus.critDamage ?? 0);
      }
    }
    return bonuses;
  }

  processEvent(event: SwordHeartEvent): void {
    this.gainExp(event.expGain, event.alignment);
    this.emit('sword_heart_event', { event });
  }
}
