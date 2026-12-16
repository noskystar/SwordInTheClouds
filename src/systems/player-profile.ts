import type { PlayerSaveData } from '../types/save';
import type { PlayerBattleStats } from './battle-system';
import type { EquipmentStatBonus } from './equipment-system';
import type { FiveElement } from '../types/battle';

export const PLAYER_NAME = '林疏影';
export const STARTER_SKILLS = ['slash_metal', 'heal_spring', 'flame_burst'];

export interface PlayerProfile {
  name: string;
  level: number;
  exp: number;
  expToNext: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  attack: number;
  defense: number;
  speed: number;
  critRate: number;
  critDamage: number;
  element: FiveElement;
  skills: string[];
  /** Sword-heart points (0-100), driven by dialogue choices. */
  swordHeart: number;
}

export function expToNextLevel(level: number): number {
  return Math.floor(80 * Math.pow(1.5, Math.max(0, level - 1)));
}

export function createDefaultProfile(): PlayerProfile {
  return {
    name: PLAYER_NAME,
    level: 1,
    exp: 0,
    expToNext: expToNextLevel(1),
    hp: 110,
    maxHp: 110,
    mp: 60,
    maxMp: 60,
    attack: 16,
    defense: 8,
    speed: 100,
    critRate: 0.05,
    critDamage: 1.5,
    element: 'metal',
    skills: [...STARTER_SKILLS],
    swordHeart: 50,
  };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Reconstruct a playable profile from any (possibly older/partial) save. */
export function profileFromSave(player: PlayerSaveData | null | undefined): PlayerProfile {
  const base = createDefaultProfile();
  if (!player || typeof player !== 'object') return base;

  const stats = (player.stats ?? {}) as Partial<PlayerSaveData['stats']>;
  const level = isFiniteNumber(player.level) && player.level >= 1 ? Math.floor(player.level) : base.level;
  const maxHp = isFiniteNumber(stats.maxHp) && stats.maxHp > 0 ? Math.floor(stats.maxHp) : base.maxHp;
  const maxMp = isFiniteNumber(stats.maxMp) && stats.maxMp >= 0 ? Math.floor(stats.maxMp) : base.maxMp;
  const extraSkills = Array.isArray((player as PlayerSaveData & { skills?: unknown }).skills)
    ? ((player as PlayerSaveData & { skills?: string[] }).skills ?? []).filter(
        (s): s is string => typeof s === 'string'
      )
    : [];
  const skills = Array.from(new Set([...STARTER_SKILLS, ...extraSkills]));
  const element = (
    typeof stats.element === 'string' ? stats.element : base.element
  ) as FiveElement;

  return {
    name: typeof player.name === 'string' && player.name ? player.name : base.name,
    level,
    exp: isFiniteNumber(player.exp) && player.exp >= 0 ? Math.floor(player.exp) : 0,
    expToNext: expToNextLevel(level),
    hp: isFiniteNumber(stats.hp)
      ? Math.max(1, Math.min(maxHp, Math.floor(stats.hp)))
      : maxHp,
    maxHp,
    mp: isFiniteNumber(stats.mp)
      ? Math.max(0, Math.min(maxMp, Math.floor(stats.mp)))
      : maxMp,
    maxMp,
    attack: isFiniteNumber(stats.attack) ? Math.max(1, Math.floor(stats.attack)) : base.attack,
    defense: isFiniteNumber(stats.defense) ? Math.max(0, Math.floor(stats.defense)) : base.defense,
    speed: isFiniteNumber(stats.speed) ? Math.max(1, Math.floor(stats.speed)) : base.speed,
    critRate: isFiniteNumber(stats.critRate) ? stats.critRate : base.critRate,
    critDamage: isFiniteNumber(stats.critDamage) ? stats.critDamage : base.critDamage,
    element,
    skills,
    swordHeart: base.swordHeart,
  };
}

export function profileToSave(
  profile: PlayerProfile,
  position: PlayerSaveData['position']
): PlayerSaveData & { skills: string[] } {
  return {
    name: profile.name,
    level: profile.level,
    exp: profile.exp,
    stats: {
      hp: Math.max(0, Math.min(profile.maxHp, Math.round(profile.hp))),
      maxHp: profile.maxHp,
      mp: Math.max(0, Math.min(profile.maxMp, Math.round(profile.mp))),
      maxMp: profile.maxMp,
      attack: profile.attack,
      defense: profile.defense,
      speed: profile.speed,
      critRate: profile.critRate,
      critDamage: profile.critDamage,
      element: profile.element,
    },
    position,
    skills: [...profile.skills],
  };
}

export interface LevelUpGain {
  levelsGained: number;
  newLevel: number;
  gained: { maxHp: number; maxMp: number; attack: number; defense: number; speed: number };
}

/**
 * Grant battle experience. Only level-ups actually reached are applied, and
 * each level restores HP/MP so a fresh level always feels rewarding.
 */
export function gainExperience(profile: PlayerProfile, amount: number): LevelUpGain {
  const result: LevelUpGain = {
    levelsGained: 0,
    newLevel: profile.level,
    gained: { maxHp: 0, maxMp: 0, attack: 0, defense: 0, speed: 0 },
  };
  if (!isFiniteNumber(amount) || amount <= 0) return result;

  profile.exp += Math.floor(amount);
  while (profile.level < 20 && profile.exp >= profile.expToNext) {
    profile.exp -= profile.expToNext;
    profile.level += 1;
    profile.maxHp += 14;
    profile.maxMp += 6;
    profile.attack += 3;
    profile.defense += 2;
    profile.speed += 1;
    profile.hp = profile.maxHp;
    profile.mp = profile.maxMp;
    profile.expToNext = expToNextLevel(profile.level);
    result.levelsGained += 1;
    result.gained.maxHp += 14;
    result.gained.maxMp += 6;
    result.gained.attack += 3;
    result.gained.defense += 2;
    result.gained.speed += 1;
  }
  result.newLevel = profile.level;
  return result;
}

export function getRealmDisplay(profile: PlayerProfile): string {
  const level = profile.level;
  if (level >= 15) return '元婴期·初期';
  if (level >= 12) return '金丹期·初期';
  if (level >= 9) return '筑基期·初期';
  if (level >= 6) return '炼气期·后期';
  if (level >= 4) return '炼气期·中期';
  return '炼气期·初期';
}

export function getSwordHeartRank(points: number): string {
  if (points >= 90) return '剑心通明';
  if (points >= 70) return '人剑合一';
  if (points >= 50) return '剑意通明';
  if (points >= 30) return '剑气初萌';
  return '剑心未定';
}

/** Flat / fractional bonuses from story progression (sword heart, bonds, realm). */
export interface BattleStatsBonus {
  maxHp?: number;
  maxMp?: number;
  attack?: number;
  defense?: number;
  speed?: number;
  critRate?: number;
  critDamage?: number;
}

/**
 * Build the battle entity stats including equipment bonuses and optional
 * story-progression bonuses (sword heart / bonds / realm).
 * Equipment critRate/critDamage are stored as percentage points (e.g. 5 = +5%),
 * while profile and story bonus values are fractions (0.05 = 5%).
 */
export function buildBattleStats(
  profile: PlayerProfile,
  equipmentBonus: EquipmentStatBonus = {},
  storyBonus: BattleStatsBonus = {}
): PlayerBattleStats & { hp: number; mp: number } {
  const maxHp = Math.max(1, profile.maxHp + (equipmentBonus.maxHp ?? 0) + (storyBonus.maxHp ?? 0));
  const maxMp = Math.max(0, profile.maxMp + (equipmentBonus.maxMp ?? 0) + (storyBonus.maxMp ?? 0));
  const critRate = Math.max(
    0,
    Math.min(1, profile.critRate + (equipmentBonus.critRate ?? 0) / 100 + (storyBonus.critRate ?? 0))
  );
  const critDamage = Math.max(
    1,
    profile.critDamage + (equipmentBonus.critDamage ?? 0) / 100 + (storyBonus.critDamage ?? 0)
  );
  return {
    id: 'player',
    name: profile.name,
    level: profile.level,
    maxHp,
    maxMp,
    hp: Math.max(1, Math.min(maxHp, profile.hp)),
    mp: Math.max(0, Math.min(maxMp, profile.mp)),
    attack: Math.max(1, profile.attack + (equipmentBonus.attack ?? 0) + (storyBonus.attack ?? 0)),
    defense: Math.max(0, profile.defense + (equipmentBonus.defense ?? 0) + (storyBonus.defense ?? 0)),
    speed: Math.max(1, profile.speed + (equipmentBonus.speed ?? 0) + (storyBonus.speed ?? 0)),
    element: profile.element,
    skills: [...profile.skills],
    color: 0x4a90d9,
    critRate,
    critDamage,
  };
}
