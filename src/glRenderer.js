function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = async () => {
      try {
        if (typeof img.decode === 'function') {
          await img.decode();
        }
      } catch {
        // Fallback: onload image is already usable if decode rejects on some browsers
      }
      resolve(img);
    };
    img.onerror = () => reject(new Error(`Failed to load texture: ${src}`));
    img.src = src;
  });
}

async function loadShaderSource(url, inlineKey) {
  const inline = window.__EYES_INLINE_ASSETS__?.[inlineKey];
  if (typeof inline === 'string' && inline.length > 0) {
    return inline;
  }
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to fetch shader ${url}: HTTP ${resp.status}`);
  }
  return resp.text();
}

function getTextureSrc(url, inlineKey) {
  const inline = window.__EYES_INLINE_ASSETS__?.[inlineKey];
  return typeof inline === 'string' && inline.length > 0 ? inline : url;
}

export class EyeWebGLRenderer {
  constructor(canvas, controller, { onContextError } = {}) {
    this.canvas = canvas;
    this.controller = controller;
    this.onContextError = onContextError;

    this.gl = null;
    this.program = null;
    this.vao = null;
    this.vbo = null;
    this.textures = [];
    this.uniforms = null;

    this.vertSrc = null;
    this.fragSrc = null;
    this.images = null;

    this.width = 1;
    this.height = 1;
    this.rafId = 0;
    this.lastFrameMs = 0;
    this.disposed = false;
    this.resizeObserver = null;
    this._lastPausedSignature = null;

    this._onContextLost = (e) => {
      e.preventDefault();
      this._stopLoop();
    };

    this._onContextRestored = () => {
      if (this.disposed) return;
      try {
        this._initGLResources();
        this._updateViewport();
        this._startLoop();
      } catch (err) {
        this.onContextError?.(err);
      }
    };
  }

  async init() {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('WEBGL2_UNSUPPORTED');
    }
    this.gl = gl;

    this.canvas.addEventListener('webglcontextlost', this._onContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this._onContextRestored, false);

    const [vertSrc, fragSrc, skinImg, lidImg, irisImg] = await Promise.all([
      loadShaderSource('./assets/shaders/eyes.vert', 'vert'),
      loadShaderSource('./assets/shaders/eyes.frag', 'frag'),
      loadImage(getTextureSrc('./assets/textures/orbital_skin.webp', 'orbital_skin')),
      loadImage(getTextureSrc('./assets/textures/lid_closed.webp', 'lid_closed')),
      loadImage(getTextureSrc('./assets/textures/iris_hazel.webp', 'iris_hazel')),
    ]);

    this.vertSrc = vertSrc;
    this.fragSrc = fragSrc;
    this.images = [skinImg, lidImg, irisImg];

    this._initGLResources();
    this._setupResizeObserver();
    this._updateViewport();
    this._startLoop();
  }

  _initGLResources() {
    const gl = this.gl;
    if (!gl || !this.vertSrc || !this.fragSrc || !this.images) return;

    gl.clearColor(0, 0, 0, 1);

    this.program = this._createProgram(this.vertSrc, this.fragSrc);
    gl.useProgram(this.program);

    const quad = new Float32Array([
      -1, 1, 0, 0,
      -1, -1, 0, 1,
      1, 1, 1, 0,
      1, -1, 1, 1,
    ]);

    this.vao = gl.createVertexArray();
    this.vbo = gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

    this.textures = this.images.map((img, unit) => this._uploadTexture(img, unit));

    gl.uniform1i(gl.getUniformLocation(this.program, 'uSkinTex'), 0);
    gl.uniform1i(gl.getUniformLocation(this.program, 'uLidTex'), 1);
    gl.uniform1i(gl.getUniformLocation(this.program, 'uIrisTex'), 2);

    this.uniforms = {
      uResolution: gl.getUniformLocation(this.program, 'uResolution'),
      uGaze: gl.getUniformLocation(this.program, 'uGaze'),
      uBlink: gl.getUniformLocation(this.program, 'uBlink'),
      uHarder: gl.getUniformLocation(this.program, 'uHarder'),
      uPupilScale: gl.getUniformLocation(this.program, 'uPupilScale'),
      uTime: gl.getUniformLocation(this.program, 'uTime'),
      uProximity: gl.getUniformLocation(this.program, 'uProximity'),
    };

    this.lastFrameMs = 0;
  }

  _uploadTexture(image, unit) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    return tex;
  }

  _compileShader(type, source) {
    const gl = this.gl;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) || 'Unknown GLSL compile error';
      gl.deleteShader(shader);
      throw new Error(`GLSL compile error: ${log}`);
    }
    return shader;
  }

  _createProgram(vertSrc, fragSrc) {
    const gl = this.gl;
    const vert = this._compileShader(gl.VERTEX_SHADER, vertSrc);
    const frag = this._compileShader(gl.FRAGMENT_SHADER, fragSrc);
    const prog = gl.createProgram();
    gl.attachShader(prog, vert);
    gl.attachShader(prog, frag);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog) || 'Unknown GLSL link error';
      gl.deleteProgram(prog);
      gl.deleteShader(vert);
      gl.deleteShader(frag);
      throw new Error(`GLSL link error: ${log}`);
    }
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return prog;
  }

  _setupResizeObserver() {
    if (typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver(() => this._updateViewport());
      this.resizeObserver.observe(this.canvas);
    }
    window.addEventListener('resize', this._updateViewportBound);
  }

  _updateViewportBound = () => {
    this._updateViewport();
  };

  _updateViewport() {
    if (!this.gl) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round((rect.width || window.innerWidth) * dpr));
    const h = Math.max(1, Math.round((rect.height || window.innerHeight) * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.width = w;
    this.height = h;
    this.gl.viewport(0, 0, w, h);
  }

  _startLoop() {
    if (this.rafId) return;
    this.lastFrameMs = 0;
    this._lastPausedSignature = null;
    const tick = (nowMs) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      if (!this.gl || this.gl.isContextLost()) return;

      if (document.hidden) {
        this.lastFrameMs = 0;
        return;
      }

      if (this.controller.paused) {
        const sig = `${this.width}x${this.height}:${this.controller.mode}`;
        if (this._lastPausedSignature === sig) {
          this.lastFrameMs = 0;
          return;
        }
        this._lastPausedSignature = sig;
        this.lastFrameMs = 0;
        this._drawFrame(0);
        return;
      }

      this._lastPausedSignature = null;
      const dt = this.lastFrameMs === 0 ? 0.016 : (nowMs - this.lastFrameMs) / 1000;
      this.lastFrameMs = nowMs;
      this._drawFrame(dt);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _stopLoop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  _drawFrame(dt) {
    const gl = this.gl;
    const frame = this.controller.step(dt);

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    for (let i = 0; i < this.textures.length; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[i]);
    }

    gl.uniform2f(this.uniforms.uResolution, this.width, this.height);
    gl.uniform2f(this.uniforms.uGaze, frame.gazeX, frame.gazeY);
    gl.uniform1f(this.uniforms.uBlink, frame.blink);
    gl.uniform1f(this.uniforms.uHarder, frame.harder);
    gl.uniform1f(this.uniforms.uPupilScale, frame.pupilScale);
    gl.uniform1f(this.uniforms.uTime, frame.elapsedSeconds);
    gl.uniform1f(this.uniforms.uProximity, frame.proximity);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose() {
    this.disposed = true;
    this._stopLoop();
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this._updateViewportBound);
    this.canvas.removeEventListener('webglcontextlost', this._onContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this._onContextRestored, false);

    if (this.gl && !this.gl.isContextLost()) {
      for (const tex of this.textures) {
        this.gl.deleteTexture(tex);
      }
      if (this.vbo) this.gl.deleteBuffer(this.vbo);
      if (this.vao) this.gl.deleteVertexArray(this.vao);
      if (this.program) this.gl.deleteProgram(this.program);
    }
    this.textures = [];
  }
}
