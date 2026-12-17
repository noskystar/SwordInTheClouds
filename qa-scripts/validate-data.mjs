#!/usr/bin/env node
/**
 * SwordInTheClouds 数据引用完整性交叉校验
 *
 * 校验范围（src/data 全部 JSON 数据 + overworld-scene.ts 的 NPC 配置）：
 *   enemies       → skills / items
 *   battle-groups → enemies
 *   dialogues     → items / battle-groups / characters & NPC / 内部节点连通性
 *   quests        → items / enemies / NPC / reach 目标（合法形态：地图 id，或地图内对象 id）
 *   recipes       → items
 *   maps          → battle-groups / maps(传送点) / dialogues / NPC
 *
 * 严重级别：
 *   ERROR — 运行时代码实际消费路径上的引用断裂，发现即非零退出；
 *   WARN  — 目标目录分散（NPC 分属 characters.json 与场景配置）、
 *           或引用尚未接入运行时（如地图 interactable 的 dialogueId）、
 *           或未数据化的剧情占位标记（既不是地图 id 也不是地图对象 id 的 reach 目标），仅报告不阻断。
 *   NOTE  — 已登记的已知遗留样例（例：未被运行时加载的 demo-dialogue 的示例占位角色），
 *           显式登记并说明原因，不阻断、不静默忽略；未登记的新问题仍走 WARN/ERROR。
 *
 * 用法：node qa-scripts/validate-data.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'src', 'data');

const errors = [];
const warnings = [];
const notices = [];

const error = (msg) => errors.push(msg);
const warn = (msg) => warnings.push(msg);

/* ------------------------------ 数据加载 ------------------------------ */

