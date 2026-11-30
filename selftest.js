/* Self-test: build synthetic frames, push them through the real detector and
 * assert the boxes land where the moving object actually is.
 * Open http://localhost:8090/?selftest=1 and read the panel, or run Chrome with
 * --dump-dom and grep for "SELFTEST PASS".
 */
(function () {
  'use strict';

  if (!new URLSearchParams(location.search).has('selftest')) return;

  const panel = document.createElement('div');
  panel.className = 'selftest';
  panel.id = 'selftest';
  document.body.appendChild(panel);

  const summary = document.createElement('h1');
  summary.id = 'selftest-summary';
  summary.textContent = 'SELFTEST RUNNING…';
  panel.appendChild(summary);

  const log = document.createElement('div');
  panel.appendChild(log);

  const stats = document.createElement('div');
  stats.className = 'stats';
  panel.appendChild(stats);

  let failures = 0;

  function check(name, ok, detail) {
    const line = document.createElement('div');
    line.className = ok ? 'pass' : 'fail';
    line.textContent = (ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? '  —  ' + detail : '');
    log.appendChild(line);
    if (!ok) failures++;
  }

  const OBJECT = { w: 60, h: 80, y: 200 };
  const START_X = 60;
  const MOVED_X = 380;
  const STATIC = { x: 520, y: 40, w: 60, h: 70 };

  /** A flat room with one object that moves, plus furniture that never does. */
  function frame(w, h, objectX) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#c8c8c8';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#2f2f2f';
    ctx.fillRect(STATIC.x, STATIC.y, STATIC.w, STATIC.h);

    ctx.fillStyle = '#333333';
    ctx.fillRect(objectX, OBJECT.y, OBJECT.w, OBJECT.h);
    return canvas;
  }

  function overlaps(a, b) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  }

  function addPreview(canvas, label) {
    const wrap = document.createElement('figure');
    wrap.style.display = 'inline-block';
    wrap.style.margin = '12px 12px 0 0';
    canvas.style.width = '240px';
    canvas.style.height = 'auto';
    canvas.style.border = '1px solid rgba(255,255,255,0.2)';
    const cap = document.createElement('figcaption');
    cap.textContent = label;
    cap.style.fontSize = '11px';
    cap.style.color = '#8d9a96';
    wrap.append(canvas, cap);
    panel.appendChild(wrap);
  }

  (async function run() {
    try {
      const ready = await window.MotionDetectorApp.waitUntilReady();
      check('OpenCV loaded', ready === true);
      if (!ready) throw new Error('OpenCV never became ready');
      await new Promise((r) => setTimeout(r, 120));

      check('threshold rises as sensitivity falls',
        window.MotionDetect.thresholdFor(0) > window.MotionDetect.thresholdFor(100),
        window.MotionDetect.thresholdFor(0) + ' → ' + window.MotionDetect.thresholdFor(100));

      const detector = window.MotionDetectorApp.detector();
      check('the app built a detector', !!detector);
      detector.reset();

      const still = frame(640, 480, START_X);
      const moved = frame(640, 480, MOVED_X);
      addPreview(still, 'frame 1 · object at x=' + START_X);
      addPreview(moved, 'frame 2 · object at x=' + MOVED_X);

      const t0 = performance.now();
      const first = detector.process(still);
      check('the first frame only seeds the background',
        first.first === true && first.boxes.length === 0,
        'first=' + first.first + ' boxes=' + first.boxes.length + ' white=' + first.white);

      const same = detector.process(still);
      check('an unchanged frame reports no boxes',
        same.boxes.length === 0, 'white pixels ' + same.white);

      const result = detector.process(moved);
      const elapsed = performance.now() - t0;
      stats.textContent = 'working ' + result.size.w + '×' + result.size.h
        + ' · scale ' + result.scale.toFixed(2)
        + ' · boxes ' + result.boxes.length
        + ' · mask ' + result.white + 'px'
        + ' · three frames in ' + elapsed.toFixed(0) + 'ms';

      check('a moved object produces at least one box', result.boxes.length >= 1,
        result.boxes.length + ' boxes');

      const expectedCx = MOVED_X + OBJECT.w / 2;
      const expectedCy = OBJECT.y + OBJECT.h / 2;
      let best = null;
      for (const b of result.boxes) {
        const d = Math.hypot(b.x + b.w / 2 - expectedCx, b.y + b.h / 2 - expectedCy);
        if (!best || d < best.d) best = { box: b, d };
      }

      check('a box is centred on the object\'s new position',
        !!best && best.d < 30,
        best ? best.d.toFixed(1) + 'px from (' + expectedCx + ',' + expectedCy + ')'
          : 'no boxes');

      check('boxes come back in source pixels, not working ones',
        !!best && best.box.w >= OBJECT.w * 0.6 && best.box.w <= OBJECT.w * 1.6,
        best ? 'width ' + best.box.w + ' for a ' + OBJECT.w + 'px object' : 'n/a');

      check('furniture that never moved is ignored',
        result.boxes.every((b) => !overlaps(b, STATIC)),
        'static box at ' + STATIC.x + ',' + STATIC.y);

      check('the mask is neither empty nor the whole frame',
        result.white > 200 && result.white < result.size.w * result.size.h * 0.3,
        result.white + ' of ' + (result.size.w * result.size.h) + 'px');

      check('detection is fast enough', elapsed < 3000, elapsed.toFixed(0) + 'ms for 3 frames');

      // A stricter minimum size must drop small blobs, never invent new ones.
      detector.reset();
      detector.process(still);
      detector.setOptions({ minArea: 3 });
      const strict = detector.process(moved);
      detector.setOptions({ minArea: window.MotionDetect.DEFAULTS.minArea });
      check('raising the minimum box size never adds boxes',
        strict.boxes.length <= result.boxes.length,
        strict.boxes.length + ' vs ' + result.boxes.length);

      // The demo room is the camera-free path a visitor lands on.
      if (window.MotionSample) {
        const demoA = document.createElement('canvas');
        demoA.width = window.MotionSample.W;
        demoA.height = window.MotionSample.H;
        const demoB = document.createElement('canvas');
        demoB.width = window.MotionSample.W;
        demoB.height = window.MotionSample.H;
        window.MotionSample.drawFrame(demoA.getContext('2d'), 0);
        window.MotionSample.drawFrame(demoB.getContext('2d'), 1.2);
        addPreview(demoA, 'demo room · t=0s');
        addPreview(demoB, 'demo room · t=1.2s');

        detector.reset();
        detector.process(demoA);
        const demo = detector.process(demoB);
        check('the demo room shows the walker as motion', demo.boxes.length >= 1,
          demo.boxes.length + ' boxes, ' + demo.white + ' mask px');
      }

      // The demo room at the live loop's real pace: 50 ms between frames.
      if (window.MotionSample) {
        detector.reset();
        let live = null;
        for (const t of [0, 0.05, 0.1, 0.15]) {
          const c = document.createElement('canvas');
          c.width = window.MotionSample.W;
          c.height = window.MotionSample.H;
          window.MotionSample.drawFrame(c.getContext('2d'), t);
          live = detector.process(c);
        }
        check('the demo walker is boxed at 20 fps steps', live.boxes.length >= 1,
          live.boxes.length + ' boxes, ' + live.white + ' mask px');
      }

      summary.textContent = failures === 0 ? 'SELFTEST PASS' : 'SELFTEST FAIL (' + failures + ')';
      summary.className = failures === 0 ? 'pass' : 'fail';
      document.title = summary.textContent;
      document.body.dataset.selftest = failures === 0 ? 'pass' : 'fail';
    } catch (err) {
      console.error(err);
      failures++;
      summary.textContent = 'SELFTEST FAIL (exception)';
      summary.className = 'fail';
      check('no exception', false, err && err.message ? err.message : String(err));
      document.title = summary.textContent;
      document.body.dataset.selftest = 'fail';
    }
  })();

})();
