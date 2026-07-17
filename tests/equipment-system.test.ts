import { describe, it, expect, vi } from 'vitest';
import { EquipmentSystem } from '../src/systems/equipment-system';
import type { EquipmentSlot, ItemData } from '../src/types/inventory';

function createMockItemData(overrides: Partial<ItemData> = {}): ItemData {
  return {
    id: 'test_item',
    name: '测试物品',
    description: '用于测试的物品',
    category: 'material',
    iconColor: 0xffffff,
    maxStack: 1,
    ...overrides,
  };
}

const mockItems: ItemData[] = [
  createMockItemData({ id: 'iron_sword', name: '铁剑', category: 'equipment', equipmentType: 'weapon', stats: { attack: 10, critRate: 5 } }),
  createMockItemData({ id: 'iron_sword_copy', name: '铁剑·仿', category: 'equipment', equipmentType: 'weapon', stats: { attack: 10, critRate: 5 } }),
  createMockItemData({ id: 'steel_sword', name: '精钢剑', category: 'equipment', equipmentType: 'weapon', stats: { attack: 15, critRate: 5 } }),
  createMockItemData({ id: 'flame_sword', name: '烈焰剑', category: 'equipment', equipmentType: 'weapon', stats: { attack: 12, speed: 2 } }),
  createMockItemData({ id: 'leather_armor', name: '皮甲', category: 'equipment', equipmentType: 'armor', stats: { defense: 8, maxHp: 50 } }),
  createMockItemData({ id: 'swift_boots', name: '疾风靴', category: 'equipment', equipmentType: 'boots', stats: { speed: 3 } }),
  createMockItemData({ id: 'jade_ring', name: '玉戒指', category: 'equipment', equipmentType: 'accessory', stats: { maxMp: 20, critDamage: 10 } }),
  createMockItemData({ id: 'pearl_necklace', name: '珍珠项链', category: 'equipment', equipmentType: 'accessory', stats: { maxMp: 30 } }),
  createMockItemData({ id: 'agate_amulet', name: '玛瑙护符', category: 'equipment', equipmentType: 'accessory', stats: { defense: 2 } }),
  createMockItemData({ id: 'herb', name: '草药', category: 'material', maxStack: 99 }),
  createMockItemData({ id: 'broken_gear', name: '残破装备', category: 'equipment' }),
];

