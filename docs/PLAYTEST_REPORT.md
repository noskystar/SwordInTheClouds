# 可游玩性修复与验证报告

**日期**：2026-12-15  
**基线**：`79f2951`（此前“E2E 可玩”版本，仅覆盖基础冒烟且存在多处阻断）  
**目标**：让《云深不知剑》按既有设计成为一款从新游戏到结局可以完整玩通、存档可恢复、菜单与战斗真正可操作的 RPG。

---

## 1. 结论

当前版本已达到“可完整通关”的游玩状态：

- 新游戏 → 开场自动剧情链 → 后山调查 → 萧寒禁术对峙 → Boss 战 → 弟子居所来信 → 第一章完成；
- 第二章「暗流涌动」：云来镇行商线索 → 万卷楼墨言揭秘 → 天剑殿终章对峙；
- 终章四选一，可抵达全部 5 个结局（3 主线 + 2 隐藏）；
- 刷新后「继续游戏」可恢复地图/位置/等级/经验/属性/背包/装备/任务/剧情旗标/好感与道德；
- 暂停菜单九页签（状态/背包/装备/技能/任务/因果簿/合成/设置/存档）鼠标、触摸、键盘均可操作；
- 战斗可用普攻/剑诀/道具/防御/逃跑，道具在战斗内外都能使用，战后经验/等级/掉落/剩余生命灵力正确持久化。

**验证结果**

| 检查 | 结果 |
|------|------|
| `npm run typecheck` | ✅ 通过 |
| `npm test` | ✅ 26 个测试文件、331 个用例全部通过 |
| `npm run build` | ✅ 通过 |
| `npm run lint` | ✅ 0 error（仅 9 条既有 `any` 警告） |
| `npm run validate:data` | ✅ 0 断裂错误（10 条口径提示型警告） |
| `npm run test:e2e`（6 个脚本，94 条通过断言） | ✅ 全部通过 |

---

## 2. 已修复的关键问题

### P0 级（原本直接阻断游玩）

| 问题 | 根因 | 修复 |
|------|------|------|
| 剧情对话只显示孤零零的黄色选项，面板/姓名/正文在屏幕外 | `DialoguePanel` 用 `toWorld` 反算坐标，却在场景 `create()` 内、相机 zoom=2 之前完成布局 | 重写为 640×360 屏幕坐标 + `pinToScreen` 根部容器；相机设置后 `repin()`；逐字与选项布局统一 |
| 对话正文/立绘被放大裁切 | 缩放容器内的 Text 使用 resolution>1 时尺寸翻倍；长文本测量高度与 crop 计算不一致 | 面板内 Text 固定 resolution=1；按实际换行高度动态计算面板高与可用正文高度，仅极端超长时才裁剪 |
| 丹堂选择“报告师父/与红绡交易”后主线永远卡死 | 只有“暗中调查”会写 `investigating_hongxiao`，萧寒触发器又只认它 | 三个选择统一写 `dantang_choice_made`，萧寒禁术触发器改为识别该旗标 |
| 萧寒对话选择“装作没看见”后无法完成第一章 | 没有 Boss 就不会写 `boss_done`，居所读信永不触发 | 记录 `xiaohan_ignored`；居所读信触发器支持 `requiredAnyFlags: [boss_done, xiaohan_ignored]` |
| 结局不可达、EndingSystem 从未被调用 | 只有场景与系统定义，没有入口；隐藏结局条件所用数据从未被写入 | 终章对话选择写入 `ending_route` 并触发 `trigger_ending`；Overworld 计算并跳转 `EndingScene`；`charactersHelped/itemsCollected/choices` 全量入档 |
| 刷新/切图后背包与装备全部丢失 | 每次 `create()` 都 `new InventorySystem()`，不读存档，装备永远空 | 统一物品目录（消耗品+武器+防具+饰品+配方）；`InventorySystem.loadState`、`EquipmentSystem.loadState`；自动存档写真实槽位与装备 |
| 剧情触发时刷新 → 剧情永久跳过 | 触发器在创建玩家之前先写 `triggered_*` 与旧坐标存档 | 不再提前写 triggered，改由具体选项设置阻塞旗标；存档位置在玩家创建后写入；读档回到正确地图/坐标 |
| 第一章结束状态不落盘，任务回退 | `onCompleteQuest` 不触发 autoSave，奖励也不发 | 旗标驱动的任务同步 `syncQuestProgress`；完成即发奖励（经验/道具/旗标）并 autoSave；切图/每 5 秒/战斗结算/关键抉择均存档 |
| 五个传送带完全卡在碰撞墙内，静心阁成死屋，云来镇/万卷楼不可达 | 地图碰撞矩形与传送坐标直接冲突 | 重排 7 张地图边界碰撞与 13 个传送区、出生点/落点，避免落点踩进传送区形成回环；全部以真实按键走位复测 |

### P1 级（核心玩法缺失/不可用）

| 问题 | 修复 |
|------|------|
| 暂停菜单页签点不到、键盘切不了，状态/剑心永远硬编码 | 完全重写 `PauseMenu`：九页签，DOM 指针命中框 + 键盘事件，读取真实 profile/任务/剧情/装备；相机缩放不影响可点击性 |
| 背包只是只读色块，没有名字/详情/使用/装备 | 背包页：48 格真实物品名称/数量/详情、方向键与鼠标选中、使用/装备/卸下；双击以外的主操作按钮/Enter 均可 |
| 装备、合成、快捷栏系统没有接入 | 新增装备页（五槽位、加成汇总、一键穿脱）与合成页（5 个配方、材料校验、炼制结算、结果提示） |
| 战斗没有道具入口，`ItemEffect` 无人调用 | 战斗菜单加入「道具」，读取背包消耗品快照；使用后结算回写背包、生命/灵力与战斗内数量 |
| 经验/掉落不入账，战斗数值固定 Lv.5 与存档 Lv.1 不一致 | 新增 `player-profile.ts`：统一等级/经验/生命/灵力/属性/剑诀；装备加成计入战斗；战后发经验/升级/掉落/剩余 HP/MP 并持久化 |
| 任务目标不推进、奖励不发 | 以剧情旗标驱动 `main_chapter1` 七阶段与 `main_chapter2` 四阶段；阶段更新、完成结算、奖励与自动存档一致 |
| 自动触发对话期间 HUD 是空黑框；任务追踪永不自动选择 | `QuestTrackerHUD` 构造时即刷新、自动选中当前任务、无任务时隐藏；目标在其它区域时显示提示 |
| 战斗 UI 触控层在桌面常显并劫持点击，菜单超出屏幕下沿 | 桌面隐藏触控层（仅触屏目标选择时显示）；重排战斗布局：日志、实体卡、五行动菜单、剑意槽全部落在 640×360 内；鼠标可点击菜单与目标 |
| 敌方 Boss 三敌卡重叠、玩家是蓝色方块 | 动态按敌人数排布卡片与血条宽度；玩家显示真实立绘 |
| 标题菜单对比度差（文字叠在亮背景上） | 暗色水墨面板、金色标题、更清晰的菜单层级与选中态 |
| 结局界面过小、没有演出层次 | 重写 EndingScene：结局主题色 + 标题背景氛围层、徽标、标题、题记、分隔线、正文、游戏落款与呼吸提示 |
| 桌面 B 键试炼 `demo_mixed` 一行动即败 | B 键/触控“战斗”改为单只木灵妖教学试炼 `demo_forest`；连续战斗 8 秒冷却 |
| 长文本在旧构建只显示一行 | 新布局按实际 `measureText` 高度自动撑高并缩小字号至 9px；主线 55 节点逐条跑通 |
| 场景里暴露红/黄/蓝调试矩形，传送提示写“按 E”却自动触发 | 移除非传送对象的调试矩形；提示改为“前往 天剑殿”等目的地文案 |

