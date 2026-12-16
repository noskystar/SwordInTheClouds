import type { Scene } from 'phaser';
import type { InventorySystem } from '../systems/inventory-system';
import type { EquipmentSystem } from '../systems/equipment-system';
import type { EquipmentSlot } from '../types/inventory';
import type { QuestSystem } from '../systems/quest-system';
import type { DayNightSystem } from '../systems/day-night-system';
import type { SettingsSystem } from '../systems/settings-system';
import type { PlayerProfile } from '../systems/player-profile';
import type { ItemData, CraftingRecipe } from '../types/inventory';
import type { DialogueData } from '../types/dialogue';
import { GAME_WIDTH, GAME_HEIGHT } from '../constants';
import { pinToScreen, uiTextStyle, UI_TEXT_RESOLUTION } from './text-style';
import { ITEM_CATALOG, CRAFTING_RECIPES } from '../data/item-catalog';
import { CraftingSystem } from '../systems/crafting-system';
import { getRealmDisplay, getSwordHeartRank } from '../systems/player-profile';
import {
  SWORD_HEART_SKILL_POOL,
  computeBondBonus,
  createRealmForLevel,
  getBondViews,
  getSwordHeartStatus,
} from '../systems/story-progression';
import skillsData from '../data/skills.json';
import chapter1Dialogue from '../data/dialogues/chapter1.json';

export interface PauseMenuStoryState {
  flags: Record<string, boolean | number | string>;
  affinity: Record<string, number>;
  choices: string[];
  morality: number;
  swordHeart: number;
}

export interface PauseMenuDeps {
  inventorySystem: InventorySystem;
  equipmentSystem: EquipmentSystem;
  questSystem: QuestSystem;
  dayNightSystem: DayNightSystem;
  settingsSystem: SettingsSystem;
  profile: PlayerProfile;
  getStory: () => PauseMenuStoryState;
  getAchievements?: () => { id: string; name: string; description: string; unlocked: boolean }[];
  getPosition: () => { x: number; y: number };
  currentMapName: () => string;
  onSave: () => void;
  exportSaveJSON: () => string | null;
  importSaveJSON: (json: string) => boolean;
  onOpen?: () => void;
  onClose?: () => void;
}

interface Clickable {
  x: number;
  y: number;
  w: number;
  h: number;
  onClick: () => void;
}

interface SkillInfo {
  id: string;
  name: string;
  description: string;
  mpCost: number;
  power: number;
  targetType: string;
  element: string;
  isUltimate?: boolean;
}

const TABS = ['状态', '背包', '装备', '技能', '任务', '因果簿', '合成', '设置', '存档', '羁绊', '剑心', '成就'];
/** 前 9 个为核心页签，保持原有 Tab 键循环行为；羁绊/剑心可用方向键、数字键与触摸进入。 */
const CORE_TAB_COUNT = 9;
const TAB_X = 20;
const TAB_Y = 34;
const TAB_W = 63;
const TAB_H = 24;
const TAB_GAP = 3;
const CONTENT_X = 24;
const CONTENT_Y = 66;
const CONTENT_W = 592;
const CONTENT_H = 274;

const SLOT_COLS = 8;
const SLOT_ROWS = 6;
const CELL = 31;
const CELL_GAP = 3;
const GRID_X = 32;
const GRID_Y = 95;

const EQUIP_SLOT_NAMES: Record<EquipmentSlot, string> = {
  weapon: '武器',
  armor: '衣服',
  boots: '鞋子',
  accessory1: '饰品一',
  accessory2: '饰品二',
};

const CATEGORY_NAMES: Record<string, string> = {
  consumable: '丹药 / 消耗品',
  equipment: '装备',
  material: '材料',
  quest: '剧情道具',
};

const AFFINITY_NAMES: Record<string, string> = {
  xiaohan: '萧寒',
  hongxiao: '红绡',
  moyan: '墨言',
  baizhi: '白芷',
  xuetuan: '雪团',
  yunshen: '云深子',
};

const ALL_SKILLS = skillsData as SkillInfo[];
const DIALOGUE = chapter1Dialogue as unknown as DialogueData;

/**
 * Full-screen pause menu.
 *
 * Rendering uses a single pinToScreen() container (so camera zoom never moves
 * it), while pointer and keyboard input are handled with plain DOM listeners
 * and explicit hit boxes in 640x360 screen coordinates. This avoids Phaser's
 * container hit-test quirks under a zoomed camera and keeps every tab/page
 * reliably clickable with mouse and touch.
 */
export class PauseMenu extends Phaser.GameObjects.Container {
  private deps: PauseMenuDeps;
  private craftingSystem: CraftingSystem;

  private overlay!: Phaser.GameObjects.Rectangle;
  private contentRoot!: Phaser.GameObjects.Container;
  private tabRects: Phaser.GameObjects.Rectangle[] = [];
  private tabTexts: Phaser.GameObjects.Text[] = [];
  private tabClickables: Clickable[] = [];
  private clickables: Clickable[] = [];

  private selectedTab = 0;
  private isOpen = false;
  private selectedSlot = 0;
  private selectedEquipIndex = 0;
  private selectedRecipeIndex = 0;
  private message = '';

  private destroyed = false;
  private readonly boundPointerDown = (event: PointerEvent): void => this.onPointerDown(event);
  private readonly boundKeyDown = (event: KeyboardEvent): void => this.onKeyDown(event);

  constructor(scene: Scene, deps: PauseMenuDeps) {
    super(scene, 0, 0);
    this.deps = deps;
    this.craftingSystem = new CraftingSystem(CRAFTING_RECIPES, ITEM_CATALOG);

    this.createBase();
    // Above the dialogue panel (depth 200) so opening the menu from a
    // conversation cleanly covers it.
    this.setDepth(300);
    this.setVisible(false);
    scene.add.existing(this);
    pinToScreen(scene, this, 0, 0);

    scene.game.canvas.addEventListener('pointerdown', this.boundPointerDown);
    window.addEventListener('keydown', this.boundKeyDown);
  }

