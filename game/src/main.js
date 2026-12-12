// main.js — boot, screen flow (title / play / pause / win), HUD wiring,
// localStorage progress, and deterministic ?shot= states for screenshots.

import { Game } from './game.js';
import { LEVELS, BIOMES, dailyLevel, endlessLevel } from './levels.js';
import { drawGame, drawMinimap, computeView } from './render.js';
import { InputController } from './input.js';
import { SoundEngine } from './audio.js';
import { cellKey, parseKey } from './maze-gen.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game-canvas');
const ctx = canvas.getContext('2d');
const minimapCtx = $('minimap').getContext('2d');
const sound = new SoundEngine();

const params = new URLSearchParams(location.search);
const shotMode = params.get('shot');
const shotSeed = params.get('seed') || 'emberdeep-shot';

// ---------- persistent progress ----------
const STORAGE_KEY = 'emberdeep-progress-v1';
function loadProgress() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || { unlocked: 1, stars: {}, best: {} };
  } catch {
    return { unlocked: 1, stars: {}, best: {} };
  }
}
let progress = loadProgress();
function saveProgress() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch { /* private mode: progress simply will not persist */ }
}

// ---------- run state ----------
let game = null;
let screen = 'title'; // title | playing | paused | won
let current = { kind: 'level', index: 0 }; // level | daily | endless
let lastView = null;
let toastTimer = 0;

function levelConfig(kind, index) {
  if (kind === 'daily') return { ...dailyLevel(), levelIndex: -1 };
  if (kind === 'endless') {
    const depth = LEVELS.length + 1 + index;
    return { ...endlessLevel(depth), seed: `emberdeep-endless-${depth}-${Date.now()}`, levelIndex: -1 };
  }
  const level = LEVELS[index];
  return {
    ...level,
    seed: `emberdeep-depth-${index + 1}`,
    label: `Depth ${index + 1} · ${BIOMES[level.biome].name}`,
    levelIndex: index,
  };
}

function startRun(kind, index) {
  current = { kind, index };
  game = new Game(levelConfig(kind, index), {
    onSound: (name) => sound[name]?.(),
    onMessage: showToast,
    onWin: handleWin,
  });
  screen = 'playing';
  $('title-screen').classList.add('hidden');
  $('win-screen').classList.add('hidden');
  $('pause-screen').classList.add('hidden');
  syncPanel();
  showToast(objectiveText());
}

function objectiveText() {
  if (!game) return '';
  if (game.hasKey) return 'Key in hand — reach the glowing EXIT door!';
  return 'Objective: find the golden key, then reach the EXIT door.';
}

function syncPanel() {
  if (!game) return;
  $('level-label').textContent = game.config.label || 'Emberdeep';
  $('biome-blurb').textContent = game.biome.blurb;
  $('hud-par').textContent = formatTime(game.config.par, false);
  $('objective').textContent = objectiveText();
  $('generator-note').textContent =
    `Maze carved by the ${game.config.algorithm} algorithm · ${game.maze.width}×${game.maze.height} · seed “${game.config.seed}”`;
  updateHud(true);
}

function formatTime(seconds, tenths = true) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const base = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return tenths ? `${base}.${Math.floor((seconds % 1) * 10)}` : `${m}:${String(s).padStart(2, '0')}`;
}

let hudCache = '';
function updateHud(force = false) {
  if (!game) return;
  const signature = [
    Math.floor(game.time * 10), game.steps, game.coinsCollected,
    game.hasKey, game.hintsLeft, game.coinsRemaining.size,
  ].join('|');
  if (!force && signature === hudCache) return;
  hudCache = signature;
  $('hud-time').textContent = formatTime(game.time);
  $('hud-time').style.color = game.time <= game.config.par ? '' : '#ff8fa3';
  $('hud-steps').textContent = game.steps;
  $('hud-coins').textContent = `${game.coinsCollected}/${game.coins.size}`;
  $('hud-key').textContent = game.hasKey ? 'Claimed ✓' : 'Not found';
  $('hud-key-cell').classList.toggle('got', game.hasKey);
  $('hud-hints').textContent =
    '●'.repeat(game.hintsLeft) + '○'.repeat(Math.max(0, game.config.hints - game.hintsLeft));
  $('hint-button').disabled = game.hintsLeft <= 0;
  $('objective').textContent = objectiveText();
}

