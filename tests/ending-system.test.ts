import { describe, it, expect, vi } from 'vitest';
import { EndingSystem, type StoryFlags } from '../src/systems/ending-system';

function makeFlags(overrides: Partial<StoryFlags> = {}): StoryFlags {
  return {
    flags: { chapter1_complete: true },
    choices: [],
    charactersHelped: [],
    itemsCollected: [],
    morality: 0,
    ...overrides,
  };
}

describe('EndingSystem', () => {
  it('应返回 good 结局（高道德）', () => {
    const sys = new EndingSystem();
    const ending = sys.calculateEnding(makeFlags({ morality: 40 }));
    expect(ending).toBe('good');
  });

  it('应返回 neutral 结局（中等道德）', () => {
    const sys = new EndingSystem();
    expect(sys.calculateEnding(makeFlags({ morality: 0 }))).toBe('neutral');
    expect(sys.calculateEnding(makeFlags({ morality: 20 }))).toBe('neutral');
    expect(sys.calculateEnding(makeFlags({ morality: -5 }))).toBe('neutral');
  });

  it('应返回 bad 结局（低道德）', () => {
    const sys = new EndingSystem();
    const ending = sys.calculateEnding(makeFlags({ morality: -20 }));
    expect(ending).toBe('bad');
  });

  it('道德边界：30 应为 good', () => {
    const sys = new EndingSystem();
    expect(sys.calculateEnding(makeFlags({ morality: 30 }))).toBe('good');
  });

  it('道德边界：29 应为 neutral', () => {
    const sys = new EndingSystem();
    expect(sys.calculateEnding(makeFlags({ morality: 29 }))).toBe('neutral');
  });

  it('道德边界：-10 应为 neutral', () => {
    const sys = new EndingSystem();
    expect(sys.calculateEnding(makeFlags({ morality: -10 }))).toBe('neutral');
  });

  it('道德边界：-11 应为 bad', () => {
    const sys = new EndingSystem();
    expect(sys.calculateEnding(makeFlags({ morality: -11 }))).toBe('bad');
  });

  it('缺少 chapter1_complete 时应回退到 neutral', () => {
    const sys = new EndingSystem();
    const ending = sys.calculateEnding(makeFlags({ flags: {}, morality: 50 }));
    expect(ending).toBe('neutral');
  });

  it('应优先判定隐藏结局（真相之剑）', () => {
    const sys = new EndingSystem();
    const ending = sys.calculateEnding(makeFlags({
      morality: 40,
      flags: {
        chapter1_complete: true,
        knows_master_truth: true,
      },
      itemsCollected: ['ancient_scroll'],
      charactersHelped: ['elder', 'brother'],
    }));
    expect(ending).toBe('hidden_true');
  });

  it('隐藏结局条件不满足时应回退到标准结局', () => {
    const sys = new EndingSystem();
    const ending = sys.calculateEnding(makeFlags({
      morality: 40,
      flags: {
        chapter1_complete: true,
        knows_master_truth: true,
      },
      itemsCollected: [], // 缺少 ancient_scroll
      charactersHelped: ['elder', 'brother'],
    }));
    expect(ending).toBe('good');
  });

  it('应判定隐藏结局（云深不知处）', () => {
    const sys = new EndingSystem();
    const ending = sys.calculateEnding(makeFlags({
      flags: {
        chapter1_complete: true,
        elusive_ending: true,
      },
    }));
    expect(ending).toBe('hidden_ironic');
  });

  it('应触发 ending_calculated 事件', () => {
    const sys = new EndingSystem();
    const listener = vi.fn();
    sys.on('ending_calculated', listener);

    sys.calculateEnding(makeFlags({ morality: 50 }));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toMatchObject({ ending: 'good', name: '剑心通明' });
  });

  it('getEndingData 应返回结局数据', () => {
    const sys = new EndingSystem();
    const data = sys.getEndingData('good');
    expect(data).toBeDefined();
    expect(data!.name).toBe('剑心通明');
  });

  it('getAllEndings 应返回所有结局', () => {
    const sys = new EndingSystem();
    expect(sys.getAllEndings()).toHaveLength(5);
  });
});
