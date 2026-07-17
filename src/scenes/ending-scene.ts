import { Scene } from 'phaser';
import { ENDINGS } from '../systems/ending-system';
import type { EndingType } from '../types/ending';
import { uiTextStyle } from '../ui/text-style';

interface EndingSceneData {
  endingId: EndingType;
}

const ENDING_BG_COLORS: Record<EndingType, number> = {
  good: 0x1a3a5c,
  neutral: 0x2d4a3e,
  bad: 0x3c1a1a,
  hidden_true: 0x2a1a4a,
  hidden_ironic: 0x1a1a2e,
};

export class EndingScene extends Scene {
  private endingId!: EndingType;

  constructor() {
    super({ key: 'EndingScene' });
  }

  create(data?: EndingSceneData): void {
    this.endingId = this.sanitizeEndingId(data?.endingId);
    const ending = ENDINGS.find((e) => e.id === this.endingId);

    // Layout uses camera-relative coordinates; the game resolution was
    // doubled to 640x360 after this scene was first written for 320x180.
    const centerX = this.cameras.main.width / 2;
    const centerY = this.cameras.main.height / 2;

    this.cameras.main.setBackgroundColor(ENDING_BG_COLORS[this.endingId]);
    this.cameras.main.fadeIn(1000, 0, 0, 0);

    const title = this.add.text(centerX, centerY - 80, `结局：${ending?.name ?? '未知'}`, uiTextStyle({
      fontSize: '10px',
      color: '#ffffff',
      align: 'center',
    }));
    title.setOrigin(0.5);
    title.setAlpha(0);

    const desc = this.add.text(centerX, centerY, ending?.description ?? '', uiTextStyle({
      fontSize: '7px',
      color: '#cccccc',
      align: 'center',
      wordWrap: { width: this.cameras.main.width - 80 },
    }));
    desc.setOrigin(0.5);
    desc.setAlpha(0);

    const isHidden = ending?.condition.hidden ?? false;
    const typeLabel = this.add.text(centerX, centerY + 80, isHidden ? '【隐藏结局】' : '【普通结局】', uiTextStyle({
      fontSize: '6px',
      color: isHidden ? '#ffcc00' : '#888888',
    }));
    typeLabel.setOrigin(0.5);
    typeLabel.setAlpha(0);

    const prompt = this.add.text(centerX, centerY + 140, '按 SPACE 返回标题画面', uiTextStyle({
      fontSize: '6px',
      color: '#aaaaaa',
    }));
    prompt.setOrigin(0.5);
    prompt.setAlpha(0);

    this.tweens.add({ targets: title, alpha: 1, duration: 1500, delay: 500 });
    this.tweens.add({ targets: desc, alpha: 1, duration: 1500, delay: 1500 });
    this.tweens.add({ targets: typeLabel, alpha: 1, duration: 1000, delay: 2500 });
    this.tweens.add({ targets: prompt, alpha: 1, duration: 1000, delay: 3500 });

    // .once guards against repeated SPACE presses re-triggering the fade (ISSUE-019).
    this.input.keyboard?.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE).once('down', () => {
      this.cameras.main.fadeOut(500, 0, 0, 0);
      this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
        this.scene.start('TitleScene');
      });
    });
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
