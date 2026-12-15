// Pure constants: safe to import from UI/camera modules without pulling in
// Phaser scenes (config.ts imports the scene classes, so UI must not import
// config.ts directly or a module-evaluation cycle can read RENDER_SCALE too early).
export const GAME_WIDTH = 640;
export const GAME_HEIGHT = 360;

/**
 * 逻辑坐标保持 640×360，但实际画布按该倍率渲染。
 * 之前画布后端只有 640×360，被浏览器拉伸到 1440p / Retina 尺寸后文字和立绘都明显发虚；
 * 现在后端为 1920×1080，配合相机 zoom 与 pinToScreen，视觉布局不变、像素密度提升 3 倍。
 */
export const RENDER_SCALE = 3;
export const RENDER_WIDTH = GAME_WIDTH * RENDER_SCALE;
export const RENDER_HEIGHT = GAME_HEIGHT * RENDER_SCALE;
