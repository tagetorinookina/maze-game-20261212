// game.js — run state and rules: placement of key/coins/traps/portals/gates,
// smooth cell-to-cell movement, the Warden chaser (BFS pursuit), lantern fog
// exploration, hint paths, particles and win detection. Rendering lives in
// render.js; this file never touches the DOM.

import { Rng } from './rng.js';
import { generateMaze, DIRS, cellKey, parseKey } from './maze-gen.js';
import { BIOMES, starsForTime } from './levels.js';

export const STEP_TIME = 0.125; // seconds per cell — snappy but readable
const CHASER_INTERVAL = 0.42;   // Warden moves a little slower than a sprinting player
const TRAP_PENALTY = 5;         // seconds added
const CAUGHT_PENALTY = 8;

export class Game {
  /**
   * config: a level entry from levels.js plus { seed, label, levelIndex }
   * events: { onSound(name), onWin(result), onMessage(text) }
   */
  constructor(config, events = {}) {
    this.config = config;
    this.events = events;
    this.biome = BIOMES[config.biome];
    this.rng = new Rng(config.seed);
    this.maze = generateMaze(
      { width: config.size, height: config.size, algorithm: config.algorithm, braid: config.braid },
      this.rng,
    );
    this.placeFeatures();
    this.resetRun();
  }

