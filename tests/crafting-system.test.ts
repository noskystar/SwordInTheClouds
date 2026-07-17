import { describe, it, expect, vi } from 'vitest';
import { CraftingSystem } from '../src/systems/crafting-system';
import { InventorySystem, INVENTORY_SIZE } from '../src/systems/inventory-system';
import type { CraftingRecipe, ItemData } from '../src/types/inventory';

const mockItems: ItemData[] = [
  { id: 'herb', name: '草药', description: '普通草药', category: 'material', iconColor: 0x00ff00, maxStack: 99 },
  { id: 'water', name: '清水', description: '一瓶清水', category: 'material', iconColor: 0x0000ff, maxStack: 99 },
  { id: 'potion', name: '生命药水', description: '恢复生命', category: 'consumable', iconColor: 0xff0000, maxStack: 20, effect: { type: 'heal_hp', value: 50 } },
  { id: 'sword', name: '铁剑', description: '铁制长剑', category: 'equipment', iconColor: 0x888888, maxStack: 1, equipmentType: 'weapon' },
  { id: 'ore', name: '铁矿石', description: '铁矿原石', category: 'material', iconColor: 0x555555, maxStack: 50 },
];

const mockRecipes: CraftingRecipe[] = [
  {
    id: 'recipe_potion',
    name: '生命药水配方',
    description: '用草药和清水制作生命药水',
    ingredients: [
      { itemId: 'herb', quantity: 3 },
      { itemId: 'water', quantity: 1 },
    ],
    outputItemId: 'potion',
    outputQuantity: 1,
  },
  {
    id: 'recipe_sword',
    name: '铁剑配方',
    description: '用铁矿石锻造铁剑',
    ingredients: [
      { itemId: 'ore', quantity: 5 },
    ],
    outputItemId: 'sword',
    outputQuantity: 1,
  },
];

describe('CraftingSystem', () => {
  it('材料充足时应成功合成', () => {
    const inv = new InventorySystem(mockItems);
    const crafting = new CraftingSystem(mockRecipes, mockItems);

    inv.addItem('herb', 6);
    inv.addItem('water', 2);

    const result = crafting.craft('recipe_potion', inv);

    expect(result.success).toBe(true);
    expect(result.outputItemId).toBe('potion');
    expect(result.outputQuantity).toBe(1);
    expect(inv.getItemQuantity('herb')).toBe(3);
    expect(inv.getItemQuantity('water')).toBe(1);
    expect(inv.getItemQuantity('potion')).toBe(1);
  });

  it('材料不足时应失败', () => {
    const inv = new InventorySystem(mockItems);
    const crafting = new CraftingSystem(mockRecipes, mockItems);

    inv.addItem('herb', 1);
    inv.addItem('water', 1);

    const result = crafting.craft('recipe_potion', inv);

    expect(result.success).toBe(false);
    expect(inv.getItemQuantity('herb')).toBe(1);
    expect(inv.getItemQuantity('water')).toBe(1);
    expect(inv.getItemQuantity('potion')).toBe(0);
  });

  it('合成后背包满导致输出无法放入时，材料应完整退回', () => {
    // 构造一个输出需要多个槽位、但消耗材料后释放的槽位不够的场景
    const inv = new InventorySystem(mockItems);
    // 填满所有48个槽位，每槽1把 sword（maxStack=1）
    for (let i = 0; i < INVENTORY_SIZE; i++) {
      inv.addItem('sword', 1);
    }
    // 移除1把剑，放入5个矿石（矿石堆叠到1个槽位）
    // 此时 47 swords + 5 ores = 48 slots，全满
    inv.removeItem('sword', 1);
    inv.addItem('ore', 5);

    // 修改配方输出为2个 sword：消耗 ore 只释放1个槽，但 sword x2 需要2个槽（maxStack=1）
    const recipesWithDoubleOutput: CraftingRecipe[] = [
      {
        id: 'recipe_sword_double',
        name: '铁剑配方（双倍）',
        description: '用铁矿石锻造两把铁剑',
        ingredients: [{ itemId: 'ore', quantity: 5 }],
        outputItemId: 'sword',
        outputQuantity: 2,
      },
    ];
    const crafting = new CraftingSystem(recipesWithDoubleOutput, mockItems);

    const result = crafting.craft('recipe_sword_double', inv);

    expect(result.success).toBe(false);
    // 关键回归测试：材料必须完整退回
    expect(inv.getItemQuantity('ore')).toBe(5);
    expect(inv.getItemQuantity('sword')).toBe(47);
  });

  it('应能获取可用配方列表', () => {
    const inv = new InventorySystem(mockItems);
    const crafting = new CraftingSystem(mockRecipes, mockItems);

    // 初始无材料
    expect(crafting.getAvailableRecipes(inv)).toHaveLength(0);

    // 只够做药水
    inv.addItem('herb', 3);
    inv.addItem('water', 1);
    expect(crafting.getAvailableRecipes(inv)).toHaveLength(1);
    expect(crafting.getAvailableRecipes(inv)[0].id).toBe('recipe_potion');

    // 也够了做剑
    inv.addItem('ore', 5);
    expect(crafting.getAvailableRecipes(inv)).toHaveLength(2);
  });

  it('canCraft 应正确判断材料是否充足', () => {
    const inv = new InventorySystem(mockItems);
    const crafting = new CraftingSystem(mockRecipes, mockItems);

    expect(crafting.canCraft('recipe_potion', inv)).toBe(false);

    inv.addItem('herb', 3);
    expect(crafting.canCraft('recipe_potion', inv)).toBe(false);

    inv.addItem('water', 1);
    expect(crafting.canCraft('recipe_potion', inv)).toBe(true);
  });

  it('未知配方应返回失败', () => {
    const inv = new InventorySystem(mockItems);
    const crafting = new CraftingSystem(mockRecipes, mockItems);

    const result = crafting.craft('unknown_recipe', inv);
    expect(result.success).toBe(false);
    expect(result.message).toBe('配方不存在');
  });

  it('合成应触发 item_crafted 事件', () => {
    const inv = new InventorySystem(mockItems);
    const crafting = new CraftingSystem(mockRecipes, mockItems);
    const listener = vi.fn();
    crafting.on('item_crafted', listener);

    inv.addItem('herb', 3);
    inv.addItem('water', 1);
    crafting.craft('recipe_potion', inv);

    expect(listener).toHaveBeenCalledTimes(1);
    const callArg = listener.mock.calls[0][0];
    expect(callArg.success).toBe(true);
    expect(callArg.outputItemId).toBe('potion');
  });
});
