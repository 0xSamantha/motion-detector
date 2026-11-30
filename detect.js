/* Motion Detector vision — everything OpenCV.
 *
 * A frame is downscaled, greyed and blurred, then compared against a background
 * that keeps blending toward the current scene. Whatever survives a threshold
 * and an open (erode then dilate) becomes a contour, and each contour big
 * enough to matter comes back as a box in *source* pixels, so callers can draw
 * on a full-size canvas without knowing the working resolution.
 */
(function () {
  'use strict';

  const MAX_DETECT_SIDE = 320;
  const MAX_BOXES = 12;

  const cv = () => window.cv;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function release(mats) {
    for (const m of mats) {
      try { if (m && m.delete) m.delete(); } catch (e) { /* already gone */ }
    }
  }

  const DEFAULTS = {
    sensitivity: 60,  // 0..100 — higher means a smaller change counts
    minArea: 0.2,     // percent of the frame a blob must cover
    forget: 20,       // 0..100 — how fast the background accepts change
  };

  /** 60 at sensitivity 0 down to 5 at 100; never zero, or noise becomes motion. */
  function thresholdFor(sensitivity) {
    return Math.round(clamp(60 - clamp(sensitivity, 0, 100) * 0.55, 5, 60));
  }

  /** How much of the new frame the background takes each tick. */
  function alphaFor(forget) {
    return clamp(clamp(forget, 0, 100) / 1000, 0.001, 0.1);
  }

  function createDetector(options = {}) {
    const opts = Object.assign({}, DEFAULTS, options);
    let bg = null;            // CV_8UC1, working size
    let first = true;         // the first frame only seeds the background
    let workW = 0, workH = 0;
    let scratch = null;

    function setOptions(next = {}) {
      Object.assign(opts, next);
    }

    /** One reusable canvas at the working size; resized only when the source is. */
    function canvasFor(dw, dh) {
      if (!scratch || scratch.width !== dw || scratch.height !== dh) {
        scratch = document.createElement('canvas');
        scratch.width = dw;
        scratch.height = dh;
        workW = dw; workH = dh;
      }
      return scratch;
    }

    /** Throw the background away, e.g. after the camera restarts. */
    function reset() {
      release([bg]);
      bg = null;
      first = true;
    }

    /**
     * Compare one frame against the background.
     * `source` is anything drawImage accepts (video, canvas, img).
     * Returns { boxes, scale, white, first } with boxes in source pixels.
     */
    function process(source, extra = {}) {
      const lib = cv();
      if (!lib || !lib.Mat) throw new Error('OpenCV is not ready yet.');

      const srcW = source.videoWidth || source.width;
      const srcH = source.videoHeight || source.height;
      if (!srcW || !srcH) return { boxes: [], scale: 1, white: 0, first: true };

      const scale = Math.min(1, MAX_DETECT_SIDE / Math.max(srcW, srcH));
      const dw = Math.max(16, Math.round(srcW * scale));
      const dh = Math.max(16, Math.round(srcH * scale));

      const small = canvasFor(dw, dh);
      small.getContext('2d', { willReadFrequently: true })
        .drawImage(source, 0, 0, dw, dh);

      const keep = [];
      let src, gray, blurred, diff, mask, opened, grown, kernel3, kernel5, contours, hierarchy;

      try {
        src = lib.imread(small);
        keep.push(src);

        gray = new lib.Mat();
        lib.cvtColor(src, gray, lib.COLOR_RGBA2GRAY);
        keep.push(gray);

        blurred = new lib.Mat();
        lib.GaussianBlur(gray, blurred, new lib.Size(3, 3), 0, 0, lib.BORDER_DEFAULT);
        keep.push(blurred);

        if (!bg) {
          bg = new lib.Mat(dh, dw, lib.CV_8UC1, new lib.Scalar(0));
          first = true;
        }

        // Frame one has nothing to compare against: copy it into the background
        // and report nothing, rather than reporting the whole frame as changed.
        if (first) {
          lib.addWeighted(blurred, 1, bg, 0, 0, bg);
          first = false;
          return { boxes: [], scale, size: { w: dw, h: dh }, white: 0, first: true };
        }

        // Diff against the background as it stands, *then* let it catch up.
        diff = new lib.Mat();
        lib.absdiff(blurred, bg, diff);
        keep.push(diff);

        const alpha = alphaFor(opts.forget);
        lib.addWeighted(blurred, alpha, bg, 1 - alpha, 0, bg);

        mask = new lib.Mat();
        lib.threshold(diff, mask, thresholdFor(opts.sensitivity), 255, lib.THRESH_BINARY);
        keep.push(mask);

        kernel3 = lib.getStructuringElement(lib.MORPH_RECT, new lib.Size(3, 3));
        kernel5 = lib.getStructuringElement(lib.MORPH_RECT, new lib.Size(5, 5));
        keep.push(kernel3, kernel5);

        // open: erode then dilate drops single-pixel speckle.
        opened = new lib.Mat();
        lib.morphologyEx(mask, opened, lib.MORPH_OPEN, kernel3);
        keep.push(opened);

        // close: dilate then erode rejoins a figure that the open split up.
        grown = new lib.Mat();
        lib.morphologyEx(opened, grown, lib.MORPH_CLOSE, kernel5);
        keep.push(grown);

        contours = new lib.MatVector();
        hierarchy = new lib.Mat();
        lib.findContours(grown, contours, hierarchy, lib.RETR_EXTERNAL, lib.CHAIN_APPROX_SIMPLE);
        keep.push(contours, hierarchy);

        const minAreaPx = (dw * dh) * (clamp(opts.minArea, 0.01, 25) / 100);
        const boxes = [];
        const count = contours.size();
        for (let i = 0; i < count; i++) {
          const contour = contours.get(i);
          const area = lib.contourArea(contour, false);
          if (area < minAreaPx) { release([contour]); continue; }
          const r = lib.boundingRect(contour);
          release([contour]);
          boxes.push({ x: r.x, y: r.y, w: r.width, h: r.height, area });
        }

        boxes.sort((a, b) => b.area - a.area);
        const inv = 1 / scale;
        const scaled = boxes.slice(0, MAX_BOXES).map((b) => ({
          x: Math.round(b.x * inv),
          y: Math.round(b.y * inv),
          w: Math.round(b.w * inv),
          h: Math.round(b.h * inv),
          area: Math.round(b.area * inv * inv),
        }));

        let white = 0;
        for (let i = 0; i < grown.data.length; i++) if (grown.data[i] > 0) white++;

        if (extra.maskCanvas) {
          // A thicker copy of the mask so it is legible on a big canvas.
          const thick = new lib.Mat();
          lib.dilate(grown, thick, kernel5);
          try { lib.imshow(extra.maskCanvas, thick); } finally { release([thick]); }
        }

        const result = { boxes: scaled, scale, size: { w: dw, h: dh }, white, first };
        first = false;
        return result;
      } finally {
        release(keep);
      }
    }

    return {
      process,
      reset,
      setOptions,
      get options() { return Object.assign({}, opts); },
      get workingSize() { return { w: workW, h: workH }; },
    };
  }

  window.MotionDetect = {
    MAX_DETECT_SIDE,
    MAX_BOXES,
    DEFAULTS,
    thresholdFor,
    alphaFor,
    createDetector,
  };
})();
