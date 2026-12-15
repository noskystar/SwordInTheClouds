import type { CraftingRecipe, ItemData } from '../types/inventory';
import itemsData from './items.json';
import weaponsData from './weapons.json';
import armorsData from './armors.json';
import accessoriesData from './accessories.json';
import recipesData from './recipes.json';

/**
 * Unified item catalogue: consumables/quest items from items.json plus
 * equipment definitions from weapons/armors/accessories. Inventory, equipment,
 * crafting, battle items and menus all consume the same source of truth.
 */
export const ITEM_CATALOG: ItemData[] = [
  ...(itemsData as ItemData[]),
  ...(weaponsData as ItemData[]),
  ...(armorsData as ItemData[]),
  ...(accessoriesData as ItemData[]),
];

export const CRAFTING_RECIPES: CraftingRecipe[] = recipesData as CraftingRecipe[];

export function getItemData(itemId: string): ItemData | undefined {
  return ITEM_CATALOG.find((item) => item.id === itemId);
}