  // ---------- feature placement (all reachability-checked) ----------
  placeFeatures() {
    const { maze, rng, config } = this;
    this.start = { x: 0, y: maze.height - 1 };
    const fromStart = maze.bfs(maze.at(this.start.x, this.start.y));
    const farthest = (distMap, exclude = new Set()) => {
      let best = null;
      let bestDist = -1;
      for (const [key, dist] of distMap) {
        if (exclude.has(key) || dist <= bestDist) continue;
        bestDist = dist;
        best = key;
      }
      const [x, y] = parseKey(best);
      return { x, y, dist: bestDist };
    };
    // Exit: the single farthest cell from the entrance.
    this.exit = farthest(fromStart.dist);
    // Key: far from both start and exit, so the route must detour.
    const fromExit = maze.bfs(maze.at(this.exit.x, this.exit.y));
    let keyBest = null;
    let keyScore = -1;
    for (const cell of maze.cells) {
      const key = cellKey(cell.x, cell.y);
      if (key === cellKey(this.exit.x, this.exit.y)) continue;
      const score = Math.min(fromStart.dist.get(key) ?? 0, fromExit.dist.get(key) ?? 0);
      const jitter = rng.next() * 4;
      if (score + jitter > keyScore) {
        keyScore = score + jitter;
        keyBest = cell;
      }
    }
    this.keyCell = { x: keyBest.x, y: keyBest.y };
    this.solution = maze.shortestPath(
      maze.at(this.start.x, this.start.y), maze.at(this.exit.x, this.exit.y));
    const solutionKeys = new Set(this.solution.map((c) => cellKey(c.x, c.y)));
    const taken = new Set([
      cellKey(this.start.x, this.start.y),
      cellKey(this.exit.x, this.exit.y),
      cellKey(this.keyCell.x, this.keyCell.y),
    ]);
    const freeCells = (minDist = 3) => maze.cells.filter((c) => {
      const key = cellKey(c.x, c.y);
      return !taken.has(key) && (fromStart.dist.get(key) ?? 0) >= minDist;
    });
    const claim = (cell) => taken.add(cellKey(cell.x, cell.y));

    // Coins favour dead ends and far corners — rewards for exploring.
    const coinPool = rng.shuffle(freeCells(2)).sort((a, b) => {
      const dead = (c) => (c.walls.filter(Boolean).length === 3 ? 1 : 0);
      return dead(b) - dead(a);
    });
    this.coins = new Set();
    for (const cell of coinPool.slice(0, config.coins)) {
      this.coins.add(cellKey(cell.x, cell.y));
      claim(cell);
    }
    // Traps sit on or near the solution so they threaten the obvious route,
    // but never on the first steps and never sealing the only path.
    this.traps = new Set();
    const trapPool = rng.shuffle(freeCells(5).filter(
      (c) => solutionKeys.has(cellKey(c.x, c.y)) || rng.chance(0.35)));
    for (const cell of trapPool.slice(0, config.traps)) {
      this.traps.add(cellKey(cell.x, cell.y));
      claim(cell);
    }
    // Portal pairs: two distant cells linked both ways.
    this.portals = new Map();
    for (let i = 0; i < config.portals; i++) {
      const pool = freeCells(6);
      if (pool.length < 2) break;
      const a = rng.pick(pool);
      const fromA = maze.bfs(a);
      const b = farthest(fromA.dist, taken);
      if (!b || b.dist < config.size) break;
      this.portals.set(cellKey(a.x, a.y), { x: b.x, y: b.y, pair: i });
      this.portals.set(cellKey(b.x, b.y), { x: a.x, y: a.y, pair: i });
      claim(a);
      claim(b);
    }
    this.oneWays = new Map(); // filled after gates; see below
    // Switch gates: a barred cell on the solution near the exit; its switch is
    // reachable without passing the gate, so the level is always solvable.
    this.gates = new Map(); // gateKey -> { switchKey, open }
    this.switches = new Map(); // switchKey -> gateKey
    for (let i = 0; i < config.gates; i++) {
      const candidates = this.solution.slice(
        Math.floor(this.solution.length * 0.55), this.solution.length - 1)
        .filter((c) => !taken.has(cellKey(c.x, c.y)) && !this.gates.has(cellKey(c.x, c.y)));
      if (!candidates.length) break;
      const gateCell = candidates[Math.floor(candidates.length / 2)];
      const gateKey = cellKey(gateCell.x, gateCell.y);
      const barred = new Set([gateKey, ...this.gates.keys()]);
      const reachable = this.directedDistances(this.start, barred);
      const switchPool = [...reachable.keys()]
        .map((key) => parseKey(key))
        .filter(([x, y]) => !taken.has(cellKey(x, y)) && (reachable.get(cellKey(x, y)) ?? 0) >= 4);
      if (!switchPool.length) break;
      const [sx, sy] = rng.pick(switchPool);
      const switchKey = cellKey(sx, sy);
      this.gates.set(gateKey, { switchKey, open: false });
      this.switches.set(switchKey, gateKey);
      claim(gateCell);
      taken.add(switchKey);
    }
    // One-way doors on non-solution passages: shortcuts that commit you.
    const passages = [];
    for (const cell of maze.cells) {
      for (const { cell: next, dir } of maze.openNeighbours(cell)) {
        if (dir > 1) continue; // each passage once
        if (solutionKeys.has(cellKey(cell.x, cell.y)) &&
            solutionKeys.has(cellKey(next.x, next.y))) continue;
        passages.push([cell, next, dir]);
      }
    }
    rng.shuffle(passages);
    // A one-way door allows travel from->to and refuses to->from. Each door is
    // only kept if the full run (key, switches, exit) stays solvable under the
    // directed rules, so a shortcut can never seal off the way out.
    for (const [a, b, dir] of passages) {
      if (this.oneWays.size >= config.oneWays) break;
      const flip = rng.chance(0.5);
      const from = flip ? b : a;
      const to = flip ? a : b;
      const edgeKey = `${cellKey(from.x, from.y)}>${cellKey(to.x, to.y)}`;
      this.oneWays.set(edgeKey, {
        from: { x: from.x, y: from.y },
        to: { x: to.x, y: to.y },
        dir: flip ? DIRS[dir].opposite : dir,
      });
      if (!this.isSolvable()) {
        this.oneWays.delete(edgeKey);
      }
    }
    // The Warden starts far away and hunts by shortest path.
    this.chaserStart = config.chaser
      ? farthest(fromStart.dist, new Set([cellKey(this.exit.x, this.exit.y)]))
      : null;
  }

  /**
   * BFS distances honouring walls and one-way doors (directed graph).
   * `barred` cells are treated as impassable (closed gates).
   */
  directedDistances(start, barred = new Set()) {
    const dist = new Map([[cellKey(start.x, start.y), 0]]);
    const queue = [{ x: start.x, y: start.y }];
    for (let head = 0; head < queue.length; head++) {
      const cell = queue[head];
      const d = dist.get(cellKey(cell.x, cell.y));
      for (const { cell: next } of this.maze.openNeighbours(this.maze.at(cell.x, cell.y))) {
        const key = cellKey(next.x, next.y);
        if (dist.has(key) || barred.has(key)) continue;
        if (this.oneWays.has(`${key}>${cellKey(cell.x, cell.y)}`)) continue;
        dist.set(key, d + 1);
        queue.push({ x: next.x, y: next.y });
      }
    }
    return dist;
  }

