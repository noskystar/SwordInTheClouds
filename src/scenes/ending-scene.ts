import { Scene } from 'phaser';
import { ENDINGS } from '../systems/ending-system';
import type { EndingType } from '../types/ending';
import { SettingsSystem } from '../systems/settings-system';
import { AudioSystem } from '../systems/audio-system';
import { uiTextStyle } from '../ui/text-style';
import { GAME_WIDTH, GAME_HEIGHT } from '../constants';
import { setupLogicalCamera } from '../utils/camera';

interface EndingSceneData {
  endingId: EndingType;
}

const ENDING_BG_COLORS: Record<EndingType, number> = {
  good: 0x142c48,
  neutral: 0x1b3a32,
  bad: 0x3a1414,
  hidden_true: 0x24173f,
  hidden_ironic: 0x111a2c,
};

const ENDING_TITLES: Record<EndingType, string> = {
  good: '剑心通明',
  neutral: '归隐山林',
  bad: '堕入魔道',
  hidden_true: '真相之剑',
  hidden_ironic: '云深不知处',
};

const ENDING_TAGLINES: Record<EndingType, string> = {
  good: '剑无正邪，唯心所向。你守住了心中的道。',
  neutral: '云海深处，再无你的消息；山野之间，多了一段传说。',
  bad: '当你握住那柄剑时，也握住了它背负的千年因果。',
  hidden_true: '千年的封印、前世的因缘，终在你手中写下新的结局。',
  hidden_ironic: '你走进了云深不知处，从此无人知晓你的剑指向何方。',
};

const ENDING_BADGES: Record<EndingType, string> = {
  good: '主线结局 · 剑心通明',
  neutral: '主线结局 · 归隐山林',
  bad: '主线结局 · 堕入魔道',
  hidden_true: '隐藏结局 · 真相之剑',
  hidden_ironic: '隐藏结局 · 云深不知处',
};

export class EndingScene extends Scene {
  private endingId!: EndingType;
  private audioSystem?: AudioSystem;

  constructor() {
    super({ key: 'EndingScene' });
  }

