/* A synthetic room for ?demo=1 — no camera, no permissions, no video file.
 *
 * drawFrame() is a pure function of time, so the demo looks identical on every
 * machine and nothing has to be downloaded to see the pipeline work.
 */
(function () {
  'use strict';

  const W = 640;
  const H = 360;

  function roundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  /** The parts of the room that never move: drawn once into a cache. */
  let cache = null;
  function room() {
    if (cache) return cache;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');

    const wall = ctx.createLinearGradient(0, 0, 0, H);
    wall.addColorStop(0, '#1b1f24');
    wall.addColorStop(0.62, '#23282e');
    wall.addColorStop(1, '#15181c');
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, W, H);

    // floor
    ctx.fillStyle = '#101317';
    ctx.fillRect(0, H * 0.74, W, H * 0.26);
    ctx.strokeStyle = 'rgba(255,255,255,0.045)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 7; i++) {
      ctx.beginPath();
      ctx.moveTo(0, H * 0.74 + (H * 0.26 * i) / 7);
      ctx.lineTo(W, H * 0.74 + (H * 0.26 * i) / 7);
      ctx.stroke();
    }

    // doorway
    ctx.fillStyle = '#0b0d10';
    roundRect(ctx, W * 0.62, H * 0.24, W * 0.17, H * 0.5, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.stroke();

    // door trim + a picture frame, so the background has detail to work with
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fillRect(W * 0.14, H * 0.3, W * 0.1, H * 0.16);
    ctx.fillStyle = 'rgba(255,255,255,0.075)';
    ctx.fillRect(W * 0.155, H * 0.315, W * 0.07, H * 0.13);

    // lamp glow
    const glow = ctx.createRadialGradient(W * 0.28, H * 0.1, 8, W * 0.28, H * 0.1, W * 0.42);
    glow.addColorStop(0, 'rgba(255,236,196,0.22)');
    glow.addColorStop(0.4, 'rgba(255,236,196,0.07)');
    glow.addColorStop(1, 'rgba(255,236,196,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // static plant
    ctx.fillStyle = '#121417';
    roundRect(ctx, W * 0.86, H * 0.66, 34, 42, 5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(120,190,150,0.5)';
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 5; i++) {
      const bx = W * 0.86 + 8 + i * 5;
      ctx.beginPath();
      ctx.moveTo(bx, H * 0.66);
      ctx.quadraticCurveTo(bx + (i - 2) * 14, H * 0.56, bx + (i - 2) * 22, H * 0.48);
      ctx.stroke();
    }

    // fixed grain: identical every frame, so it cancels out in the diff
    let seed = 20260101;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < 9000; i++) {
      const x = rand() * W, y = rand() * H;
      ctx.fillStyle = rand() > 0.5
        ? 'rgba(255,255,255,0.035)'
        : 'rgba(0,0,0,0.05)';
      ctx.fillRect(x, y, 1, 1);
    }

    cache = c;
    return c;
  }

  /**
   * Draw the room plus a figure walking across it.
   * t is seconds; the walk is a cosine so it eases at both ends.
   */
  function drawFrame(ctx, t) {
    ctx.drawImage(room(), 0, 0);

    const phase = 0.5 - 0.5 * Math.cos((t % 4.5) / 4.5 * Math.PI * 2);
    const x = W * 0.14 + phase * W * 0.6;
    const bob = Math.sin(t * 7) * 2.4;
    const h = 112;
    const w = 38;
    const footY = H * 0.79;

    // contact shadow
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(x + w / 2, footY + 2, w * 0.7, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    // body
    ctx.fillStyle = '#c8ccd2';
    roundRect(ctx, x, footY - h + bob, w, h - 16, 11);
    ctx.fill();

    // head
    ctx.fillStyle = '#d8dce2';
    ctx.beginPath();
    ctx.arc(x + w / 2, footY - h - 5 + bob, 11.5, 0, Math.PI * 2);
    ctx.fill();

    // legs, swinging
    ctx.strokeStyle = '#b9bec6';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    const swing = Math.sin(t * 7) * 10;
    ctx.beginPath();
    ctx.moveTo(x + w / 2 - 6, footY - 20 + bob);
    ctx.lineTo(x + w / 2 - 6 + swing, footY - 2);
    ctx.moveTo(x + w / 2 + 6, footY - 20 + bob);
    ctx.lineTo(x + w / 2 + 6 - swing, footY - 2);
    ctx.stroke();

    // a faint exposure wobble, like a real sensor
    ctx.fillStyle = 'rgba(255,245,220,' + (0.006 + 0.004 * Math.sin(t * 1.7)) + ')';
    ctx.fillRect(0, 0, W, H);
  }

  window.MotionSample = { W, H, drawFrame };
})();
