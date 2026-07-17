import { EventEmitter } from '../utils/event-emitter';
import type { RealmName, RealmStage, RealmData, RealmBreakthroughResult } from '../types/realm';

export const REALM_ORDER: RealmName[] = ['lienqi', 'zhuji', 'jindan', 'yuanying', 'huashen'];

export const REALM_DATA: Record<RealmName, RealmData> = {
  lienqi: {
    id: 'lienqi',
    name: '炼气',
    displayName: '炼气期',
    stages: 3,
    expRequired: 100,
    statBonus: { maxHp: 20, maxMp: 10, attack: 5, defense: 3, speed: 2 },
  },
  zhuji: {
    id: 'zhuji',
    name: '筑基',
    displayName: '筑基期',
    stages: 3,
    expRequired: 300,
    statBonus: { maxHp: 50, maxMp: 25, attack: 12, defense: 8, speed: 5 },
  },
  jindan: {
    id: 'jindan',
    name: '金丹',
    displayName: '金丹期',
    stages: 3,
    expRequired: 800,
    statBonus: { maxHp: 100, maxMp: 50, attack: 25, defense: 15, speed: 10 },
  },
  yuanying: {
    id: 'yuanying',
    name: '元婴',
    displayName: '元婴期',
    stages: 3,
    expRequired: 2000,
    statBonus: { maxHp: 200, maxMp: 100, attack: 50, defense: 30, speed: 20 },
  },
  huashen: {
    id: 'huashen',
    name: '化神',
    displayName: '化神期',
    stages: 3,
    expRequired: 5000,
    statBonus: { maxHp: 400, maxMp: 200, attack: 100, defense: 60, speed: 40 },
  },
};

const STAGE_NAMES = ['初期', '中期', '后期'];

export class RealmSystem {
  private eventEmitter = new EventEmitter();
  private currentRealm: RealmStage;
  private cultivationExp = 0;

  constructor(initialRealm: RealmName = 'lienqi', initialStage = 1) {
    const data = REALM_DATA[initialRealm];
    // Clamp the stage into the valid range so displayName never breaks.
    const stage = Math.min(Math.max(Math.trunc(initialStage), 1), data.stages);
    this.currentRealm = {
      realm: initialRealm,
      stage,
      name: data.name,
      displayName: RealmSystem.buildDisplayName(initialRealm, stage),
    };
  }

  private static buildDisplayName(realm: RealmName, stage: number): string {
    return `${REALM_DATA[realm].displayName}·${STAGE_NAMES[stage - 1]}`;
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

  getCurrentRealm(): RealmStage {
    return { ...this.currentRealm };
  }

  getCultivationExp(): number {
    return this.cultivationExp;
  }

  getExpRequired(): number {
    return REALM_DATA[this.currentRealm.realm].expRequired;
  }

  getProgress(): number {
    const required = this.getExpRequired();
    if (required <= 0) return 1;
    return Math.min(1, this.cultivationExp / required);
  }

  gainCultivationExp(amount: number): void {
    // Ignore non-positive or non-finite gains; exp must never go backwards.
    if (!Number.isFinite(amount) || amount <= 0) return;

    this.cultivationExp += amount;
    this.emit('cultivation_exp_gained', { amount, current: this.cultivationExp, required: this.getExpRequired() });

    while (this.canBreakthrough()) {
      this.attemptBreakthrough();
    }
  }

  canBreakthrough(): boolean {
    return !this.isMaxRealm() && this.cultivationExp >= this.getExpRequired();
  }

  attemptBreakthrough(): RealmBreakthroughResult {
    // A breakthrough must never succeed without meeting its conditions;
    // otherwise expRequired would be subtracted and exp could go negative.
    if (!this.canBreakthrough()) {
      return {
        success: false,
        reason: this.isMaxRealm() ? 'max_realm' : 'insufficient_exp',
        previousRealm: this.getCurrentRealm(),
        previousStage: this.currentRealm.stage,
        expRequired: this.isMaxRealm() ? 0 : this.getExpRequired(),
      };
    }

    const oldRealm = this.getCurrentRealm();
    const data = REALM_DATA[this.currentRealm.realm];

    this.cultivationExp -= data.expRequired;

    if (this.currentRealm.stage < data.stages) {
      // Advance stage within realm
      this.currentRealm.stage += 1;
    } else {
      // Advance to next realm
      const nextIndex = REALM_ORDER.indexOf(this.currentRealm.realm) + 1;
      if (nextIndex < REALM_ORDER.length) {
        this.currentRealm.realm = REALM_ORDER[nextIndex];
        this.currentRealm.stage = 1;
        this.currentRealm.name = REALM_DATA[this.currentRealm.realm].name;
      }
    }

    this.currentRealm.displayName = RealmSystem.buildDisplayName(
      this.currentRealm.realm,
      this.currentRealm.stage
    );

    const result: RealmBreakthroughResult = {
      success: true,
      oldRealm,
      newRealm: { ...this.currentRealm },
      statBonuses: data.statBonus,
    };

    this.emit('realm_breakthrough', result);
    return result;
  }

  getStatBonuses(): { maxHp: number; maxMp: number; attack: number; defense: number; speed: number } {
    const totalBonuses = { maxHp: 0, maxMp: 0, attack: 0, defense: 0, speed: 0 };
    const currentIndex = REALM_ORDER.indexOf(this.currentRealm.realm);

    for (let i = 0; i <= currentIndex; i++) {
      const data = REALM_DATA[REALM_ORDER[i]];
      // Fully completed realms grant all stages; the current realm only
      // grants the stages already broken through.
      const completedStages = i < currentIndex ? data.stages : this.currentRealm.stage - 1;
      totalBonuses.maxHp += data.statBonus.maxHp * completedStages;
      totalBonuses.maxMp += data.statBonus.maxMp * completedStages;
      totalBonuses.attack += data.statBonus.attack * completedStages;
      totalBonuses.defense += data.statBonus.defense * completedStages;
      totalBonuses.speed += data.statBonus.speed * completedStages;
    }

    return totalBonuses;
  }

  isMaxRealm(): boolean {
    const lastRealm = REALM_ORDER[REALM_ORDER.length - 1];
    return (
      this.currentRealm.realm === lastRealm &&
      this.currentRealm.stage === REALM_DATA[lastRealm].stages
    );
  }
}
