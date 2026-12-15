const MEDIAPIPE_BUNDLE_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/vision_bundle.mjs';
const MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm';
const BLAZEFACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

export class WebFaceTracker {
  constructor(controller, { onStateChange, onError } = {}) {
    this.controller = controller;
    this.onStateChange = onStateChange;
    this.onError = onError;

    this.active = false;
    this.starting = false;
    this.stream = null;
    this.video = null;
    this.detector = null;
    this.nativeDetector = null;
    this.rafId = 0;
    this.lastDetectMs = 0;
    this.lastVideoTime = -1;
    this.lastTimestampSent = 0;

    this._onVisibilityChange = () => {
      if (document.hidden && this.active) {
        this.stop();
      }
    };
    this._onPageHide = () => {
      if (this.active) {
        this.stop();
      }
    };
  }

  static isSupported() {
    return Boolean(
      typeof navigator !== 'undefined' &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === 'function'
    );
  }

  async start() {
    if (this.active || this.starting) return true;
    if (!WebFaceTracker.isSupported()) {
      this.onError?.('Camera access requires HTTPS or a supported browser. Using pointer tracking.');
      return false;
    }

    this.starting = true;
    this.onStateChange?.('starting');

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });

      const video = document.createElement('video');
      video.playsInline = true;
      video.muted = true;
      video.autoplay = true;
      video.srcObject = this.stream;
      video.setAttribute('aria-hidden', 'true');
      video.style.cssText =
        'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';
      document.body.appendChild(video);
      this.video = video;

      await video.play();
      if (video.readyState < 2) {
        await new Promise((resolve) => {
          const onReady = () => {
            video.removeEventListener('loadeddata', onReady);
            resolve();
          };
          video.addEventListener('loadeddata', onReady, { once: true });
          setTimeout(resolve, 1500);
        });
      }

      if (!this.detector && !this.nativeDetector) {
        await this._initDetector();
      }

      if (!this.starting) {
        // stop() was called while awaiting permissions or model load
        this._cleanupMedia();
        return false;
      }

      this.active = true;
      this.starting = false;
      this.lastVideoTime = -1;
      this.lastDetectMs = 0;
      this.lastTimestampSent = 0;

      document.addEventListener('visibilitychange', this._onVisibilityChange);
      window.addEventListener('pagehide', this._onPageHide);

      this.onStateChange?.('active');
      this._scheduleLoop();
      return true;
    } catch (err) {
      this.starting = false;
      this.active = false;
      this._cleanupMedia();
      const message =
        err?.name === 'NotAllowedError'
          ? 'Camera permission declined — move pointer or drag to look.'
          : err?.name === 'NotFoundError'
            ? 'No front camera found — move pointer or drag to look.'
            : 'Camera face tracking unavailable — using pointer tracking.';
      this.onStateChange?.('inactive');
      this.onError?.(message);
      return false;
    }
  }

  async _initDetector() {
    try {
      const vision = await import(MEDIAPIPE_BUNDLE_URL);
      const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
      this.detector = await vision.FaceDetector.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: BLAZEFACE_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.5,
      });
      return;
    } catch {
      this.detector = null;
    }

    if (typeof window !== 'undefined' && typeof window.FaceDetector === 'function') {
      this.nativeDetector = new window.FaceDetector({
        fastMode: true,
        maxDetectedFaces: 2,
      });
      return;
    }

    throw new Error('NO_FACE_DETECTOR_AVAILABLE');
  }

  _scheduleLoop() {
    if (!this.active) return;

    const step = async (nowMs) => {
      if (!this.active || !this.video) return;
      this.rafId = requestAnimationFrame(step);

      if (
        this.video.readyState < 2 ||
        this.video.videoWidth === 0 ||
        this.video.videoHeight === 0 ||
        nowMs - this.lastDetectMs < 33 ||
        this.video.currentTime === this.lastVideoTime
      ) {
        return;
      }

      this.lastDetectMs = nowMs;
      this.lastVideoTime = this.video.currentTime;
      const vw = this.video.videoWidth;
      const vh = this.video.videoHeight;

      try {
        if (this.detector) {
          const ts = Math.max(this.lastTimestampSent + 1, Math.round(performance.now()));
          this.lastTimestampSent = ts;
          const result = this.detector.detectForVideo(this.video, ts);
          this._handleDetections(result?.detections || [], vw, vh, true);
        } else if (this.nativeDetector) {
          const faces = await this.nativeDetector.detect(this.video);
          this._handleDetections(faces || [], vw, vh, false);
        }
      } catch {
        // Ignore transient frame decode hiccups
      }
    };

    this.rafId = requestAnimationFrame(step);
  }

  _handleDetections(detections, vw, vh, isMediaPipe) {
    if (!this.active) return;
    if (!detections.length) {
      this.controller.updateFaceTarget(false, 0, 0);
      return;
    }

    let primary = null;
    let maxArea = -1;
    for (const det of detections) {
      const box = det.boundingBox;
      if (!box) continue;
      const area = box.width * box.height;
      if (area > maxArea) {
        maxArea = area;
        primary = box;
      }
    }

    if (!primary) {
      this.controller.updateFaceTarget(false, 0, 0);
      return;
    }

    const originX = isMediaPipe ? primary.originX : primary.x;
    const originY = isMediaPipe ? primary.originY : primary.y;
    const cx = originX + primary.width * 0.5;
    const cy = originY + primary.height * 0.36;

    const normX = (0.5 - cx / vw) * 2.35;
    const normY = (0.5 - cy / vh) * 2.35;
    const proximity = primary.width / vw / 0.30;

    this.controller.updateFaceTarget(true, normX, normY, proximity);
  }

  stop() {
    this.starting = false;
    const wasActive = this.active;
    this.active = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    window.removeEventListener('pagehide', this._onPageHide);
    this._cleanupMedia();
    this.controller.updateFaceTarget(false, 0, 0);
    if (wasActive) {
      this.onStateChange?.('inactive');
    }
  }

  _cleanupMedia() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      this.video.remove();
      this.video = null;
    }
  }

  dispose() {
    this.stop();
    try {
      this.detector?.close();
    } catch {
      // ignore
    }
    this.detector = null;
    this.nativeDetector = null;
  }
}
