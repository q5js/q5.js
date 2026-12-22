# Unit Tests

This folder contains unit tests that ensure the functionality of q5.js.

These tests are made to run with Bun.

q5.js is compatible with Node.js, Bun, and Deno.

## Unit Testing with Bun

Uses Bun's built-in test runner that implements Jest's `expect` API.

```zsh
bun test
```

## WebGPU Browser Test

The Bun test covers WebGPU fallback behavior. To test the actual WebGPU renderer, serve the repository from its root:

```zsh
python3 -m http.server 8000
```

Then open `http://localhost:8000/test/webgpu.browser.html` in a browser with WebGPU enabled. The page loads the WebGPU renderer from `src/q5-webgpu.js`, requires a real adapter, and reports a skip if the browser cannot provide one.
The page displays captured WebGPU frames and the individual passing checks.

## WebGPU Rectangle Benchmark

With the same server running, open `http://localhost:8000/test/webgpu.rect-benchmark.html`. This standalone page compares `rect()` with `quad()`, both using fill and a 4px stroke, at sizes from 96px to 512px on a 1024×1024 canvas displayed with `displayMode(MAXED)`. Every frame draws 5,000 randomly placed shapes using the same seeded positions for both APIs, offset across q5's centered coordinate system. After three warm-up frames, it averages 60 frames per case at the default 60 FPS target. It reports CPU submit time (`q.redraw()`), GPU time from WebGPU timestamp queries across the draw and composite passes, and combined wall time through `queue.onSubmittedWorkDone()`. Timestamp-query support is required.

## WebGPU Rect Size/Count Crossover

Open `http://localhost:8000/test/webgpu.rect-size-count-benchmark.html` to view the live size/count graph. It compares single-frame `rect()` and `quad()` calls at 250, 1,000, and 2,000 shapes per frame, with no fill and a 1px stroke on a 1024×1024 logical canvas at pixel density 2. Positions are seeded and centered; one warmup frame per path and case is excluded, then 10 paired frames per path are measured in alternating order. The graph plots the paired ratio of `max(CPU submit time, summed GPU render-pass timestamp time)`; wall time and CPU/GPU timings are reported separately. The test-only `webgpu.timestamp-addon.js` helper requests the `timestamp-query` WebGPU feature and instruments Q5's submitted render passes without changing q5 source. A 30-second total budget and per-case limits skip unfinished cases instead of plotting partial averages. This is a workload-specific comparison, not a universal routing cutoff.

## Unit Testing with Node.js (Jest)

- https://jestjs.io/docs/getting-started
- https://www.npmjs.com/package/skia-canvas (faster than node-canvas)
- https://www.npmjs.com/package/jsdom

Install Jest globally with npm then cd to the `q5` folder and run it.

```zsh
jest
```

## Unit Testing with Deno

- https://jsr.io/@std/expect
- https://jsr.io/@b-fuze/deno-dom (faster than jsdom)
- https://jsr.io/@gfx/canvas

Edit the test files to import deno testing libraries.

```js
import { expect } from '@std/expect';
import '../q5-deno-server.js';
let test = Deno.test;
```

```zsh
deno test --unstable-node-globals -A
```

## Unit Test Debugging

You can run these tests with the Visual Studio Code debugger. Launch settings are located in `.vscode/launch.json`.
