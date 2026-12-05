if (!window.AudioVisualiser) {

// A setting counts as "set" (and overrides the Settings default) unless it's empty.
function avIsSet(value) {
    return value !== undefined && value !== null && value !== '' &&
        !(typeof value === 'number' && Number.isNaN(value));
}

// Shared defaults from Settings → Audio Visualiser. `Config` is a global const in the
// overlay and window.Config in the editor, so reach it either way.
function avSharedConfig() {
    const cfg = (typeof Config !== 'undefined' && Config) || window.Config || {};
    return cfg.AudioVisualiser || {};
}

class AudioVisualiserMain {
    constructor() {
        this.name = "audiovisualiser";
        this.audioContext = null;
        // One audio source per device label, shared by every instance using that device:
        // { status: 'opening' | 'ready' | 'invalid' | 'error', analyser, dataArray, stream }
        this.sources = new Map();
        this.devices = [];
        this.devicesLoaded = false;
        this.initialized = false;      // true once any device is streaming
        this.error = null;             // 'permission' when audio access isn't available
        this.permissionGranted = false;
        this.permissionRequested = false;

        // Last-resort device from the OBS URL (?microphone=...), used when neither the
        // instance nor Settings names a device
        const urlParams = new URLSearchParams(window.location.search);
        this.urlDevice = decodeURIComponent(urlParams.get('microphone') || '');

        this.initAudio();
    }

    /**
     * Settings → Audio Visualiser values, with this instance's own settings on top.
     * Anything the instance leaves empty falls back to the shared value.
     */
    resolveConfig(settings) {
        const cfg = { ...avSharedConfig() };
        for (const [key, value] of Object.entries(settings || {})) {
            if (avIsSet(value)) cfg[key] = value;
        }
        return cfg;
    }

    resolveDevice(cfg) {
        return cfg.device || this.urlDevice || '';
    }

    async requestPermissions() {
        try {
            this.permissionRequested = true;
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            stream.getTracks().forEach(track => track.stop()); // Stop the temporary stream
            this.permissionGranted = true;
            this.error = null;
            await this.loadDevices();
        } catch (error) {
            console.error("Permission request failed:", error);
            this.permissionGranted = false;
            this.error = "permission";
        }
    }

    async initAudio() {
        try {
            const permissionStatus = await navigator.permissions.query({ name: 'microphone' });

            if (permissionStatus.state === 'granted') {
                this.permissionGranted = true;
            } else if (permissionStatus.state === 'prompt' && !this.permissionRequested) {
                await this.requestPermissions();
                return;
            } else if (permissionStatus.state === 'denied') {
                this.permissionGranted = false;
                this.error = "permission";
                return;
            }

            if (!this.permissionGranted) {
                this.error = "permission";
                return;
            }

            await this.loadDevices();
        } catch (error) {
            console.error("Audio initialization error:", error);
            this.error = "permission";
        }
    }

    async loadDevices() {
        const devices = await navigator.mediaDevices.enumerateDevices();
        this.devices = devices.filter(device => device.kind === 'audioinput');
        this.devicesLoaded = true;
    }

    /**
     * Get (or start opening) the audio source for a device label. Returns the source
     * entry; callers draw only when its status is 'ready'.
     */
    getSource(deviceName) {
        let source = this.sources.get(deviceName);
        if (!source) {
            source = { status: 'opening', analyser: null, dataArray: null, stream: null };
            this.sources.set(deviceName, source);
            this.openSource(deviceName, source);
        }
        return source;
    }

    async openSource(deviceName, source) {
        const selectedDevice = this.devices.find(d => d.label === deviceName);
        if (!selectedDevice) {
            source.status = 'invalid';
            return;
        }

        try {
            if (!this.audioContext) {
                this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
            }
            const analyser = this.audioContext.createAnalyser();
            analyser.fftSize = 1024;

            // Get audio stream with persistent settings
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    deviceId: { exact: selectedDevice.deviceId },
                    autoGainControl: false,
                    echoCancellation: false,
                    noiseSuppression: false,
                    channelCount: 1,
                    sampleRate: 44100
                }
            });

            // Make the track persistent
            stream.getTracks().forEach(track => {
                track.contentHint = 'music';  // Hint that this is for music/audio visualization
                track.applyConstraints({
                    suppressLocalAudioPlayback: true,  // Prevent audio feedback
                    deviceId: { exact: selectedDevice.deviceId },
                    autoGainControl: false,
                    echoCancellation: false,
                    noiseSuppression: false
                });
            });

            const mediaSource = this.audioContext.createMediaStreamSource(stream);
            mediaSource.connect(analyser);

            source.analyser = analyser;
            source.dataArray = new Uint8Array(analyser.frequencyBinCount);
            source.stream = stream;
            source.status = 'ready';
            this.initialized = true;
        } catch (error) {
            console.error(`[AudioVisualiser] Could not open "${deviceName}":`, error);
            source.status = 'error';
        }
    }

    calculateArea(ctx, cfg) {
        const config = cfg || avSharedConfig();
        const configArea = config.area || {};
        const area = { x: 0, y: 0, width: 0, height: 0 };
        const canvasWidth = ctx.canvas.width;
        const canvasHeight = ctx.canvas.height;
        const left = configArea.left ?? null;
        const right = configArea.right ?? null;
        const top = configArea.top ?? null;
        const bottom = configArea.bottom ?? null;

        // Handle horizontal positioning
        if (left !== null && right !== null) {
            area.x = this.parsePosition(left, canvasWidth);
            area.width = canvasWidth - area.x - this.parsePosition(right, canvasWidth);
        } else if (left !== null) {
            area.x = this.parsePosition(left, canvasWidth);
            area.width = canvasWidth - area.x;
        } else if (right !== null) {
            area.width = canvasWidth - this.parsePosition(right, canvasWidth);
        } else {
            area.width = canvasWidth;
        }

        // Handle vertical positioning
        if (top !== null && bottom !== null) {
            area.y = this.parsePosition(top, canvasHeight);
            area.height = canvasHeight - area.y - this.parsePosition(bottom, canvasHeight);
        } else if (configArea.height) {
            area.y = top ? this.parsePosition(top, canvasHeight) : 0;
            area.height = this.parsePosition(configArea.height, canvasHeight);
        } else {
            area.height = canvasHeight;
        }

        return area;
    }

    parsePosition(value, dimension) {
        if (typeof value === 'number') return value;
        if (typeof value !== 'string') return 0;

        if (value.endsWith('px')) {
            return parseInt(value);
        }
        if (value.endsWith('%')) {
            return (parseInt(value) / 100) * dimension;
        }
        return parseInt(value) || 0;
    }

    getColor(value, colors) {
        if (value < 25) return colors.level1 || '#67136f';
        if (value < 50) return colors.level2 || '#5c3886';
        if (value < 75) return colors.level3 || '#885ab4';
        return colors.level4 || '#885ab4';
    }

    createBarGradient(ctx, x, y, width, height, cfg) {
        const isVertical = cfg.direction === 'right-left' || cfg.direction === 'left-right';

        // Gradient runs along the bar's length (bottom-to-top for vertical, left-to-right for horizontal)
        let gradient;
        if (isVertical) {
            gradient = ctx.createLinearGradient(x, y + height, x, y);
        } else {
            gradient = ctx.createLinearGradient(x, y, x + width, y);
        }

        cfg.colors.gradient.stops.forEach(stop => {
            gradient.addColorStop(stop.position, stop.color);
        });

        return gradient;
    }

    drawBars(ctx, sceneArea, cfg, dataArray) {
        const area = sceneArea || this.calculateArea(ctx, cfg);
        const direction = cfg.direction || 'right-left';
        const mirrored = !!cfg.mirrored;
        const colors = cfg.colors || {};
        const isVertical = direction === 'right-left' || direction === 'left-right';
        const barSize = Number(isVertical ? cfg.barWidth : cfg.barHeight) || 5;
        const spacing = Number(cfg.barSpacing ?? 2) || 0;
        const availableSpace = isVertical ? area.width : area.height;
        const maxBars = Math.min(Math.floor(availableSpace / (barSize + spacing)), dataArray.length);
        const maxBarLength = isVertical ? area.height : area.width;
        const halfLength = mirrored ? maxBarLength / 2 : maxBarLength;
        const center = isVertical ? area.y + (area.height / 2) : area.x + (area.width / 2);
        const useGradient = colors.mode === "gradient" && colors.gradient?.stops?.length > 0;
        const drawCfg = { ...cfg, direction, colors };

        // Draw background only for the visualization area
        if (cfg.backgroundColor && cfg.backgroundColor !== 'transparent') {
            ctx.fillStyle = cfg.backgroundColor;
            ctx.fillRect(area.x, area.y, area.width, area.height);
        }

        for (let i = 0; i < maxBars; i++) {
            const value = dataArray[i] / 255 * 100;
            const size = (value / 100) * halfLength;
            const position = i * (barSize + spacing);

            // Calculate bar coordinates based on direction before setting fill
            let barX, barY, barW, barH;

            switch (direction) {
                case 'right-left':
                    barX = area.x + area.width - position - barSize;
                    barY = mirrored ? center - size : area.y + area.height - size;
                    barW = barSize;
                    barH = size;
                    break;
                case 'left-right':
                    barX = area.x + position;
                    barY = mirrored ? center - size : area.y + area.height - size;
                    barW = barSize;
                    barH = size;
                    break;
                case 'top-down':
                    barY = area.y + position;
                    barX = mirrored ? center - size : area.x;
                    barW = size;
                    barH = barSize;
                    break;
                case 'bottom-up':
                    barY = area.y + position;
                    barX = mirrored ? center - size : area.x + area.width - size;
                    barW = size;
                    barH = barSize;
                    break;
            }

            // Set fill style based on mode
            ctx.fillStyle = useGradient
                ? this.createBarGradient(ctx, barX, barY, barW, barH, drawCfg)
                : this.getColor(value, colors);

            // Draw the bar(s)
            ctx.fillRect(barX, barY, barW, barH);

            // Draw mirrored half if applicable
            if (mirrored) {
                if (isVertical) {
                    // Mirror below center
                    const mirrorY = center;
                    if (useGradient) {
                        ctx.fillStyle = this.createBarGradient(ctx, barX, mirrorY, barW, barH, drawCfg);
                    }
                    ctx.fillRect(barX, mirrorY, barW, barH);
                } else {
                    // Mirror to the right of center
                    const mirrorX = center;
                    if (useGradient) {
                        ctx.fillStyle = this.createBarGradient(ctx, mirrorX, barY, barW, barH, drawCfg);
                    }
                    ctx.fillRect(mirrorX, barY, barW, barH);
                }
            }
        }
    }

    /**
     * Draw one instance's bars. Returns why nothing was drawn ('waiting', 'missing',
     * 'invalid') or 'drawn'.
     */
    drawInstance(ctx, area, settings) {
        if (!this.devicesLoaded) return 'waiting';

        const cfg = this.resolveConfig(settings);
        const deviceName = this.resolveDevice(cfg);
        if (!deviceName) return 'missing';

        const source = this.getSource(deviceName);
        if (source.status === 'invalid') return 'invalid';
        if (source.status !== 'ready') return 'waiting';

        source.analyser.getByteFrequencyData(source.dataArray);
        this.drawBars(ctx, area, cfg, source.dataArray);
        return 'drawn';
    }

    drawDeviceList(ctx, width, height, headerText) {
        let y = height / 3;

        ctx.fillStyle = '#FFFFFF';
        ctx.font = '20px Arial';
        ctx.textAlign = 'center';

        ctx.fillText(headerText, width/2, y);
        y += 40;

        // Draw each device option as a clickable area
        this.devices.forEach((device, index) => {
            const text = `${device.label}`;
            const metrics = ctx.measureText(text);

            // Calculate text bounds
            const textHeight = 30;
            const textWidth = metrics.width;
            const textX = width/2 - textWidth/2;
            const textY = y;

            // Store clickable area if not already stored
            if (!this.clickableAreas) {
                this.clickableAreas = [];
            }
            this.clickableAreas[index] = {
                x: textX,
                y: textY - 20,
                width: textWidth,
                height: textHeight,
                deviceLabel: device.label
            };

            // Draw text
            ctx.fillText(text, width/2, y);

            // Draw underline to indicate clickable
            ctx.beginPath();
            ctx.moveTo(textX, textY + 2);
            ctx.lineTo(textX + textWidth, textY + 2);
            ctx.strokeStyle = '#FFFFFF';
            ctx.stroke();

            y += 30;
        });

        // Add click handler if not already added
        if (!this.deviceClickListener) {
            this.deviceClickListener = (e) => {
                const rect = ctx.canvas.getBoundingClientRect();
                const x = e.clientX - rect.left;
                const y = e.clientY - rect.top;

                this.clickableAreas?.forEach(area => {
                    if (x >= area.x && x <= area.x + area.width &&
                        y >= area.y && y <= area.y + area.height) {
                        const url = new URL(window.location.href);
                        url.searchParams.set('microphone', area.deviceLabel);
                        url.searchParams.set('allowaudio', 'true');
                        url.searchParams.set('ENABLE_OBS_WEBSOCKET_DEBUG', '1');
                        window.location.href = url.toString();
                    }
                });
            };
            ctx.canvas.addEventListener('click', this.deviceClickListener);
        }
    }

    draw(ctx, sceneArea, settings) {
        const width = ctx.canvas.width;
        const height = ctx.canvas.height;

        // Clear previous clickable areas
        this.clickableAreas = null;

        if (this.error === "permission") {
            ctx.fillStyle = '#555';
            ctx.fillRect(0, 0, width, height);

            ctx.fillStyle = '#FFFFFF';
            ctx.font = '20px Arial';
            ctx.textAlign = 'center';
            let y = height / 3;

            if (!this.permissionRequested) {
                ctx.fillText("Click anywhere to grant microphone access", width/2, y);

                // Add click listener if not already added
                if (!this.clickListener) {
                    this.clickListener = () => {
                        ctx.canvas.removeEventListener('click', this.clickListener);
                        this.clickListener = null;
                        this.requestPermissions();
                    };
                    ctx.canvas.addEventListener('click', this.clickListener);
                }
            } else {
                ctx.fillText("Microphone access denied. Please enable microphone access in your browser settings.", width/2, y);
            }
            return;
        }

        const result = this.drawInstance(ctx, sceneArea, settings);

        if (result === 'missing') {
            ctx.fillStyle = '#555';
            ctx.fillRect(0, 0, width, height);

            this.drawDeviceList(ctx, width, height,
                "You have audio visualiser enabled. Choose an Audio Device in the editor (Settings → Audio Visualiser), or add one of these to your browser source:");
            return;
        }

        if (result === 'invalid') {
            ctx.fillStyle = '#555';
            ctx.fillRect(0, 0, width, height);

            this.drawDeviceList(ctx, width, height,
                "Invalid audio device. Choose an Audio Device in the editor, or add one of these to your browser source:");
            return;
        }

        // Remove click listener when not needed
        if (result === 'drawn' && this.deviceClickListener) {
            ctx.canvas.removeEventListener('click', this.deviceClickListener);
            this.deviceClickListener = null;
        }
    }

    /**
     * Called by the editor to register preview and simulation hooks.
     */
    editorRegister(register) {
        const self = this;

        register({
            preview: (container, settings, area) => {
                container.innerHTML = '';
                const cfg = self.resolveConfig(settings);
                const colors = cfg.colors || {};
                const direction = cfg.direction || 'right-left';
                const mirrored = cfg.mirrored ?? false;
                const barWidth = cfg.barWidth || 5;
                const barSpacing = cfg.barSpacing ?? 2;

                container.style.cssText = `display: flex; align-items: ${mirrored ? 'center' : 'flex-end'}; gap: ${barSpacing}px; padding: 0; pointer-events: none; overflow: hidden;`;

                if (direction === 'right-left') {
                    container.style.flexDirection = 'row-reverse';
                    container.style.justifyContent = 'flex-start';
                } else {
                    container.style.flexDirection = 'row';
                    container.style.justifyContent = 'flex-start';
                }

                const barCount = 120;
                for (let i = 0; i < barCount; i++) {
                    const noise = Math.sin(i * 0.3) * 30 + Math.sin(i * 0.7) * 20 + Math.sin(i * 1.5) * 10;
                    const height = Math.max(5, Math.min(95, 40 + noise + (Math.random() * 15 - 7)));

                    const getBarColor = (h) => {
                        if (colors.mode === 'gradient' && colors.gradient?.stops?.length) {
                            const stops = colors.gradient.stops;
                            const gradientCSS = stops.map(s => `${s.color} ${s.position * 100}%`).join(', ');
                            return `linear-gradient(to top, ${gradientCSS})`;
                        }
                        const level = h < 35 ? 'level1' : h < 50 ? 'level2' : h < 70 ? 'level3' : 'level4';
                        return colors[level] || '#885ab4';
                    };

                    if (mirrored) {
                        const wrapper = document.createElement('div');
                        wrapper.style.cssText = `display: flex; flex-direction: column; justify-content: center; width: ${barWidth}px; min-width: ${barWidth}px; height: 100%; flex-shrink: 0;`;
                        const topBar = document.createElement('div');
                        topBar.style.cssText = `width: ${barWidth}px; height: ${height / 2}%; border-radius: 1px;`;
                        topBar.style.background = getBarColor(height);
                        const bottomBar = document.createElement('div');
                        bottomBar.style.cssText = `width: ${barWidth}px; height: ${height / 2}%; border-radius: 1px;`;
                        bottomBar.style.background = getBarColor(height);
                        wrapper.appendChild(topBar);
                        wrapper.appendChild(bottomBar);
                        container.appendChild(wrapper);
                    } else {
                        const bar = document.createElement('div');
                        bar.style.cssText = `width: ${barWidth}px; min-width: ${barWidth}px; height: ${height}%; border-radius: 1px; flex-shrink: 0;`;
                        bar.style.background = getBarColor(height);
                        container.appendChild(bar);
                    }
                }
            },
            simulate: {
                start: (canvas, settings, area) => {
                    // Audio init happens in constructor — nothing extra needed
                },
                draw: (ctx, settings, area, dt) => {
                    // In the editor, just draw bars when the device is streaming; the
                    // full-canvas device prompts are for the overlay only
                    self.drawInstance(ctx, area, settings);
                },
                stop: () => {
                    // Don't close audio context here — keep it for re-start
                }
            },
            dispose: () => {
                for (const source of self.sources.values()) {
                    if (source.stream) source.stream.getTracks().forEach(t => t.stop());
                }
                self.sources.clear();
                if (self.audioContext) {
                    self.audioContext.close();
                    self.audioContext = null;
                }
            }
        });
    }

}

// ─── Export ──────────────────────────────────────────────────────────────────

window.AudioVisualiser = {
    _main: AudioVisualiserMain,
    _simulator: AudioVisualiserMain  // Same class — simulator needs real audio pipeline
};

if (document.getElementById('canvas')) {
    const system = new AudioVisualiserMain();
    window.Modules.push({
        name: "AudioVisualiser",
        draw: (ctx, settings, area) => {
            system.draw(ctx, area, settings);
        }
    });
}

} // end if (!window.AudioVisualiser)
