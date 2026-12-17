/**
 * 碰撞可视化调试开关（仅开发/排查用，不参与任何碰撞逻辑）。
 *
 * 开启方式（二选一）：
 *   1. 在页面地址后加 `?collision=1`，例如 http://127.0.0.1:4173/?collision=1
 *   2. 控制台执行 localStorage.setItem('sitc_collision_debug', '1') 后刷新
 * 开启后 MapLoader 会把当前地图的 collision.rects 画成半透明红色高亮框（带黄色描边），
 * 方便核对碰撞矩形与背景插画里可见的障碍物是否对齐。关闭：去掉参数 / 删除该键并刷新。
 */
export const COLLISION_DEBUG_STORAGE_KEY = 'sitc_collision_debug';

/** 纯函数：解析是否开启碰撞调试（便于单测）。 */
export function parseCollisionDebug(search: string | undefined, storageValue: string | null | undefined): boolean {
  if (search) {
    try {
      if (new URLSearchParams(search).get('collision') === '1') return true;
    } catch {
      // 忽略畸形 query，退回 localStorage 判断
    }
  }
  return storageValue === '1';
}

/** 当前运行环境是否开启碰撞调试。非浏览器环境（SSR/单测）恒为 false。 */
export function isCollisionDebugEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  let storageValue: string | null = null;
  try {
    storageValue = window.localStorage.getItem(COLLISION_DEBUG_STORAGE_KEY);
  } catch {
    // localStorage 不可用时忽略
  }
  return parseCollisionDebug(window.location?.search, storageValue);
}
