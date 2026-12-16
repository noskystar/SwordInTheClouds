import { EventEmitter } from '../utils/event-emitter';
import achievementsData from '../data/achievements.json';

export interface AchievementCondition {
  /** 所有旗标都必须为 true。 */
  flags?: string[];
  /** 任意一个旗标为 true 即可。 */
  anyFlags?: string[];
  minSwordHeart?: number;
  minAffection?: number;
  minLevel?: number;
  questCompleted?: string;
}

export interface AchievementData {
  id: string;
  name: string;
  description: string;
  condition: AchievementCondition;
}

export interface AchievementView extends AchievementData {
  unlocked: boolean;
}

export interface AchievementCheckState {
  flags: Record<string, boolean | number | string>;
  swordHeart: number;
  affinity: Record<string, number>;
  level: number;
  completedQuests: string[];
}

export const ACHIEVEMENTS: AchievementData[] = achievementsData as AchievementData[];

export class AchievementSystem {
  private eventEmitter = new EventEmitter();
  private unlocked = new Set<string>();

  on(event: string, callback: (data: unknown) => void): void {
    this.eventEmitter.on(event, callback);
  }

  off(event: string, callback: (data: unknown) => void): void {
    this.eventEmitter.off(event, callback);
  }

  private emit(event: string, data?: unknown): void {
    this.eventEmitter.emit(event, data);
  }

  /** Restore unlocked achievement ids from save (unknown ids are ignored). */
  loadUnlocked(ids: string[]): void {
    this.unlocked.clear();
    const known = new Set(ACHIEVEMENTS.map((a) => a.id));
    for (const id of ids ?? []) {
      if (typeof id === 'string' && known.has(id)) this.unlocked.add(id);
    }
  }

  getUnlockedIds(): string[] {
    return ACHIEVEMENTS.filter((a) => this.unlocked.has(a.id)).map((a) => a.id);
  }

  isUnlocked(id: string): boolean {
    return this.unlocked.has(id);
  }

  getViews(): AchievementView[] {
    return ACHIEVEMENTS.map((a) => ({ ...a, unlocked: this.unlocked.has(a.id) }));
  }

  /** Evaluate all achievements; returns newly unlocked ones in declaration order. */
  check(state: AchievementCheckState): AchievementData[] {
    const newlyUnlocked: AchievementData[] = [];
    for (const achievement of ACHIEVEMENTS) {
      if (this.unlocked.has(achievement.id)) continue;
      if (!this.matches(achievement.condition, state)) continue;
      this.unlocked.add(achievement.id);
      newlyUnlocked.push(achievement);
      this.emit('achievement_unlocked', { achievement });
    }
    return newlyUnlocked;
  }

  private matches(condition: AchievementCondition, state: AchievementCheckState): boolean {
    if (condition.flags) {
      for (const flag of condition.flags) {
        if (state.flags[flag] !== true) return false;
      }
    }
    if (condition.anyFlags && !condition.anyFlags.some((flag) => state.flags[flag] === true)) {
      return false;
    }
    if (condition.minSwordHeart !== undefined && state.swordHeart < condition.minSwordHeart) {
      return false;
    }
    if (condition.minAffection !== undefined) {
      const values = Object.values(state.affinity).filter((v) => typeof v === 'number' && Number.isFinite(v));
      if (!values.some((v) => v >= condition.minAffection!)) return false;
    }
    if (condition.minLevel !== undefined && state.level < condition.minLevel) {
      return false;
    }
    if (condition.questCompleted && !state.completedQuests.includes(condition.questCompleted)) {
      return false;
    }
    return true;
  }
}
