import { EventEmitter } from '../utils/event-emitter';
import type { GameSaveData } from '../types/save';

export const SAVE_KEY = 'sword_in_the_clouds_save';
export const SAVE_VERSION = '1.0';

export class SaveSystem {
  private eventEmitter = new EventEmitter();
  private cache: GameSaveData | null = null;

  constructor() {
    this.loadFromStorage();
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

  hasSave(): boolean {
    return this.cache !== null;
  }

  getSaveData(): GameSaveData | null {
    return this.cache ? (JSON.parse(JSON.stringify(this.cache)) as GameSaveData) : null;
  }

  save(data: GameSaveData): boolean {
    try {
      const saveData: GameSaveData = {
        ...data,
        version: SAVE_VERSION,
        timestamp: Date.now(),
      };
      const serialized = JSON.stringify(saveData);
      localStorage.setItem(SAVE_KEY, serialized);
      this.cache = saveData;
      this.emit('saved', { timestamp: saveData.timestamp });
      return true;
    } catch {
      return false;
    }
  }

  load(): GameSaveData | null {
    this.loadFromStorage();
    if (this.cache) {
      this.emit('loaded', { data: this.cache });
    }
    return this.cache;
  }

  delete(): boolean {
    try {
      localStorage.removeItem(SAVE_KEY);
      this.cache = null;
      this.emit('deleted', {});
      return true;
    } catch {
      return false;
    }
  }

  exportToJSON(): string | null {
    if (!this.cache) return null;
    return JSON.stringify(this.cache, null, 2);
  }

  importFromJSON(json: string): boolean {
    try {
      const data = this.normalizeSaveData(JSON.parse(json));
      if (!data) return false;
      return this.save(data);
    } catch {
      return false;
    }
  }

  private loadFromStorage(): void {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      this.cache = raw ? this.normalizeSaveData(JSON.parse(raw)) : null;
    } catch {
      this.cache = null;
    }
  }

  // 反序列化兼容与版本容错：
  // - 结构损坏（非对象、缺少 version/player 等核心字段）的存档视为无效；
  // - 旧版本存档缺失的后续新增字段用默认值补齐，保证可平滑加载。
  private normalizeSaveData(raw: unknown): GameSaveData | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

    const data = raw as Partial<GameSaveData>;
    if (typeof data.version !== 'string') return null;

    const player = data.player;
    if (!player || typeof player !== 'object') return null;
    if (!player.stats || typeof player.stats !== 'object') return null;
    if (!player.position || typeof player.position !== 'object') return null;

    return {
      version: data.version,
      timestamp: typeof data.timestamp === 'number' ? data.timestamp : Date.now(),
      player,
      inventory: {
        slots: Array.isArray(data.inventory?.slots) ? data.inventory.slots : [],
        equipped: data.inventory?.equipped ?? {},
      },
      quests: {
        active: Array.isArray(data.quests?.active) ? data.quests.active : [],
        completed: Array.isArray(data.quests?.completed) ? data.quests.completed : [],
      },
      world: {
        unlockedAreas: Array.isArray(data.world?.unlockedAreas) ? data.world.unlockedAreas : [],
        currentTime: typeof data.world?.currentTime === 'number' ? data.world.currentTime : 360,
        currentPhase: data.world?.currentPhase ?? 'dawn',
      },
      story: {
        flags: data.story?.flags ?? {},
        choices: Array.isArray(data.story?.choices) ? data.story.choices : [],
        charactersHelped: Array.isArray(data.story?.charactersHelped) ? data.story.charactersHelped : [],
        itemsCollected: Array.isArray(data.story?.itemsCollected) ? data.story.itemsCollected : [],
        morality: typeof data.story?.morality === 'number' ? data.story.morality : 0,
        swordHeart: typeof data.story?.swordHeart === 'number' ? data.story.swordHeart : 0,
        affinity: data.story?.affinity ?? {},
        affection: data.story?.affection ?? {},
        achievements: Array.isArray(data.story?.achievements)
          ? data.story.achievements.filter((id): id is string => typeof id === 'string')
          : [],
      },
    };
  }
}
