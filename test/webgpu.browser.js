async function runWebGPUTests() {
	const results = document.querySelector('#results');
	let checks = 0;
	let q;
	let passed = false;
	let device;
	let errorScopeActive = false;
	let video;
	const skipped = [];
	const passedChecks = [];
	const visualFrames = [];

	const assert = (condition, message) => {
		if (!condition) throw new Error(message);
		checks++;
		passedChecks.push(message);
	};

	const skip = (reason) => {
		results.textContent = `SKIP: ${reason}`;
	};

	const readCanvasPixels = async (canvas) => {
		const blob = await canvas.convertToBlob();
		const bitmap = await createImageBitmap(blob);
		const scratch = document.createElement('canvas');
		scratch.width = bitmap.width;
		scratch.height = bitmap.height;
		const ctx = scratch.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(bitmap, 0, 0);
		bitmap.close();
		return { blob, pixels: ctx.getImageData(0, 0, scratch.width, scratch.height).data };
	};

	const getPixel = (pixels, width, x, y) => Array.from(pixels.slice((y * width + x) * 4, (y * width + x) * 4 + 4));

	const showResults = () => {
		const gallery = document.querySelector('#visual-results');
		gallery.replaceChildren();
		for (const { label, blob } of visualFrames) {
			const figure = document.createElement('figure');
			const image = document.createElement('img');
			const url = URL.createObjectURL(blob);
			image.src = url;
			image.alt = label;
			image.onload = () => URL.revokeObjectURL(url);
			const caption = document.createElement('figcaption');
			caption.textContent = label;
			figure.append(image, caption);
			gallery.append(figure);
		}

		const list = document.querySelector('#checks');
		list.replaceChildren(
			...passedChecks.map((message) => {
				const item = document.createElement('li');
				item.textContent = message;
				return item;
			})
		);
	};

	try {
		if (!navigator.gpu) return skip('navigator.gpu is unavailable; open in a WebGPU-enabled browser.');
		if (!(await Q5.initWebGPU())) return skip('The browser did not provide a compatible WebGPU adapter.');

		device = Q5.device;
		device.pushErrorScope('validation');
		errorScopeActive = true;

		q = await Q5.WebGPU('namespace');
		q.noLoop();
		q.draw = () => {};
		assert(q._webgpu && !q._webgpuFallback, 'Q5.WebGPU must create the hardware-backed renderer.');
		assert(q._renderer === 'webgpu', 'The renderer must be WebGPU, not Canvas2D fallback.');
		assert(q.canvas.renderer === 'webgpu', 'The canvas must report the WebGPU renderer.');

		q.pixelDensity(1);
		q.Canvas(256, 256);
		assert(q.width === 256 && q.height === 256, 'Canvas dimensions must be initialized.');
		assert(q.ctx === q.canvas.getContext('webgpu'), 'The canvas must have a WebGPU context.');
		assert(q.pixelDensity() === 1 && q.displayDensity() > 0, 'Pixel and display density must be available.');

		const dataShader = q.createShader(
			`
struct VertexParams {
	@builtin(vertex_index) vertexIndex: u32
}
struct FragParams {
	@builtin(position) position: vec4f
}
@group(1) @binding(0) var<storage, read> customData: array<vec4f>;
const positions = array(vec2f(-0.1, -0.1), vec2f(0.1, -0.1), vec2f(0.0, 0.1));
@vertex
fn vertexMain(v: VertexParams) -> FragParams {
	var f: FragParams;
	f.position = vec4f(positions[v.vertexIndex], 0.0, 1.0);
	return f;
}
@fragment
fn fragMain(f: FragParams) -> @location(0) vec4f {
	return customData[0];
}`,
			'custom-data',
			new Float32Array([1, 1, 0, 1])
		);
		assert(dataShader.type === 'custom-data' && dataShader.pipelineIndex === 7, 'Custom shader pipelines must support storage data.');

		q.background('black');
		q.noStroke();
		q.fill('red');
		q.rect(8, 8, 24, 24);
		q.blendMode('lighter');
		q.fill(1, 0, 0, 0.5);
		q.rect(-56, 40, 20, 20);
		q.blendMode('source-over');
		assert(q.strokeWeight() === 1, 'strokeWeight must report its current value.');
		q.pushStyles();
		q.strokeWeight(9);
		q.popStyles();
		assert(q.strokeWeight() === 1, 'pushStyles and popStyles must restore drawing styles.');
		const flippedY = q._flippedY;
		q.flipY();
		assert(q._flippedY !== flippedY, 'flipY must toggle the y-axis.');
		q.flipY();
		assert(q._flippedY === flippedY, 'flipY must restore the y-axis when toggled twice.');
		q.pushMatrix();
		q.translate(2, 3);
		q.rotate(0.1);
		q.rotateZ(0.1);
		q.scale(1.1, 0.9, 1);
		q.shearX(0.05);
		q.shearY(0.05);
		q.popMatrix();
		q.applyMatrix(1, 0, 0, 1, 0, 0);
		q.resetMatrix();
		q.push();
		q.translate(1, 1);
		q.fill('white');
		q.pop();

		assert(q._drawStack.length > 0, 'Drawing and blend calls must populate the command stack.');
		await q.redraw();
		const blendFrame = await readCanvasPixels(q.canvas);
		visualFrames.push({ label: 'Blend mode: source-over and lighter', blob: blendFrame.blob });
		const blended = getPixel(blendFrame.pixels, 256, 82, 178);
		assert(blended[0] > 100 && blended[1] < 25 && blended[2] < 25, `lighter blend mode should composite red; got ${blended}.`);
		q.background('black');
		q.fill('red');
		q.rect(-112, -112, 24, 24);

		const shapeShader = q.createShapesShader(`
@fragment
fn fragMain(f: FragParams) -> @location(0) vec4f {
	return vec4f(0.0, 1.0, 0.0, 1.0);
}`);
		assert(shapeShader.type === 'shapes', 'Custom shape shader creation must succeed.');

		const frameShader = q.createFrameShader(`
@fragment
fn fragMain(f: FragParams) -> @location(0) vec4f {
	return textureSample(tex, samp, f.texCoord);
}`);
		const imageShader = q.createImageShader(`
@fragment
fn fragMain(f: FragParams) -> @location(0) vec4f {
	return textureSample(tex, samp, f.texCoord);
}`);
		const videoShader = q.createVideoShader(`
@fragment
fn fragMain(f: FragParams) -> @location(0) vec4f {
	return textureSampleBaseClampToEdge(tex, samp, f.texCoord);
}`);
		const textShader = q.createTextShader(`
@fragment
fn fragMain(f: FragParams) -> @location(0) vec4f {
	return f.fillColor;
}`);
		assert(
			frameShader.type === 'frame' &&
				imageShader.type === 'image' &&
				videoShader.type === 'video' &&
				textShader.type === 'text',
			'Frame, image, video, and text shader pipelines must compile.'
		);

		q.colorMode(q.HSL);
		const hslColor = q.color(120, 100, 50);
		assert(hslColor._isColor && hslColor.h === 120, 'HSL colors must be created in WebGPU color mode.');
		q.fill(hslColor);
		q.rect(-56, -24, 16, 16);
		q.colorMode(q.RGB, 255);
		const rgbColor = q.color(255, 0, 0);
		assert(rgbColor.r === 255, 'RGB color ranges must be configurable.');
		q.colorMode(q.RGB, 1);

		q.shader(shapeShader);
		q.beginShape();
		q.vertex(40, 8);
		q.vertex(64, 8);
		q.vertex(52, 32);
		q.endShape(true);
		q.resetShader();

		q.stroke('white');
		q.strokeWeight(3);
		q.noFill();
		q.beginShape();
		q.vertex(-56, -48);
		q.vertex(-32, -48);
		q.vertex(-44, -28);
		q.endShape(true);

		q.fill('orange');
		q.ellipse(20, 52, 16, 12);
		q.circle(44, 52, 12);
		q.arc(64, 52, 18, 18, 0, Math.PI);
		q.rectMode('center');
		q.square(88, 52, 16, 3);
		q.rectMode('radius');
		q.rect(-48, -24, 3, 3);
		q.rectMode('corners');
		q.rect(-40, -20, -24, -8);
		q.rectMode('corner');
		q.ellipseMode('radius');
		q.ellipse(-20, -20, 4, 3);
		q.ellipseMode('corner');
		q.ellipse(-8, -8, 12, 12);
		q.ellipseMode('center');

		q.stroke('white');
		q.strokeWeight(3);
		q.strokeCap('square');
		q.strokeJoin('round');
		q.noFill();
		q.line(8, 72, 32, 72);
		q.point(38, 72);
		q.capsule(44, 72, 60, 72, 3);
		q.beginShape();
		q.vertex(8, 88);
		q.vertex(32, 88);
		q.vertex(20, 108);
		q.endShape(true);
		q.triangle(40, 88, 64, 88, 52, 108);
		q.quad(72, 88, 96, 88, 96, 108, 72, 108);
		q.bezier(8, 116, 20, 108, 28, 124, 40, 116);
		q.curve(44, 116, 52, 108, 60, 124, 68, 116);
		q.curveDetail(8);
		q.bezierDetail(8);
		q.beginShape();
		q.vertex(-56, 0);
		q.bezierVertex(-48, -8, -40, 8, -32, 0);
		q.quadraticVertex(-24, -8, -16, 0);
		q.endShape();
		q.beginShape();
		q.curveVertex(-56, 16);
		q.curveVertex(-48, 8);
		q.curveVertex(-40, 24);
		q.curveVertex(-32, 16);
		q.endShape();
		q.plane(76, 112, 16, 8);
		q.noStroke();

		q.push();
		q.translate(104, 96);
		q.rotate(Math.PI / 8);
		q.scale(1.2);
		q.fill('yellow');
		q.rect(-6, -6, 12, 12);
		q.pop();
		q.opacity(1);

		const gfx = q.createGraphics(8, 8);
		gfx.noLoop();
		gfx.background('blue');

		const gpuGfx = q.createGraphics(8, 8, 'webgpu');
		gpuGfx.background('magenta');
		assert(gpuGfx._webgpu && !gpuGfx._webgpuFallback, 'WebGPU graphics buffers must use the WebGPU renderer.');

		const image = q.createImage(8, 8);
		image.ctx.fillStyle = 'cyan';
		image.ctx.fillRect(0, 0, 8, 8);
		image.modified = true;
		assert(image.width === 8 && image.height === 8, 'createImage must return a correctly sized drawable.');

		const whiteImage = q.createImage(8, 8);
		whiteImage.ctx.fillStyle = 'white';
		whiteImage.ctx.fillRect(0, 0, 8, 8);
		whiteImage.modified = true;

		const loadedImage = await q.loadImage('/q5js_icon.png');
		assert(loadedImage.width > 0 && loadedImage.height > 0, 'loadImage must load and upload a local image.');
		assert(loadedImage._texture && Number.isInteger(loadedImage._texture.index), 'Loaded images must receive a WebGPU texture.');

		q.shader(imageShader);
		q.imageMode('corner');
		q.image(gfx, 20, -56, 24, 24);
		q.image(gpuGfx, -24, -56, 16, 16);
		q.image(image, -44, -56, 8, 8);
		q.imageMode('center');
		q.image(loadedImage, 32, -16, 16, 16);
		q.imageMode('corner');
		q.resetImageShader();
		q.tint('red');
		q.image(whiteImage, 40, 40, 16, 16);
		q.noTint();
		q.opacity(1);
		q.smooth();
		q.noSmooth();
		q.smooth();

		let videoReady = false;
		let videoPixelExpected;
		video = document.createElement('video');
		video.muted = video.playsInline = true;
		try {
			await new Promise((resolve, reject) => {
				let timeout;
				const cleanup = () => {
					clearTimeout(timeout);
					video.removeEventListener('loadeddata', onLoadedData);
					video.removeEventListener('error', onError);
				};
				const onLoadedData = () => {
					cleanup();
					resolve();
				};
				const onError = () => {
					cleanup();
					reject(video.error || new Error('Video failed to load.'));
				};
				video.addEventListener('loadeddata', onLoadedData, { once: true });
				video.addEventListener('error', onError, { once: true });
				timeout = setTimeout(() => {
					cleanup();
					reject(new Error('Timed out waiting for video data.'));
				}, 10000);
				video.src = '/assets/apollo4.mp4';
				video.load();
			});
			await video.play();
			await new Promise((resolve) => setTimeout(resolve, 150));
			if (video.currentTime > 0) {
				const videoCanvas = document.createElement('canvas');
				videoCanvas.width = video.videoWidth;
				videoCanvas.height = video.videoHeight;
				const videoContext = videoCanvas.getContext('2d');
				videoContext.drawImage(video, 0, 0);
				videoPixelExpected = Array.from(
					videoContext.getImageData(video.videoWidth >> 2, video.videoHeight >> 1, 1, 1).data
				);
				videoReady = true;
			}
			video.pause();
		} catch (error) {
			console.warn('Skipping video texture checks:', error);
		}
		if (!videoReady) skipped.push('video source unavailable or cannot be played');

		await q.loadFont('/fonts/monospace-msdf.json');
		assert(q._font, 'The built-in MSDF font must load.');
		q.textSize(12);
		const textSize = q.textSize();
		q.textSize(undefined);
		assert(q.textSize() === textSize, 'textSize() must safely return the current size.');
		assert(q.textWidth('q5 WebGPU') > 0, 'Text width must be measurable.');
		assert(q.textAscent('q5') > 0 && q.textDescent('q5') >= 0, 'Text metrics must be available.');
		q.textAlign('left', 'top');
		q.textLeading(14);
		q.textWeight('bold');
		q.fill('white');
		q.shader(textShader);
		q.text('q5', 40, -32);
		q.resetTextShader();
		const textImage = q.createTextImage('Canvas2D text', 48, 24);
		assert(textImage.width > 0 && textImage.height > 0, 'createTextImage must rasterize text into an image.');
		q.textImage(textImage, -56, 20);
		const textPoints = q.textToPoints('q', 0, 0, 0.5, 1);
		assert(Array.isArray(textPoints) && textPoints.length > 0, 'textToPoints must return sampled glyph points.');
		q.resetShaders();

		if (videoReady) {
			q.shader(videoShader);
			q.image(video, 4, 40, 16, 16);
			q.resetVideoShader();
		}
		q._drawStack.push(dataShader.pipelineIndex, 3);
		assert(q._drawStack.length > 0, 'Drawing calls must populate the WebGPU command stack.');
		q.shader(frameShader);
		await q.redraw();
		q.resetFrameShader();
		video?.pause();
		const renderedFrame = await readCanvasPixels(q.canvas);
		visualFrames.push({ label: 'Shapes, images, text, video, and custom shaders', blob: renderedFrame.blob });
		const renderValidationError = await device.popErrorScope();
		errorScopeActive = false;
		assert(!renderValidationError, `WebGPU render validation error: ${renderValidationError?.message}`);
		device.pushErrorScope('validation');
		errorScopeActive = true;
		const red = getPixel(renderedFrame.pixels, 256, 20, 20);
		const green = getPixel(renderedFrame.pixels, 256, 176, 144);
		const blue = getPixel(renderedFrame.pixels, 256, 160, 84);
		const closingStroke = getPixel(renderedFrame.pixels, 256, 78, 90);
		const cyan = getPixel(renderedFrame.pixels, 256, 88, 76);
		const magenta = getPixel(renderedFrame.pixels, 256, 112, 80);
		const hslGreen = getPixel(renderedFrame.pixels, 256, 80, 112);
		const tinted = getPixel(renderedFrame.pixels, 256, 176, 176);
		const videoPixel = getPixel(renderedFrame.pixels, 256, 140, 176);
		const customDataPixel = getPixel(renderedFrame.pixels, 256, 128, 128);
		assert(
			red[0] > 230 && red[1] < 25 && red[2] < 25,
			`Filled rectangle should render red; got ${red}; shader ${green}; image ${blue}.`
		);
		assert(green[1] > 230 && green[0] < 25 && green[2] < 25, `Custom shader should render green; got ${green}.`);
		assert(blue[2] > 230 && blue[0] < 25 && blue[1] < 25, `Graphics image should render blue; got ${blue}.`);
		assert(closingStroke[0] > 220 && closingStroke[1] > 220 && closingStroke[2] > 220, `Closed shape stroke should render; got ${closingStroke}.`);
		assert(cyan[1] > 220 && cyan[2] > 220 && cyan[0] < 25, `createImage texture should render cyan; got ${cyan}.`);
		assert(magenta[0] > 220 && magenta[2] > 220 && magenta[1] < 25, `WebGPU graphics image should render magenta; got ${magenta}.`);
		assert(hslGreen[1] > 220 && hslGreen[0] < 25 && hslGreen[2] < 25, `HSL fill should render green; got ${hslGreen}.`);
		assert(tinted[0] > 220 && tinted[1] < 25 && tinted[2] < 25, `Tint should recolor a white image red; got ${tinted}.`);
		if (videoReady) {
			assert(
				videoPixel.slice(0, 3).every((channel, i) => Math.abs(channel - videoPixelExpected[i]) < 40),
				`Video texture should match its source frame; got ${videoPixel}, expected ${videoPixelExpected}.`
			);
		}
		assert(customDataPixel[0] > 220 && customDataPixel[1] > 220 && customDataPixel[2] < 25, `Custom storage-data shader should render yellow; got ${customDataPixel}.`);

		q._drawStack.push(dataShader.pipelineIndex, 3);
		await q.redraw();
		const repeatedDataFrame = await readCanvasPixels(q.canvas);
		const repeatedDataPixel = getPixel(repeatedDataFrame.pixels, 256, 128, 128);
		assert(repeatedDataPixel[0] > 220 && repeatedDataPixel[1] > 220 && repeatedDataPixel[2] < 25, `Custom shader data buffers must remain valid across frames; got ${repeatedDataPixel}.`);

		q.clear();
		q.background(gfx);
		await q.redraw();
		const backgroundFrame = await readCanvasPixels(q.canvas);
		visualFrames.push({ label: 'clear() and background(image)', blob: backgroundFrame.blob });
		const backgroundPixel = getPixel(backgroundFrame.pixels, 256, 128, 128);
		assert(backgroundPixel[2] > 220 && backgroundPixel[0] < 25, `background(image) and clear should render blue; got ${backgroundPixel}.`);

		q.resizeCanvas(96, 64);
		assert(q.width === 96 && q.height === 64, 'resizeCanvas must resize the WebGPU canvas.');
		assert(q.canvas.width === 96 && q.canvas.height === 64, 'The backing WebGPU canvas must resize.');
		q.pixelDensity(2);
		assert(q.pixelDensity() === 2, 'pixelDensity must update the WebGPU pixel density.');
		assert(q.canvas.width === 192 && q.canvas.height === 128, 'pixelDensity must resize the backing WebGPU canvas.');
		q.pixelDensity(1);
		assert(typeof q.createImage === 'function' && typeof q.loadImage === 'function', 'Image APIs must be available.');

		const validationError = await device.popErrorScope();
		errorScopeActive = false;
		assert(!validationError, `WebGPU validation error: ${validationError?.message}`);
		results.textContent = `PASS: ${checks} checks on WebGPU (${navigator.gpu.getPreferredCanvasFormat()})${skipped.length ? `; skipped: ${skipped.join(', ')}` : ''}.`;
		showResults();
		passed = true;
	} catch (error) {
		results.textContent = `FAIL after ${checks} checks: ${error.stack || error}`;
		showResults();
		console.error(error);
	} finally {
		if (errorScopeActive) await device.popErrorScope();
		video?.pause();
		if (passed) q?.remove();
	}
}

runWebGPUTests();
