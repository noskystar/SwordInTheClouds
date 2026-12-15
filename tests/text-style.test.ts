import { describe, it, expect, vi } from 'vitest';
import type { Scene } from 'phaser';
import {
  UI_FONT_FAMILY,
  UI_TEXT_RESOLUTION,
  uiTextStyle,
  pinToScreen,
} from '../src/ui/text-style';
import { RENDER_SCALE } from '../src/constants';

describe('text-style', () => {
  it('should have font family defined', () => {
    expect(UI_FONT_FAMILY).toBeDefined();
  });

  it('should merge custom style over defaults', () => {
    const style = uiTextStyle({ fontSize: '12px', color: '#ff0000' });
    expect(style.fontFamily).toBeDefined();
    expect(style.fontSize).toBe('12px');
    expect(style.color).toBe('#ff0000');
  });

  it('高分辨率画布下所有字号（含小字）统一使用高分辨率文字纹理', () => {
    expect(UI_TEXT_RESOLUTION).toBeGreaterThanOrEqual(RENDER_SCALE);
    for (const size of ['32px', '18px', '16px', '14px', '12px', '10px', '8px', '6px', '7px', '12em', 'abc']) {
      expect(uiTextStyle({ fontSize: size }).resolution, size).toBe(UI_TEXT_RESOLUTION);
    }
    expect(uiTextStyle({ fontSize: 20 }).resolution).toBe(UI_TEXT_RESOLUTION);
    expect(uiTextStyle({ fontSize: 14 }).resolution).toBe(UI_TEXT_RESOLUTION);
    expect(uiTextStyle({ fontSize: 10 }).resolution).toBe(UI_TEXT_RESOLUTION);
    expect(uiTextStyle({ color: '#fff' }).resolution).toBe(UI_TEXT_RESOLUTION);
  });

  it('should allow explicit resolution override', () => {
    const style = uiTextStyle({ fontSize: '10px', resolution: 8 });
    expect(style.resolution).toBe(8);
  });

  it('should respect explicit resolution: 1 even when fontSize >= 16px would default higher', () => {
    const style = uiTextStyle({ fontSize: '18px', resolution: 1 });
    expect(style.resolution).toBe(1);
  });

  it('should respect explicit resolution: 0 even when fontSize < 12px would default higher', () => {
    const style = uiTextStyle({ fontSize: '10px', resolution: 0 });
    expect(style.resolution).toBe(0);
  });
});

describe('pinToScreen（高 DPI 画布 + 相机缩放）', () => {
  function makeContainer() {
    return {
      setScrollFactor: vi.fn(),
      setScale: vi.fn(),
      setPosition: vi.fn(),
    };
  }

  it('Overworld：zoom=2×RENDER_SCALE 时，640×360 逻辑 UI 在画布像素 RENDER_SCALE 倍处成像', () => {
    const cam = { centerX: 960, centerY: 540, zoom: 2 * RENDER_SCALE };
    const container = makeContainer();
    pinToScreen({ cameras: { main: cam } } as unknown as Scene, container as never, 100, 50);
    expect(container.setScrollFactor).toHaveBeenCalledWith(0);
    expect(container.setScale).toHaveBeenCalledWith(0.5);
    const [px, py] = container.setPosition.mock.calls[0] as [number, number];

    const localX = 30;
    const localY = 12;
    const screenPxX = cam.centerX + (px + localX * 0.5 - cam.centerX) * cam.zoom;
    const screenPxY = cam.centerY + (py + localY * 0.5 - cam.centerY) * cam.zoom;
    expect(screenPxX).toBeCloseTo((100 + localX) * RENDER_SCALE);
    expect(screenPxY).toBeCloseTo((50 + localY) * RENDER_SCALE);
  });

  it('普通场景：zoom=RENDER_SCALE 时逻辑坐标 1:1 映射到 RENDER_SCALE 像素', () => {
    const cam = { centerX: 960, centerY: 540, zoom: RENDER_SCALE };
    const container = makeContainer();
    pinToScreen({ cameras: { main: cam } } as unknown as Scene, container as never, 100, 50);
    expect(container.setScale).toHaveBeenCalledWith(1);
    const [px, py] = container.setPosition.mock.calls[0] as [number, number];
    expect(px).toBeCloseTo(740);
    expect(py).toBeCloseTo(410);
    const localX = 30;
    const localY = 12;
    const screenPxX = cam.centerX + (px + localX - cam.centerX) * cam.zoom;
    const screenPxY = cam.centerY + (py + localY - cam.centerY) * cam.zoom;
    expect(screenPxX).toBeCloseTo((100 + localX) * RENDER_SCALE);
    expect(screenPxY).toBeCloseTo((50 + localY) * RENDER_SCALE);
  });
});
