import { DIRECTION_DELTAS } from '../game';
import type { Direction, Level } from '../game';
import { HashSet64 } from './hashset';

const DIRS: readonly Direction[] = ['up', 'down', 'left', 'right'];

export interface Push {
  /** Cell index the box occupied before the push. */
  from: number;
  dir: Direction;
}

/** Why a solve ended: found a solution, proved there is none, or gave up at the state budget. */
export type SolveOutcome =
  { status: 'solved'; result: SolveResult } | { status: 'unsolvable' } | { status: 'budget' };

export interface SolveResult {
  /** A solution with the fewest box pushes (not necessarily fewest player moves). */
  pushes: Push[];
  /** Distinct (boxes, player-region) states visited; a proxy for search difficulty. */
  states: number;
}

/** neighbour[i * 4 + d] = adjacent cell index in direction DIRS[d], or -1 if off-grid. */
function buildNeighbours(level: Level): Int16Array {
  const { width, height } = level;
  const nb = new Int16Array(width * height * 4).fill(-1);
  for (let i = 0; i < width * height; i++) {
    const x = i % width;
    const y = Math.floor(i / width);
    DIRS.forEach((dir, d) => {
      const nx = x + DIRECTION_DELTAS[dir].x;
      const ny = y + DIRECTION_DELTAS[dir].y;
      if (nx >= 0 && ny >= 0 && nx < width && ny < height) nb[i * 4 + d] = ny * width + nx;
    });
  }
  return nb;
}

const OPPOSITE = [1, 0, 3, 2]; // up<->down, left<->right (indices into DIRS)

/** Cells from which a lone box could still be pushed onto some goal (reverse "pull" search). */
export function aliveSquares(level: Level, nb: Int16Array = buildNeighbours(level)): boolean[] {
  const alive: boolean[] = new Array<boolean>(level.walls.length).fill(false);
  const stack: number[] = [];
  level.goals.forEach((g, i) => {
    if (g) {
      alive[i] = true;
      stack.push(i);
    }
  });
  while (stack.length > 0) {
    const b = stack.pop()!;
    for (let d = 0; d < 4; d++) {
      const a = nb[b * 4 + OPPOSITE[d]!]!; // box could have been here before pushing in dir d
      if (a < 0 || level.walls[a] || alive[a]) continue;
      const p = nb[a * 4 + OPPOSITE[d]!]!; // player must have stood behind it
      if (p < 0 || level.walls[p]) continue;
      alive[a] = true;
      stack.push(a);
    }
  }
  return alive;
}

/** Deterministic 32-bit random table for Zobrist hashing (same on every run and platform). */
function zobristTable(size: number, seed: number): Int32Array {
  const table = new Int32Array(size);
  let x = seed | 0 || 1;
  for (let i = 0; i < size; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5; // xorshift32
    table[i] = x;
  }
  return table;
}

/**
 * The same for the second half of the 64-bit keys, made in another way (a non-linear mix, MurmurHash3's
 * finaliser). Tables of one xorshift generator are linear in each other whatever their seeds: two crate
 * layouts that shared the first half of their key always shared the second half too.
 */
function mixedTable(size: number, seed: number): Int32Array {
  const table = new Int32Array(size);
  for (let i = 0; i < size; i++) {
    let x = (seed + Math.imul(i + 1, 0x9e3779b9)) | 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    table[i] = x ^ (x >>> 16);
  }
  return table;
}

/**
 * First-in, first-out queue of pushes still to examine: 6 bytes each, in small chunks that are
 * reused once read. A search queues many times more pushes than it finds distinct states, so this
 * is what keeps its memory low enough for phones.
 */
export class PushQueue {
  private static readonly CHUNK = 1 << 12;
  private chunks: { state: Int32Array; move: Uint16Array }[] = [];
  private spare: { state: Int32Array; move: Uint16Array }[] = [];
  /** Chunks already read; dropped from the front of the list now and then. */
  private first = 0;
  private readAt = 0;
  private writeAt = PushQueue.CHUNK;
  /** The entry read by the last successful `next`; state is -1 before the first. */
  state = -1;
  move = 0;

  push(state: number, move: number): void {
    if (this.writeAt === PushQueue.CHUNK) {
      this.chunks.push(
        this.spare.pop() ?? {
          state: new Int32Array(PushQueue.CHUNK),
          move: new Uint16Array(PushQueue.CHUNK),
        },
      );
      this.writeAt = 0;
    }
    const chunk = this.chunks[this.chunks.length - 1]!;
    chunk.state[this.writeAt] = state;
    chunk.move[this.writeAt++] = move;
  }

