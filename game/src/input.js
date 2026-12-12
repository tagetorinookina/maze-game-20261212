// input.js — keyboard (arrows/WASD, held for continuous movement),
// mouse (click a neighbouring cell or drag toward a direction) and
// touch (swipe to steer, tap a side). Emits intents; game.js decides rules.

const KEY_DIRS = {
  ArrowUp: 0, KeyW: 0,
  ArrowRight: 1, KeyD: 1,
  ArrowDown: 2, KeyS: 2,
  ArrowLeft: 3, KeyA: 3,
};

export class InputController {
  /**
   * callbacks: onDirection(dir), onHint(), onPause(), onRestart(), onAnyKey()
   * canvas + getCellAt(clientX, clientY) lets clicks target maze cells.
   */
  constructor(canvas, callbacks, getCellAt) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.getCellAt = getCellAt;
    this.held = []; // stack of held directions, most recent last
    this.pointerStart = null;
    this.bindKeyboard();
    this.bindPointer();
  }
  /** Direction currently held down, or -1. */
  heldDirection() {
    return this.held.length ? this.held[this.held.length - 1] : -1;
  }
  bindKeyboard() {
    window.addEventListener('keydown', (event) => {
      this.callbacks.onAnyKey?.();
      if (event.code in KEY_DIRS) {
        event.preventDefault();
        const dir = KEY_DIRS[event.code];
        if (!this.held.includes(dir)) this.held.push(dir);
        this.callbacks.onDirection(dir);
      } else if (event.code === 'KeyH') this.callbacks.onHint?.();
      else if (event.code === 'KeyP' || event.code === 'Escape') this.callbacks.onPause?.();
      else if (event.code === 'KeyR') this.callbacks.onRestart?.();
      else if (event.code === 'KeyM') this.callbacks.onMute?.();
    });
    window.addEventListener('keyup', (event) => {
      if (event.code in KEY_DIRS) {
        this.held = this.held.filter((d) => d !== KEY_DIRS[event.code]);
      }
    });
    window.addEventListener('blur', () => (this.held = []));
  }
  bindPointer() {
    const canvas = this.canvas;
    canvas.addEventListener('pointerdown', (event) => {
      this.callbacks.onAnyKey?.();
      this.pointerStart = { x: event.clientX, y: event.clientY, time: performance.now() };
      canvas.setPointerCapture?.(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!this.pointerStart) return;
      const dx = event.clientX - this.pointerStart.x;
      const dy = event.clientY - this.pointerStart.y;
      if (Math.hypot(dx, dy) < 26) return;
      // Dragging steers continuously; re-anchor so turns feel immediate.
      const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0;
      this.callbacks.onDirection(dir, { sticky: true });
      this.pointerStart = { x: event.clientX, y: event.clientY, time: performance.now() };
    });
    canvas.addEventListener('pointerup', (event) => {
      if (!this.pointerStart) return;
      const dx = event.clientX - this.pointerStart.x;
      const dy = event.clientY - this.pointerStart.y;
      const dist = Math.hypot(dx, dy);
      this.pointerStart = null;
      if (dist >= 26) return; // it was a swipe/drag, already handled
      // A tap/click: step toward the tapped cell if it neighbours the player,
      // otherwise step in the dominant direction from screen centre.
      const cell = this.getCellAt?.(event.clientX, event.clientY);
      if (cell) this.callbacks.onTapCell?.(cell);
    });
    canvas.addEventListener('pointercancel', () => (this.pointerStart = null));
  }
}
