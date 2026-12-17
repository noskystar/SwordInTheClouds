import { Scene } from 'phaser';
import { Player } from '../entities/player';
import { NPC, type NPCConfig } from '../entities/npc';
import { DialogueSystem } from '../systems/dialogue-system';
import { DialoguePanel } from '../ui/dialogue-panel';
import chapter1Dialogue from '../data/dialogues/chapter1.json';
import alchemyDialogue from '../data/dialogues/alchemy.json';
import chapter3Dialogue from '../data/dialogues/chapter3.json';
import sideQuestsDialogue from '../data/dialogues/side-quests.json';
import type { DialogueData } from '../types/dialogue';
import type { QuestData } from '../types/quest';
import type { PlayerBattleStats } from '../systems/battle-system';
import { MapLoader, type MapData, type MapObject } from './map-loader';
import { DayNightSystem } from '../systems/day-night-system';
import { QuestSystem } from '../systems/quest-system';
import { WorldSystem } from '../systems/world-system';
import { SaveSystem } from '../systems/save-system';
import { InventorySystem } from '../systems/inventory-system';
import { EquipmentSystem } from '../systems/equipment-system';
import { SettingsSystem } from '../systems/settings-system';
import { AudioSystem, selectMapBgm } from '../systems/audio-system';
import { EndingSystem } from '../systems/ending-system';
import { AffectionSystem } from '../systems/affection-system';
import { AchievementSystem } from '../systems/achievement-system';
import {
  BONDS as STORY_BONDS,
  computeStoryCombatBonus,
  getSkillDisplayName,
  getSwordHeartStatus,
} from '../systems/story-progression';
import type { EndingType } from '../types/ending';
import type { GameSaveData } from '../types/save';
import {
  buildBattleStats,
  gainExperience,
  profileFromSave,
  profileToSave,
  type PlayerProfile,
} from '../systems/player-profile';
import { PauseMenu } from '../ui/pause-menu';
import { TouchControls } from '../ui/touch-controls';
import { pinToScreen, uiTextStyle } from '../ui/text-style';
import { QuestTrackerHUD } from '../ui/quest-tracker-hud';
import { DirectionArrow } from '../ui/direction-arrow';
import { RENDER_SCALE } from '../constants';
import questsData from '../data/quests.json';
import { ITEM_CATALOG } from '../data/item-catalog';
import gateMap from '../data/maps/gate.json';
import mainHallMap from '../data/maps/main_hall.json';
import disciplesHousingMap from '../data/maps/disciples_housing.json';
import meditationRoomMap from '../data/maps/meditation_room.json';
import backMountainMap from '../data/maps/back_mountain.json';
import yunlaiTownMap from '../data/maps/yunlai_town.json';
import libraryMap from '../data/maps/library.json';
import alchemyHallMap from '../data/maps/alchemy_hall.json';
import alchemySecretRoomMap from '../data/maps/alchemy_secret_room.json';
import whiteCityMap from '../data/maps/white_city.json';
import swordTombMap from '../data/maps/sword_tomb.json';
import sealGroundsMap from '../data/maps/seal_grounds.json';
import memorySpaceMap from '../data/maps/memory_space.json';
import battleGroupsData from '../data/battle-groups.json';
import enemiesData from '../data/enemies.json';

interface SceneTransitionData {
  mapId?: string;
  playerX?: number;
  playerY?: number;
  battleResult?: {
    battleGroupId: string;
    result: 'victory' | 'defeat' | 'fled';
    rewards?: { exp: number; drops: { itemId: string; quantity: number }[] };
    itemsUsed?: { itemId: string; quantity: number }[];
    playerHp?: number;
    playerMp?: number;
  };
}

type DialogueKind = 'chapter1' | 'alchemy' | 'chapter3' | 'side';

interface StoryTrigger {
  id: string;
  sceneId: string;
  objectId?: string;
  zone?: { x: number; y: number; w: number; h: number };
  requiredFlags: Record<string, boolean>;
  requiredAnyFlags?: string[];
  blockedFlags?: string[];
  dialogueNodeId: string;
  /** 对话文件，缺省为第一章 chapter1.json */
  dialogue?: DialogueKind;
}

export class OverworldScene extends Scene {

  /**
   * chapter1.json 中 teleport 效果只携带 scene 与坐标、没有目标地图 id，
   * 这里按已知剧情传送点坐标反查目标地图（数据修正前的前置兼容）。
   */
  private static readonly STORY_TELEPORT_TARGETS: Record<string, string> = {
    '32,160': 'main_hall', // 山门剧情 → 大殿（拜师仪式）
    '120,120': 'disciples_housing', // 大殿/后山剧情 → 弟子居所
    '48,240': 'back_mountain', // 弟子居所剧情 → 后山
  };

  private static readonly DIALOGUE_EFFECT_EVENTS = [
    'effect:set_flag',
    'effect:change_affinity',
    'effect:change_morality',
    'effect:change_sword_heart',
    'effect:add_item',
    'effect:remove_item',
  ] as const;

  private player!: Player;
  private npcs: NPC[] = [];
  private obstacles!: Phaser.Physics.Arcade.StaticGroup;
  private playerObstacleCollider?: Phaser.Physics.Arcade.Collider;
  private worldWidth = 640;
  private worldHeight = 360;
  private eKey!: Phaser.Input.Keyboard.Key;
  private bKey!: Phaser.Input.Keyboard.Key;
  private isDialogueOpen = false;
  private dialogueSystem?: DialogueSystem;
  private dialoguePanel?: DialoguePanel;
  private mapLoader!: MapLoader;
  private mapObjects: MapObject[] = [];
  private dayNightSystem!: DayNightSystem;
  private questSystem!: QuestSystem;
  private worldSystem!: WorldSystem;
  private saveSystem!: SaveSystem;
  private nightOverlay?: Phaser.GameObjects.Rectangle;
  private fogGraphics?: Phaser.GameObjects.Graphics;
  private currentMapId = 'gate';
  private inventorySystem!: InventorySystem;
  private equipmentSystem!: EquipmentSystem;
  private profile!: PlayerProfile;
  private readonly endingSystem = new EndingSystem();
  private storyChoices: string[] = [];
  private storyCharactersHelped = new Set<string>();
  private storyItemsCollected = new Set<string>();
  private isSyncingQuest = false;
  private endingTriggered = false;
  private lastAutoSaveAt = 0;
  private encounterCooldownUntil = 0;
  private pendingMessages: string[] = [];
  /** 明雷遇敌：当前地图上可见的敌人实体 */
  private roamingEnemies: { key: string; groupId: string; x: number; y: number; sprite: Phaser.GameObjects.Image }[] = [];
  /** 本次会话内已击败的明雷（换图/战后保持消失，刷新页面后重生） */
  private readonly defeatedRoamers = new Set<string>();
  /** 触发战斗的明雷 key，战斗返回时据此决定是否移除 */
  private pendingRoamingKey?: string;
  private settingsSystem!: SettingsSystem;
  private audioSystem?: AudioSystem;
  private affectionSystem?: AffectionSystem;
  private achievementSystem!: AchievementSystem;
  private pauseMenu!: PauseMenu;
  private escKey!: Phaser.Input.Keyboard.Key;
  private touchControls?: TouchControls;
  private questTrackerHUD!: QuestTrackerHUD;
  private directionArrow!: DirectionArrow;
  private tabKey!: Phaser.Input.Keyboard.Key;
  private storyFlags = new Map<string, boolean | number | string>();
  private storyAffinity = new Map<string, number>();
  private storyMorality = 0;
  private storySwordHeart = 0;
  private playerSpawnX?: number;
  private playerSpawnY?: number;
  private eKeyWasDown = false;
  private bKeyWasDown = false;
  private touchInteractWasDown = false;
  private lastTouchDialogueActionAt = 0;
  /** 场景切换/战斗淡出的 300ms 内禁止重复触发传送、遇敌与交互 */
  private isTransitioning = false;
  private lastNightTint = -1;
  private lastNightAlpha = -1;

  // Teleport zone state machine
  private teleportZones = new Map<string, { status: 'available' | 'locked' | 'conditional'; hint?: string }>();
  private loadedMapIds = new Set<string>();
  private floatingHint?: Phaser.GameObjects.Text; // P2.2: singleton to prevent hint stacking

  private readonly MAP_NAMES: Record<string, string> = {
    gate: '天剑宗山门',
    main_hall: '天剑殿',
    disciples_housing: '弟子居所',
    meditation_room: '静心阁',
    back_mountain: '后山',
    yunlai_town: '云来镇',
    library: '万卷楼',
    alchemy_hall: '灵丹殿',
    alchemy_secret_room: '灵丹殿密室',
    white_city: '白城',
    sword_tomb: '剑冢',
    seal_grounds: '封印之地',
    memory_space: '记忆之境',
  };

  private getDialogueData(kind: DialogueKind): DialogueData {
    switch (kind) {
      case 'alchemy':
        return alchemyDialogue as DialogueData;
      case 'chapter3':
        return chapter3Dialogue as DialogueData;
      case 'side':
        return sideQuestsDialogue as DialogueData;
      default:
        return chapter1Dialogue as DialogueData;
    }
  }
  private teleportHints: { text: Phaser.GameObjects.Text; cx: number; cy: number }[] = [];
  private teleportPrompts = new Map<string, Phaser.GameObjects.Text>();

  constructor() {
    super({ key: 'OverworldScene' });
  }

  // Called on every scene restart/shutdown to prevent event leaks and stale references
  private cleanupSceneState(): void {
    // Remove input listeners that may have been added in a previous create() call
    if (this.escKey) {
      this.escKey.off('down');
    }
    // Clean up any lingering dialogue state
    if (this.dialoguePanel) {
      this.dialoguePanel.destroy();
      this.dialoguePanel = undefined;
    }
    if (this.dialogueSystem) {
      this.dialogueSystem = undefined;
    }
    this.isDialogueOpen = false;
    // Destroy floating hint and its tween
    if (this.floatingHint) {
      this.tweens.killTweensOf(this.floatingHint);
      this.floatingHint.destroy();
      this.floatingHint = undefined;
    }
    // Destroy pause menu to prevent duplicate key listeners
    if (this.pauseMenu) {
      this.pauseMenu.destroy();
    }
    // Remove Tab key listener
    if (this.tabKey) {
      this.input.keyboard?.removeKey(this.tabKey);
    }
    // Clean up teleport hints
    for (const hint of this.teleportHints) {
      if (hint.text && hint.text.active) {
        hint.text.destroy();
      }
    }
    this.teleportHints = [];
    // Remove NPCs
    for (const npc of this.npcs) {
      if (npc && npc.active) {
        npc.destroy();
      }
    }
    this.npcs = [];
    this.clearRoamingEnemies();
  }

  shutdown(): void {
    this.cleanupSceneState();
    this.questTrackerHUD?.destroy();
    this.directionArrow?.destroy();
    this.audioSystem?.destroy();
    this.audioSystem = undefined;
  }

  preload(): void {
    this.generateTextures();
  }

