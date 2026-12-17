import { Scene } from 'phaser';
import type { DialogueNode, DialogueOption } from '../types/dialogue';
import { pinToScreen, uiTextStyle, UI_TEXT_RESOLUTION } from './text-style';
import { GAME_WIDTH, GAME_HEIGHT } from '../constants';
import { SettingsSystem } from '../systems/settings-system';

type SelectCallback = (optionIndex: number) => void;
type CloseCallback = () => void;

const PANEL_MARGIN_X = 20;
const PANEL_MARGIN_BOTTOM = 8;
const PANEL_MAX_WIDTH = 600;
const PANEL_MAX_HEIGHT = 220;
const PANEL_MIN_HEIGHT = 92;
const PANEL_PADDING = 12;
const PORTRAIT_SIZE = 48;
const PORTRAIT_GAP = 10;

const NAME_FONT_SIZE = 13;
const BODY_FONT_SIZE = 14;
const OPTION_FONT_SIZE = 13;
const HINT_FONT_SIZE = 10;
const BODY_LINE_SPACING = 4;
const OPTION_SLOT_HEIGHT = 26;

const SPEAKER_TO_PORTRAIT: Record<string, string> = {
  '主角': 'player_portrait',
  '云深子': 'npc_master_portrait',
  '萧寒': 'npc_xiaohan_portrait',
  '红绡': 'npc_hongxiao_portrait',
  '墨言': 'npc_moyan_portrait',
  '白芷': 'npc_baizhi_portrait',
  '雪团': 'npc_xuetuan_portrait',
  '守门弟子': 'npc_disciple_portrait',
  '行商': 'npc_town_merchant_portrait',
  '陈师妹': 'npc_junior_sister_portrait',
  '李师兄': 'npc_disciple_portrait',
  '镇民': 'npc_disciple_portrait',
};

interface DialogueLayout {
  panelX: number;
  panelY: number;
  panelW: number;
  panelH: number;
  bodyX: number;
  bodyY: number;
  bodyWidth: number;
  optionStartY: number;
  hintY: number;
  hasPortrait: boolean;
  portraitX: number;
  portraitY: number;
}

/**
 * Screen-space dialogue renderer.
 *
 * The overworld camera is zoomed 2x, so every element is laid out in normal
 * 640x360 screen coordinates and the root container is pinned with
 * pinToScreen(). This keeps the panel glued to the bottom of the viewport at
 * all times (including the very first dialogue, before the camera has settled)
 * and prevents the body text/panel from drifting off-screen.
 */
export class DialoguePanel {
  private scene: Scene;
  private container!: Phaser.GameObjects.Container;
  private bg!: Phaser.GameObjects.Rectangle;
  private accent!: Phaser.GameObjects.Rectangle;
  private nameText!: Phaser.GameObjects.Text;
  private bodyText!: Phaser.GameObjects.Text;
  private optionTexts: Phaser.GameObjects.Text[] = [];
  private cursor?: Phaser.GameObjects.Text;
  private continueHint!: Phaser.GameObjects.Text;
  private portrait!: Phaser.GameObjects.Image;
  private portraitFrame!: Phaser.GameObjects.Rectangle;
  private currentSpeaker = '';
  private measureText!: Phaser.GameObjects.Text;

  private fullText = '';
  private displayedChars = 0;
  private typingTimer?: Phaser.Time.TimerEvent;
  private isTyping = false;
  private options: DialogueOption[] = [];
  private selectedIndex = 0;

  // Manual key state tracking (Playwright-compatible)
  private eKeyWasDown = false;
  private spaceWasDown = false;
  private upWasDown = false;
  private downWasDown = false;

  private onSelect?: SelectCallback;
  private onClose?: CloseCallback;

  private upKey!: Phaser.Input.Keyboard.Key;
  private downKey!: Phaser.Input.Keyboard.Key;
  private confirmKey!: Phaser.Input.Keyboard.Key;
  private eKey!: Phaser.Input.Keyboard.Key;