  /**
   * Full solvability proof by state search over (cell, hasKey, opened gates),
   * honouring walls, one-way doors, barred gates and the locked exit.
   * Portals/traps are ignored: they can only help or hinder, never gate.
   * Used during placement so generated levels are always beatable.
   */
  isSolvable() {
    const savedKey = this.hasKey;
    const savedGates = [...this.gates.values()].map((gate) => gate.open);
    const seen = new Set([`${this.start.x},${this.start.y},0,`]);
    const queue = [{ x: this.start.x, y: this.start.y, key: false, gates: '' }];
    let solvable = false;
    while (queue.length && !solvable) {
      const state = queue.shift();
      const openSet = new Set(state.gates ? state.gates.split('|') : []);
      for (const [gateKey, gate] of this.gates) gate.open = openSet.has(gateKey);
      this.hasKey = state.key;
      for (let dir = 0; dir < 4; dir++) {
        if (this.stepBlockReason(state, dir)) continue;
        const next = { x: state.x + DIRS[dir].dx, y: state.y + DIRS[dir].dy };
        const hasKey = state.key || (next.x === this.keyCell.x && next.y === this.keyCell.y);
        if (hasKey && next.x === this.exit.x && next.y === this.exit.y) {
          solvable = true;
          break;
        }
        const nextGates = new Set(openSet);
        const gateKey = this.switches.get(cellKey(next.x, next.y));
        if (gateKey) nextGates.add(gateKey);
        const gatesId = [...nextGates].sort().join('|');
        const id = `${next.x},${next.y},${hasKey ? 1 : 0},${gatesId}`;
        if (!seen.has(id)) {
          seen.add(id);
          queue.push({ ...next, key: hasKey, gates: gatesId });
        }
      }
    }
    this.hasKey = savedKey;
    [...this.gates.values()].forEach((gate, i) => (gate.open = savedGates[i]));
    return solvable;
  }

  resetRun() {
    this.player = { x: this.start.x, y: this.start.y };
    this.renderPos = { x: this.start.x, y: this.start.y }; // interpolated
    this.moveFrom = null;
    this.moveTo = null;
    this.moveT = 0;
    this.facing = 1;
    this.queuedDir = -1;
    this.hasKey = false;
    this.coinsCollected = 0;
    this.coinsRemaining = new Set(this.coins);
    this.trapsArmed = new Set(this.traps);
    for (const gate of this.gates.values()) gate.open = false;
    this.steps = 0;
    this.elapsed = 0;
    this.penalty = 0;
    this.hintsLeft = this.config.hints;
    this.hintPath = null;
    this.hintTimer = 0;
    this.trail = [cellKey(this.start.x, this.start.y)];
    this.explored = new Set();
    this.particles = [];
    this.shake = 0;
    this.flash = null;
    this.portalCooldown = 0;
    this.chaser = this.chaserStart ? { ...this.chaserStart } : null;
    this.chaserRender = this.chaser ? { x: this.chaser.x, y: this.chaser.y } : null;
    this.chaserFrom = null;
    this.chaserTimer = 1.2; // grace period before the hunt begins
    this.won = false;
    this.frozen = false; // screenshot mode: no timers, no chaser
    this.revealAround(this.player);
  }

  get time() {
    return this.elapsed + this.penalty;
  }

  // ---------- movement rules ----------
  /** Why a step is refused: 'wall' | 'oneway' | 'gate' | 'locked' | null (ok). */
  stepBlockReason(from, dir) {
    const cell = this.maze.at(from.x, from.y);
    if (!cell || cell.walls[dir]) return 'wall';
    const next = { x: from.x + DIRS[dir].dx, y: from.y + DIRS[dir].dy };
    const gate = this.gates.get(cellKey(next.x, next.y));
    if (gate && !gate.open) return 'gate';
    // One-way door: if the reverse crossing is the sanctioned direction,
    // this crossing is refused.
    if (this.oneWays.has(`${cellKey(next.x, next.y)}>${cellKey(from.x, from.y)}`)) {
      return 'oneway';
    }
    if (next.x === this.exit.x && next.y === this.exit.y && !this.hasKey) return 'locked';
    return null;
  }

