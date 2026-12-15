import { EventEmitter } from '../utils/event-emitter';
import type {
  DialogueData,
  DialogueNode,
  DialogueOption,
  DialogueCondition,
  DialogueEffect,
  DialogueState,
  DialogueHistoryEntry,
} from '../types/dialogue';

export type OnNodeChangeCallback = (node: DialogueNode, state: DialogueState) => void;
export type OnDialogueEndCallback = (state: DialogueState) => void;

interface GameContext {
  flags: Record<string, boolean | number | string>;
  stats: Record<string, number>;
  affinity: Record<string, number>;
  morality: number;
  swordHeart: number;
  realm: string;
  realmStage?: string;
  inventory: Record<string, number>;
}

export class DialogueSystem {
  // Upper bound for recorded history entries. A cyclic dialogue tree
  // (A -> B -> A) would otherwise grow history without limit.
  private static readonly MAX_HISTORY_ENTRIES = 1000;

  private eventEmitter = new EventEmitter();
  private dialogueData!: DialogueData;
  private state!: DialogueState;
  private context: GameContext;
  private onNodeChange?: OnNodeChangeCallback;
  private onDialogueEnd?: OnDialogueEndCallback;

  constructor(context?: Partial<GameContext>) {
    this.context = {
      flags: {},
      stats: {},
      affinity: {},
      morality: 0,
      swordHeart: 0,
      realm: 'qi_refining',
      realmStage: 'early',
      inventory: {},
      ...context,
    };
  }

  on(event: string, callback: (data: unknown) => void): void {
    this.eventEmitter.on(event, callback);
  }

  off(event: string, callback: (data: unknown) => void): void {
    this.eventEmitter.off(event, callback);
  }

  private emit(event: string, data?: unknown): void {
    this.eventEmitter.emit(event, data);
  }

  loadDialogue(data: DialogueData, startNodeId?: string): void {
    this.dialogueData = data;
    // Fall back to the dialogue's own start node when the requested
    // start node does not exist, so start() never soft-locks.
    const initialNodeId =
      startNodeId && data.nodes[startNodeId] ? startNodeId : data.startNodeId;
    this.state = {
      dialogueId: data.id,
      currentNodeId: initialNodeId,
      history: [],
    };
  }

  start(): void {
    const node = this.getCurrentNode();
    if (node) {
      this.recordHistory(node);
      this.onNodeChange?.(node, this.state);
    }
  }

  selectOption(optionIndex: number): void {
    const node = this.getCurrentNode();
    if (!node) return;

    const visibleOptions = this.getVisibleOptions(node);
    if (optionIndex < 0 || optionIndex >= visibleOptions.length) return;
    const option = visibleOptions[optionIndex];
    if (!option) return;

    // Record selection
    const lastEntry = this.state.history[this.state.history.length - 1];
    if (lastEntry) {
      lastEntry.selectedOptionId = option.id;
    }

    // Execute effects
    for (const effect of option.effects) {
      this.executeEffect(effect);
    }

    // Navigate to next node
    if (option.nextNodeId) {
      const nextNode = this.dialogueData.nodes[option.nextNodeId];
      if (nextNode) {
        this.state.currentNodeId = option.nextNodeId;
        this.recordHistory(nextNode);
        this.onNodeChange?.(nextNode, this.state);
      } else {
        // The target node is missing from the data: treat the dialogue as
        // finished instead of soft-locking on an unreachable node id.
        this.endDialogue();
      }
    } else {
      this.endDialogue();
    }
  }

  getCurrentNode(): DialogueNode | null {
    if (!this.dialogueData || !this.state) return null;
    return this.dialogueData.nodes[this.state.currentNodeId] ?? null;
  }

  getVisibleOptions(node: DialogueNode): DialogueOption[] {
    return node.options.filter((option) => this.checkCondition(option.condition));
  }

  getState(): DialogueState {
    return this.state;
  }

  getHistory(): DialogueHistoryEntry[] {
    return this.state.history;
  }

  setCallbacks(
    onNodeChange: OnNodeChangeCallback,
    onDialogueEnd: OnDialogueEndCallback
  ): void {
    this.onNodeChange = onNodeChange;
    this.onDialogueEnd = onDialogueEnd;
  }