function showToast(text) {
  const toast = $('toast');
  toast.textContent = text;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}

function handleWin(result) {
  screen = 'won';
  if (current.kind === 'level') {
    const index = current.index;
    progress.stars[index] = Math.max(progress.stars[index] || 0, result.stars);
    if (!progress.best[index] || result.time < progress.best[index]) {
      progress.best[index] = Math.round(result.time * 10) / 10;
    }
    progress.unlocked = Math.max(progress.unlocked, Math.min(LEVELS.length, index + 2));
    saveProgress();
    buildLevelGrid();
  }
  $('win-title').textContent =
    current.kind === 'daily' ? 'Daily challenge cleared!'
    : current.kind === 'endless' ? 'You escaped — descend further?'
    : `Depth ${current.index + 1} cleared!`;
  $('win-stars').innerHTML =
    '★'.repeat(result.stars) + `<span class="dim">${'★'.repeat(3 - result.stars)}</span>`;
  $('win-stats').innerHTML = [
    ['Time', formatTime(result.time)],
    ['Par', formatTime(result.par, false)],
    ['Steps', result.steps],
    ['Coins', `${result.coins}/${result.coinsTotal}`],
  ].map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('');
  $('next-button').textContent =
    current.kind === 'level' && current.index >= LEVELS.length - 1
      ? '∞ Endless Descent'
      : 'Next depth →';
  // Let the confetti burst play before the card slides in.
  setTimeout(() => $('win-screen').classList.remove('hidden'), shotMode ? 0 : 650);
}

function showTitle() {
  screen = 'title';
  buildLevelGrid();
  $('title-screen').classList.remove('hidden');
  $('win-screen').classList.add('hidden');
  $('pause-screen').classList.add('hidden');
}

function buildLevelGrid() {
  const grid = $('level-grid');
  grid.innerHTML = '';
  LEVELS.forEach((level, index) => {
    const locked = index + 1 > progress.unlocked;
    const stars = progress.stars[index] || 0;
    const button = document.createElement('button');
    button.className = `level-button biome-${level.biome}`;
    button.disabled = locked;
    button.innerHTML =
      `<span class="depth">${locked ? '🔒' : index + 1}</span>` +
      `<span class="stars">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</span>` +
      `<span class="meta">${level.size}×${level.size}${level.fog ? ' · fog' : ''}${level.chaser ? ' · warden' : ''}</span>`;
    button.title = locked
      ? 'Clear the previous depth to unlock'
      : `${BIOMES[level.biome].name} — ${level.algorithm} maze${progress.best[index] ? `, best ${formatTime(progress.best[index])}` : ''}`;
    button.addEventListener('click', () => {
      sound.ensure();
      sound.click();
      startRun('level', index);
    });
    grid.appendChild(button);
  });
  const firstUncleared = LEVELS.findIndex((_, i) => !(progress.stars[i] > 0));
  $('play-button').textContent =
    firstUncleared === -1 ? '▶ Replay Depth 1'
    : firstUncleared === 0 ? '▶ Play'
    : `▶ Continue · Depth ${firstUncleared + 1}`;
  $('play-button').dataset.level = firstUncleared === -1 ? 0 : firstUncleared;
}

// ---------- input ----------
const input = new InputController(canvas, {
  onAnyKey: () => sound.ensure(),
  onDirection: (dir) => {
    if (screen === 'playing' && game) game.requestDirection(dir);
  },
  onTapCell: (cell) => {
    if (screen !== 'playing' || !game) return;
    const dx = cell.x - game.player.x;
    const dy = cell.y - game.player.y;
    if (Math.abs(dx) + Math.abs(dy) === 1) {
      game.requestDirection(dx === 1 ? 1 : dx === -1 ? 3 : dy === 1 ? 2 : 0);
    } else if (dx || dy) {
      // Tap farther away: step along the dominant axis toward it.
      game.requestDirection(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0);
    }
  },
  onHint: () => { if (screen === 'playing') game?.useHint(); },
  onPause: togglePause,
  onRestart: () => { if (game && screen !== 'title') startRun(current.kind, current.index); },
  onMute: toggleMute,
}, (clientX, clientY) => {
  if (!game || !lastView) return null;
  const rect = canvas.getBoundingClientRect();
  const x = (clientX - rect.left) / rect.width * canvas.width;
  const y = (clientY - rect.top) / rect.height * canvas.height;
  return {
    x: Math.floor(lastView.camX + x / lastView.cell),
    y: Math.floor(lastView.camY + y / lastView.cell),
  };
});