  tryStep(dir) {
    if (this.won) return false;
    this.facing = dir;
    const reason = this.stepBlockReason(this.player, dir);
    if (reason) {
      this.events.onSound?.(reason === 'locked' || reason === 'gate' ? 'locked' : 'bump');
      if (reason === 'locked') this.events.onMessage?.('Locked. Find the golden key first.');
      if (reason === 'gate') this.events.onMessage?.('Barred gate — step on its switch to open it.');
      if (reason === 'oneway') this.events.onMessage?.('One-way door: follow the arrow.');
      this.bumpDir = dir;
      this.bumpTimer = 0.12;
      return false;
    }
    this.moveFrom = { ...this.player };
    this.moveTo = { x: this.player.x + DIRS[dir].dx, y: this.player.y + DIRS[dir].dy };
    this.moveT = 0;
    return true;
  }

  /** Queue a direction; executed immediately if idle, else after current step. */
  requestDirection(dir) {
    if (this.moveTo) {
      this.queuedDir = dir;
      return;
    }
    this.tryStep(dir);
  }

  arrive(cell) {
    this.player = { x: cell.x, y: cell.y };
    this.steps++;
    this.trail.push(cellKey(cell.x, cell.y));
    if (this.trail.length > 400) this.trail.shift();
    this.revealAround(cell);
    this.events.onSound?.('step');
    const key = cellKey(cell.x, cell.y);
    if (this.coinsRemaining.delete(key)) {
      this.coinsCollected++;
      this.burst(cell, '#ffd34d', 14);
      this.events.onSound?.('coin');
    }
    if (!this.hasKey && cell.x === this.keyCell.x && cell.y === this.keyCell.y) {
      this.hasKey = true;
      this.burst(cell, '#ffe27a', 26);
      this.events.onSound?.('key');
      this.events.onMessage?.('Key claimed — the exit door is open.');
    }
    if (this.trapsArmed.delete(key)) {
      this.penalty += TRAP_PENALTY;
      this.shake = 0.45;
      this.flash = { color: 'rgba(255,60,60,0.28)', timer: 0.3 };
      this.burst(cell, '#ff5a5a', 18);
      this.events.onSound?.('trap');
      this.events.onMessage?.(`Spike trap! +${TRAP_PENALTY}s`);
    }
    const gateKey = this.switches.get(key);
    if (gateKey && !this.gates.get(gateKey).open) {
      this.gates.get(gateKey).open = true;
      const [gx, gy] = parseKey(gateKey);
      this.burst({ x: gx, y: gy }, this.biome.accent, 22);
      this.events.onSound?.('gate');
      this.events.onMessage?.('A barred gate grinds open somewhere…');
    }
    const portal = this.portals.get(key);
    if (portal && this.portalCooldown <= 0) {
      this.portalCooldown = 1.0;
      this.burst(cell, '#6ee7ff', 20);
      this.player = { x: portal.x, y: portal.y };
      this.renderPos = { x: portal.x, y: portal.y };
      this.trail.push(cellKey(portal.x, portal.y));
      this.revealAround(this.player);
      this.burst(this.player, '#c792ff', 20);
      this.events.onSound?.('portal');
      this.events.onMessage?.('The portal folds the maze around you.');
    }
    if (cell.x === this.exit.x && cell.y === this.exit.y && this.hasKey) this.win();
    if (this.chaser && this.chaser.x === this.player.x && this.chaser.y === this.player.y) {
      this.caught();
    }
  }

  caught() {
    this.penalty += CAUGHT_PENALTY;
    this.shake = 0.6;
    this.flash = { color: 'rgba(180,80,255,0.3)', timer: 0.35 };
    this.events.onSound?.('caught');
    this.events.onMessage?.(`The Warden caught you! +${CAUGHT_PENALTY}s — back to the entrance.`);
    this.player = { ...this.start };
    this.renderPos = { ...this.start };
    this.moveTo = null;
    this.chaser = { ...this.chaserStart };
    this.chaserRender = { x: this.chaser.x, y: this.chaser.y };
    this.chaserTimer = 2.0;
    this.revealAround(this.player);
  }

  win() {
    this.won = true;
    const stars = starsForTime(this.time, this.config.par);
    for (let i = 0; i < 90; i++) {
      this.burst(this.exit, ['#ffd34d', this.biome.accent, '#ffffff', '#ff8fa3'][i % 4], 1, 2.6);
    }
    this.events.onSound?.('win');
    this.events.onWin?.({
      time: this.time,
      steps: this.steps,
      coins: this.coinsCollected,
      coinsTotal: this.coins.size,
      stars,
      par: this.config.par,
    });
  }