  private layout: DialogueLayout = {
    panelX: 0,
    panelY: 0,
    panelW: 0,
    panelH: 0,
    bodyX: 0,
    bodyY: 0,
    bodyWidth: 0,
    optionStartY: 0,
    hintY: 0,
    hasPortrait: false,
    portraitX: 0,
    portraitY: 0,
  };

  constructor(scene: Scene) {
    this.scene = scene;
    this.createElements();
    this.setupInput();
    this.hide();
  }

  setCallbacks(onSelect: SelectCallback, onClose: CloseCallback): void {
    this.onSelect = onSelect;
    this.onClose = onClose;
  }

  showDialogue(node: DialogueNode, options: DialogueOption[]): void {
    this.clearOptions();
    this.fullText = node.text;
    this.displayedChars = 0;
    this.options = options;
    this.selectedIndex = 0;
    this.currentSpeaker = node.speaker;

    this.updatePortrait();
    this.computeAndApplyLayout(node.text, options);

    this.nameText.setText(node.speaker);
    this.bodyText.setText('');
    this.continueHint.setVisible(false);

    this.container.setVisible(true);
    this.container.setAlpha(1);

    this.typingTimer?.destroy();
    this.isTyping = true;
    const textSpeed = Math.max(0, Math.min(2, Math.round(new SettingsSystem().get('textSpeed'))));
    const charDelay = [55, 32, 18][textSpeed];
    this.typingTimer = this.scene.time.addEvent({
      delay: charDelay,
      callback: () => this.typeNextChar(),
      repeat: Math.max(0, this.fullText.length - 1),
    });
    // Empty text should not leave the panel in a typing state.
    if (this.fullText.length === 0) {
      this.finishTyping();
    }
  }

