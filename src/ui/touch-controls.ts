import type { Scene } from 'phaser';
import { uiTextStyle } from './text-style';
import { isTouchDevice } from '../utils/device';
import { GAME_WIDTH, GAME_HEIGHT, RENDER_SCALE } from '../constants';

export class TouchControls {
  static createIfTouch(
    scene: Scene,
    callbacks: { onInteract: () => void; onBattle: () => void; onMenu: () => void; onDialogueAdvance: () => void }
  ): TouchControls | undefined {
    if (!isTouchDevice()) return undefined;
    return new TouchControls(scene, callbacks);
  }
  private scene: Scene;
  private joystickBase!: Phaser.GameObjects.Arc;
  private joystickKnob!: Phaser.GameObjects.Arc;
  private isDragging = false;
  private pointerId: number | null = null;
  private joystickCenter = { x: 0, y: 0 };
  private knobMaxRadius = 0;
  private direction = { x: 0, y: 0 };
  private onInteract!: () => void;
  private onBattle!: () => void;
  private onMenu!: () => void;
  private onDialogueAdvance!: () => void;
  private buttonElements: Array<{
    ring: Phaser.GameObjects.Arc;
    bg: Phaser.GameObjects.Arc;
    text: Phaser.GameObjects.Text;
    desc: Phaser.GameObjects.Text;
  }> = [];
  private advZone!: Phaser.GameObjects.Rectangle;
  private allElements: Phaser.GameObjects.GameObject[] = [];
  private visible = true;

  constructor(
    scene: Scene,
    callbacks: { onInteract: () => void; onBattle: () => void; onMenu: () => void; onDialogueAdvance: () => void }
  ) {
    this.scene = scene;
    this.onInteract = callbacks.onInteract;
    this.onBattle = callbacks.onBattle;
    this.onMenu = callbacks.onMenu;
    this.onDialogueAdvance = callbacks.onDialogueAdvance;

    this.createControls();

    this.scene.scale.on('resize', this.onResize, this);
  }

  /**
   * 把 640×360 逻辑屏幕坐标换算为 scrollFactor=0 元素的世界坐标。
   * 画布后端是 RENDER_SCALE 倍逻辑分辨率，相机 zoom 也会缩放这些元素，
   * 因此先乘 RENDER_SCALE 再按 zoom 反算；Overworld 的 zoom 为 2*RENDER_SCALE。
   */
  private toScrollFactorPos(screenX: number, screenY: number): { x: number; y: number } {
    const cam = this.scene.cameras.main;
    const zoom = cam.zoom || 1;
    return {
      x: Math.round(cam.centerX + (screenX * RENDER_SCALE - cam.centerX) / zoom),
      y: Math.round(cam.centerY + (screenY * RENDER_SCALE - cam.centerY) / zoom),
    };
  }

