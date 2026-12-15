import { Scene } from 'phaser';
import { QuestSystem } from '../systems/quest-system';
import { GAME_WIDTH } from '../constants';
import { pinToScreen, uiTextStyle } from './text-style';
import {
  getQuestDisplayInfo,
  getNextTrackedQuestId,
} from './quest-tracker-hud-logic';
export type { QuestDisplayInfo } from './quest-tracker-hud-logic';

const HUD_WIDTH = 208;
const HUD_HEIGHT = 58;

export class QuestTrackerHUD {
  private scene: Scene;
  private questSystem: QuestSystem;
  private trackedQuestId: string | null = null;
  private container!: Phaser.GameObjects.Container;
  private bg!: Phaser.GameObjects.Rectangle;
  private nameText!: Phaser.GameObjects.Text;
  private descText!: Phaser.GameObjects.Text;
  private statusText!: Phaser.GameObjects.Text;
  private lastSwitchTime = 0;
  private lastInfoJson = '';
  private lastTargetInMap = true;

  constructor(scene: Scene, questSystem: QuestSystem) {
    this.scene = scene;
    this.questSystem = questSystem;
    this.createElements();
    this.update(true);
  }

  private createElements(): void {
    this.container = this.scene.add.container(0, 0);
    this.container.setDepth(90);

    this.bg = this.scene.add.rectangle(0, 0, HUD_WIDTH, HUD_HEIGHT, 0x080d18, 0.82);
    this.bg.setOrigin(0, 0);
    this.bg.setStrokeStyle(1, 0x4a90d9, 0.8);
    this.container.add(this.bg);

    this.nameText = this.scene.add.text(10, 6, '', uiTextStyle({
      fontSize: '11px',
      color: '#7fc2ff',
      padding: { x: 0, y: 0 },
    }));
    this.container.add(this.nameText);

    this.descText = this.scene.add.text(10, 23, '', uiTextStyle({
      fontSize: '9px',
      color: '#e8e8e8',
      padding: { x: 0, y: 0 },
      wordWrap: { width: HUD_WIDTH - 20, useAdvancedWrap: true },
    }));
    this.container.add(this.descText);

    this.statusText = this.scene.add.text(10, 43, '', uiTextStyle({
      fontSize: '8px',
      color: '#8c99ad',
      padding: { x: 0, y: 0 },
    }));
    this.container.add(this.statusText);

    // Children use screen-space coordinates; pin the container to the
    // top-right corner and counter the overworld camera zoom.
    pinToScreen(this.scene, this.container, GAME_WIDTH - HUD_WIDTH - 8, 8);
  }

  update(targetInCurrentMap: boolean = true): void {
    // Auto-select the first active quest when the tracker was just created or
    // the previously tracked quest finished. Without this the HUD showed
    // "暂无追踪任务" during every auto-triggered story dialogue.
    this.trackedQuestId = this.getTrackedQuestId();
    const info = getQuestDisplayInfo(this.questSystem, this.trackedQuestId, targetInCurrentMap);
    const infoJson = JSON.stringify(info);
    if (infoJson === this.lastInfoJson && targetInCurrentMap === this.lastTargetInMap) {
      return;
    }
    this.lastInfoJson = infoJson;
    this.lastTargetInMap = targetInCurrentMap;

    if (!info) {
      this.nameText.setText('暂无追踪任务');
      this.descText.setText('');
      this.statusText.setText('');
      this.bg.setStrokeStyle(1, 0x666666, 0.8);
      // Don't show an empty black box before the first quest is accepted.
      this.container.setVisible(this.questSystem.getActiveQuests().length > 0);
      return;
    }

    this.container.setVisible(true);
    this.nameText.setText(info.name);
    this.descText.setText(info.description);
    this.statusText.setText(info.statusText || 'Tab 切换追踪');
    this.bg.setStrokeStyle(1, 0x4a90d9, 0.85);
  }

  cycleTrackedQuest(): void {
    const now = Date.now();
    if (now - this.lastSwitchTime < 200) return;
    this.lastSwitchTime = now;

    this.trackedQuestId = getNextTrackedQuestId(
      this.questSystem.getActiveQuests(),
      this.questSystem,
      this.trackedQuestId
    );
    // Force the next update() to repaint the new quest even when the stage
    // text happens to be identical.
    this.lastInfoJson = '';

    this.bg.setStrokeStyle(2, 0xffffff, 1);
    this.scene.time.delayedCall(150, () => {
      if (this.container.active) {
        this.bg.setStrokeStyle(1, 0x4a90d9, 0.85);
      }
    });
  }

  getTrackedQuestId(): string | null {
    const activeQuests = this.questSystem.getActiveQuests();
    if (this.trackedQuestId && activeQuests.some((q) => q.questId === this.trackedQuestId)) {
      return this.trackedQuestId;
    }
    this.trackedQuestId = getNextTrackedQuestId(activeQuests, this.questSystem, null);
    return this.trackedQuestId;
  }

  setTrackedQuestId(id: string | null): void {
    this.trackedQuestId = id;
    this.lastInfoJson = '';
  }

  destroy(): void {
    this.container.destroy();
  }
}
