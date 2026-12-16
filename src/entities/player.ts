import { Scene } from 'phaser';

export type Direction = 'up' | 'down' | 'left' | 'right' | 'up-left' | 'up-right' | 'down-left' | 'down-right';

export class Player extends Phaser.GameObjects.Sprite {
  private cursors?: Phaser.Types.Input.Keyboard.CursorKeys;
  private wasdKeys?: {
    W: Phaser.Input.Keyboard.Key;
    A: Phaser.Input.Keyboard.Key;
    S: Phaser.Input.Keyboard.Key;
    D: Phaser.Input.Keyboard.Key;
  };
  private speed = 80;
  private currentDirection: Direction = 'down';
  private isMoving = false;
  private virtualDirection = { x: 0, y: 0 };
  private bobPhase = 0;
  private lastBobOffset = 0;
  private hasIdleAnim = false;

  constructor(scene: Scene, x: number, y: number) {
    super(scene, x, y, 'player_sprite');
    scene.add.existing(this);
    scene.physics.add.existing(this);

    // High-resolution chibi art: keep the old 16x24-ish world footprint by
    // scaling to 24 world units tall. Arcade body sizes/offsets are declared in
    // source pixels and multiplied by sprite scale, so divide them by scale to
    // preserve the same 10x10 world hitbox as the old 16x24 sprite.
    const source = this.scene.textures.get('player_sprite').getSourceImage() as { width: number; height: number };
    const scale = 24 / source.height;
    this.setScale(scale);

    const body = this.body as Phaser.Physics.Arcade.Body;
    // Body width/height are world units in Arcade Physics; the dynamic body
    // offsets are specified in source pixels and multiplied by sprite scale, so
    // divide the desired world offsets (3px from left, 10px from top) by scale
    // to keep the same 10x10 hitbox as the old 16x24 sprite.
    // Arcade multiplies sourceWidth by sprite scale whenever the scale changes
    // (see Body.updateBounds); declare the source size in pre-scale pixels so
    // the world hitbox stays 10x10.
    body.setSize(10 / scale, 10 / scale);
    body.setOffset(3 / scale, 10 / scale);
    body.setCollideWorldBounds(true);
    // Position was computed when the Arcade body was created (before we set the
    // high-res sprite scale); refresh it so the first physics step starts from
    // the correct world hitbox.
    body.updateFromGameObject();

    this.setupInput();
    this.setupAnimations();
  }

  private setupInput(): void {
    // The keyboard plugin may be absent (e.g. touch-only devices); virtual
    // joystick input still works in that case.
    const keyboard = this.scene.input.keyboard;
    if (!keyboard) return;

    this.cursors = keyboard.createCursorKeys();
    this.wasdKeys = keyboard.addKeys({
      W: Phaser.Input.Keyboard.KeyCodes.W,
      A: Phaser.Input.Keyboard.KeyCodes.A,
      S: Phaser.Input.Keyboard.KeyCodes.S,
      D: Phaser.Input.Keyboard.KeyCodes.D,
    }) as {
      W: Phaser.Input.Keyboard.Key;
      A: Phaser.Input.Keyboard.Key;
      S: Phaser.Input.Keyboard.Key;
      D: Phaser.Input.Keyboard.Key;
    };
  }

  private setupAnimations(): void {
    const anims = this.scene.anims;

    if (this.scene.textures.exists('player_sprite')) {
      if (!anims.exists('player-idle')) {
        anims.create({
          key: 'player-idle',
          frames: [{ key: 'player_sprite', frame: 0 }],
          frameRate: 1,
          repeat: -1,
        });
      }
      this.play('player-idle');
      this.hasIdleAnim = true;
    }

    // The remastered chibi sprite is a single illustration. Walking is animated
    // by the procedural bob/sway in updateBob(); the legacy 16x24 4-frame
    // pixel-art walk sheet is intentionally no longer played.
  }