  private createControls(): void {
    const W = GAME_WIDTH;
    const H = GAME_HEIGHT;

    const jRadius = Math.round(H * 0.08);
    const jBase = this.toScrollFactorPos(W * 0.12, H * 0.86);
    const knobR = Math.round(jRadius * 0.45);

    this.joystickCenter = { x: jBase.x, y: jBase.y };
    this.knobMaxRadius = jRadius - knobR;

    // Joystick base
    this.joystickBase = this.scene.add.circle(jBase.x, jBase.y, jRadius, 0x333366, 0.65);
    this.joystickBase.setStrokeStyle(3, 0xaaccff);
    this.joystickBase.setScrollFactor(0);
    this.joystickBase.setDepth(100);
    this.allElements.push(this.joystickBase);

    // Joystick knob - bright yellow
    this.joystickKnob = this.scene.add.circle(jBase.x, jBase.y, knobR, 0xffdd00, 1.0);
    this.joystickKnob.setStrokeStyle(3, 0xffffff);
    this.joystickKnob.setScrollFactor(0);
    this.joystickKnob.setDepth(101);
    this.allElements.push(this.joystickKnob);

    this.joystickBase.setInteractive({ draggable: false });
    this.joystickBase.on('pointerdown', this.onJoystickDown, this);
    this.scene.input.on('pointermove', this.onPointerMove, this);
    this.scene.input.on('pointerup', this.onPointerUp, this);
    // NOTE: dialogue advancing is handled exclusively by advZone below.
    // A scene-level pointerdown handler would double-fire onDialogueAdvance
    // (zone + global handler) and also fire when tapping the action buttons.

    // Buttons: bottom-right
    const btnBase = this.toScrollFactorPos(W * 0.82, H * 0.86);
    const btnGap = Math.round(W * 0.065);
    const btnR = Math.round(H * 0.04);

    this.buttonElements = [
      this.createButton(btnBase.x - btnGap, btnBase.y, btnR, 'E', 0x44ff44, this.onInteract, '交互'),
      this.createButton(btnBase.x, btnBase.y, btnR, 'B', 0xff4444, this.onBattle, '战斗'),
      this.createButton(btnBase.x + btnGap, btnBase.y, btnR, 'M', 0x4488ff, this.onMenu, '菜单'),
    ];

    // Dialogue advance zone
    const advPos = this.toScrollFactorPos(W * 0.7, H * 0.5);
    const zoom = this.scene.cameras.main.zoom || 1;
    const advWidth = (W * 0.6 * RENDER_SCALE) / zoom;
    const advHeight = (H * RENDER_SCALE) / zoom;
    this.advZone = this.scene.add.rectangle(advPos.x, advPos.y, advWidth, advHeight, 0x000000, 0.001);
    this.advZone.setScrollFactor(0);
    this.advZone.setDepth(100);
    this.advZone.setInteractive({ useHandCursor: false });
    this.advZone.on('pointerdown', () => this.onDialogueAdvance(), this);
    this.allElements.push(this.advZone);
  }

  private createButton(
    x: number, y: number, r: number,
    label: string, color: number, action: () => void, desc: string
  ): { ring: Phaser.GameObjects.Arc; bg: Phaser.GameObjects.Arc; text: Phaser.GameObjects.Text; desc: Phaser.GameObjects.Text } {
    const ring = this.scene.add.circle(x, y, r + 4, color, 0.35);
    ring.setStrokeStyle(2.5, color);
    ring.setScrollFactor(0);
    ring.setDepth(100);
    this.allElements.push(ring);

    const bg = this.scene.add.circle(x, y, r, color, 0.92);
    bg.setStrokeStyle(2, 0xffffff, 0.6);
    bg.setInteractive({ useHandCursor: true });
    bg.on('pointerdown', action, this);
    bg.setScrollFactor(0);
    bg.setDepth(101);
    this.allElements.push(bg);

    const fontSize = Math.max(16, Math.round(r * 1.1));
    const text = this.scene.add.text(x, y, label, uiTextStyle({
      fontSize: fontSize + 'px',
      color: '#ffffff',
      fontStyle: 'bold',
      resolution: RENDER_SCALE * 2,
    }));
    text.setOrigin(0.5);
    text.setScrollFactor(0);
    text.setDepth(102);
    this.allElements.push(text);

    const descEl = this.scene.add.text(x, y + r + 10, desc, uiTextStyle({
      fontSize: Math.max(12, Math.round(fontSize * 0.55)) + 'px',
      color: '#cccccc',
      resolution: RENDER_SCALE * 2,
    }));
    descEl.setOrigin(0.5);
    descEl.setScrollFactor(0);
    descEl.setDepth(102);
    this.allElements.push(descEl);

    return { ring, bg, text, desc: descEl };
  }

  private onJoystickDown(pointer: Phaser.Input.Pointer): void {
    this.isDragging = true;
    this.pointerId = pointer.id;
    this.updateKnob(pointer.x, pointer.y);
  }

  private onPointerMove(pointer: Phaser.Input.Pointer): void {
    if (this.isDragging && pointer.id === this.pointerId) {
      this.updateKnob(pointer.x, pointer.y);
    }
  }

  private onPointerUp(pointer: Phaser.Input.Pointer): void {
    if (this.isDragging && pointer.id === this.pointerId) {
      this.isDragging = false;
      this.pointerId = null;
      this.joystickKnob.x = this.joystickCenter.x;
      this.joystickKnob.y = this.joystickCenter.y;
      this.direction.x = 0;
      this.direction.y = 0;
    }
  }