  private computeAndApplyLayout(text: string, options: DialogueOption[]): void {
    const width = GAME_WIDTH;
    const height = GAME_HEIGHT;

    const panelW = Math.min(PANEL_MAX_WIDTH, width - PANEL_MARGIN_X * 2);
    const panelX = Math.round((width - panelW) / 2);
    const hasPortrait = this.hasPortrait();
    const portraitOffset = hasPortrait ? PORTRAIT_SIZE + PORTRAIT_GAP : 0;
    const bodyWidth = panelW - PANEL_PADDING * 2 - portraitOffset;
    const optionAreaH =
      options.length > 0 ? options.length * OPTION_SLOT_HEIGHT + 4 : HINT_FONT_SIZE + 12;
    const maxTextH = PANEL_MAX_HEIGHT - PANEL_PADDING * 2 - NAME_FONT_SIZE - 4 - 8 - optionAreaH;

    let bestFont = BODY_FONT_SIZE;
    let textHeight = 0;
    for (let size = BODY_FONT_SIZE; size >= 8; size--) {
      this.measureText.setStyle(
        uiTextStyle({
          fontSize: size + 'px',
          resolution: UI_TEXT_RESOLUTION,
          color: '#eeeeee',
          fixedWidth: bodyWidth,
          wordWrap: { width: bodyWidth, useAdvancedWrap: true },
          lineSpacing: BODY_LINE_SPACING,
          padding: { x: 0, y: 0 },
        })
      );
      this.measureText.setText(text);
      const h = this.measureText.height;
      if (h <= maxTextH || size === 8) {
        bestFont = size;
        textHeight = h;
        break;
      }
    }

    this.bodyText.setStyle(
      uiTextStyle({
        fontSize: bestFont + 'px',
        resolution: UI_TEXT_RESOLUTION,
        color: '#eeeeee',
        fixedWidth: bodyWidth,
        wordWrap: { width: bodyWidth, useAdvancedWrap: true },
        lineSpacing: BODY_LINE_SPACING,
        padding: { x: 0, y: 0 },
      })
    );

    const nameH = NAME_FONT_SIZE + 4;
    const bodyStartOffset = PANEL_PADDING + nameH;
    const optionsStartOffset = bodyStartOffset + textHeight + 8;
    const requiredH = PANEL_PADDING + nameH + textHeight + 8 + optionAreaH + PANEL_PADDING;
    const panelH = Math.round(Math.min(PANEL_MAX_HEIGHT, Math.max(PANEL_MIN_HEIGHT, requiredH)));
    const panelY = height - panelH - PANEL_MARGIN_BOTTOM;

    // NOTE: do not crop high-resolution Text in Phaser. batchTexture treats the
    // crop rect as texture pixels and uses it directly as geometry width, so a
    // cropped Text at resolution N is drawn N× too large (and samples only 1/N
    // of the texture). The loop above shrinks down to 8px to fit instead; all
    // current dialogue fits without cropping.
    const bodyX = panelX + PANEL_PADDING + portraitOffset;
    const bodyY = panelY + bodyStartOffset;
    const optionStartY = Math.min(panelY + optionsStartOffset, panelY + panelH - PANEL_PADDING - optionAreaH + 4);
    const hintY = panelY + panelH - PANEL_PADDING - HINT_FONT_SIZE;

    this.layout = {
      panelX,
      panelY,
      panelW,
      panelH,
      bodyX,
      bodyY,
      bodyWidth,
      optionStartY,
      hintY,
      hasPortrait,
      portraitX: panelX + PANEL_PADDING + PORTRAIT_SIZE / 2,
      portraitY: panelY + PANEL_PADDING + nameH + Math.max(PORTRAIT_SIZE, textHeight) / 2,
    };

    this.pinRoot();
    this.bg.setPosition(panelX + panelW / 2, panelY + panelH / 2);
    this.bg.setSize(panelW, panelH);
    this.accent.setPosition(panelX + PANEL_PADDING, panelY + 3);
    this.accent.setSize(panelW - PANEL_PADDING * 2, 2);

    if (hasPortrait) {
      this.portraitFrame.setVisible(true);
      this.portraitFrame.setPosition(this.layout.portraitX, this.layout.portraitY);
      this.portrait.setVisible(true);
      this.portrait.setPosition(this.layout.portraitX, this.layout.portraitY);
    } else {
      this.portraitFrame.setVisible(false);
      this.portrait.setVisible(false);
    }

    this.nameText.setPosition(bodyX, panelY + PANEL_PADDING);
    this.bodyText.setPosition(bodyX, bodyY);
    this.continueHint.setPosition(panelX + panelW - PANEL_PADDING, hintY);
  }

  private pinRoot(): void {
    // Container children use plain screen coordinates; pinToScreen maps the
    // container origin (0,0) to screen (0,0) and counter-scales camera zoom.
    pinToScreen(this.scene, this.container, 0, 0);
  }

  /**
   * Re-apply the camera-zoom compensation. Story triggers can open a dialogue
   * inside OverworldScene.create() before setupCamera() switches the zoom to 2;
   * the scene calls this again as soon as the camera is configured.
   */
  repin(): void {
    this.pinRoot();
  }

  isVisible(): boolean {
    return this.container.visible;
  }

  destroy(): void {
    this.typingTimer?.destroy();
    this.measureText.destroy();
    this.container.destroy();
  }

