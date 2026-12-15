import { describe, it, expect, vi } from 'vitest';
import {
  GAME_WIDTH,
  GAME_HEIGHT,
  RENDER_SCALE,
  RENDER_WIDTH,
  RENDER_HEIGHT,
} from '../src/constants';
import { setupLogicalCamera } from '../src/utils/camera';

describe('高 DPI 渲染配置', () => {
  it('逻辑坐标仍是 640×360，但画布后端按整数倍提升到 1920×1080', () => {
    expect(GAME_WIDTH).toBe(640);
    expect(GAME_HEIGHT).toBe(360);
    expect(RENDER_SCALE).toBe(3);
    expect(RENDER_WIDTH).toBe(1920);
    expect(RENDER_HEIGHT).toBe(1080);
    expect(RENDER_WIDTH / GAME_WIDTH).toBe(RENDER_SCALE);
    expect(RENDER_HEIGHT / GAME_HEIGHT).toBe(RENDER_SCALE);
  });

  it('普通场景相机：zoom=RENDER_SCALE 后 worldView 恰好覆盖 0..640 × 0..360 逻辑世界', () => {
    const cam = {
      width: RENDER_WIDTH,
      height: RENDER_HEIGHT,
      setZoom: vi.fn(),
      setScroll: vi.fn(),
    };
    setupLogicalCamera({ cameras: { main: cam } } as never);
    expect(cam.setZoom).toHaveBeenCalledWith(RENDER_SCALE);
    expect(cam.setScroll).toHaveBeenCalledWith(-640, -360);

    // Phaser Camera worldView.left = scrollX + width/2 - width/(2*zoom)
    const zoom = RENDER_SCALE;
    const [scrollX, scrollY] = cam.setScroll.mock.calls[0] as [number, number];
    const worldLeft = scrollX + RENDER_WIDTH / 2 - RENDER_WIDTH / (2 * zoom);
    const worldTop = scrollY + RENDER_HEIGHT / 2 - RENDER_HEIGHT / (2 * zoom);
    expect(worldLeft).toBe(0);
    expect(worldTop).toBe(0);
    expect(RENDER_WIDTH / zoom).toBe(GAME_WIDTH);
    expect(RENDER_HEIGHT / zoom).toBe(GAME_HEIGHT);
  });
});
