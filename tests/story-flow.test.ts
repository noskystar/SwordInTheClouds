import { describe, it, expect } from 'vitest';
import chapter1Dialogue from '../src/data/dialogues/chapter1.json';
import questsData from '../src/data/quests.json';
import { ITEM_CATALOG } from '../src/data/item-catalog';
import { EndingSystem, type StoryFlags } from '../src/systems/ending-system';
import type { DialogueData } from '../src/types/dialogue';

const dialogue = chapter1Dialogue as unknown as DialogueData;
const itemIds = new Set(ITEM_CATALOG.map((i) => i.id));
const questIds = new Set((questsData as { id: string }[]).map((q) => q.id));

function flags(overrides: Partial<StoryFlags> = {}): StoryFlags {
  return {
    flags: { chapter1_complete: true },
    choices: [],
    charactersHelped: [],
    itemsCollected: [],
    morality: 0,
    ...overrides,
  };
}

describe('主线剧情数据完整性', () => {
  it('所有对话选项的 nextNodeId 都指向真实节点或结束对话', () => {
    for (const node of Object.values(dialogue.nodes)) {
      for (const option of node.options) {
        if (!option.nextNodeId) continue;
        expect(dialogue.nodes[option.nextNodeId], `${node.id}.${option.id} -> ${option.nextNodeId}`).toBeDefined();
      }
    }
  });

  it('任务、道具与起始任务引用都存在于对应数据表中', () => {
    for (const node of Object.values(dialogue.nodes)) {
      for (const option of node.options) {
        for (const effect of option.effects) {
          if (effect.type === 'add_item') {
            expect(itemIds.has(effect.itemId), `${node.id}.${option.id} adds ${effect.itemId}`).toBe(true);
          }
          if (effect.type === 'start_quest' || effect.type === 'complete_quest') {
            expect(questIds.has(effect.questId), `${node.id}.${option.id} quest ${effect.questId}`).toBe(true);
          }
        }
      }
    }
    expect(questsData.find((q) => q.id === 'main_chapter1')).toBeDefined();
    expect(questsData.find((q) => q.id === 'main_chapter2')).toBeDefined();
  });

  it('丹堂残渣的三个选项都会写入 dantang_choice_made，主线不再分支死锁', () => {
    const options = dialogue.nodes['dantang_residue'].options;
    expect(options.length).toBe(3);
    for (const option of options) {
      expect(option.effects).toContainEqual({ type: 'set_flag', flag: 'dantang_choice_made', value: true });
    }
  });

  it('萧寒对话“装作不知”会设置忽略旗标，让回居所读信分支可达', () => {
    const ignore = dialogue.nodes['xiaohan_dialogue'].options.find((o) => o.id === 'ignore');
    expect(ignore).toBeDefined();
    expect(ignore!.effects).toContainEqual({ type: 'set_flag', flag: 'xiaohan_ignored', value: true });
    expect(ignore!.effects).toContainEqual({ type: 'set_flag', flag: 'xiaohan_choice_made', value: true });
  });

  it('终章每个结局选项都设置 ending_route 并触发 trigger_ending', () => {
    const options = dialogue.nodes['final_choice'].options;
    const routes: string[] = [];
    for (const option of options) {
      const route = option.effects.find((e) => e.type === 'set_flag' && e.flag === 'ending_route');
      expect(route, option.id).toBeDefined();
      if (route && route.type === 'set_flag') routes.push(String(route.value));
      expect(option.effects).toContainEqual({ type: 'trigger_ending' });
      expect(option.effects).toContainEqual({ type: 'set_flag', flag: 'final_choice_made', value: true });
    }
    expect(routes.sort()).toEqual(['bad', 'good', 'hidden_ironic', 'neutral'].sort());
  });

  it('第一章完成节点同时开启第二章任务', () => {
    const effects = dialogue.nodes['get_torn_map'].options[0].effects;
    expect(effects).toContainEqual({ type: 'complete_quest', questId: 'main_chapter1' });
    expect(effects).toContainEqual({ type: 'start_quest', questId: 'main_chapter2' });
    expect(effects).toContainEqual({ type: 'set_flag', flag: 'chapter1_complete', value: true });
  });
});

describe('终章结局路由', () => {
  const sys = new EndingSystem();

  it('终章 explicit ending_route 可分别抵达主线三结局', () => {
    expect(sys.calculateEnding(flags({ flags: { chapter1_complete: true, ending_route: 'good' } }))).toBe('good');
    expect(sys.calculateEnding(flags({ flags: { chapter1_complete: true, ending_route: 'neutral' } }))).toBe('neutral');
    expect(sys.calculateEnding(flags({ flags: { chapter1_complete: true, ending_route: 'bad' } }))).toBe('bad');
  });

  it('真相之路在集齐秘录与羁绊时进入隐藏结局，否则回到主线 good', () => {
    const hidden = flags({
      flags: { chapter1_complete: true, ending_route: 'good', knows_master_truth: true },
      itemsCollected: ['ancient_scroll'],
      charactersHelped: ['elder', 'brother'],
    });
    expect(sys.calculateEnding(hidden)).toBe('hidden_true');

    const plain = flags({
      flags: { chapter1_complete: true, ending_route: 'good', knows_master_truth: true },
      itemsCollected: ['ancient_scroll'],
      charactersHelped: ['elder'],
    });
    expect(sys.calculateEnding(plain)).toBe('good');
  });

  it('持有残缺地图选择追寻前世可进入隐藏结局云深不知处', () => {
    const ending = sys.calculateEnding(
      flags({
        flags: { chapter1_complete: true, ending_route: 'hidden_ironic', elusive_ending: true },
        itemsCollected: ['torn_map'],
      })
    );
    expect(ending).toBe('hidden_ironic');
  });
});