### 其它

- 雪团/师姐/墨言/白芷等 NPC 贴图不再是同一张白底立绘：修正 BootScene 映射，清除 `npc_junior_sister_sprite` 的白底；无法使用的旧素材映射到对应角色 sprite。
- 夜间/后山黑雾：后山解锁条件从“完成第一章”改为 `met_moyan`，不再让整张后山在章内被迷雾盖住。
- 新增 `ancient_scroll`（云深秘录）、修行令等剧情道具入统一物品目录；天剑令牌实际入包。
- 文字速度/战斗速度设置真正生效（逐字延迟、敌方/玩家行动延迟）；音量/速度和存档导入导出均在设置/存档页闭环。

---

## 3. 主线与结局

### 3.1 主线流程（端到端实测）

1. **山门**：新游戏 → `reincarnation` 起 19 个节点自动推进：拜师、令牌入包、传送。
2. **天剑殿**：拜师仪式 → 认识萧寒/红绡 → 传送居所。
3. **弟子居所**：墨言“多看少说”、白芷“眼线” → 传送后山。
4. **后山**：雪团初遇 → 丹堂残渣三选一（报告/暗查/交易）→ 萧寒禁术三选一（威胁/装作不见/理解）。
5. **Boss**：威胁或理解进入 `ch1_boss_xiaohan_clone`；战胜掉《噬灵剑诀·入门式》，战败按剧情“必败/可胜”继续（两者均写 `boss_done`）。
6. **第一章结尾**：回居所触发神秘来信 → 拿残缺地图 → `chapter1_complete` → 自动接取第二章任务、发 100 经验与基础心法。
7. **云来镇**：进入即触发第二章开场；与行商对话得丹堂/万卷楼线索。
8. **万卷楼**：与墨言对话，获得《云深秘录》`ancient_scroll`、`knows_master_truth`、墨言好感 +10。
9. **天剑殿**：`knows_master_truth` 时自动进入终章对峙，经“您究竟是谁”到最终抉择。

### 3.2 五个可达结局

| 选项 | `ending_route` | 结局 | 实测 |
|------|----------------|------|------|
| 揭露真相，也守住宗门 | good | 剑心通明（未满足隐藏条件时） | ✅ `e2e-branches.mjs` |
| 同上 + 曾理解萧寒（brother）、终章获师父认可（elder）、持有云深秘录 | good → 隐藏判定 | 真相之剑（hidden_true） | ✅ 主线完整流程 & 分支脚本 |
| 继承师父衣钵 | bad | 堕入魔道 | ✅ |
| 不愿卷入纷争，归隐山林 | neutral | 归隐山林 | ✅ |
| 追寻前世（需持有残缺地图 `torn_map`） | hidden_ironic + `elusive_ending` | 云深不知处 | ✅ |

`EndingSystem.calculateEnding` 现支持显式 `ending_route`，同时保留原有道德判定与隐藏结局优先逻辑；原有 14 个结局系统单测全部通过。

---

## 4. 端到端验证明细

所有脚本针对 `npm run build && npm run preview -- --port 4173` 的真实生产构建，使用 Chromium 真实键鼠事件（非仅注入状态）；脚本在 `qa-scripts/`：

| 脚本 | 覆盖内容 | 结果 |
|------|----------|------|
| `e2e-final.mjs` | 标题→新游戏→开场→移动→暂停→传送→两场战斗→无 fatal 错误（既有冒烟） | 12/12 ✅ |
| `e2e-playthrough.mjs` | 开场 19 节点→丹堂/萧寒→Boss→第一章结束→**刷新继续**→云来镇→万卷楼→终章→隐藏结局→回标题 | 全通过 ✅ |
| `e2e-systems.mjs` | ESC 覆盖对话、九页签鼠标点击、Tab 循环、小还丹恢复、卸装/重装、炼制小还丹、设置修改与恢复、立即存档、导出 JSON、导入 JSON 并重启恢复、Esc 开关 | 22/22 ✅ |
| `e2e-battle.mjs` | B 键进入 `demo_forest`、属性从真实存档载入、战斗携带消耗品、鼠标点“道具”、小还丹治疗与扣数、鼠标点“攻击”+目标、胜利返回、物品扣除、经验入档、HP 回写、战后自动存档 | 全通过 ✅ |
| `e2e-map-portals.mjs` | 7 张地图 13 个传送门全部**真实按住方向键走入**并验证落点不反弹（含 gate↔main_hall、housing↔yunlai/back_mountain/meditation、yunlai↔library 等） | 15/15 ✅ |
| `e2e-branches.mjs` | 三组丹堂/萧寒分支（交易+忽略无 Boss、报告+威胁 Boss、调查+理解 Boss）均完成第一章；终章 5 条结局路线逐一验证 | 13/13 ✅ |

复现方式：

```bash
npm run build
npm run preview -- --port 4173   # 另一个终端
npm run test:e2e
```

截图产物：`qa-temp/e2e-playthrough/`、`qa-temp/e2e-systems/`、`qa-temp/e2e-battle/`、`qa-temp/e2e-map-portals/`、`qa-temp/e2e-branches/`。

---

## 5. 已知范围与后续可做

本轮目标是让既有设计的核心体验可完整游玩并按上述范围交付；以下是如实记录的范围边界：

1. **剧情体量**：按 GDD 的完整四章 8–12 小时文本量未逐字铺开；当前是“第一章完整 + 第二章/终章浓缩主线”的可通关版本（55 个对话节点），但主线闭环与全部 5 个结局已实际可达。
2. **地图**：使用现有 7 张地图（山门/天剑殿/弟子居所/静心阁/后山/云来镇/万卷楼）；任务清单中的剑冢深层、封印之地、灵丹殿独立地图未新增。
3. **支线**：`side_brother_secret`、`side_missing_cat` 数据仍在，但主线流程未接入发放；`side_*` 主线任务完成奖励与日志已生效。
4. **深度系统**：`AffectionSystem`、`CultivationSystem`、`SwordHeartSystem`、`RealmSystem` 仍以原有独立模块+单测保留；主线/菜单/结局统一使用实际可增长的 `PlayerProfile`、剧情好感/道德/剑心数据，而非把这些系统全部堆叠到同一数值上。
5. **战斗**：Buff/连携仍有数据或日志展示，但未做复杂连携伤害与敌方 Buff 来源；防御、五行、技能、本命剑招、道具、逃跑可用。
6. **音频/触控**：设置可调音量/文字速度/战斗速度并持久化；BGM 占位资源尚未加入；触控代码路径保留且本轮修复了触控“战斗”按钮与对话推进回调。桌面键鼠 E2E 全覆盖；另以 844×390 横屏触摸上下文做过移动端冒烟（触控开始游戏、触控推进对话、触控 B 按钮进入 `demo_forest` 均通过且无页面错误），但未做真机完整流程 E2E。
7. 旧 `qa-temp/` 中遗留的历史截图/探测脚本属于历史材料；后续验证以 `qa-scripts/e2e-*.mjs` 与本报告为准。

---

