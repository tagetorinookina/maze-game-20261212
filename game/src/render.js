// render.js — all Canvas drawing: camera, stone walls with biome glow,
// lantern fog, entity sprites drawn from primitives, trail, hint path,
// particles, and the explored-cells minimap. No image assets anywhere.

import { DIRS, cellKey, parseKey } from './maze-gen.js';

const PORTAL_COLORS = ['#6ee7ff', '#c792ff', '#7dffb0'];

/** Camera: fit the whole maze when small, otherwise follow the player. */
export function computeView(game, width, height) {
  const { maze } = game;
  const fit = Math.min(width / maze.width, height / maze.height);
  const cell = Math.max(fit, 34); // never shrink below readable size
  const viewW = width / cell;
  const viewH = height / cell;
  let camX = (maze.width - viewW) / 2;
  let camY = (maze.height - viewH) / 2;
  if (viewW < maze.width) {
    camX = clamp(game.renderPos.x + 0.5 - viewW / 2, 0, maze.width - viewW);
  }
  if (viewH < maze.height) {
    camY = clamp(game.renderPos.y + 0.5 - viewH / 2, 0, maze.height - viewH);
  }
  return { cell, camX, camY, width, height };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function drawGame(ctx, game, now) {
  const { width, height } = ctx.canvas;
  const view = computeView(game, width, height);
  const { cell, camX, camY } = view;
  const biome = game.biome;
  const px = (x) => (x - camX) * cell;
  const py = (y) => (y - camY) * cell;

  ctx.save();
  ctx.fillStyle = biome.fog;
  ctx.fillRect(0, 0, width, height);
  if (game.shake > 0) {
    const magnitude = game.shake * 14;
    ctx.translate((Math.random() - 0.5) * magnitude, (Math.random() - 0.5) * magnitude);
  }

  drawFloor(ctx, game, view, px, py);
  drawTrail(ctx, game, view, px, py);
  if (game.hintPath) drawHintPath(ctx, game, view, px, py, now);
  drawFeatures(ctx, game, view, px, py, now);
  drawWalls(ctx, game, view, px, py);
  drawExit(ctx, game, view, px, py, now);
  if (!game.hasKey) drawKey(ctx, game, view, px, py, now);
  if (game.chaser) drawWarden(ctx, game, view, px, py, now);
  drawPlayer(ctx, game, view, px, py, now);
  drawParticles(ctx, game, view, px, py);
  ctx.restore();

  if (game.config.fog) drawLanternFog(ctx, game, view, px, py, now);
  // Dread cue: a pulsing violet edge warns that the Warden is close,
  // even when it is still outside the lantern light.
  if (game.chaser && !game.won) {
    const distance = Math.hypot(
      game.chaserRender.x - game.renderPos.x, game.chaserRender.y - game.renderPos.y);
    if (distance < 4.5) {
      const strength = (1 - distance / 4.5) * (0.35 + 0.2 * Math.sin(now * 6));
      const edge = ctx.createRadialGradient(
        width / 2, height / 2, Math.min(width, height) * 0.34,
        width / 2, height / 2, Math.max(width, height) * 0.7);
      edge.addColorStop(0, 'rgba(160,60,255,0)');
      edge.addColorStop(1, `rgba(160,60,255,${strength.toFixed(3)})`);
      ctx.fillStyle = edge;
      ctx.fillRect(0, 0, width, height);
    }
  }
  if (game.flash) {
    ctx.fillStyle = game.flash.color;
    ctx.fillRect(0, 0, width, height);
  }
  drawVignette(ctx, width, height);
  return view;
}

function visibleRange(game, view) {
  return {
    x0: Math.max(0, Math.floor(view.camX) - 1),
    y0: Math.max(0, Math.floor(view.camY) - 1),
    x1: Math.min(game.maze.width - 1, Math.ceil(view.camX + view.width / view.cell) + 1),
    y1: Math.min(game.maze.height - 1, Math.ceil(view.camY + view.height / view.cell) + 1),
  };
}

function drawFloor(ctx, game, view, px, py) {
  const { cell } = view;
  const range = visibleRange(game, view);
  for (let y = range.y0; y <= range.y1; y++) {
    for (let x = range.x0; x <= range.x1; x++) {
      ctx.fillStyle = (x + y) % 2 ? game.biome.floorA : game.biome.floorB;
      ctx.fillRect(px(x), py(y), cell + 1, cell + 1);
      // Subtle flagstone speckle, deterministic per cell.
      const hash = (x * 73856093) ^ (y * 19349663);
      ctx.fillStyle = 'rgba(255,255,255,0.045)';
      ctx.fillRect(px(x) + ((hash >> 3) % 70) / 100 * cell, py(y) + ((hash >> 9) % 70) / 100 * cell, 2.5, 2.5);
    }
  }
  // Entrance marker.
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.font = `700 ${Math.max(9, cell * 0.26)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('IN', px(game.start.x + 0.5), py(game.start.y + 0.88));
}

function drawTrail(ctx, game, view, px, py) {
  if (game.trail.length < 2) return;
  const { cell } = view;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 1; i < game.trail.length; i++) {
    const [ax, ay] = parseKey(game.trail[i - 1]);
    const [bx, by] = parseKey(game.trail[i]);
    if (Math.abs(ax - bx) + Math.abs(ay - by) !== 1) continue; // portal jump
    const alpha = 0.08 + 0.3 * (i / game.trail.length);
    ctx.strokeStyle = hexWithAlpha(game.biome.accent, alpha);
    ctx.lineWidth = cell * 0.34;
    ctx.beginPath();
    ctx.moveTo(px(ax + 0.5), py(ay + 0.5));
    ctx.lineTo(px(bx + 0.5), py(by + 0.5));
    ctx.stroke();
  }
  ctx.restore();
}

function drawHintPath(ctx, game, view, px, py, now) {
  const { cell } = view;
  ctx.save();
  ctx.strokeStyle = '#ffe27a';
  ctx.lineWidth = Math.max(3, cell * 0.14);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([cell * 0.34, cell * 0.26]);
  ctx.lineDashOffset = -now * cell * 0.9;
  ctx.shadowColor = 'rgba(255,210,80,0.9)';
  ctx.shadowBlur = 12;
  ctx.beginPath();
  game.hintPath.forEach((step, i) => {
    const x = px(step.x + 0.5);
    const y = py(step.y + 0.5);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.restore();
}

function drawFeatures(ctx, game, view, px, py, now) {
  const { cell } = view;
  // Coins: spinning gold discs.
  for (const key of game.coinsRemaining) {
    const [x, y] = parseKey(key);
    const squash = Math.abs(Math.sin(now * 3.2 + x * 1.7 + y));
    const cx = px(x + 0.5);
    const cy = py(y + 0.5) + Math.sin(now * 2.4 + x + y * 2) * cell * 0.04;
    ctx.save();
    ctx.shadowColor = 'rgba(255,200,60,0.85)';
    ctx.shadowBlur = 10;
    ctx.fillStyle = '#ffd34d';
    ctx.beginPath();
    ctx.ellipse(cx, cy, cell * 0.2 * (0.35 + 0.65 * squash), cell * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#a86e00';
    ctx.font = `800 ${cell * 0.26}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (squash > 0.45) ctx.fillText('¢', cx, cy + 1);
    ctx.restore();
  }
  // Spike traps: steel teeth on a dark plate.
  for (const key of game.trapsArmed) {
    const [x, y] = parseKey(key);
    const x0 = px(x + 0.14);
    const y0 = py(y + 0.14);
    const size = cell * 0.72;
    ctx.fillStyle = '#2a2f3a';
    roundRect(ctx, x0, y0, size, size, cell * 0.1);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,90,90,0.55)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = '#c9d4e8';
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const sx = x0 + size * (0.22 + col * 0.28);
        const sy = y0 + size * (0.3 + row * 0.28);
        ctx.beginPath();
        ctx.moveTo(sx - cell * 0.07, sy + cell * 0.09);
        ctx.lineTo(sx, sy - cell * 0.11);
        ctx.lineTo(sx + cell * 0.07, sy + cell * 0.09);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  // Portals: rotating rune rings, colour-coded pairs.
  for (const [key, portal] of game.portals) {
    const [x, y] = parseKey(key);
    const cx = px(x + 0.5);
    const cy = py(y + 0.5);
    const color = PORTAL_COLORS[portal.pair % PORTAL_COLORS.length];
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 16;
    for (let ring = 0; ring < 2; ring++) {
      ctx.strokeStyle = color;
      ctx.lineWidth = cell * (0.09 - ring * 0.03);
      ctx.setLineDash([cell * 0.22, cell * 0.14]);
      ctx.lineDashOffset = now * cell * (ring ? -1.4 : 1.1) + portal.pair;
      ctx.beginPath();
      ctx.arc(cx, cy, cell * (0.36 - ring * 0.13), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, cell * 0.07, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // Switches: brass floor plates.
  for (const key of game.switches.keys()) {
    const [x, y] = parseKey(key);
    const gateKey = game.switches.get(key);
    const open = game.gates.get(gateKey).open;
    ctx.fillStyle = open ? '#3d5a44' : '#6b5320';
    roundRect(ctx, px(x + 0.2), py(y + 0.2), cell * 0.6, cell * 0.6, cell * 0.12);
    ctx.fill();
    ctx.strokeStyle = open ? '#7dffb0' : '#ffd34d';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = open ? '#7dffb0' : '#ffd34d';
    ctx.font = `800 ${cell * 0.34}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(open ? '✓' : '◆', px(x + 0.5), py(y + 0.52));
  }
  // Barred gates.
  for (const [key, gate] of game.gates) {
    if (gate.open) continue;
    const [x, y] = parseKey(key);
    ctx.fillStyle = 'rgba(20,16,28,0.88)';
    ctx.fillRect(px(x + 0.06), py(y + 0.06), cell * 0.88, cell * 0.88);
    ctx.fillStyle = '#9fb4d8';
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(px(x + 0.16 + i * 0.2), py(y + 0.08), cell * 0.09, cell * 0.84);
    }
    ctx.fillRect(px(x + 0.08), py(y + 0.3), cell * 0.84, cell * 0.09);
    ctx.fillRect(px(x + 0.08), py(y + 0.62), cell * 0.84, cell * 0.09);
    ctx.fillStyle = '#ffd34d';
    ctx.beginPath();
    ctx.arc(px(x + 0.5), py(y + 0.5), cell * 0.11, 0, Math.PI * 2);
    ctx.fill();
  }
  // One-way arrows: drawn in the doorway, pointing the sanctioned way.
  for (const door of game.oneWays.values()) {
    const { from, dir } = door;
    const cx = px(from.x + 0.5 + DIRS[dir].dx * 0.42);
    const cy = py(from.y + 0.5 + DIRS[dir].dy * 0.42);
    const angle = Math.atan2(DIRS[dir].dy, DIRS[dir].dx);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.fillStyle = 'rgba(110,231,255,0.92)';
    ctx.shadowColor = 'rgba(110,231,255,0.8)';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(cell * 0.3, 0);
    ctx.lineTo(cell * 0.02, -cell * 0.2);
    ctx.lineTo(cell * 0.02, -cell * 0.08);
    ctx.lineTo(-cell * 0.3, -cell * 0.08);
    ctx.lineTo(-cell * 0.3, cell * 0.08);
    ctx.lineTo(cell * 0.02, cell * 0.08);
    ctx.lineTo(cell * 0.02, cell * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function drawWalls(ctx, game, view, px, py) {
  const { cell } = view;
  const range = visibleRange(game, view);
  const thickness = Math.max(4, cell * 0.17);
  ctx.save();
  ctx.lineCap = 'round';
  // Dark underlay gives walls a carved-stone edge; bright core reads instantly.
  for (const pass of [
    { color: game.biome.wallDark, width: thickness * 1.55, blur: 0 },
    { color: game.biome.wall, width: thickness, blur: 9 },
  ]) {
    ctx.strokeStyle = pass.color;
    ctx.lineWidth = pass.width;
    ctx.shadowColor = game.biome.glow;
    ctx.shadowBlur = pass.blur;
    ctx.beginPath();
    for (let y = range.y0; y <= range.y1; y++) {
      for (let x = range.x0; x <= range.x1; x++) {
        const mazeCell = game.maze.at(x, y);
        if (mazeCell.walls[0]) segment(ctx, px(x), py(y), px(x + 1), py(y));
        if (mazeCell.walls[3]) segment(ctx, px(x), py(y), px(x), py(y + 1));
        if (x === game.maze.width - 1 && mazeCell.walls[1]) segment(ctx, px(x + 1), py(y), px(x + 1), py(y + 1));
        if (y === game.maze.height - 1 && mazeCell.walls[2]) segment(ctx, px(x), py(y + 1), px(x + 1), py(y + 1));
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

function segment(ctx, x1, y1, x2, y2) {
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
}

function drawExit(ctx, game, view, px, py, now) {
  const { cell } = view;
  const { x, y } = game.exit;
  const x0 = px(x + 0.1);
  const y0 = py(y + 0.06);
  const w = cell * 0.8;
  const h = cell * 0.9;
  const open = game.hasKey;
  ctx.save();
  ctx.shadowColor = open ? 'rgba(125,255,176,0.95)' : 'rgba(255,90,90,0.7)';
  ctx.shadowBlur = open ? 22 + Math.sin(now * 4) * 7 : 10;
  ctx.fillStyle = open ? '#123d26' : '#3d1620';
  roundRect(ctx, x0, y0, w, h, cell * 0.14);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = open ? '#7dffb0' : '#ff8fa3';
  ctx.lineWidth = Math.max(2, cell * 0.07);
  ctx.stroke();
  // Door planks + arch.
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1.5;
  for (let i = 1; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(x0 + (w / 4) * i, y0 + 3);
    ctx.lineTo(x0 + (w / 4) * i, y0 + h - 3);
    ctx.stroke();
  }
  ctx.fillStyle = open ? '#d8ffe9' : '#ffd9de';
  ctx.font = `900 ${Math.max(10, cell * 0.3)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('EXIT', px(x + 0.5), py(y + 0.34));
  // Padlock / open shackle.
  const lx = px(x + 0.5);
  const ly = py(y + 0.68);
  ctx.strokeStyle = '#ffd34d';
  ctx.lineWidth = Math.max(2, cell * 0.06);
  ctx.beginPath();
  ctx.arc(lx, ly - cell * 0.08, cell * 0.11, Math.PI, open ? Math.PI * 1.55 : 0);
  ctx.stroke();
  ctx.fillStyle = '#ffd34d';
  roundRect(ctx, lx - cell * 0.14, ly - cell * 0.08, cell * 0.28, cell * 0.24, cell * 0.05);
  ctx.fill();
  ctx.fillStyle = '#5a3d00';
  ctx.beginPath();
  ctx.arc(lx, ly + cell * 0.03, cell * 0.045, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawKey(ctx, game, view, px, py, now) {
  const { cell } = view;
  const { x, y } = game.keyCell;
  const cx = px(x + 0.5);
  const cy = py(y + 0.5) + Math.sin(now * 2.8) * cell * 0.06;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.6 + Math.sin(now * 1.6) * 0.12);
  ctx.shadowColor = 'rgba(255,215,80,0.95)';
  ctx.shadowBlur = 18;
  ctx.strokeStyle = '#ffd34d';
  ctx.fillStyle = '#ffd34d';
  ctx.lineWidth = cell * 0.11;
  ctx.beginPath();
  ctx.arc(-cell * 0.16, 0, cell * 0.17, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillRect(-cell * 0.02, -cell * 0.055, cell * 0.42, cell * 0.11);
  ctx.fillRect(cell * 0.24, cell * 0.04, cell * 0.1, cell * 0.18);
  ctx.fillRect(cell * 0.38, cell * 0.04, cell * 0.1, cell * 0.24);
  ctx.restore();
}

function drawPlayer(ctx, game, view, px, py, now) {
  const { cell } = view;
  let bumpX = 0;
  let bumpY = 0;
  if (game.bumpTimer > 0 && game.bumpDir !== undefined) {
    const amount = Math.sin((game.bumpTimer / 0.12) * Math.PI) * cell * 0.1;
    bumpX = DIRS[game.bumpDir].dx * amount;
    bumpY = DIRS[game.bumpDir].dy * amount;
  }
  const cx = px(game.renderPos.x + 0.5) + bumpX;
  const cy = py(game.renderPos.y + 0.5) + bumpY;
  const bob = game.moveTo ? Math.sin(now * 18) * cell * 0.03 : Math.sin(now * 2.2) * cell * 0.02;
  ctx.save();
  // Lantern halo.
  const halo = ctx.createRadialGradient(cx, cy, cell * 0.1, cx, cy, cell * 1.55);
  halo.addColorStop(0, 'rgba(255,190,90,0.5)');
  halo.addColorStop(1, 'rgba(255,190,90,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, cell * 1.55, 0, Math.PI * 2);
  ctx.fill();
  // Shadow + cloak body.
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + cell * 0.34, cell * 0.27, cell * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();
  const body = ctx.createLinearGradient(cx, cy - cell * 0.42, cx, cy + cell * 0.4);
  body.addColorStop(0, '#ffe9c4');
  body.addColorStop(0.45, '#f5a83d');
  body.addColorStop(1, '#b35c14');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(cx, cy - cell * 0.44 + bob);
  ctx.quadraticCurveTo(cx + cell * 0.34, cy - cell * 0.1 + bob, cx + cell * 0.28, cy + cell * 0.36);
  ctx.quadraticCurveTo(cx, cy + cell * 0.46, cx - cell * 0.28, cy + cell * 0.36);
  ctx.quadraticCurveTo(cx - cell * 0.34, cy - cell * 0.1 + bob, cx, cy - cell * 0.44 + bob);
  ctx.fill();
  // Hood opening + eyes, offset toward facing.
  const fx = DIRS[game.facing].dx * cell * 0.06;
  const fy = DIRS[game.facing].dy * cell * 0.04;
  ctx.fillStyle = '#2a1608';
  ctx.beginPath();
  ctx.ellipse(cx + fx, cy - cell * 0.16 + bob + fy, cell * 0.17, cell * 0.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffe9a8';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(cx + fx + side * cell * 0.07, cy - cell * 0.17 + bob + fy, cell * 0.032, 0, Math.PI * 2);
    ctx.fill();
  }
  // Held lantern.
  const lx = cx + cell * 0.34;
  const ly = cy + cell * 0.12 + Math.sin(now * 5) * cell * 0.03;
  ctx.strokeStyle = '#7a4a16';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx + cell * 0.18, cy + cell * 0.05 + bob);
  ctx.lineTo(lx, ly - cell * 0.14);
  ctx.stroke();
  ctx.shadowColor = 'rgba(255,200,90,1)';
  ctx.shadowBlur = 16;
  ctx.fillStyle = '#fff3c4';
  roundRect(ctx, lx - cell * 0.09, ly - cell * 0.13, cell * 0.18, cell * 0.26, cell * 0.05);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#7a4a16';
  ctx.stroke();
  if (game.hasKey) {
    ctx.fillStyle = '#ffd34d';
    ctx.font = `900 ${cell * 0.3}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('⚿', cx - cell * 0.36, cy - cell * 0.3 + bob);
  }
  ctx.restore();
}

function drawWarden(ctx, game, view, px, py, now) {
  const { cell } = view;
  const cx = px(game.chaserRender.x + 0.5);
  const cy = py(game.chaserRender.y + 0.5) + Math.sin(now * 3.4) * cell * 0.05;
  ctx.save();
  const aura = ctx.createRadialGradient(cx, cy, cell * 0.08, cx, cy, cell * 1.15);
  aura.addColorStop(0, 'rgba(190,90,255,0.5)');
  aura.addColorStop(1, 'rgba(190,90,255,0)');
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(cx, cy, cell * 1.15, 0, Math.PI * 2);
  ctx.fill();
  // Tattered cloak silhouette.
  const body = ctx.createLinearGradient(cx, cy - cell * 0.45, cx, cy + cell * 0.45);
  body.addColorStop(0, '#4b256e');
  body.addColorStop(1, '#170a2a');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(cx, cy - cell * 0.46);
  ctx.quadraticCurveTo(cx + cell * 0.36, cy - cell * 0.12, cx + cell * 0.3, cy + cell * 0.34);
  for (let i = 0; i < 4; i++) {
    const tx = cx + cell * (0.3 - i * 0.2);
    ctx.lineTo(tx - cell * 0.1, cy + cell * (0.2 + (i % 2) * 0.16));
    ctx.lineTo(tx - cell * 0.2, cy + cell * 0.36);
  }
  ctx.quadraticCurveTo(cx - cell * 0.36, cy - cell * 0.12, cx, cy - cell * 0.46);
  ctx.fill();
  ctx.strokeStyle = 'rgba(210,150,255,0.75)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Burning eyes + horns.
  ctx.strokeStyle = '#d9a5ff';
  ctx.lineWidth = cell * 0.07;
  ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(cx + side * cell * 0.16, cy - cell * 0.36);
    ctx.quadraticCurveTo(cx + side * cell * 0.34, cy - cell * 0.5, cx + side * cell * 0.4, cy - cell * 0.34);
    ctx.stroke();
  }
  ctx.shadowColor = '#ff4fd8';
  ctx.shadowBlur = 12;
  ctx.fillStyle = '#ff7ae2';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(cx + side * cell * 0.11, cy - cell * 0.14, cell * 0.055, cell * 0.085, side * 0.35, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawParticles(ctx, game, view, px, py) {
  const { cell } = view;
  for (const p of game.particles) {
    const alpha = 1 - p.age / p.life;
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(px(p.x), py(p.y), p.size * cell, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** Darkness outside the lantern radius; explored cells stay faintly visible. */
function drawLanternFog(ctx, game, view, px, py, now) {
  const { width, height, cell } = view;
  const cx = px(game.renderPos.x + 0.5);
  const cy = py(game.renderPos.y + 0.5);
  const flicker = Math.sin(now * 7.3) * 0.12 + Math.sin(now * 13.7) * 0.06;
  const radius = (game.config.fog + flicker) * cell;
  // fogSoft is set only by the ?shot=fog staging in main.js: a gentler
  // falloff plus a warm tint, so walls at the lantern's edge stay readable
  // in a still frame. Normal play never sets it and keeps the harsher fog.
  const soft = Boolean(game.config.fogSoft);
  if (soft) {
    const warmth = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    warmth.addColorStop(0, 'rgba(255,186,92,0.10)');
    warmth.addColorStop(1, 'rgba(255,186,92,0)');
    ctx.fillStyle = warmth;
    ctx.fillRect(0, 0, width, height);
  }
  const fog = ctx.createRadialGradient(cx, cy, radius * (soft ? 0.55 : 0.45), cx, cy, radius);
  fog.addColorStop(0, 'rgba(3,2,8,0)');
  fog.addColorStop(soft ? 0.78 : 0.72, soft ? 'rgba(3,2,8,0.38)' : 'rgba(3,2,8,0.55)');
  fog.addColorStop(1, soft ? 'rgba(3,2,8,0.95)' : 'rgba(3,2,8,0.96)');
  ctx.fillStyle = fog;
  ctx.fillRect(0, 0, width, height);
}

function drawVignette(ctx, width, height) {
  const gradient = ctx.createRadialGradient(
    width / 2, height / 2, Math.min(width, height) * 0.42,
    width / 2, height / 2, Math.max(width, height) * 0.72);
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(1, 'rgba(0,0,0,0.42)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
}

/**
 * Minimap: the whole maze, but in fog levels only explored cells are drawn —
 * the map literally fills in as you walk. Markers show player/key/exit/Warden.
 */
export function drawMinimap(ctx, game) {
  const { width, height } = ctx.canvas;
  const size = Math.min(width, height);
  const cell = size / game.maze.width;
  const ox = (width - size) / 2;
  const oy = (height - size) / 2;
  ctx.fillStyle = '#0b0a12';
  ctx.fillRect(0, 0, width, height);
  const fogged = Boolean(game.config.fog);
  for (const mazeCell of game.maze.cells) {
    const explored = game.explored.has(cellKey(mazeCell.x, mazeCell.y));
    if (fogged && !explored) continue;
    ctx.fillStyle = explored ? hexWithAlpha(game.biome.accent, 0.2) : 'rgba(255,255,255,0.05)';
    ctx.fillRect(ox + mazeCell.x * cell, oy + mazeCell.y * cell, cell, cell);
  }
  ctx.strokeStyle = hexWithAlpha(game.biome.wall, 0.9);
  ctx.lineWidth = Math.max(1, cell * 0.22);
  ctx.beginPath();
  for (const mazeCell of game.maze.cells) {
    if (fogged && !game.explored.has(cellKey(mazeCell.x, mazeCell.y))) continue;
    const x = ox + mazeCell.x * cell;
    const y = oy + mazeCell.y * cell;
    if (mazeCell.walls[0]) segment(ctx, x, y, x + cell, y);
    if (mazeCell.walls[3]) segment(ctx, x, y, x, y + cell);
    if (mazeCell.x === game.maze.width - 1 && mazeCell.walls[1]) segment(ctx, x + cell, y, x + cell, y + cell);
    if (mazeCell.y === game.maze.height - 1 && mazeCell.walls[2]) segment(ctx, x, y + cell, x + cell, y + cell);
  }
  ctx.stroke();
  const dot = (pos, color, r = 0.34) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(ox + (pos.x + 0.5) * cell, oy + (pos.y + 0.5) * cell, Math.max(2.4, cell * r), 0, Math.PI * 2);
    ctx.fill();
  };
  for (const key of game.coinsRemaining) {
    const [x, y] = parseKey(key);
    if (!fogged || game.explored.has(key)) dot({ x, y }, 'rgba(255,211,77,0.8)', 0.18);
  }
  if (!game.hasKey) dot(game.keyCell, '#ffd34d', 0.4);
  dot(game.exit, game.hasKey ? '#7dffb0' : '#ff5a7a', 0.44);
  if (game.chaser) dot(game.chaser, '#ff4fd8', 0.4);
  dot(game.player, '#ffffff', 0.42);
  ctx.strokeStyle = '#ffb347';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(ox + (game.player.x + 0.5) * cell, oy + (game.player.y + 0.5) * cell,
    Math.max(4, cell * 0.62), 0, Math.PI * 2);
  ctx.stroke();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function hexWithAlpha(hex, alpha) {
  const value = parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}
