import { Scene } from 'phaser';
import { BattleSystem, ATB_GAUGE_MAX, resolveCompanions, type PlayerBattleStats } from '../systems/battle-system';
import type { BattleEntity, BattleAction, BattleEvent, BattleResult, Buff, CompanionData, ComboSkillData, FiveElement, SkillData } from '../types/battle';
import { SettingsSystem } from '../systems/settings-system';
import { AudioSystem, selectBattleBgm } from '../systems/audio-system';
import skillsData from '../data/skills.json';
import enemiesData from '../data/enemies.json';
import battleGroupsData from '../data/battle-groups.json';
import comboSkillsData from '../data/combo-skills.json';
import companionsData from '../data/companions.json';
import itemsData from '../data/items.json';
import { uiTextStyle } from '../ui/text-style';
import { isTouchDevice } from '../utils/device';
import type { ItemEffect } from '../types/inventory';
import { GAME_WIDTH, GAME_HEIGHT } from '../constants';
import { setupLogicalCamera } from '../utils/camera';

export interface BattleItem {
  itemId: string;
  name: string;
  description?: string;
  quantity: number;
  effect?: ItemEffect;
}

interface BattleSceneData {
  battleGroupId: string;
  playerStats: PlayerBattleStats;
  returnScene?: string;
  battleItems?: BattleItem[];
  /** Optional explicit companions (e.g. the overworld gating 雪团 by story flags). */
  companionIds?: string[];
  /** Optional story flags used to gate group-configured companions by unlockFlag. */
  storyFlags?: Record<string, boolean | number | string>;
}

interface EntityDisplay {
  container: Phaser.GameObjects.Container;
  backplate: Phaser.GameObjects.Rectangle;
  sprite: Phaser.GameObjects.Rectangle | Phaser.GameObjects.Image;
  nameText: Phaser.GameObjects.Text;
  hpBar: Phaser.GameObjects.Graphics;
  hpBarBg: Phaser.GameObjects.Graphics;
  mpBar: Phaser.GameObjects.Graphics;
  mpBarBg: Phaser.GameObjects.Graphics;
  atbBar: Phaser.GameObjects.Graphics;
  atbBarBg: Phaser.GameObjects.Graphics;
  hpText: Phaser.GameObjects.Text;
  buffIcons: Phaser.GameObjects.Text[];
}

type MenuState = 'hidden' | 'action' | 'skill' | 'item' | 'target' | 'executing' | 'ended';

const MENU_OPTIONS = ['攻击', '剑诀', '道具', '防御', '逃跑'];
const MAX_LOG_LINES = 3;
const ELEMENT_NAMES: Record<FiveElement, string> = {
  metal: '金',
  wood: '木',
  earth: '土',
  water: '水',
  fire: '火',
};

export class BattleScene extends Scene {
  private battleSystem!: BattleSystem;
  private entityDisplays = new Map<string, EntityDisplay>();
  private menuContainer!: Phaser.GameObjects.Container;

  private createRoundedBar(x: number, y: number, width: number, height: number, color: number, alpha = 1): Phaser.GameObjects.Graphics {
    const gfx = this.add.graphics();
    gfx.fillStyle(color, alpha);
    const r = height / 2;
    gfx.fillRoundedRect(x - width / 2, y - height / 2, width, height, r);
    return gfx;
  }

  private updateRoundedBar(bar: Phaser.GameObjects.Graphics, x: number, y: number, width: number, height: number, color: number, alpha = 1): void {
    bar.clear();
    bar.fillStyle(color, alpha);
    const r = height / 2;
    bar.fillRoundedRect(x - width / 2, y - height / 2, width, height, r);
  }
  private menuItems: Phaser.GameObjects.Text[] = [];
  private menuState: MenuState = 'hidden';
  private selectedMenuIndex = 0;
  private availableItems: BattleItem[] = [];
  private itemsUsed: Record<string, number> = {};
  private enterKey!: Phaser.Input.Keyboard.Key;
  private readonly hasTouch = isTouchDevice();
  private logLines: Phaser.GameObjects.Text[] = [];
  private logEntries: { text: string; color: string }[] = [];
  private swordIntentBar!: Phaser.GameObjects.Rectangle;
  private swordIntentText!: Phaser.GameObjects.Text;
  private targetArrows: Phaser.GameObjects.Triangle[] = [];
  private selectedTargetIndex = 0;
  private skillList: SkillData[] = [];
  private pendingAction?: Partial<BattleAction>;
  private isProcessing = false;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private confirmKey!: Phaser.Input.Keyboard.Key;
  private cancelKey!: Phaser.Input.Keyboard.Key;
  private returnScene = 'OverworldScene';
  private currentBattleGroupId = '';
  private audioSystem!: AudioSystem;
  private touchOverlay?: Phaser.GameObjects.Container;
  private controlHint?: Phaser.GameObjects.Text;
  private swordIntentGlow?: Phaser.GameObjects.Graphics;
  private turnArrow?: Phaser.GameObjects.Triangle;
  private currentTurnIndicatorId?: string;
  private playerTurnTint?: Phaser.GameObjects.Rectangle;
  private battleSpeedFactor = 1;

  constructor() {
    super({ key: 'BattleScene' });
  }

  create(data: BattleSceneData): void {
    setupLogicalCamera(this);
    this.resetSceneState();
    this.availableItems = (data.battleItems ?? []).map((item) => ({ ...item }));
    this.returnScene = data.returnScene ?? 'OverworldScene';
    this.currentBattleGroupId = data.battleGroupId;
    this.cameras.main.fadeIn(300, 0, 0, 0);

    const group = battleGroupsData.find((g) => g.id === data.battleGroupId);
    if (!group) {
      this.addLog('战斗组未找到');
      return;
    }

    // Show battle background
    const bgKey = this.getBackgroundKey(data.battleGroupId);
    if (this.textures.exists(bgKey)) {
      const bg = this.add.image(GAME_WIDTH / 2, GAME_HEIGHT / 2, bgKey);
      bg.setDisplaySize(GAME_WIDTH, GAME_HEIGHT);
      bg.setOrigin(0.5);
      bg.setDepth(0);
    } else {
      this.cameras.main.setBackgroundColor(group.backgroundColor ?? 0x1a1a2e);
    }

    const enemies = group.enemies
      .map((eid) => enemiesData.find((e) => e.id === eid))
      .filter((e): e is NonNullable<typeof e> => e !== undefined)
      .map((e) => ({ ...e, element: e.element as FiveElement }));

    // 同伴来源优先级：场景数据显式传入 > 战斗组的 companionIds > 无。
    // 未显式传入时由 resolveCompanions 按 battleGroups 字段匹配；若同时提供
    // storyFlags 则还要求 unlockFlag 为 true（便于 overworld 按剧情解锁）。
    const groupCompanionIds = (group as { companionIds?: string[] }).companionIds;
    const companions = resolveCompanions(companionsData as unknown as CompanionData[], {
      companionIds: data.companionIds !== undefined ? data.companionIds : groupCompanionIds,
      battleGroupId: data.battleGroupId,
      storyFlags: data.storyFlags,
    });

    this.battleSystem = new BattleSystem(
      data.playerStats,
      enemies,
      skillsData as SkillData[],
      comboSkillsData as ComboSkillData[],
      companions
    );

    const settings = new SettingsSystem();
    const speedIndex = Math.max(0, Math.min(2, Math.round(settings.get('battleSpeed'))));
    this.battleSpeedFactor = [1.4, 1, 0.65][speedIndex];
    this.audioSystem = new AudioSystem(this, settings);
    this.audioSystem.playBGM(selectBattleBgm(data.battleGroupId, enemies.map((e) => e.id)));
    this.events.once('shutdown', () => this.audioSystem?.destroy());
    this.setupInput();
    this.createEntityDisplays();
    this.createMenu();
    this.createBattleLog();
    this.createSwordIntentDisplay();
    this.setupBattleEvents();

    this.battleSystem.startBattle();
    this.addLog(`遭遇：${group.name}`);
    for (const companion of companions) {
      this.addLog(`${companion.name} 加入了战斗！`, '#88ddff');
    }

    // Show control hint briefly at battle start
    this.controlHint = this.add.text(
      GAME_WIDTH / 2,
      78,
      '方向键选择  ·  空格/回车确认  ·  Esc 取消',
      uiTextStyle({
        fontSize: '11px',
        color: '#888888',
        align: 'center',
      })
    );
    this.controlHint.setOrigin(0.5);
    this.controlHint.setDepth(20);
    const hint = this.controlHint;
    this.time.delayedCall(4000, () => {
      if (!hint.active) return;
      this.tweens.add({
        targets: hint,
        alpha: 0,
        duration: 800,
        onComplete: () => {
          hint.destroy();
          if (this.controlHint === hint) this.controlHint = undefined;
        },
      });
    });
  }