## 6. 追加修复：浏览器高分屏 / 大窗口显示模糊（同日）

**现象**：用户在浏览器中看到整屏像素块明显、文字发虚难以辨认；1280×720 的自动化截图里不明显，但在 1470×900（Retina / DPR 2）与 1920×1080 下复现明显。

**根因**：

1. `config.ts` 把 Phaser 画布后端固定为 640×360，浏览器只通过 CSS 将画布拉伸到整个窗口（`scale.mode = FIT`）。在 1470 / 1920 逻辑宽度下画布被放大 2.3–3 倍，DPR 2 的 Retina 屏上再翻倍；背景与角色是像素画尚可接受，但 9–14px 的 UI 文字轮廓只有 640×360 级像素，必然成色块。
2. 之前为了绕开“缩放容器里 Phaser Text resolution>1 时尺寸翻倍”的问题，`DialoguePanel` / `PauseMenu` 把所有文字强制为 `resolution:1`，进一步放大了小字的模糊。
3. 升到高 DPI 后暴露了 Phaser 的一个裁剪缺陷：对 `fixedWidth` 的 Text 调用 `setCrop()` 时，裁剪矩形按纹理像素采样却按逻辑像素作几何宽度；在 resolution=4 时只采样 1/4 纹理并拉大 4 倍（正文变成巨大残缺字）。因此高分辨率正文不能使用 `setCrop`。
4. 另发现：在 canvas 的 `pointerdown` 处理里同步调用隐藏 `<input type=file>.click()`，文件选择器会被浏览器吞掉（`navigator.userActivation.isActive` 为 true 也不生效）；延后一个任务再调用才稳定。

**修复**：

- 新增纯常量模块 `src/constants.ts`：逻辑 `GAME_WIDTH/GAME_HEIGHT=640×360`，`RENDER_SCALE=3`，画布后端改为 `1920×1080`；`src/config.ts` 使用新尺寸并保留常量重导出。UI/相机模块只从 `constants.ts` 取常量，避免 `config.ts ↔ UI` 的模块求值循环。
- 新增 `src/utils/camera.ts#setupLogicalCamera`：Title / Battle / Ending / GameOver / Boot 相机 `zoom=RENDER_SCALE` 并偏移 scroll，使 0..640 × 0..360 逻辑世界仍铺满画面；Overworld 相机 zoom 从 2 改为 `2 × RENDER_SCALE = 6`，保持原来的 320×180 可见世界与角色相对大小。
- `pinToScreen` 按 `RENDER_SCALE` 换算（逻辑屏幕坐标 → 画布像素 ×3），DialoguePanel / PauseMenu 文字分辨率改用 `UI_TEXT_RESOLUTION=4`；`uiTextStyle` 所有字号统一高分辨率纹理；Overworld 世界坐标 6px 提示与触控按钮文字使用 6× 纹理。
- 触控控件坐标改用 640×360 逻辑尺寸，并按相机 zoom 与 `RENDER_SCALE` 换算；Battle 触控层的四分区与高亮不再使用 `setScrollFactor(0)`（固定相机下无必要且会错位）；战斗菜单/日志/提示的 scrollFactor 同步清理。Overworld 触摸 E 按钮与全屏推进区重叠的问题用 160ms 去抖修复。
- 对话正文不再裁切：`fontSize` 从 14px 动态缩小到 8px 适配最大面板高度，当前 55 个节点的全部正文均可完整显示；已逐节点跑通主线与所有分支。
- 暂停菜单“导入 JSON 存档”改为 `window.setTimeout(() => input.click(), 0)`，让文件选择器在 pointerdown 结束后打开；鼠标与触摸均可靠。
- 测试更新：`tests/text-style.test.ts`（高分辨率纹理与 pin 数学）；新增 `tests/high-dpi-render.test.ts`（常量倍率与逻辑相机偏移）。

**复测（最终 build）**：

- 画布实际 `canvas.width/height = 1920×1080`；1470×900@DPR2、1920×1080@DPR1、1280×720 的标题 / 开场对话 / 暂停菜单 / 战斗 / 结局截图复查：文字清晰、布局无漂移。截图：`qa-temp/hidpi2-dpr2-1470x900-title.png`、`qa-temp/hidpi3-dpr2-1470-opening.png`、`qa-temp/hidpi3-dpr2-1470-menu.png`、`qa-temp/e2e-playthrough/04-boss-battle.png`、`qa-temp/e2e-playthrough/17-ending.png`。
- 6 个 E2E 脚本复跑全部通过（94 条通过断言）：`e2e-final` 12、`e2e-battle` 12、`e2e-systems` 21、`e2e-map-portals` 15、`e2e-playthrough` 21、`e2e-branches` 13；日志见 `/tmp/e2e-*-hi*.log`。
- 单元测试 26 个文件 / 331 个用例全部通过；`typecheck`、`lint`（0 error）、`validate:data`、`build` 均通过。
- 844×390 触摸上下文再次冒烟通过（触控开始游戏、推进对话、B 按钮进入 `demo_forest`）；触控摇杆/按钮位置正常，无页面错误。

**说明**：背景图与角色立绘仍为低分辨率像素素材，按像素画风格放大；这次修复解决的是“UI 与文字在浏览器里被放大成马赛克/发虚”的问题。整图美术素材的高分辨率重制见第 7 节。

---

## 7. 追加升级：高分辨率美术素材重制（2026-12-16）

**现象**：文字清晰之后，用户反馈“行走时的人物、NPC 图片、背景还是有点模糊”。检查素材尺寸确认根因：

| 类别 | 原尺寸 | 问题 |
|------|--------|------|
| 场景背景 12 张（title / gate / main_hall / housing / back_mountain / meditation / yunlai / library / 3 张战斗背景 / alchemy） | **320×180** | 在 1920×1080 画布上被放大 6 倍，像素块明显 |
| 角色立绘 14 张 | **64×64** | 对话中实际显示约 144 backing px，边缘模糊 |
| 玩家 / NPC 地图小人 | **16×24**（4 帧行走表 64×24） | 6 倍放大 + BootScene 强制 `image-rendering:pixelated`、`imageSmoothingEnabled=false`，在 Retina 屏上再次非整数放大，呈明显方块/发虚 |
| 敌人 9 张 | 16×16 ~ 24×32 | 战斗卡中放大约 3 倍，细节不足 |

因此需要在素材源头提升分辨率，并同步移除“整画布强制 pixelated”的旧设置。

### 7.1 新角色立绘：ChatGPT 生成（5×2 十角色 Q 版）

通过用户已登录的 ChatGPT（Chrome 真实会话）生成了一张 **1536×1024、5 列 × 2 行**的 Q 版仙侠角色立绘表：林疏影、云深子、萧寒、红绡、墨言 / 白芷、雪团、行商、陈师妹、守门弟子。参考图放在 `qa-temp/asset-refs/sprite-ref-5x2.png`，原始生成图在 `qa-temp/asset-refs/chatgpt-sprites-raw.png`，抠图后的透明 PNG 在 `qa-temp/asset-refs/sprites-cut/`。

处理流程：

