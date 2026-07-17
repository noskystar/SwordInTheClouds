import { describe, it, expect, vi } from 'vitest';
import { QuestSystem } from '../src/systems/quest-system';
import type { QuestData } from '../src/types/quest';

const mockQuest: QuestData = {
  id: 'quest_001',
  name: '初入江湖',
  description: '开始你的江湖之旅',
  type: 'main',
  stages: [
    {
      id: 'stage_1',
      description: '前往青云镇，与镇长对话',
      objectives: [
        { id: 'obj_reach_town', type: 'reach', description: '到达青云镇', targetId: 'qingyun_town', requiredCount: 1 },
        { id: 'obj_talk_mayor', type: 'talk', description: '与镇长对话', targetId: 'mayor', requiredCount: 1 },
      ],
    },
    {
      id: 'stage_2',
      description: '击败山贼',
      objectives: [
        { id: 'obj_kill_bandit', type: 'kill', description: '击败山贼', targetId: 'bandit', requiredCount: 3 },
      ],
    },
  ],
  rewards: {
    exp: 100,
    items: [{ itemId: 'iron_sword', quantity: 1 }],
  },
};

const mockQuestSingleStage: QuestData = {
  id: 'quest_002',
  name: '采集草药',
  description: '采集三株止血草',
  type: 'side',
  stages: [
    {
      id: 'stage_1',
      description: '采集止血草',
      objectives: [
        { id: 'obj_collect_herb', type: 'collect', description: '采集止血草', targetId: 'heal_herb', requiredCount: 3 },
      ],
    },
  ],
  rewards: {
    exp: 50,
    items: [{ itemId: 'heal_pill', quantity: 2 }],
  },
};

describe('QuestSystem', () => {
  it('接受任务', () => {
    const system = new QuestSystem([mockQuest]);
    const result = system.acceptQuest('quest_001');

    expect(result.success).toBe(true);
    expect(result.message).toContain('初入江湖');
    expect(system.isQuestActive('quest_001')).toBe(true);
  });

  it('重复接受同一任务失败', () => {
    const system = new QuestSystem([mockQuest]);
    system.acceptQuest('quest_001');
    const result = system.acceptQuest('quest_001');

    expect(result.success).toBe(false);
    expect(result.message).toBe('任务已在进行中');
  });

  it('已完成任务不能再接受', () => {
    const system = new QuestSystem([mockQuestSingleStage]);
    system.acceptQuest('quest_002');
    system.advanceObjective('quest_002', 'obj_collect_herb', 3);

    expect(system.isQuestCompleted('quest_002')).toBe(true);

    const result = system.acceptQuest('quest_002');
    expect(result.success).toBe(false);
    expect(result.message).toBe('任务已完成');
  });

  it('推进目标进度', () => {
    const system = new QuestSystem([mockQuestSingleStage]);
    system.acceptQuest('quest_002');
    system.advanceObjective('quest_002', 'obj_collect_herb', 1);

    const objectives = system.getActiveQuestObjectives('quest_002');
    expect(objectives).not.toBeNull();
    expect(objectives![0].progress).toBe(1);
  });

  it('阶段自动推进（所有目标完成后进入下一阶段）', () => {
    const system = new QuestSystem([mockQuest]);
    system.acceptQuest('quest_001');

    const stageAdvancedListener = vi.fn();
    system.on('stage_advanced', stageAdvancedListener);

    system.advanceObjective('quest_001', 'obj_reach_town', 1);
    system.advanceObjective('quest_001', 'obj_talk_mayor', 1);

    expect(stageAdvancedListener).toHaveBeenCalledOnce();
    expect(stageAdvancedListener).toHaveBeenCalledWith(
      expect.objectContaining({ questId: 'quest_001', stageIndex: 1 })
    );
    expect(system.getCurrentStageDescription('quest_001')).toBe('击败山贼');
  });

  it('任务完成（所有阶段完成后）', () => {
    const system = new QuestSystem([mockQuestSingleStage]);
    system.acceptQuest('quest_002');

    const questCompletedListener = vi.fn();
    system.on('quest_completed', questCompletedListener);

    system.advanceObjective('quest_002', 'obj_collect_herb', 3);

    expect(system.isQuestCompleted('quest_002')).toBe(true);
    expect(system.isQuestActive('quest_002')).toBe(false);
    expect(questCompletedListener).toHaveBeenCalledOnce();
    expect(questCompletedListener).toHaveBeenCalledWith(
      expect.objectContaining({ questId: 'quest_002', questName: '采集草药' })
    );
  });

  it('获取当前阶段描述', () => {
    const system = new QuestSystem([mockQuest]);
    system.acceptQuest('quest_001');

    expect(system.getCurrentStageDescription('quest_001')).toBe('前往青云镇，与镇长对话');
    expect(system.getCurrentStageDescription('non_existent')).toBeNull();
  });

  it('获取活跃任务目标进度', () => {
    const system = new QuestSystem([mockQuest]);
    system.acceptQuest('quest_001');

    const objectives = system.getActiveQuestObjectives('quest_001');
    expect(objectives).not.toBeNull();
    expect(objectives).toHaveLength(2);
    expect(objectives![0]).toEqual({
      objectiveId: 'obj_reach_town',
      description: '到达青云镇',
      progress: 0,
      required: 1,
    });
    expect(objectives![1]).toEqual({
      objectiveId: 'obj_talk_mayor',
      description: '与镇长对话',
      progress: 0,
      required: 1,
    });
  });

  it('保存和加载状态', () => {
    const system = new QuestSystem([mockQuest, mockQuestSingleStage]);
    system.acceptQuest('quest_001');
    system.advanceObjective('quest_001', 'obj_reach_town', 1);

    const state = system.getState();

    const newSystem = new QuestSystem([mockQuest, mockQuestSingleStage]);
    newSystem.loadState(state.active, state.completed);

    expect(newSystem.isQuestActive('quest_001')).toBe(true);
    expect(newSystem.getCurrentStageDescription('quest_001')).toBe('前往青云镇，与镇长对话');
    const objectives = newSystem.getActiveQuestObjectives('quest_001');
    expect(objectives![0].progress).toBe(1);
  });

  it('关键回归测试：多次推进同一目标不应导致无限阶段推进', () => {
    const system = new QuestSystem([mockQuestSingleStage]);
    system.acceptQuest('quest_002');

    const stageAdvancedListener = vi.fn();
    system.on('stage_advanced', stageAdvancedListener);

    system.advanceObjective('quest_002', 'obj_collect_herb', 2);
    expect(stageAdvancedListener).not.toHaveBeenCalled();

    system.advanceObjective('quest_002', 'obj_collect_herb', 5);
    expect(stageAdvancedListener).toHaveBeenCalledOnce();

    // 再次推进同一目标，阶段不应再次推进
    system.advanceObjective('quest_002', 'obj_collect_herb', 10);
    expect(stageAdvancedListener).toHaveBeenCalledOnce();
    expect(system.isQuestCompleted('quest_002')).toBe(true);
  });
});