function togglePause() {
  if (screen === 'playing') {
    screen = 'paused';
    $('pause-screen').classList.remove('hidden');
  } else if (screen === 'paused') {
    screen = 'playing';
    $('pause-screen').classList.add('hidden');
  }
}

function toggleMute() {
  sound.ensure();
  const muted = sound.toggleMute();
  $('mute-button').textContent = muted ? '🔇 Muted' : '🔊 Sound';
}

$('play-button').addEventListener('click', () => {
  sound.ensure(); sound.click();
  startRun('level', Number($('play-button').dataset.level || 0));
});
$('daily-button').addEventListener('click', () => { sound.ensure(); sound.click(); startRun('daily', 0); });
$('endless-button').addEventListener('click', () => { sound.ensure(); sound.click(); startRun('endless', 0); });
$('next-button').addEventListener('click', () => {
  sound.click();
  if (current.kind === 'level' && current.index < LEVELS.length - 1) startRun('level', current.index + 1);
  else if (current.kind === 'endless') startRun('endless', current.index + 1);
  else startRun('endless', 0);
});
$('replay-button').addEventListener('click', () => { sound.click(); startRun(current.kind, current.index); });
$('win-menu-button').addEventListener('click', () => { sound.click(); showTitle(); });
$('resume-button').addEventListener('click', togglePause);
$('pause-restart-button').addEventListener('click', () => startRun(current.kind, current.index));
$('pause-menu-button').addEventListener('click', showTitle);
$('hint-button').addEventListener('click', () => { sound.ensure(); if (screen === 'playing') game?.useHint(); });
$('pause-button').addEventListener('click', togglePause);
$('restart-button').addEventListener('click', () => { if (game) startRun(current.kind, current.index); });
$('mute-button').addEventListener('click', toggleMute);
$('menu-button').addEventListener('click', showTitle);