1. 亮绿色 `#00FF00` 背景 → 按 `G > 120 && G - max(R,B) > 45` 抠透明；背景边缘 2px 做去绿溢色（仅影响紧邻透明的边缘像素，保留云深子深绿道袍）。
2. 按行投影的列间隙切出 10 个独立角色（每张约 200–324 × 246–476 px），自动 trim。
3. 映射：`player_sprite`/`player_idle` ← 林疏影；`npc_master_sprite` ← 云深子；`npc_xiaohan_sprite` ← 萧寒；`npc_hongxiao_sprite` ← 红绡；`npc_moyan_sprite` ← 墨言（并修正 BootScene 原来把 `npc_moyan` 映射到弟子图的问题）；`npc_baizhi_sprite` ← 白芷；`npc_spirit_pet_sprite` ← 雪团；`npc_town_merchant_sprite` ← 行商；`npc_junior_sister_sprite` ← 陈师妹；`npc_disciple_sprite` ← 守门弟子。

### 7.2 背景 / 立绘 / 敌人：Upscayl `digital-art-4x` 本地超分

工具：Upscayl ncnn 20251207 macOS arm64 + `digital-art-4x` 模型（放在 `.tools/`，已 gitignore；批处理脚本 `.tools/upscale-assets.py`）。原始素材备份于 `qa-temp/asset-originals/images/`（也在 git 历史 `304375f` 可回溯）。

| 类别 | 处理 | 结果 |
|------|------|------|
| 背景 12 张 | `digital-art-4x` 两遍（320×180 → 1280×720 → 5120×2880），Lanczos 降到 1920×1080，存为 JPEG q92 | 1920×1080（`.jpg`），保留原构图/传送点/掩码贴合；15.9MB → 4.5MB，`public/assets/images` 总计 9.2MB |
| 立绘 14 张 | `digital-art-4x` 一遍（64×64 → 256×256） | 256×256 |
| 敌人 9 张 | 两遍超分（×16）后降到源尺寸 ×8 | 128×192 ~ 192×256 |
| `teleport_marker` | 两遍超分后降到 128×128 | 128×128 |

### 7.3 运行时渲染适配

- `BootScene`：`canvas.style.imageRendering = 'auto'`、`imageSmoothingEnabled = true`；移除 `image-rendering: pixelated`。新增 `applyHighResTextureFilters()`：`bg_*`、`enemy_*`、`teleport_marker`、`player_sprite/idle/portrait`、`npc_*`（不含 `_walk`）纹理切 `Phaser.Textures.FilterMode.LINEAR`；UI/文字仍保持原设置。
- `index.html`：`canvas` 与 `#game-container` 的 `image-rendering` 改为 `auto`。
- 新角色图约 450px 高，`Player` / `NPC` 运行时按 `24 world px` 目标高度精确缩放（旧 16×24 小人在世界里的占位与遮挡关系不变）。
- **Arcade hitbox 重新校准**（过程中发现两个坑并实测修正）：
  - 动态 Player body：`setSize(10/scale, 10/scale)` + `setOffset(3/scale, 10/scale)`，再 `body.updateFromGameObject()`，最终世界 body 为 `10×10`，位置 `(x - 7.74 + 3, y - 12 + 10)`；实测 spawn `(80,176)` → body `(75.26,174)`。
  - Static NPC body：`setSize(12,12)`、offset 按源像素换算（静态 body 不乘显示缩放）；实测云深子 `(160,100)` → body `(155.16,96)`、`12×12`。
- 玩家行走改为新 Q 版单帧立绘 + 程序化上下 bob 与轻微 rotation sway（原 4 帧 16×24 像素行走表不再播放）；移除了 BootScene 中未使用的 `npc_*_walk` 错帧加载与旧 `validateSpritesheets` 警告。
- 居所 NPC 墨言代码坐标从 `(120,100)` 修正为 `(168,112)`，与地图对象一致，不再卡在西侧家具碰撞块里（玩家可正常靠近对话）。

### 7.4 复测

- 画面检查（1470×900@DPR2 与 1920×1080@DPR1）：标题 / 开场山门 / 居所三名 NPC / 后山 / 云来镇 / 万卷楼 / 战斗 / 结局。截图：`qa-temp/hd2-dpr2-1470-title.png`、`qa-temp/hd2-dpr2-1470-opening.png`、`qa-temp/e2e-playthrough/06-return-housing.png`、`qa-temp/e2e-playthrough/04-boss-battle.png`、`qa-temp/e2e-playthrough/10-yunlai-town.png`、`qa-temp/e2e-playthrough/17-ending.png`。
- 全量 E2E（最终 build）：6 个脚本 **94/94 通过断言，0 失败**（见 `/tmp/e2e-assets-all.log`）：`e2e-final` 12、`e2e-battle` 12、`e2e-systems` 21、`e2e-map-portals` 15、`e2e-playthrough` 21、`e2e-branches` 13。
- 单元测试 26 文件 / 331 用例全部通过；`typecheck`、`lint`（0 error）、`validate:data`、`build` 通过。
- 针对高分辨率小人的测试调整：`e2e-final` 原来四方向各按 600ms 的移动步骤会让玩家真正走进后山下方居所传送带（旧版因 body 初始位置滞后而侥幸停留）；现改为 260ms 验证移动，并把 `disciples_housing → main_hall` 的测试站位从墙内 `(8,120)` 修正为传送带内 `(28,140)`。该测试改动不涉及游戏逻辑。

### 7.5 边界

- ChatGPT 免费版图片额度约 3–5 张/天，本次只用 1 张生成 10 个角色；背景/立绘/敌人采用本地 AI 超分以保留原构图与传送点对齐。若要“重新构图”的新地图原画，需要继续用 ChatGPT 逐张生成并重新校正碰撞/传送，属于下一步美术迭代。
- NPC 仍为静态立绘；玩家行走为 bob+sway（无逐帧腿部走路循环）。如果希望新 Q 版角色有真正 4 帧行走，需要再生成行走姿势表或 2D 骨骼动画，本轮未做。
- 原始低分辨率素材备份在 `qa-temp/asset-originals/images/`（gitignore）；如需回滚，可从提交 `304375f` 恢复。

---

## 8. 内容扩容：灵丹殿、双支线、第三章、成长接入与明雷遇敌（2026-12-16）

> 本节记录在既有 7 张地图 / 55 节点主线之后的增量开发与复测。第 1–7 节中的“7 张地图 / 九页签 / 331 用例”是当时版本的历史数据。

### 8.1 本次改动摘要