  private onResize(gameSize: Phaser.Structs.Size): void {
    void gameSize;
    const W = GAME_WIDTH;
    const H = GAME_HEIGHT;

    const jBase = this.toScrollFactorPos(W * 0.12, H * 0.86);
    const jRadius = Math.round(H * 0.08);
    const knobR = Math.round(jRadius * 0.45);

    this.joystickCenter = { x: jBase.x, y: jBase.y };
    this.knobMaxRadius = jRadius - knobR;

    this.joystickBase.setPosition(jBase.x, jBase.y);
    this.joystickBase.setRadius(jRadius);
    this.joystickKnob.setPosition(jBase.x, jBase.y);
    this.joystickKnob.setRadius(knobR);

    const btnBase = this.toScrollFactorPos(W * 0.82, H * 0.86);
    const btnGap = Math.round(W * 0.065);
    const btnR = Math.round(H * 0.04);

    const buttonConfigs = [
      { el: this.buttonElements[0], x: btnBase.x - btnGap, y: btnBase.y, r: btnR },
      { el: this.buttonElements[1], x: btnBase.x, y: btnBase.y, r: btnR },
      { el: this.buttonElements[2], x: btnBase.x + btnGap, y: btnBase.y, r: btnR },
    ];

    for (const cfg of buttonConfigs) {
      if (!cfg.el) continue;
      cfg.el.ring.setPosition(cfg.x, cfg.y);
      cfg.el.ring.setRadius(cfg.r + 4);
      cfg.el.bg.setPosition(cfg.x, cfg.y);
      cfg.el.bg.setRadius(cfg.r);
      cfg.el.text.setPosition(cfg.x, cfg.y);
      cfg.el.desc.setPosition(cfg.x, cfg.y + cfg.r + 10);
    }

    if (this.advZone) {
      const advPos = this.toScrollFactorPos(W * 0.7, H * 0.5);
      const zoom = this.scene.cameras.main.zoom || 1;
      const advWidth = (W * 0.6 * RENDER_SCALE) / zoom;
      const advHeight = (H * RENDER_SCALE) / zoom;
      this.advZone.setPosition(advPos.x, advPos.y);
      this.advZone.setSize(advWidth, advHeight);
    }
  }

  private updateKnob(px: number, py: number): void {
    // Pointer 坐标是画布后端像素（1920×1080）；摇杆在 640×360 逻辑屏幕
    // 经 zoom 换算后的 scrollFactor=0 世界里，先还原到逻辑屏幕再比较。
    const cam = this.scene.cameras.main;
    const logicalX = (px * GAME_WIDTH) / cam.width;
    const logicalY = (py * GAME_HEIGHT) / cam.height;
    const pos = this.toScrollFactorPos(logicalX, logicalY);
    const dx = pos.x - this.joystickCenter.x;
    const dy = pos.y - this.joystickCenter.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const maxR = this.knobMaxRadius;

    if (maxR <= 0) {
      this.joystickKnob.setPosition(this.joystickCenter.x, this.joystickCenter.y);
      this.direction.x = 0;
      this.direction.y = 0;
      return;
    }

    const nx = dist > maxR ? (dx / dist) * maxR : dx;
    const ny = dist > maxR ? (dy / dist) * maxR : dy;

    this.joystickKnob.x = this.joystickCenter.x + nx;
    this.joystickKnob.y = this.joystickCenter.y + ny;

    this.direction.x = dist > 0 ? nx / maxR : 0;
    this.direction.y = dist > 0 ? ny / maxR : 0;
  }

  getDirection(): { x: number; y: number } {
    return { ...this.direction };
  }

  isActive(): boolean {
    return this.visible;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    for (const el of this.allElements) {
      (el as Phaser.GameObjects.GameObject & { setVisible: (v: boolean) => void }).setVisible(visible);
    }
  }

  destroy(): void {
    // Guard against double destroy (manual destroy + scene shutdown path):
    // this.scene is a plain reference and stays defined, but child elements
    // may already be destroyed, and repeated listener removal is harmless.
    if (this.destroyed) return;
    this.destroyed = true;
    this.scene.scale.off('resize', this.onResize, this);
    this.scene.input.off('pointermove', this.onPointerMove, this);
    this.scene.input.off('pointerup', this.onPointerUp, this);
    if (this.joystickBase) {
      this.joystickBase.off('pointerdown', this.onJoystickDown, this);
    }
    for (const el of this.allElements) {
      if (el.scene) el.destroy();
    }
    this.allElements = [];
  }

  private destroyed = false;
}