  useHint() {
    if (this.hintsLeft <= 0 || this.won) {
      if (this.hintsLeft <= 0) this.events.onMessage?.('No hints left this run.');
      return false;
    }
    const goal = this.hasKey ? this.exit : this.keyCell;
    const path = this.maze.shortestPath(
      this.maze.at(this.player.x, this.player.y),
      this.maze.at(goal.x, goal.y),
      (cell, from) => {
        const gate = this.gates.get(cellKey(cell.x, cell.y));
        if (gate && !gate.open) return true;
        return this.oneWays.has(`${cellKey(cell.x, cell.y)}>${cellKey(from.x, from.y)}`);
      },
    );
    if (!path) {
      this.events.onMessage?.('The way is barred — find a switch first.');
      return false;
    }
    this.hintsLeft--;
    this.hintPath = path;
    this.hintTimer = 3.2;
    this.events.onSound?.('hint');
    this.events.onMessage?.(this.hasKey ? 'The lantern shows the way out.' : 'The lantern glimmers toward the key.');
    return true;
  }

  revealAround(cell) {
    const radius = this.config.fog ? Math.ceil(this.config.fog) + 1 : 2;
    for (let y = cell.y - radius; y <= cell.y + radius; y++) {
      for (let x = cell.x - radius; x <= cell.x + radius; x++) {
        if (this.maze.at(x, y) && Math.hypot(x - cell.x, y - cell.y) <= radius) {
          this.explored.add(cellKey(x, y));
        }
      }
    }
  }

  burst(cell, color, count, speed = 1.6) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const velocity = (0.4 + Math.random()) * speed;
      this.particles.push({
        x: cell.x + 0.5, y: cell.y + 0.5,
        vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity - 0.7,
        life: 0.55 + Math.random() * 0.5, age: 0, color,
        size: 0.05 + Math.random() * 0.07,
      });
    }
  }

  // ---------- per-frame update ----------
  update(dt, heldDir = -1) {
    // Particles and shake always animate, even on the win screen.
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 2.4 * dt;
    }
    this.particles = this.particles.filter((p) => p.age < p.life);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt);
    if (this.flash) {
      this.flash.timer -= dt;
      if (this.flash.timer <= 0) this.flash = null;
    }
    if (this.bumpTimer > 0) this.bumpTimer -= dt;
    if (this.frozen || this.won) return;

    this.elapsed += dt;
    if (this.portalCooldown > 0) this.portalCooldown -= dt;
    if (this.hintTimer > 0) {
      this.hintTimer -= dt;
      if (this.hintTimer <= 0) this.hintPath = null;
    }

    if (this.moveTo) {
      this.moveT += dt / STEP_TIME;
      if (this.moveT >= 1) {
        const arrived = this.moveTo;
        this.moveTo = null;
        this.renderPos = { x: arrived.x, y: arrived.y };
        this.arrive(arrived);
        if (!this.won) {
          const next = this.queuedDir >= 0 ? this.queuedDir : heldDir;
          this.queuedDir = -1;
          if (next >= 0) this.tryStep(next);
        }
      } else {
        const t = this.moveT;
        const ease = t * t * (3 - 2 * t); // smoothstep
        this.renderPos = {
          x: this.moveFrom.x + (this.moveTo.x - this.moveFrom.x) * ease,
          y: this.moveFrom.y + (this.moveTo.y - this.moveFrom.y) * ease,
        };
      }
    } else if (heldDir >= 0) {
      this.tryStep(heldDir);
    }

    if (this.chaser && !this.won) {
      this.chaserTimer -= dt;
      if (this.chaserFrom) {
        const t = Math.min(1, 1 - this.chaserTimer / CHASER_INTERVAL);
        this.chaserRender = {
          x: this.chaserFrom.x + (this.chaser.x - this.chaserFrom.x) * t,
          y: this.chaserFrom.y + (this.chaser.y - this.chaserFrom.y) * t,
        };
        if (t >= 1) this.chaserFrom = null;
      }
      if (this.chaserTimer <= 0) {
        this.chaserTimer = CHASER_INTERVAL;
        const path = this.maze.shortestPath(
          this.maze.at(this.chaser.x, this.chaser.y),
          this.maze.at(this.player.x, this.player.y),
          (cell) => {
            const gate = this.gates.get(cellKey(cell.x, cell.y));
            return Boolean(gate && !gate.open);
          },
        );
        if (path && path.length > 1) {
          this.chaserFrom = { ...this.chaser };
          this.chaser = { x: path[1].x, y: path[1].y };
          if (this.chaser.x === this.player.x && this.chaser.y === this.player.y) {
            this.caught();
          }
        }
      }
    }
  }
}
