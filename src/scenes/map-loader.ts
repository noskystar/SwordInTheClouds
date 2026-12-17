import { Scene } from 'phaser';
import { isCollisionDebugEnabled } from '../utils/collision-debug';

export interface MapObject {
  id: string;
  type: 'teleport' | 'interactable' | 'encounter' | 'story_trigger';
  x: number;
  y: number;
  w: number;
  h: number;
  target?: string;
  targetX?: number;
  targetY?: number;
  action?: string;
  dialogueId?: string;
  battleGroupId?: string;
  // P1.1: teleport-specific fields with proper types
  locked?: boolean;
  condition?: {
    type: string;
    hint?: string;
    itemId?: string;
    flag?: string;
    flags?: string[];
  };
}

export interface MapCollisionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MapData {
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  spawnPoint: { x: number; y: number };
  bg?: string; // background image key, e.g. 'bg_gate'
  layers: {
    ground: { type: string; fill: string };
    collision: { type: string; rects: MapCollisionRect[] };
    objects: { type: string; items: MapObject[] };
  };
}

export interface LoadedMap {
  width: number;
  height: number;
  spawnPoint: { x: number; y: number };
  obstacles: Phaser.Physics.Arcade.StaticGroup;
  objects: MapObject[];
  groundSprites: Phaser.GameObjects.Image[];
}

const GROUND_COLORS: Record<string, number> = {
  stone: 0x8b7355,
  marble: 0xdddddd,
  wood: 0x8b5a2b,
  tatami: 0xc4a35a,
  forest: 0x2d5a2d,
};

/** Debug 可视化颜色（按对象类型） */

export class MapLoader {
  /** 是否绘制碰撞调试高亮层（?collision=1 或 localStorage 开关；仅开发排查用）。 */
  private readonly collisionDebug: boolean = isCollisionDebugEnabled();

  constructor(private scene: Scene) {}

  loadMap(mapData: MapData): LoadedMap {
    const tw = mapData.tileWidth;
    const th = mapData.tileHeight;
    const cols = mapData.width;
    const rows = mapData.height;
    const mapWidth = cols * tw;
    const mapHeight = rows * th;

    const groundKey = this.ensureGroundTileTexture(mapData, tw, th);
    const groundSprites = this.createGroundSprites(groundKey, cols, rows, tw, th, mapWidth, mapHeight, mapData);

    const obstacles = this.scene.physics.add.staticGroup();
    for (const rect of mapData.layers.collision.rects) {
      const obstacle = obstacles.create(
        rect.x * tw + (rect.w * tw) / 2,
        rect.y * th + (rect.h * th) / 2,
        '__DEFAULT'
      ) as Phaser.Physics.Arcade.Sprite;
      obstacle.setDisplaySize(rect.w * tw, rect.h * th);
      // 静态 Body 不会跟随 setDisplaySize/scale 自动更新，必须手动刷新，
      // 否则碰撞体保持 '__DEFAULT' 贴图的 32x32，墙体大面积失效
      obstacle.refreshBody();
      obstacle.setVisible(false);
      obstacle.setDepth(1);
    }

    if (this.collisionDebug) {
      this.createCollisionDebugOverlay(mapData, tw, th);
    }

    this.scene.physics.world.setBounds(0, 0, mapWidth, mapHeight);

    return {
      width: mapWidth,
      height: mapHeight,
      spawnPoint: { ...mapData.spawnPoint },
      obstacles,
      objects: [...mapData.layers.objects.items],
      groundSprites,
    };
  }

  /**
   * 碰撞调试高亮层（?collision=1）：以半透明红块 + 黄色描边标出 collision.rects 的实际世界范围，
   * 与背景插画里可见的障碍物对照。纯视觉对象、不可交互，loadMap 清理时按名称 'collision-debug' 销毁。
   */
  createCollisionDebugOverlay(mapData: MapData, tw: number, th: number): Phaser.GameObjects.Rectangle[] {
    const boxes: Phaser.GameObjects.Rectangle[] = [];
    for (const rect of mapData.layers.collision.rects) {
      const w = rect.w * tw;
      const h = rect.h * th;
      const box = this.scene.add.rectangle(rect.x * tw + w / 2, rect.y * th + h / 2, w, h, 0xff2d55, 0.32);
      box.setStrokeStyle(1, 0xffe066, 0.95);
      box.setDepth(40);
      box.setName('collision-debug');
      boxes.push(box);
    }
    return boxes;
  }