  create(data: SceneTransitionData = {}): void {
    // scene.start() 复用同一 Scene 实例（构造器与字段初始化不会重跑），先清理上一轮状态
    this.resetSceneState();

    this.cameras.main.fadeIn(300, 0, 0, 0);

    this.saveSystem = new SaveSystem();
    const saved = this.saveSystem.load();
    // Ensure clean state on scene restart (prevents listener leaks and stale references)
    this.cleanupSceneState();
    if (saved?.story) {
      this.storyFlags = new Map(Object.entries(saved.story.flags ?? {}));
      this.storyAffinity = new Map(Object.entries(saved.story.affinity ?? {}));
      this.storyMorality = saved.story.morality ?? 0;
      this.storySwordHeart = saved.story.swordHeart ?? 50;
      this.storyChoices = Array.isArray(saved.story.choices) ? [...saved.story.choices] : [];
      this.storyCharactersHelped = new Set(
        Array.isArray(saved.story.charactersHelped) ? saved.story.charactersHelped : []
      );
      this.storyItemsCollected = new Set(
        Array.isArray(saved.story.itemsCollected) ? saved.story.itemsCollected : []
      );
    }
    this.profile = profileFromSave(saved?.player);
    this.profile.swordHeart = this.storySwordHeart;

    // 好感/羁绊系统：与 story.affinity 双向同步，存档持久化
    this.affectionSystem = new AffectionSystem(
      STORY_BONDS.map((bond) => ({
        id: bond.id,
        name: bond.name,
        title: bond.title,
        description: bond.description,
        iconColor: 0xffffff,
        defaultAffection: bond.defaultAffection,
      }))
    );
    for (const bond of STORY_BONDS) {
      const raw = this.storyAffinity.get(bond.id);
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        this.affectionSystem.changeAffection(bond.id, Math.round(raw) - bond.defaultAffection);
      }
    }
    // 依据当前剧情剑心值补齐已解锁的剑心剑诀（旧存档也适用）
    this.syncSwordHeartProgression(false);

    // 成就系统：恢复已解锁列表（旧存档缺字段默认空，不崩）
    const savedAchievements = saved?.story?.achievements;
    this.achievementSystem = new AchievementSystem();
    this.achievementSystem.loadUnlocked(Array.isArray(savedAchievements) ? savedAchievements : []);

    this.dayNightSystem = new DayNightSystem(saved?.world?.currentTime ?? 360);
    this.questSystem = new QuestSystem(questsData as QuestData[]);
    if (saved?.quests) {
      this.questSystem.loadState(saved.quests.active ?? [], saved.quests.completed ?? []);
    }
    this.worldSystem = new WorldSystem([
      {
        id: 'gate', name: '天剑宗山门', description: '宗门入口',
        unlockCondition: { type: 'flag', value: 'always_unlocked' },
        fogRegion: { x: 0, y: 0, width: 640, height: 352 }, mapFile: 'gate.json',
      },
      {
        id: 'main_hall', name: '大殿', description: '长老议事之处',
        unlockCondition: { type: 'flag', value: 'always_unlocked' },
        fogRegion: { x: 0, y: 0, width: 640, height: 352 }, mapFile: 'main_hall.json',
      },
      {
        id: 'disciples_housing', name: '弟子居所', description: '弟子休息之处',
        unlockCondition: { type: 'flag', value: 'met_elder' },
        fogRegion: { x: 0, y: 0, width: 480, height: 320 }, mapFile: 'disciples_housing.json',
      },
      {
        id: 'meditation_room', name: '修炼静室', description: '静心修炼之所',
        unlockCondition: { type: 'flag', value: 'knows_rules' },
        fogRegion: { x: 0, y: 0, width: 320, height: 256 }, mapFile: 'meditation_room.json',
      },
      {
        id: 'back_mountain', name: '后山', description: '灵兽出没之地',
        unlockCondition: { type: 'flag', value: 'met_moyan' },
        fogRegion: { x: 0, y: 0, width: 800, height: 480 }, mapFile: 'back_mountain.json',
      },
    ]);
    if (saved?.world?.unlockedAreas && saved.world.unlockedAreas.length > 0) {
      this.worldSystem.loadState(saved.world.unlockedAreas);
    }
    // 无论存档内容如何，始终保证“始终解锁”的区域处于解锁状态
    for (const area of this.worldSystem.getAllAreas()) {
      if (area.unlockCondition.type === 'flag' && area.unlockCondition.value === 'always_unlocked') {
        this.worldSystem.unlockArea(area.id);
      }
    }

    // Initialize known maps — must include ALL maps to prevent transition lock
    this.loadedMapIds.add('gate');
    this.loadedMapIds.add('main_hall');
    this.loadedMapIds.add('disciples_housing');
    this.loadedMapIds.add('meditation_room');
    this.loadedMapIds.add('back_mountain');
    this.loadedMapIds.add('yunlai_town');
    this.loadedMapIds.add('library');
    this.loadedMapIds.add('alchemy_hall');
    this.loadedMapIds.add('alchemy_secret_room');
    this.loadedMapIds.add('white_city');
    this.loadedMapIds.add('sword_tomb');
    this.loadedMapIds.add('seal_grounds');
    this.loadedMapIds.add('memory_space');

    this.mapLoader = new MapLoader(this);
    const targetMapId = data?.mapId ?? saved?.player?.position?.scene ?? this.currentMapId;
    this.currentMapId = targetMapId;

    // 背包/装备需在 applyBattleResult 之前恢复：战斗返回时会扣除消耗品并发放掉落物
    this.inventorySystem = new InventorySystem(ITEM_CATALOG);
    this.equipmentSystem = new EquipmentSystem(ITEM_CATALOG);
    if (saved) {
      this.inventorySystem.loadState(saved.inventory?.slots ?? []);
      this.equipmentSystem.loadState(saved.inventory?.equipped ?? {});
    } else {
      this.grantStarterKit();
    }

    // 战斗返回：先写回剧情旗帜，让 loadMap 内的剧情触发器能感知 boss_done 等状态；
    const battleResult = data?.battleResult;
    if (battleResult) {
      this.applyBattleResult(battleResult);
    }

    let spawnX = data?.playerX;
    let spawnY = data?.playerY;
    if ((spawnX === undefined || spawnY === undefined) && battleResult) {
      const savedPosition = saved?.player?.position;
      if (
        savedPosition &&
        savedPosition.scene === targetMapId &&
        Number.isFinite(savedPosition.x) &&
        Number.isFinite(savedPosition.y)
      ) {
        spawnX = savedPosition.x;
        spawnY = savedPosition.y;
      }
    }

    this.loadMap(this.currentMapId, spawnX, spawnY);
    this.setupDayNightOverlay();
    this.setupFogOverlay();
    this.createPlayer(spawnX, spawnY);
    this.setupCamera();
    this.setupCollisions();
    this.setupHUD();
    // Story triggers fired inside loadMap() can open the dialogue panel before
    // the camera switched to its 2x world zoom; re-pin it in screen space now.
    this.dialoguePanel?.repin();