- **灵丹殿与密室**：`alchemy_hall` 从主殿西侧传送门进入，含红绡（`hongxiao_alchemy`）与药童小满（`yaotong`）对话；`alchemy_secret_room` 石门条件为 `investigating_hongxiao` 或 `alchemy_clue` 任一旗标（`any_flags`），入内触发取证对话并发放 `human_pill_evidence`。
- **两条支线接入**：`side_brother_secret`（李师兄接取 → 后山触发萧寒对话 → `side_brother_ambush` 战斗 → 奖励 `brother_token` / `knows_brother_secret`）与 `side_missing_cat`（陈师妹接取 → 主殿发现灵猫 → 奖励 `cat_hair` → 回居所交付 `side_missing_cat_delivered`）。支线旗标与主线分支互不阻塞。
- **第三章「白城问心」**：新增 `white_city`、`sword_tomb`、`seal_grounds`、`memory_space` 四张互通地图（均带回程传送，无软锁）、`chapter3.json`（19 节点）、`main_chapter3` 任务、敌人 `tomb_guardian` / `yunshen_boss`、战斗组 `ch3_tomb_guardian` / `ch3_boss_yunshen` 以及 4 张 1920×1080 背景。心象最终抉择写入 `ending_route` 并复用 `EndingSystem` 的 5 个结局。
- **系统接入**：新增 `src/systems/story-progression.ts` 与 `src/data/bonds.json`。好感通过 `AffectionSystem` 与 `story.affinity` 同步；羁绊档位、剑心等级（剑心值阈值映射 1–10 级，5 级解锁 `remote_sword_qi`、10 级解锁 `sword_domain`）与境界（按等级推导的 `RealmSystem`）汇总为战斗加成传给 `buildBattleStats`，并输出 `critRate`/`critDamage`。`profile.skills`、`story.affection`、`story.achievements` 等随存档持久化，旧存档缺字段有默认值。
- **暂停菜单**：新增「羁绊」「剑心」「成就」三页，展示角色好感/关系等级/解锁事件、剑心进度/技能池/境界加成与成就列表；支持触摸点击、方向键、`0`/`-`/`=` 直达，原 9 个核心页签的鼠标坐标与 Tab 循环保持不变（E2E 未改动断言）。
- **明雷遇敌**：后山 encounter 区生成 2 只可见敌人（使用现有敌人纹理，不再是随机暗雷）；玩家接触（<18px）触发战斗，带开战/战后冷却；胜利后该明雷本会话消失，战败/逃离则保留。移除了旧 `Math.random()` 暗雷逻辑；检查代码中未发现红黄调试矩形残留，非 NPC 交互物（密室祭坛）使用蓝色菱形提示。
- **成就与 NG+**：新增 11 项成就（`achievement-system.ts` + `achievements.json`）与暂停菜单成就页；抵达任一结局后在 `EndingScene` 解锁元标记，标题菜单出现「新游戏+（继承成长）」，继承玩家等级/属性/功法/行囊/成就并重置任务与剧情旗标。顺带修复了 Phaser `Systems.start(data)` 对空数据复用上一场景数据的问题（标题新开/新游戏+/导入存档重启现在显式传 `{}`）。
- **行走动画说明**：核查素材后确认 `player_sprite.png` 为单帧 Q 版立绘，旧 `player_walk_spritesheet.png`（64×24）只是单帧复制 4 格的旧产物、`player_walk.png` 未登记加载；没有真实四方向多帧行走素材，因此保留 `player.ts` 既有的程序化 bob + rotation sway，未伪造多帧动画。
- **数据修复**：`tests/map-connectivity.test.ts` 的 BFS 校验发现 `mh_to_housing` 落点 `(80,128)` 压在弟子居所家具碰撞边缘，已调整为 `(80,136)`。
- **文档**：同步更新 `README.md`、`docs/TASKS.md`、`docs/ASSETS_GUIDE.md` 与本报告；`npm run test:e2e` 加入 `e2e-expansion.mjs`。

### 8.2 验证结果（最终构建）

| 命令 / 脚本 | 结果 |
|---|---|
| `npm run typecheck` | ✅ 通过 |
| `npm run lint` | ✅ 0 error（9 个既有 `no-explicit-any` warning，未新增） |
| `npm run validate:data` | ✅ 0 个断裂错误，10 个警告（5 个剧情占位 reach 标记 + 5 个 demo/旧好感目标类警告） |
| `npm test` | ✅ 31 个测试文件 / 410 个用例通过（新增 `story-progression` 9、`achievement-system` 3、`map-connectivity` 15） |
| `npm run build` | ✅ 通过 |
| E2E（生产预览 `127.0.0.1:4173`） | ✅ 7 个脚本 **135/135** 条断言通过：`e2e-final` 12、`e2e-battle` 12、`e2e-systems` 21、`e2e-map-portals` 15、`e2e-playthrough` 21、`e2e-branches` 13、`e2e-expansion` 41 |

`e2e-expansion.mjs` 覆盖：后山明雷生成/接触开战/胜利消失；暂停菜单数字键 `0` → 羁绊、方向键 → 剑心 → 成就；剑心值 60 自动解锁 `remote_sword_qi` 并写入存档、存档包含 `affection`/`swordHeart`；寻找灵猫接取→大殿发现→奖励 `cat_hair`→交付；大师兄的秘密接取→后山触发→伏击战→奖励 `brother_token`/`knows_brother_secret`；灵丹殿红绡对话→无线索石门不可入→持线索进入密室→取得 `human_pill_evidence`；白城→守碑人→剑冢试炼→封印之地 Boss→战后对话→记忆空间最终抉择→`good` 结局→`main_chapter3`/`chapter3_complete`/成就落盘；结局后标题出现新游戏+并验证继承与剧情重置。

### 8.3 验证范围与边界

- `e2e-expansion.mjs` 中，暂停菜单按键、明雷接触、密室石门走位为真实键盘操作；章节/支线对话选项通过 `DialogueSystem.selectOption` 程序化选择、战斗结算通过 `BattleScene.handleBattleEnd('victory', ...)` 快速结算以控制时长，**没有**对第三章 Boss 与支线伏击战做真实的逐回合数值/平衡性手工通关（战斗系统本身由 `e2e-battle` 与单元测试覆盖）。
- 新分支中章节二、第三章与灵丹殿采用 `loadMap` 直达验证剧情与触发器；原有 13 条传送门仍由 `e2e-map-portals.mjs` 真实走位，新地图的传送可达性与落点不压碰撞由 `tests/map-connectivity.test.ts`（13 张地图 BFS）及 `e2e-expansion` 的石门走位覆盖，未对全部新增传送门逐一做键盘长距离行走。
- 成就页仅验证页签可进入与成就存档持久化；11 项成就的条件由 `achievement-system.test.ts` 做纯逻辑校验。NG+ 验证“继承 + 重置 + 入口出现”，未做二周目全流程通关。
- 第三章 4 张新背景为程序绘制（PIL 渐变/几何），观感不等同于 AI 超分的旧背景；行走动画仍为程序化 bob/sway（无多帧行走素材）。
- 触控路径的代码保持可用，本地验证以桌面键鼠 E2E 为主，未对手机真机做新增内容的完整触控流程测试。


> **2026-12-17 更新**：8.3 中“无真实键盘对话/逐回合战斗/新增传送门走位/触控 E2E”的边界已在第 9 节补强；8.2 / 8.3 保留为 2026-12-16 的历史记录。

## 9. 真实流程验证、Boss 实测与触控冒烟（2026-12-17）

### 9.1 本轮改动摘要

- **补全 `qa-scripts/e2e-real-flow.mjs`（49 条断言）**：针对 8.3 列出的缺口，新增“真实键盘 + 真实逐回合战斗”的扩展内容 E2E，不再使用 `DialogueSystem.selectOption` 与 `BattleScene.handleBattleEnd` 快捷方式。
  - 对话：全部通过 `page.keyboard` 发送真实的 `Space` / 方向键事件驱动（空格跳过打字与推进、方向键移动高亮、空格确认），按节点 id 断言实际选中的选项链，如 `al_hongxiao_first→al_hongxiao_look→al_hongxiao_smell→al_hongxiao_door`、`al_yaotong_first→al_yaotong_clue→al_yaotong_after`、`sq_cat_offer→sq_cat_accept`、`sq_cat_found→sq_cat_found_pick`、`sq_cat_return→sq_cat_reward`、`ch3_guide_talk→ch3_guide_direction`。
  - 战斗：只用键盘驱动 `BattleScene` 真实回合——方向键在行动菜单选「攻击 / 剑诀 / 道具 / 防御」、空格确认、剑诀菜单选 `remote_sword_qi` 或 `heal_spring`、低血时用 `hp_potion`；不调用 `battleSystem` / `handleBattleEnd`，由 ATB 与伤害结算自然打完。
  - 脚本入口仅做最小状态准备（完成开场链后设 `chapter1_complete`、`checked_missing_disciple`、一段 Lv.5 中段培养与剑心 60；可用 `E2E_START_LEVEL` 覆盖起点等级），之后的任务旗标、奖励、传送全部由真实操作产生。
