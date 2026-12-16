import { describe, it, expect, vi } from 'vitest';
import { ACHIEVEMENTS, AchievementSystem, type AchievementCheckState } from '../src/systems/achievement-system';

function state(overrides: Partial<AchievementCheckState> = {}): AchievementCheckState {
  return {
    flags: {},
    swordHeart: 50,
    affinity: {},
    level: 1,
    completedQuests: [],
    ...overrides,
  };
}

describe('AchievementSystem', () => {
  it('条件满足时解锁并只触发一次事件', () => {
    const sys = new AchievementSystem();
    const listener = vi.fn();
    sys.on('achievement_unlocked', listener);

    const first = sys.check(state({ flags: { chapter1_complete: true } }));
    expect(first.map((a) => a.id)).toContain('first_step');
    expect(sys.isUnlocked('first_step')).toBe(true);
    expect(listener).toHaveBeenCalledTimes(first.length);

    const second = sys.check(state({ flags: { chapter1_complete: true } }));
    expect(second.find((a) => a.id === 'first_step')).toBeUndefined();
  });

  it('支持旗标、任意旗标、好感、剑心、等级与任务完成条件', () => {
    const sys = new AchievementSystem();
    const unlocked = sys
      .check(
        state({
          flags: { human_pill_evidence_found: true, ch3_boss_defeated: true, final_choice_made: true },
          swordHeart: 95,
          affinity: { xiaohan: 65 },
          level: 12,
          completedQuests: ['main_chapter2'],
        })
      )
      .map((a) => a.id);
    expect(unlocked).toEqual(
      expect.arrayContaining([
        'alchemy_truth',
        'sword_heart_clear',
        'bond_friend',
        'seal_breaker',
        'golden_core',
        'five_paths',
        'chapter2_clear',
      ])
    );
    // 未满足的条件不会解锁
    expect(unlocked).not.toContain('chapter3_clear');
    expect(unlocked).not.toContain('cat_home');
    // five_paths 也接受第三章最终抉择旗标
    const alt = new AchievementSystem().check(state({ flags: { ch3_final_choice_made: true } })).map((a) => a.id);
    expect(alt).toContain('five_paths');
  });

  it('loadUnlocked 恢复存档并忽略未知/非法 id，getViews 返回全部成就', () => {
    const sys = new AchievementSystem();
    sys.loadUnlocked(['first_step', 'not_a_real_achievement', 42 as unknown as string, 'cat_home']);
    expect(sys.getUnlockedIds()).toEqual(['first_step', 'cat_home']);
    expect(sys.isUnlocked('not_a_real_achievement')).toBe(false);
    const views = sys.getViews();
    expect(views.length).toBe(ACHIEVEMENTS.length);
    expect(views.find((v) => v.id === 'first_step')?.unlocked).toBe(true);
    expect(views.find((v) => v.id === 'chapter3_clear')?.unlocked).toBe(false);
    // 已恢复的成就不会重复触发
    expect(sys.check(state({ flags: { chapter1_complete: true } })).map((a) => a.id)).not.toContain('first_step');
  });
});
