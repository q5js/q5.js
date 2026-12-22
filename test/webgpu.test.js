require('../q5-server.js');

test('q5-webgpu-fallback', async () => {
	expect(typeof Q5.WebGPU).toBe('function');
	expect(typeof Q5.initWebGPU).toBe('function');
	expect(Q5.MAX_COLORS).toBeGreaterThan(0);
	expect(Q5.MAX_TRANSFORMS).toBeGreaterThan(0);

	const initWebGPU = Q5.initWebGPU;
	Q5.initWebGPU = async () => false;

	let q;
	try {
		q = await Q5.WebGPU('namespace');
		q.noLoop();

		expect(q._webgpuFallback).toBe(true);
		expect(q._renderer).toBe('c2d');

		const canvas = q.Canvas(32, 24);
		expect(canvas).toBe(q.canvas);
		expect(canvas.renderer).toBe('c2d');
		expect(q.width).toBe(32);
		expect(q.height).toBe(24);

		q.background(255);
		q.noStroke();
		q.fill(255, 0, 0);
		expect(() => {
			q.rect(4, 4, 10, 10);
			q.circle(20, 12, 8);
			q.line(0, 0, 31, 23);
		}).not.toThrow();

		q.resizeCanvas(40, 20);
		expect(q.width).toBe(40);
		expect(q.height).toBe(20);

		const gfx = q.createGraphics(8, 8);
		expect(gfx.canvas.renderer).toBe('c2d');
		expect(gfx.width).toBe(8);
		expect(gfx.height).toBe(8);
		gfx.remove();
	} finally {
		Q5.initWebGPU = initWebGPU;
		q?.remove();
	}
});
