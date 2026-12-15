import { describe, it, expect, vi } from 'vitest';
import { InventorySystem, INVENTORY_SIZE } from '../src/systems/inventory-system';
import { EquipmentSystem } from '../src/systems/equipment-system';
import { QuestSystem } from '../src/systems/quest-system';
import { ITEM_CATALOG } from '../src/data/item-catalog';
import type { QuestData } from '../src/types/quest';

describe('存档状态恢复', () => {
  it('InventorySystem.loadState 恢复有效槽位并忽略未知物品/非法数量', () => {
    const inv = new InventorySystem(ITEM_CATALOG);
    const slots = Array.from({ length: INVENTORY_SIZE }, () => ({ itemId: null as string | null, quantity: 0 }));
    slots[0] = { itemId: 'hp_potion_small', quantity: 3 };
    slots[5] = { itemId: 'iron_sword', quantity: 1 };
    slots[6] = { itemId: 'not_a_real_item', quantity: 2 };
    slots[7] = { itemId: 'herb', quantity: 0 };
    inv.loadState(slots);

    expect(inv.getSlot(0)).toEqual({ itemId: 'hp_potion_small', quantity: 3 });
    expect(inv.getSlot(5)).toEqual({ itemId: 'iron_sword', quantity: 1 });
    expect(inv.getSlot(6)).toEqual({ itemId: null, quantity: 0 });
    expect(inv.getSlot(7)).toEqual({ itemId: null, quantity: 0 });
    expect(inv.getUsedSlotsCount()).toBe(2);
  });

  it('EquipmentSystem.loadState 只恢复类型匹配的合法装备', () => {
    const eq = new EquipmentSystem(ITEM_CATALOG);
    eq.loadState({
      weapon: 'iron_sword',
      armor: 'cloth_robe',
      boots: 'iron_sword', // wrong slot type
      accessory1: 'not_an_item',
      accessory2: null,
    });
    expect(eq.getAllEquipped()).toEqual({
      weapon: 'iron_sword',
      armor: 'cloth_robe',
      boots: null,
      accessory1: null,
      accessory2: null,
    });
    expect(eq.getTotalStatBonus()).toEqual({ attack: 5, defense: 2, maxHp: 10 });
  });

  it('QuestSystem.completeQuest 可直接完成进行中任务并只触发一次事件', () => {
    const quest: QuestData = {
      id: 'q_test',
      name: '测试任务',
      description: '',
      type: 'main',
      stages: [{ id: 's1', description: '阶段一', objectives: [{ id: 'o1', type: 'talk', description: '', targetId: 'x', requiredCount: 1 }] }],
      rewards: { exp: 10, items: [] },
    };
    const qs = new QuestSystem([quest]);
    const listener = vi.fn();
    qs.on('quest_completed', listener);
    qs.acceptQuest('q_test');

    expect(qs.completeQuest('q_test')).toBe(true);
    expect(qs.completeQuest('q_test')).toBe(false);
    expect(qs.isQuestActive('q_test')).toBe(false);
    expect(qs.isQuestCompleted('q_test')).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toMatchObject({ questId: 'q_test', questName: '测试任务' });

    qs.loadState([], ['q_test']);
    expect(qs.isQuestCompleted('q_test')).toBe(true);
  });
});