  override destroy(fromScene?: boolean): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.scene?.game?.canvas) {
      this.scene.game.canvas.removeEventListener('pointerdown', this.boundPointerDown);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.boundKeyDown);
    }
    super.destroy(fromScene);
  }

  // ------------------------------------------------------------------ base

  private createBase(): void {
    this.overlay = this.scene.add.rectangle(GAME_WIDTH / 2, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, 0x050812, 0.965);
    this.add(this.overlay);

    this.addText(20, 9, '云深不知剑', 15, '#ffe08a', true);
    this.addText(120, 12, '· 行囊与因果', 10, '#7c8aa3');
    const closeHint = this.addText(GAME_WIDTH - 20, 11, 'Esc 关闭', 10, '#9aa7bd');
    closeHint.setOrigin(1, 0);

    for (let i = 0; i < TABS.length; i++) {
      // 核心 9 页沿用原布局（E2E 与既有手感不变）；新增「羁绊」「剑心」放在标题栏右侧空位。
      const isExtra = i >= CORE_TAB_COUNT;
      const x = isExtra ? 206 + (i - CORE_TAB_COUNT) * 66 : TAB_X + i * (TAB_W + TAB_GAP);
      const y = isExtra ? 6 : TAB_Y;
      const w = isExtra ? 60 : TAB_W;
      const h = isExtra ? 20 : TAB_H;
      const rect = this.scene.add.rectangle(x, y, w, h, 0x121c2f, 0.95);
      rect.setOrigin(0, 0);
      rect.setStrokeStyle(1, 0x2b3d5c);
      this.add(rect);
      this.tabRects.push(rect);

      const text = this.scene.add.text(x + w / 2, y + h / 2, TABS[i], uiTextStyle({
        fontSize: isExtra ? '10px' : '11px',
        color: '#aab4c7',
        resolution: UI_TEXT_RESOLUTION,
        padding: { x: 0, y: 0 },
      }));
      text.setOrigin(0.5);
      this.add(text);
      this.tabTexts.push(text);

      this.tabClickables.push({
        x,
        y,
        w,
        h,
        onClick: () => this.selectTab(i),
      });
    }

    this.contentRoot = this.scene.add.container(0, 0);
    this.add(this.contentRoot);

    const footer = this.scene.add.text(GAME_WIDTH / 2, 345, 'Tab / ←→ 切换页签    ↑↓ 选择    Enter 确认    Esc 关闭', uiTextStyle({
      fontSize: '9px',
      color: '#74819a',
      resolution: UI_TEXT_RESOLUTION,
      padding: { x: 0, y: 0 },
    }));
    footer.setOrigin(0.5, 0);
    this.add(footer);
  }

  private updateTabHighlight(): void {
    for (let i = 0; i < this.tabRects.length; i++) {
      const active = i === this.selectedTab;
      this.tabRects[i].setFillStyle(active ? 0x23456b : 0x121c2f, 0.96);
      this.tabRects[i].setStrokeStyle(1, active ? 0x7fc2ff : 0x2b3d5c);
      this.tabTexts[i].setColor(active ? '#ffffff' : '#aab4c7');
    }
  }

  private selectTab(index: number): void {
    if (!this.isOpen) return;
    const count = TABS.length;
    this.selectedTab = ((index % count) + count) % count;
    this.message = '';
    if (this.selectedTab === 1) {
      this.selectedSlot = Math.max(0, this.deps.inventorySystem.getSlots().findIndex((s) => s.itemId !== null));
    }
    if (this.selectedTab === 2) this.selectedEquipIndex = 0;
    if (this.selectedTab === 6) this.selectedRecipeIndex = 0;
    this.refresh();
  }

  // --------------------------------------------------------------- helpers

  private addText(
    x: number,
    y: number,
    text: string,
    size: number,
    color: string,
    bold = false,
    wrapWidth?: number
  ): Phaser.GameObjects.Text {
    const style = uiTextStyle({
      fontSize: size + 'px',
      color,
      resolution: UI_TEXT_RESOLUTION,
      padding: { x: 0, y: 0 },
      ...(bold ? { fontStyle: 'bold' } : {}),
      ...(wrapWidth ? { wordWrap: { width: wrapWidth, useAdvancedWrap: true } } : {}),
    });
    const obj = this.scene.add.text(x, y, text, style);
    if (this.contentRoot) this.contentRoot.add(obj);
    else this.add(obj);
    return obj;
  }

  private addRect(
    x: number,
    y: number,
    w: number,
    h: number,
    fill: number,
    alpha = 1,
    stroke?: number,
    strokeAlpha = 0.9
  ): Phaser.GameObjects.Rectangle {
    const rect = this.scene.add.rectangle(x, y, w, h, fill, alpha);
    rect.setOrigin(0, 0);
    if (stroke !== undefined) rect.setStrokeStyle(1, stroke, strokeAlpha);
    this.contentRoot.add(rect);
    return rect;
  }

  private addButton(
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    onClick: () => void,
    color = 0x1d3a5c,
    border = 0x4a90d9
  ): void {
    this.addRect(x, y, w, h, color, 0.96, border);
    const text = this.addText(x + w / 2, y + h / 2, label, 11, '#ffffff', true);
    text.setOrigin(0.5);
    this.clickables.push({ x, y, w, h, onClick });
  }

  private refresh(): void {
    this.clickables = [...this.tabClickables];
    this.contentRoot.removeAll(true);
    this.updateTabHighlight();

    this.addRect(CONTENT_X, CONTENT_Y, CONTENT_W, CONTENT_H, 0x0a1120, 0.92, 0x253550);

    switch (this.selectedTab) {
      case 0: this.renderStatus(); break;
      case 1: this.renderInventory(); break;
      case 2: this.renderEquipment(); break;
      case 3: this.renderSkills(); break;
      case 4: this.renderQuests(); break;
      case 5: this.renderCausality(); break;
      case 6: this.renderCrafting(); break;
      case 7: this.renderSettings(); break;
      case 8: this.renderSave(); break;
      case 9: this.renderBonds(); break;
      case 10: this.renderSwordHeart(); break;
      case 11: this.renderAchievements(); break;
    }
  }

  // --------------------------------------------------------------- status

  private renderStatus(): void {
    const p = this.deps.profile;
    const bonus = this.deps.equipmentSystem.getTotalStatBonus();
    const story = this.deps.getStory();
    const pos = this.deps.getPosition();
    const time = Math.floor(this.deps.dayNightSystem.getTime());
    const phase = this.deps.dayNightSystem.getPhaseName();
    const expText = p.level >= 20 ? '已满级' : `${p.exp}/${p.expToNext}`;

    const leftLines: [string, string][] = [
      ['姓名', `${p.name}    Lv.${p.level}`],
      ['境界', getRealmDisplay(p)],
      ['修为', expText],
      ['生命', `${p.hp}/${p.maxHp}`],
      ['灵力', `${p.mp}/${p.maxMp}`],
      ['攻击', `${p.attack + (bonus.attack ?? 0)}  (${p.attack}${bonus.attack ? ` + ${bonus.attack}` : ''})`],
      ['防御', `${p.defense + (bonus.defense ?? 0)}  (${p.defense}${bonus.defense ? ` + ${bonus.defense}` : ''})`],
      ['身法', `${p.speed + (bonus.speed ?? 0)}`],
      ['暴击', `${Math.round(p.critRate * 100)}%  /  暴伤 ${Math.round(p.critDamage * 100)}%`],
    ];

    let y = 80;
    for (const [label, value] of leftLines) {
      this.addText(36, y, label, 11, '#7fa7d6', true);
      this.addText(96, y, value, 11, '#edf2fa');
      y += 19;
    }

    const rightX = 338;
    let ry = 80;
    this.addText(rightX, ry, '—— 剑心与因果 ——', 11, '#ffe08a', true);
    ry += 21;
    this.addText(rightX, ry, `剑心 ${story.swordHeart}/100 · ${getSwordHeartRank(story.swordHeart)}`, 11, '#edf2fa');
    ry += 18;
    const moralTone = story.morality >= 30 ? '正道' : story.morality <= -11 ? '魔道' : '中立';
    this.addText(rightX, ry, `道德 ${story.morality} · ${moralTone}`, 11, '#edf2fa');
    ry += 21;
    this.addText(rightX, ry, '—— 同行羁绊 ——', 11, '#ffe08a', true);
    ry += 20;
    const affinityEntries = Object.entries(story.affinity);
    if (affinityEntries.length === 0) {
      this.addText(rightX, ry, '尚未与同门结下羁绊', 10, '#8997ad');
      ry += 15;
    } else {
      for (const [id, value] of affinityEntries.slice(0, 7)) {
        const name = AFFINITY_NAMES[id] ?? id;
        this.addText(rightX, ry, `${name}`, 10, '#cbd6e7');
        this.addText(rightX + 220, ry, `${value > 0 ? '+' : ''}${value}`, 10, value >= 0 ? '#8fd694' : '#e08a8a');
        ry += 15;
      }
    }
    ry += 8;
    this.addText(rightX, ry, '—— 当前位置 ——', 11, '#ffe08a', true);
    ry += 20;
    this.addText(rightX, ry, `${this.deps.currentMapName()}  (${Math.round(pos.x)}, ${Math.round(pos.y)})`, 10, '#cbd6e7');
    ry += 16;
    this.addText(rightX, ry, `时辰 ${time} · ${phase}`, 10, '#cbd6e7');
  }

  // ------------------------------------------------------------- inventory

  private renderInventory(): void {
    const inv = this.deps.inventorySystem;
    const slots = inv.getSlots();
    const used = inv.getUsedSlotsCount();
    this.addText(34, 74, `背包  ${used}/48`, 12, '#ffe08a', true);
    this.addText(572, 76, '点击选中 · 方向键移动 · Enter 使用/装备', 9, '#8393ac').setOrigin(1, 0);

    for (let i = 0; i < SLOT_COLS * SLOT_ROWS; i++) {
      const col = i % SLOT_COLS;
      const row = Math.floor(i / SLOT_COLS);
      const x = GRID_X + col * (CELL + CELL_GAP);
      const y = GRID_Y + row * (CELL + CELL_GAP);
      const slot = slots[i];
      const item = slot?.itemId ? inv.getItemData(slot.itemId) : undefined;
      const selected = i === this.selectedSlot;

      const fill = item ? item.iconColor : 0x121c2f;
      const rect = this.addRect(
        x,
        y,
        CELL,
        CELL,
        fill,
        item ? 0.55 : 0.9,
        selected ? 0xffd166 : item ? 0x4a79b0 : 0x26364f,
        selected ? 1 : 0.85
      );
      if (selected) rect.setStrokeStyle(2, 0xffd166);

      if (item && slot) {
        this.addText(x + CELL / 2, y + 8, item.name.slice(0, 2), 9, '#ffffff', true).setOrigin(0.5, 0);
        const qty = this.addText(x + CELL - 3, y + CELL - 2, `${slot.quantity}`, 8, '#ffffff');
        qty.setOrigin(1, 1);
      }
      this.clickables.push({
        x,
        y,
        w: CELL,
        h: CELL,
        onClick: () => {
          this.selectedSlot = i;
          this.refresh();
        },
      });
    }

    // detail panel
    const dx = 318;
    const dw = 282;
    this.addRect(dx, 86, dw, 222, 0x0d1628, 0.95, 0x2b3d5c);
    const slot = slots[this.selectedSlot];
    const item = slot?.itemId ? inv.getItemData(slot.itemId) : undefined;
    if (!item || !slot) {
      this.addText(dx + 16, 100, '空槽位', 12, '#6f7e96');
      this.addText(dx + 16, 124, '选择左侧物品查看详情。', 10, '#7d8ba3');
      return;
    }

    this.addText(dx + 16, 98, item.name, 13, '#ffe08a', true);
    this.addText(dx + 16, 119, `${CATEGORY_NAMES[item.category] ?? item.category}  ·  持有 ${slot.quantity}`, 9, '#8fa3be');
    this.addText(dx + 16, 140, item.description, 10, '#d6deea', false, dw - 32);

    let infoY = 196;
    if (item.stats) {
      const statNames: Record<string, string> = {
        attack: '攻击', defense: '防御', speed: '身法', maxHp: '生命上限',
        maxMp: '灵力上限', critRate: '暴击率', critDamage: '暴击伤害',
      };
      const parts = Object.entries(item.stats).map(([key, value]) => {
        const v = key === 'critRate' || key === 'critDamage' ? `${Math.round((value ?? 0) * 100)}%` : `${value}`;
        return `${statNames[key] ?? key}+${v}`;
      });
      this.addText(dx + 16, infoY, `属性：${parts.join('  ')}`, 10, '#9fd0ff', false, dw - 32);
      infoY += 18;
    } else if (item.effect) {
      const effectLabel = item.effect.type === 'heal_hp' ? `恢复生命 ${item.effect.value}` :
        item.effect.type === 'heal_mp' ? `恢复灵力 ${item.effect.value}` : '临时增益';
      this.addText(dx + 16, infoY, `效果：${effectLabel}`, 10, '#9fd0ff');
      infoY += 18;
    }

    const equippedSlot = this.findEquippedSlot(item.id);
    if (item.category === 'consumable') {
      this.addButton(dx + 16, 278, 120, 24, '使用', () => this.useSelectedSlot());
    } else if (item.category === 'equipment') {
      this.addButton(dx + 16, 278, 120, 24, equippedSlot ? '卸下装备' : '装备', () => this.useSelectedSlot());
      if (equippedSlot) {
        this.addText(dx + 144, 285, `已装备于 ${EQUIP_SLOT_NAMES[equippedSlot]}`, 9, '#8fd694');
      }
    } else {
      this.addText(dx + 16, 283, '剧情 / 材料道具，无法直接使用', 9, '#7d8ba3');
    }

    if (this.message) {
      this.addText(dx + 16, 306, this.message, 9, '#ffd166', false, dw - 32);
    }
  }

  private useSelectedSlot(): void {
    const inv = this.deps.inventorySystem;
    const slot = inv.getSlot(this.selectedSlot);
    if (!slot?.itemId) return;
    const item = inv.getItemData(slot.itemId);
    if (!item) return;
    const p = this.deps.profile;

    if (item.category === 'consumable' && item.effect) {
      if (item.effect.type === 'heal_hp' && p.hp >= p.maxHp) {
        this.message = '生命已满，无需使用。';
      } else if (item.effect.type === 'heal_mp' && p.mp >= p.maxMp) {
        this.message = '灵力已满，无需使用。';
      } else {
        const beforeHp = p.hp;
        const beforeMp = p.mp;
        const result = inv.useItem(this.selectedSlot);
        if (result.success && result.effect) {
          if (result.effect.type === 'heal_hp') {
            p.hp = Math.min(p.maxHp, p.hp + result.effect.value);
            this.message = `使用 ${item.name}，恢复 ${p.hp - beforeHp} 点生命。`;
          } else if (result.effect.type === 'heal_mp') {
            p.mp = Math.min(p.maxMp, p.mp + result.effect.value);
            this.message = `使用 ${item.name}，恢复 ${p.mp - beforeMp} 点灵力。`;
          } else {
            p.mp = Math.min(p.maxMp, p.mp + result.effect.value);
            this.message = `使用 ${item.name}。`;
          }
          this.deps.onSave();
        } else {
          this.message = result.message;
        }
      }
      this.refresh();
      return;
    }

    if (item.category === 'equipment') {
      const equippedSlot = this.findEquippedSlot(item.id);
      if (equippedSlot) {
        this.deps.equipmentSystem.unequip(equippedSlot);
        this.message = `卸下 ${item.name}。`;
      } else {
        const result = this.deps.equipmentSystem.equip(item.id);
        this.message = result.success ? `装备 ${item.name}。` : '无法装备该物品。';
      }
      p.hp = Math.min(p.hp, p.maxHp);
      p.mp = Math.min(p.mp, p.maxMp);
      this.deps.onSave();
      this.refresh();
      return;
    }
    this.message = '该物品无法直接使用。';
    this.refresh();
  }

  private findEquippedSlot(itemId: string): EquipmentSlot | null {
    const all = this.deps.equipmentSystem.getAllEquipped();
    for (const slot of Object.keys(all) as EquipmentSlot[]) {
      if (all[slot] === itemId) return slot;
    }
    return null;
  }

  // ------------------------------------------------------------- equipment

  private getEquipmentBagItems(): { itemId: string; item: ItemData; quantity: number }[] {
    const inv = this.deps.inventorySystem;
    const result: { itemId: string; item: ItemData; quantity: number }[] = [];
    for (const slot of inv.getSlots()) {
      if (!slot.itemId || slot.quantity <= 0) continue;
      const item = inv.getItemData(slot.itemId);
      if (item?.category === 'equipment') {
        result.push({ itemId: item.id, item, quantity: slot.quantity });
      }
    }
    return result;
  }

  private renderEquipment(): void {
    const eq = this.deps.equipmentSystem;
    const equipped = eq.getAllEquipped();
    const bonus = eq.getTotalStatBonus();
    this.addText(34, 74, '当前装备', 12, '#ffe08a', true);

    const slots: EquipmentSlot[] = ['weapon', 'armor', 'boots', 'accessory1', 'accessory2'];
    let sy = 96;
    for (const slot of slots) {
      const itemId = equipped[slot];
      const item = itemId ? this.deps.inventorySystem.getItemData(itemId) : undefined;
      this.addRect(34, sy, 258, 26, item ? 0x16263e : 0x0e1728, 0.9, item ? 0x4a79b0 : 0x24344d);
      this.addText(44, sy + 7, EQUIP_SLOT_NAMES[slot], 10, '#7fa7d6', true);
      this.addText(104, sy + 7, item ? item.name : '— 空 —', 10, item ? '#edf2fa' : '#63738d');
      if (item) {
        this.clickables.push({
          x: 34, y: sy, w: 258, h: 26,
          onClick: () => {
            eq.unequip(slot);
            this.message = `卸下 ${item.name}。`;
            this.deps.onSave();
            this.refresh();
          },
        });
      }
      sy += 32;
    }

    const bonusText = Object.entries(bonus)
      .map(([key, value]) => `${key}+${value}`)
      .join('  ') || '无';
    this.addText(34, 264, '装备总加成', 10, '#7fa7d6', true);
    this.addText(34, 280, bonusText, 9, '#cbd6e7', false, 258);
    if (this.message) this.addText(34, 304, this.message, 9, '#ffd166', false, 258);

    // eligible items list on the right
    this.addText(318, 74, '可更换装备', 12, '#ffe08a', true);
    const bag = this.getEquipmentBagItems();
    this.selectedEquipIndex = Math.min(this.selectedEquipIndex, Math.max(0, bag.length - 1));
    if (bag.length === 0) {
      this.addText(330, 102, '行囊中没有可用装备。', 10, '#7d8ba3');
      return;
    }
    let by = 94;
    for (let i = 0; i < bag.length && i < 8; i++) {
      const { item } = bag[i];
      const equippedSlot = this.findEquippedSlot(item.id);
      const selected = i === this.selectedEquipIndex;
      this.addRect(318, by, 282, 28, selected ? 0x1d3a5c : 0x101b2d, 0.95, selected ? 0xffd166 : 0x2b3d5c);
      this.addText(328, by + 8, item.name, 10, equippedSlot ? '#8fd694' : '#edf2fa', true);
      this.addText(500, by + 9, equippedSlot ? '已装备' : '可装备', 9, equippedSlot ? '#8fd694' : '#8fa3be');
      this.clickables.push({
        x: 318, y: by, w: 282, h: 28,
        onClick: () => {
          this.selectedEquipIndex = i;
          this.toggleEquipByIndex();
        },
      });
      by += 31;
    }
  }

  private toggleEquipByIndex(): void {
    const bag = this.getEquipmentBagItems();
    const choice = bag[this.selectedEquipIndex];
    if (!choice) return;
    const equippedSlot = this.findEquippedSlot(choice.item.id);
    if (equippedSlot) {
      this.deps.equipmentSystem.unequip(equippedSlot);
      this.message = `卸下 ${choice.item.name}。`;
    } else {
      const result = this.deps.equipmentSystem.equip(choice.item.id);
      this.message = result.success ? `装备 ${choice.item.name}。` : '无法装备该物品。';
    }
    this.deps.onSave();
    this.refresh();
  }

  // ---------------------------------------------------------------- skills

  private renderSkills(): void {
    const p = this.deps.profile;
    const story = this.deps.getStory();
    this.addText(34, 74, `已掌握剑诀  ·  剑心 ${story.swordHeart}/100（${getSwordHeartRank(story.swordHeart)}）`, 12, '#ffe08a', true);

    let y = 100;
    const known = [...new Set([...p.skills, 'life_sword'])];
    for (const skillId of known) {
      const skill = ALL_SKILLS.find((s) => s.id === skillId);
      if (!skill) continue;
      const unlocked = skillId === 'life_sword' ? '剑意满 100 时可释放' : `消耗 ${skill.mpCost} 灵力`;
      this.addRect(34, y, 564, 36, 0x101b2d, 0.9, 0x2b3d5c);
      this.addText(46, y + 6, skill.name, 11, skill.isUltimate ? '#ffb86b' : '#edf2fa', true);
      this.addText(200, y + 8, unlocked, 9, '#8fa3be');
      this.addText(446, y + 8, `威力 ${skill.power}`, 9, '#9fd0ff');
      this.addText(46, y + 21, skill.description, 9, '#aab8ca');
      y += 42;
    }
    y += 6;
    this.addText(34, y, '提示：战斗中在「剑诀」菜单消耗灵力施展；剑意槽满 100 后可释放本命剑招。', 9, '#8393ac', false, 560);
  }

  // --------------------------------------------------------------- quests

  private renderQuests(): void {
    const active = this.deps.questSystem.getActiveQuests();
    const completed = this.deps.questSystem.getCompletedQuests();
    this.addText(34, 74, `进行中的任务 (${active.length})`, 12, '#ffe08a', true);
    let y = 98;
    if (active.length === 0) {
      this.addText(46, y, '暂无进行中的任务', 10, '#7d8ba3');
      y += 20;
    }
    for (const aq of active) {
      const q = this.deps.questSystem.getQuestData(aq.questId);
      if (!q) continue;
      this.addText(40, y, `${q.type === 'main' ? '【主线】' : '【支线】'}${q.name}`, 11, '#9fd0ff', true);
      y += 17;
      const stage = q.stages[aq.currentStageIndex];
      if (stage) {
        this.addText(54, y, stage.description, 10, '#edf2fa');
        y += 16;
        for (const obj of stage.objectives) {
          const progress = aq.objectiveProgress[obj.id] ?? 0;
          const done = progress >= obj.requiredCount;
          this.addText(60, y, `${done ? '✓' : '·'} ${obj.description}  ${Math.min(progress, obj.requiredCount)}/${obj.requiredCount}`, 9, done ? '#8fd694' : '#aab8ca');
          y += 14;
        }
      }
      y += 6;
    }

    y = Math.max(y + 4, 250);
    this.addText(34, y, `已完成 (${completed.length})`, 12, '#8fd694', true);
    y += 20;
    for (const qid of completed.slice(-5)) {
      const q = this.deps.questSystem.getQuestData(qid);
      this.addText(46, y, `✓ ${q?.name ?? qid}`, 10, '#8fa3be');
      y += 15;
    }
  }

  // ------------------------------------------------------------- causality

  private renderCausality(): void {
    const story = this.deps.getStory();
    this.addText(34, 74, '因果簿', 12, '#ffe08a', true);
    const moralTone = story.morality >= 30 ? '心向正道' : story.morality <= -11 ? '渐入魔道' : '不偏不倚';
    this.addText(110, 77, `道德 ${story.morality} · ${moralTone}    剑心 ${story.swordHeart}/100`, 9, '#aab8ca');

    let y = 98;
    this.addText(34, y, '—— 因果抉择 ——', 10, '#7fa7d6', true);
    y += 19;
    const entries = story.choices.slice(-6);
    if (entries.length === 0) {
      this.addText(46, y, '尚未做出重要抉择。', 9, '#7d8ba3');
      y += 16;
    }
    for (const key of entries) {
      const [dialogueId, nodeId, optionId] = key.split(':');
      const node = dialogueId === 'chapter1' ? DIALOGUE.nodes[nodeId] : undefined;
      const option = node?.options.find((o) => o.id === optionId);
      if (!node || !option) {
        this.addText(46, y, `· ${optionId}`, 9, '#cbd6e7');
        y += 15;
        continue;
      }
      const speaker = node.speaker && node.speaker !== '旁白' ? `【${node.speaker}】` : '';
      this.addText(46, y, `${speaker}${option.text}`, 9, '#cbd6e7', false, 548);
      y += 16;
      if (y > 286) break;
    }

    if (story.choices.length > entries.length) {
      this.addText(46, Math.min(y, 304), `…… 共记录 ${story.choices.length} 次抉择`, 8, '#63738d');
    }

    const affinityEntries = Object.entries(story.affinity);
    if (affinityEntries.length > 0) {
      const affinityText = affinityEntries
        .map(([id, val]) => `${AFFINITY_NAMES[id] ?? id} ${val > 0 ? '+' : ''}${val}`)
        .join('   ');
      this.addText(34, 318, `羁绊：${affinityText}`, 8, '#8fa3be');
    }
  }

  // ------------------------------------------------------------- crafting

  private renderCrafting(): void {
    const inv = this.deps.inventorySystem;
    const recipes = this.craftingSystem.getAllRecipes();
    this.selectedRecipeIndex = Math.min(this.selectedRecipeIndex, Math.max(0, recipes.length - 1));
    this.addText(34, 74, '丹炉与锻造台', 12, '#ffe08a', true);
    this.addText(570, 76, '↑↓ 选择 · Enter 炼制 · 点击配方', 9, '#8393ac').setOrigin(1, 0);

    const rowH = 38;
    let y = 96;
    for (let i = 0; i < recipes.length; i++) {
      const recipe = recipes[i];
      const selected = i === this.selectedRecipeIndex;
      const canCraft = this.craftingSystem.canCraft(recipe.id, inv);
      this.addRect(34, y, 564, rowH - 3, selected ? 0x1d3a5c : 0x101b2d, 0.94, selected ? 0xffd166 : 0x2b3d5c);
      const outItem = inv.getItemData(recipe.outputItemId);
      this.addText(46, y + 6, recipe.name, 11, canCraft ? '#edf2fa' : '#aab8ca', true);
      this.addText(260, y + 8, `→ ${outItem?.name ?? recipe.outputItemId} x${recipe.outputQuantity}`, 9, '#9fd0ff');
      const ingredients = recipe.ingredients.map((ing) => {
        const ingredient = inv.getItemData(ing.itemId);
        const has = inv.getItemQuantity(ing.itemId);
        return `${ingredient?.name ?? ing.itemId} ${has}/${ing.quantity}`;
      }).join('   ');
      this.addText(46, y + 21, `材料：${ingredients}`, 9, canCraft ? '#8fd694' : '#d99a8a');
      this.clickables.push({
        x: 34, y, w: 564, h: rowH - 3,
        onClick: () => {
          this.selectedRecipeIndex = i;
          this.refresh();
        },
      });
      y += rowH;
    }

    const recipe = recipes[this.selectedRecipeIndex];
    if (recipe) {
      this.addText(34, 296, recipe.description, 9, '#aab8ca', false, 420);
      this.addButton(474, 292, 124, 26, '炼制', () => this.craftSelected());
    }
    if (this.message) this.addText(34, 320, this.message, 9, '#ffd166', false, 560);
  }

  private craftSelected(): void {
    const recipes = this.craftingSystem.getAllRecipes();
    const recipe: CraftingRecipe | undefined = recipes[this.selectedRecipeIndex];
    if (!recipe) return;
    const result = this.craftingSystem.craft(recipe.id, this.deps.inventorySystem);
    this.message = result.message;
    if (result.success) this.deps.onSave();
    this.refresh();
  }

  // ------------------------------------------------------------- settings

  private renderSettings(): void {
    const settings = this.deps.settingsSystem.getSettings();
    this.addText(34, 74, '设置', 12, '#ffe08a', true);
    this.addText(94, 77, '更改即时生效并保存到本机', 9, '#8393ac');

    const volumeRows: { label: string; key: 'masterVolume' | 'musicVolume' | 'sfxVolume' }[] = [
      { label: '主音量', key: 'masterVolume' },
      { label: '音乐音量', key: 'musicVolume' },
      { label: '音效音量', key: 'sfxVolume' },
    ];
    let y = 102;
    for (const row of volumeRows) {
      const value = settings[row.key];
      this.addText(40, y + 5, row.label, 11, '#edf2fa');
      this.addButton(140, y, 26, 24, '−', () => {
        this.deps.settingsSystem.set(row.key, Math.max(0, Math.round((value - 0.1) * 10) / 10));
        this.refresh();
      });
      this.addText(202, y + 5, `${Math.round(value * 100)}%`, 11, '#ffe08a', true);
      this.addButton(244, y, 26, 24, '+', () => {
        this.deps.settingsSystem.set(row.key, Math.min(1, Math.round((value + 0.1) * 10) / 10));
        this.refresh();
      });
      this.addRect(174, y + 12, 24, 2, 0x4a90d9, 0.2);
      y += 34;
    }

    const speedRows: { label: string; key: 'textSpeed' | 'battleSpeed'; choices: string[] }[] = [
      { label: '文字速度', key: 'textSpeed', choices: ['慢', '中', '快'] },
      { label: '战斗速度', key: 'battleSpeed', choices: ['慢', '中', '快'] },
    ];
    y += 8;
    for (const row of speedRows) {
      this.addText(40, y + 5, row.label, 11, '#edf2fa');
      for (let j = 0; j < row.choices.length; j++) {
        const x = 140 + j * 58;
        const active = settings[row.key] === j;
        this.addButton(
          x,
          y,
          52,
          24,
          row.choices[j],
          () => {
            this.deps.settingsSystem.set(row.key, j);
            this.refresh();
          },
          active ? 0x1d3a5c : 0x101b2d,
          active ? 0xffd166 : 0x2b3d5c
        );
      }
      y += 34;
    }

    this.addButton(40, y + 8, 120, 26, '恢复默认', () => {
      this.deps.settingsSystem.reset();
      this.refresh();
    }, 0x3a2a1d, 0xc08a4a);
    this.addText(180, y + 15, '文字速度影响对话逐字显示，战斗速度影响行动节奏。', 9, '#8393ac');
  }

  // ----------------------------------------------------------------- save

  private renderSave(): void {
    const p = this.deps.profile;
    this.addText(34, 74, '存档', 12, '#ffe08a', true);
    this.addText(84, 77, '自动存档 + 手动存档 + JSON 导入导出', 9, '#8393ac');

    this.addRect(34, 98, 564, 76, 0x101b2d, 0.92, 0x2b3d5c);
    this.addText(48, 110, `自动存档：已开启（每 5 秒、剧情抉择、切换地图、战斗结算时写入本地）`, 10, '#edf2fa');
    this.addText(48, 130, `当前进度：${p.name} Lv.${p.level} · ${getRealmDisplay(p)} · ${this.deps.currentMapName()}`, 10, '#cbd6e7');
    this.addText(48, 150, `生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`, 9, '#8393ac');

    let y = 192;
    this.addButton(34, y, 170, 30, '立即存档', () => {
      this.deps.onSave();
      this.message = '已手动存档。';
      this.refresh();
    });
    this.addButton(220, y, 170, 30, '导出 JSON', () => {
      const json = this.deps.exportSaveJSON();
      if (!json) {
        this.message = '当前没有可导出的存档。';
      } else {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `sword-in-the-clouds-save-${Date.now()}.json`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
        this.message = '已导出存档 JSON 文件。';
      }
      this.refresh();
    });
    this.addButton(406, y, 192, 30, '导入 JSON 存档', () => {
      this.promptImportSave();
    });
    y += 44;

    this.addButton(34, y, 170, 28, '返回标题画面', () => {
      this.close();
      this.deps.onSave();
      this.scene.scene.start('TitleScene');
    }, 0x2d1f2a, 0x9b6a80);

    this.addText(34, 298, '导入存档会覆盖当前进度；导出的 JSON 可在另一台设备上导入继续游戏。', 9, '#8393ac', false, 560);
    if (this.message) this.addText(34, 318, this.message, 10, '#ffd166', false, 560);
  }

  private promptImportSave(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) {
        input.remove();
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const text = typeof reader.result === 'string' ? reader.result : '';
        const ok = this.deps.importSaveJSON(text);
        if (ok) {
          this.message = '导入成功，正在读取存档…';
        } else {
          this.message = '存档文件无效或已损坏。';
          this.refresh();
        }
        input.remove();
      };
      reader.onerror = () => {
        this.message = '读取存档文件失败。';
        this.refresh();
        input.remove();
      };
      reader.readAsText(file);
    });
    // Defer out of the canvas pointerdown handler: calling input.click()
    // synchronously from there can be swallowed by the browser (canvas
    // pointer capture / preventDefault), while the deferred click reliably
    // opens the picker for both mouse and touch.
    window.setTimeout(() => input.click(), 0);
  }

  // --------------------------------------------------------------- bonds

  private renderBonds(): void {
    const story = this.deps.getStory();
    const views = getBondViews(story.affinity);
    const bonus = computeBondBonus(story.affinity);
    this.addText(34, 74, '羁绊 · 同门与因果', 12, '#ffe08a', true);
    this.addText(
      572,
      76,
      `羁绊加成 攻+${bonus.attack} 防+${bonus.defense} 生命+${bonus.maxHp} 灵力+${bonus.maxMp} 暴击+${Math.round(bonus.critRate * 100)}%`,
      8,
      '#9fd0ff'
    ).setOrigin(1, 0);

    views.forEach((bond, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 32 + col * 288;
      const y = 96 + row * 47;
      this.addRect(x, y, 278, 43, 0x101b2d, 0.9, 0x2b3d5c);
      this.addText(x + 8, y + 3, bond.name, 10, '#edf2fa', true);
      this.addText(x + 52, y + 4, bond.title, 8, '#7fa7d6');
      this.addText(
        x + 270,
        y + 3,
        `${bond.levelName} ${bond.value}/100`,
        9,
        bond.value >= 40 ? '#8fd694' : '#cbd6e7'
      ).setOrigin(1, 0);

      // 好感进度条
      this.addRect(x + 8, y + 17, 74, 5, 0x1c2b44, 1, 0x2b3d5c);
      const bar = this.scene.add.rectangle(x + 8, y + 17, Math.max(1, Math.round(74 * (bond.value / 100))), 5, 0x6fb7ff, 0.95);
      bar.setOrigin(0, 0);
      this.contentRoot.add(bar);

      const latest = bond.unlockedEvents[bond.unlockedEvents.length - 1];
      const text = latest
        ? `${latest.title}：${latest.description}`
        : bond.nextEvent
          ? `未解锁事件：${bond.nextEvent.title}（好感 ${bond.nextEvent.threshold}）— ${bond.description}`
          : bond.description;
      this.addText(x + 88, y + 14, text, 8, latest ? '#aab8ca' : '#63738d', false, 184);
    });
  }

  // ------------------------------------------------------------ achievements

  private renderAchievements(): void {
    const list = this.deps.getAchievements?.() ?? [];
    const unlockedCount = list.filter((a) => a.unlocked).length;
    this.addText(34, 74, `成就 · 已达成 ${unlockedCount}/${list.length}`, 12, '#ffe08a', true);
    this.addText(572, 76, '达成后自动存档并保留于「存档」', 8, '#9fd0ff').setOrigin(1, 0);
    list.forEach((achievement, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 32 + col * 288;
      const y = 94 + row * 39;
      this.addRect(x, y, 278, 35, achievement.unlocked ? 0x12243a : 0x10151f, 0.9, achievement.unlocked ? 0x4a79b0 : 0x26364f);
      this.addText(x + 8, y + 3, `${achievement.unlocked ? '✓' : '·'} ${achievement.name}`, 10, achievement.unlocked ? '#8fd694' : '#8794a8', true);
      this.addText(x + 270, y + 4, achievement.unlocked ? '已达成' : '未达成', 8, achievement.unlocked ? '#9fd0ff' : '#63738d').setOrigin(1, 0);
      this.addText(x + 8, y + 19, achievement.description, 8, achievement.unlocked ? '#aab8ca' : '#63738d', false, 262);
    });
  }

  // ----------------------------------------------------------- sword heart

  private renderSwordHeart(): void {
    const story = this.deps.getStory();
    const p = this.deps.profile;
    const status = getSwordHeartStatus(story.swordHeart, story.morality);
    const realmSystem = createRealmForLevel(p.level);
    const realmBonus = realmSystem.getStatBonuses();
    const alignmentName =
      status.alignment === 'righteous' ? '正道' : status.alignment === 'demonic' ? '魔道' : '中正';

    this.addText(34, 74, `剑心 ${status.points}/100 · ${status.rank}`, 12, '#ffe08a', true);
    this.addText(
      572,
      76,
      `剑心 Lv.${status.level} · 阵营 ${alignmentName} · ${status.nextLevelPoints === null ? '已圆满' : `下一级 ${status.nextLevelPoints} 点`}`,
      9,
      '#9fd0ff'
    ).setOrigin(1, 0);

    // 剑心进度条
    this.addRect(34, 94, 240, 7, 0x1c2b44, 1, 0x2b3d5c);
    const shBar = this.scene.add.rectangle(34, 94, Math.max(1, Math.round(240 * status.progress)), 7, 0xffd166, 0.95);
    shBar.setOrigin(0, 0);
    this.contentRoot.add(shBar);
    this.addText(286, 93, `修为 ${p.exp}/${p.expToNext} · 境界 ${getRealmDisplay(p)}`, 9, '#cbd6e7');

    const sh = status.statBonus;
    this.addText(
      34,
      108,
      `剑心战斗加成：攻击 +${sh.attack ?? 0}  暴击 +${Math.round((sh.critRate ?? 0) * 100)}%  暴伤 +${Math.round((sh.critDamage ?? 0) * 100)}%`,
      9,
      '#edf2fa'
    );
    this.addText(
      34,
      122,
      `境界战斗加成：生命 +${realmBonus.maxHp}  灵力 +${realmBonus.maxMp}  攻击 +${realmBonus.attack}  防御 +${realmBonus.defense}  身法 +${realmBonus.speed}`,
      9,
      '#edf2fa'
    );

    this.addText(34, 140, '—— 剑心技能池（随剑心值自动领悟）——', 10, '#7fa7d6', true);
    let y = 158;
    for (const entry of SWORD_HEART_SKILL_POOL) {
      const skill = ALL_SKILLS.find((s) => s.id === entry.skillId);
      const unlocked = status.unlockedSkills.includes(entry.skillId) || p.skills.includes(entry.skillId);
      this.addRect(34, y, 564, 34, unlocked ? 0x12243a : 0x10151f, 0.9, unlocked ? 0x4a79b0 : 0x26364f);
      this.addText(44, y + 4, `${unlocked ? '✓ 已领悟' : '· 未领悟'}  ${skill?.name ?? entry.skillId}`, 10, unlocked ? '#8fd694' : '#7d8ba3', true);
      this.addText(
        300,
        y + 5,
        `剑心等级 ${entry.requiredLevel}（剑心值 ≥ ${entry.requiredPoints}）`,
        9,
        unlocked ? '#9fd0ff' : '#7d8ba3'
      );
      this.addText(44, y + 19, skill?.description ?? '', 8, unlocked ? '#aab8ca' : '#63738d');
      y += 40;
    }

    this.addText(34, y + 4, '—— 已掌握剑诀 ——', 10, '#7fa7d6', true);
    const knownNames = p.skills
      .map((id) => ALL_SKILLS.find((s) => s.id === id)?.name ?? id)
      .join('  ·  ');
    this.addText(34, y + 22, knownNames, 9, '#cbd6e7', false, 560);
    this.addText(
      34,
      326,
      '规则：剧情抉择增减剑心值；剑心等级达到 5 / 10 自动领悟技能并带入战斗。羁绊好感每 20 点提升一档战斗加成。',
      8,
      '#8393ac',
      false,
      560
    );
  }

  // ---------------------------------------------------------- input & open

  private onPointerDown(event: PointerEvent): void {
    if (!this.isOpen) return;
    const canvas = this.scene?.game?.canvas;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = ((event.clientX - rect.left) * GAME_WIDTH) / rect.width;
    const y = ((event.clientY - rect.top) * GAME_HEIGHT) / rect.height;
    for (let i = this.clickables.length - 1; i >= 0; i--) {
      const c = this.clickables[i];
      if (x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h) {
        c.onClick();
        return;
      }
    }
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (!this.isOpen) return;
    const code = event.code;
    if (code === 'Escape') return; // handled by the overworld Esc key toggling this menu
    const digitMatch = /^Digit([0-9])$/.exec(code);
    if (digitMatch) {
      event.preventDefault();
      const digit = Number(digitMatch[1]);
      this.selectTab(digit === 0 ? 9 : digit - 1);
      return;
    }
    if (code === 'Minus') {
      event.preventDefault();
      this.selectTab(10);
      return;
    }
    if (code === 'Equal') {
      event.preventDefault();
      this.selectTab(11);
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Space', 'Tab'].includes(code)) return;
    event.preventDefault();

    if (code === 'Tab') {
      // 核心页签间循环（保持原交互）；羁绊/剑心用 ←→、0 / - 或点击进入
      const core = this.selectedTab < CORE_TAB_COUNT ? this.selectedTab : 0;
      const next = (core + (event.shiftKey ? -1 : 1) + CORE_TAB_COUNT) % CORE_TAB_COUNT;
      this.selectTab(next);
      return;
    }
    if (code === 'ArrowLeft') {
      if (this.selectedTab === 1) this.moveInventory(-1);
      else this.selectTab(this.selectedTab - 1);
      return;
    }
    if (code === 'ArrowRight') {
      if (this.selectedTab === 1) this.moveInventory(1);
      else this.selectTab(this.selectedTab + 1);
      return;
    }
    if (code === 'ArrowUp') {
      this.moveSelection(-1);
      return;
    }
    if (code === 'ArrowDown') {
      this.moveSelection(1);
      return;
    }
    if (code === 'Enter' || code === 'Space') {
      this.activateSelection();
    }
  }

  private moveInventory(delta: number): void {
    const next = Math.max(0, Math.min(47, this.selectedSlot + delta));
    this.selectedSlot = next;
    this.refresh();
  }

  private moveSelection(delta: number): void {
    if (this.selectedTab === 1) {
      this.moveInventory(delta * SLOT_COLS);
      return;
    }
    if (this.selectedTab === 2) {
      const count = this.getEquipmentBagItems().length;
      if (count === 0) return;
      this.selectedEquipIndex = (this.selectedEquipIndex + delta + count) % count;
      this.refresh();
      return;
    }
    if (this.selectedTab === 6) {
      const count = this.craftingSystem.getAllRecipes().length;
      if (count === 0) return;
      this.selectedRecipeIndex = (this.selectedRecipeIndex + delta + count) % count;
      this.refresh();
    }
  }

  private activateSelection(): void {
    switch (this.selectedTab) {
      case 1:
        this.useSelectedSlot();
        break;
      case 2:
        this.toggleEquipByIndex();
        break;
      case 6:
        this.craftSelected();
        break;
      case 8:
        this.deps.onSave();
        this.message = '已手动存档。';
        this.refresh();
        break;
      default:
        break;
    }
  }

  open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.setVisible(true);
    this.selectedTab = 0;
    this.message = '';
    this.refresh();
    this.deps.onOpen?.();
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.setVisible(false);
    this.clickables = [];
    this.deps.onClose?.();
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  isVisible(): boolean {
    return this.isOpen;
  }

  /** Legacy keyboard entry point kept for compatibility. */
  handleInput(_keyCode: number): void {
    // Keyboard input is handled by the DOM listener while the menu is open.
  }
}