function loadJson(relPath) {
  const abs = path.join(ROOT, relPath);
  try {
    return JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (e) {
    error(`[parse] ${relPath} 解析失败: ${e.message}`);
    return null;
  }
}

function loadJsonDir(relDir) {
  const abs = path.join(DATA_DIR, relDir);
  const out = new Map(); // 文件名(不含扩展名) -> 数据
  for (const file of fs.readdirSync(abs)) {
    if (!file.endsWith('.json')) continue;
    const data = loadJson(path.join('src/data', relDir, file));
    if (data !== null) out.set(file.replace(/\.json$/, ''), data);
  }
  return out;
}

const skills = loadJson('src/data/skills.json') ?? [];
const items = loadJson('src/data/items.json') ?? [];
const weapons = loadJson('src/data/weapons.json') ?? [];
const armors = loadJson('src/data/armors.json') ?? [];
const accessories = loadJson('src/data/accessories.json') ?? [];
const enemies = loadJson('src/data/enemies.json') ?? [];
const battleGroups = loadJson('src/data/battle-groups.json') ?? [];
const quests = loadJson('src/data/quests.json') ?? [];
const recipes = loadJson('src/data/recipes.json') ?? [];
const characters = loadJson('src/data/characters.json') ?? [];
const dialogues = loadJsonDir('dialogues');
const maps = loadJsonDir('maps');

/* --------------------------- ID 集合与重复检查 --------------------------- */

/** 物品域 = items ∪ weapons ∪ armors ∪ accessories（装备分散于三个装备目录） */
const itemIds = new Set();
for (const [catalog, list] of Object.entries({ items, weapons, armors, accessories })) {
  for (const item of list) {
    if (itemIds.has(item.id)) {
      error(`[items] 物品 id "${item.id}" 在 ${catalog}.json 中与其他目录重复`);
    }
    itemIds.add(item.id);
  }
}

function collectIds(list, label) {
  const ids = new Set();
  for (const entry of list) {
    if (ids.has(entry.id)) error(`[${label}] id "${entry.id}" 重复定义`);
    ids.add(entry.id);
  }
  return ids;
}

const skillIds = collectIds(skills, 'skills');
const enemyIds = collectIds(enemies, 'enemies');
const battleGroupIds = collectIds(battleGroups, 'battle-groups');
const questIds = collectIds(quests, 'quests');
collectIds(recipes, 'recipes');
const characterIds = collectIds(characters, 'characters');
const mapIds = new Set(maps.keys());

/**
 * 地图内对象（story_trigger / interactable / teleport / encounter 等）的 id 全集。
 * reach 目标若指向它们，任务追踪箭头可通过 overworld-scene.resolveQuestTargetPosition()
 * 找到对应对象（如 back_mountain 的 story_dantang_residue、story_xiaohan_forbidden）。
 */
const mapObjectIds = new Set();
for (const map of maps.values()) {
  for (const obj of map.layers?.objects?.items ?? []) {
    if (obj.id) mapObjectIds.add(obj.id);
  }
}

/**
 * 已知遗留样例（精确到 “对话文件:好感目标”，不做通配）：
 * demo-dialogue.json 是早期演示数据，未被任何场景 / NPC 加载（overworld-scene 只 import
 * chapter1 / alchemy / chapter3 / side-quests），其中 "elder" 是示例占位角色、不在 characters.json。
 * 登记后输出 NOTE 说明并保留文件，不阻断校验；任何其它缺失的好感目标仍照常 WARN。
 */
const LEGACY_SAMPLE_AFFINITY_TARGETS = new Set(['demo-dialogue:elder']);
const legacyAffinityNodes = new Map(); // "file:npcId" -> Set<nodeId>

/** NPC 域 = characters.json ∪ overworld-scene.ts npcConfigsByMap 中的剧情 NPC */
function extractOverworldNpcIds() {
  const rel = 'src/scenes/overworld-scene.ts';
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  let start = src.indexOf('npcConfigsByMap');
  if (start === -1) start = src.indexOf('NPC_CONFIGS_BY_MAP');
  if (start === -1) {
    warn(`[npc] 未能在 ${rel} 中定位 npcConfigsByMap，NPC 域仅含 characters.json`);
    return new Set();
  }
  const end = src.indexOf('};', start);
  const block = src.slice(start, end === -1 ? undefined : end);
  const ids = new Set();
  for (const m of block.matchAll(/\{\s*id:\s*'([^']+)'/g)) ids.add(m[1]);
  return ids;
}

const overworldNpcIds = extractOverworldNpcIds();
const npcIds = new Set([...characterIds, ...overworldNpcIds]);

/** 对话节点域 = 所有对话文档 id ∪ 全部节点 id */
const dialogueRefIds = new Set();
for (const [file, doc] of dialogues) {
  dialogueRefIds.add(doc.id ?? file);
  for (const nodeId of Object.keys(doc.nodes ?? {})) dialogueRefIds.add(nodeId);
}

/* ------------------------------- 引用检查 ------------------------------- */

// enemies → skills / items
for (const enemy of enemies) {
  for (const skillId of enemy.skills ?? []) {
    if (!skillIds.has(skillId)) {
      error(`[enemies→skills] 敌人 "${enemy.id}" 引用了不存在的技能 "${skillId}"`);
    }
  }
  for (const drop of enemy.dropItems ?? []) {
    if (!itemIds.has(drop.itemId)) {
      error(`[enemies→items] 敌人 "${enemy.id}" 掉落不存在的物品 "${drop.itemId}"`);
    }
  }
}

// battle-groups → enemies
for (const group of battleGroups) {
  for (const enemyId of group.enemies ?? []) {
    if (!enemyIds.has(enemyId)) {
      error(`[battle-groups→enemies] 战斗组 "${group.id}" 引用了不存在的敌人 "${enemyId}"`);
    }
  }
}

// dialogues → 内部节点连通性 / items / battle-groups / characters & NPC
for (const [file, doc] of dialogues) {
  const nodes = doc.nodes ?? {};
  if (!nodes[doc.startNodeId]) {
    error(`[dialogues] "${file}" 的 startNodeId "${doc.startNodeId}" 不存在于 nodes 中`);
  }
  for (const [nodeId, node] of Object.entries(nodes)) {
    for (const option of node.options ?? []) {
      if (option.nextNodeId && !nodes[option.nextNodeId]) {
        error(
          `[dialogues] "${file}" 节点 "${nodeId}" 的选项 "${option.id}" 指向不存在的节点 "${option.nextNodeId}"`
        );
      }
      for (const effect of option.effects ?? []) {
        if (effect.type === 'add_item' && !itemIds.has(effect.itemId)) {
          error(
            `[dialogues→items] "${file}" 节点 "${nodeId}" 发放不存在的物品 "${effect.itemId}"`
          );
        }
        if (effect.type === 'start_battle' && !battleGroupIds.has(effect.enemyGroupId)) {
          error(
            `[dialogues→battle-groups] "${file}" 节点 "${nodeId}" 触发不存在的战斗组 "${effect.enemyGroupId}"`
          );
        }
        if (effect.type === 'change_affinity' && !npcIds.has(effect.npcId)) {
          const legacyKey = `${file}:${effect.npcId}`;
          if (LEGACY_SAMPLE_AFFINITY_TARGETS.has(legacyKey)) {
            if (!legacyAffinityNodes.has(legacyKey)) legacyAffinityNodes.set(legacyKey, new Set());
            legacyAffinityNodes.get(legacyKey).add(nodeId);
          } else {
            warn(
              `[dialogues→characters] "${file}" 节点 "${nodeId}" 的好感度目标 "${effect.npcId}" 不在 characters.json 或场景 NPC 配置中`
            );
          }
        }
      }
    }
  }
}

for (const [key, nodes] of legacyAffinityNodes) {
  const [file, npcId] = key.split(':');
  notices.push(
    `[dialogues→characters] 已知遗留样例：“${file}” 节点 ${[...nodes].join('、')} 的好感目标 “${npcId}” 是示例占位角色（该文件未被任何场景加载，仅作早期演示样例保留）`
  );
}

// quests → items / enemies / NPC / reach 目标
for (const quest of quests) {
  for (const reward of quest.rewards?.items ?? []) {
    if (!itemIds.has(reward.itemId)) {
      error(`[quests→items] 任务 "${quest.id}" 奖励不存在的物品 "${reward.itemId}"`);
    }
  }
  for (const stage of quest.stages ?? []) {
    for (const objective of stage.objectives ?? []) {
      const target = objective.targetId;
      switch (objective.type) {
        case 'kill':
          if (!enemyIds.has(target)) {
            error(
              `[quests→enemies] 任务 "${quest.id}" 目标 "${objective.id}" 要求击败不存在的敌人 "${target}"`
            );
          }
          break;
        case 'collect':
          if (!itemIds.has(target)) {
            error(
              `[quests→items] 任务 "${quest.id}" 目标 "${objective.id}" 要求收集不存在的物品 "${target}"`
            );
          }
          break;
        case 'talk':
          if (!npcIds.has(target)) {
            error(
              `[quests→NPC] 任务 "${quest.id}" 目标 "${objective.id}" 要求对话不存在的 NPC "${target}"`
            );
          }
          break;
        case 'reach':
          // reach 目标的两种合法形态：
          //  1) 地图 id（如 white_city）—— 抵达该地图即推进；
          //  2) 地图对象 id（如 back_mountain 的 story_trigger "story_dantang_residue"）——
          //     任务追踪箭头经 resolveQuestTargetPosition() 定位到该对象。
          // 两者都不是才视为未数据化的占位标记并 WARN，避免掩盖真实断裂。
          if (!mapIds.has(target) && !mapObjectIds.has(target)) {
            warn(
              `[quests→reach] 任务 "${quest.id}" 目标 "${objective.id}" 的到达点 "${target}" 既不是地图 id 也不是地图对象 id（未数据化的剧情占位标记）`
            );
          }
          break;
        default:
          warn(`[quests] 任务 "${quest.id}" 目标 "${objective.id}" 使用未知类型 "${objective.type}"`);
      }
    }
  }
}

// recipes → items（材料与产物）
for (const recipe of recipes) {
  for (const ingredient of recipe.ingredients ?? []) {
    if (!itemIds.has(ingredient.itemId)) {
      error(`[recipes→items] 配方 "${recipe.id}" 需要不存在的材料 "${ingredient.itemId}"`);
    }
  }
  if (!itemIds.has(recipe.outputItemId)) {
    error(`[recipes→items] 配方 "${recipe.id}" 产出不存在的物品 "${recipe.outputItemId}"`);
  }
}

// maps → battle-groups / maps(传送点) / dialogues / NPC
for (const [mapId, map] of maps) {
  for (const obj of map.layers?.objects?.items ?? []) {
    if (obj.type === 'encounter' && obj.battleGroupId && !battleGroupIds.has(obj.battleGroupId)) {
      error(`[maps→battle-groups] 地图 "${mapId}" 遇敌区 "${obj.id}" 引用不存在的战斗组 "${obj.battleGroupId}"`);
    }
    if (obj.type === 'teleport' && obj.target && !mapIds.has(obj.target)) {
      error(`[maps→maps] 地图 "${mapId}" 传送点 "${obj.id}" 指向不存在的地图 "${obj.target}"`);
    }
    if (obj.dialogueId && !dialogueRefIds.has(obj.dialogueId)) {
      warn(
        `[maps→dialogues] 地图 "${mapId}" 交互物 "${obj.id}" 引用的对话 "${obj.dialogueId}" 不存在（该字段运行时尚未接入）`
      );
    }
    if (obj.type === 'interactable' && obj.id.startsWith('npc_')) {
      const npcId = obj.id.slice('npc_'.length);
      if (!overworldNpcIds.has(npcId)) {
        warn(`[maps→NPC] 地图 "${mapId}" 的 NPC 标记 "${obj.id}" 在场景 NPC 配置中无对应条目`);
      }
    }
  }
}

/* ------------------------------- 报告输出 ------------------------------- */

console.log('=== SwordInTheClouds 数据引用完整性校验 ===\n');
console.log(
  `目录: skills=${skillIds.size} items(并集)=${itemIds.size} enemies=${enemyIds.size} ` +
    `battle-groups=${battleGroupIds.size} quests=${questIds.size} recipes=${recipes.length} ` +
    `characters=${characterIds.size} 场景NPC=${overworldNpcIds.size} dialogues=${dialogues.size} maps=${maps.size}\n`
);

for (const msg of errors) console.error(`ERROR ${msg}`);
for (const msg of warnings) console.warn(`WARN  ${msg}`);
for (const msg of notices) console.log(`NOTE  ${msg}`);

console.log(`\n结果: ${errors.length} 个断裂错误, ${warnings.length} 个警告, ${notices.length} 条已知遗留说明`);
if (errors.length > 0) {
  console.error('校验失败：存在引用断裂。');
  process.exit(1);
}
console.log('校验通过：无引用断裂。');
