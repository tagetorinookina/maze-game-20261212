// maze-gen.js — procedural maze generation with four distinct algorithms.
// Each algorithm gives a different "texture": long winding corridors (backtracker),
// branchy organic growth (Prim), many short dead ends (Kruskal), uniform spanning
// tree (Wilson). Levels rotate algorithms so no two depths feel the same.

export const DIRS = [
  { name: 'north', dx: 0, dy: -1, opposite: 2 },
  { name: 'east', dx: 1, dy: 0, opposite: 3 },
  { name: 'south', dx: 0, dy: 1, opposite: 0 },
  { name: 'west', dx: -1, dy: 0, opposite: 1 },
];

export const cellKey = (x, y) => `${x},${y}`;
export const parseKey = (key) => key.split(',').map(Number);

function makeGrid(width, height) {
  const cells = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      cells.push({ x, y, walls: [true, true, true, true], visited: false });
    }
  }
  return cells;
}

export class Maze {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.cells = makeGrid(width, height);
  }
  at(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return null;
    return this.cells[y * this.width + x];
  }
  /** Open neighbours of a cell (no wall between), as {cell, dir} pairs. */
  openNeighbours(cell) {
    const result = [];
    for (let d = 0; d < 4; d++) {
      if (cell.walls[d]) continue;
      const next = this.at(cell.x + DIRS[d].dx, cell.y + DIRS[d].dy);
      if (next) result.push({ cell: next, dir: d });
    }
    return result;
  }
  carve(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dir = DIRS.findIndex((d) => d.dx === dx && d.dy === dy);
    if (dir < 0) return;
    a.walls[dir] = false;
    b.walls[DIRS[dir].opposite] = false;
  }
  /** Breadth-first distances + parents from a start cell, honouring a block predicate. */
  bfs(start, isBlocked = () => false) {
    const dist = new Map([[cellKey(start.x, start.y), 0]]);
    const parent = new Map();
    const queue = [start];
    for (let head = 0; head < queue.length; head++) {
      const cell = queue[head];
      const d = dist.get(cellKey(cell.x, cell.y));
      for (const { cell: next } of this.openNeighbours(cell)) {
        const key = cellKey(next.x, next.y);
        if (dist.has(key) || isBlocked(next, cell)) continue;
        dist.set(key, d + 1);
        parent.set(key, cellKey(cell.x, cell.y));
        queue.push(next);
      }
    }
    return { dist, parent };
  }
  /** Shortest path (array of {x,y}) from start to goal, or null. */
  shortestPath(start, goal, isBlocked = () => false) {
    const { dist, parent } = this.bfs(start, isBlocked);
    const goalKey = cellKey(goal.x, goal.y);
    if (!dist.has(goalKey)) return null;
    const path = [];
    let key = goalKey;
    while (key) {
      const [x, y] = parseKey(key);
      path.push({ x, y });
      key = parent.get(key);
    }
    return path.reverse();
  }
  deadEnds() {
    return this.cells.filter((c) => c.walls.filter(Boolean).length === 3);
  }
}

// --- Algorithm 1: recursive backtracker (iterative) — long, winding corridors. ---
function carveBacktracker(maze, rng) {
  const start = maze.at(rng.int(0, maze.width - 1), rng.int(0, maze.height - 1));
  const stack = [start];
  start.visited = true;
  while (stack.length) {
    const cell = stack[stack.length - 1];
    const options = [];
    for (let d = 0; d < 4; d++) {
      const next = maze.at(cell.x + DIRS[d].dx, cell.y + DIRS[d].dy);
      if (next && !next.visited) options.push(next);
    }
    if (!options.length) {
      stack.pop();
      continue;
    }
    const next = rng.pick(options);
    maze.carve(cell, next);
    next.visited = true;
    stack.push(next);
  }
}