  /** Read the oldest entry into `state` and `move`; false if the queue is empty. */
  next(): boolean {
    const last = this.first === this.chunks.length - 1;
    if (this.first === this.chunks.length || (last && this.readAt === this.writeAt)) return false;
    const chunk = this.chunks[this.first]!;
    this.state = chunk.state[this.readAt]!;
    this.move = chunk.move[this.readAt++]!;
    if (this.readAt === PushQueue.CHUNK) {
      this.readAt = 0;
      this.spare.push(chunk);
      if (++this.first === 64) {
        this.chunks.splice(0, 64);
        this.first = 0;
      }
    }
    return true;
  }
}

/**
 * Breadth-first search over pushes. Returns null if unsolvable or if maxStates is exceeded.
 *
 * Performance notes: the hot loop allocates nothing per state. Occupancy is a reusable byte array,
 * and states are identified by a Zobrist hash of the box set plus the normalised player cell (the
 * lowest cell the player can reach). Only distinct states are stored in full, in growable typed
 * arrays; a queued push is just its origin state and move, and its boxes are worked out when it is
 * read. Changing the search order or pruning would change `states`, and with it which puzzle a
 * code generates.
 */
export function solveDetailed(level: Level, maxStates = 400_000): SolveOutcome {
  const nb = buildNeighbours(level);
  const size = level.walls.length;
  const walls = Uint8Array.from(level.walls, (v) => (v ? 1 : 0));
  const goals = Uint8Array.from(level.goals, (v) => (v ? 1 : 0));
  const alive = Uint8Array.from(aliveSquares(level, nb), (v) => (v ? 1 : 0));
  const B = level.boxes.length;

  const z1 = zobristTable(size, 0x9e3779b9);
  const z2 = mixedTable(size, 0x85ebca6b);
  const p1 = zobristTable(size, 0xc2b2ae35);
  const p2 = mixedTable(size, 0x27d4eb2f);

  // Distinct states, in the order visited (growable struct-of-arrays). A move is `cell * 4 + dir`:
  // the push that led to the state, which leaves the player on `cell`.
  let cap = 4096;
  let boxPool = new Int16Array(cap * B);
  let parent = new Int32Array(cap);
  let moveTo = new Uint16Array(cap);
  const grow = () => {
    cap *= 2;
    const copy = <T extends Int16Array | Int32Array | Uint16Array>(old: T, len: number): T => {
      const next = new (old.constructor as new (n: number) => T)(len);
      next.set(old);
      return next;
    };
    boxPool = copy(boxPool, cap * B);
    parent = copy(parent, cap);
    moveTo = copy(moveTo, cap);
  };

  if (level.boxes.every((b) => goals[b] === 1)) {
    return { status: 'solved', result: { pushes: [], states: 1 } };
  }

  // One array serves as wall map, box map and flood 'visited' marks: a cell can be entered only
  // while vis[cell] < stamp. Walls and (during a node's expansion) boxes hold BLOCKED, which never
  // compares below a stamp; visited cells hold the current stamp.
  const BLOCKED = 0x7fffffff;
  const vis = new Int32Array(size);
  for (let i = 0; i < size; i++) if (walls[i] === 1) vis[i] = BLOCKED;
  const stack = new Int32Array(size);
  let stamp = 0;
  // Neighbour offsets in DIRS order (up, down, left, right). Levels are enclosed by walls, so any
  // cell the player or a box can occupy has all four neighbours inside the grid.
  const W = level.width;
  const OFF = [-W, W, -1, 1] as const;

  /** A box in a 2x2 block of walls/boxes with any box off-goal can never move again. */
  const frozen = (cell: number): boolean => {
    for (let k = 0; k < 4; k++) {
      const hx = cell + (k < 2 ? -1 : 1); // left / right neighbour
      const vy = cell + ((k & 1) === 0 ? -W : W); // up / down neighbour
      const diag = hx + ((k & 1) === 0 ? -W : W);
      if (vis[hx] !== BLOCKED || vis[vy] !== BLOCKED || vis[diag] !== BLOCKED) continue;
      // The 2x2 block is solid. It is a deadlock if any box in it is off a goal.
      if (
        (walls[cell] === 0 && goals[cell] === 0) ||
        (walls[hx] === 0 && goals[hx] === 0) ||
        (walls[vy] === 0 && goals[vy] === 0) ||
        (walls[diag] === 0 && goals[diag] === 0)
      ) {
        return true;
      }
    }
    return false;
  };

  const seen = new HashSet64(); // normalised states visited (dequeue-time)
  const queue = new PushQueue();
  const boxes = Int16Array.from(level.boxes); // of the state being examined
  do {
    const from = queue.state; // the state it was reached from (-1: the start), and the move
    const move = queue.move;
    let start = level.player;
    if (from >= 0) {
      start = move >> 2;
      const off = from * B;
      for (let i = 0; i < B; i++) {
        const b = boxPool[off + i]!;
        boxes[i] = b === start ? b + OFF[(move & 3) as 0 | 1 | 2 | 3] : b;
      }
    }
    let h1 = 0;
    let h2 = 0;
    let offGoal = 0;
    for (let i = 0; i < B; i++) {
      const b = boxes[i]!;
      vis[b] = BLOCKED;
      h1 ^= z1[b]!;
      h2 ^= z2[b]!;
      if (goals[b] === 0) offGoal++;
    }

    // Flood the player's reachable region; its lowest cell normalises the player position.
    stamp++;
    let min = start;
    vis[start] = stamp;
    let sp = 0;
    stack[sp++] = start;
    while (sp > 0) {
      const c = stack[--sp]!;
      if (c < min) min = c;
      let n = c - W;
      if (vis[n]! < stamp) {
        vis[n] = stamp;
        stack[sp++] = n;
      }
      n = c + W;
      if (vis[n]! < stamp) {
        vis[n] = stamp;
        stack[sp++] = n;
      }
      n = c - 1;
      if (vis[n]! < stamp) {
        vis[n] = stamp;
        stack[sp++] = n;
      }
      n = c + 1;
      if (vis[n]! < stamp) {
        vis[n] = stamp;
        stack[sp++] = n;
      }
    }

    if (seen.add(h1 ^ p1[min]!, h2 ^ p2[min]!)) {
      if (seen.size > maxStates) return { status: 'budget' };
      const idx = seen.size - 1;
      if (idx === cap) grow();
      boxPool.set(boxes, idx * B);
      parent[idx] = from;
      moveTo[idx] = move;

      for (let bi = 0; bi < B; bi++) {
        const b = boxes[bi]!;
        for (let d = 0; d < 4; d++) {
          const ahead = b + OFF[d]!;
          const behind = b - OFF[d]!;
          // The player must be able to stand behind the box; the cell ahead must be free and alive.
          if (vis[behind] !== stamp || vis[ahead] === BLOCKED || alive[ahead] === 0) continue;

          const savedAhead = vis[ahead]!;
          vis[b] = 0;
          vis[ahead] = BLOCKED;
          const dead = frozen(ahead);
          vis[b] = BLOCKED;
          vis[ahead] = savedAhead;
          if (dead) continue;

          if (offGoal + goals[b]! - goals[ahead]! === 0) {
            const pushes: Push[] = [{ from: b, dir: DIRS[d]! }];
            for (let p = idx; parent[p]! >= 0; p = parent[p]!) {
              pushes.push({ from: moveTo[p]! >> 2, dir: DIRS[moveTo[p]! & 3]! });
            }
            return { status: 'solved', result: { pushes: pushes.reverse(), states: seen.size } };
          }
          queue.push(idx, b * 4 + d);
        }
      }
    }
    // Release the boxes' cells so they can be entered again by later floods.
    for (let i = 0; i < B; i++) vis[boxes[i]!] = 0;
  } while (queue.next());
  // The whole reachable space was searched without finding a solution.
  return { status: 'unsolvable' };
}