- **修复对话选项点击命中（`src/ui/dialogue-panel.ts`）**：`DialoguePanel` 选项 `Text` 位于经 `pinToScreen()` 固定在屏幕的容器内（容器 `scrollFactor=0`、`scale` 随相机 zoom 反算）。子项保持默认 `scrollFactor=1` 时 Phaser `hitTest` 按世界坐标反解，命中区整体偏移——**鼠标与触摸都点不到选项，此前只有键盘/推进区可用**。对每个选项 `Text` 设 `setScrollFactor(0)` 后命中区与视觉位置重合（`e2e-touch-expansion` 已验证触摸点选第 2 个选项 `ask_hint`）。
- **新增 `qa-scripts/e2e-touch-expansion.mjs`（16 条断言）**：`hasTouch + isMobile` 上下文（844×390，canvas 693×390）与真实触摸事件（CDP `touchStart/touchMove/touchEnd`、`page.touchscreen.tap`）。
- **数据校验收敛**：`src/data/quests.json` 中 3 个 reach 占位 `targetId` 改为真实地图 id（`return_housing→disciples_housing`、`back_mountain_brother→back_mountain`、`main_hall_cat→main_hall`）；`qa-scripts/validate-data.mjs` 承认“地图对象 id”为合法 reach 目标（`story_dantang_residue` / `story_xiaohan_forbidden` 是后山真实 `story_trigger`，任务箭头可定位），并把未被任何场景加载的 `demo-dialogue.json` 的 `elder` 占位好感目标按“文件:目标”精确登记为 `NOTE`。未知的新断裂仍照常 `WARN`/`ERROR`。
- `package.json` 的 `test:e2e` 依次追加 `e2e-real-flow.mjs` 与 `e2e-touch-expansion.mjs`（第 8、9 个脚本）。

### 9.2 验证结果（最终构建）

| 命令 / 脚本 | 结果 |
|---|---|
| `npm run typecheck` | ✅ 通过 |
| `npm run lint` | ✅ 0 error（9 个既有 `no-explicit-any` warning，未新增） |
| `npm run validate:data` | ✅ 0 个断裂错误、**0 个警告**、1 条已登记遗留说明（`demo-dialogue` 的 `elder` 占位角色；该文件未被运行时加载） |
| `npm test` | ✅ 31 个测试文件 / 410 个用例通过 |
| `npm run build` | ✅ 通过 |
| `e2e-real-flow.mjs` | ✅ **49/49**（起始 Lv.5 连跑两次与起始 Lv.4 一次均全绿） |
| `e2e-touch-expansion.mjs` | ✅ **16/16** |
| `npm run test:e2e`（9 个脚本） | ✅ **200/200**：`e2e-final` 12、`e2e-battle` 12、`e2e-systems` 21、`e2e-map-portals` 15、`e2e-playthrough` 21、`e2e-branches` 13、`e2e-expansion` 41、`e2e-real-flow` 49、`e2e-touch-expansion` 16 |

### 9.3 真实流程覆盖明细（`e2e-real-flow.mjs`）

- **灵丹殿**：由主殿真实按住方向键走入 `mh_to_alchemy` 到达灵丹殿；无凭据时真实按键顶石门 `ah_to_secret` 仍留在灵丹殿；真实键盘完成红绡 `look→smell→door→ask_yaotong` 与药童 `gentle→promise` 取得 `alchemy_clue`；再真实走入 `ah_to_secret` 进入密室，真实键盘选 `take→leave` 取得 `human_pill_evidence` 并写入 `human_pill_evidence_found`。
- **支线一·寻找灵猫**：真实键盘接取（`accept→go`）→ 主殿触发 `sq_cat_found` 并选 `pick→back` → 获得 `cat_hair`（+80 经验）→ 回居所 `deliver→promise` 写入 `side_missing_cat_delivered`。
- **支线二·大师兄的秘密**：真实键盘接取（`accept→go`）→ 后山触发萧寒对话 `stand→fight` → **真实逐回合伏击战**胜利 → 支线完成、获得 `brother_token` 与 `knows_brother_secret`（+220 经验，含任务 150 + 战斗 70）。
- **第三章**：真实走入 `secret_to_white_city` 抵达白城，真实键盘 `enter` 接取 `main_chapter3`；守碑人 `ask_tomb→thanks` 写入 `ch3_guide_met`；真实走入 `wc_to_sword_tomb` 抵达剑冢并走完开场；剑冢守灵 `accept` → **真实逐回合试炼战** → 写入 `ch3_tomb_trial_passed`（+150 经验）；真实走入 `st_to_seal` 到封印之地、`sg_to_memory` 到记忆空间；未击败云深子时心象只给 `ch3_memory_wait`（真实键盘选「暂退」）且不触发结局。
- **云深子 Boss（战败→重试→胜利）**：将生命设为 1 后真实对话选 `fight`，以「防御」真实战败；战败返回封印之地、**不写** `ch3_boss_defeated`、**无经验**、HP 恢复为最大生命的 35%（实测 63/180 与 58/166）、任务仍激活；**自然自动存档** 持久化 `player.stats.hp` 为 35% 残血且未通关（由战斗后自动存档写入，非赛前快照）；休整满血后再次真实对话选 `fight`，**真实逐回合击败云深子**，返回后写入 `ch3_boss_defeated` 并 +300 经验，战后对话 `ch3_boss_after→ch3_boss_after_2` 完成；再经 `sg_to_memory` 入记忆空间，真实键盘在 `ch3_memory_final` 选 `guard`（守护）→ **good 结局**；通关存档含 `main_chapter3`、`chapter3_complete` 与 `first_step / chapter3_clear / alchemy_truth / brother_secret / cat_home / sword_heart_clear / seal_breaker / five_paths` 等成就。
- **新增传送门真实往返（11 个）**：`mh_to_alchemy`、`ah_to_secret`、`secret_to_hall`、`secret_to_white_city`、`wc_to_sword_tomb`、`st_to_white_city`、`st_to_seal`、`sg_to_sword_tomb`、`sg_to_memory`、`ms_to_seal`、`ah_to_main_hall`；其中 `ah_to_secret` 走两次（无凭据被挡、有线索进入）。起点用 `place()` 放到门前，进入传送门本身是真实按住方向键走入并轮询地图切换，落点确认不反弹。
- 全程无 fatal console/page 错误。

### 9.4 Boss 与关键战斗实测数据（真实逐回合，无快捷结算）