// --- Algorithm 2: randomized Prim — branchy, organic, many short spurs. ---
function carvePrim(maze, rng) {
  const start = maze.at(rng.int(0, maze.width - 1), rng.int(0, maze.height - 1));
  start.visited = true;
  const frontier = [];
  const addFrontier = (cell) => {
    for (let d = 0; d < 4; d++) {
      const next = maze.at(cell.x + DIRS[d].dx, cell.y + DIRS[d].dy);
      if (next && !next.visited) frontier.push([cell, next]);
    }
  };
  addFrontier(start);
  while (frontier.length) {
    const index = Math.floor(rng.next() * frontier.length);
    const [from, to] = frontier.splice(index, 1)[0];
    if (to.visited) continue;
    maze.carve(from, to);
    to.visited = true;
    addFrontier(to);
  }
}

// --- Algorithm 3: randomized Kruskal — uniform texture, lots of dead ends. ---
function carveKruskal(maze, rng) {
  const parent = new Map(maze.cells.map((c) => [cellKey(c.x, c.y), cellKey(c.x, c.y)]));
  const find = (key) => {
    let root = key;
    while (parent.get(root) !== root) root = parent.get(root);
    while (parent.get(key) !== root) {
      const next = parent.get(key);
      parent.set(key, root);
      key = next;
    }
    return root;
  };
  const edges = [];
  for (const cell of maze.cells) {
    for (const d of [1, 2]) {
      const next = maze.at(cell.x + DIRS[d].dx, cell.y + DIRS[d].dy);
      if (next) edges.push([cell, next]);
    }
  }
  rng.shuffle(edges);
  for (const [a, b] of edges) {
    const ra = find(cellKey(a.x, a.y));
    const rb = find(cellKey(b.x, b.y));
    if (ra === rb) continue;
    parent.set(ra, rb);
    maze.carve(a, b);
  }
  maze.cells.forEach((c) => (c.visited = true));
}

// --- Algorithm 4: Wilson (loop-erased random walk) — unbiased spanning tree. ---
function carveWilson(maze, rng) {
  const remaining = new Set(maze.cells.map((c) => cellKey(c.x, c.y)));
  const first = rng.pick(maze.cells);
  first.visited = true;
  remaining.delete(cellKey(first.x, first.y));
  while (remaining.size) {
    const startKey = rng.pick([...remaining]);
    const [sx, sy] = parseKey(startKey);
    let cell = maze.at(sx, sy);
    const walk = [cell];
    const inWalk = new Map([[startKey, 0]]);
    while (!cell.visited) {
      const options = [];
      for (let d = 0; d < 4; d++) {
        const next = maze.at(cell.x + DIRS[d].dx, cell.y + DIRS[d].dy);
        if (next) options.push(next);
      }
      const next = rng.pick(options);
      const key = cellKey(next.x, next.y);
      if (inWalk.has(key)) {
        // Erase the loop: truncate the walk back to the first visit.
        const cut = inWalk.get(key);
        for (let i = walk.length - 1; i > cut; i--) {
          inWalk.delete(cellKey(walk[i].x, walk[i].y));
          walk.pop();
        }
        cell = walk[walk.length - 1];
      } else {
        inWalk.set(key, walk.length);
        walk.push(next);
        cell = next;
      }
    }
    for (let i = 0; i + 1 < walk.length; i++) {
      maze.carve(walk[i], walk[i + 1]);
      walk[i].visited = true;
      remaining.delete(cellKey(walk[i].x, walk[i].y));
    }
  }
}

const ALGORITHMS = {
  backtracker: carveBacktracker,
  prim: carvePrim,
  kruskal: carveKruskal,
  wilson: carveWilson,
};

export const ALGORITHM_NAMES = Object.keys(ALGORITHMS);

/**
 * Generate a maze. `braid` (0..1) removes that fraction of dead ends by knocking
 * extra walls through, creating loops so chases and one-way doors stay fair.
 */
export function generateMaze({ width, height, algorithm, braid = 0.25 }, rng) {
  const maze = new Maze(width, height);
  (ALGORITHMS[algorithm] || carveBacktracker)(maze, rng);
  if (braid > 0) {
    for (const cell of rng.shuffle(maze.deadEnds())) {
      if (!rng.chance(braid)) continue;
      const closed = [];
      for (let d = 0; d < 4; d++) {
        const next = maze.at(cell.x + DIRS[d].dx, cell.y + DIRS[d].dy);
        if (next && cell.walls[d]) closed.push(next);
      }
      if (closed.length) maze.carve(cell, rng.pick(closed));
    }
  }
  return maze;
}