  preUpdate(time: number, delta: number): void {
    super.preUpdate(time, delta);
    this.handleMovement();
    this.updateBob(delta);
  }

  setVirtualDirection(x: number, y: number): void {
    // Mutate in place: virtual joysticks may call this every frame, and
    // allocating a new object each time creates needless GC pressure.
    this.virtualDirection.x = x;
    this.virtualDirection.y = y;
  }

  private handleMovement(): void {
    const body = this.body as Phaser.Physics.Arcade.Body;
    body.setVelocity(0);

    const up = !!(this.cursors?.up?.isDown || this.wasdKeys?.W.isDown);
    const down = !!(this.cursors?.down?.isDown || this.wasdKeys?.S.isDown);
    const left = !!(this.cursors?.left?.isDown || this.wasdKeys?.A.isDown);
    const right = !!(this.cursors?.right?.isDown || this.wasdKeys?.D.isDown);

    let vx = 0;
    let vy = 0;

    if (up) vy -= 1;
    if (down) vy += 1;
    if (left) vx -= 1;
    if (right) vx += 1;

    // Merge virtual joystick input
    if (Math.abs(this.virtualDirection.x) > 0.1 || Math.abs(this.virtualDirection.y) > 0.1) {
      vx = this.virtualDirection.x;
      vy = this.virtualDirection.y;
    }

    // Normalize diagonal movement
    if (vx !== 0 && vy !== 0) {
      const len = Math.sqrt(vx * vx + vy * vy);
      vx /= len;
      vy /= len;
    }

    body.setVelocity(vx * this.speed, vy * this.speed);

    // Determine direction
    if (vx !== 0 || vy !== 0) {
      this.isMoving = true;

      if (vy < 0 && vx < 0) this.currentDirection = 'up-left';
      else if (vy < 0 && vx > 0) this.currentDirection = 'up-right';
      else if (vy > 0 && vx < 0) this.currentDirection = 'down-left';
      else if (vy > 0 && vx > 0) this.currentDirection = 'down-right';
      else if (vy < 0) this.currentDirection = 'up';
      else if (vy > 0) this.currentDirection = 'down';
      else if (vx < 0) this.currentDirection = 'left';
      else if (vx > 0) this.currentDirection = 'right';

      // Flip sprite for right directions (sprite defaults facing left)
      this.setFlipX(vx > 0);

    } else {
      this.isMoving = false;
      if (this.hasIdleAnim && this.anims.currentAnim?.key !== 'player-idle') {
        this.play('player-idle', true);
      }
    }
  }

  getDirection(): Direction {
    return this.currentDirection;
  }

  isPlayerMoving(): boolean {
    return this.isMoving;
  }

  private updateBob(delta: number): void {
    // Derive ground position by removing last frame's bob offset
    const baseY = this.y - this.lastBobOffset;

    if (this.isMoving) {
      // Advance phase: full cycle every ~377ms at 60fps
      this.bobPhase += delta * 0.016;
      this.lastBobOffset = Math.sin(this.bobPhase) * 0.9;
      this.setRotation(Math.sin(this.bobPhase) * 0.025);
    } else {
      this.bobPhase = 0;
      this.setRotation(0);
      // Smoothly return to ground over ~100ms
      if (Math.abs(this.lastBobOffset) > 0.01) {
        const decay = delta / 100;
        if (this.lastBobOffset > 0) {
          this.lastBobOffset = Math.max(0, this.lastBobOffset - decay * 0.5);
        } else {
          this.lastBobOffset = Math.min(0, this.lastBobOffset + decay * 0.5);
        }
      } else {
        this.lastBobOffset = 0;
      }
    }

    this.y = baseY + this.lastBobOffset;
  }

  setPlayerPosition(x: number, y: number): void {
    this.setPosition(x, y);
    const body = this.body as Phaser.Physics.Arcade.Body;
    body.reset(x, y);
    this.lastBobOffset = 0;
    this.bobPhase = 0;
    this.setRotation(0);
  }
}