  create(data?: EndingSceneData): void {
    setupLogicalCamera(this);
    this.audioSystem = new AudioSystem(this, new SettingsSystem());
    this.audioSystem.playBGM('bgm_ending');
    this.events.once('shutdown', () => this.audioSystem?.destroy());
    this.endingId = this.sanitizeEndingId(data?.endingId);
    try {
      localStorage.setItem('sitc_ng_plus_unlocked', this.endingId);
    } catch {
      // 忽略隐私模式/存储不可用
    }
    const ending = ENDINGS.find((e) => e.id === this.endingId);
    const isHidden = ending?.condition.hidden ?? false;
    const width = GAME_WIDTH;
    const height = GAME_HEIGHT;

    this.cameras.main.setBackgroundColor(ENDING_BG_COLORS[this.endingId]);
    this.cameras.main.fadeIn(900, 0, 0, 0);

    // Atmospheric backdrop: the title painting, tinted with the ending colour.
    if (this.textures.exists('bg_title')) {
      const bg = this.add.image(width / 2, height / 2, 'bg_title');
      bg.setDisplaySize(width, height);
      bg.setTint(0x8f9cc0);
      bg.setAlpha(0.38);
    }
    const veil = this.add.rectangle(width / 2, height / 2, width, height, ENDING_BG_COLORS[this.endingId], 0.64);
    veil.setDepth(1);

    // Decorative panel in the middle of the screen.
    const panel = this.add.rectangle(width / 2, height / 2 + 6, 520, 250, 0x070c18, 0.82);
    panel.setStrokeStyle(1, 0xc9a45c, 0.75);
    panel.setDepth(2);

    const topOrnament = this.add.rectangle(width / 2, 104, 2, 18, 0xc9a45c, 0.9);
    topOrnament.setDepth(3);
    this.add.rectangle(width / 2 - 60, 113, 120, 1, 0xc9a45c, 0.65).setDepth(3);

    const badge = this.add.text(width / 2, 90, ENDING_BADGES[this.endingId], uiTextStyle({
      fontSize: '10px',
      color: isHidden ? '#ffd166' : '#a9c8e8',
      letterSpacing: 2,
    }));
    badge.setOrigin(0.5);
    badge.setDepth(4);
    badge.setAlpha(0);

    const title = this.add.text(width / 2, 132, `结局 · ${ENDING_TITLES[this.endingId]}`, uiTextStyle({
      fontSize: '26px',
      color: '#f7e6bd',
      fontStyle: 'bold',
      stroke: '#1b1207',
      strokeThickness: 3,
    }));
    title.setOrigin(0.5);
    title.setDepth(4);
    title.setAlpha(0);

    const tagline = this.add.text(width / 2, 174, ENDING_TAGLINES[this.endingId], uiTextStyle({
      fontSize: '11px',
      color: '#d8c6a0',
    }));
    tagline.setOrigin(0.5);
    tagline.setDepth(4);
    tagline.setAlpha(0);

    const divider = this.add.rectangle(width / 2, 194, 240, 1, 0xc9a45c, 0.45);
    divider.setDepth(4);
    divider.setAlpha(0);

    const desc = this.add.text(width / 2, 206, ending?.description ?? '', uiTextStyle({
      fontSize: '13px',
      color: '#eef2f8',
      align: 'center',
      wordWrap: { width: 450, useAdvancedWrap: true },
      lineSpacing: 5,
    }));
    desc.setOrigin(0.5, 0);
    desc.setDepth(4);
    desc.setAlpha(0);

    const gameTitle = this.add.text(width / 2, 304, '· 云深不知剑 ·', uiTextStyle({
      fontSize: '11px',
      color: '#9b8d72',
    }));
    gameTitle.setOrigin(0.5);
    gameTitle.setDepth(4);
    gameTitle.setAlpha(0);

    const prompt = this.add.text(width / 2, 328, '按 SPACE / 点击画面 返回标题', uiTextStyle({
      fontSize: '10px',
      color: '#c7d2e3',
    }));
    prompt.setOrigin(0.5);
    prompt.setDepth(4);
    prompt.setAlpha(0);

    this.tweens.add({ targets: title, alpha: 1, duration: 1100, delay: 350 });
    this.tweens.add({ targets: badge, alpha: 1, duration: 900, delay: 800 });
    this.tweens.add({ targets: tagline, alpha: 1, duration: 900, delay: 1100 });
    this.tweens.add({ targets: [divider, desc], alpha: 1, duration: 1000, delay: 1400 });
    this.tweens.add({ targets: [gameTitle, prompt], alpha: 1, duration: 900, delay: 2000 });
    this.tweens.add({
      targets: prompt,
      alpha: { from: 0.5, to: 1 },
      duration: 1100,
      delay: 3000,
      yoyo: true,
      repeat: -1,
    });

    // .once guards against repeated SPACE presses re-triggering the fade.
    let leaving = false;
    const leave = (): void => {
      if (leaving) return;
      leaving = true;
      this.audioSystem?.playSFX('ui_confirm');
      this.cameras.main.fadeOut(500, 0, 0, 0);
      this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
        this.scene.start('TitleScene');
      });
    };
    this.input.keyboard?.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE).once('down', leave);
    this.input.once('pointerdown', leave);
  }

  private sanitizeEndingId(endingId?: EndingType): EndingType {
    if (endingId !== undefined) {
      // ENDINGS is the source of truth; a valid id must exist there.
      if (ENDINGS.some((e) => e.id === endingId)) {
        return endingId;
      }
      console.warn(`[EndingScene] Unknown endingId "${String(endingId)}", falling back to "neutral".`);
    }
    return 'neutral';
  }
}
