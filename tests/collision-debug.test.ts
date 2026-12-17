import { describe, it, expect } from 'vitest';
import { parseCollisionDebug, isCollisionDebugEnabled } from '../src/utils/collision-debug';

describe('碰撞可视化调试开关', () => {
  it('默认关闭', () => {
    expect(parseCollisionDebug('', null)).toBe(false);
    expect(parseCollisionDebug('?foo=bar', undefined)).toBe(false);
  });

  it('?collision=1 开启；其它取值不开启', () => {
    expect(parseCollisionDebug('?collision=1', null)).toBe(true);
    expect(parseCollisionDebug('?foo=1&collision=1', null)).toBe(true);
    expect(parseCollisionDebug('?collision=0', null)).toBe(false);
    expect(parseCollisionDebug('?collision=true', null)).toBe(false);
  });

  it('localStorage 开关 = 1 时开启', () => {
    expect(parseCollisionDebug('', '1')).toBe(true);
    expect(parseCollisionDebug('', '0')).toBe(false);
  });

  it('非浏览器环境安全返回 false', () => {
    expect(isCollisionDebugEnabled()).toBe(false);
  });
});
