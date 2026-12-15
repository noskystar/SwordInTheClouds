import type { Scene } from 'phaser';
import { RENDER_SCALE } from '../constants';

export const UI_FONT_FAMILY = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
/** 画布后端是 3× 逻辑分辨率；文字纹理再略超采样，保证任何窗口/DPR 下都锐利。 */
export const UI_TEXT_RESOLUTION = RENDER_SCALE + 1;

type TextStyle = Phaser.Types.GameObjects.Text.TextStyle;

export function uiTextStyle(style: TextStyle): TextStyle {
  return {
    fontFamily: UI_FONT_FAMILY,
    padding: { y: 1 },
    ...style,
    // High-DPI 渲染下，小字号（9–14px）之前用 1× 纹理会被放大成马赛克；
    // 所有字号统一使用高分辨率纹理，小字才真正看得清。
    resolution: 'resolution' in style ? style.resolution : UI_TEXT_RESOLUTION,
  };
}

/**
 * Pins a top-level UI container to screen space under any camera zoom.
 *
 * 布局仍使用 640×360 逻辑坐标；在 RENDER_SCALE 高分辨率画布上，
 * 逻辑屏幕坐标 (screenX, screenY) 要落到画布像素 RENDER_SCALE 倍处。
 * scrollFactor=0 对象会被相机 zoom 缩放，所以容器反缩放 RENDER_SCALE/zoom，
 * 世界位置取 center + (screen*RENDER_SCALE - center)/zoom。
 */
export function pinToScreen(
  scene: Scene,
  container: Phaser.GameObjects.Container,
  screenX: number,
  screenY: number,
): void {
    const camera = scene.cameras.main;
    const zoom = camera.zoom || 1;
    container.setScrollFactor(0);
    container.setScale(RENDER_SCALE / zoom);
    container.setPosition(
      camera.centerX + (screenX * RENDER_SCALE - camera.centerX) / zoom,
      camera.centerY + (screenY * RENDER_SCALE - camera.centerY) / zoom,
    );
  }
