import { readBarcodesFromImageData } from 'https://cdn.jsdelivr.net/npm/zxing-wasm@2.1.0/dist/es/reader/index.js';

const DEFAULT_READER_OPTIONS = {
  tryHarder: true,
  formats: ['EAN-13', 'EAN-8', 'UPC-A', 'UPC-E'],
  maxNumberOfSymbols: 1
};

export class BarcodeScanner {
  constructor({ videoEl, onDetected, onStateChange, onError, readerOptions = DEFAULT_READER_OPTIONS }) {
    this.videoEl = videoEl;
    this.onDetected = onDetected;
    this.onStateChange = onStateChange;
    this.onError = onError;
    this.readerOptions = readerOptions;

    this.stream = null;
    this.scanTimer = null;
    this.torchOn = false;

    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  get isActive() {
    return Boolean(this.stream);
  }

  async toggle() {
    if (this.isActive) {
      this.stop();
    } else {
      await this.start();
    }
  }

  async start() {
    this.stop();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          advanced: [{ focusMode: 'continuous' }]
        }
      });

      this.videoEl.srcObject = this.stream;
      await this.videoEl.play();

      const caps = this.stream.getVideoTracks()[0]?.getCapabilities?.() || {};
      this.onStateChange?.({ active: true, torchSupported: Boolean(caps.torch), torchOn: false });
      this.#loop();
    } catch (err) {
      this.onError?.(`Camera error: ${err.message || err.name}`);
    }
  }

  stop() {
    clearTimeout(this.scanTimer);
    this.scanTimer = null;
    this.torchOn = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.videoEl) this.videoEl.srcObject = null;
    this.onStateChange?.({ active: false, torchSupported: false, torchOn: false });
  }

  async toggleTorch() {
    const track = this.stream?.getVideoTracks()[0];
    if (!track) return false;
    try {
      this.torchOn = !this.torchOn;
      await track.applyConstraints({ advanced: [{ torch: this.torchOn }] });
      this.onStateChange?.({ active: this.isActive, torchSupported: true, torchOn: this.torchOn });
      return this.torchOn;
    } catch {
      this.torchOn = false;
      this.onError?.('Torch unavailable on this camera.');
      return false;
    }
  }

  async decodeFile(file) {
    if (!file) return null;
    const bitmap = await createImageBitmap(file);
    this.canvas.width = bitmap.width;
    this.canvas.height = bitmap.height;
    this.ctx.drawImage(bitmap, 0, 0);

    const imageData = this.ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const [hit] = await readBarcodesFromImageData(imageData, this.readerOptions);
    if (!hit?.text) return null;

    return { code: hit.text.trim(), format: hit.format };
  }

  #loop() {
    const tick = async () => {
      if (!this.isActive) return;

      const { videoWidth: vw, videoHeight: vh, readyState, HAVE_ENOUGH_DATA } = this.videoEl;
      if (readyState >= HAVE_ENOUGH_DATA && vw > 0) {
        const sx = Math.floor(vw * 0.12);
        const sy = Math.floor(vh * 0.30);
        const sw = Math.floor(vw * 0.76);
        const sh = Math.floor(vh * 0.40);

        if (this.canvas.width !== sw || this.canvas.height !== sh) {
          this.canvas.width = sw;
          this.canvas.height = sh;
        }

        this.ctx.drawImage(this.videoEl, sx, sy, sw, sh, 0, 0, sw, sh);

        try {
          const imageData = this.ctx.getImageData(0, 0, sw, sh);
          const [hit] = await readBarcodesFromImageData(imageData, this.readerOptions);
          if (hit?.text) {
            const result = { code: hit.text.trim(), format: hit.format };
            this.stop();
            await this.onDetected?.(result);
            return;
          }
        } catch (err) {
          this.onError?.(`Decoder error: ${err.message}`);
        }
      }

      this.scanTimer = setTimeout(tick, 150);
    };
    tick();
  }
}