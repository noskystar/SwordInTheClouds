import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

interface MapObjectData {
  id: string;
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  target?: string;
  targetX?: number;
  targetY?: number;
}

interface MapFile {
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  spawnPoint: { x: number; y: number };
  layers: {
    collision: { rects: { x: number; y: number; w: number; h: number }[] };
    objects: { items: MapObjectData[] };
  };
}

const MAP_DIR = path.join(process.cwd(), 'src', 'data', 'maps');
const maps: Record<string, MapFile> = {};
for (const file of fs.readdirSync(MAP_DIR)) {
  if (!file.endsWith('.json')) continue;
  maps[file.replace(/\.json$/, '')] = JSON.parse(fs.readFileSync(path.join(MAP_DIR, file), 'utf8')) as MapFile;
}
const mapIds = Object.keys(maps);

const PLAYER_HALF = 5; // 玩家碰撞盒 10x10
const STEP = 8;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function collisionRects(map: MapFile): Rect[] {
  return map.layers.collision.rects.map((r) => ({
    x: r.x * map.tileWidth,
    y: r.y * map.tileHeight,
    w: r.w * map.tileWidth,
    h: r.h * map.tileHeight,
  }));
}

function isFree(map: MapFile, x: number, y: number, rects: Rect[]): boolean {
  const maxW = map.width * map.tileWidth;
  const maxH = map.height * map.tileHeight;
  if (x - PLAYER_HALF < 0 || y - PLAYER_HALF < 0 || x + PLAYER_HALF > maxW || y + PLAYER_HALF > maxH) {
    return false;
  }
  for (const r of rects) {
    if (
      x - PLAYER_HALF < r.x + r.w &&
      x + PLAYER_HALF > r.x &&
      y - PLAYER_HALF < r.y + r.h &&
      y + PLAYER_HALF > r.y
    ) {
      return false;
    }
  }
  return true;
}

/** BFS on an 8px grid of free player-center positions. */
function reachablePoints(map: MapFile, startX: number, startY: number): Set<string> {
  const rects = collisionRects(map);
  const maxW = map.width * map.tileWidth;
  const maxH = map.height * map.tileHeight;
  const visited = new Set<string>();
  const key = (x: number, y: number) => `${x},${y}`;
  // Snap start to nearest grid point that is free (spawn coords are often multiples of 8)
  let sx = Math.round(startX / STEP) * STEP;
  let sy = Math.round(startY / STEP) * STEP;
  if (!isFree(map, sx, sy, rects)) {
    let found = false;
    for (let radius = STEP; radius <= 24 && !found; radius += STEP) {
      for (let dx = -radius; dx <= radius && !found; dx += STEP) {
        for (let dy = -radius; dy <= radius && !found; dy += STEP) {
          if (isFree(map, sx + dx, sy + dy, rects)) {
            sx += dx;
            sy += dy;
            found = true;
          }
        }
      }
    }
    if (!found) return visited;
  }
  const queue: [number, number][] = [[sx, sy]];
  visited.add(key(sx, sy));
  while (queue.length > 0) {
    const [cx, cy] = queue.shift()!;
    for (const [dx, dy] of [[STEP, 0], [-STEP, 0], [0, STEP], [0, -STEP]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx > maxW || ny > maxH) continue;
      const k = key(nx, ny);
      if (visited.has(k) || !isFree(map, nx, ny, rects)) continue;
      visited.add(k);
      queue.push([nx, ny]);
    }
  }
  return visited;
}

function hasReachableInRect(points: Set<string>, rect: Rect): boolean {
  for (const p of points) {
    const [x, y] = p.split(',').map(Number);
    if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) return true;
  }
  return false;
}

function hasReachableNear(points: Set<string>, cx: number, cy: number, radius: number): boolean {
  for (const p of points) {
    const [x, y] = p.split(',').map(Number);
    if (Math.hypot(x - cx, y - cy) <= radius) return true;
  }
  return false;
}

describe('全部地图可达性与传送落点', () => {
  it('地图目录包含 13 张地图且 id 唯一', () => {
    expect(mapIds.sort()).toEqual([
      'alchemy_hall',
      'alchemy_secret_room',
      'back_mountain',
      'disciples_housing',
      'gate',
      'library',
      'main_hall',
      'meditation_room',
      'memory_space',
      'seal_grounds',
      'sword_tomb',
      'white_city',
      'yunlai_town',
    ]);
  });

  it.each(mapIds)('%s：出生点可达所有传送点/交互点，跨图落点不压碰撞', (mapId) => {
    const map = maps[mapId];
    const rects = collisionRects(map);
    const spawn = map.spawnPoint;
    expect(isFree(map, spawn.x, spawn.y, rects), `${mapId} 出生点压在碰撞上`).toBe(true);
    const reachable = reachablePoints(map, spawn.x, spawn.y);
    expect(reachable.size, `${mapId} 出生点处于孤立区域`).toBeGreaterThan(0);

    for (const obj of map.layers.objects.items) {
      if (obj.type === 'teleport') {
        expect(hasReachableInRect(reachable, obj), `${mapId} 传送点 ${obj.id} 不可达`).toBe(true);
        if (obj.target) {
          expect(mapIds, `${mapId} 传送点 ${obj.id} 指向未知地图 ${obj.target}`).toContain(obj.target);
          const targetMap = maps[obj.target];
          const tx = obj.targetX;
          const ty = obj.targetY;
          expect(typeof tx === 'number' && typeof ty === 'number', `${obj.id} 缺少落点坐标`).toBe(true);
          const targetRects = collisionRects(targetMap);
          expect(isFree(targetMap, tx!, ty!, targetRects), `${mapId}.${obj.id} 落点 (${tx},${ty}) 压住 ${obj.target} 碰撞`).toBe(true);
          const targetReachable = reachablePoints(targetMap, tx!, ty!);
          expect(targetReachable.size, `${obj.id} 落点孤立`).toBeGreaterThan(0);
        }
      }
      if (obj.type === 'interactable') {
        const cx = obj.x + obj.w / 2;
        const cy = obj.y + obj.h / 2;
        expect(hasReachableNear(reachable, cx, cy, 32), `${mapId} 交互点 ${obj.id} 32px 内不可达`).toBe(true);
      }
    }
  });

  it('每张地图的跨图落点都与其出生点属于同一连通区域', () => {
    for (const [fromId, map] of Object.entries(maps)) {
      const spawnReachable = reachablePoints(map, map.spawnPoint.x, map.spawnPoint.y);
      for (const obj of map.layers.objects.items) {
        if (obj.type !== 'teleport' || !obj.target || obj.targetX === undefined || obj.targetY === undefined) continue;
        const targetMap = maps[obj.target];
        const targetReachable = reachablePoints(targetMap, obj.targetX, obj.targetY);
        const shared = [...targetReachable].some((p) => spawnReachable.has(p)) && obj.target === fromId;
        if (obj.target === fromId) {
          expect(shared, `${fromId}.${obj.id} 落点与出生点不连通`).toBe(true);
        }
        // 目标地图自身也检查落点与出生点连通
        const targetSpawnReachable = reachablePoints(targetMap, targetMap.spawnPoint.x, targetMap.spawnPoint.y);
        const overlaps = [...targetReachable].some((p) => targetSpawnReachable.has(p));
        expect(overlaps, `${fromId}.${obj.id} → ${obj.target} 落点与目标出生点不连通`).toBe(true);
      }
    }
  });
});