| 战斗 | 起始等级 / 状态 | 回合数 | 行动统计 | 用药 | 最低血 | 战后 |
|---|---|---|---|---|---|---|
| 后山伏击（魔道探子×2） | Lv.5 满状态（166/166）入战，中途升级至 Lv.6 | 2 | 剑诀×2 | 0 | 155 | 胜，+220 经验（任务 150 + 战斗 70） |
| 剑冢守灵·无涯 | Lv.6 入战（155/196） | 3 | 剑诀×3 | 0 | 93 | 胜，+150 经验，升级回满 180/180 |
| 云深子（Lv.6，一次） | Lv.6 满血 180/230 | 4 | 剑诀×4 | 0 | 114 | 胜，+300 经验，余 114/180 |
| 云深子（Lv.6，另一次） | Lv.6 满血 180/230 | 9 | 剑诀×6、道具×3 | 3 | 69 | 胜，+300 经验，余 110/180 |
| 云深子（起始 Lv.4 路线，实际 Lv.5 入战） | Lv.5 满血 166/196 | 8 | 剑诀×5、道具×3、普攻×0 | 3 | 52 | 胜，+300 经验，升至 Lv.6 回满 180/180 |

**平衡结论**：在“初始铁剑 + 布衣、剑心 60（含 `remote_sword_qi`）、Lv.5～Lv.6”的合理进度下，云深子 4–9 回合可击败；Lv.5 需要 3 瓶小还丹、最低血 52/196 仍能过，属于“有压力但可通过”。**本轮未修改 `enemies.json` / `battle-groups.json` / 奖励数值**（实测可通，无需调整）；起始 Lv.4（战斗中升至 Lv.5 对 Boss）也验证可通过。样本量小（每档 1–2 次）且伤害带随机浮动/暴击，数据仅供后续调参参考。

### 9.5 触控冒烟结果与已知边界

`e2e-touch-expansion.mjs`（16/16 通过）验证：移动端上下文下 `TouchControls` 创建并激活；摇杆真实拖动使角色向右再向左移动、松手后方向归零（实测 60→123→69）；触摸 E 按钮与陈师妹交互打开 `sq_cat_offer`；触摸推进区跳过打字（文字速度设慢以确保“跳过”可确定复现），触摸点选第 2 项 `ask_hint`→ 再选 `accept`→`go` 后关闭对话并接取 `side_missing_cat`；触摸 M 按钮打开暂停菜单；触摸「羁绊」「剑心」「成就」新页签分别选中 9/10/11；触摸核心「状态」页签仍选中 0；再次触摸 M 关闭菜单；全程无 fatal 错误。

- 触控按钮在逻辑屏幕上的实际命中中心为 E=440、B=524、M=608（y≈309.6）：`TouchControls.createControls` 的 `btnGap=42` 加在经 zoom 换算后的世界坐标上，世界到逻辑屏幕比例为 `zoom/RENDER_SCALE=2`，已在脚本注释中说明。
- 本轮触控验证基于 Chromium 的 `hasTouch + isMobile` 上下文与 CDP 真实触摸事件，**不是真机**，也未覆盖战斗触控、抽奖/合成/设置等全部页面；新增内容的完整手机真机流程仍需人工验证。
- 对话选项的点击命中修复同样改善桌面鼠标点击（此前只能键盘或触摸推进区）；键盘路径不受影响（`e2e-systems` 等既有脚本回归通过）。

### 9.6 仍未覆盖 / 保留的边界

- 未做真机触控全流程；触控只覆盖“移动/交互/对话推进与点选/暂停菜单新页签/M 开关”冒烟。
- NG+ 仅由 `e2e-expansion` 验证入口、继承与重置，未做二周目全流程通关。
- 行走动画仍为 `player.ts` 的程序化 bob + rotation sway（无真实四方向多帧素材）；本轮未改美术/背景（第三章 4 张仍为 PIL 程序绘制），`docs/ASSETS_GUIDE.md` 说明保持有效。
- Boss 实测每档 1–2 次，随机浮动下更低等级（如 Lv.3）或不用药的极限情况未系统穷举；“是否必须用药”未作为门槛断言。

> **2026-12-17 追加（第 10 节）**：修复“行走时经常撞上看不见的墙”。第 9 节及此前各节的碰撞走位验证均基于旧碰撞数据，界面与走位断言仍有效；碰撞数据与调试开关见第 10 节。

## 10. 修复“隐形墙”：碰撞数据按背景插画重做 + 碰撞可视化调试（2026-12-17）

### 10.1 问题与根因

- **现象**：在地图中行走时经常撞到“墙”无法继续移动，但背景画面上看不出那里有障碍。
- **根因**：可通行与否完全由地图 JSON 的 `layers.collision.rects` 决定，它按 16px 瓦片网格手工写成、运行时只被 `MapLoader.loadMap()` 建成 `staticGroup` 物理刚体，**没有任何可见物体画在这些矩形上**。而背景是后来（`0b9b998`）才加入的一张 1920×1080 整幅插画，被 `createGroundSprites()` 用 `setDisplaySize` 拉伸铺满整张地图（例如 30×20 瓦片 = 480×320 世界像素）。两套数据彼此独立、从未按插画对位：
  - 旧数据 = 最外圈 1 瓦片厚的 4 条隐形边界 + 1～4 个拍脑袋的大矩形（13 张图共计 4～8 个 rect，无任何逐物件碰撞）。
  - 典型例子：**主殿**只有一个 10×4 瓦片（160×64 世界像素）的矩形压在大殿正中的地板上，而画面里十几根粗红柱、香炉全可穿行；**弟子居所**有 3 块 64×48 的大方块横在街道中部，旁边看着能走的路却被透明矩形挡住；**灵丹殿**的两块旧碰撞根本不在丹炉上；**剑冢**的两块旧矩形压在剑林空地上；**山门**最外圈 1 瓦片的隐形边界会让人在云海边莫名停住。
- **叠加证据**（把旧/新碰撞矩形画到背景图上；新碰撞叠图为 `qa-temp/collision-diag/new-*.jpg`，旧数据叠图为 `*-overlay.jpg`）：
  - 旧：`disciples_housing-overlay.jpg`、`main_hall-overlay.jpg` —— 黄色旧碰撞框与插画里的摊位/柱子/地面不对应。
  - 新：`new-main_hall.jpg`（6 个柱基 + 后殿台座）、`new-gate.jpg`（两座石碑、山门两柱、两侧岩石）、`new-alchemy_hall.jpg`（4 口丹炉）、`new-meditation_room.jpg`（4 个蒲团 + 香炉）、`new-alchemy_secret_room.jpg`（3 簇水晶）、`new-seal_grounds.jpg`（4 根巨柱）、`new-library.jpg`（左右两排书架）——绿色新框均落在画面上可辨认的障碍物上。

### 10.2 本轮改动

