import { Scene } from 'phaser';
import { SaveSystem } from '../systems/save-system';
import { SettingsSystem } from '../systems/settings-system';
import { AudioSystem } from '../systems/audio-system';
import { SettingsPanel } from '../ui/settings-panel';
import { uiTextStyle } from '../ui/text-style';
import { GAME_WIDTH, GAME_HEIGHT } from '../constants';
import type { GameSaveData } from '../types/save';
import { setupLogicalCamera } from '../utils/camera';

interface MenuItem {
  label: string;
  action: () => void;
  enabled: boolean;
}

export class TitleScene extends Scene {
  private menuItems: Phaser.GameObjects.Text[] = [];
  private menuData: MenuItem[] = [];
  private selectedIndex = 0;
  private menuContainer!: Phaser.GameObjects.Container;
  private settingsPanel?: SettingsPanel;
  private settingsSystem!: SettingsSystem;
  private saveSystem!: SaveSystem;
  private audioSystem?: AudioSystem;

  constructor() {
    super({ key: 'TitleScene' });
  }

  create(): void {
    setupLogicalCamera(this);
    this.cameras.main.fadeIn(500, 0, 0, 0);

    this.settingsSystem = new SettingsSystem();
    this.saveSystem = new SaveSystem();
    this.audioSystem = new AudioSystem(this, this.settingsSystem);
    this.audioSystem.playBGM('bgm_title');
    this.events.once('shutdown', () => this.audioSystem?.destroy());

    // Scene instances persist across restarts: clear state from a previous
    // visit so we never touch Text objects destroyed on scene shutdown.
    this.menuItems = [];
    this.menuData = [];
    this.selectedIndex = 0;

    // Title background with fallback
    const hasBgTexture = this.textures.exists('bg_title');
    if (hasBgTexture) {
      const bg = this.add.image(
        GAME_WIDTH / 2,
        GAME_HEIGHT / 2,
        'bg_title'
      );
      bg.setDisplaySize(GAME_WIDTH, GAME_HEIGHT);
      bg.setOrigin(0.5);
      bg.setDepth(0);
    } else {
      // Procedural fallback: dark gradient with subtle grid
      const gfx = this.add.graphics();
      gfx.fillGradientStyle(0x0a0a1a, 0x0a0a1a, 0x1a1a3e, 0x1a1a3e, 1);
      gfx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

      // Subtle grid lines
      gfx.lineStyle(1, 0x2a2a4a, 0.15);
      for (let x = 0; x < GAME_WIDTH; x += 20) {
        gfx.moveTo(x, 0);
        gfx.lineTo(x, GAME_HEIGHT);
      }
      for (let y = 0; y < GAME_HEIGHT; y += 20) {
        gfx.moveTo(0, y);
        gfx.lineTo(GAME_WIDTH, y);
      }
      gfx.strokePath();
      gfx.setDepth(0);

      console.warn('[TitleScene] bg_title texture missing, using procedural fallback');
    }

    // Dark ink-wash panel so the title and menu stay readable over the bright painting.
    const panel = this.add.rectangle(
      GAME_WIDTH / 2,
      GAME_HEIGHT / 2 + 6,
      430,
      244,
      0x070c18,
      0.72
    );
    panel.setStrokeStyle(1, 0xc9a45c, 0.55);

    // Title
    const titleText = this.add.text(
      GAME_WIDTH / 2,
      GAME_HEIGHT / 2 - 70,
      '云深不知剑',
      uiTextStyle({
        fontSize: '32px',
        color: '#f7e6bd',
        fontStyle: 'bold',
        padding: { y: 3 },
        stroke: '#1b1207',
        strokeThickness: 3,
      })
    );
    titleText.setOrigin(0.5);

    // Tagline
    const subtitleText = this.add.text(
      GAME_WIDTH / 2,
      GAME_HEIGHT / 2 - 42,
      '我转生成了剑宗小师妹，但全门派都是反派？',
      uiTextStyle({
        fontSize: '10px',
        color: '#d8c6a0',
        padding: { y: 2 },
      })
    );
    subtitleText.setOrigin(0.5);

    const controlHint = this.add.text(
      GAME_WIDTH / 2,
      GAME_HEIGHT / 2 - 23,
      '—— 方向键 / WASD 选择 · Enter 确认 ——',
      uiTextStyle({
        fontSize: '9px',
        color: '#93a5bd',
        padding: { y: 1 },
      })
    );
    controlHint.setOrigin(0.5);

    const footer = this.add.text(
      GAME_WIDTH / 2,
      GAME_HEIGHT - 16,
      '第一章 · 暗流涌动 · 终章抉择',
      uiTextStyle({
        fontSize: '8px',
        color: '#c7b58d',
      })
    );
    footer.setOrigin(0.5);

    this.createMenu();
    this.createSettingsPanel();

    // The keyboard plugin can be absent (e.g. input disabled); mouse/touch
    // menu interaction keeps working in that case.
    const keyboard = this.input.keyboard;
    if (keyboard) {
      keyboard.on('keydown-UP', () => this.moveSelection(-1));
      keyboard.on('keydown-DOWN', () => this.moveSelection(1));
      keyboard.on('keydown-W', () => this.moveSelection(-1));
      keyboard.on('keydown-S', () => this.moveSelection(1));
      keyboard.on('keydown-ENTER', () => this.confirmSelection());
    }
  }

