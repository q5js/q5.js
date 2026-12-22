window.Q5GpuTimestampAddon = {
	async initialize() {
		if (!navigator.gpu) throw new Error('WebGPU is unavailable.');
		if (Q5.device) throw new Error('Initialize the timestamp addon before Q5 creates its WebGPU device.');

		const gpu = navigator.gpu;
		const adapter = await gpu.requestAdapter();
		if (!adapter) throw new Error('No WebGPU adapter is available.');
		if (!adapter.features.has('timestamp-query')) {
			throw new Error('This WebGPU adapter does not support the timestamp-query feature.');
		}

		const gpuRequestAdapterDescriptor = Object.getOwnPropertyDescriptor(gpu, 'requestAdapter');
		const adapterRequestDeviceDescriptor = Object.getOwnPropertyDescriptor(adapter, 'requestDevice');
		const requestAdapter = gpu.requestAdapter.bind(gpu);
		const requestDevice = adapter.requestDevice.bind(adapter);
		const restoreProperty = (object, name, descriptor) => {
			if (descriptor) Object.defineProperty(object, name, descriptor);
			else delete object[name];
		};

		try {
			Object.defineProperty(gpu, 'requestAdapter', {
				configurable: true,
				writable: true,
				value: async () => adapter
			});
			Object.defineProperty(adapter, 'requestDevice', {
				configurable: true,
				writable: true,
				value: async (descriptor = {}) => {
					const requiredFeatures = new Set(descriptor.requiredFeatures || []);
					requiredFeatures.add('timestamp-query');
					const device = await requestDevice({
						...descriptor,
						requiredFeatures: [...requiredFeatures]
					});
					this.attach(device);
					return device;
				}
			});

			if (!(await Q5.initWebGPU())) throw new Error('Q5 could not initialize its WebGPU device.');
		} finally {
			restoreProperty(gpu, 'requestAdapter', gpuRequestAdapterDescriptor);
			restoreProperty(adapter, 'requestDevice', adapterRequestDeviceDescriptor);
		}

		if (!this.device) throw new Error('Q5 initialized without timestamp-query support.');
	},

	attach(device) {
		this.device = device;
		this.queryCapacity = 64;
		this.commandRecords = new WeakMap();
		this.restoreMethods = [];

		const replaceMethod = (object, name, replacement) => {
			const descriptor = Object.getOwnPropertyDescriptor(object, name);
			Object.defineProperty(object, name, {
				configurable: true,
				writable: true,
				value: replacement
			});
			this.restoreMethods.push(() => {
				if (descriptor) Object.defineProperty(object, name, descriptor);
				else delete object[name];
			});
		};
		const replaceEncoderMethod = (encoder, name, replacement) => {
			Object.defineProperty(encoder, name, {
				configurable: true,
				writable: true,
				value: replacement
			});
		};

		const createCommandEncoder = device.createCommandEncoder.bind(device);
		replaceMethod(device, 'createCommandEncoder', (...args) => {
			const encoder = createCommandEncoder(...args);
			const frame = this.activeFrame;
			const pairs = [];
			const beginRenderPass = encoder.beginRenderPass.bind(encoder);
			const finish = encoder.finish.bind(encoder);

			replaceEncoderMethod(encoder, 'beginRenderPass', (descriptor) => {
				if (!frame) return beginRenderPass(descriptor);
				if (descriptor.timestampWrites) throw new Error('Render pass already has timestamp writes.');
				if (frame.nextQuery + 2 > this.queryCapacity) {
					throw new Error('Too many render passes in one measured frame.');
				}
				const beginningOfPassWriteIndex = frame.nextQuery;
				const endOfPassWriteIndex = frame.nextQuery + 1;
				frame.nextQuery += 2;
				pairs.push([beginningOfPassWriteIndex, endOfPassWriteIndex]);
				return beginRenderPass({
					...descriptor,
					timestampWrites: {
						querySet: frame.querySet,
						beginningOfPassWriteIndex,
						endOfPassWriteIndex
					}
				});
			});

			replaceEncoderMethod(encoder, 'finish', (...finishArgs) => {
				if (frame && pairs.length) {
					const byteLength = pairs.length * 16;
					const resolveStride = 256;
					const resolveBuffer = device.createBuffer({
						size: pairs.length * resolveStride,
						usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC
					});
					const readBuffer = device.createBuffer({
						size: byteLength,
						usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
					});
					for (let i = 0; i < pairs.length; i++) {
						const resolveOffset = i * resolveStride;
						frameEncoderResolve(encoder, frame.querySet, pairs[i], resolveBuffer, resolveOffset);
						encoder.copyBufferToBuffer(resolveBuffer, resolveOffset, readBuffer, i * 16, 16);
					}
					const commandBuffer = finish(...finishArgs);
					this.commandRecords.set(commandBuffer, { frame, pairs, resolveBuffer, readBuffer });
					return commandBuffer;
				}
				return finish(...finishArgs);
			});
			return encoder;
		});

		const queue = device.queue;
		const submit = queue.submit.bind(queue);
		replaceMethod(queue, 'submit', (commandBuffers) => {
			const result = submit(commandBuffers);
			for (const commandBuffer of commandBuffers) {
				const record = this.commandRecords.get(commandBuffer);
				if (record) record.frame.records.push(record);
			}
			return result;
		});
	},

	beginFrame() {
		if (!this.device) throw new Error('Initialize the timestamp addon first.');
		if (this.activeFrame) throw new Error('A timestamp frame is already active.');
		this.activeFrame = {
			querySet: this.device.createQuerySet({ type: 'timestamp', count: this.queryCapacity }),
			nextQuery: 0,
			records: []
		};
	},

	async endFrame() {
		const frame = this.activeFrame;
		if (!frame) throw new Error('No timestamp frame is active.');
		this.activeFrame = null;
		try {
			await this.device.queue.onSubmittedWorkDone();
			if (!frame.records.length) throw new Error('No timestamped render passes were submitted.');

			let totalNanoseconds = 0n;
			for (const record of frame.records) {
				await record.readBuffer.mapAsync(GPUMapMode.READ);
				const timestamps = new BigUint64Array(record.readBuffer.getMappedRange());
				for (let i = 0; i < record.pairs.length; i++) {
					totalNanoseconds += timestamps[i * 2 + 1] - timestamps[i * 2];
				}
				record.readBuffer.unmap();
			}
			return Number(totalNanoseconds) / 1e6;
		} finally {
			frame.querySet.destroy();
			for (const record of frame.records) {
				record.resolveBuffer.destroy();
				record.readBuffer.destroy();
			}
		}
	},

	cancelFrame() {
		if (!this.activeFrame) return;
		this.activeFrame.querySet.destroy();
		this.activeFrame = null;
	},

	destroy() {
		this.cancelFrame();
		for (const restore of this.restoreMethods || []) restore();
		this.restoreMethods = [];
		this.device = null;
	}
};

function frameEncoderResolve(encoder, querySet, pair, resolveBuffer, destinationOffset) {
	encoder.resolveQuerySet(querySet, pair[0], 2, resolveBuffer, destinationOffset);
}