// ---------- screenshot staging (?shot=cover|title|fog|win) ----------
function stageShot(name) {
  sound.muted = true;
  // The title overlay is visible in the raw HTML and only startRun() hides
  // it during normal play; staged shots bypass startRun(), so hide every
  // overlay up front (the win shot re-shows its own card via handleWin()).
  if (name !== 'title') {
    $('title-screen').classList.add('hidden');
    $('win-screen').classList.add('hidden');
    $('pause-screen').classList.add('hidden');
  }
  if (name === 'title') {
    progress = { unlocked: 8, stars: { 0: 3, 1: 3, 2: 2, 3: 3, 4: 2, 5: 1 }, best: {} };
    game = new Game(levelConfig('level', 5), {});
    game.frozen = true;
    syncPanel();
    showTitle();
    return;
  }
  if (name === 'fog') {
    // Slightly wider lantern than Depth 10's usual 4.2 so the lit circle and
    // the walls inside it read clearly in a still frame; still fog-bound.
    // fogSoft gentles the falloff for the still only (see render.js), and
    // the player stands near the maze centre so the lantern circle sits in
    // the middle of the frame instead of a dark corner.
    const config = {
      ...levelConfig('level', 9), seed: shotSeed, fog: 5.2, fogSoft: true,
      label: 'Depth 10 · Crimson Furnace',
    };
    game = new Game(config, {});
    placePlayerNearCentre(game);
    game.hasKey = true;
    game.elapsed = 96.4;
    // Coins the walk in would have gathered: near the trail but outside
    // the lantern, so the coin still glowing in the light stays put and
    // the HUD count matches what is left on the map.
    let collected = 0;
    for (const key of [...game.coinsRemaining]) {
      const [x, y] = parseKey(key);
      const nearTrail = game.trail.some((step) => {
        const [tx, ty] = parseKey(step);
        return Math.hypot(tx - x, ty - y) <= 2;
      });
      const inLantern = Math.hypot(x - game.player.x, y - game.player.y) <= config.fog;
      if (nearTrail && !inLantern && collected < 6) {
        game.coinsRemaining.delete(key);
        collected++;
      }
    }
    game.coinsCollected = collected;
    // Trail steps plus coin detours and fog backtracking.
    game.steps = game.trail.length - 1 + collected * 4 + 34;
    game.frozen = true;
    screen = 'playing';
    current = { kind: 'level', index: 9 };
    syncPanel();
    return;
  }
  if (name === 'win') {
    const config = { ...levelConfig('level', 4), seed: shotSeed };
    game = new Game(config, { onWin: handleWin });
    placePlayerMidRoute(game, 0.97);
    game.hasKey = true;
    game.player = { ...game.exit };
    game.renderPos = { ...game.exit };
    game.elapsed = 72.6;
    game.steps = 118;
    game.coinsCollected = 9;
    game.frozen = true;
    screen = 'playing';
    // handleWin() titles the card from `current`, so it must match the
    // staged Depth 5 config (index 4) or the card reads "Depth 1 cleared!".
    current = { kind: 'level', index: 4 };
    syncPanel();
    // Deterministic confetti frozen mid-air.
    game.particles = [];
    const colors = ['#ffd34d', game.biome.accent, '#ffffff', '#ff8fa3'];
    for (let i = 0; i < 70; i++) {
      const angle = (i / 70) * Math.PI * 2;
      const radius = 0.8 + (i % 7) * 0.55;
      game.particles.push({
        x: game.exit.x + 0.5 + Math.cos(angle) * radius,
        y: game.exit.y + 0.5 + Math.sin(angle) * radius * 0.8,
        vx: 0, vy: 0, age: 0.2, life: 99, color: colors[i % 4], size: 0.09,
      });
    }
    handleWin({ time: 72.6, steps: 118, coins: 9, coinsTotal: game.coins.size, stars: 3, par: game.config.par });
    return;
  }
  // cover (default): every system visible in one frame. A custom config turns
  // on portals, gates, one-ways and the Warden at a fully-visible size.
  const config = {
    ...LEVELS[5],
    size: 21,
    algorithm: 'prim',
    biome: 'verdigris',
    coins: 14, traps: 7, portals: 2, oneWays: 3, gates: 1,
    fog: 0, chaser: true, hints: 3, par: 115,
    seed: shotSeed,
    label: 'Depth 6 · Verdigris Vaults',
    levelIndex: 5,
  };
  game = new Game(config, {});
  placePlayerMidRoute(game, 0.52);
  game.hasKey = true;
  game.elapsed = 83.4;
  game.steps = 96;
  game.coinsCollected = 6;
  // Show the hint route to the exit without consuming a hint.
  game.hintPath = game.maze.shortestPath(
    game.maze.at(game.player.x, game.player.y),
    game.maze.at(game.exit.x, game.exit.y),
    (cell) => {
      const gate = game.gates.get(cellKey(cell.x, cell.y));
      return Boolean(gate && !gate.open);
    },
  );
  game.hintTimer = 999;
  // A few coins already gathered along the trail.
  let removed = 0;
  for (const key of [...game.coinsRemaining]) {
    if (game.trail.includes(key) && removed < 6) {
      game.coinsRemaining.delete(key);
      removed++;
    }
  }
  // Frozen sparkle near the player.
  game.particles = [];
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    game.particles.push({
      x: game.player.x + 0.5 + Math.cos(angle) * (0.5 + (i % 3) * 0.3),
      y: game.player.y + 0.5 + Math.sin(angle) * (0.5 + (i % 3) * 0.3),
      vx: 0, vy: 0, age: 0.15, life: 99,
      color: ['#ffd34d', '#7dffd9', '#ffffff'][i % 3], size: 0.08,
    });
  }
  game.frozen = true;
  screen = 'playing';
  current = { kind: 'level', index: 5 };
  syncPanel();
  showToast('Key claimed — the exit door is open.');
}

/** Put the player partway along the solution with trail + explored map filled. */
function placePlayerMidRoute(target, fraction) {
  const route = target.maze.shortestPath(
    target.maze.at(target.start.x, target.start.y),
    target.maze.at(target.keyCell.x, target.keyCell.y),
  ) || target.solution;
  const full = [...route, ...target.solution.slice(1)];
  const index = Math.min(full.length - 1, Math.floor(full.length * fraction));
  const spot = full[index];
  target.player = { x: spot.x, y: spot.y };
  target.renderPos = { x: spot.x, y: spot.y };
  target.trail = full.slice(0, index + 1).map((c) => cellKey(c.x, c.y));
  target.explored = new Set();
  for (const step of full.slice(0, index + 1)) target.revealAround(step);
  target.revealAround(spot);
  if (target.chaser) {
    // Park the Warden a few cells behind the player so it reads in frame.
    const behind = full[Math.max(0, index - 6)];
    target.chaser = { x: behind.x, y: behind.y };
    target.chaserRender = { x: behind.x, y: behind.y };
  }
}

