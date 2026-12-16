import { Scene } from 'phaser';
import { GAME_WIDTH, GAME_HEIGHT } from '../constants';
import { setupLogicalCamera } from '../utils/camera';
import { BGM_TRACKS, bgmAudioPath } from '../systems/audio-system';

export class BootScene extends Scene {
  constructor() {
    super({ key: 'BootScene' });
  }

  preload(): void {
    setupLogicalCamera(this);
    this.createLoadingBar();

    // === Backgrounds ===
    this.load.image('bg_title', 'assets/images/backgrounds/bg_title.jpg');
    this.load.image('bg_battle_forest', 'assets/images/backgrounds/bg_battle_forest.jpg');
    this.load.image('bg_battle_hall', 'assets/images/backgrounds/bg_battle_hall.jpg');
    this.load.image('bg_battle_cave', 'assets/images/backgrounds/bg_battle_cave.jpg');
    // Pixel art map backgrounds (replacing solid color tiles)
    this.load.image('bg_gate', 'assets/images/backgrounds/bg_gate.jpg');
    this.load.image('bg_main_hall', 'assets/images/backgrounds/bg_main_hall.jpg');
    this.load.image('bg_disciples_housing', 'assets/images/backgrounds/bg_disciples_housing.jpg');
    this.load.image('bg_back_mountain', 'assets/images/backgrounds/bg_back_mountain.jpg');
    this.load.image('bg_meditation_room', 'assets/images/backgrounds/bg_meditation_room.jpg');
    this.load.image('bg_yunlai_town', 'assets/images/backgrounds/bg_yunlai_town.jpg');
    this.load.image('bg_library', 'assets/images/backgrounds/bg_library.jpg');
    this.load.image('bg_alchemy_hall', 'assets/images/backgrounds/bg_alchemy_hall.jpg');
    this.load.image('bg_white_city', 'assets/images/backgrounds/bg_white_city.jpg');
    this.load.image('bg_sword_tomb', 'assets/images/backgrounds/bg_sword_tomb.jpg');
    this.load.image('bg_seal_grounds', 'assets/images/backgrounds/bg_seal_grounds.jpg');
    this.load.image('bg_memory_space', 'assets/images/backgrounds/bg_memory_space.jpg');

    // === Audio ===
    // Original BGM tracks (synthesized by scripts/generate_bgm.py). A missing
    // file is logged by the loader error handler and the game stays silent.
    for (const key of BGM_TRACKS) {
      this.load.audio(key, [bgmAudioPath(key)]);
    }

    // === Player ===
    this.load.image('player_idle', 'assets/images/characters/player/player_idle.png');
    this.load.image('player_portrait', 'assets/images/characters/player/player_portrait.png');
    // High-resolution chibi overworld sprites (art is scaled down to the old
    // 24px logical height at runtime so world positions / collisions stay put).
    this.load.image('player_sprite', 'assets/images/characters/player/player_sprite.png');

    // === NPC overworld sprites (high-resolution chibi art) ===
    this.load.image('npc_master', 'assets/images/characters/npcs/npc_master_sprite.png');
    this.load.image('npc_senior_brother', 'assets/images/characters/npcs/npc_senior_brother_sprite.png');
    this.load.image('npc_second_sister', 'assets/images/characters/npcs/npc_hongxiao_sprite.png');
    this.load.image('npc_third_brother', 'assets/images/characters/npcs/npc_disciple_sprite.png');
    this.load.image('npc_junior_sister', 'assets/images/characters/npcs/npc_junior_sister_sprite.png');
    this.load.image('npc_spirit_pet', 'assets/images/characters/npcs/npc_spirit_pet_sprite.png');
    this.load.image('npc_xiaohan', 'assets/images/characters/npcs/npc_xiaohan_sprite.png');
    this.load.image('npc_hongxiao', 'assets/images/characters/npcs/npc_hongxiao_sprite.png');
    this.load.image('npc_moyan', 'assets/images/characters/npcs/npc_moyan_sprite.png');
    this.load.image('npc_baizhi', 'assets/images/characters/npcs/npc_baizhi_sprite.png');
    this.load.image('npc_xuetuan', 'assets/images/characters/npcs/npc_spirit_pet_sprite.png');
    this.load.image('npc_disciple', 'assets/images/characters/npcs/npc_disciple_sprite.png');
    this.load.image('npc_town_merchant_sprite', 'assets/images/characters/npcs/npc_town_merchant_sprite.png');
    // === NPC Portraits (for dialogue panels) ===
    this.load.image('npc_master_portrait', 'assets/images/characters/npcs/npc_master_portrait.png');
    this.load.image('npc_senior_brother_portrait', 'assets/images/characters/npcs/npc_senior_brother_portrait.png');
    this.load.image('npc_second_sister_portrait', 'assets/images/characters/npcs/npc_second_sister_portrait.png');
    this.load.image('npc_third_brother_portrait', 'assets/images/characters/npcs/npc_third_brother_portrait.png');
    this.load.image('npc_junior_sister_portrait', 'assets/images/characters/npcs/npc_junior_sister_portrait.png');
    this.load.image('npc_spirit_pet_portrait', 'assets/images/characters/npcs/npc_spirit_pet_portrait.png');
    // Additional portraits for key characters
    this.load.image('npc_xiaohan_portrait', 'assets/images/characters/npcs/npc_xiaohan_portrait.png');
    this.load.image('npc_hongxiao_portrait', 'assets/images/characters/npcs/npc_hongxiao_portrait.png');
    this.load.image('npc_moyan_portrait', 'assets/images/characters/npcs/npc_moyan_portrait.png');
    this.load.image('npc_baizhi_portrait', 'assets/images/characters/npcs/npc_baizhi_portrait.png');
    this.load.image('npc_xuetuan_portrait', 'assets/images/characters/npcs/npc_xuetuan_portrait.png');
    this.load.image('npc_disciple_portrait', 'assets/images/characters/npcs/npc_disciple_portrait.png');
    this.load.image('npc_town_merchant_portrait', 'assets/images/characters/npcs/npc_town_merchant_portrait.png');

    // === Enemies ===
    this.load.image('enemy_wolf', 'assets/images/characters/enemies/enemy_wolf.png');
    this.load.image('enemy_bandit', 'assets/images/characters/enemies/enemy_bandit.png');
    this.load.image('enemy_spirit', 'assets/images/characters/enemies/enemy_spirit.png');
    this.load.image('enemy_elder_1', 'assets/images/characters/enemies/enemy_elder_1.png');
    this.load.image('enemy_shadow_clone', 'assets/images/characters/enemies/enemy_shadow_clone.png');
    // Missing enemy sprites (will fall back to colored rectangle until generated)
    this.load.image('enemy_stone_golem', 'assets/images/characters/enemies/enemy_stone_golem.png');
    this.load.image('enemy_flame_fox', 'assets/images/characters/enemies/enemy_flame_fox.png');
    this.load.image('enemy_water_serpent', 'assets/images/characters/enemies/enemy_water_serpent.png');
    this.load.image('enemy_metal_blade', 'assets/images/characters/enemies/enemy_metal_blade.png');

    // === UI ===
    this.load.image('ui_frame_9patch', 'assets/images/ui/ui_frame_9patch.png');
    this.load.image('ui_bars_and_icons', 'assets/images/ui/ui_bars_and_icons.png');
    this.load.image('ui_dialogue_bg', 'assets/images/ui/ui_dialogue_bg.png');
    this.load.image('ui_dialogue_box', 'assets/images/ui/dialogue_box.png');
    this.load.image('ui_panel_inventory', 'assets/images/ui/ui_panel_inventory.png');
    this.load.image('ui_element_icons_grid', 'assets/images/ui/ui_element_icons_grid.png');

    // === Objects ===
    this.load.image('teleport_marker', 'assets/images/objects/teleport_marker.png');

    // === Tilesets ===
    this.load.image('tileset_ground', 'assets/images/tilesets/tileset_ground.png');
    this.load.image('tileset_building', 'assets/images/tilesets/tileset_building.png');
    this.load.image('tileset_props', 'assets/images/tilesets/tileset_props.png');

    // === Effects ===
    this.load.image('fx_slash', 'assets/images/effects/fx_slash.png');
    this.load.image('fx_fire', 'assets/images/effects/fx_fire.png');
    this.load.image('fx_ice', 'assets/images/effects/fx_ice.png');
    this.load.image('fx_thunder', 'assets/images/effects/fx_thunder.png');
    this.load.image('fx_heal', 'assets/images/effects/fx_heal.png');
    this.load.image('fx_buff', 'assets/images/effects/fx_buff.png');
    this.load.image('fx_levelup', 'assets/images/effects/fx_levelup.png');
    this.load.image('fx_hit', 'assets/images/effects/fx_hit.png');
  }

