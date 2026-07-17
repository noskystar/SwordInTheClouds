import { describe, it, expect, vi } from 'vitest';
import { InventorySystem, INVENTORY_SIZE, DEFAULT_STACK_SIZE } from '../src/systems/inventory-system';
import type { ItemData } from '../src/types/inventory';

function createMockItemData(overrides: Partial<ItemData> = {}): ItemData {
  return {
    id: 'test_item',
    name: '测试物品',
    description: '用于测试的物品',
    category: 'material',
    iconColor: 0xffffff,
    maxStack: DEFAULT_STACK_SIZE,
    ...overrides,
  };
}

const mockItems: ItemData[] = [
  createMockItemData({ id: 'herb', name: '草药', category: 'material', maxStack: 99 }),
  createMockItemData({ id: 'potion', name: '生命药水', category: 'consumable', maxStack: 20, effect: { type: 'heal_hp', value: 50 } }),
  createMockItemData({ id: 'sword', name: '铁剑', category: 'equipment', maxStack: 1, equipmentType: 'weapon' }),
  createMockItemData({ id: 'ore', name: '铁矿石', category: 'material', maxStack: 50 }),
  createMockItemData({ id: 'scroll', name: '传送卷轴', category: 'consumable', maxStack: 10, effect: { type: 'buff', value: 10, duration: 60 } }),
];