  private createMenu(): void {
    this.menuContainer = this.add.container(0, 0);

    const hasSave = this.saveSystem.hasSave();
    let ngPlusUnlocked = false;
    try {
      ngPlusUnlocked = !!localStorage.getItem('sitc_ng_plus_unlocked');
    } catch {
      ngPlusUnlocked = false;
    }

    const items: MenuItem[] = [
      {
        label: '开始游戏',
        action: () => this.startNewGame(),
        enabled: true,
      },
      {
        label: hasSave ? '继续游戏' : '继续游戏（无存档）',
        action: () => this.continueGame(),
        enabled: hasSave,
      },
      {
        label: '设置',
        action: () => this.openSettings(),
        enabled: true,
      },
    ];
    if (ngPlusUnlocked) {
      items.splice(2, 0, {
        label: '新游戏+（继承成长）',
        action: () => this.startNewGamePlus(),
        enabled: true,
      });
    }
    this.menuData = items;

    const startY = GAME_HEIGHT / 2 + 10;
    const gap = 28;

    for (let i = 0; i < this.menuData.length; i++) {
      const item = this.menuData[i];
      const text = this.add.text(
        GAME_WIDTH / 2,
        startY + i * gap,
        item.label,
        uiTextStyle({
          fontSize: '15px',
          color: item.enabled ? '#e6edf5' : '#627189',
          backgroundColor: '#00000000',
          padding: { x: 14, y: 4 },
        })
      );
      text.setOrigin(0.5);

      if (item.enabled) {
        text.setInteractive({ useHandCursor: true });
        text.on('pointerover', () => {
          this.selectedIndex = i;
          this.updateMenuHighlight();
        });
        text.on('pointerdown', () => {
          this.audioSystem?.playSFX('ui_click');
          this.selectedIndex = i;
          this.updateMenuHighlight();
          item.action();
        });
      }

      this.menuItems.push(text);
      this.menuContainer.add(text);
    }

    this.updateMenuHighlight();
  }

  private updateMenuHighlight(): void {
    for (let i = 0; i < this.menuItems.length; i++) {
      const text = this.menuItems[i];
      if (i === this.selectedIndex) {
        text.setColor('#ffe08a');
        text.setBackgroundColor('#213a5a');
      } else {
        const enabled = this.menuData[i]?.enabled ?? false;
        text.setColor(enabled ? '#d6deea' : '#627189');
        text.setBackgroundColor('#00000000');
      }
    }
  }

  private moveSelection(dir: number): void {
    const count = this.menuData.length;
    if (count === 0) return;

    // Skip disabled entries generically (works for any menu layout).
    let next = this.selectedIndex;
    for (let step = 0; step < count; step++) {
      next += dir;
      if (next < 0 || next >= count) break; // clamp at edges, no wrap-around
      if (this.menuData[next].enabled) {
        this.selectedIndex = next;
        this.updateMenuHighlight();
        return;
      }
    }
  }

  private confirmSelection(): void {
    if (this.settingsPanel?.isOpen()) return;

    const item = this.menuData[this.selectedIndex];
    if (!item?.enabled) return;

    this.audioSystem?.playSFX('ui_confirm');
    item.action();
  }

  private startNewGame(): void {
    // OverworldScene unconditionally restores story state from any existing
    // save, so a real "new game" must clear the old save first.
    if (this.saveSystem.hasSave()) {
      this.saveSystem.delete();
    }
    this.scene.start('OverworldScene', {});
  }

  private continueGame(): void {
    const saveData = this.saveSystem.load();
    const position = saveData?.player?.position;
    if (
      !saveData ||
      !position ||
      !Number.isFinite(position.x) ||
      !Number.isFinite(position.y)
    ) {
      console.warn('[TitleScene] Save data missing or corrupt; cannot continue.');
      return;
    }

    this.scene.start('OverworldScene', {
      playerX: position.x,
      playerY: position.y,
    });
  }

  /**
   * NG+：保留上一周目的等级、属性、功法与行囊，重置任务/剧情旗标重新开始；
   * 已解锁成就保留，可继承部分探索进度。
   */
  private startNewGamePlus(): void {
    const existing = this.saveSystem.load();
    if (existing?.player?.stats && existing.player.position) {
      const snapshot = JSON.parse(JSON.stringify(existing)) as GameSaveData;
      let endingFrom = '';
      try {
        endingFrom = localStorage.getItem('sitc_ng_plus_unlocked') ?? '';
      } catch {
        endingFrom = '';
      }
      const ngSave: GameSaveData = {
        version: snapshot.version ?? '1.0',
        timestamp: Date.now(),
        player: {
          ...snapshot.player,
          stats: {
            ...snapshot.player.stats,
            hp: snapshot.player.stats.maxHp,
            mp: snapshot.player.stats.maxMp,
          },
          position: { scene: 'gate', x: 0, y: 0 },
        },
        inventory: snapshot.inventory ?? { slots: [], equipped: {} },
        quests: { active: [], completed: [] },
        world: { unlockedAreas: ['gate', 'main_hall'], currentTime: 360, currentPhase: 'dawn' },
        story: {
          flags: { ng_plus: true, ng_plus_from_ending: endingFrom },
          choices: [],
          charactersHelped: [],
          itemsCollected: [],
          morality: 0,
          swordHeart: 50,
          affinity: {},
          affection: {},
          achievements: snapshot.story?.achievements ?? [],
        },
      };
      this.saveSystem.delete();
      this.saveSystem.save(ngSave);
    } else if (this.saveSystem.hasSave()) {
      // 没有可继承的存档时退化为普通新游戏
      this.saveSystem.delete();
    }
    this.scene.start('OverworldScene', {});
  }

  private openSettings(): void {
    this.settingsPanel?.open();
  }

  private createSettingsPanel(): void {
    this.settingsPanel = new SettingsPanel(this, this.settingsSystem);
  }
}
