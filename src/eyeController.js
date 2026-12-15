export const WatchMode = Object.freeze({
  NORMAL: 0,
  HARDER: 1,
  EVEN_HARDER: 2,
});

const SHADER_LEVEL = Object.freeze({
  [WatchMode.NORMAL]: 0,
  [WatchMode.HARDER]: 1,
  [WatchMode.EVEN_HARDER]: 2,
});

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export class EyeTrackingController {
  constructor(rng = Math.random) {
    this._rng = rng;
    this._mode = WatchMode.NORMAL;

    this._elapsedSec = 0;
    this._harderSmooth = 0;

    this._gazeX = 0;
    this._gazeY = 0;
    this._velX = 0;
    this._velY = 0;

    this._hasFace = false;
    this._faceX = 0;
    this._faceY = 0;
    this._faceProximity = 1;
    this._currentProximity = 1;
    this._lastPupilScale = 1;
    this._lastFaceTimestampSec = -10;

    this._touchActive = false;
    this._touchX = 0;
    this._touchY = 0;
    this._lastTouchTimestampSec = -10;

    this._microX = 0;
    this._microY = 0;
    this._nextMicroAtSec = 1.2;

    this._idleX = 0;
    this._idleY = 0;
    this._nextIdleAtSec = 2.0;

    this._blinkProgress = -1;
    this._blinkValue = 0;
    this._nextBlinkAtSec = 2.8;
    this._pendingDoubleBlink = false;

    this._paused = false;
    this._reducedMotion = false;
  }

  get mode() {
    return this._mode;
  }

  get watchHarder() {
    return this._mode !== WatchMode.NORMAL;
  }

  get watchEvenHarder() {
    return this._mode === WatchMode.EVEN_HARDER;
  }

  get paused() {
    return this._paused;
  }

  get reducedMotion() {
    return this._reducedMotion;
  }

  setPaused(paused) {
    this._paused = Boolean(paused);
  }

  togglePaused() {
    this._paused = !this._paused;
    return this._paused;
  }

  setReducedMotion(reduced) {
    this._reducedMotion = Boolean(reduced);
  }

  setMode(newMode) {
    if (
      newMode === WatchMode.NORMAL ||
      newMode === WatchMode.HARDER ||
      newMode === WatchMode.EVEN_HARDER
    ) {
      this._mode = newMode;
    }
  }

  setWatchHarder(enabled) {
    this._mode = enabled ? WatchMode.HARDER : WatchMode.NORMAL;
  }

  toggleWatchHarder() {
    this._mode = this._mode === WatchMode.HARDER ? WatchMode.NORMAL : WatchMode.HARDER;
    return this._mode === WatchMode.HARDER;
  }

  toggleWatchEvenHarder() {
    this._mode = this._mode === WatchMode.EVEN_HARDER ? WatchMode.NORMAL : WatchMode.EVEN_HARDER;
    return this._mode === WatchMode.EVEN_HARDER;
  }

  updateFaceTarget(detected, normalizedX, normalizedY, proximity = 1) {
    this._hasFace = Boolean(detected);
    if (this._hasFace) {
      this._faceX = clamp(normalizedX, -1, 1);
      this._faceY = clamp(normalizedY, -1, 1);
      this._faceProximity = clamp(proximity, 0.6, 1.5);
      this._lastFaceTimestampSec = this._elapsedSec;
    }
  }

  updateTouchTarget(active, normalizedX, normalizedY) {
    this._touchActive = Boolean(active);
    if (this._touchActive) {
      this._touchX = clamp(normalizedX, -1, 1);
      this._touchY = clamp(normalizedY, -1, 1);
      this._lastTouchTimestampSec = this._elapsedSec;
    }
  }

  triggerManualBlink() {
    if (this._mode === WatchMode.NORMAL && this._blinkProgress < 0 && !this._paused) {
      this._blinkProgress = 0;
    }
  }

  peekState() {
    return {
      gazeX: this._gazeX,
      gazeY: this._gazeY,
      blink: this._blinkValue,
      harder: this._harderSmooth,
      pupilScale: this._lastPupilScale,
      elapsedSeconds: this._elapsedSec,
      proximity: this._currentProximity,
    };
  }

  step(deltaSeconds) {
    if (this._paused) {
      // Allow smooth mode transition even while paused so button feedback remains crisp
      const targetHarder = SHADER_LEVEL[this._mode];
      this._harderSmooth = targetHarder;
      if (this._mode !== WatchMode.NORMAL) {
        this._blinkValue = 0;
        this._blinkProgress = -1;
      }
      return this.peekState();
    }

    const dt = clamp(deltaSeconds, 0.0005, 0.05);
    this._elapsedSec += dt;

    const isHarder = this._mode !== WatchMode.NORMAL;
    const isEvenHarder = this._mode === WatchMode.EVEN_HARDER;

    // 1. Smooth intensity mode transition (0.0 -> 1.0 -> 2.0)
    const targetHarder = SHADER_LEVEL[this._mode];
    const hAlpha = this._reducedMotion ? 1 : 1 - Math.exp(-dt * 7.5);
    this._harderSmooth += (targetHarder - this._harderSmooth) * hAlpha;
    if (Math.abs(targetHarder - this._harderSmooth) < 0.0005) {
      this._harderSmooth = targetHarder;
    }

    // 2. Active gaze anchor: touch/pointer > live face > idle glance
    const touchFresh =
      this._touchActive || this._elapsedSec - this._lastTouchTimestampSec < 0.75;
    const faceFresh =
      this._hasFace || this._elapsedSec - this._lastFaceTimestampSec < 1.25;

    const targetProx = faceFresh ? this._faceProximity : 1;
    this._currentProximity += (targetProx - this._currentProximity) * (1 - Math.exp(-dt * 5.0));

    if (this._elapsedSec >= this._nextMicroAtSec) {
      const baseMicro =
        this._mode === WatchMode.NORMAL
          ? 0.016
          : this._mode === WatchMode.HARDER
            ? 0.004
            : 0.002;
      const microAmp = this._reducedMotion ? baseMicro * 0.2 : baseMicro;
      this._microX = (this._rng() * 2 - 1) * microAmp;
      this._microY = (this._rng() * 2 - 1) * microAmp * 0.7;
      this._nextMicroAtSec =
        this._elapsedSec + (isHarder ? 0.7 : 0.9) + this._rng() * 1.4;
    }

    if (this._elapsedSec >= this._nextIdleAtSec) {
      if (this._reducedMotion) {
        this._idleX = 0;
        this._idleY = 0;
        this._nextIdleAtSec = this._elapsedSec + 3.0;
      } else if (isHarder) {
        const amp = isEvenHarder ? 0.025 : 0.06;
        this._idleX = (this._rng() * 2 - 1) * amp;
        this._idleY = (this._rng() * 2 - 1) * amp * 0.7;
        this._nextIdleAtSec = this._elapsedSec + 2.5;
      } else {
        this._idleX = (this._rng() * 2 - 1) * 0.55;
        this._idleY = (this._rng() * 2 - 1) * 0.25;
        this._nextIdleAtSec = this._elapsedSec + 2.2 + this._rng() * 2.6;
      }
    }

    let targetX;
    let targetY;
    if (touchFresh) {
      targetX = this._touchX + this._microX;
      targetY = this._touchY + this._microY;
    } else if (faceFresh) {
      targetX = this._faceX + this._microX;
      targetY = this._faceY + this._microY;
    } else {
      targetX = this._idleX + this._microX;
      targetY = this._idleY + this._microY;
    }

    // 3. Critically damped spring gaze tracking
    const omega =
      this._mode === WatchMode.NORMAL
        ? 11.5
        : this._mode === WatchMode.HARDER
          ? 20
          : 28;
    const dx = this._gazeX - targetX;
    const dy = this._gazeY - targetY;
    const dist = Math.hypot(dx, dy);
    const saccadeBoost = dist > 0.25 ? 1.25 : 1;
    const effOmega = (this._reducedMotion ? Math.min(omega, 10) : omega) * saccadeBoost;

    const expTerm = Math.exp(-effOmega * dt);
    const newDx = (dx + (this._velX + effOmega * dx) * dt) * expTerm;
    const newDy = (dy + (this._velY + effOmega * dy) * dt) * expTerm;
    this._velX =
      (this._velX + effOmega * dx - effOmega * (dx + (this._velX + effOmega * dx) * dt)) *
      expTerm;
    this._velY =
      (this._velY + effOmega * dy - effOmega * (dy + (this._velY + effOmega * dy) * dt)) *
      expTerm;
    this._gazeX = clamp(targetX + newDx, -1, 1);
    this._gazeY = clamp(targetY + newDy, -1, 1);

    // 4. Blinking completely suppressed in HARDER and EVEN_HARDER
    if (isHarder) {
      this._blinkProgress = -1;
      this._pendingDoubleBlink = false;
      this._blinkValue += (0 - this._blinkValue) * (1 - Math.exp(-dt * 24));
      if (this._blinkValue < 0.001) this._blinkValue = 0;
    } else {
      if (this._blinkProgress < 0 && this._elapsedSec >= this._nextBlinkAtSec) {
        this._blinkProgress = 0;
        const doDouble =
          !this._reducedMotion && !this._pendingDoubleBlink && this._rng() < 0.14;
        if (doDouble) {
          this._pendingDoubleBlink = true;
          this._nextBlinkAtSec = this._elapsedSec + 0.34;
        } else {
          this._pendingDoubleBlink = false;
          this._nextBlinkAtSec = this._elapsedSec + 2.8 + this._rng() * 3.6;
        }
      }

      if (this._blinkProgress >= 0) {
        const blinkDuration = this._reducedMotion ? 0.38 : 0.215;
        this._blinkProgress += dt / blinkDuration;
        if (this._blinkProgress >= 1) {
          this._blinkProgress = -1;
          this._blinkValue = 0;
        } else if (this._blinkProgress < 0.32) {
          const t = this._blinkProgress / 0.32;
          this._blinkValue = t * t;
        } else if (this._blinkProgress < 0.42) {
          this._blinkValue = 1;
        } else {
          const t = 1 - (this._blinkProgress - 0.42) / 0.58;
          this._blinkValue = t * t * (3 - 2 * t);
        }
      }
    }

    const proxFactor = 1 - clamp(this._currentProximity - 1, -0.25, 0.35) * 0.10;
    const pulseAmp = this._reducedMotion ? 0 : isEvenHarder ? 0.022 : 0.012;
    const subtlePulse = 1 + pulseAmp * Math.sin(this._elapsedSec * 2.1);
    this._lastPupilScale = clamp(proxFactor * subtlePulse, 0.82, 1.15);

    return this.peekState();
  }
}