  /**
   * Phaser 场景实例在多次 start 之间会被复用，create 前必须重置所有按单场
   * 战斗累积的状态；否则第二场战斗会沿用上一场的 menuState（如 'ended'）或
   * 引用已销毁的显示对象，导致战斗软锁或对已销毁对象的非法调用。
   */
  private resetSceneState(): void {
    this.entityDisplays.clear();
    this.menuItems = [];
    this.targetArrows = [];
    this.logEntries = [];
    this.logLines = [];
    this.skillList = [];
    this.pendingAction = undefined;
    this.availableItems = [];
    this.itemsUsed = {};
    this.menuState = 'hidden';
    this.selectedMenuIndex = 0;
    this.selectedTargetIndex = 0;
    this.isProcessing = false;
    this.touchOverlay = undefined;
    this.controlHint = undefined;
    this.swordIntentGlow = undefined;
    this.playerTurnTint = undefined;
    this.battleSpeedFactor = 1;
    this.turnArrow = undefined;
    this.currentTurnIndicatorId = undefined;
  }

  update(_time: number, delta: number): void {
    // 战斗组缺失等异常路径下 create 会提前返回，此时系统尚未初始化
    if (!this.battleSystem) return;
    if (this.menuState === 'ended' || this.isProcessing) return;

    if (this.menuState === 'hidden') {
      // tick 在回合就绪时同步发出 turn_ready 事件；玩家回合由菜单驱动，
      // 敌人回合由 turn_ready 事件处理器驱动，此处无需额外分支。
      this.battleSystem.tick(delta);
      this.updateATBBars();
      this.updateTurnIndicator();
    }
  }