  updateContext(updates: Partial<GameContext>): void {
    this.context = { ...this.context, ...updates };
  }

  private checkCondition(condition?: DialogueCondition): boolean {
    if (!condition) return true;

    switch (condition.type) {
      case 'stat_check':
        return (this.context.stats[condition.stat] ?? 0) >= condition.minValue;

      case 'affinity_check':
        return (this.context.affinity[condition.npcId] ?? 0) >= condition.minValue;

      case 'item_check': {
        const qty = this.context.inventory[condition.itemId] ?? 0;
        return qty >= (condition.quantity ?? 1);
      }

      case 'flag_check':
        return this.context.flags[condition.flag] === condition.value;

      case 'morality_check': {
        const val = this.context.morality;
        if (condition.min !== undefined && val < condition.min) return false;
        if (condition.max !== undefined && val > condition.max) return false;
        return true;
      }

      case 'realm_check': {
        if (this.context.realm !== condition.realm) return false;
        if (condition.stage && this.context.realmStage !== condition.stage) return false;
        return true;
      }

      case 'compound': {
        if (condition.operator === 'and') {
          return condition.conditions.every((c) => this.checkCondition(c));
        } else {
          return condition.conditions.some((c) => this.checkCondition(c));
        }
      }

      default:
        return true;
    }
  }

  private executeEffect(effect: DialogueEffect): void {
    switch (effect.type) {
      case 'set_flag':
        this.context.flags[effect.flag] = effect.value;
        this.emit('effect:set_flag', { effect, currentFlags: { ...this.context.flags } });
        break;

      case 'change_affinity': {
        const current = this.context.affinity[effect.npcId] ?? 0;
        this.context.affinity[effect.npcId] = current + effect.delta;
        this.emit('effect:change_affinity', { effect, currentAffinity: { ...this.context.affinity } });
        break;
      }

      case 'change_morality':
        this.context.morality += effect.delta;
        this.emit('effect:change_morality', { effect, currentMorality: this.context.morality });
        break;

      case 'change_sword_heart':
        this.context.swordHeart += effect.delta;
        this.emit('effect:change_sword_heart', { effect, currentSwordHeart: this.context.swordHeart });
        break;

      case 'add_item': {
        const current = this.context.inventory[effect.itemId] ?? 0;
        this.context.inventory[effect.itemId] = current + effect.quantity;
        this.emit('effect:add_item', { effect, currentInventory: { ...this.context.inventory } });
        break;
      }

      case 'remove_item': {
        const current = this.context.inventory[effect.itemId] ?? 0;
        this.context.inventory[effect.itemId] = Math.max(0, current - effect.quantity);
        this.emit('effect:remove_item', { effect, currentInventory: { ...this.context.inventory } });
        break;
      }

      case 'start_battle':
        this.emit('start_battle', { enemyGroupId: effect.enemyGroupId });
        break;
      case 'start_quest':
        this.emit('start_quest', { questId: effect.questId });
        break;
      case 'advance_quest':
        this.emit('advance_quest', { questId: effect.questId, stage: effect.stage });
        break;
      case 'complete_quest':
        this.emit('complete_quest', { questId: effect.questId });
        break;
      case 'teleport':
        this.emit('teleport', { scene: effect.scene, x: effect.x, y: effect.y });
        break;
      case 'trigger_ending':
        this.emit('trigger_ending', { route: effect.route });
        break;
      case 'unlock_skill':
        this.emit('effect:unlock_skill', { effect });
        break;
      case 'play_sound':
      case 'show_animation':
      case 'delay':
        break;
    }
  }

  private recordHistory(node: DialogueNode): void {
    if (this.state.history.length >= DialogueSystem.MAX_HISTORY_ENTRIES) {
      // Bound memory usage in pathological cyclic dialogues: drop the oldest
      // entries once the cap is reached.
      this.state.history.shift();
    }
    this.state.history.push({
      nodeId: node.id,
      speaker: node.speaker,
      text: node.text,
      timestamp: Date.now(),
    });
  }

  private endDialogue(): void {
    this.onDialogueEnd?.(this.state);
  }
}