  create(): void {
    const canvas = this.game.canvas;
    const ctx = this.game.context;
    if (ctx && 'imageSmoothingEnabled' in ctx) {
      (ctx as CanvasRenderingContext2D).imageSmoothingEnabled = true;
    }
    // 高分辨率插画风格素材需要平滑缩放；pixelated 会把 1920 画布在 Retina 屏上
    // 放大成明显色块。背景/立绘/精灵/敌人纹理也单独切到 LINEAR 过滤。
    canvas.style.imageRendering = 'auto';
    this.applyHighResTextureFilters();

    this.cameras.main.fadeOut(500, 0, 0, 0);
    this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
      this.scene.start('TitleScene');
    });
  }

  /**
   * The visual assets were remastered to high-resolution illustrations
   * (1920x1080 backgrounds, 256px portraits, ~8x enemies, chibi overworld
   * sprites). Keep the crisp graphics UI on NEAREST, but let these smooth
   * illustrations downsample with LINEAR filtering.
   */
  private applyHighResTextureFilters(): void {
    for (const key of this.textures.getTextureKeys()) {
      const isIllustration =
        key.startsWith('bg_') ||
        key.startsWith('enemy_') ||
        key === 'teleport_marker' ||
        key === 'player_sprite' ||
        key === 'player_idle' ||
        key === 'player_portrait' ||
        (key.startsWith('npc_') && !key.endsWith('_walk'));
      if (isIllustration) {
        this.textures.get(key).setFilter(Phaser.Textures.FilterMode.LINEAR);
      }
    }
  }

  private createLoadingBar(): void {
    const width = 100;
    const height = 10;
    const x = GAME_WIDTH / 2 - width / 2;
    const y = GAME_HEIGHT / 2 - height / 2;

    const progressBox = this.add.graphics();
    progressBox.fillStyle(0x222222, 0.8);
    progressBox.fillRect(x, y, width, height);

    const progressBar = this.add.graphics();

    this.load.on(Phaser.Loader.Events.PROGRESS, (value: number) => {
      progressBar.clear();
      progressBar.fillStyle(0xffffff, 1);
      progressBar.fillRect(x + 2, y + 2, (width - 4) * value, height - 4);
    });

    // A failed file must not stall boot: log it and keep loading the rest.
    // Scenes that need the missing texture apply their own visual fallback.
    this.load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, (file: Phaser.Loader.File) => {
      console.warn(`[BootScene] Failed to load asset "${file.key}" from ${file.url}`);
    });

    this.load.once(Phaser.Loader.Events.COMPLETE, () => {
      progressBar.destroy();
      progressBox.destroy();
    });
  }
}
