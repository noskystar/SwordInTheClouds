import { Scene } from 'phaser';
import { SaveSystem } from '../systems/save-system';
import { SettingsSystem } from '../systems/settings-system';
import { SettingsPanel } from '../ui/settings-panel';
import { uiTextStyle } from '../ui/text-style';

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

  constructor() {
    super({ key: 'TitleScene' });
  }

  create(): void {
    this.cameras.main.fadeIn(500, 0, 0, 0);

    this.settingsSystem = new SettingsSystem();
    this.saveSystem = new SaveSystem();

    // Scene instances persist across restarts: clear state from a previous
    // visit so we never touch Text objects destroyed on scene shutdown.
    this.menuItems = [];
    this.menuData = [];
    this.selectedIndex = 0;

    // Title background with fallback
    const hasBgTexture = this.textures.exists('bg_title');
    if (hasBgTexture) {
      const bg = this.add.image(
        this.cameras.main.width / 2,
        this.cameras.main.height / 2,
        'bg_title'
      );
      bg.setDisplaySize(this.cameras.main.width, this.cameras.main.height);
      bg.setOrigin(0.5);
      bg.setDepth(0);
    } else {
      // Procedural fallback: dark gradient with subtle grid
      const gfx = this.add.graphics();
      gfx.fillGradientStyle(0x0a0a1a, 0x0a0a1a, 0x1a1a3e, 0x1a1a3e, 1);
      gfx.fillRect(0, 0, this.cameras.main.width, this.cameras.main.height);

      // Subtle grid lines
      gfx.lineStyle(1, 0x2a2a4a, 0.15);
      for (let x = 0; x < this.cameras.main.width; x += 20) {
        gfx.moveTo(x, 0);
        gfx.lineTo(x, this.cameras.main.height);
      }
      for (let y = 0; y < this.cameras.main.height; y += 20) {
        gfx.moveTo(0, y);
        gfx.lineTo(this.cameras.main.width, y);
      }
      gfx.strokePath();
      gfx.setDepth(0);

      console.warn('[TitleScene] bg_title texture missing, using procedural fallback');
    }

    // Title
    const titleText = this.add.text(
      this.cameras.main.width / 2,
      this.cameras.main.height / 2 - 30,
      '云深不知剑',
      uiTextStyle({
        fontSize: '28px',
        color: '#ffffff',
        padding: { y: 3 },
        stroke: '#000000',
        strokeThickness: 1,
      })
    );
    titleText.setOrigin(0.5);

    // Subtitle
    const subtitleText = this.add.text(
      this.cameras.main.width / 2,
      this.cameras.main.height / 2 - 8,
      '—— 按方向键选择，回车确认 ——',
      uiTextStyle({
        fontSize: '12px',
        color: '#888888',
        padding: { y: 2 },
      })
    );
    subtitleText.setOrigin(0.5);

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

    this.menuData = [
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

    const startY = this.cameras.main.height / 2 + 10;
    const gap = 20;

    for (let i = 0; i < this.menuData.length; i++) {
      const item = this.menuData[i];
      const text = this.add.text(
        this.cameras.main.width / 2,
        startY + i * gap,
        item.label,
        uiTextStyle({
          fontSize: '14px',
          color: item.enabled ? '#cccccc' : '#555555',
          backgroundColor: '#00000000',
          padding: { x: 6, y: 3 },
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
        text.setColor('#4a90d9');
        text.setBackgroundColor('#1a3a5a');
      } else {
        const enabled = this.menuData[i]?.enabled ?? false;
        text.setColor(enabled ? '#aaaaaa' : '#555555');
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

    item.action();
  }

  private startNewGame(): void {
    // OverworldScene unconditionally restores story state from any existing
    // save, so a real "new game" must clear the old save first.
    if (this.saveSystem.hasSave()) {
      this.saveSystem.delete();
    }
    this.scene.start('OverworldScene');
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

  private openSettings(): void {
    this.settingsPanel?.open();
  }

  private createSettingsPanel(): void {
    this.settingsPanel = new SettingsPanel(this, this.settingsSystem);
  }
}
