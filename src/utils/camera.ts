import type { Scene } from 'phaser';
import { RENDER_SCALE } from '../constants';

/**
 * 让普通场景继续用 0..640 × 0..360 的逻辑世界坐标排版：
 * 相机放大 RENDER_SCALE 倍并把世界视图钉在 (0,0)，于是逻辑坐标 1 单位
 * 正好对应画布后端 RENDER_SCALE 像素，与 640×360 时代的相对布局完全一致。
 */
export function setupLogicalCamera(scene: Scene): void {
  const camera = scene.cameras.main;
  const zoom = RENDER_SCALE;
  camera.setZoom(zoom);
  camera.setScroll(
    -(camera.width / 2 - camera.width / (2 * zoom)),
    -(camera.height / 2 - camera.height / (2 * zoom)),
  );
}