/** Breadth-first search over pushes. Returns null if unsolvable or if maxStates is exceeded. */
export function solvePushes(level: Level, maxStates = 400_000): SolveResult | null {
  const outcome = solveDetailed(level, maxStates);
  return outcome.status === 'solved' ? outcome.result : null;
}

/** Expand a push solution into the full list of player moves (walking between pushes). */
export function pushesToMoves(level: Level, pushes: readonly Push[]): Direction[] {
  const nb = buildNeighbours(level);
  const moves: Direction[] = [];
  let player = level.player;
  let boxes = new Set(level.boxes);

  for (const push of pushes) {
    const d = DIRS.indexOf(push.dir);
    const target = nb[push.from * 4 + OPPOSITE[d]!]!;

    // BFS for the shortest walk from player to `target`, avoiding walls and boxes.
    const prev = new Map<number, { cell: number; dir: Direction }>();
    const queue = [player];
    const visited = new Set([player]);
    for (let q = 0; q < queue.length && !visited.has(target); q++) {
      const c = queue[q]!;
      for (let k = 0; k < 4; k++) {
        const n = nb[c * 4 + k]!;
        if (n < 0 || visited.has(n) || level.walls[n] || boxes.has(n)) continue;
        visited.add(n);
        prev.set(n, { cell: c, dir: DIRS[k]! });
        queue.push(n);
      }
    }
    const walk: Direction[] = [];
    for (let c = target; c !== player;) {
      const step = prev.get(c)!;
      walk.push(step.dir);
      c = step.cell;
    }
    moves.push(...walk.reverse(), push.dir);

    boxes = new Set([...boxes].filter((b) => b !== push.from));
    boxes.add(nb[push.from * 4 + d]!);
    player = push.from;
  }
  return moves;
}
