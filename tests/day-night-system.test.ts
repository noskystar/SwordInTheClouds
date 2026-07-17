import { describe, it, expect, vi } from 'vitest';
import { DayNightSystem, DAY_LENGTH_MINUTES, PHASE_CONFIG } from '../src/systems/day-night-system';

describe('DayNightSystem', () => {
  it('应使用默认初始时间', () => {
    const sys = new DayNightSystem();
    expect(sys.getTime()).toBe(360);
    expect(sys.getDayCount()).toBe(1);
  });

  it('应接受自定义初始时间', () => {
    const sys = new DayNightSystem(600);
    expect(sys.getTime()).toBe(600);
  });

  it('应正确识别黎明阶段', () => {
    const sys = new DayNightSystem(360); // 6:00
    expect(sys.getCurrentPhase()).toBe('dawn');
    expect(sys.getPhaseName()).toBe('黎明');
    expect(sys.getTintColor()).toBe(PHASE_CONFIG.dawn.tint);
  });

  it('应正确识别白昼阶段', () => {
    const sys = new DayNightSystem(720); // 12:00
    expect(sys.getCurrentPhase()).toBe('day');
    expect(sys.getPhaseName()).toBe('白昼');
  });

  it('应正确识别黄昏阶段', () => {
    const sys = new DayNightSystem(1080); // 18:00
    expect(sys.getCurrentPhase()).toBe('dusk');
    expect(sys.getPhaseName()).toBe('黄昏');
  });

  it('应正确识别夜晚阶段', () => {
    const sys = new DayNightSystem(1300); // ~21:40
    expect(sys.getCurrentPhase()).toBe('night');
    expect(sys.getPhaseName()).toBe('夜晚');
  });

  it('tick 应推进时间', () => {
    const sys = new DayNightSystem(480);
    sys.tick(1000); // 1 秒 = 1 分钟
    expect(sys.getTime()).toBe(481);
  });

  it('tick 跨天应重置时间并增加天数', () => {
    const sys = new DayNightSystem(DAY_LENGTH_MINUTES - 1);
    const listener = vi.fn();
    sys.on('day_advanced', listener);

    sys.tick(2000); // 推进 2 分钟
    expect(sys.getTime()).toBe(1);
    expect(sys.getDayCount()).toBe(2);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('tick 阶段切换应触发 phase_changed 事件', () => {
    const sys = new DayNightSystem(PHASE_CONFIG.day.start - 1); // 白昼前
    const listener = vi.fn();
    sys.on('phase_changed', listener);

    sys.tick(60 * 1000); // 推进 60 分钟
    expect(sys.getCurrentPhase()).toBe('day');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toMatchObject({
      phase: 'day',
      prevPhase: 'dawn',
    });
  });

  it('setTime 应直接设置时间', () => {
    const sys = new DayNightSystem();
    sys.setTime(800);
    expect(sys.getTime()).toBe(800);
  });

  it('setTime 跨天应正确处理', () => {
    const sys = new DayNightSystem();
    sys.setTime(DAY_LENGTH_MINUTES + 100);
    expect(sys.getTime()).toBe(100);
  });

  it('setTime 触发阶段切换应触发事件', () => {
    const sys = new DayNightSystem(500); // day
    const listener = vi.fn();
    sys.on('phase_changed', listener);

    sys.setTime(1100); // dusk
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('getTimeString 应返回 HH:MM 格式', () => {
    const sys = new DayNightSystem(630); // 10:30
    expect(sys.getTimeString()).toBe('10:30');
  });

  it('午夜边界应返回 night', () => {
    const sys = new DayNightSystem(0);
    expect(sys.getCurrentPhase()).toBe('night');
  });

  it('黎明前边界应返回 night', () => {
    const sys = new DayNightSystem(PHASE_CONFIG.dawn.start - 1);
    expect(sys.getCurrentPhase()).toBe('night');
  });
});
