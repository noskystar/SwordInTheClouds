import { Scene } from 'phaser';
import { uiTextStyle } from '../ui/text-style';
import { GAME_WIDTH, GAME_HEIGHT } from '../constants';
import { setupLogicalCamera } from '../utils/camera';

interface GameOverData {
  returnScene?: string;
}

export class GameOverScene extends Scene {
  private returnScene = 'OverworldScene';
  private transitionStarted = false;

  constructor() {
    super({ key: 'GameOverScene' });
  }

  create(data?: GameOverData): void {
    setupLogicalCamera(this);
    this.returnScene = this.sanitizeReturnScene(data?.returnScene);
    this.transitionStarted = false;
    this.cameras.main.setBackgroundColor('#1a0505');

    const titleText = this.add.text(
      GAME_WIDTH / 2,
      GAME_HEIGHT / 2 - 20,
      '陨落',
      uiTextStyle({
        fontSize: '20px',
        color: '#cc4444',
      })
    );
    titleText.setOrigin(0.5);

    const subtitleText = this.add.text(
      GAME_WIDTH / 2,
      GAME_HEIGHT / 2 + 10,
      '按 R 重试  按 T 返回标题',
      uiTextStyle({
        fontSize: '7px',
        color: '#aaaaaa',
      })
    );
    subtitleText.setOrigin(0.5);

    this.input.keyboard?.once('keydown-R', () => this.leaveTo(this.returnScene));
    this.input.keyboard?.once('keydown-T', () => this.leaveTo('TitleScene'));
  }

  /**
   * Guard against bad/missing init data and against typos in the caller:
   * only accept a scene key that actually exists in the Scene Manager.
   */
  private sanitizeReturnScene(returnScene?: string): string {
    if (typeof returnScene === 'string' && returnScene.length > 0 && this.scene.get(returnScene)) {
      return returnScene;
    }
    if (returnScene !== undefined) {
      console.warn(`[GameOverScene] Unknown returnScene "${String(returnScene)}", falling back to OverworldScene.`);
    }
    return 'OverworldScene';
  }

  private leaveTo(sceneKey: string): void {
    // R and T are both registered; ignore any second key during the fade.
    if (this.transitionStarted) return;
    this.transitionStarted = true;

    this.cameras.main.fadeOut(300, 0, 0, 0);
    this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
      this.scene.start(sceneKey);
    });
  }
}
