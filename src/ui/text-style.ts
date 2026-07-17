import type { Scene } from 'phaser';

export const UI_FONT_FAMILY = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';
export const UI_TEXT_RESOLUTION = 4;

type TextStyle = Phaser.Types.GameObjects.Text.TextStyle;

function parseFontSize(fontSize: TextStyle['fontSize']): number {
  if (typeof fontSize === 'number') {
    return fontSize;
  }
  if (typeof fontSize === 'string') {
    const pxMatch = fontSize.match(/^(\d+(?:\.\d+)?)px$/);
    if (pxMatch) {
      return parseFloat(pxMatch[1]);
    }
  }
  return 0;
}

function resolveResolution(fontSize: TextStyle['fontSize']): number {
  const size = parseFontSize(fontSize);
  if (size >= 16) return 4;
  if (size >= 12) return 2; // force at least 2x to prevent small text blur
  return 1;
}

export function uiTextStyle(style: TextStyle): TextStyle {
  const baseResolution = resolveResolution(style.fontSize);
  return {
    fontFamily: UI_FONT_FAMILY,
    padding: { y: 1 },
    ...style,
    resolution: 'resolution' in style ? style.resolution : baseResolution,
  };
}

/**
 * Pins a top-level UI container to screen space under any camera zoom.
 *
 * scrollFactor=0 objects ignore camera scroll but are STILL scaled by camera
 * zoom (anchored at the camera center), so we counter-scale by 1/zoom and map
 * the intended screen position into world space with:
 *   world = center + (screen - center) / zoom
 * After pinning, the container's local coordinates map 1:1 to screen pixels.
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
  container.setScale(1 / zoom);
  container.setPosition(
    camera.centerX + (screenX - camera.centerX) / zoom,
    camera.centerY + (screenY - camera.centerY) / zoom,
  );
}
