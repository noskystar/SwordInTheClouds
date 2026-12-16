import bondsData from '../data/bonds.json';
import skillsData from '../data/skills.json';
import { AFFECTION_THRESHOLDS, type AffectionLevel } from '../types/affection';
import type { RealmName } from '../types/realm';
import { SwordHeartSystem, type SwordHeartAlignment } from './sword-heart-system';
import { RealmSystem } from './realm-system';
import { SWORD_HEART_MAX_LEVEL } from './sword-heart-system';
import { getSwordHeartRank } from './player-profile';

export interface BondEvent {
  threshold: number;
  title: string;
  description: string;
}

export interface BondCharacter {
  id: string;
  name: string;
  title: string;
  description: string;
  defaultAffection: number;
  events: BondEvent[];
}

export interface BondView extends BondCharacter {
  value: number;
  level: AffectionLevel;
  levelName: string;
  tier: number;
  unlockedEvents: BondEvent[];
  nextEvent?: BondEvent;
}

export interface StoryCombatBonus {
  maxHp: number;
  maxMp: number;
  attack: number;
  defense: number;
  speed: number;
  critRate: number;
  critDamage: number;
}

export interface SwordHeartStatus {
  points: number;
  level: number;
  rank: string;
  alignment: SwordHeartAlignment;
  nextLevel: number;
  nextLevelPoints: number | null;
  progress: number;
  statBonus: { attack?: number; critRate?: number; critDamage?: number };
  unlockedSkills: string[];
}

// 剑心值的剧情区间（0-100）映射到 SwordHeartSystem 的 1-10 级。
// 默认开局剑心 50 => 4 级（已越过 3 级里程碑：攻击 +5）。
export const SWORD_HEART_LEVEL_THRESHOLDS = [0, 10, 25, 40, 55, 65, 75, 85, 90, 95] as const;

export const SWORD_HEART_SKILL_POOL: { skillId: string; requiredLevel: number; requiredPoints: number }[] = [
  { skillId: 'remote_sword_qi', requiredLevel: 5, requiredPoints: SWORD_HEART_LEVEL_THRESHOLDS[4] },
  { skillId: 'sword_domain', requiredLevel: 10, requiredPoints: SWORD_HEART_LEVEL_THRESHOLDS[9] },
];

export const BOND_LEVEL_NAMES: Record<AffectionLevel, string> = {
  stranger: '陌路',
  acquaintance: '相识',
  friend: '相知',
  close_friend: '挚友',
  intimate: '知己',
  soulmate: '生死羁绊',
};

export const BONDS: BondCharacter[] = (bondsData as { characters: BondCharacter[] }).characters;

const BOND_LEVEL_ORDER: AffectionLevel[] = [
  'stranger',
  'acquaintance',
  'friend',
  'close_friend',
  'intimate',
  'soulmate',
];

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function clampSwordHeartPoints(points: number): number {
  return Math.round(clampNumber(points, 0, 100));
}

export function getSwordHeartLevelFromPoints(points: number): number {
  const p = clampSwordHeartPoints(points);
  let level = 1;
  for (let i = 0; i < SWORD_HEART_LEVEL_THRESHOLDS.length; i++) {
    if (p >= SWORD_HEART_LEVEL_THRESHOLDS[i]) level = i + 1;
  }
  return Math.min(level, SWORD_HEART_MAX_LEVEL);
}

export function alignmentFromMorality(morality: number): SwordHeartAlignment {
  if (morality >= 15) return 'righteous';
  if (morality <= -15) return 'demonic';
  return 'neutral';
}

/** 依据剧情剑心值构建带进度与阵营的 SwordHeartSystem（不触发升级事件）。 */
export function createStorySwordHeart(
  points: number,
  morality = 0
): SwordHeartSystem {
  const p = clampSwordHeartPoints(points);
  const level = getSwordHeartLevelFromPoints(p);
  const system = new SwordHeartSystem();
  const expCur = system.getExpForLevel(level);
  let exp = expCur;
  if (level < SWORD_HEART_MAX_LEVEL) {
    const curThreshold = SWORD_HEART_LEVEL_THRESHOLDS[level - 1];
    const nextThreshold = SWORD_HEART_LEVEL_THRESHOLDS[level];
    const span = Math.max(1, nextThreshold - curThreshold);
    const ratio = clampNumber((p - curThreshold) / span, 0, 0.999);
    const expNext = system.getExpForLevel(level + 1);
    exp = expCur + Math.floor((expNext - expCur) * ratio);
  }
  system.loadProgress(level, exp, alignmentFromMorality(morality));
  return system;
}