- **13 张地图的 `layers.collision.rects` 全部按背景重写**（`src/data/maps/*.json`）：
  - 删除所有 1 瓦片厚的隐形边界条 —— 改由 `physics.world.setBounds()` + 玩家 `setCollideWorldBounds(true)` 约束，玩家可以走到画面边缘，不再被隐形边界提前拦住。
  - 删除拍脑袋的大矩形；只为插画里**可辨认的落地障碍物**建碰撞（轴对齐矩形，沿用瓦片坐标、允许小数以便贴合）：

    | 地图 | 新碰撞（tile 坐标 [x,y,w,h]） | 对应画面 |
    |---|---|---|
    | gate | [10.3,10,1.6,5.8] [28.5,10,1.6,5.8] [16.1,3.7,1.4,5.6] [22.6,3.7,1.6,5.6] [0,16.4,9,5.6] [30.6,16.4,9.4,5.6] | 左右石碑、山门两根立柱、两侧岩石灌木 |
    | main_hall | [3.8,18,5.5,2.4] [30.3,18,5.5,2.4] [10.6,12,4.8,1.3] [25.1,12,4.1,1.3] [13.5,7.4,2.4,1.2] [21.9,7.4,2.6,1.2] [17.9,4,3.8,2.9] | 6 个柱基 + 后殿台座 |
    | disciples_housing | [8.9,8.5,1.6,3] [17.8,12.8,2.9,3] [24.8,13.2,2.8,4.2] | 左侧灌木、右侧盆栽树底、右前岩石 |
    | meditation_room | [1.9,8.8,2.7,2] [13.9,8.7,4.2,2.1] [0.7,12,4.2,2.5] [15,12,4.2,2.5] [9,8.1,1.8,1.7] | 4 个蒲团（左上蒲团修小以不压出生点）+ 香炉 |
    | alchemy_hall | [0.3,13.2,3,4] [3.7,10.5,4.2,3.8] [22.4,11.2,3.1,3.6] [26.1,12.4,3.8,3.9] | 4 口丹炉/药鼎 |
    | alchemy_secret_room | [1.7,8.1,2.4,3.3] [10.4,8.7,1.6,2.6] [15.9,9,4,2.4] | 左/中/右 3 簇水晶（留出通往密道与祭坛的路线） |
    | seal_grounds | [2.4,2,2.8,13.5] [8.3,2,2.9,13.5] [20.2,2,2.8,13.5] [26.3,2,2.7,13.5] | 4 根巨大立柱 |
    | library | [0,2.2,6.2,13] [13.3,2.2,6.7,13] | 左右两排大书架（中间光柱过道可走；同时移除 `objects.items` 中 4 条从未被运行时消费的旧 `type:"collision"` 死数据 bookshelf_1..4） |
    | yunlai_town | [20.2,12.2,2.6,3] | 右侧摊位货台 |
    | back_mountain / sword_tomb / white_city / memory_space | `[]` | 森林/剑林/雪城/心象没有明确的落地障碍，整片可走（原先的 3/2 块旧隐形块与边界条一并删除） |
- **落点修正**：`alchemy_hall.ah_to_main_hall` 的落点 `(320,96)` 原本落在主殿后殿台座的新碰撞里（`tests/map-connectivity.test.ts` 抓到），改为台座前的空地 `(320,120)`；可达性测试通过。
- **碰撞可视化调试开关**：
  - 新增 `src/utils/collision-debug.ts`（`parseCollisionDebug` 纯函数 + `isCollisionDebugEnabled`）：地址加 `?collision=1` 或控制台执行 `localStorage.setItem('sitc_collision_debug','1')` 后刷新即可开启；默认关闭。
  - `MapLoader.createCollisionDebugOverlay()` 在地图上画出 `collision.rects` 对应的半透明红块（黄色描边、depth 40、不可交互）；`OverworldScene.loadMap()` 的清理列表加入 `collision-debug`，切图不残留。
  - `tests/collision-debug.test.ts`：4 个用例（默认关、`?collision=1` 开/其它值不开、localStorage 开关、非浏览器环境安全返回 false）。
  - 开启后截图：`qa-temp/e2e-map-portals/collision-debug-gate.png`。

### 10.3 验证结果

| 检查 | 结果 |
|---|---|
| `npm run typecheck` | ✅ 通过 |
| `npm run lint` | ✅ 0 error（9 个既有 `no-explicit-any` warning） |
| `npm test` | ✅ 32 个文件 / 414 个用例通过（新增 `tests/collision-debug.test.ts` 4 例；`map-connectivity` 的 BFS 可达性/落点校验全部通过） |
| `npm run build` | ✅ 通过 |
| `e2e-map-portals.mjs` | ✅ 19/19：13 条传送门真实走位全部仍通过；新增 4 条见下 |
| 完整 `npm run test:e2e`（9 脚本） | ✅ **204/204**，exit 0：`e2e-final` 12、`e2e-battle` 12、`e2e-systems` 21、`e2e-map-portals` 19、`e2e-playthrough` 21、`e2e-branches` 13、`e2e-expansion` 41、`e2e-real-flow` 49、`e2e-touch-expansion` 16 |
| `npm run validate:data` | ✅ 0 error / 0 warning / 1 条已登记 NOTE（未新增警告） |

`e2e-map-portals.mjs` 新增的 4 条断言：

1. **默认不生成调试层**：未带 `?collision=1` 时地图上无 `collision-debug` 对象（零额外开销）。
2. **`?collision=1` 高亮层几何正确**：重载带参数页面并走“继续游戏”后，经真实场景切换（`transitionToScene → scene.start → create → loadMap + setupCollisions`）进入山门；`collision-debug` 对象恰为 6 个，位置/尺寸与 `gate.json` 的 6 个 rect 换算到世界坐标后的值逐一相符（误差 < 0.3）。
3. **可见障碍真实挡路**：把玩家放到山门左侧石碑下方 `(180,276)`，真实按住 `ArrowUp` 1000ms，玩家停在 `y=255`（石碑下沿外侧）——若没有碰撞会走到 `y≈195` 钻入石碑；说明新碰撞已真实生效、且挡的是画面上看得见的石碑。截图 `collision-debug-gate.png`。
4. **旧隐形边界不再挡路**：从山门廊内 `(320,100)` 按住 `ArrowUp` 1200ms，玩家走到 `y=4`（接近世界顶沿）；旧版 1 瓦片顶部边界会停在 `y≈21`。

> 说明：`e2e-real-flow.mjs` / `e2e-expansion.mjs` 的 `place()` / `loadAt()` 是测试辅助的直接定位：它们调用 `loadMap()` 时旧 collider 会被销毁而不会重建（游戏正常切图走 `scene.start → create → setupCollisions()` 会自动重建），因此这些脚本中的“传送走位”只证明输入路径可达，不用于证明“被障碍物挡住”。阻挡效果由上面第 3、4 条（真实 `scene.start` 重建 collider 后按住方向键）验证。

### 10.4 本轮重做后的边界与仍存在的取舍

- **“与背景对齐”的取舍**：本轮采用“**只为插画里可辨认的落地障碍物建碰撞，其余保持可走**”，没有把可走区严格限制为“地面/道路”：
  - 山门的上方浮云与远山、白城/剑冢/记忆空间与后山的整片画面仍可通行（这些图的旧碰撞都是随意的隐形块，清空后无隐形墙，但能“走到天空/屋顶上”的观感依旧存在）；
  - 弟子居所、云来镇的摊位/建筑只有个别落地物件有碰撞，摊位纵深、屋檐等背景区域仍可穿行；主殿仍有少量远处小柱未逐一建碰撞；灵丹殿两侧书架/后墙为背景不阻挡（NPC 站于其前的走道可通行）。
  - 若要做到“可走区 = 画面里的地面/通道”，需要重画构图或逐张做像素级掩码/多边形碰撞，属于下一轮美术/关卡迭代，本轮未做也不夸大为已完成。
- **精度**：碰撞仍是轴对齐矩形，没有斜向边或像素级 mask；新矩形为人工按叠加图（`new-*.jpg`）目测标定，边缘有少量近似，不保证逐像素贴合插画描边。
- **旧数据未保留**：旧 border 条与大矩形已删除（如需回看见 git 历史）；依赖旧隐形块的走位路径已由 13 条真实传送门走位 + 各脚本回归确认仍可达。
- 与上一轮相同：真机触控全流程、NG+ 二周目全流程、多帧行走动画、第三章背景美化未做/未穷举；碰撞重做不涉及剧情、数值、奖励、存档格式或 UI 布局。