describe('EquipmentSystem', () => {
  it('装备武器后总属性加成应包含该装备属性', () => {
    const system = new EquipmentSystem(mockItems);

    const result = system.equip('iron_sword');

    expect(result).toEqual({ success: true, slot: 'weapon', previousItemId: null });
    expect(system.getTotalStatBonus()).toEqual({ attack: 10, critRate: 5 });
  });

  it('多个槽位的装备属性应正确叠加', () => {
    const system = new EquipmentSystem(mockItems);

    system.equip('iron_sword');
    system.equip('leather_armor');
    system.equip('swift_boots');
    system.equip('jade_ring');
    system.equip('pearl_necklace');

    expect(system.getTotalStatBonus()).toEqual({
      attack: 10,
      critRate: 5,
      defense: 8,
      maxHp: 50,
      speed: 3,
      maxMp: 50,
      critDamage: 10,
    });
  });

  it('卸下装备后其属性应从总加成中移除', () => {
    const system = new EquipmentSystem(mockItems);
    system.equip('iron_sword');
    system.equip('leather_armor');

    const result = system.unequip('weapon');

    expect(result).toEqual({ success: true, itemId: 'iron_sword' });
    expect(system.getTotalStatBonus()).toEqual({ defense: 8, maxHp: 50 });
  });

  it('更换同槽位装备时属性不应重复叠加', () => {
    const system = new EquipmentSystem(mockItems);
    system.equip('iron_sword');

    system.equip('steel_sword');

    expect(system.getEquipped('weapon')).toBe('steel_sword');
    expect(system.getTotalStatBonus()).toEqual({ attack: 15, critRate: 5 });
  });

  it('重复穿戴同一装备到同一槽位应幂等且不重复发事件', () => {
    const system = new EquipmentSystem(mockItems);
    const listener = vi.fn();
    system.on('equipment_changed', listener);

    const first = system.equip('iron_sword');
    const second = system.equip('iron_sword');

    expect(first).toEqual({ success: true, slot: 'weapon', previousItemId: null });
    expect(second).toEqual({ success: true, slot: 'weapon', previousItemId: 'iron_sword' });
    expect(listener).toHaveBeenCalledTimes(1);
    // 属性加成不应因重复穿戴而翻倍
    expect(system.getTotalStatBonus()).toEqual({ attack: 10, critRate: 5 });
  });

  it('饰品重复穿戴到同一槽位应幂等且不重复发事件', () => {
    const system = new EquipmentSystem(mockItems);
    const listener = vi.fn();
    system.on('equipment_changed', listener);

    system.equip('jade_ring'); // 自动进入 accessory1
    const again = system.equip('jade_ring', 'accessory1');

    expect(again).toEqual({ success: true, slot: 'accessory1', previousItemId: 'jade_ring' });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(system.getAllEquipped().accessory2).toBeNull();
    expect(system.getTotalStatBonus()).toEqual({ maxMp: 20, critDamage: 10 });
  });

  it('isSlotEquipped 对已装备槽位返回 true，空槽位返回 false', () => {
    const system = new EquipmentSystem(mockItems);

    expect(system.isSlotEquipped('weapon')).toBe(false);
    system.equip('iron_sword');
    expect(system.isSlotEquipped('weapon')).toBe(true);
    system.unequip('weapon');
    expect(system.isSlotEquipped('weapon')).toBe(false);
  });

  it('isSlotEquipped 对未知槽位应返回 false', () => {
    const system = new EquipmentSystem(mockItems);

    expect(system.isSlotEquipped('helmet' as EquipmentSlot)).toBe(false);
    expect(system.isSlotEquipped('' as EquipmentSlot)).toBe(false);

    system.equip('iron_sword');
    expect(system.isSlotEquipped('unknown_slot' as EquipmentSlot)).toBe(false);
  });

  it('装备到空槽位时 statChanges 为全部属性正值', () => {
    const system = new EquipmentSystem(mockItems);
    const listener = vi.fn();
    system.on('equipment_changed', listener);

    system.equip('iron_sword');

    expect(listener).toHaveBeenCalledWith({
      slot: 'weapon',
      oldItemId: null,
      newItemId: 'iron_sword',
      statChanges: { attack: 10, critRate: 5 },
    });
  });

  it('更换装备时 statChanges 为新旧差值且忽略零差值项', () => {
    const system = new EquipmentSystem(mockItems);
    const listener = vi.fn();
    system.on('equipment_changed', listener);
    system.equip('iron_sword');
    listener.mockClear();

    system.equip('steel_sword'); // attack 10->15，critRate 不变

    expect(listener).toHaveBeenCalledWith({
      slot: 'weapon',
      oldItemId: 'iron_sword',
      newItemId: 'steel_sword',
      statChanges: { attack: 5 },
    });
  });

  it('更换装备时 statChanges 应覆盖新增、减少与消失的属性', () => {
    const system = new EquipmentSystem(mockItems);
    const listener = vi.fn();
    system.on('equipment_changed', listener);
    system.equip('iron_sword'); // { attack: 10, critRate: 5 }
    listener.mockClear();

    system.equip('flame_sword'); // { attack: 12, speed: 2 }

    expect(listener).toHaveBeenCalledWith({
      slot: 'weapon',
      oldItemId: 'iron_sword',
      newItemId: 'flame_sword',
      statChanges: { attack: 2, critRate: -5, speed: 2 },
    });
  });

  it('卸下装备时 statChanges 为原装备属性的负值', () => {
    const system = new EquipmentSystem(mockItems);
    const listener = vi.fn();
    system.on('equipment_changed', listener);
    system.equip('jade_ring');
    listener.mockClear();

    system.unequip('accessory1');

    expect(listener).toHaveBeenCalledWith({
      slot: 'accessory1',
      oldItemId: 'jade_ring',
      newItemId: null,
      statChanges: { maxMp: -20, critDamage: -10 },
    });
  });

  it('更换为属性完全相同的装备时 statChanges 为空对象', () => {
    const system = new EquipmentSystem(mockItems);
    const listener = vi.fn();
    system.on('equipment_changed', listener);
    system.equip('iron_sword');
    listener.mockClear();

    system.equip('iron_sword_copy');

    expect(listener).toHaveBeenCalledWith({
      slot: 'weapon',
      oldItemId: 'iron_sword',
      newItemId: 'iron_sword_copy',
      statChanges: {},
    });
  });

  it('无法装备非装备类、缺少装备类型或不存在的物品', () => {
    const system = new EquipmentSystem(mockItems);
    const listener = vi.fn();
    system.on('equipment_changed', listener);

    expect(system.equip('herb')).toEqual({ success: false });
    expect(system.equip('broken_gear')).toEqual({ success: false });
    expect(system.equip('not_exist')).toEqual({ success: false });
    expect(system.getEquippedSlots()).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
  });

  it('饰品应依次填入空饰品位，全满时覆盖 accessory1', () => {
    const system = new EquipmentSystem(mockItems);

    expect(system.equip('jade_ring').slot).toBe('accessory1');
    expect(system.equip('pearl_necklace').slot).toBe('accessory2');
    const third = system.equip('agate_amulet');

    expect(third).toEqual({ success: true, slot: 'accessory1', previousItemId: 'jade_ring' });
    expect(system.getEquipped('accessory1')).toBe('agate_amulet');
    expect(system.getEquipped('accessory2')).toBe('pearl_necklace');
  });

  it('preferredSlot 合法时优先使用，非法时回退到类型默认槽位', () => {
    const system = new EquipmentSystem(mockItems);

    const necklace = system.equip('pearl_necklace', 'accessory2');
    const sword = system.equip('iron_sword', 'armor'); // 武器不能穿到 armor

    expect(necklace.slot).toBe('accessory2');
    expect(sword.slot).toBe('weapon');
    expect(system.getEquipped('weapon')).toBe('iron_sword');
    expect(system.getEquipped('armor')).toBeNull();
  });

  it('同一装备换槽时应先从旧槽位移除，属性只计算一份', () => {
    const system = new EquipmentSystem(mockItems);
    system.equip('jade_ring'); // accessory1

    const result = system.equip('jade_ring', 'accessory2');

    expect(result.success).toBe(true);
    expect(result.slot).toBe('accessory2');
    expect(system.getEquipped('accessory1')).toBeNull();
    expect(system.getEquipped('accessory2')).toBe('jade_ring');
    expect(system.getTotalStatBonus()).toEqual({ maxMp: 20, critDamage: 10 });
  });

  it('卸下空槽位应失败且不发事件', () => {
    const system = new EquipmentSystem(mockItems);
    const listener = vi.fn();
    system.on('equipment_changed', listener);

    expect(system.unequip('weapon')).toEqual({ success: false });
    expect(listener).not.toHaveBeenCalled();
  });

  it('getAllEquipped 与 getEquippedSlots 应反映当前穿戴状态', () => {
    const system = new EquipmentSystem(mockItems);

    expect(system.getAllEquipped()).toEqual({
      weapon: null,
      armor: null,
      boots: null,
      accessory1: null,
      accessory2: null,
    });

    system.equip('iron_sword');
    system.equip('jade_ring');

    expect(system.getAllEquipped()).toEqual({
      weapon: 'iron_sword',
      armor: null,
      boots: null,
      accessory1: 'jade_ring',
      accessory2: null,
    });
    expect(system.getEquippedSlots()).toEqual(['weapon', 'accessory1']);
  });

  it('getEquippedItemData 应返回槽位装备的物品数据', () => {
    const system = new EquipmentSystem(mockItems);

    expect(system.getEquippedItemData('weapon')).toBeUndefined();
    system.equip('iron_sword');
    expect(system.getEquippedItemData('weapon')?.name).toBe('铁剑');
  });

  it('loadItemData 应能补充物品数据', () => {
    const system = new EquipmentSystem();

    expect(system.equip('iron_sword').success).toBe(false);

    system.loadItemData(mockItems);
    expect(system.equip('iron_sword').success).toBe(true);
  });
});