  /** 生成（并缓存）单块地面瓦片贴图 */
  private ensureGroundTileTexture(mapData: MapData, tw: number, th: number): string {
    const groundColor = GROUND_COLORS[mapData.layers.ground.fill] ?? 0x444444;

    const groundKey = `ground_${mapData.layers.ground.fill}`;

    if (!mapData.bg) {
      const canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d')!;

      const r = (groundColor >> 16) & 0xff;
      const g = (groundColor >> 8) & 0xff;
      const b = groundColor & 0xff;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(0, 0, tw, th);

      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fillRect(0, 0, Math.floor(tw / 2), Math.floor(th / 2));
      ctx.fillRect(Math.floor(tw / 2), Math.floor(th / 2), Math.ceil(tw / 2), Math.ceil(th / 2));

      this.scene.textures.addCanvas(groundKey, canvas);
    }
    return groundKey;
  }

  /**
   * 地面渲染：
   * - 有像素背景图（mapData.bg）时整图铺底，替代纯色瓦片；
   * - 否则把整张地图的瓦片一次性绘制进单张 canvas 贴图，
   *   避免每张地图创建 cols*rows 个（多达上千个）Image 游戏对象。
   */
  private createGroundSprites(
    groundKey: string,
    cols: number,
    rows: number,
    tw: number,
    th: number,
    mapWidth: number,
    mapHeight: number,
    mapData: MapData
  ): Phaser.GameObjects.Image[] {
    if (mapData.bg && this.scene.textures.exists(mapData.bg)) {
      const bgImg = this.scene.add.image(mapWidth / 2, mapHeight / 2, mapData.bg);
      bgImg.setOrigin(0.5);
      bgImg.setDisplaySize(mapWidth, mapHeight);
      bgImg.setDepth(-1);
      bgImg.setName('ground-tile');
      return [bgImg];
    }

    const fullKey = `${groundKey}_${mapWidth}x${mapHeight}`;
    if (!this.scene.textures.exists(fullKey)) {
      const tileImage = this.scene.textures.get(groundKey).getSourceImage() as HTMLCanvasElement;
      const canvas = document.createElement('canvas');
      canvas.width = mapWidth;
      canvas.height = mapHeight;
      const ctx = canvas.getContext('2d')!;
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          ctx.drawImage(tileImage, x * tw, y * th);
        }
      }
      this.scene.textures.addCanvas(fullKey, canvas);
    }

    const img = this.scene.add.image(mapWidth / 2, mapHeight / 2, fullKey);
    img.setDepth(0);
    img.setName('ground-tile');
    return [img];
  }

  createVisualObjects(objects: MapObject[]): Phaser.GameObjects.GameObject[] {
    const visuals: Phaser.GameObjects.GameObject[] = [];
    for (const obj of objects) {
      if (obj.type === 'teleport') {
        const cx = obj.x + obj.w / 2;
        const cy = obj.y + obj.h / 2;

        // P1.2: use unique name per teleport zone to avoid coordinate-matching fragility
        const vzKey = obj.id || `teleport-${obj.x}-${obj.y}-${obj.w}-${obj.h}`;

        // Base ellipse
        const ellipse = this.scene.add.ellipse(cx, cy, 20, 12, 0x4a90d9, 0.4);
        ellipse.setDepth(0.5);
        ellipse.setName('teleport-visual-' + vzKey);
        visuals.push(ellipse);

        // Diamond
        const diamond = this.scene.add.rectangle(cx, cy - 4, 8, 8, 0x88ccff, 0.8);
        diamond.setAngle(45);
        diamond.setDepth(0.6);
        diamond.setName('teleport-visual-' + vzKey);
        visuals.push(diamond);

        // Breathing tween
        this.scene.tweens.add({
          targets: diamond,
          y: cy - 6,
          duration: 750,
          yoyo: true,
          repeat: -1,
          ease: 'Sine.easeInOut',
        });

        // Decorative marker if texture exists
        if (this.scene.textures.exists('teleport_marker')) {
          const marker = this.scene.add.image(cx, cy, 'teleport_marker');
          marker.setDisplaySize(obj.w, obj.h);
          marker.setAlpha(0.3);
          marker.setDepth(0.4);
          marker.setName('teleport-visual-' + vzKey);
          visuals.push(marker);
        }
      }
      // 非 NPC 的交互物（如祭坛）加一枚柔和菱形提示，按 E 可交互
      if (obj.type === 'interactable' && !obj.id.startsWith('npc_')) {
        const cx = obj.x + obj.w / 2;
        const cy = obj.y + obj.h / 2;
        const marker = this.scene.add.rectangle(cx, cy, 7, 7, 0x9fd0ff, 0.65);
        marker.setAngle(45);
        marker.setDepth(0.7);
        marker.setName('interactable-marker-' + obj.id);
        this.scene.tweens.add({
          targets: marker,
          alpha: 0.25,
          duration: 900,
          yoyo: true,
          repeat: -1,
          ease: 'Sine.easeInOut',
        });
        visuals.push(marker);
      }
      // NPC interaction zones, encounters and story triggers get no debug
      // rectangles: their feedback is the NPC "按 E 对话" prompt, visible
      // enemies / encounters, and cinematic dialogue respectively.
    }
    return visuals;
  }
}