export function getSwordHeartStatus(points: number, morality = 0): SwordHeartStatus {
  const p = clampSwordHeartPoints(points);
  const system = createStorySwordHeart(p, morality);
  const level = system.getLevel();
  const nextLevelPoints =
    level >= SWORD_HEART_MAX_LEVEL ? null : SWORD_HEART_LEVEL_THRESHOLDS[level];
  const curBase = SWORD_HEART_LEVEL_THRESHOLDS[level - 1];
  const nextBase = nextLevelPoints ?? 100;
  const progress = level >= SWORD_HEART_MAX_LEVEL
    ? 1
    : clampNumber((p - curBase) / Math.max(1, nextBase - curBase), 0, 1);
  return {
    points: p,
    level,
    rank: getSwordHeartRank(p),
    alignment: system.getAlignment(),
    nextLevel: Math.min(level + 1, SWORD_HEART_MAX_LEVEL),
    nextLevelPoints,
    progress,
    statBonus: system.getStatBonuses(),
    unlockedSkills: system.getUnlockedSkills(),
  };
}

export function getSkillDisplayName(skillId: string): string {
  const skill = (skillsData as { id: string; name: string }[]).find((s) => s.id === skillId);
  return skill?.name ?? skillId;
}

export function getBondLevel(value: number): AffectionLevel {
  const v = clampNumber(value, 0, 100);
  let level: AffectionLevel = 'stranger';
  for (const candidate of BOND_LEVEL_ORDER) {
    if (v >= AFFECTION_THRESHOLDS[candidate]) level = candidate;
  }
  return level;
}

/** 羁绊档位：0..5（每 20 点一档，上限 5）。 */
export function getBondTier(value: number): number {
  const v = clampNumber(value, 0, 100);
  return Math.min(5, Math.floor(v / 20));
}

export function getBondViews(affinity: Record<string, number>): BondView[] {
  return BONDS.map((character) => {
    const raw = affinity[character.id];
    const value = clampNumber(typeof raw === 'number' ? raw : character.defaultAffection, 0, 100);
    const unlockedEvents = character.events.filter((event) => value >= event.threshold);
    const nextEvent = character.events.find((event) => value < event.threshold);
    return {
      ...character,
      value,
      level: getBondLevel(value),
      levelName: BOND_LEVEL_NAMES[getBondLevel(value)],
      tier: getBondTier(value),
      unlockedEvents,
      nextEvent,
    };
  });
}

/** 羁绊汇总加成：所有角色档位累加（总档位上限 20），让好感真实反哺战斗。 */
export function computeBondBonus(affinity: Record<string, number>): StoryCombatBonus {
  let totalTiers = 0;
  for (const character of BONDS) {
    const raw = affinity[character.id];
    const value = typeof raw === 'number' ? raw : character.defaultAffection;
    totalTiers += getBondTier(value);
  }
  const tiers = Math.min(20, totalTiers);
  return {
    maxHp: tiers * 3,
    maxMp: tiers * 2,
    attack: Math.floor(tiers / 2),
    defense: Math.floor(tiers / 3),
    speed: 0,
    critRate: Math.min(0.1, tiers * 0.005),
    critDamage: 0,
  };
}

/** 等级 -> 境界/阶段（与 getRealmDisplay 的剧情节点对齐）。 */
export function getRealmForLevel(level: number): { realm: RealmName; stage: number } {
  if (level >= 15) return { realm: 'yuanying', stage: 1 };
  if (level >= 12) return { realm: 'jindan', stage: 1 };
  if (level >= 9) return { realm: 'zhuji', stage: 1 };
  if (level >= 6) return { realm: 'lienqi', stage: 3 };
  if (level >= 4) return { realm: 'lienqi', stage: 2 };
  return { realm: 'lienqi', stage: 1 };
}

export function createRealmForLevel(level: number): RealmSystem {
  const { realm, stage } = getRealmForLevel(level);
  return new RealmSystem(realm, stage);
}

/** 汇总剑心 + 羁绊 + 境界三类剧情成长加成，供 buildBattleStats 使用。 */
export function computeStoryCombatBonus(input: {
  swordHeartPoints: number;
  affinity: Record<string, number>;
  level: number;
  morality?: number;
}): StoryCombatBonus {
  const swordHeart = createStorySwordHeart(input.swordHeartPoints, input.morality ?? 0);
  const sh = swordHeart.getStatBonuses();
  const realm = createRealmForLevel(input.level).getStatBonuses();
  const bond = computeBondBonus(input.affinity);
  return {
    maxHp: realm.maxHp + bond.maxHp,
    maxMp: realm.maxMp + bond.maxMp,
    attack: (sh.attack ?? 0) + realm.attack + bond.attack,
    defense: realm.defense + bond.defense,
    speed: realm.speed + bond.speed,
    critRate: (sh.critRate ?? 0) + bond.critRate,
    critDamage: sh.critDamage ?? 0,
  };
}