  private createElements(): void {
    this.container = this.scene.add.container(0, 0);
    this.container.setName('dialogue-panel');
    this.container.setDepth(200);

    this.bg = this.scene.add.rectangle(320, 300, 600, 100, 0x0b1020, 0.95);
    this.bg.setStrokeStyle(2, 0xc9a45c, 0.9);
    this.bg.setOrigin(0.5);

    this.accent = this.scene.add.rectangle(32, 233, 576, 2, 0xc9a45c, 0.6);
    this.accent.setOrigin(0, 0);

    this.nameText = this.scene.add.text(32, 240, '', uiTextStyle({
      fontSize: NAME_FONT_SIZE + 'px',
      resolution: UI_TEXT_RESOLUTION,
      color: '#ffe08a',
      padding: { x: 0, y: 0 },
      fontStyle: 'bold',
    }));

    this.bodyText = this.scene.add.text(32, 260, '', uiTextStyle({
      fontSize: BODY_FONT_SIZE + 'px',
      resolution: UI_TEXT_RESOLUTION,
      color: '#eeeeee',
      wordWrap: { width: 560, useAdvancedWrap: true },
      lineSpacing: BODY_LINE_SPACING,
      padding: { x: 0, y: 0 },
    }));

    this.continueHint = this.scene.add.text(608, 340, '▶ E / 空格 继续', uiTextStyle({
      fontSize: HINT_FONT_SIZE + 'px',
      resolution: UI_TEXT_RESOLUTION,
      color: '#9aa7bd',
      padding: { y: 1 },
    }));
    this.continueHint.setOrigin(1, 0);
    this.continueHint.setVisible(false);

    this.portraitFrame = this.scene.add.rectangle(0, 0, PORTRAIT_SIZE + 4, PORTRAIT_SIZE + 4, 0x1a2338, 1);
    this.portraitFrame.setStrokeStyle(1, 0xc9a45c, 0.8);
    this.portraitFrame.setVisible(false);

    this.portrait = this.scene.add.image(0, 0, '__DEFAULT');
    this.portrait.setDisplaySize(PORTRAIT_SIZE, PORTRAIT_SIZE);
    this.portrait.setVisible(false);
    this.portrait.setName('dialogue-portrait');

    this.container.add([
      this.bg,
      this.accent,
      this.portraitFrame,
      this.portrait,
      this.nameText,
      this.bodyText,
      this.continueHint,
    ]);

    this.measureText = this.scene.add.text(0, 0, '', uiTextStyle({
      fontSize: BODY_FONT_SIZE + 'px',
      resolution: UI_TEXT_RESOLUTION,
      color: '#eeeeee',
      padding: { x: 0, y: 0 },
    }));
    this.measureText.setVisible(false);
  }