  private setupInput(): void {
    this.cursors = this.input.keyboard!.createCursorKeys();
    this.confirmKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);
    this.cancelKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.ESC);
    this.enterKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.ENTER);
    // 事件驱动而非逐帧 JustDown 轮询：持续时间短于一帧的按键（快速点按、
    // 自动化测试、低帧率环境）在轮询下会整次丢失；'down' 事件在 DOM
    // keydown 时同步派发，不会漏键。
    this.cursors.up.on('down', () => this.handleMenuInput('up'));
    this.cursors.down.on('down', () => this.handleMenuInput('down'));
    this.confirmKey.on('down', () => this.handleMenuInput('confirm'));
    this.enterKey.on('down', () => this.handleMenuInput('confirm'));
    this.cancelKey.on('down', () => this.handleMenuInput('cancel'));
    this.createTouchControls();
  }

  private createTouchControls(): void {
    const W = GAME_WIDTH;
    const H = GAME_HEIGHT;

    this.touchOverlay = this.add.container(0, 0);
    this.touchOverlay.setDepth(50);
    this.touchOverlay.setVisible(false);

    // More visible semi-transparent backgrounds for each zone
    const zoneAlpha = 0.22;

    // Upper-left: previous / up
    const upZone = this.add.rectangle(W * 0.25, H * 0.25, W * 0.5, H * 0.5, 0x2244aa, zoneAlpha);
    upZone.setInteractive({ useHandCursor: false });
    upZone.on('pointerdown', () => this.handleTouchUp());
    this.touchOverlay.add(upZone);

    // Lower-left: next / down
    const downZone = this.add.rectangle(W * 0.25, H * 0.75, W * 0.5, H * 0.5, 0x2244aa, zoneAlpha);
    downZone.setInteractive({ useHandCursor: false });
    downZone.on('pointerdown', () => this.handleTouchDown());
    this.touchOverlay.add(downZone);

    // Lower-right: confirm
    const confirmZone = this.add.rectangle(W * 0.75, H * 0.75, W * 0.5, H * 0.5, 0x228844, zoneAlpha);
    confirmZone.setInteractive({ useHandCursor: false });
    confirmZone.on('pointerdown', () => this.handleTouchConfirm());
    this.touchOverlay.add(confirmZone);

    // Upper-right: cancel (skill/target states only)
    const cancelZone = this.add.rectangle(W * 0.75, H * 0.25, W * 0.5, H * 0.5, 0xaa4444, zoneAlpha);
    cancelZone.setInteractive({ useHandCursor: false });
    cancelZone.on('pointerdown', () => this.handleTouchCancel());
    this.touchOverlay.add(cancelZone);

    // Visible hint labels with Chinese text
    const labelStyle = (color: string) => uiTextStyle({
      fontSize: Math.max(11, Math.round(H * 0.032)) + 'px',
      color,
      fontStyle: 'bold',
    });

    const upHint = this.add.text(W * 0.25, H * 0.25, '▲ 上', labelStyle('#88bbff'));
    upHint.setOrigin(0.5);
    upHint.setAlpha(0.75);
    this.touchOverlay.add(upHint);

    const downHint = this.add.text(W * 0.25, H * 0.75, '▼ 下', labelStyle('#88bbff'));
    downHint.setOrigin(0.5);
    downHint.setAlpha(0.75);
    this.touchOverlay.add(downHint);

    const confirmHint = this.add.text(W * 0.75, H * 0.75, '● 确认', labelStyle('#88ffaa'));
    confirmHint.setOrigin(0.5);
    confirmHint.setAlpha(0.75);
    this.touchOverlay.add(confirmHint);

    const cancelHint = this.add.text(W * 0.75, H * 0.25, '✕ 取消', labelStyle('#ff8888'));
    cancelHint.setOrigin(0.5);
    cancelHint.setAlpha(0.6);
    this.touchOverlay.add(cancelHint);
  }

  private showTouchOverlay(): void {
    // On touch devices the four-zone overlay is only needed while picking a
    // target; action/skill/item menus are direct-tap lists. On desktop the
    // overlay must never cover the battle UI.
    this.touchOverlay?.setVisible(this.hasTouch && this.menuState === 'target');
  }

  private hideTouchOverlay(): void {
    this.touchOverlay?.setVisible(false);
  }

  private createEntityDisplays(): void {
    const player = this.battleSystem.getPlayer();
    const companions = this.battleSystem.getCompanions();
    if (companions.length === 0) {
      this.createEntityDisplay(player, 104, 176, 112);
    } else {
      // 同伴参战时收窄己方卡片，给同伴留出并排站位。
      this.createEntityDisplay(player, 62, 176, 96);
      companions.forEach((companion, index) => {
        this.createEntityDisplay(companion, 160 + index * 98, 176, 96);
      });
    }

    const enemies = this.battleSystem.getAliveEnemies();
    const count = enemies.length;
    const xs = count <= 1 ? [528] : count === 2 ? [468, 558] : [432, 514, 596];
    const cardWidth = count >= 3 ? 80 : count === 2 ? 88 : 112;
    for (let i = 0; i < count; i++) {
      this.createEntityDisplay(enemies[i], xs[i], 176, cardWidth);
    }
  }

  private createEntityDisplay(entity: BattleEntity, x: number, y: number, cardWidth: number): void {
    const container = this.add.container(x, y);
    const barWidth = cardWidth - 18;

    // Entity backplate
    const backplate = this.add.rectangle(0, 0, cardWidth, 116, 0x1a1a2e, 0.78);
    backplate.setStrokeStyle(1, 0x4a4a6a, 0.5);
    backplate.setDepth(-1);
    backplate.setInteractive({ useHandCursor: true });
    backplate.on('pointerdown', () => this.onEntityClicked(entity.id));

    // Try to use a sprite image, fall back to colored rectangle
    let sprite: Phaser.GameObjects.Image | Phaser.GameObjects.Rectangle;
    const lookupId = entity.isPlayer ? null : (entity.originalEnemyId ?? entity.id);
    const spriteKey = entity.isCompanion
      ? (entity.spriteKey ?? null)
      : entity.isPlayer
        ? 'player_portrait'
        : lookupId
          ? this.getEnemySpriteKey(lookupId)
          : null;
    if (spriteKey && this.textures.exists(spriteKey)) {
      sprite = this.add.image(0, -23, spriteKey);
      (sprite as Phaser.GameObjects.Image).setOrigin(0.5);
      (sprite as Phaser.GameObjects.Image).setDisplaySize(46, 46);
    } else {
      sprite = this.add.rectangle(0, -23, 44, 44, entity.color);
      sprite.setStrokeStyle(1, 0xffffff);
    }

    const nameText = this.add.text(0, -48, entity.isCompanion ? `${entity.name}·同伴` : entity.name, uiTextStyle({
      fontSize: '10px',
      color: '#ffffff',
    }));
    nameText.setOrigin(0.5);

    const elementText = this.add.text(-cardWidth / 2 + 10, -48, ELEMENT_NAMES[entity.element], uiTextStyle({
      fontSize: '9px',
      color: this.getElementColor(entity.element),
    }));
    elementText.setOrigin(0.5);

    const hpBarBg = this.createRoundedBar(0, 8, barWidth, 10, 0x333333);
    const hpBar = this.createRoundedBar(0, 8, barWidth, 10, 0x44aa44);

    const mpBarBg = this.createRoundedBar(0, 22, barWidth, 6, 0x333333);
    const mpBar = this.createRoundedBar(0, 22, barWidth, 6, 0x4488cc);

    const atbBarBg = this.createRoundedBar(0, 33, barWidth, 5, 0x333333);
    const atbBar = this.createRoundedBar(0, 33, 0, 5, 0xffff00);

    const hpText = this.add.text(0, 8, `${entity.hp}/${entity.maxHp}`, uiTextStyle({
      fontSize: '8px',
      color: '#ffffff',
    }));
    hpText.setOrigin(0.5);

    container.add([backplate, sprite, nameText, elementText, hpBarBg, hpBar, mpBarBg, mpBar, atbBarBg, atbBar, hpText]);

    const display: EntityDisplay = {
      container,
      backplate,
      sprite,
      nameText,
      hpBar,
      hpBarBg,
      mpBar,
      mpBarBg,
      atbBar,
      atbBarBg,
      hpText,
      buffIcons: [],
    };

    this.entityDisplays.set(entity.id, display);
  }

  private createMenu(): void {
    this.menuContainer = this.add.container(320, 297);
    this.menuContainer.setVisible(false);
    this.menuContainer.setDepth(10);

    const menuPanel = this.add.graphics();
    menuPanel.fillStyle(0x0d0d1a, 0.92);
    menuPanel.lineStyle(1, 0x4a4a6a, 0.8);
    menuPanel.fillRoundedRect(-184, -62, 368, 124, 6);
    menuPanel.strokeRoundedRect(-184, -62, 368, 124, 6);
    this.menuContainer.add(menuPanel);

    // Selection highlight bar
    const highlightBar = this.add.rectangle(-170, -46, 340, 19, 0x2a3a5a, 0.7);
    highlightBar.setOrigin(0, 0.5);
    highlightBar.setVisible(false);
    highlightBar.setName('menu-highlight');
    this.menuContainer.add(highlightBar);

    // Key hint text
    const hintText = this.add.text(0, 51, '↑↓ 选择 · 空格/回车 确认 · Esc 取消', uiTextStyle({
      fontSize: '8px',
      color: '#8892a6',
      align: 'center',
    }));
    hintText.setOrigin(0.5);
    hintText.setName('menu-hint');
    this.menuContainer.add(hintText);

    for (let i = 0; i < MENU_OPTIONS.length; i++) {
      const text = this.add.text(-160, -46 + i * 20, MENU_OPTIONS[i], uiTextStyle({
        fontSize: '11px',
        color: '#aaaaaa',
      }));
      text.setOrigin(0, 0.5);
      text.setInteractive({ useHandCursor: true });
      text.on('pointerover', () => {
        if (!['action', 'skill', 'item'].includes(this.menuState) || !text.visible) return;
        this.selectedMenuIndex = i;
        this.updateMenuSelection();
      });
      text.on('pointerdown', () => {
        if (!['action', 'skill', 'item'].includes(this.menuState) || !text.visible) return;
        this.selectedMenuIndex = i;
        this.updateMenuSelection();
        if (this.menuState === 'action') {
          this.menuConfirm();
        } else if (this.menuState === 'skill') {
          this.skillConfirm();
        } else if (this.menuState === 'item') {
          this.itemConfirm();
        }
      });
      this.menuItems.push(text);
      text.setName(`battle-menu-item-${i}`);
      this.menuContainer.add(text);
    }
  }

  private createBattleLog(): void {
    const logPanel = this.add.graphics();
    logPanel.fillStyle(0x000000, 0.5);
    logPanel.fillRoundedRect(16, 8, 608, 62, 4);
    logPanel.setDepth(10);

    // 每条日志一行独立 Text：单个 Text 无法逐行着色，拆行后颜色参数才真正生效
    // 坐标对齐 640x360 的日志面板 (16,8,608,62)
    for (let i = 0; i < MAX_LOG_LINES; i++) {
      const line = this.add.text(26, 10 + i * 15, '', uiTextStyle({
        fontSize: '9px',
        color: '#cccccc',
        align: 'left',
        wordWrap: { width: 588 },
      }));
      line.setOrigin(0, 0);
      line.setDepth(11);
      this.logLines.push(line);
    }
  }

  private createSwordIntentDisplay(): void {
    const container = this.add.container(72, 322);
    container.setDepth(10);

    const label = this.add.text(0, -19, '剑意', uiTextStyle({
      fontSize: '10px',
      color: '#ffcc00',
    }));
    label.setOrigin(0.5);

    const barBg = this.add.rectangle(0, 0, 94, 10, 0x333333);
    this.swordIntentBar = this.add.rectangle(-48, 0, 0, 10, 0xffaa00);
    this.swordIntentBar.setOrigin(0, 0.5);

    this.swordIntentText = this.add.text(0, 16, '0/100', uiTextStyle({
      fontSize: '10px',
      color: '#ffcc00',
    }));
    this.swordIntentText.setOrigin(0.5);

    container.add([label, barBg, this.swordIntentBar, this.swordIntentText]);
  }

  private setupBattleEvents(): void {
    this.battleSystem.on('turn_ready', (event: BattleEvent) => {
      if (event.type === 'turn_ready') {
        const entity = this.battleSystem.getEntity(event.entityId);
        if (!entity) return;
        // 回合开始时 buff 回合数已被扣除，刷新图标上的剩余回合。
        this.updateBuffDisplay(entity.id);
        if (entity.isCompanion) {
          // 同伴由场景自动驱动行动，不弹出玩家指令菜单。
          this.isProcessing = true;
          this.time.delayedCall(420 * this.battleSpeedFactor, () => {
            const current = this.battleSystem.getEntity(entity.id);
            if (!current || !current.isAlive || this.menuState === 'ended') {
              this.isProcessing = false;
              return;
            }
            const action = this.battleSystem.getCompanionAction(entity.id);
            this.battleSystem.executeAction(entity.id, action);
            this.isProcessing = false;
          });
        } else if (entity.isPlayer) {
          this.showActionMenu();
        } else {
          this.isProcessing = true;
          this.time.delayedCall(400 * this.battleSpeedFactor, () => {
            const action = this.battleSystem.getEnemyAction(entity.id);
            this.battleSystem.executeAction(entity.id, action);
            this.isProcessing = false;
          });
        }
      }
    });

    // 行动日志：谁发动了什么（伤害/治疗/合击由各自事件追加）。
    this.battleSystem.on('action_executed', (event: BattleEvent) => {
      if (event.type !== 'action_executed') return;
      const actor = this.battleSystem.getEntity(event.entityId);
      if (!actor) return;
      if (event.action.type === 'attack') {
        this.addLog(`${actor.name} 发动攻击`, '#dddddd');
      } else if (event.action.type === 'skill') {
        const skill = this.battleSystem.getSkillData(event.action.skillId);
        if (skill) this.addLog(`${actor.name} 施展「${skill.name}」`, '#88ddff');
      } else if (event.action.type === 'ultimate') {
        this.addLog(`${actor.name} 释放本命剑招！`, '#ffcc00');
      }
    });

    this.battleSystem.on('damage_dealt', (event: BattleEvent) => {
      if (event.type === 'damage_dealt') {
        const target = this.battleSystem.getEntity(event.targetId);
        const isCrit = event.isCritical ?? false;
        const msg = `${target?.name} 受到 ${event.damage} 点伤害${isCrit ? '（暴击！）' : ''}`;
        this.addLog(msg, isCrit ? '#ffcc00' : '#ff6666');
        this.flashEntity(event.targetId, isCrit ? 0xffcc00 : 0xff0000);
        this.updateEntityDisplay(event.targetId);
        this.spawnFloatingText(
          event.targetId,
          isCrit ? `暴击 -${event.damage}` : `-${event.damage}`,
          isCrit ? '#ffd23f' : '#ff6b6b',
          isCrit ? 17 : 13
        );
        if (isCrit) {
          this.audioSystem.playSFX('crit');
          this.shakeEntity(event.targetId, 6, 80, 3);
          this.shakeCamera(100, 0.003);
          this.spawnParticles(event.targetId, 0xff0000, 12);
        } else {
          this.audioSystem.playSFX('hit');
          this.shakeEntity(event.targetId);
        }
      }
    });

    this.battleSystem.on('heal', (event: BattleEvent) => {
      if (event.type === 'heal') {
        const target = this.battleSystem.getEntity(event.targetId);
        this.addLog(`${target?.name} 恢复 ${event.amount} 点生命`, '#66ff66');
        this.flashEntity(event.targetId, 0x00ff00);
        this.updateEntityDisplay(event.targetId);
        this.spawnFloatingText(event.targetId, `+${event.amount}`, '#66ff88', 13);
        this.audioSystem.playSFX('heal');
      }
    });

    this.battleSystem.on('mp_changed', (event: BattleEvent) => {
      if (event.type === 'mp_changed') {
        this.updateEntityDisplay(event.entityId);
      }
    });

    this.battleSystem.on('sword_intent_changed', (event: BattleEvent) => {
      if (event.type === 'sword_intent_changed') {
        // 剑意条只反映玩家本体；同伴的剑意事件（若将来出现）不应覆盖它。
        if (event.entityId !== this.battleSystem.getPlayer().id) return;
        this.updateSwordIntentDisplay(event.value);
      }
    });

    this.battleSystem.on('buff_applied', (event: BattleEvent) => {
      if (event.type === 'buff_applied') {
        const target = this.battleSystem.getEntity(event.targetId);
        const buffName = this.getBuffName(event.buff.type);
        this.addLog(`${target?.name} 获得 ${buffName}（${event.buff.duration} 回合）`, '#ffe066');
        this.updateBuffDisplay(event.targetId);
        this.spawnFloatingText(event.targetId, buffName, '#ffe066', 10);
      }
    });

    this.battleSystem.on('buff_removed', (event: BattleEvent) => {
      if (event.type === 'buff_removed') {
        const target = this.battleSystem.getEntity(event.targetId);
        this.addLog(`${target?.name} 的 ${this.getBuffName(event.buffType)} 消失`);
        this.updateBuffDisplay(event.targetId);
      }
    });

    this.battleSystem.on('buff_tick', (event: BattleEvent) => {
      if (event.type === 'buff_tick') {
        const target = this.battleSystem.getEntity(event.targetId);
        if (event.damage) {
          this.addLog(`${target?.name} 受到 ${event.damage} 点毒伤`);
          this.flashEntity(event.targetId, 0x880088);
          this.spawnFloatingText(event.targetId, `-${event.damage}`, '#c56cf0', 12);
        }
        if (event.heal) {
          this.addLog(`${target?.name} 恢复 ${event.heal} 点生命`);
          this.spawnFloatingText(event.targetId, `+${event.heal}`, '#66ff88', 12);
        }
        this.updateEntityDisplay(event.targetId);
        this.updateBuffDisplay(event.targetId);
      }
    });

    this.battleSystem.on('entity_defeated', (event: BattleEvent) => {
      if (event.type === 'entity_defeated') {
        const entity = this.battleSystem.getEntity(event.entityId);
        this.addLog(`${entity?.name} 倒下了`);
        this.spawnParticles(event.entityId, 0xaaaaaa, 20, 600);
        this.fadeOutEntity(event.entityId);
        const isEnemy = this.battleSystem.getAllEntities().some((e: BattleEntity) => !e.isPlayer && e.id === event.entityId);
        this.audioSystem.playSFX(isEnemy ? 'victory' : 'defeat');
      }
    });

    this.battleSystem.on('defend', (event: BattleEvent) => {
      if (event.type === 'defend') {
        const entity = this.battleSystem.getEntity(event.entityId);
        this.addLog(`${entity?.name} 进入防御姿态`);
        this.flashEntity(event.entityId, 0x8888ff);
      }
    });

    this.battleSystem.on('flee_attempted', (event: BattleEvent) => {
      if (event.type === 'flee_attempted') {
        this.audioSystem.playSFX('flee');
        this.addLog(event.success ? '成功逃跑！' : '逃跑失败！');
      }
    });

    this.battleSystem.on('combo_triggered', (event: BattleEvent) => {
      if (event.type === 'combo_triggered') {
        const combo = this.battleSystem.getComboData(event.comboId);
        const label = combo?.name ?? '合击';
        const target = event.targetId ? this.battleSystem.getEntity(event.targetId) : undefined;
        const actorNames = event.entityIds
          .map((id) => this.battleSystem.getEntity(id)?.name)
          .filter((name): name is string => !!name);
        this.addLog(
          `合击·${label}！${actorNames.join(' × ')} 对 ${target?.name ?? '敌人'} 造成 ${event.damage ?? 0} 点合击伤害`,
          '#ffd700'
        );
        this.showComboBanner(label, actorNames, event.isCritical ?? false);
        this.audioSystem.playSFX('crit');
        this.shakeCamera(200, 0.006);
        if (event.targetId) {
          this.flashEntity(event.targetId, 0xffd700);
          this.spawnParticles(event.targetId, 0xffd700, 18, 650);
        }
      }
    });

    this.battleSystem.on('battle_ended', (event: BattleEvent) => {
      if (event.type === 'battle_ended') {
        this.audioSystem.playSFX(event.result === 'victory' ? 'victory' : 'defeat');
        this.handleBattleEnd(event.result, event.rewards);
      }
    });
  }

  private handleMenuInput(action: 'up' | 'down' | 'confirm' | 'cancel'): void {
    if (this.menuState === 'hidden' || this.menuState === 'executing' || this.menuState === 'ended') return;

    if (this.menuState === 'action' || this.menuState === 'skill' || this.menuState === 'item') {
      if (action === 'up') this.menuPrev();
      else if (action === 'down') this.menuNext();
      else if (action === 'confirm') {
        if (this.menuState === 'action') this.menuConfirm();
        else if (this.menuState === 'skill') this.skillConfirm();
        else this.itemConfirm();
      } else if (action === 'cancel' && this.menuState !== 'action') {
        this.menuCancel();
      }
      return;
    }

    if (this.menuState === 'target') {
      const aliveEnemies = this.battleSystem.getAliveEnemies();
      if (aliveEnemies.length === 0) return;
      if (action === 'up') this.targetPrev(aliveEnemies);
      else if (action === 'down') this.targetNext(aliveEnemies);
      else if (action === 'confirm') this.targetConfirm(aliveEnemies);
      else if (action === 'cancel') this.menuCancel();
      return;
    }
  }

  // ---- Touch handlers ----
  private handleTouchUp(): void {
    if (this.menuState === 'hidden' || this.menuState === 'executing' || this.menuState === 'ended') return;
    if (this.menuState === 'action' || this.menuState === 'skill' || this.menuState === 'item') this.menuPrev();
    else if (this.menuState === 'target') this.targetPrev(this.battleSystem.getAliveEnemies());
  }

  private handleTouchDown(): void {
    if (this.menuState === 'hidden' || this.menuState === 'executing' || this.menuState === 'ended') return;
    if (this.menuState === 'action' || this.menuState === 'skill' || this.menuState === 'item') this.menuNext();
    else if (this.menuState === 'target') this.targetNext(this.battleSystem.getAliveEnemies());
  }

  private handleTouchConfirm(): void {
    if (this.menuState === 'hidden' || this.menuState === 'executing' || this.menuState === 'ended') return;
    if (this.menuState === 'action') this.menuConfirm();
    else if (this.menuState === 'target') this.targetConfirm(this.battleSystem.getAliveEnemies());
    else if (this.menuState === 'skill') this.skillConfirm();
    else if (this.menuState === 'item') this.itemConfirm();
  }

  private handleTouchCancel(): void {
    if (this.menuState === 'skill' || this.menuState === 'item' || this.menuState === 'target') this.menuCancel();
  }

  // ---- Shared menu actions ----
  /** 当前菜单可选项数量；技能菜单不超过可见菜单项数，防止选中不可见项 */
  private currentMenuCount(): number {
    if (this.menuState === 'skill') {
      return Math.min(this.skillList.length, this.menuItems.length);
    }
    if (this.menuState === 'item') {
      return Math.min(this.availableItems.length, this.menuItems.length);
    }
    return MENU_OPTIONS.length;
  }

  private menuPrev(): void {
    const count = this.currentMenuCount();
    if (count === 0) return;
    this.selectedMenuIndex = (this.selectedMenuIndex - 1 + count) % count;
    this.audioSystem.playSFX('ui_click');
    this.updateMenuSelection();
  }

  private menuNext(): void {
    const count = this.currentMenuCount();
    if (count === 0) return;
    this.selectedMenuIndex = (this.selectedMenuIndex + 1) % count;
    this.audioSystem.playSFX('ui_click');
    this.updateMenuSelection();
  }

  private menuConfirm(): void {
    this.audioSystem.playSFX('ui_confirm');
    this.selectAction(this.selectedMenuIndex);
  }

  private menuCancel(): void {
    this.audioSystem.playSFX('ui_cancel');
    this.hideTargetSelection();
    this.showActionMenu();
  }

  private targetPrev(aliveEnemies: BattleEntity[]): void {
    this.selectedTargetIndex = (this.selectedTargetIndex - 1 + aliveEnemies.length) % aliveEnemies.length;
    this.audioSystem.playSFX('ui_click');
    this.updateTargetSelection();
  }

  private targetNext(aliveEnemies: BattleEntity[]): void {
    this.selectedTargetIndex = (this.selectedTargetIndex + 1) % aliveEnemies.length;
    this.audioSystem.playSFX('ui_click');
    this.updateTargetSelection();
  }

  private targetConfirm(aliveEnemies: BattleEntity[]): void {
    const target = aliveEnemies[this.selectedTargetIndex];
    if (!target) return;
    this.audioSystem.playSFX('ui_confirm');
    this.executePlayerAction(target.id);
  }

  private skillConfirm(): void {
    const skill = this.skillList[this.selectedMenuIndex];
    if (!skill) return;
    this.audioSystem.playSFX('ui_confirm');
    this.selectSkill(skill);
  }

  private itemConfirm(): void {
    const item = this.availableItems[this.selectedMenuIndex];
    if (!item || item.quantity <= 0) {
      this.showActionMenu();
      return;
    }
    this.audioSystem.playSFX('ui_confirm');
    this.hideTargetSelection();
    this.hideMenu();
    this.menuState = 'executing';
    this.isProcessing = true;

    this.time.delayedCall(180 * this.battleSpeedFactor, () => {
      if (item.quantity <= 0) {
        this.isProcessing = false;
        if (this.menuState === 'executing') this.menuState = 'hidden';
        return;
      }
      item.quantity -= 1;
      this.itemsUsed[item.itemId] = (this.itemsUsed[item.itemId] ?? 0) + 1;
      const player = this.battleSystem.getPlayer();
      if (item.effect) {
        this.battleSystem.applyItemEffect(player.id, item.effect);
      }
      this.addLog(`使用了 ${item.name}`, '#88ddff');
      this.battleSystem.executeAction(player.id, { type: 'item', itemId: item.itemId });
      this.isProcessing = false;
      if (this.menuState === 'executing') this.menuState = 'hidden';
    });
  }

  private showActionMenu(): void {
    this.menuState = 'action';
    this.selectedMenuIndex = 0;
    this.menuContainer.setVisible(true);

    // Player turn screen tint
    if (!this.playerTurnTint) {
      this.playerTurnTint = this.add.rectangle(
        GAME_WIDTH / 2,
        GAME_HEIGHT / 2,
        GAME_WIDTH,
        GAME_HEIGHT,
        0x4488ff,
        0.08
      );
      this.playerTurnTint.setDepth(1);
      this.playerTurnTint.setVisible(false);
    }
    this.playerTurnTint.setVisible(true);

    const hintText = this.menuContainer.getByName('menu-hint') as Phaser.GameObjects.Text;
    if (hintText) hintText.setVisible(true);

    this.menuItems.forEach((item, i) => {
      item.setText(MENU_OPTIONS[i]);
      item.setColor('#888888');
      item.setVisible(i < MENU_OPTIONS.length);
    });
    this.updateMenuSelection();
    this.showTouchOverlay();

    const player = this.battleSystem.getPlayer();
    const canUltimate = player.swordIntent >= 100;
    this.menuItems[1].setText(canUltimate ? '剑诀 (本命)' : '剑诀');
    this.menuItems[2].setText('道具');
  }

  private hideMenu(): void {
    this.menuContainer.setVisible(false);
    this.menuItems.forEach((item) => item.setColor('#aaaaaa'));
    this.hideTouchOverlay();
    if (this.playerTurnTint) {
      this.playerTurnTint.setVisible(false);
    }
  }

  private updateMenuSelection(): void {
    const items = this.currentMenuCount();
    const highlightBar = this.menuContainer.getByName('menu-highlight') as Phaser.GameObjects.Rectangle;

    for (let i = 0; i < this.menuItems.length; i++) {
      const text = this.menuItems[i];
      if (i >= items) {
        text.setVisible(false);
        continue;
      }
      text.setVisible(true);

      if (i === this.selectedMenuIndex) {
        text.setColor('#ffffff');
        text.setText('▶ ' + text.text.replace(/^▶ /, ''));
        if (highlightBar) {
          highlightBar.setVisible(true);
          highlightBar.setPosition(-172, -46 + i * 20);
        }
      } else {
        text.setColor('#888888');
        text.setText(text.text.replace(/^▶ /, ''));
      }
    }

    if (highlightBar && this.selectedMenuIndex >= items) {
      highlightBar.setVisible(false);
    }
  }

  private selectAction(index: number): void {
    switch (index) {
      case 0: // 攻击
        this.pendingAction = { type: 'attack' };
        this.showTargetSelection();
        break;
      case 1: // 剑诀
        this.showSkillMenu();
        break;
      case 2: // 道具
        this.showItemMenu();
        break;
      case 3: // 防御
        this.hideMenu();
        this.menuState = 'executing';
        this.battleSystem.executeAction(this.battleSystem.getPlayer().id, { type: 'defend' });
        // 同步动作已执行完毕；恢复 hidden 让 ATB 继续推进
        if (this.menuState === 'executing') this.menuState = 'hidden';
        break;
      case 4: // 逃跑
        this.hideMenu();
        this.menuState = 'executing';
        this.battleSystem.executeAction(this.battleSystem.getPlayer().id, { type: 'flee' });
        // 逃跑成功时 battle_ended 已把 menuState 置为 ended，此处不覆盖；
        // 失败则恢复 hidden 让战斗继续
        if (this.menuState === 'executing') this.menuState = 'hidden';
        break;
    }
  }

  private showSkillMenu(): void {
    const player = this.battleSystem.getPlayer();
    this.skillList = player.skills
      .map((sid) => this.battleSystem.getSkillData(sid))
      .filter((s): s is SkillData => s !== undefined && player.mp >= s.mpCost);

    if (player.swordIntent >= 100) {
      const ultimate = this.battleSystem.getSkillData('life_sword');
      if (ultimate) this.skillList.push(ultimate);
    }

    if (this.skillList.length === 0) {
      this.addLog('MP 不足，无法使用剑诀');
      return;
    }

    this.menuState = 'skill';
    this.selectedMenuIndex = 0;
    this.menuContainer.setVisible(true);
    this.showTouchOverlay();

    for (let i = 0; i < this.menuItems.length; i++) {
      if (i < this.skillList.length) {
        const skill = this.skillList[i];
        this.menuItems[i].setText(`${skill.name} (${skill.mpCost}MP)`);
        this.menuItems[i].setVisible(true);
      } else {
        this.menuItems[i].setVisible(false);
      }
    }
    this.updateMenuSelection();
  }

  private showItemMenu(): void {
    this.availableItems = this.availableItems.filter((item) => item.quantity > 0);
    if (this.availableItems.length === 0) {
      this.addLog('没有可用的道具');
      return;
    }

    this.menuState = 'item';
    this.selectedMenuIndex = 0;
    this.menuContainer.setVisible(true);
    this.showTouchOverlay();

    for (let i = 0; i < this.menuItems.length; i++) {
      if (i < this.availableItems.length) {
        const item = this.availableItems[i];
        this.menuItems[i].setText(`${item.name} x${item.quantity}`);
        this.menuItems[i].setVisible(true);
      } else {
        this.menuItems[i].setVisible(false);
      }
    }
    this.updateMenuSelection();
  }

  private selectSkill(skill: SkillData): void {
    if (skill.isUltimate) {
      this.pendingAction = { type: 'ultimate' };
    } else {
      this.pendingAction = { type: 'skill', skillId: skill.id };
    }

    if (skill.targetType === 'self') {
      this.executePlayerAction(this.battleSystem.getPlayer().id);
    } else if (skill.targetType === 'all') {
      const enemies = this.battleSystem.getAliveEnemies();
      if (enemies.length > 0) {
        this.executePlayerAction(enemies[0].id);
      }
    } else {
      this.showTargetSelection();
    }
  }

  private showTargetSelection(): void {
    this.hideTargetSelection();
    this.hideMenu();
    this.menuState = 'target';
    this.selectedTargetIndex = 0;
    this.showTouchOverlay();
    const aliveEnemies = this.battleSystem.getAliveEnemies();

    for (const enemy of aliveEnemies) {
      const display = this.entityDisplays.get(enemy.id);
      if (display) {
        const arrow = this.add.triangle(
          display.container.x - 40,
          display.container.y - 16,
          0, 0,
          8, 4,
          0, 8,
          0xffff00
        );
        arrow.setVisible(false);
        this.targetArrows.push(arrow);
      }
    }
    this.updateTargetSelection();
  }

  private hideTargetSelection(): void {
    for (const arrow of this.targetArrows) {
      arrow.destroy();
    }
    this.targetArrows = [];
    // 复位目标高亮描边，避免选择结束后残留
    for (const display of this.entityDisplays.values()) {
      display.backplate.setStrokeStyle(1, 0x4a4a6a, 0.5);
    }
  }

  private updateTargetSelection(): void {
    const aliveEnemies = this.battleSystem.getAliveEnemies();
    for (let i = 0; i < this.targetArrows.length; i++) {
      this.targetArrows[i].setVisible(i === this.selectedTargetIndex);
    }
    // Highlight selected enemy backplate
    for (let i = 0; i < aliveEnemies.length; i++) {
      const display = this.entityDisplays.get(aliveEnemies[i].id);
      if (display) {
        const isSelected = i === this.selectedTargetIndex;
        display.backplate.setStrokeStyle(isSelected ? 2 : 1, isSelected ? 0xffdd00 : 0x4a4a6a, isSelected ? 0.8 : 0.5);
      }
    }
  }

  /** Mouse/touch shortcut: clicking an enemy card while choosing a target confirms it. */
  private onEntityClicked(entityId: string): void {
    if (this.menuState !== 'target') return;
    const aliveEnemies = this.battleSystem.getAliveEnemies();
    const index = aliveEnemies.findIndex((enemy) => enemy.id === entityId);
    if (index < 0) return;
    this.selectedTargetIndex = index;
    this.updateTargetSelection();
    this.targetConfirm(aliveEnemies);
  }

  private executePlayerAction(targetId: string): void {
    this.hideTargetSelection();
    this.hideMenu();
    this.menuState = 'executing';
    this.isProcessing = true;

    const pending = this.pendingAction;
    let action: BattleAction;
    switch (pending?.type) {
      case 'skill':
        action = pending.skillId
          ? { type: 'skill', skillId: pending.skillId, targetId }
          : { type: 'attack', targetId };
        break;
      case 'ultimate':
        action = { type: 'ultimate', targetId };
        break;
      case 'item':
        action = pending.itemId
          ? { type: 'item', itemId: pending.itemId, targetId }
          : { type: 'attack', targetId };
        break;
      case 'attack':
      default:
        action = { type: 'attack', targetId };
        break;
    }

    this.time.delayedCall(300 * this.battleSpeedFactor, () => {
      this.battleSystem.executeAction(this.battleSystem.getPlayer().id, action);
      this.pendingAction = undefined;
      this.isProcessing = false;
      // 该动作可能已结束战斗（menuState 被 handleBattleEnd 置为 ended），此时保持 ended
      if (this.menuState === 'executing') this.menuState = 'hidden';
    });
  }

  private handleBattleEnd(result: BattleResult, rewards?: { exp: number; drops: { itemId: string; quantity: number }[] }): void {
    this.menuState = 'ended';

    if (result === 'victory') {
      this.addLog(`战斗胜利！获得 ${rewards?.exp ?? 0} 经验`);
      if (rewards && rewards.drops.length > 0) {
        for (const drop of rewards.drops) {
          this.addLog(`获得 ${this.getItemName(drop.itemId)} x${drop.quantity}`);
        }
      }
    } else if (result === 'defeat') {
      this.addLog('战斗失败……');
    }

    const group = battleGroupsData.find((g) => g.id === this.currentBattleGroupId);
    const isStoryBattle = (group as { type?: string })?.type === 'story';
    const returnMapId = (group as { returnMapId?: string })?.returnMapId;

    this.time.delayedCall(1500, () => {
      if (result === 'defeat' && !isStoryBattle) {
        this.scene.start('GameOverScene', { returnScene: this.returnScene });
      } else {
        this.cameras.main.fadeOut(500, 0, 0, 0);
        this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
          this.scene.start(this.returnScene, {
            mapId: returnMapId,
            battleResult: {
              battleGroupId: group?.id ?? '',
              // 如实传递结果（含 fled），由返回场景自行解释
              result,
              rewards,
              playerHp: this.battleSystem.getPlayer()?.hp,
              playerMp: this.battleSystem.getPlayer()?.mp,
              itemsUsed: Object.entries(this.itemsUsed).map(([itemId, quantity]) => ({
                itemId,
                quantity,
              })),
            },
          });
        });
      }
    });
  }

  /**
   * 回合指示箭头只在 pending 实体变化时重建。
   * 注意：Phaser 3 的 TweenManager 不会随 GameObject.destroy 自动移除其
   * tween（repeat: -1 的浮动动画会存活到场景关闭），因此销毁前必须显式
   * killTweensOf，且绝不能像旧实现那样每帧销毁重建。
   */
  private updateTurnIndicator(): void {
    const readyId = this.battleSystem.getPendingTurnEntityId();
    if (readyId === this.currentTurnIndicatorId) return;
    this.currentTurnIndicatorId = readyId;

    this.clearTurnArrow();

    if (!readyId) return;

    const entity = this.battleSystem.getEntity(readyId);
    if (!entity || !entity.isAlive) return;

    const display = this.entityDisplays.get(readyId);
    if (!display) return;

    const arrow = this.add.triangle(
      display.container.x,
      display.container.y - 84,
      0, 0,
      6, 8,
      -6, 8,
      0xffff00
    );
    arrow.setOrigin(0.5);
    arrow.setDepth(12);

    // Float animation
    this.tweens.add({
      targets: arrow,
      y: display.container.y - 45,
      duration: 600,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });

    this.turnArrow = arrow;
  }

  private clearTurnArrow(): void {
    if (!this.turnArrow) return;
    this.tweens.killTweensOf(this.turnArrow);
    this.turnArrow.destroy();
    this.turnArrow = undefined;
  }

  private updateATBBars(): void {
    for (const [entityId, display] of this.entityDisplays) {
      const entity = this.battleSystem.getEntity(entityId);
      if (!entity) continue;
      const ratio = Math.min(1, entity.atbGauge / ATB_GAUGE_MAX);
      const barWidth = display.backplate.width - 18;
      this.updateRoundedBar(display.atbBar, 0, 33, barWidth * ratio, 5, 0xffff00);
    }
  }

  private updateEntityDisplay(entityId: string): void {
    const entity = this.battleSystem.getEntity(entityId);
    const display = this.entityDisplays.get(entityId);
    if (!entity || !display) return;

    const hpRatio = entity.hp / entity.maxHp;
    const hpColor = hpRatio > 0.5 ? 0x44aa44 : hpRatio > 0.25 ? 0xaaaa44 : 0xaa4444;
    const barWidth = display.backplate.width - 18;
    this.updateRoundedBar(display.hpBar, 0, 8, barWidth * hpRatio, 10, hpColor);
    display.hpText.setText(`${entity.hp}/${entity.maxHp}`);

    const mpRatio = entity.mp / entity.maxMp;
    this.updateRoundedBar(display.mpBar, 0, 22, barWidth * mpRatio, 6, 0x4488cc);

    this.updateRoundedBar(
      display.atbBar,
      0,
      33,
      barWidth * Math.min(1, entity.atbGauge / ATB_GAUGE_MAX),
      5,
      0xffff00
    );
  }

  private updateSwordIntentDisplay(value: number): void {
    const ratio = value / 100;
    this.swordIntentBar.width = 94 * ratio;
    this.swordIntentBar.fillColor = value >= 100 ? 0xff6600 : 0xffaa00;
    this.swordIntentText.setText(`${value}/100`);

    if (value >= 100) {
      if (!this.swordIntentGlow) {
        this.swordIntentGlow = this.add.graphics();
        this.swordIntentGlow.setDepth(9);
        this.swordIntentGlow.setPosition(72, 322);
      }
      this.swordIntentGlow.clear();
      const pulse = 0.5 + Math.sin(this.time.now / 200) * 0.3;
      this.swordIntentGlow.lineStyle(2, 0xff6600, pulse);
      this.swordIntentGlow.strokeRoundedRect(-51, -8, 102, 20, 3);
    } else if (this.swordIntentGlow) {
      this.swordIntentGlow.clear();
    }
  }

  private updateBuffDisplay(entityId: string): void {
    const entity = this.battleSystem.getEntity(entityId);
    const display = this.entityDisplays.get(entityId);
    if (!entity || !display) return;

    for (const icon of display.buffIcons) {
      icon.destroy();
    }
    display.buffIcons = [];

    if (entity.buffs.length === 0) return;

    // 每行显示「中文名 + 剩余回合数」，空间不够时换行，最多两行。
    // 文本挂在 container 内（相对坐标），随实体一起震动/淡出；卡片底部预留了
    // ATB 条下方的位置，不会与名字/血条重叠。
    const maxTextWidth = display.backplate.width - 8;
    const tokens = entity.buffs.map((buff) => `${this.getBuffName(buff.type)}${Math.max(0, buff.duration)}`);
    const lines: string[] = [];
    let current = '';
    for (const token of tokens) {
      const candidate = current ? `${current} ${token}` : token;
      // 7px 字号：中文约 7px/字、数字约 4px/字，按 7px 保守估算换行宽度。
      if (current && candidate.length * 7 > maxTextWidth) {
        lines.push(current);
        current = token;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);

    const hasDebuff = entity.buffs.some((buff) => this.isDebuff(buff.type));
    const color = hasDebuff ? '#ff9a9a' : '#ffe066';
    lines.slice(0, 2).forEach((line, index) => {
      const icon = this.add.text(0, 42 + index * 9, line, uiTextStyle({
        fontSize: '7px',
        color,
        align: 'center',
      }));
      icon.setOrigin(0.5);
      display.container.add(icon);
      display.buffIcons.push(icon);
    });
  }

  private isDebuff(buffType: Buff['type']): boolean {
    return (
      buffType === 'atk_down' ||
      buffType === 'def_down' ||
      buffType === 'spd_down' ||
      buffType === 'poison' ||
      buffType === 'stun'
    );
  }

  private flashEntity(entityId: string, color: number): void {
    const display = this.entityDisplays.get(entityId);
    if (!display) return;

    // 色块精灵换填充色；贴图精灵改用 tint 闪烁（此前贴图敌人完全不会闪）。
    if (display.sprite instanceof Phaser.GameObjects.Rectangle) {
      const rect = display.sprite;
      const originalColor = rect.fillColor;
      rect.setFillStyle(color);
      this.time.delayedCall(150, () => {
        if (rect.active) rect.setFillStyle(originalColor);
      });
    } else {
      const image = display.sprite as Phaser.GameObjects.Image;
      image.setTint(color);
      this.time.delayedCall(150, () => {
        if (image.active) image.clearTint();
      });
    }

    // 卡片底色同步闪一下，保证贴图单位也能看到清晰的受击反馈。
    const backplate = display.backplate;
    backplate.setFillStyle(0xffffff, 0.32);
    this.time.delayedCall(120, () => {
      if (backplate.active) backplate.setFillStyle(0x1a1a2e, 0.78);
    });
  }

  private shakeEntity(entityId: string, amplitude = 3, duration = 50, repeat = 2): void {
    const display = this.entityDisplays.get(entityId);
    if (!display) return;

    const originalX = display.container.x;
    this.tweens.add({
      targets: display.container,
      x: originalX + amplitude,
      duration,
      yoyo: true,
      repeat,
      onComplete: () => {
        display.container.x = originalX;
      },
    });
  }

  private shakeCamera(duration = 100, intensity = 0.003): void {
    this.cameras.main.shake(duration, intensity);
  }

  /** 战斗飘字：伤害/治疗/暴击/增益共用，向上飘起并淡出。 */
  private spawnFloatingText(entityId: string, text: string, color: string, fontSize = 12): void {
    const display = this.entityDisplays.get(entityId);
    if (!display) return;

    const label = this.add.text(
      display.container.x + Phaser.Math.Between(-14, 14),
      display.container.y - 20,
      text,
      uiTextStyle({
        fontSize: `${fontSize}px`,
        color,
        fontStyle: 'bold',
        align: 'center',
      })
    );
    label.setOrigin(0.5);
    label.setDepth(20);
    label.setStroke('#1a0b0b', 3);

    this.tweens.add({
      targets: label,
      y: label.y - 26,
      duration: 820,
      ease: 'Power1',
    });
    this.tweens.add({
      targets: label,
      alpha: 0,
      delay: 380,
      duration: 440,
      ease: 'Power1',
      onComplete: () => label.destroy(),
    });
  }

  /** 合击横幅：金色标题 + 参战者名单，短暂放大停留后淡出。 */
  private showComboBanner(name: string, actorNames: string[], isCritical = false): void {
    // 居中于己方卡片（14..208）与敌方卡片（392 起）之间的空档，避免压住单位名字。
    const cx = 300;
    const cy = 126;
    const title = this.add.text(cx, cy, `合击 · ${name}`, uiTextStyle({
      fontSize: '22px',
      color: '#ffd700',
      fontStyle: 'bold',
      align: 'center',
    }));
    title.setOrigin(0.5);
    title.setDepth(30);
    title.setStroke('#3a1d00', 4);
    title.setScale(0.6);
    title.setAlpha(0);

    const sub = this.add.text(
      cx,
      cy + 23,
      `${actorNames.join(' × ')} 连携合击${isCritical ? ' · 暴击！' : ''}`,
      uiTextStyle({ fontSize: '10px', color: '#fff1b8', align: 'center' })
    );
    sub.setOrigin(0.5);
    sub.setDepth(30);
    sub.setStroke('#000000', 3);
    sub.setAlpha(0);

    this.tweens.add({
      targets: title,
      scale: 1,
      alpha: 1,
      duration: 180,
      ease: 'Back.easeOut',
    });
    this.tweens.add({
      targets: sub,
      alpha: 1,
      duration: 160,
      delay: 80,
    });
    this.time.delayedCall(950, () => {
      if (!title.active || !sub.active) return;
      this.tweens.add({
        targets: [title, sub],
        alpha: 0,
        y: '-=12',
        duration: 280,
        onComplete: () => {
          title.destroy();
          sub.destroy();
        },
      });
    });
  }

  private spawnParticles(entityId: string, color: number, count = 8, lifespan = 400): void {
    const display = this.entityDisplays.get(entityId);
    if (!display) return;

    const cx = display.container.x;
    const cy = display.container.y;

    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
      const speed = 20 + Math.random() * 40;
      const px = cx + Math.cos(angle) * 8;
      const py = cy + Math.sin(angle) * 8;

      const p = this.add.rectangle(px, py, 2, 2, color);
      p.setDepth(10);
      this.tweens.add({
        targets: p,
        x: px + Math.cos(angle) * speed,
        y: py + Math.sin(angle) * speed,
        alpha: 0,
        scale: 0.5,
        duration: lifespan,
        ease: 'Power2',
        onComplete: () => p.destroy(),
      });
    }
  }

  private fadeOutEntity(entityId: string): void {
    const display = this.entityDisplays.get(entityId);
    if (!display) return;

    this.tweens.add({
      targets: display.container,
      alpha: 0,
      duration: 500,
    });
  }

  private addLog(message: string, color = '#cccccc'): void {
    // create 在战斗组缺失时提前返回，此时日志行尚未创建
    if (this.logLines.length === 0) return;
    this.logEntries.push({ text: message, color });
    if (this.logEntries.length > MAX_LOG_LINES) {
      this.logEntries.shift();
    }
    this.renderLogLines();
  }

  /** 将 logEntries 渲染到各日志行；仅最新一条做淡入，避免 tween 叠加 */
  private renderLogLines(): void {
    for (let i = 0; i < this.logLines.length; i++) {
      const line = this.logLines[i];
      const entry = this.logEntries[i];
      this.tweens.killTweensOf(line);
      line.setAlpha(1);
      if (!entry) {
        line.setText('');
        continue;
      }
      line.setText(entry.text).setColor(entry.color);
    }

    const newest = this.logLines[this.logEntries.length - 1];
    if (newest) {
      newest.setAlpha(0);
      this.tweens.add({
        targets: newest,
        alpha: 1,
        duration: 200,
        ease: 'Power1',
      });
    }
  }

  private getBackgroundKey(battleGroupId: string): string {
    const bgMap: Record<string, string> = {
      demo_forest: 'bg_battle_forest',
      demo_cave: 'bg_battle_cave',
      demo_volcano: 'bg_battle_cave',
      demo_river: 'bg_battle_forest',
      demo_mixed: 'bg_battle_forest',
      ch1_woods: 'bg_battle_forest',
      ch1_deep_woods: 'bg_battle_forest',
      ch1_corruption: 'bg_battle_cave',
      side_brother_ambush: 'bg_battle_forest',
      ch3_tomb_guardian: 'bg_battle_cave',
      ch3_boss_yunshen: 'bg_battle_hall',
    };
    return bgMap[battleGroupId] ?? 'bg_battle_forest';
  }

  private getEnemySpriteKey(enemyId: string): string | null {
    // Each enemy maps to its own sprite key; missing sprites fall back to colored rectangle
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
    return spriteMap[enemyId] ?? null;
  }

  private getElementColor(element: FiveElement): string {
    const colors: Record<FiveElement, string> = {
      metal: '#cccccc',
      wood: '#44cc44',
      earth: '#cc8844',
      water: '#4444cc',
      fire: '#cc4444',
    };
    return colors[element];
  }

  private getItemName(itemId: string): string {
    const item = itemsData.find((i) => i.id === itemId);
    return item?.name ?? itemId;
  }

  private getBuffName(buffType: Buff['type']): string {
    const names: Record<Buff['type'], string> = {
      atk_up: '攻击↑',
      atk_down: '攻击↓',
      def_up: '防御↑',
      def_down: '防御↓',
      spd_up: '速度↑',
      spd_down: '速度↓',
      regen: '再生',
      poison: '中毒',
      stun: '眩晕',
    };
    return names[buffType] ?? buffType;
  }
}