    this.questTrackerHUD = new QuestTrackerHUD(this, this.questSystem);
    this.directionArrow = new DirectionArrow(this);
    this.tabKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.TAB);

    this.eKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.E);
    this.bKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.B);
    this.escKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.ESC);
    this.escKey.on('down', () => this.pauseMenu.toggle());

    this.settingsSystem = new SettingsSystem();
    this.audioSystem = new AudioSystem(this, this.settingsSystem);
    this.audioSystem.playBGM(selectMapBgm(this.currentMapId));
    this.pauseMenu = new PauseMenu(this, {
      inventorySystem: this.inventorySystem,
      equipmentSystem: this.equipmentSystem,
      questSystem: this.questSystem,
      dayNightSystem: this.dayNightSystem,
      settingsSystem: this.settingsSystem,
      profile: this.profile,
      getStory: () => ({
        flags: Object.fromEntries(this.storyFlags),
        affinity: this.getAffinityRecord(),
        choices: [...this.storyChoices],
        morality: this.storyMorality,
        swordHeart: this.storySwordHeart,
      }),
      getPosition: () => ({ x: this.player.x, y: this.player.y }),
      currentMapName: () => this.MAP_NAMES[this.currentMapId] ?? this.currentMapId,
      getAchievements: () => this.achievementSystem.getViews(),
      onSave: () => this.autoSave(),
      exportSaveJSON: () => {
        this.autoSave();
        return this.saveSystem.exportToJSON();
      },
      importSaveJSON: (json: string) => {
        const ok = this.saveSystem.importFromJSON(json);
        if (ok) {
          this.isDialogueOpen = false;
          this.physics.resume();
          this.time.delayedCall(80, () => this.scene.restart({}));
        }
        return ok;
      },
      onOpen: () => {
        this.physics.pause();
        this.player?.setVirtualDirection(0, 0);
        const body = this.player?.body as Phaser.Physics.Arcade.Body | null;
        body?.setVelocity(0, 0);
      },
      onClose: () => {
        if (!this.isDialogueOpen) this.physics.resume();
        this.lastAutoSaveAt = 0;
      },
    });

    this.touchControls = TouchControls.createIfTouch(this, {
      onInteract: () => {
        if (this.dialoguePanel?.isVisible()) {
          this.advanceDialogueFromTouch();
          return;
        }
        this.touchInteractWasDown = true;
        this.checkInteractions();
      },
      onBattle: () => {
        if (!this.isDialogueOpen && !this.pauseMenu?.isVisible()) this.startDemoBattle();
      },
      onMenu: () => this.pauseMenu.toggle(),
      onDialogueAdvance: () => this.advanceDialogueFromTouch(),
    });

    this.dayNightSystem.on('phase_changed', () => {
      this.updateDayNightOverlay();
    });

    // 依据恢复后的旗标/任务补齐区域解锁（并刷新迷雾）
    this.refreshAreaUnlocks();
    this.syncQuestProgress();
    if (this.storyFlags.get('ng_plus') === true && this.storyFlags.get('ng_plus_notice_shown') !== true) {
      this.storyFlags.set('ng_plus_notice_shown', true);
      this.pushMessage('新游戏+：你继承了前世的修为、功法与行囊，故事重新开始。');
    }
    this.autoSave();
    this.flushPendingMessages();
  }

  /**
   * 场景重启（scene.start）时 Phaser 会销毁全部游戏对象、物理体与键盘监听，
   * 但本实例的字段不会重置；这里显式清理，避免引用已销毁对象或残留上一轮剧情状态。
   */
  private resetSceneState(): void {
    this.currentMapId = 'gate';
    this.npcs = [];
    this.mapObjects = [];
    this.playerObstacleCollider = undefined;
    this.isDialogueOpen = false;
    this.dialogueSystem = undefined;
    this.dialoguePanel = undefined;
    this.isTransitioning = false;
    this.eKeyWasDown = false;
    this.bKeyWasDown = false;
    this.touchInteractWasDown = false;
    this.lastTouchDialogueActionAt = 0;
    this.playerSpawnX = undefined;
    this.playerSpawnY = undefined;
    this.lastNightTint = -1;
    this.lastNightAlpha = -1;
    this.storyFlags = new Map();
    this.storyAffinity = new Map();
    this.storyMorality = 0;
    this.storySwordHeart = 50;
    this.storyChoices = [];
    this.storyCharactersHelped = new Set();
    this.storyItemsCollected = new Set();
    this.isSyncingQuest = false;
    this.endingTriggered = false;
    this.lastAutoSaveAt = 0;
    this.encounterCooldownUntil = 0;
    this.pendingMessages = [];
    // TouchControls 在全局 ScaleManager 上注册了 resize 监听，不会随场景 shutdown 移除，
    // 必须显式销毁，否则每次切图/重进都会叠加一层监听
    this.touchControls?.destroy();
    this.touchControls = undefined;
  }

  update(_time: number, delta: number): void {
    if (this.pauseMenu?.isVisible()) {
      return;
    }
    if (this.dialoguePanel?.isVisible()) {
      this.dialoguePanel.handleInput();
      this.eKeyWasDown = this.eKey.isDown;
      this.bKeyWasDown = this.bKey.isDown;
      return;
    }
    if (this.isDialogueOpen) {
      this.checkDialogueClose();
      this.eKeyWasDown = this.eKey.isDown;
      this.bKeyWasDown = this.bKey.isDown;
      return;
    }

    this.dayNightSystem.tick(delta);
    this.updateDayNightOverlay();

    if (this.touchControls?.isActive()) {
      const dir = this.touchControls.getDirection();
      this.player.setVirtualDirection(dir.x, dir.y);
    }

    this.checkMapObjects();
    this.checkRoamingEnemies();
    this.checkNPCProximity();
    this.checkInteractions();
    this.checkBattleTrigger();
    this.updateTeleportHints();
    this.updateTeleportPrompts();
    this.eKeyWasDown = this.eKey.isDown;
    this.bKeyWasDown = this.bKey.isDown;
    if (!this.isTransitioning && !this.isDialogueOpen && Date.now() - this.lastAutoSaveAt > 5000) {
      this.autoSave();
    }

    // Update quest tracker HUD
    const trackedQuestId = this.questTrackerHUD.getTrackedQuestId();
    let targetPos: { x: number; y: number } | null = null;
    let targetInCurrentMap = true;

    if (trackedQuestId) {
      const questData = this.questSystem.getQuestData(trackedQuestId);
      const activeQuest = this.questSystem.getActiveQuests().find(q => q.questId === trackedQuestId);
      if (questData && activeQuest) {
        const stage = questData.stages[activeQuest.currentStageIndex];
        const objective = stage?.objectives.find(o => {
          const progress = activeQuest.objectiveProgress[o.id] ?? 0;
          return progress < o.requiredCount;
        }) ?? stage?.objectives[0];

        if (objective) {
          targetPos = this.resolveQuestTargetPosition(objective.targetId);
          if (!targetPos) {
            targetInCurrentMap = false;
          }
        }
      }
    }

    this.questTrackerHUD.update(targetInCurrentMap);

    // Update direction arrow
    if (targetPos && this.player) {
      const cam = this.cameras.main;
      this.directionArrow.update(
        cam.worldView.x, cam.worldView.y,
        cam.worldView.width, cam.worldView.height,
        targetPos.x, targetPos.y,
        this.player.x, this.player.y
      );
    } else {
      this.directionArrow.update(0, 0, 0, 0, null, null, 0, 0);
    }

    // Handle Tab key for quest cycling
    if (this.tabKey && Phaser.Input.Keyboard.JustDown(this.tabKey)) {
      this.questTrackerHUD.cycleTrackedQuest();
    }
  }

  private generateTextures(): void {
    // Player and NPC sprites now loaded from assets/images/characters/
    // Keep procedural textures for environment objects only

    // --- Ground tile (16x16, grassy field with detail) ---
    const groundGfx = this.make.graphics({ x: 0, y: 0 });
    groundGfx.fillStyle(0x2d6b2d, 1);
    groundGfx.fillRect(0, 0, 16, 16);
    // Grass blade details
    groundGfx.fillStyle(0x3d8a3d, 1);
    groundGfx.fillRect(1, 1, 2, 3);
    groundGfx.fillRect(5, 0, 1, 2);
    groundGfx.fillRect(8, 2, 2, 2);
    groundGfx.fillRect(12, 0, 2, 3);
    groundGfx.fillRect(14, 3, 1, 2);
    groundGfx.fillRect(3, 6, 2, 2);
    groundGfx.fillRect(10, 5, 1, 3);
    groundGfx.fillRect(0, 10, 2, 2);
    groundGfx.fillRect(7, 9, 2, 2);
    groundGfx.fillRect(13, 11, 2, 2);
    groundGfx.fillRect(2, 13, 1, 2);
    groundGfx.fillRect(9, 14, 2, 1);
    // Flowers
    groundGfx.fillStyle(0xf0c0e0, 1);
    groundGfx.fillRect(4, 4, 1, 1);
    groundGfx.fillStyle(0xe0e040, 1);
    groundGfx.fillRect(11, 8, 1, 1);
    groundGfx.fillStyle(0xf080c0, 1);
    groundGfx.fillRect(1, 12, 1, 1);
    groundGfx.generateTexture('ground', 16, 16);

    // --- Tree/obstacle (16x16, pine tree) ---
    const treeGfx = this.make.graphics({ x: 0, y: 0 });
    // Trunk
    treeGfx.fillStyle(0x5c4033, 1);
    treeGfx.fillRect(6, 11, 4, 5);
    // Foliage layers (dark green)
    treeGfx.fillStyle(0x1f5f1f, 1);
    treeGfx.fillRect(2, 0, 12, 5);
    treeGfx.fillRect(3, 4, 10, 4);
    treeGfx.fillRect(4, 7, 8, 4);
    // Lighter green accents
    treeGfx.fillStyle(0x2d7a2d, 1);
    treeGfx.fillRect(3, 1, 4, 2);
    treeGfx.fillRect(9, 0, 3, 2);
    treeGfx.fillRect(4, 5, 3, 2);
    treeGfx.fillRect(8, 5, 3, 2);
    treeGfx.fillRect(5, 8, 2, 2);
    treeGfx.fillRect(7, 8, 3, 2);
    treeGfx.generateTexture('tree', 16, 16);

    // --- NPC fallback textures (procedural portraits for missing assets) ---
    // key 必须与 NPC 配置中引用的真实纹理 key 一致：
    // boot-scene 加载成功时跳过生成，加载失败时以程序色块兜底
    const npcColors: Record<string, number> = {
      npc_disciple: 0x888888,
      npc_senior_brother: 0x4a90d9,
      npc_second_sister: 0xd94a90,
      npc_third_brother: 0x4a4a4a,
      npc_baizhi: 0x90d94a,
      npc_spirit_pet: 0xffffff,
    };
    for (const [key, color] of Object.entries(npcColors)) {
      if (!this.textures.exists(key)) {
        const gfx = this.make.graphics({ x: 0, y: 0 });
        gfx.fillStyle(color, 1);
        gfx.fillRect(0, 0, 16, 16);
        gfx.lineStyle(1, 0xffffff, 0.3);
        gfx.strokeRect(0, 0, 16, 16);
        gfx.generateTexture(key, 16, 16);
      }
    }
  }

  private createMap(): void {
    // Create a simple tiled ground
    const tileWidth = 16;
    const tileHeight = 16;
    const cols = Math.ceil(this.worldWidth / tileWidth);
    const rows = Math.ceil(this.worldHeight / tileHeight);

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        this.add.image(x * tileWidth + tileWidth / 2, y * tileHeight + tileHeight / 2, 'ground');
      }
    }

    // Add world bounds
    this.physics.world.setBounds(0, 0, this.worldWidth, this.worldHeight);
  }

  private createObstacles(): void {
    this.obstacles = this.physics.add.staticGroup();

    // Place some trees as obstacles
    const treePositions = [
      { x: 100, y: 80 },
      { x: 120, y: 80 },
      { x: 140, y: 80 },
      { x: 100, y: 100 },
      { x: 300, y: 150 },
      { x: 320, y: 150 },
      { x: 300, y: 170 },
      { x: 500, y: 200 },
      { x: 520, y: 200 },
      { x: 500, y: 220 },
      { x: 200, y: 280 },
      { x: 220, y: 280 },
      { x: 400, y: 80 },
      { x: 420, y: 80 },
    ];

    for (const pos of treePositions) {
      const tree = this.obstacles.create(pos.x, pos.y, 'tree') as Phaser.Physics.Arcade.Sprite;
      tree.setDepth(1);
    }
  }

  private createPlayer(startX?: number, startY?: number): void {
    const x = startX ?? this.playerSpawnX ?? this.worldWidth / 2;
    const y = startY ?? this.playerSpawnY ?? this.worldHeight / 2;

    this.player = new Player(this, x, y);
    this.player.setDepth(2);
  }

  private createNPCsForMap(mapId: string): void {
    const npcConfigsByMap: Record<string, NPCConfig[]> = {
      gate: [
        { id: 'yunshen', name: '云深子', x: 160, y: 100, texture: 'npc_master' },
        { id: 'gate_guard', name: '守门弟子', x: 280, y: 120, texture: 'npc_disciple' },
      ],
      main_hall: [
        { id: 'xiaohan', name: '萧寒', x: 200, y: 110, texture: 'npc_xiaohan' },
        { id: 'hongxiao', name: '红绡', x: 360, y: 110, texture: 'npc_hongxiao' },
      ],
      disciples_housing: [
        // Keep in sync with the map-object position (168,112); the old
        // (120,100) sat inside the west furniture collider and was unreachable.
        { id: 'moyan', name: '墨言', x: 168, y: 112, texture: 'npc_moyan' },
        { id: 'baizhi', name: '白芷', x: 280, y: 120, texture: 'npc_baizhi' },
        { id: 'chen_meimei', name: '陈师妹', x: 400, y: 140, texture: 'npc_junior_sister' },
        { id: 'li_shixiong', name: '李师兄', x: 80, y: 160, texture: 'npc_disciple' },
      ],
      yunlai_town: [
        { id: 'merchant', name: '行商', x: 200, y: 120, texture: 'npc_town_merchant_sprite' },
        { id: 'townsfolk_1', name: '镇民', x: 120, y: 144, texture: 'npc_disciple' },
        { id: 'townsfolk_2', name: '镇民', x: 48, y: 96, texture: 'npc_disciple' },
      ],
      library: [
        { id: 'moyan_library', name: '墨言', x: 144, y: 64, texture: 'npc_moyan' },
      ],
      back_mountain: [
        { id: 'xuetuan', name: '雪团', x: 120, y: 200, texture: 'npc_xuetuan' },
        { id: 'xiaohan_deep', name: '萧寒', x: 560, y: 120, texture: 'npc_xiaohan' },
      ],
      alchemy_hall: [
        { id: 'hongxiao_alchemy', name: '红绡', x: 104, y: 116, texture: 'npc_hongxiao' },
        { id: 'yaotong', name: '药童小满', x: 376, y: 116, texture: 'npc_disciple' },
      ],
      white_city: [
        { id: 'ch3_guide', name: '守碑人', x: 240, y: 196, texture: 'npc_disciple' },
      ],
      sword_tomb: [
        { id: 'ch3_sword_spirit', name: '剑冢守灵·无涯', x: 256, y: 140, texture: 'npc_xiaohan' },
      ],
      seal_grounds: [
        { id: 'ch3_yunshen_boss', name: '云深子', x: 240, y: 136, texture: 'npc_master' },
      ],
      memory_space: [
        { id: 'ch3_memory_echo', name: '心象·疏影', x: 192, y: 164, texture: 'npc_junior_sister' },
      ],
    };

    const configs = npcConfigsByMap[mapId] ?? [];
    for (const config of configs) {
      const npc = new NPC(this, config);
      npc.setDepth(2);
      npc.onInteract(() => this.onNPCInteract(config.id));
      this.npcs.push(npc);
    }
  }

  private setupCamera(): void {
    this.cameras.main.setBounds(0, 0, this.worldWidth, this.worldHeight);
    this.cameras.main.startFollow(this.player, true, 0.1, 0.1);
    // 画布后端提升了 RENDER_SCALE 倍；保持 320×180 的可见世界不变，
    // 玩家/地块每个逻辑像素仍然映射到 RENDER_SCALE 个画布像素。
    this.cameras.main.setZoom(2 * RENDER_SCALE);
  }

  private setupCollisions(): void {
    // Player collides with obstacles
    this.playerObstacleCollider = this.physics.add.collider(this.player, this.obstacles);

    // Proximity detection is handled by checkNPCProximity() in update()
  }

  private setupHUD(): void {
    const hintShown = localStorage.getItem('sitc_tutorial_hints_shown');
    if (hintShown) return;

    const hintContainer = this.add.container(0, 0);
    hintContainer.setDepth(96);
    const hintText = this.add.text(0, 0, 'WASD / 方向键 移动    E 交互    Esc 菜单    B 试炼', uiTextStyle({
      fontSize: '9px',
      color: '#ffffff',
      backgroundColor: '#080d18cc',
      padding: { x: 5, y: 3 },
    }));
    hintContainer.add(hintText);
    pinToScreen(this, hintContainer, 8, 8);
    hintText.setName('tutorial-hint');

    this.time.delayedCall(7000, () => {
      if (!hintContainer.active) return;
      this.tweens.add({
        targets: hintContainer,
        alpha: 0,
        duration: 1000,
        onComplete: () => {
          hintContainer.destroy();
        },
      });
    });

    localStorage.setItem('sitc_tutorial_hints_shown', 'true');
  }

  private loadMap(mapId: string, playerX?: number, playerY?: number): void {
    // Clean up teleport prompts
    for (const prompt of this.teleportPrompts.values()) {
      prompt.destroy();
    }
    this.teleportPrompts.clear();

    this.children.list
      .filter((child) => child.name === 'map-object' || child.name === 'ground-tile' || child.name === 'teleport-hint' || child.name === 'collision-debug')
      .forEach((child) => child.destroy());
    this.npcs.forEach((npc) => npc.destroy());
    this.npcs = [];
    this.teleportHints = [];
    this.clearRoamingEnemies();

    // 旧地图的碰撞体与 collider 一并清理，避免重复叠加
    this.playerObstacleCollider?.destroy();
    this.playerObstacleCollider = undefined;
    if (this.obstacles) {
      this.obstacles.destroy(true);
    }

    const mapModules: Record<string, MapData> = {
      gate: gateMap as MapData,
      main_hall: mainHallMap as MapData,
      disciples_housing: disciplesHousingMap as MapData,
      meditation_room: meditationRoomMap as MapData,
      back_mountain: backMountainMap as MapData,
      yunlai_town: yunlaiTownMap as MapData,
      library: libraryMap as MapData,
      alchemy_hall: alchemyHallMap as MapData,
      alchemy_secret_room: alchemySecretRoomMap as MapData,
      white_city: whiteCityMap as MapData,
      sword_tomb: swordTombMap as MapData,
      seal_grounds: sealGroundsMap as MapData,
      memory_space: memorySpaceMap as MapData,
    };

    const mapData = mapModules[mapId];
    if (mapData && mapData.layers) {
      this.currentMapId = mapId;
      this.loadedMapIds.add(mapId);
      this.audioSystem?.playBGM(selectMapBgm(mapId));

      const loaded = this.mapLoader.loadMap(mapData);
      this.obstacles = loaded.obstacles;
      this.mapObjects = loaded.objects;
      this.worldWidth = loaded.width;
      this.worldHeight = loaded.height;

      for (const sprite of loaded.groundSprites) {
        sprite.setName('ground-tile');
      }

      this.mapLoader.createVisualObjects(this.mapObjects);
      this.spawnRoamingEnemies();

      // Apply teleport zone status and visual feedback
      this.teleportZones.clear();
      for (const obj of this.mapObjects) {
        if (obj.type === 'teleport') {
          const zoneState = this.resolveTeleportStatus(obj);
          const zoneKey = obj.id || `teleport-${obj.x}-${obj.y}-${obj.w}-${obj.h}`;
          this.teleportZones.set(zoneKey, zoneState);

          // P1.2: match visuals by unique name instead of coordinate proximity
          const vzKey = obj.id || `teleport-${obj.x}-${obj.y}-${obj.w}-${obj.h}`;
          const portalVisuals = this.children.list.filter((c) => c.name === 'teleport-visual-' + vzKey);
          for (const d of portalVisuals) {
            const canSetTint = typeof (d as any).setTint === 'function';
            const canSetAlpha = typeof (d as any).setAlpha === 'function';
            const canSetFillStyle = typeof (d as any).setFillStyle === 'function';
            if (zoneState.status === 'locked') {
              if (canSetTint) {
                (d as any).setTint(0x888888);
                if (canSetAlpha) (d as any).setAlpha(0.5);
              } else if (canSetFillStyle) {
                (d as any).setFillStyle(0x888888, 0.3);
              }
            } else if (zoneState.status === 'conditional') {
              if (canSetTint) {
                (d as any).setTint(0xffaa44);
              } else if (canSetFillStyle) {
                (d as any).setFillStyle(0xffaa44, (d as any).alpha);
              }
            }
          }
        }
      }

      // Create contextual interaction prompts for teleports
      for (const obj of this.mapObjects) {
        if (obj.type === 'teleport' && obj.id) {
          const zoneKey = obj.id || `teleport-${obj.x}-${obj.y}-${obj.w}-${obj.h}`;
          const zoneState = this.teleportZones.get(zoneKey);
          const cx = obj.x + obj.w / 2;
          const cy = obj.y + obj.h / 2;

          let promptText = '';
          if (zoneState?.status === 'locked') {
            promptText = zoneState.hint || '禁制未解';
          } else if (zoneState?.status === 'conditional') {
            promptText = zoneState.hint || '条件未满足';
          } else {
            const targetName = this.MAP_NAMES[obj.target ?? ''] ?? obj.target ?? '';
            promptText = `前往 ${targetName}`;
          }

          const prompt = this.add.text(cx, cy - 18, promptText, uiTextStyle({
            fontSize: '6px',
            resolution: RENDER_SCALE * 2,
            color: zoneState?.status === 'available' ? '#ffffff' : '#ffcc77',
            stroke: '#000000',
            strokeThickness: 2,
            align: 'center',
          }));
          prompt.setOrigin(0.5);
          prompt.setDepth(50);
          prompt.setAlpha(0);
          prompt.setName(`teleport-prompt-${zoneKey}`);
          this.teleportPrompts.set(zoneKey, prompt);
        }
      }

      // 出生点必须在剧情触发/自动存档之前确定，否则存档会写入错误的 (0,0) 位置
      if (playerX === undefined || playerY === undefined) {
        this.playerSpawnX = loaded.spawnPoint.x;
        this.playerSpawnY = loaded.spawnPoint.y;
      }

      this.createNPCsForMap(this.currentMapId);
      this.checkStoryTriggers();
    } else {
      this.createFallbackMap();
    }
  }

  private createFallbackMap(): void {
    this.worldWidth = 640;
    this.worldHeight = 360;
    this.createMap();
    this.createObstacles();
  }

  private setupDayNightOverlay(): void {
    const width = this.cameras.main.width;
    const height = this.cameras.main.height;
    this.lastNightTint = this.dayNightSystem.getTintColor();
    this.lastNightAlpha = this.dayNightSystem.getTintAlpha();
    this.nightOverlay = this.add.rectangle(
      width / 2, height / 2,
      width, height,
      this.lastNightTint,
      this.lastNightAlpha
    );
    this.nightOverlay.setName('daynight-overlay');
    this.nightOverlay.setScrollFactor(0);
    this.nightOverlay.setDepth(20);
    this.nightOverlay.setBlendMode(Phaser.BlendModes.MULTIPLY);
  }

  private updateDayNightOverlay(): void {
    if (!this.nightOverlay) return;
    const color = this.dayNightSystem.getTintColor();
    const alpha = this.dayNightSystem.getTintAlpha();
    // 相位未变化时跳过，避免每帧重复触发渲染状态更新
    if (color === this.lastNightTint && alpha === this.lastNightAlpha) return;
    this.lastNightTint = color;
    this.lastNightAlpha = alpha;
    this.nightOverlay.setFillStyle(color, alpha);
  }

  private setupFogOverlay(): void {
    this.fogGraphics = this.add.graphics();
    this.fogGraphics.setName('fog-overlay');
    this.fogGraphics.setDepth(15);
    this.updateFogOverlay();
  }

  private updateFogOverlay(): void {
    if (!this.fogGraphics) return;
    this.fogGraphics.clear();

    const regions = this.worldSystem.getFogRegions();
    for (const region of regions) {
      if (region.isUnlocked) continue;
      if (region.areaId !== this.currentMapId) continue;
      this.fogGraphics.fillStyle(0x000000, 0.7);
      this.fogGraphics.fillRect(region.region.x, region.region.y, region.region.width, region.region.height);
    }
  }

  /** 根据当前旗标与已完成任务评估区域解锁条件，有新解锁时刷新迷雾 */
  private refreshAreaUnlocks(): void {
    const newlyUnlocked = this.worldSystem.checkUnlockConditions(
      Object.fromEntries(this.storyFlags),
      this.questSystem.getCompletedQuests()
    );
    if (newlyUnlocked.length > 0) {
      this.updateFogOverlay();
    }
  }

  private checkMapObjects(): void {
    if (this.isTransitioning) return;

    const px = this.player.x;
    const py = this.player.y;

    for (const obj of this.mapObjects) {
      const inZone =
        px >= obj.x &&
        px <= obj.x + obj.w &&
        py >= obj.y &&
        py <= obj.y + obj.h;

      if (!inZone) continue;

      if (obj.type === 'teleport' && obj.target && obj.targetX !== undefined && obj.targetY !== undefined) {
        const fresh = this.resolveTeleportStatus(obj);
        if (fresh.status === 'available') {
          this.autoSave();
          this.currentMapId = obj.target;
          this.transitionToScene('OverworldScene', obj.targetX, obj.targetY, obj.target);
        } else {
          this.showFloatingHint(fresh.hint || '灵气阻隔，难以逾越');
        }
        return;
      }

      if (obj.type === 'story_trigger' && obj.id) {
        this.checkStoryTriggers(obj.id);
        return;
      }

    }
  }

  private clearRoamingEnemies(): void {
    for (const enemy of this.roamingEnemies) {
      if (enemy.sprite?.active) enemy.sprite.destroy();
    }
    this.roamingEnemies = [];
  }

  /** 依据地图 encounter 区生成明雷敌人（使用现有敌人立绘），击败后本会话不再出现。 */
  private spawnRoamingEnemies(): void {
    this.roamingEnemies = [];
    const groups = battleGroupsData as { id: string; enemies: string[] }[];
    const spriteMap: Record<string, string> = {
      spirit_wolf: 'enemy_wolf',
      dark_spy: 'enemy_bandit',
      corrupted_spirit: 'enemy_spirit',
      wood_spirit: 'enemy_spirit',
      stone_golem: 'enemy_stone_golem',
      flame_fox: 'enemy_flame_fox',
      water_serpent: 'enemy_water_serpent',
      metal_blade: 'enemy_metal_blade',
      xiaohan_sword_clone: 'enemy_shadow_clone',
      tomb_guardian: 'enemy_elder_1',
      yunshen_boss: 'enemy_elder_1',
    };
    const enemyNames = new Map((enemiesData as { id: string; name: string }[]).map((e) => [e.id, e.name]));
    for (const obj of this.mapObjects) {
      if (obj.type !== 'encounter' || !obj.battleGroupId) continue;
      const key = `${this.currentMapId}:${obj.id}`;
      if (this.defeatedRoamers.has(key)) continue;
      const cx = obj.x + obj.w / 2;
      const cy = obj.y + obj.h / 2;
      const group = groups.find((g) => g.id === obj.battleGroupId);
      const enemyId = group?.enemies[0] ?? '';
      let textureKey = spriteMap[enemyId] ?? 'enemy_spirit';
      if (!this.textures.exists(textureKey)) textureKey = 'enemy_spirit';
      const sprite = this.add.image(cx, cy, textureKey);
      sprite.setName('roaming-enemy');
      sprite.setDisplaySize(22, 22);
      sprite.setDepth(2);
      sprite.setData('roamingKey', key);
      sprite.setData('enemyName', enemyNames.get(enemyId) ?? '敌人');
      this.tweens.add({
        targets: sprite,
        y: cy - 2,
        duration: 900,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.easeInOut',
      });
      this.roamingEnemies.push({ key, groupId: obj.battleGroupId, x: cx, y: cy, sprite });
    }
  }

  /** 明雷接触触发：带冷却，避免战后/逃离后立即再次开战。 */
  private checkRoamingEnemies(): void {
    if (this.isTransitioning || this.isDialogueOpen || this.pauseMenu?.isVisible()) return;
    if (!this.player || Date.now() < this.encounterCooldownUntil) return;
    for (const enemy of this.roamingEnemies) {
      if (!enemy.sprite?.active) continue;
      const distance = Phaser.Math.Distance.Between(this.player.x, this.player.y, enemy.x, enemy.y);
      if (distance < 18) {
        this.startEncounter(enemy.groupId, enemy.key);
        return;
      }
    }
  }

  private grantStarterKit(): void {
    const starterItems: [string, number][] = [
      ['hp_potion_small', 3],
      ['mp_potion_small', 2],
      ['herb', 4],
      ['stone_shard', 3],
      ['water_pearl', 1],
      ['spirit_stone', 5],
      ['iron_sword', 1],
      ['cloth_robe', 1],
    ];
    for (const [itemId, quantity] of starterItems) {
      this.inventorySystem.addItem(itemId, quantity);
    }
    this.equipmentSystem.equip('iron_sword');
    this.equipmentSystem.equip('cloth_robe');
  }

  private autoSave(): void {
    if (
      !this.saveSystem ||
      !this.profile ||
      !this.inventorySystem ||
      !this.equipmentSystem ||
      !this.questSystem ||
      !this.worldSystem ||
      !this.dayNightSystem
    ) {
      return;
    }
    const position = {
      scene: this.currentMapId,
      x: this.player?.x ?? this.playerSpawnX ?? this.worldWidth / 2,
      y: this.player?.y ?? this.playerSpawnY ?? this.worldHeight / 2,
    };
    const itemsCollected = new Set(this.storyItemsCollected);
    for (const slot of this.inventorySystem.getSlots()) {
      if (slot.itemId) itemsCollected.add(slot.itemId);
    }
    const saveData: GameSaveData = {
      version: '1.0',
      timestamp: Date.now(),
      player: profileToSave(this.profile, position),
      inventory: {
        slots: this.inventorySystem.getSlots(),
        equipped: this.equipmentSystem.getAllEquipped(),
      },
      quests: this.questSystem.getState(),
      world: {
        unlockedAreas: this.worldSystem.getUnlockedAreas(),
        currentTime: this.dayNightSystem.getTime(),
        currentPhase: this.dayNightSystem.getCurrentPhase(),
      },
      story: {
        flags: Object.fromEntries(this.storyFlags),
        affinity: this.getAffinityRecord(),
        affection: this.getAffinityRecord(),
        morality: this.storyMorality,
        swordHeart: this.storySwordHeart,
        choices: [...this.storyChoices],
        charactersHelped: [...this.storyCharactersHelped],
        itemsCollected: [...itemsCollected],
        achievements: this.achievementSystem ? this.achievementSystem.getUnlockedIds() : [],
      },
    };
    this.checkAchievements();
    // checkAchievements 可能新解锁成就，重新生成一次快照确保写入存档
    saveData.story.achievements = this.achievementSystem ? this.achievementSystem.getUnlockedIds() : [];
    this.saveSystem.save(saveData);
    this.lastAutoSaveAt = Date.now();
  }

  private pushMessage(message: string): void {
    if (message) this.pendingMessages.push(message);
  }

  private flushPendingMessages(): void {
    if (this.pendingMessages.length === 0) return;
    const message = this.pendingMessages.join('\n');
    this.pendingMessages = [];
    const container = this.add.container(0, 0);
    container.setDepth(120);
    const text = this.add.text(0, 0, message, uiTextStyle({
      fontSize: '11px',
      color: '#ffe08a',
      align: 'center',
      backgroundColor: '#080d18e6',
      padding: { x: 8, y: 5 },
      wordWrap: { width: 420, useAdvancedWrap: true },
    }));
    text.setOrigin(0.5, 0);
    container.add(text);
    pinToScreen(this, container, 320, 74);
    this.time.delayedCall(4200, () => {
      if (!container.active) return;
      this.tweens.add({
        targets: container,
        alpha: 0,
        duration: 500,
        onComplete: () => container.destroy(),
      });
    });
  }

  private transitionToScene(sceneKey: string, x: number, y: number, targetMapId?: string): void {
    const mapId = targetMapId ?? this.currentMapId;
    if (sceneKey === 'OverworldScene' && !this.loadedMapIds.has(mapId)) {
      this.showFloatingHint('前路隐于迷雾之中，似有大能设下的禁制');
      return;
    }
    // 淡出期间禁止重复触发，避免注册多个 FADE_OUT 回调/重复 scene.start
    if (this.isTransitioning) return;
    this.isTransitioning = true;

    this.cameras.main.fadeOut(300, 0, 0, 0);
    this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
      this.scene.start(sceneKey, { mapId, playerX: x, playerY: y } as SceneTransitionData);
    });
  }

  private checkNPCProximity(): void {
    for (const npc of this.npcs) {
      const distance = Phaser.Math.Distance.Between(this.player.x, this.player.y, npc.x, npc.y);
      npc.setPlayerNearby(distance < 32);
    }
  }


  private checkInteractions(): void {
    const eKeyIsDown = this.eKey.isDown;
    const justPressed = eKeyIsDown && !this.eKeyWasDown;
    this.eKeyWasDown = eKeyIsDown;

    if (this.isTransitioning) return;

    if (justPressed) {
      this.tryInteractWithNearbyNPC();
    }

    // Touch button: fire immediately without debounce
    if (this.touchInteractWasDown) {
      this.touchInteractWasDown = false;
      // Close simple dialogue on touch interact if open
      if (this.isDialogueOpen && !this.dialoguePanel?.isVisible()) {
        this.closeDialogue();
        return;
      }
      this.tryInteractWithNearbyNPC();
    }
  }

  private tryInteractWithNearbyNPC(): void {
    for (const npc of this.npcs) {
      const distance = Phaser.Math.Distance.Between(this.player.x, this.player.y, npc.x, npc.y);
      if (distance < 32 && npc.getNearby()) {
        npc.interact();
        return;
      }
    }
    // 非 NPC 的地图交互物（如灵丹殿密室祭坛）：靠近后按 E / 触摸交互
    for (const obj of this.mapObjects) {
      if (obj.type !== 'interactable' || obj.id.startsWith('npc_')) continue;
      const cx = obj.x + obj.w / 2;
      const cy = obj.y + obj.h / 2;
      if (Phaser.Math.Distance.Between(this.player.x, this.player.y, cx, cy) < 32) {
        this.handleInteractableObject(obj.id);
        return;
      }
    }
  }

  private checkDialogueClose(): void {
    const eKeyIsDown = this.eKey.isDown;
    const justPressed = eKeyIsDown && !this.eKeyWasDown;
    this.eKeyWasDown = eKeyIsDown;

    if (justPressed) {
      this.closeDialogue();
    }
  }

  private closeDialogue(): void {
    if (!this.isDialogueOpen) return;
    const dialogueChildren = this.children.list.filter(
      (child) => child.name === 'dialogue-ui'
    );
    dialogueChildren.forEach((child) => child.destroy());
    this.physics.resume();
    this.isDialogueOpen = false;
  }

  private showFloatingHint(text: string): void {
    if (!this.player) return;
    // P2.2: destroy any existing hint to prevent stacking
    if (this.floatingHint) {
      this.floatingHint.destroy();
      this.floatingHint = undefined;
    }
    const hint = this.add.text(this.player.x, this.player.y - 24, text, {
      fontSize: '6px',
      resolution: RENDER_SCALE * 2,
      color: '#ffaa44',
      stroke: '#000000',
      strokeThickness: 2,
    });
    hint.setOrigin(0.5);
    hint.setDepth(50);
    this.floatingHint = hint;

    this.tweens.add({
      targets: hint,
      y: hint.y - 16,
      alpha: 0,
      duration: 2000,
      ease: 'Power1',
      onComplete: () => {
        hint.destroy();
        if (this.floatingHint === hint) this.floatingHint = undefined;
      },
    });
  }

  private updateTeleportHints(): void {
    const px = this.player.x;
    const py = this.player.y;
    const FADE_DISTANCE = 64;

    for (const hint of this.teleportHints) {
      const distance = Phaser.Math.Distance.Between(px, py, hint.cx, hint.cy);
      const targetAlpha = distance < FADE_DISTANCE ? 1 : 0;
      const deltaAlpha = 0.15;

      if (hint.text.alpha < targetAlpha) {
        hint.text.setAlpha(Math.min(targetAlpha, hint.text.alpha + deltaAlpha));
      } else if (hint.text.alpha > targetAlpha) {
        hint.text.setAlpha(Math.max(targetAlpha, hint.text.alpha - deltaAlpha));
      }
    }
  }

  private updateTeleportPrompts(): void {
    const px = this.player.x;
    const py = this.player.y;
    const FADE_DISTANCE = 64;

    for (const [zoneKey, prompt] of this.teleportPrompts) {
      let centerX = 0;
      let centerY = 0;
      for (const obj of this.mapObjects) {
        if (obj.type === 'teleport') {
          const key = obj.id || `teleport-${obj.x}-${obj.y}-${obj.w}-${obj.h}`;
          if (key === zoneKey) {
            centerX = obj.x + obj.w / 2;
            centerY = obj.y + obj.h / 2;
            break;
          }
        }
      }

      const distance = Phaser.Math.Distance.Between(px, py, centerX, centerY);
      const targetAlpha = distance < FADE_DISTANCE ? 1 : 0;
      const deltaAlpha = 0.15;

      if (prompt.alpha < targetAlpha) {
        prompt.setAlpha(Math.min(targetAlpha, prompt.alpha + deltaAlpha));
      } else if (prompt.alpha > targetAlpha) {
        prompt.setAlpha(Math.max(targetAlpha, prompt.alpha - deltaAlpha));
      }
    }
  }

  private startDialogue(data: DialogueData, startNodeId?: string): void {
    if (this.isDialogueOpen) return;
    this.isDialogueOpen = true;
    this.physics.pause();

    this.dialogueSystem = new DialogueSystem({
      flags: Object.fromEntries(this.storyFlags),
      affinity: Object.fromEntries(this.storyAffinity),
      morality: this.storyMorality,
      swordHeart: this.storySwordHeart,
      inventory: this.getInventoryCounts(),
    });
    this.dialogueSystem.loadDialogue(data, startNodeId);

    this.dialogueSystem.on('start_quest', this.onStartQuest);
    this.dialogueSystem.on('advance_quest', this.onAdvanceQuest);
    this.dialogueSystem.on('complete_quest', this.onCompleteQuest);
    this.dialogueSystem.on('start_battle', this.onStartBattle);
    this.dialogueSystem.on('teleport', this.onTeleport);
    this.dialogueSystem.on('trigger_ending', this.onTriggerEnding);
    for (const event of OverworldScene.DIALOGUE_EFFECT_EVENTS) {
      this.dialogueSystem.on(event, this.applyDialogueEffect);
    }

    this.dialoguePanel = new DialoguePanel(this);
    this.dialoguePanel.setCallbacks(
      (optionIndex) => {
        this.dialogueSystem?.selectOption(optionIndex);
      },
      () => {
        this.endDialogue();
      }
    );

    this.dialogueSystem.setCallbacks(
      (node) => {
        const options = this.dialogueSystem!.getVisibleOptions(node);
        this.dialoguePanel?.showDialogue(node, options);
      },
      () => {
        this.endDialogue();
      }
    );

    this.dialogueSystem.start();
  }

  private endDialogue(): void {
    const dialogueState = this.dialogueSystem?.getState();
    const history = this.dialogueSystem?.getHistory() ?? [];
    for (const entry of history) {
      if (!entry.selectedOptionId) continue;
      const key = `${dialogueState?.dialogueId ?? 'dialogue'}:${entry.nodeId}:${entry.selectedOptionId}`;
      if (!this.storyChoices.includes(key)) {
        this.storyChoices.push(key);
      }
    }
    this.dialogueSystem?.off('start_quest', this.onStartQuest);
    this.dialogueSystem?.off('advance_quest', this.onAdvanceQuest);
    this.dialogueSystem?.off('complete_quest', this.onCompleteQuest);
    this.dialogueSystem?.off('start_battle', this.onStartBattle);
    this.dialogueSystem?.off('teleport', this.onTeleport);
    this.dialogueSystem?.off('trigger_ending', this.onTriggerEnding);
    for (const event of OverworldScene.DIALOGUE_EFFECT_EVENTS) {
      this.dialogueSystem?.off(event, this.applyDialogueEffect);
    }
    this.dialoguePanel?.destroy();
    this.dialoguePanel = undefined;
    this.dialogueSystem = undefined;
    this.isDialogueOpen = false;
    this.physics.resume();
  }

  private onStartQuest = (e: unknown): void => {
    const evt = e as { questId: string };
    this.questSystem.acceptQuest(evt.questId);
    this.syncQuestProgress();
    this.autoSave();
  };

  private onAdvanceQuest = (e: unknown): void => {
    const evt = e as { questId: string; stage: string };
    this.questSystem.advanceObjective(evt.questId, evt.stage, 1);
    this.syncQuestProgress();
    this.refreshAreaUnlocks();
    this.autoSave();
  };

  private onCompleteQuest = (e: unknown): void => {
    const evt = e as { questId: string };
    this.grantQuestCompletion(evt.questId);
    this.syncQuestProgress();
    this.refreshAreaUnlocks();
    this.autoSave();
  };

  /** 依据当前剧情/等级/好感/任务状态评估成就，新解锁时提示并立即存档。 */
  private checkAchievements(): void {
    if (!this.achievementSystem || !this.profile || !this.questSystem) return;
    const newlyUnlocked = this.achievementSystem.check({
      flags: Object.fromEntries(this.storyFlags),
      swordHeart: this.storySwordHeart,
      affinity: this.getAffinityRecord(),
      level: this.profile.level,
      completedQuests: this.questSystem.getCompletedQuests(),
    });
    if (newlyUnlocked.length === 0) return;
    for (const achievement of newlyUnlocked) {
      this.pushMessage(`成就达成：${achievement.name} — ${achievement.description}`);
    }
    this.flushPendingMessages();
  }

  /** 合并剧情好感表与 AffectionSystem 的实时值（羁绊角色以系统值为准）。 */
  private getAffinityRecord(): Record<string, number> {
    const record: Record<string, number> = Object.fromEntries(this.storyAffinity);
    for (const bond of STORY_BONDS) {
      const state = this.affectionSystem?.getAffection(bond.id);
      if (state) record[bond.id] = state.value;
    }
    return record;
  }

  /** 按剑心值推导剑心等级，补齐里程碑解锁的剑诀到角色技能池。 */
  private syncSwordHeartProgression(announce: boolean): void {
    if (!this.profile) return;
    const status = getSwordHeartStatus(this.storySwordHeart, this.storyMorality);
    for (const skillId of status.unlockedSkills) {
      if (!this.profile.skills.includes(skillId)) {
        this.profile.skills.push(skillId);
        if (announce) {
          this.pushMessage(`剑心突破：领悟剑心剑诀「${getSkillDisplayName(skillId)}」`);
        }
      }
    }
  }

  private getInventoryCounts(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const slot of this.inventorySystem.getSlots()) {
      if (slot.itemId && slot.quantity > 0) {
        counts[slot.itemId] = (counts[slot.itemId] ?? 0) + slot.quantity;
      }
    }
    return counts;
  }

  /**
   * Story flags drive the quest log. Keeping the mapping explicit avoids the
   * old bug where quest stages never advanced until the final complete_quest
   * event force-finished every objective at once.
   */
  private syncQuestProgress(): void {
    if (this.isSyncingQuest || !this.questSystem || !this.storyFlags) return;
    this.isSyncingQuest = true;
    try {
      const flagObjectives: [string, string][] = [
        ['has_token', 'meet_elder'],
        ['main_hall_entered', 'attend_ceremony'],
        ['met_moyan', 'meet_seniors'],
        ['met_xuetuan', 'meet_xuetuan'],
        ['dantang_choice_made', 'investigate_dantang'],
        ['xiaohan_choice_made', 'confront_xiaohan'],
        ['chapter1_complete', 'read_letter'],
        ['triggered_ch2_yunlai', 'reach_yunlai'],
        ['ch2_merchant_met', 'talk_merchant'],
        ['knows_master_truth', 'research_library'],
        ['final_choice_made', 'confront_master'],
        ['side_brother_secret_found', 'find_brother'],
        ['side_brother_ambush_defeated', 'kill_spies'],
        ['side_missing_cat_found', 'locate_cat'],
        ['ch3_white_city_arrived', 'reach_white_city'],
        ['ch3_guide_met', 'talk_guide'],
        ['ch3_sword_tomb_entered', 'reach_sword_tomb'],
        ['ch3_tomb_trial_passed', 'defeat_guardian'],
        ['ch3_seal_reached', 'reach_seal'],
        ['ch3_boss_defeated', 'defeat_boss'],
        ['ch3_final_choice_made', 'make_final_choice'],
      ];

      for (let pass = 0; pass < 3; pass++) {
        let advanced = false;
        for (const [flag, objectiveId] of flagObjectives) {
          if (this.storyFlags.get(flag) !== true) continue;
          for (const active of this.questSystem.getActiveQuests()) {
            const quest = this.questSystem.getQuestData(active.questId);
            if (!quest) continue;
            const objective = quest.stages
              .flatMap((stage) => stage.objectives)
              .find((obj) => obj.id === objectiveId);
            if (!objective) continue;
            const progress = active.objectiveProgress[objectiveId] ?? 0;
            if (progress < objective.requiredCount) {
              this.questSystem.advanceObjective(
                active.questId,
                objectiveId,
                objective.requiredCount - progress
              );
              advanced = true;
            }
          }
        }
        if (!advanced) break;
      }

      for (const questId of this.questSystem.getCompletedQuests()) {
        this.grantQuestCompletion(questId);
      }
    } finally {
      this.isSyncingQuest = false;
    }
  }

  private grantQuestCompletion(questId: string): void {
    const quest = this.questSystem.getQuestData(questId);
    if (!quest) return;
    if (this.questSystem.isQuestActive(questId)) {
      this.questSystem.completeQuest(questId);
    } else if (!this.questSystem.isQuestCompleted(questId)) {
      return;
    }

    const rewardFlag = `quest_rewarded_${questId}`;
    if (this.storyFlags.get(rewardFlag) === true) return;
    this.storyFlags.set(rewardFlag, true);

    const rewards = quest.rewards;
    if (rewards.exp > 0) {
      const gain = gainExperience(this.profile, rewards.exp);
      this.pushMessage(`任务完成：${quest.name}（经验 +${rewards.exp}）`);
      if (gain.levelsGained > 0) {
        this.profile.hp = this.profile.maxHp;
        this.profile.mp = this.profile.maxMp;
        this.pushMessage(`修为精进！等级提升至 Lv.${this.profile.level}`);
      }
    }
    for (const reward of rewards.items ?? []) {
      const result = this.inventorySystem.addItem(reward.itemId, reward.quantity);
      if (result.added > 0) {
        this.storyItemsCollected.add(reward.itemId);
        const data = this.inventorySystem.getItemData(reward.itemId);
        this.pushMessage(`获得 ${data?.name ?? reward.itemId} x${result.added}`);
      }
    }
    if (rewards.flags) {
      for (const [flag, value] of Object.entries(rewards.flags)) {
        this.storyFlags.set(flag, value);
      }
    }
    this.refreshAreaUnlocks();
  }

  private calculateEnding(): EndingType {
    const items = new Set(this.storyItemsCollected);
    for (const slot of this.inventorySystem.getSlots()) {
      if (slot.itemId && slot.quantity > 0) items.add(slot.itemId);
    }
    return this.endingSystem.calculateEnding({
      flags: Object.fromEntries(this.storyFlags),
      choices: [...this.storyChoices],
      charactersHelped: [...this.storyCharactersHelped],
      itemsCollected: [...items],
      morality: this.storyMorality,
    });
  }

  private onTriggerEnding = (_e: unknown): void => {
    if (this.endingTriggered) return;
    this.endingTriggered = true;

    this.grantQuestCompletion('main_chapter2');
    this.grantQuestCompletion('main_chapter3');
    this.syncQuestProgress();
    const endingId = this.calculateEnding();
    this.autoSave();

    if (this.isTransitioning) return;
    this.isTransitioning = true;
    this.time.delayedCall(300, () => {
      this.cameras.main.fadeOut(450, 0, 0, 0);
      this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
        this.scene.start('EndingScene', { endingId });
      });
    });
  };

  private onStartBattle = (e: unknown): void => {
    const evt = e as { enemyGroupId: string };
    this.startEncounter(evt.enemyGroupId);
  };

  private onTeleport = (e: unknown): void => {
    const evt = e as { scene: string; x: number; y: number };
    // 剧情传送效果未携带目标地图 id，按已知剧情传送点坐标反查；
    // 未命中时保持原行为（在当前地图内传送）
    const targetMapId = OverworldScene.STORY_TELEPORT_TARGETS[`${evt.x},${evt.y}`];
    if (targetMapId) {
      this.currentMapId = targetMapId;
    }
    this.transitionToScene(evt.scene, evt.x, evt.y);
  };

  private readonly storyTriggers: StoryTrigger[] = [
    { id: 'c1_gate_opening', sceneId: 'gate', requiredFlags: {}, blockedFlags: ['triggered_c1_gate_opening', 'chapter1_complete'], dialogueNodeId: 'reincarnation' },
    { id: 'c1_hall_ceremony', sceneId: 'main_hall', requiredFlags: { has_token: true }, blockedFlags: ['triggered_c1_hall_ceremony', 'chapter1_complete'], dialogueNodeId: 'main_hall_entry' },
    { id: 'c1_housing_seniors', sceneId: 'disciples_housing', requiredFlags: { met_hongxiao: true }, blockedFlags: ['triggered_c1_housing_seniors', 'chapter1_complete'], dialogueNodeId: 'housing_entry' },
    { id: 'c1_meditation_first', sceneId: 'meditation_room', requiredFlags: { knows_rules: true }, blockedFlags: ['triggered_c1_meditation_first', 'chapter1_complete'], dialogueNodeId: 'meditation_first' },
    // 静室心法书：一次性剧情触发，指向 chapter1.json 真实存在的 manual_text 节点；
    // blockedFlags 保证只触发一次，避免反复冥想无限刷剑心
    { id: 'c1_meditation_manual', sceneId: 'meditation_room', objectId: 'manual_book', requiredFlags: { knows_rules: true }, blockedFlags: ['triggered_c1_meditation_manual', 'chapter1_complete'], dialogueNodeId: 'manual_text' },
    { id: 'c1_mountain_xuetuan', sceneId: 'back_mountain', requiredFlags: { met_moyan: true }, blockedFlags: ['triggered_c1_mountain_xuetuan', 'chapter1_complete'], dialogueNodeId: 'mountain_entry' },
    // 丹堂残渣的三个选择（报告/暗查/交易）都会写入 dantang_choice_made，
    // 主线不再因选择“报告师父”或“与红绡交易”而永久卡死。
    { id: 'c1_dantang_residue', sceneId: 'back_mountain', objectId: 'story_dantang_residue', requiredFlags: { met_xuetuan: true }, blockedFlags: ['dantang_choice_made', 'chapter1_complete'], dialogueNodeId: 'dantang_residue' },
    { id: 'c1_xiaohan_forbidden', sceneId: 'back_mountain', objectId: 'story_xiaohan_forbidden', requiredFlags: { dantang_choice_made: true }, blockedFlags: ['xiaohan_choice_made', 'chapter1_complete'], dialogueNodeId: 'xiaohan_practicing' },
    // Boss 战后，或选择“装作没看见”后，回到弟子居所都能收到神秘来信。
    { id: 'c1_housing_ending', sceneId: 'disciples_housing', requiredFlags: {}, requiredAnyFlags: ['boss_done', 'xiaohan_ignored'], blockedFlags: ['chapter1_complete'], dialogueNodeId: 'return_housing' },
    { id: 'ch2_yunlai_arrival', sceneId: 'yunlai_town', requiredFlags: { chapter1_complete: true }, blockedFlags: ['triggered_ch2_yunlai'], dialogueNodeId: 'ch2_yunlai_arrival' },
    { id: 'final_confrontation', sceneId: 'main_hall', requiredFlags: { knows_master_truth: true }, blockedFlags: ['final_choice_made', 'game_complete'], dialogueNodeId: 'final_confrontation' },
    // ---- 支线：寻找灵猫 / 大师兄的秘密（独立旗标，不与主线分支互斥）----
    { id: 'side_cat_found', sceneId: 'main_hall', requiredFlags: { side_missing_cat_accepted: true }, blockedFlags: ['side_missing_cat_found'], dialogueNodeId: 'sq_cat_found', dialogue: 'side' },
    { id: 'side_brother_find', sceneId: 'back_mountain', requiredFlags: { side_brother_secret_accepted: true }, blockedFlags: ['side_brother_secret_found'], dialogueNodeId: 'sq_brother_find', dialogue: 'side' },
    // ---- 灵丹殿密室 ----
    { id: 'alchemy_secret_discovery', sceneId: 'alchemy_secret_room', requiredFlags: {}, blockedFlags: ['alchemy_secret_visited'], dialogueNodeId: 'al_secret_discovery', dialogue: 'alchemy' },
    // ---- 第三章：白城 / 剑冢 / 封印之地 / 记忆空间 ----
    { id: 'ch3_white_city_arrival', sceneId: 'white_city', requiredFlags: {}, blockedFlags: ['ch3_white_city_arrived'], dialogueNodeId: 'ch3_white_city_arrival', dialogue: 'chapter3' },
    { id: 'ch3_sword_tomb_arrival', sceneId: 'sword_tomb', requiredFlags: { ch3_white_city_arrived: true }, blockedFlags: ['ch3_sword_tomb_entered'], dialogueNodeId: 'ch3_sword_tomb_arrival', dialogue: 'chapter3' },
    { id: 'ch3_seal_arrival', sceneId: 'seal_grounds', requiredFlags: { ch3_sword_tomb_entered: true }, blockedFlags: ['ch3_seal_reached'], dialogueNodeId: 'ch3_seal_arrival', dialogue: 'chapter3' },
    { id: 'ch3_memory_arrival', sceneId: 'memory_space', requiredFlags: { ch3_seal_reached: true }, blockedFlags: ['ch3_memory_entered'], dialogueNodeId: 'ch3_memory_arrival', dialogue: 'chapter3' },
  ];

  private resolveQuestTargetPosition(targetId: string | null): { x: number; y: number } | null {
    if (!targetId) return null;

    // Try NPCs first
    for (const npc of this.npcs) {
      if (npc.getNPCId() === targetId) {
        return { x: npc.x, y: npc.y };
      }
    }

    // Try map objects (teleports / reach targets)
    for (const obj of this.mapObjects) {
      if (obj.id === targetId) {
        return { x: obj.x + obj.w / 2, y: obj.y + obj.h / 2 };
      }
    }

    return null;
  }

  private resolveTeleportStatus(obj: MapObject): { status: 'available' | 'locked' | 'conditional'; hint?: string } {
    // 1. Explicitly locked
    if (obj.locked === true) {
      return { status: 'locked', hint: '禁制未解，不可擅入' };
    }

    // 2. Target map not loaded
    if (obj.target && !this.loadedMapIds.has(obj.target)) {
      return { status: 'locked', hint: '此方天地尚未开启' };
    }

    // 3. Condition exists：满足条件才可进入，否则显示条件提示
    if (obj.condition && obj.condition.type !== 'none') {
      if (!this.evaluateTeleportCondition(obj.condition)) {
        return { status: 'conditional', hint: obj.condition.hint || '灵气阻隔，难以逾越' };
      }
    }

    // 4. Available
    return { status: 'available' };
  }

  /** 评估传送点条件：支持 flag / any_flags / all_flags / item */
  private evaluateTeleportCondition(condition: NonNullable<MapObject['condition']>): boolean {
    const hasFlag = (f?: string) => !!f && this.storyFlags.get(f) === true;
    switch (condition.type) {
      case 'flag':
        return hasFlag(condition.flag);
      case 'any_flags':
        return (condition.flags ?? []).some((f) => hasFlag(f));
      case 'all_flags':
        return (condition.flags ?? []).every((f) => hasFlag(f));
      case 'item':
        return !!condition.itemId && this.getInventoryCounts()[condition.itemId] > 0;
      default:
        return false;
    }
  }

  private checkStoryTriggers(objectId?: string): void {
    if (this.isDialogueOpen) return;

    for (const trigger of this.storyTriggers) {
      if (trigger.sceneId !== this.currentMapId) continue;
      if (objectId && trigger.objectId !== objectId) continue;
      if (!objectId && trigger.objectId) continue;

      const blocked = trigger.blockedFlags ?? [];
      if (blocked.some((f) => this.storyFlags.get(f) === true)) continue;

      const required = Object.entries(trigger.requiredFlags);
      if (required.some(([flag, val]) => this.storyFlags.get(flag) !== val)) continue;

      if (
        trigger.requiredAnyFlags &&
        !trigger.requiredAnyFlags.some((flag) => this.storyFlags.get(flag) === true)
      ) {
        continue;
      }

      // Trigger matched
      const data = this.getDialogueData(trigger.dialogue ?? 'chapter1');
      if (!data.nodes[trigger.dialogueNodeId]) continue;
      this.startDialogue(data, trigger.dialogueNodeId);
      return; // Only trigger one at a time
    }
  }

  private resolveNPCDialogueNode(npcId: string): { dialogue: DialogueKind; nodeId: string } | null {
    const flags = this.storyFlags;
    const completed = this.questSystem?.getCompletedQuests?.() ?? [];
    const isDone = (questId: string) => completed.includes(questId);
    const ch1 = (nodeId: string) => ({ dialogue: 'chapter1' as const, nodeId });
    switch (npcId) {
      case 'xiaohan':
        if (flags.get('met_hongxiao') === true && flags.get('met_xiaohan') !== true) return ch1('meet_xiaohan_cold');
        break;
      case 'hongxiao':
        if (flags.get('main_hall_entered') === true && flags.get('met_hongxiao') !== true) return ch1('meet_hongxiao_warm');
        break;
      case 'moyan':
        if (flags.get('met_hongxiao') === true && flags.get('met_moyan') !== true) return ch1('meet_moyan_hint');
        break;
      case 'baizhi':
        if (flags.get('met_moyan') === true && flags.get('met_baizhi') !== true) return ch1('meet_baizhi_clingy');
        break;
      case 'xuetuan':
        if (flags.get('met_baizhi') === true && flags.get('met_xuetuan') !== true) return ch1('meet_xuetuan_talk');
        break;
      case 'merchant':
        if (flags.get('chapter1_complete') === true) {
          return ch1(flags.get('ch2_merchant_met') === true ? 'ch2_merchant_repeat' : 'ch2_yunlai_merchant');
        }
        break;
      case 'moyan_library':
        if (flags.get('chapter1_complete') === true) {
          return ch1(flags.get('knows_master_truth') === true ? 'ch2_library_repeat' : 'ch2_library_arrival');
        }
        break;
      case 'li_shixiong':
        // 保留第一章“周铁柱失踪”对话，其余情况进入支线：大师兄的秘密
        if (flags.get('met_xuetuan') === true && flags.get('checked_missing_disciple') !== true) return ch1('disciple_missing');
        if (isDone('side_brother_secret')) return { dialogue: 'side', nodeId: 'sq_brother_done' };
        if (flags.get('side_brother_secret_accepted') === true) {
          return {
            dialogue: 'side',
            nodeId: flags.get('side_brother_secret_found') === true ? 'sq_brother_retry' : 'sq_brother_progress',
          };
        }
        return { dialogue: 'side', nodeId: 'sq_brother_offer' };
      case 'chen_meimei':
        if (flags.get('side_missing_cat_found') === true && flags.get('side_missing_cat_delivered') !== true) {
          return { dialogue: 'side', nodeId: 'sq_cat_return' };
        }
        if (isDone('side_missing_cat') && flags.get('side_missing_cat_found') === true) {
          return { dialogue: 'side', nodeId: 'sq_cat_done' };
        }
        if (flags.get('side_missing_cat_accepted') === true) return { dialogue: 'side', nodeId: 'sq_cat_progress' };
        return { dialogue: 'side', nodeId: 'sq_cat_offer' };
      case 'xiaohan_deep':
        if (flags.get('dantang_choice_made') === true && flags.get('xiaohan_choice_made') !== true) return ch1('xiaohan_practicing');
        break;
      case 'hongxiao_alchemy':
        if (flags.get('human_pill_evidence_found') === true && flags.get('alchemy_hook_confirmed') !== true) {
          return { dialogue: 'alchemy', nodeId: 'al_hongxiao_confront' };
        }
        if (flags.get('alchemy_hook_confirmed') === true) return { dialogue: 'alchemy', nodeId: 'al_hongxiao_confront_after' };
        if (flags.get('alchemy_clue') === true) return { dialogue: 'alchemy', nodeId: 'al_hongxiao_repeat' };
        return { dialogue: 'alchemy', nodeId: 'al_hongxiao_first' };
      case 'yaotong':
        if (flags.get('human_pill_evidence_found') === true) return { dialogue: 'alchemy', nodeId: 'al_yaotong_after_evidence' };
        if (flags.get('alchemy_clue') === true) return { dialogue: 'alchemy', nodeId: 'al_yaotong_after' };
        return { dialogue: 'alchemy', nodeId: 'al_yaotong_first' };
      case 'ch3_guide':
        return { dialogue: 'chapter3', nodeId: flags.get('ch3_guide_met') === true ? 'ch3_guide_repeat' : 'ch3_guide_talk' };
      case 'ch3_sword_spirit':
        return { dialogue: 'chapter3', nodeId: flags.get('ch3_tomb_trial_passed') === true ? 'ch3_tomb_spirit_after' : 'ch3_tomb_spirit_intro' };
      case 'ch3_yunshen_boss':
        if (flags.get('ch3_boss_defeated') === true) {
          return { dialogue: 'chapter3', nodeId: flags.get('ch3_boss_after_done') === true ? 'ch3_boss_after_2' : 'ch3_boss_after' };
        }
        return { dialogue: 'chapter3', nodeId: 'ch3_boss_intro' };
      case 'ch3_memory_echo':
        return { dialogue: 'chapter3', nodeId: flags.get('ch3_boss_defeated') === true ? 'ch3_memory_final' : 'ch3_memory_wait' };
    }
    return null;
  }

  private handleInteractableObject(objectId: string): void {
    if (objectId === 'secret_altar') {
      const found = this.storyFlags.get('human_pill_evidence_found') === true;
      this.startDialogue(this.getDialogueData('alchemy'), found ? 'al_secret_after' : 'al_secret_discovery');
    }
  }

  private onNPCInteract(npcId: string): void {
    const resolved = this.resolveNPCDialogueNode(npcId);
    if (resolved) {
      const data = this.getDialogueData(resolved.dialogue);
      if (data.nodes[resolved.nodeId]) {
        this.startDialogue(data, resolved.nodeId);
        return;
      }
    }
    const dailyLines: Record<string, string> = {
      yunshen: '去吧，天剑宗的未来在你手中。',
      gate_guard: '令牌在身，方可通行。',
      xiaohan: '修炼不可懈怠。',
      hongxiao: '师妹要不要尝尝我新炼的丹药？',
      hongxiao_alchemy: '灵丹殿炉火重，师妹少来为妙。',
      yaotong: '我……我什么都不知道。',
      moyan: '……（他低头看着阵法书）',
      baizhi: '师姐带你去逛后山吧~',
      chen_meimei: '师兄师姐待我都很好。',
      li_shixiong: '外门弟子的事，少打听为妙。',
      xuetuan: '凡人看不见我，你能看见，很有趣。',
      xiaohan_deep: '……',
      merchant: '这里来来往往的人可多了，什么消息都有。',
      townsfolk_1: '听说了吗？最近山里不太平。',
      townsfolk_2: '镇上来了个奇怪的人，老往那万卷楼跑。',
      moyan_library: '……这里的典籍，或许能找到一些线索。',
    };
    const nameMap: Record<string, string> = {
      yunshen: '云深子',
      gate_guard: '守门弟子',
      xiaohan: '萧寒',
      hongxiao: '红绡',
      hongxiao_alchemy: '红绡',
      yaotong: '药童小满',
      moyan: '墨言',
      moyan_library: '墨言',
      baizhi: '白芷',
      chen_meimei: '陈师妹',
      li_shixiong: '李师兄',
      xuetuan: '雪团',
      xiaohan_deep: '萧寒',
      merchant: '行商',
      townsfolk_1: '镇民',
      townsfolk_2: '镇民',
    };
    const text = dailyLines[npcId] ?? '……';
    this.showDialogue(nameMap[npcId] ?? 'NPC', text);
  }

  private applyBattleResult(data: NonNullable<SceneTransitionData['battleResult']>): void {
    // Consumables used during battle were still present in the pre-battle
    // autosave (restored above); deduct them now.
    for (const used of data.itemsUsed ?? []) {
      if (used.quantity > 0) this.inventorySystem.removeItem(used.itemId, used.quantity);
    }

    if (typeof data.playerHp === 'number' && Number.isFinite(data.playerHp)) {
      this.profile.hp = Math.max(1, Math.min(this.profile.maxHp, Math.round(data.playerHp)));
    }
    if (typeof data.playerMp === 'number' && Number.isFinite(data.playerMp)) {
      this.profile.mp = Math.max(0, Math.min(this.profile.maxMp, Math.round(data.playerMp)));
    }

    if (this.pendingRoamingKey) {
      if (data.result === 'victory') {
        this.defeatedRoamers.add(this.pendingRoamingKey);
      }
      this.pendingRoamingKey = undefined;
    }
    // 战败/逃离后保留明雷，但给予短暂无敌冷却，避免出生点反复卷入战斗
    if (data.result === 'defeat' || data.result === 'fled') {
      this.encounterCooldownUntil = Date.now() + 6000;
    }

    if (data.result === 'victory') {
      const exp = data.rewards?.exp ?? 0;
      if (exp > 0) {
        const gain = gainExperience(this.profile, exp);
        this.pushMessage(`战斗胜利，获得 ${exp} 点经验`);
        if (gain.levelsGained > 0) {
          this.profile.hp = this.profile.maxHp;
          this.profile.mp = this.profile.maxMp;
          this.pushMessage(`修为精进！等级提升至 Lv.${this.profile.level}`);
        }
      }
      this.grantBattleDrops(data);
    } else if (data.result === 'defeat') {
      // A story defeat keeps the story moving; the player wakes up badly hurt.
      this.profile.hp = Math.max(1, Math.round(this.profile.maxHp * 0.35));
      this.profile.mp = Math.max(this.profile.mp, Math.round(this.profile.maxMp * 0.5));
      this.pushMessage('你败下阵来，调息片刻后重新振作。');
    } else if (data.result === 'fled') {
      this.pushMessage('成功脱离战斗。');
    }

    if (data.battleGroupId === 'ch1_boss_xiaohan_clone') {
      if (data.result === 'victory') {
        this.storyFlags.set('boss_won', true);
      } else {
        this.storyFlags.set('boss_lost', true);
      }
      this.storyFlags.set('boss_done', true);
      // 战后剧情由 loadMap 内的 checkStoryTriggers（c1_housing_ending）在玩家回到弟子居所时触发
    }
    if (data.battleGroupId === 'side_brother_ambush' && data.result === 'victory') {
      this.storyFlags.set('side_brother_ambush_defeated', true);
    }
    if (data.battleGroupId === 'ch3_tomb_guardian' && data.result === 'victory') {
      this.storyFlags.set('ch3_tomb_trial_passed', true);
    }
    if (data.battleGroupId === 'ch3_boss_yunshen' && data.result === 'victory') {
      this.storyFlags.set('ch3_boss_defeated', true);
    }
  }

  /** 战斗胜利掉落入库：物品数据中不存在的 id 跳过并警告（物品数据由同事补齐中） */
  private grantBattleDrops(data: NonNullable<SceneTransitionData['battleResult']>): void {
    if (data.result !== 'victory') return;
    const drops = data.rewards?.drops ?? [];
    for (const drop of drops) {
      if (!(drop.quantity > 0)) continue;
      if (!this.inventorySystem.getItemData(drop.itemId)) {
        console.warn(`[OverworldScene] 战斗掉落物品 "${drop.itemId}" 在物品数据中不存在，已跳过`);
        continue;
      }
      const result = this.inventorySystem.addItem(drop.itemId, drop.quantity);
      const added = Math.max(0, result.added);
      if (added > 0) {
        this.storyItemsCollected.add(drop.itemId);
        const data = this.inventorySystem.getItemData(drop.itemId);
        this.pushMessage(`获得 ${data?.name ?? drop.itemId} x${added}`);
      }
      if (result.remaining > 0) {
        console.warn(`[OverworldScene] 背包空间不足，"${drop.itemId}" x${result.remaining} 未能入库`);
      }
    }
  }

  private applyDialogueEffect = (evt: unknown): void => {
    const e = evt as { effect: { type: string; [k: string]: unknown }; [k: string]: unknown };
    const eff = e.effect;
    switch (eff.type) {
      case 'set_flag': {
        const flagEff = eff as unknown as { flag: string; value: boolean | number | string };
        this.storyFlags.set(flagEff.flag, flagEff.value);
        this.dialogueSystem?.updateContext({ flags: Object.fromEntries(this.storyFlags) });
        break;
      }
      case 'change_affinity': {
        const affEff = eff as unknown as { npcId: string; delta: number };
        const current = this.storyAffinity.get(affEff.npcId) ?? 0;
        this.storyAffinity.set(affEff.npcId, current + affEff.delta);
        this.affectionSystem?.changeAffection(affEff.npcId, affEff.delta);
        if (affEff.delta > 0) {
          this.storyCharactersHelped.add(affEff.npcId);
          // Only a meaningful positive bond (>= +5) counts as having helped
          // that character for hidden-ending conditions. A polite greeting
          // (+3 with Xiao Han) is not enough — the player must choose to
          // understand him during the forbidden-practice confrontation.
          if (affEff.delta >= 5) {
            const aliases: Record<string, string[]> = {
              xiaohan: ['brother'],
              yunshen: ['elder'],
              hongxiao: ['sister'],
              moyan: ['scholar'],
              baizhi: ['junior'],
              xuetuan: ['snow'],
            };
            for (const alias of aliases[affEff.npcId] ?? []) {
              this.storyCharactersHelped.add(alias);
            }
          }
        }
        this.dialogueSystem?.updateContext({ affinity: Object.fromEntries(this.storyAffinity) });
        break;
      }
      case 'change_morality': {
        this.storyMorality += (eff as unknown as { delta: number }).delta;
        this.dialogueSystem?.updateContext({ morality: this.storyMorality });
        break;
      }
      case 'change_sword_heart': {
        this.storySwordHeart = Math.max(
          0,
          Math.min(100, this.storySwordHeart + (eff as unknown as { delta: number }).delta)
        );
        this.profile.swordHeart = this.storySwordHeart;
        this.syncSwordHeartProgression(true);
        this.dialogueSystem?.updateContext({ swordHeart: this.storySwordHeart });
        break;
      }
      case 'add_item': {
        const addEff = eff as unknown as { itemId: string; quantity: number };
        const result = this.inventorySystem.addItem(addEff.itemId, addEff.quantity);
        if (result.added > 0) {
          this.storyItemsCollected.add(addEff.itemId);
          const data = this.inventorySystem.getItemData(addEff.itemId);
          this.pushMessage(`获得 ${data?.name ?? addEff.itemId} x${result.added}`);
        }
        this.dialogueSystem?.updateContext({ inventory: this.getInventoryCounts() });
        break;
      }
      case 'remove_item': {
        const remEff = eff as unknown as { itemId: string; quantity: number };
        this.inventorySystem.removeItem(remEff.itemId, remEff.quantity);
        this.dialogueSystem?.updateContext({ inventory: this.getInventoryCounts() });
        break;
      }
    }
    this.syncQuestProgress();
    this.refreshAreaUnlocks();
    this.autoSave();
  };

  private checkBattleTrigger(): void {
    const bKeyIsDown = this.bKey.isDown;
    const justPressed = bKeyIsDown && !this.bKeyWasDown;
    this.bKeyWasDown = bKeyIsDown;

    if (this.isTransitioning) return;

    if (justPressed) {
      this.startDemoBattle();
    }
  }

  private startDemoBattle(): void {
    // The B button / touch "战斗" button starts a friendly training encounter
    // against a single wood spirit; tuned so a fresh Lv.1 player can win.
    this.startEncounter('demo_forest');
  }

  /**
   * Touch E button and the full-screen advance zone overlap on phones; debounce
   * so one tap never skips typewriter and immediately selects an option too.
   */
  private advanceDialogueFromTouch(): void {
    if (!this.dialoguePanel?.isVisible()) return;
    const now = Date.now();
    if (now - this.lastTouchDialogueActionAt < 160) return;
    this.lastTouchDialogueActionAt = now;
    this.dialoguePanel.handleInputTouch();
  }

  private startEncounter(battleGroupId: string, roamingKey?: string): void {
    if (this.isTransitioning) return;
    this.isTransitioning = true;
    this.pendingRoamingKey = roamingKey;
    this.encounterCooldownUntil = Date.now() + 8000;
    this.autoSave();

    const playerStats: PlayerBattleStats = buildBattleStats(
      this.profile,
      this.equipmentSystem.getTotalStatBonus(),
      computeStoryCombatBonus({
        swordHeartPoints: this.storySwordHeart,
        affinity: this.getAffinityRecord(),
        level: this.profile.level,
        morality: this.storyMorality,
      })
    );
    const battleItems = this.inventorySystem
      .getItemsByCategory('consumable')
      .map(({ itemId, quantity }) => {
        const data = this.inventorySystem.getItemData(itemId);
        return {
          itemId,
          name: data?.name ?? itemId,
          description: data?.description ?? '',
          quantity,
          effect: data?.effect,
        };
      });

    this.cameras.main.fadeOut(300, 0, 0, 0);
    this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
      this.scene.start('BattleScene', {
        battleGroupId,
        playerStats,
        returnScene: 'OverworldScene',
        battleItems,
      });
    });
  }

  private showDialogue(speaker: string, text: string): void {
    // Route ambient NPC lines through the same screen-space DialoguePanel as
    // story dialogues so every conversation shares one reliable layout and
    // input model.
    const data: DialogueData = {
      id: 'ambient',
      title: '',
      startNodeId: 'line',
      nodes: {
        line: { id: 'line', speaker, text, options: [] },
      },
    };
    this.startDialogue(data, 'line');
  }
}