  private setupInput(): void {
    this.upKey = this.scene.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.UP);
    this.downKey = this.scene.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.DOWN);
    this.confirmKey = this.scene.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);
    this.eKey = this.scene.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.E);
  }

  handleInput(): void {
    if (!this.container.visible) return;

    const eKeyIsDown = this.eKey.isDown;
    const spaceIsDown = this.confirmKey.isDown;
    const upIsDown = this.upKey.isDown;
    const downIsDown = this.downKey.isDown;

    const eJustPressed = eKeyIsDown && !this.eKeyWasDown;
    const spaceJustPressed = spaceIsDown && !this.spaceWasDown;
    const upJustPressed = upIsDown && !this.upWasDown;
    const downJustPressed = downIsDown && !this.downWasDown;

    this.eKeyWasDown = eKeyIsDown;
    this.spaceWasDown = spaceIsDown;
    this.upWasDown = upIsDown;
    this.downWasDown = downIsDown;

    if (eJustPressed || spaceJustPressed) {
      if (this.isTyping) {
        this.skipTyping();
      } else if (this.options.length > 0) {
        this.onSelect?.(this.selectedIndex);
      } else {
        this.onClose?.();
      }
      return;
    }

    if (!this.isTyping && this.options.length > 0) {
      if (upJustPressed) {
        this.selectedIndex = (this.selectedIndex - 1 + this.options.length) % this.options.length;
        this.updateOptionHighlight();
      }
      if (downJustPressed) {
        this.selectedIndex = (this.selectedIndex + 1) % this.options.length;
        this.updateOptionHighlight();
      }
    }
  }

  handleInputTouch(): void {
    if (!this.container.visible) return;

    if (this.isTyping) {
      this.skipTyping();
      return;
    }

    if (this.options.length > 0) {
      this.onSelect?.(this.selectedIndex);
    } else {
      this.onClose?.();
    }
  }

  private typeNextChar(): void {
    this.displayedChars++;
    this.bodyText.setText(this.fullText.slice(0, this.displayedChars));

    if (this.displayedChars >= this.fullText.length) {
      this.finishTyping();
    }
  }

  private skipTyping(): void {
    this.typingTimer?.destroy();
    this.typingTimer = undefined;
    this.displayedChars = this.fullText.length;
    this.bodyText.setText(this.fullText);
    this.finishTyping();
  }

  private finishTyping(): void {
    this.isTyping = false;
    this.typingTimer = undefined;

    if (this.options.length > 0) {
      this.showOptions();
    } else {
      this.continueHint.setVisible(true);
    }
  }

  private showOptions(): void {
    const { bodyX: optionX, optionStartY, panelW, panelX } = this.layout;

    for (let i = 0; i < this.options.length; i++) {
      const opt = this.options[i];
      const y = optionStartY + i * OPTION_SLOT_HEIGHT;

      if (i === 0) {
        this.cursor = this.scene.add.text(optionX, y, '▶', uiTextStyle({
          fontSize: OPTION_FONT_SIZE + 'px',
          resolution: UI_TEXT_RESOLUTION,
          color: '#ffe08a',
          padding: { x: 0, y: 0 },
        }));
        this.container.add(this.cursor);
      }

      const textX = optionX + 16;
      const textWidth = panelX + panelW - PANEL_PADDING - textX;
      const text = this.scene.add.text(textX, y, opt.text, uiTextStyle({
        fontSize: OPTION_FONT_SIZE + 'px',
        resolution: UI_TEXT_RESOLUTION,
        color: i === 0 ? '#ffe08a' : '#cccccc',
        padding: { x: 0, y: 0 },
        fixedWidth: textWidth,
        wordWrap: { width: textWidth, useAdvancedWrap: true },
      }));
      // 选项位于经 pinToScreen() 固定在屏幕上的容器内（容器 scrollFactor=0、scale 随相机 zoom 反算）。
      // 子项若保持默认 scrollFactor=1，Phaser 的 hitTest 会按世界坐标反解，命中区整体偏移、鼠标/触摸都点不到；
      // 与容器一致设 scrollFactor(0) 后，命中区与屏幕上的视觉位置重合。
      text.setScrollFactor(0);
      text.setInteractive({ useHandCursor: true });
      text.on('pointerdown', () => {
        if (this.isTyping) return;
        this.selectedIndex = i;
        this.onSelect?.(i);
      });
      text.on('pointerover', () => {
        if (this.isTyping) return;
        this.selectedIndex = i;
        this.updateOptionHighlight();
      });

      this.optionTexts.push(text);
      this.container.add(text);
    }
  }

  private updateOptionHighlight(): void {
    if (this.cursor) {
      this.cursor.setY(this.layout.optionStartY + this.selectedIndex * OPTION_SLOT_HEIGHT);
    }
    for (let i = 0; i < this.optionTexts.length; i++) {
      this.optionTexts[i].setColor(i === this.selectedIndex ? '#ffe08a' : '#cccccc');
    }
  }

  private clearOptions(): void {
    for (const text of this.optionTexts) {
      text.destroy();
    }
    this.optionTexts = [];
    this.cursor?.destroy();
    this.cursor = undefined;
    this.continueHint.setVisible(false);
  }

  private hide(): void {
    this.container.setVisible(false);
  }

  private hasPortrait(): boolean {
    if (!this.currentSpeaker) return false;
    const key = SPEAKER_TO_PORTRAIT[this.currentSpeaker];
    return !!key && this.scene.textures.exists(key);
  }

  private updatePortrait(): void {
    const key = SPEAKER_TO_PORTRAIT[this.currentSpeaker];
    if (key && this.scene.textures.exists(key)) {
      this.portrait.setTexture(key);
      this.portrait.setDisplaySize(PORTRAIT_SIZE, PORTRAIT_SIZE);
      this.portrait.setVisible(true);
    } else {
      this.portrait.setVisible(false);
    }
  }
}
