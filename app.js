/* Motion Detector UI: camera, a shared window, a video file, or the demo room.
 * All four feed the same detector and the same drawing loop.
 */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);

  const els = {
    stage: $('#stage'),
    view: $('#view'),
    empty: $('#empty'),
    working: $('#working'),
    workingText: $('#working-text'),

    camera: $('#camera'),
    screen: $('#screen'),
    upload: $('#upload'),
    file: $('#file'),
    demo: $('#demo'),
    stop: $('#stop'),
    pause: $('#pause'),
    snapshot: $('#snapshot'),
    emptyCamera: $('#empty-camera'),
    emptyDemo: $('#empty-demo'),

    sensitivity: $('#sensitivity'),
    sensitivityValue: $('#sensitivity-value'),
    minarea: $('#minarea'),
    minareaValue: $('#minarea-value'),
    forget: $('#forget'),
    forgetValue: $('#forget-value'),
    mask: $('#mask'),
    maskCanvas: $('#mask-canvas'),

    boxCount: $('#box-count'),
    boxLabel: $('#box-label'),
    status: $('#status'),
    rebuild: $('#rebuild'),

    foot: $('#foot'),
    statusNote: $('#status-note'),
    toast: $('#toast'),
  };

  const PROCESS_MS = 45;   // aim for ~20 detections a second, not 60
  const ACCENT = '#56f0b0';

  const state = {
    cvReady: false,
    mode: 'empty',        // empty | live
    detector: null,
    stream: null,
    sourceEl: null,       // <video> or the demo <canvas>
    sourceKind: null,     // camera | screen | file | demo
    objectUrl: null,
    raf: 0,
    lastProcess: 0,
    lastFrame: 0,
    fps: 0,
    boxes: [],
    paused: false,
    showMask: false,
    demoStart: 0,
    errorShown: false,
  };

  const video = document.createElement('video');
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('aria-hidden', 'true');
  video.style.display = 'none';

  const demoCanvas = document.createElement('canvas');
  demoCanvas.width = window.MotionSample ? window.MotionSample.W : 640;
  demoCanvas.height = window.MotionSample ? window.MotionSample.H : 360;

  document.body.append(video, demoCanvas);
  video.style.display = 'none';
  demoCanvas.style.display = 'none';

  // Resolved once OpenCV is up, so the self-test can wait on it.
  let markReady = null;
  const readyPromise = new Promise((resolve) => { markReady = resolve; });

  boot();

  async function boot() {
    setBusy(true, 'Loading OpenCV…');
    try {
      await waitForOpenCV(120000);
      state.cvReady = true;
      state.detector = window.MotionDetect.createDetector(readOptions());
      setBusy(false);
      setMode('empty');
      updateControls();
      if (params().has('demo')) startDemo();
      if (markReady) markReady(true);
    } catch (err) {
      console.error(err);
      setBusy(false);
      updateControls();
      toast('OpenCV did not load. Check that vendor/opencv.js sits next to index.html.', 'error');
      if (markReady) markReady(false);
    }
  }

  function params() { return new URLSearchParams(location.search); }

  /**
   * opencv.js registers `Module.then(cb)` and only calls cb after the wasm
   * runtime has run. `cv.Mat` exists before that, so polling for it is not
   * enough — calling into the module early aborts the tab.
   */
  function waitForOpenCV(timeout) {
    return new Promise((resolve, reject) => {
      const started = performance.now();
      let settled = false;

      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearInterval(timer);
        if (err) reject(err);
        else resolve(true);
      };

      const timer = setInterval(() => {
        if (!settled && performance.now() - started > timeout) {
          finish(new Error('Timed out waiting for OpenCV'));
        }
      }, 200);

      const lib = window.cv;
      if (!lib) { finish(new Error('opencv.js did not load')); return; }

      if (typeof lib.then === 'function') {
        try {
          lib.then((mod) => {
            if (mod) window.cv = mod;
            finish();
          });
        } catch (err) {
          finish(err);
        }
        return;
      }

      (function poll() {
        if (settled) return;
        if (window.cv && window.cv.Mat) return finish();
        setTimeout(poll, 60);
      })();
    });
  }

  function readOptions() {
    return {
      sensitivity: Number(els.sensitivity.value),
      minArea: Number(els.minarea.value),
      forget: Number(els.forget.value),
    };
  }

  // ---------------------------------------------------------------- sources

  async function startCamera() {
    if (!state.cvReady) return;
    await stopAll();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('This browser will not hand over a camera. Try the demo room instead.', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      await playStream(stream, 'camera');
    } catch (err) {
      console.warn(err);
      const name = (err && err.name) || 'error';
      const refused = name === 'NotAllowedError' || name === 'SecurityError';
      toast(refused
        ? 'Camera permission was refused. The demo room needs no permission.'
        : 'No camera available (' + name + '). The demo room always works.', 'error');
    }
  }

  async function startScreen() {
    if (!state.cvReady) return;
    await stopAll();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      toast('This browser cannot share a window. Chrome or Edge on desktop can.', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      await playStream(stream, 'screen');
    } catch (err) {
      if (err && err.name === 'NotAllowedError') return; // the user just cancelled
      toast('Window share failed (' + ((err && err.name) || 'error') + ').', 'error');
    }
  }

  async function playStream(stream, kind) {
    state.stream = stream;
    const track = stream.getVideoTracks()[0];
    if (track) track.addEventListener('ended', () => { stopAll(); });
    video.srcObject = stream;
    try { await video.play(); } catch (e) { /* autoplay policy; muted so rarely */ }
    attachSource(video, kind);
  }

  function openFile(file) {
    if (!file || !state.cvReady) return;
    stopAll();
    state.objectUrl = URL.createObjectURL(file);
    video.loop = true;
    video.muted = true;
    video.src = state.objectUrl;
    video.play().catch(() => {});
    attachSource(video, 'file');
  }

  function startDemo() {
    if (!state.cvReady) return;
    stopAll();
    state.demoStart = performance.now();
    attachSource(demoCanvas, 'demo');
  }

  function drawDemo(now) {
    if (!window.MotionSample) return;
    window.MotionSample.drawFrame(
      demoCanvas.getContext('2d'),
      (now - state.demoStart) / 1000
    );
  }

  function stopAll() {
    if (state.stream) {
      state.stream.getTracks().forEach((t) => t.stop());
      state.stream = null;
    }
    video.pause();
    video.srcObject = null;
    video.removeAttribute('src');
    try { video.load(); } catch (e) { /* nothing to release */ }
    if (state.objectUrl) {
      URL.revokeObjectURL(state.objectUrl);
      state.objectUrl = null;
    }
    if (state.detector) state.detector.reset();
    state.sourceEl = null;
    state.sourceKind = null;
    state.boxes = [];
    state.errorShown = false;
    setMode('empty');
    updateControls();
  }

  function attachSource(el, kind) {
    state.sourceEl = el;
    state.sourceKind = kind;
    state.boxes = [];
    state.lastProcess = 0;
    state.lastFrame = 0;
    state.errorShown = false;
    setMode('live');
    updateControls();
    setStatus();
    if (!state.raf) state.raf = requestAnimationFrame(loop);
  }

  // -------------------------------------------------------------------- loop

  function loop(now) {
    state.raf = requestAnimationFrame(loop);
    const src = state.sourceEl;
    if (!src) return;

    if (state.sourceKind === 'demo') drawDemo(now);

    const vw = src.videoWidth || src.width;
    const vh = src.videoHeight || src.height;
    if (!vw || !vh) return;

    const view = els.view;
    const ctx = view.getContext('2d');
    const fit = fitSurface(vw, vh);
    if (!fit) return;

    ctx.clearRect(0, 0, view.width, view.height);
    ctx.drawImage(src, fit.x, fit.y, fit.w, fit.h);

    if (!state.paused && state.detector && now - state.lastProcess >= PROCESS_MS) {
      state.lastProcess = now;
      try {
        const res = state.detector.process(src, {
          maskCanvas: state.showMask ? els.maskCanvas : null,
        });
        state.boxes = res.boxes;
        reportFrame(res);
      } catch (err) {
        if (!state.errorShown) {
          state.errorShown = true;
          console.error(err);
          toast('The detector stopped: ' + ((err && err.message) || err), 'error');
        }
      }
    }

    drawBoxes(ctx, fit);
  }

  /** Letterbox the frame into the stage and return the mapping boxes need. */
  function fitSurface(vw, vh) {
    const view = els.view;
    const rect = els.stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(rect.width * dpr);
    const ch = Math.round(rect.height * dpr);
    if (view.width !== cw || view.height !== ch) {
      view.width = cw;
      view.height = ch;
    }

    const scale = Math.min(cw / vw, ch / vh);
    const w = vw * scale;
    const h = vh * scale;
    return { x: (cw - w) / 2, y: (ch - h) / 2, w, h, scale, dpr };
  }

  function drawBoxes(ctx, fit) {
    if (!state.boxes.length) return;
    const unit = Math.max(2, Math.round(2 * fit.dpr));

    for (const b of state.boxes) {
      const x = fit.x + b.x * fit.scale;
      const y = fit.y + b.y * fit.scale;
      const w = b.w * fit.scale;
      const h = b.h * fit.scale;

      ctx.fillStyle = 'rgba(86, 240, 176, 0.10)';
      ctx.fillRect(x, y, w, h);

      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = unit;
      ctx.strokeRect(x, y, w, h);

      // corner ticks, so overlapping boxes stay readable
      const t = Math.min(12 * fit.dpr, w / 2, h / 2);
      ctx.lineWidth = Math.max(2, unit);
      ctx.beginPath();
      ctx.moveTo(x, y + t); ctx.lineTo(x, y); ctx.lineTo(x + t, y);
      ctx.moveTo(x + w - t, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + t);
      ctx.moveTo(x + w, y + h - t); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - t, y + h);
      ctx.moveTo(x + t, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - t);
      ctx.stroke();
    }
  }

  function reportFrame(res) {
    const now = performance.now();
    if (state.lastProcessAt && now - state.lastProcessAt > 0) {
      state.fps = Math.round(1000 / (now - state.lastProcessAt));
    }
    state.lastProcessAt = now;

    const n = res.boxes.length;
    els.boxCount.textContent = String(n);
    els.boxLabel.textContent = n === 1 ? 'box' : 'boxes';

    const work = state.detector.workingSize;
    setStatus('working ' + work.w + '×' + work.h + ' · ' + state.fps + ' fps');
  }

  // ------------------------------------------------------------------- ui

  function setMode(mode) {
    state.mode = mode;
    els.empty.hidden = mode !== 'empty';
    els.stop.hidden = mode !== 'live';
    els.boxCount.textContent = '—';
    els.boxLabel.textContent = 'boxes';
    updateControls();
  }

  function setBusy(on, message) {
    els.working.hidden = !on;
    if (on && message) els.workingText.textContent = message;
  }

  function updateControls() {
    const ready = state.cvReady;
    const live = state.mode === 'live';
    const canShare = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
    els.camera.disabled = !ready;
    els.emptyCamera.disabled = !ready;
    els.demo.disabled = !ready;
    els.emptyDemo.disabled = !ready;
    els.upload.disabled = !ready;
    els.screen.disabled = !ready || !canShare;
    els.pause.disabled = !live;
    els.snapshot.disabled = !live;
    els.rebuild.disabled = !live;
    els.pause.textContent = state.paused ? 'Resume' : 'Pause';
  }

  const KIND_LABEL = {
    camera: 'Camera',
    screen: 'Shared window',
    file: 'Video file',
    demo: 'Demo room',
  };

  function setStatus(extra) {
    if (!state.sourceEl || !state.detector) {
      els.status.textContent = 'Pick a source to start.';
      els.foot.hidden = true;
      return;
    }

    const vw = state.sourceEl.videoWidth || state.sourceEl.width;
    const vh = state.sourceEl.videoHeight || state.sourceEl.height;
    const head = (KIND_LABEL[state.sourceKind] || 'Source') + ' · ' + vw + '×' + vh;
    els.status.textContent = extra ? head + ' · ' + extra : head;

    const opts = state.detector.options;
    els.statusNote.textContent = [
      head,
      extra,
      'threshold ' + window.MotionDetect.thresholdFor(opts.sensitivity),
      'min ' + opts.minArea + '%',
    ].filter(Boolean).join(' · ');
    els.foot.hidden = false;
  }

  let toastTimer = 0;

  function toast(message, kind) {
    els.toast.textContent = message;
    els.toast.dataset.kind = kind || 'info';
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, kind === 'error' ? 9000 : 4200);
  }

  function snapshot() {
    const view = els.view;
    if (!view.width) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    view.toBlob((blob) => {
      if (!blob) { toast('The browser would not encode the snapshot.', 'error'); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'motion-' + stamp + '.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast('Snapshot saved as a PNG.');
    }, 'image/png');
  }

  // ---------------------------------------------------------------- events

  function bind() {
    els.camera.addEventListener('click', startCamera);
    els.emptyCamera.addEventListener('click', startCamera);
    els.screen.addEventListener('click', startScreen);
    els.demo.addEventListener('click', startDemo);
    els.emptyDemo.addEventListener('click', startDemo);
    els.stop.addEventListener('click', stopAll);

    els.upload.addEventListener('click', () => els.file.click());
    els.file.addEventListener('change', () => {
      const picked = els.file.files && els.file.files[0];
      els.file.value = '';
      if (picked) openFile(picked);
    });

    els.pause.addEventListener('click', () => {
      state.paused = !state.paused;
      state.boxes = [];
      updateControls();
      if (state.mode === 'live') setStatus(state.paused ? 'paused' : '');
    });

    els.snapshot.addEventListener('click', snapshot);

    els.rebuild.addEventListener('click', () => {
      if (!state.detector) return;
      state.detector.reset();
      state.boxes = [];
      els.boxCount.textContent = '—';
      toast('Background cleared. Hold the scene still for a moment.');
    });

    els.mask.addEventListener('change', () => {
      state.showMask = els.mask.checked;
      els.maskCanvas.hidden = !state.showMask;
    });

    const sliders = [
      { input: els.sensitivity, out: els.sensitivityValue, key: 'sensitivity' },
      { input: els.minarea, out: els.minareaValue, key: 'minArea' },
      { input: els.forget, out: els.forgetValue, key: 'forget' },
    ];

    for (const s of sliders) {
      s.out.textContent = String(s.input.value);
      s.input.addEventListener('input', () => {
        s.out.textContent = String(s.input.value);
        if (!state.detector) return;
        state.detector.setOptions({ [s.key]: Number(s.input.value) });
        if (state.mode === 'live') setStatus();
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.code !== 'Space') return;
      if (e.target.closest('input, button, textarea, select')) return;
      if (state.mode !== 'live') return;
      e.preventDefault();
      els.pause.click();
    });

    window.addEventListener('pagehide', () => {
      if (state.stream) state.stream.getTracks().forEach((t) => t.stop());
    });
  }

  bind();

  // Exposed so selftest.js can drive the real detector without the UI.
  window.MotionDetectorApp = {
    waitUntilReady: () => readyPromise,
    isReady: () => state.cvReady,
    detector: () => state.detector,
    state,
  };
})();