/**
 * Fog shot staging: stand near the maze centre so the lantern circle sits
 * in the middle of the frame (at Depth 10's size the camera barely follows,
 * so a player near the entrance leaves most of the frame black). Among the
 * cells within two of the centre, pick the one whose lantern light holds
 * the most readable features — coins, traps, portals, gates, switches —
 * then walk the trail in from the entrance so the explored map and trail
 * tell the journey. The Warden waits a few cells back along that trail.
 */
function placePlayerNearCentre(target) {
  const centre = { x: (target.maze.width - 1) / 2, y: (target.maze.height - 1) / 2 };
  const featureSets = [
    { keys: target.coinsRemaining, weight: 2.2, decay: 0.35, reach: 4.8 },
    { keys: target.trapsArmed, weight: 1.4, decay: 0.2, reach: 4.8 },
    { keys: new Set(target.portals.keys()), weight: 1.6, decay: 0.22, reach: 5 },
    { keys: new Set(target.gates.keys()), weight: 1.6, decay: 0.22, reach: 5 },
    { keys: new Set(target.switches.keys()), weight: 1.2, decay: 0.2, reach: 5 },
  ];
  let spot = null;
  let bestScore = -Infinity;
  for (let y = Math.ceil(centre.y - 2); y <= centre.y + 2; y++) {
    for (let x = Math.ceil(centre.x - 2); x <= centre.x + 2; x++) {
      const cell = target.maze.at(x, y);
      if (!cell) continue;
      // Centre proximity dominates; a junction with features inside the
      // lantern breaks the tie. Standing on a feature cell earns nothing
      // for that feature (distance 0 is skipped).
      let score = -Math.hypot(x - centre.x, y - centre.y) * 2
        + cell.walls.filter((wall) => !wall).length * 0.6;
      for (const { keys, weight, decay, reach } of featureSets) {
        for (const key of keys) {
          const [fx, fy] = parseKey(key);
          const distance = Math.hypot(fx - x, fy - y);
          if (distance > 0 && distance <= reach) {
            score += Math.max(0, weight - distance * decay);
          }
        }
      }
      if (score > bestScore) {
        bestScore = score;
        spot = { x, y };
      }
    }
  }
  const path = target.maze.shortestPath(
    target.maze.at(target.start.x, target.start.y),
    target.maze.at(spot.x, spot.y),
  ) || [spot];
  target.player = { ...spot };
  target.renderPos = { ...spot };
  target.trail = path.map((c) => cellKey(c.x, c.y));
  target.explored = new Set();
  for (const step of path) target.revealAround(step);
  if (path.length > 1) {
    const before = path[path.length - 2];
    target.facing = spot.x > before.x ? 1 : spot.x < before.x ? 3 : spot.y > before.y ? 2 : 0;
  }
  if (target.chaser && path.length > 6) {
    // Five steps back along the trail: inside the lantern's edge, so the
    // Warden reads as a silhouette emerging from the fog behind the player.
    const behind = path[path.length - 6];
    target.chaser = { x: behind.x, y: behind.y };
    target.chaserRender = { x: behind.x, y: behind.y };
  }
}

// ---------- main loop ----------
let previous = performance.now();
function frame(nowMs) {
  const dt = Math.min(0.05, (nowMs - previous) / 1000);
  previous = nowMs;
  if (game) {
    if (screen === 'playing' || screen === 'won') {
      game.update(dt, screen === 'playing' ? input.heldDirection() : -1);
    }
    lastView = drawGame(ctx, game, nowMs / 1000);
    drawMinimap(minimapCtx, game);
    updateHud();
  }
  requestAnimationFrame(frame);
}

// Boot: backdrop maze behind the title, or a staged screenshot state.
if (shotMode) {
  stageShot(shotMode);
} else {
  game = new Game(levelConfig('level', 0), {});
  game.frozen = true;
  syncPanel();
  showTitle();
}
requestAnimationFrame(frame);
