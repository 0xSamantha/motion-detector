# Motion Detector

A webcam, a shared window or a video file, compared frame by frame with OpenCV.
Whatever changes enough to matter gets a box drawn around it. Nothing is
uploaded: every pixel stays in the tab.

Live version: https://0xsamantha.github.io/motion-detector/ (once Pages is on)

## Run it

```bash
./serve.sh          # → http://localhost:8090
./serve.sh 3000     # any port
```

`file://` will not work. OpenCV's wasm needs a real HTTP origin and so does the
camera. `serve.sh` starts a local static server and nothing else.

Then pick a source:

- **Camera** — the browser asks for permission for that tab only.
- **Share a window** — better for a desk demo than a webcam; Chrome/Edge desktop.
- **Open video** — any file the browser can decode, playing on a loop.
- **Demo room** — a synthetic room drawn on a canvas, so the page works with no
  camera, no permission and no download: `?demo=1` starts it on load.

## What it actually does

Per frame, on a copy scaled to 320 px on the long edge:

1. `cvtColor` to grey, then a 3×3 `GaussianBlur` to take the edge off sensor noise.
2. `absdiff` against a background mat, then `addWeighted` to blend the new frame
   into that background — that blend is the "memory" slider.
3. `threshold` the difference into a mask. The slider maps to 60…5, never 0.
4. `morphologyEx` with `MORPH_OPEN` to drop speckle, then `MORPH_CLOSE` to rejoin
   a figure that the open split.
5. `findContours` + `contourArea` + `boundingRect`, keeping blobs over the
   minimum size and scaling the boxes back to source pixels.

## Files

| file | what it is |
| --- | --- |
| `index.html` | markup and script order |
| `styles.css` | the whole theme, no framework |
| `detect.js` | the OpenCV pipeline, `window.MotionDetect` |
| `app.js` | sources, render loop, UI |
| `sample.js` | the synthetic demo room |
| `selftest.js` | synthetic-frame test, `?selftest=1` |
| `vendor/opencv.js` | OpenCV.js 4.13.0, wasm embedded |

## Self-test

```bash
./serve.sh &
'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  --headless=new --virtual-time-budget=180000 \
  --dump-dom 'http://localhost:8090/?selftest=1' | grep -o '<title>[^<]*</title>'
```

It builds two synthetic frames, moves a 60×80 block 320 px, and checks that the
box lands on the block's new position, that furniture which never moved produces
nothing, that boxes come back in source pixels, and that the mask is neither
empty nor the entire frame. The demo room is tested the same way.

## Known limits

- It reports **changed pixels, not objects**. It does not know a person from a
  chair, and there is no model here that names anything.
- A moving camera, a flicking light or auto-exposure hunting all read as motion.
  Mount the thing and reset the background when the light changes.
- Low light means noise; the sensitivity slider is the knob that trades one for
  the other.
- Detection runs on a 320 px copy, so a small far-away subject can fall under the
  minimum box size. That is a speed/recall trade, not a bug.
- First load pulls ~10 MB of OpenCV wasm from this site. It is cached after that.
- No uploads, no account, no server-side anything.
