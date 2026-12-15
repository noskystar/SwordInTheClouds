import { Scene } from 'phaser';
import { uiTextStyle } from '../ui/text-style';
import { RENDER_SCALE } from '../constants';

export interface NPCConfig {
  id: string;
  name: string;
  x: number;
  y: number;
  texture: string;
  dialogues?: string[];
  dialogueId?: string;
  color?: number;
}

export class NPC extends Phaser.GameObjects.Sprite {
  private config: NPCConfig;
  private isPlayerNearby = false;
  private interactionCallback?: (npc: NPC) => void;
  private interactPrompt?: Phaser.GameObjects.Text;

  constructor(scene: Scene, config: NPCConfig) {
    super(scene, config.x, config.y, config.texture);
    this.config = config;

    scene.add.existing(this);
    scene.physics.add.existing(this, true);

    // Pixel-perfect scaling: use integer or half-integer scale based on texture size
    const texture = this.scene.textures.get(config.texture);
    const frame = texture.get(config.texture);
    if (frame) {
      const srcH = frame.height;
      const targetH = 24; // unify with player sprite height
      const rawScale = targetH / srcH;
      // round to nearest 0.5 to keep pixels sharp
      const scale = Math.max(0.5, Math.round(rawScale * 2) / 2);
      this.setScale(scale);
    } else {
      // Fallback: keep native scale, avoid setDisplaySize which breaks pixel-perfect scaling
      this.setScale(1);
    }

    const body = this.body as Phaser.Physics.Arcade.StaticBody;
    body.setSize(12, 12);
    body.setOffset(2, 8);

    this.setupAnimations();
    this.createInteractPrompt();
  }

  private setupAnimations(): void {
    const anims = this.scene.anims;
    const animKey = `npc-${this.config.id}-idle`;

    if (!this.scene.textures.exists(this.config.texture)) {
      return;
    }

    if (!anims.exists(animKey)) {
      anims.create({
        key: animKey,
        frames: [{ key: this.config.texture, frame: 0 }],
        frameRate: 1,
        repeat: -1,
      });
    }

    this.play(animKey);
  }

  private createInteractPrompt(): void {
    const prompt = this.scene.add.text(this.x, this.y - 18, '按 E 对话', uiTextStyle({
      fontSize: '6px',
      resolution: RENDER_SCALE * 2,
      color: '#ffff00',
      backgroundColor: '#00000088',
      padding: { x: 2, y: 1 },
    }));
    prompt.setOrigin(0.5);
    prompt.setVisible(false);
    prompt.setName(`interact-prompt-${this.config.id}`);
    // Keep a direct reference: cheaper than a scene-wide name lookup and
    // immune to name collisions between NPCs sharing an id.
    this.interactPrompt = prompt;
  }

  setPlayerNearby(nearby: boolean): void {
    if (this.isPlayerNearby === nearby) return;
    this.isPlayerNearby = nearby;

    this.interactPrompt?.setVisible(nearby);
  }

  interact(): void {
    if (this.isPlayerNearby && this.interactionCallback) {
      this.interactionCallback(this);
    }
  }

  getNearby(): boolean {
    return this.isPlayerNearby;
  }

  onInteract(callback: (npc: NPC) => void): void {
    this.interactionCallback = callback;
  }

  getNPCId(): string {
    return this.config.id;
  }

  getNPCName(): string {
    return this.config.name;
  }

  destroy(fromScene?: boolean): void {
    if (this.interactPrompt) {
      this.interactPrompt.destroy();
      this.interactPrompt = undefined;
    }
    super.destroy(fromScene);
  }
}