describe('InventorySystem', () => {
  it('应能添加物品到空槽位', () => {
    const inv = new InventorySystem(mockItems);
    const result = inv.addItem('herb', 5);

    expect(result.success).toBe(true);
    expect(result.added).toBe(5);
    expect(result.remaining).toBe(0);
    expect(inv.getSlot(0)).toEqual({ itemId: 'herb', quantity: 5 });
  });

  it('应能堆叠物品到已有槽位', () => {
    const inv = new InventorySystem(mockItems);
    inv.addItem('herb', 5);
    const result = inv.addItem('herb', 3);

    expect(result.success).toBe(true);
    expect(result.added).toBe(3);
    expect(inv.getItemQuantity('herb')).toBe(8);
    expect(inv.getUsedSlotsCount()).toBe(1);
  });

  it('超出最大堆叠时应自动分配到新槽位', () => {
    const inv = new InventorySystem(mockItems);
    inv.addItem('herb', 90);
    const result = inv.addItem('herb', 20);

    expect(result.success).toBe(true);
    expect(result.added).toBe(20);
    expect(inv.getItemQuantity('herb')).toBe(110);
    expect(inv.getSlot(0)?.quantity).toBe(99);
    expect(inv.getSlot(1)?.quantity).toBe(11);
  });

  it('背包满时应部分添加', () => {
    const inv = new InventorySystem(mockItems);
    // 填满所有槽位，每个槽放1个 sword（maxStack=1）
    for (let i = 0; i < INVENTORY_SIZE; i++) {
      inv.addItem('sword', 1);
    }

    const result = inv.addItem('herb', 10);

    expect(result.success).toBe(false);
    expect(result.added).toBe(0);
    expect(result.remaining).toBe(10);
  });

  it('应能移除物品', () => {
    const inv = new InventorySystem(mockItems);
    inv.addItem('herb', 10);
    const result = inv.removeItem('herb', 4);

    expect(result.success).toBe(true);
    expect(result.removed).toBe(4);
    expect(inv.getItemQuantity('herb')).toBe(6);
  });

  it('应按槽位移除物品', () => {
    const inv = new InventorySystem(mockItems);
    inv.addItem('herb', 10);
    const result = inv.removeFromSlot(0, 3);

    expect(result.success).toBe(true);
    expect(result.removed).toBe(3);
    expect(inv.getSlot(0)?.quantity).toBe(7);
  });

  it('应能移动物品（堆叠同种物品）', () => {
    const inv = new InventorySystem(mockItems);
    inv.addItem('herb', 10);
    // 强制在第二个槽位放一些草药（模拟非连续堆叠场景）
    const slots = (inv as unknown as { slots: { itemId: string | null; quantity: number }[] }).slots;
    slots[1] = { itemId: 'herb', quantity: 5 };
    slots[0].quantity = 10;
    // 此时槽0有10，槽1有5
    const result = inv.moveItem(1, 0);

    expect(result).toBe(true);
    expect(inv.getSlot(0)?.quantity).toBe(15);
    expect(inv.getSlot(1)?.quantity).toBe(0);
    expect(inv.getSlot(1)?.itemId).toBeNull();
  });

  it('应能移动物品（交换不同物品）', () => {
    const inv = new InventorySystem(mockItems);
    inv.addItem('herb', 5);  // slot 0
    inv.addItem('ore', 3);   // slot 1

    const result = inv.moveItem(0, 1);

    expect(result).toBe(true);
    expect(inv.getSlot(0)).toEqual({ itemId: 'ore', quantity: 3 });
    expect(inv.getSlot(1)).toEqual({ itemId: 'herb', quantity: 5 });
  });

  it('应能使用消耗品', () => {
    const inv = new InventorySystem(mockItems);
    inv.addItem('potion', 3);
    const result = inv.useItem(0);

    expect(result.success).toBe(true);
    expect(result.consumed).toBe(true);
    expect(result.effect).toEqual({ type: 'heal_hp', value: 50 });
    expect(inv.getItemQuantity('potion')).toBe(2);
  });

  it('无法使用非消耗品', () => {
    const inv = new InventorySystem(mockItems);
    inv.addItem('sword', 1);
    const result = inv.useItem(0);

    expect(result.success).toBe(false);
    expect(result.consumed).toBe(false);
    expect(result.message).toBe('该物品无法使用');
    expect(inv.getItemQuantity('sword')).toBe(1);
  });

  it('应按类别筛选物品', () => {
    const inv = new InventorySystem(mockItems);
    inv.addItem('herb', 5);
    inv.addItem('potion', 2);
    inv.addItem('sword', 1);
    inv.addItem('ore', 10);
    inv.addItem('scroll', 1);

    const consumables = inv.getItemsByCategory('consumable');
    expect(consumables).toHaveLength(2);
    expect(consumables.map((i) => i.itemId)).toContain('potion');
    expect(consumables.map((i) => i.itemId)).toContain('scroll');

    const materials = inv.getItemsByCategory('material');
    expect(materials).toHaveLength(2);
    expect(materials.map((i) => i.itemId)).toContain('herb');
    expect(materials.map((i) => i.itemId)).toContain('ore');

    const equipment = inv.getItemsByCategory('equipment');
    expect(equipment).toHaveLength(1);
    expect(equipment[0].itemId).toBe('sword');
  });

  it('应能查找物品数量', () => {
    const inv = new InventorySystem(mockItems);
    inv.addItem('herb', 30);
    inv.addItem('herb', 40);

    expect(inv.getItemQuantity('herb')).toBe(70);
    expect(inv.getTotalQuantity('herb')).toBe(70);
    expect(inv.hasItem('herb', 70)).toBe(true);
    expect(inv.hasItem('herb', 71)).toBe(false);
  });

  it('添加未知物品应失败', () => {
    const inv = new InventorySystem(mockItems);
    const result = inv.addItem('unknown', 1);
    expect(result.success).toBe(false);
    expect(result.added).toBe(0);
  });

  it('移除超过可用数量的物品应失败', () => {
    const inv = new InventorySystem(mockItems);
    inv.addItem('herb', 5);
    const result = inv.removeItem('herb', 10);

    expect(result.success).toBe(false);
    expect(result.removed).toBe(0);
    expect(inv.getItemQuantity('herb')).toBe(5);
  });

  it('事件应在添加物品时触发', () => {
    const inv = new InventorySystem(mockItems);
    const listener = vi.fn();
    inv.on('item_added', listener);

    inv.addItem('herb', 5);
    expect(listener).toHaveBeenCalledWith({ itemId: 'herb', quantity: 5 });
  });
});
