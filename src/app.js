import { EyeTrackingController, WatchMode } from './eyeController.js';
import { HardcoreMessageEngine } from './messageEngine.js';
import { EyeWebGLRenderer } from './glRenderer.js';
import { WebFaceTracker } from './faceTracker.js';

const STORAGE_CAMERA_CHOICE = 'eyes_camera_choice_v1';

const canvas = document.getElementById('eyeCanvas');
const controlsBar = document.getElementById('controlsBar');
const watchHarderBtn = document.getElementById('watchHarderBtn');
const watchHarderLabel = document.getElementById('watchHarderLabel');
const watchEvenHarderBtn = document.getElementById('watchEvenHarderBtn');
const watchEvenHarderLabel = document.getElementById('watchEvenHarderLabel');
const cameraBtn = document.getElementById('cameraBtn');
const cameraBtnLabel = document.getElementById('cameraBtnLabel');
const pauseBtn = document.getElementById('pauseBtn');
const fullscreenBtn = document.getElementById('fullscreenBtn');
const messageBox = document.getElementById('messageBox');
const statusToast = document.getElementById('statusToast');
const cameraDialog = document.getElementById('cameraDialog');
const fallbackCard = document.getElementById('fallbackCard');
const hintLine = document.getElementById('hintLine');

const controller = new EyeTrackingController();
const messageEngine = new HardcoreMessageEngine();

let renderer = null;
let faceTracker = null;
let dimTimer = 0;
let messageTimer = 0;
let hideMessageTimer = 0;
let toastTimer = 0;
let keyboardGazeTimer = 0;
let lastSampledGazeX = 0;
let lastSampledGazeY = 0;
let lastMovementTimeMs = Date.now();

// Reduced motion sync
const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
controller.setReducedMotion(reducedMotionQuery.matches);
reducedMotionQuery.addEventListener('change', (e) => {
  controller.setReducedMotion(e.matches);
});

// Fullscreen visibility check
if (!document.fullscreenEnabled && !document.webkitFullscreenEnabled) {
  fullscreenBtn.hidden = true;
}

// Toast helper (polite live region)
function showToast(text) {
  window.clearTimeout(toastTimer);
  statusToast.textContent = text;
  statusToast.hidden = false;
  statusToast.dataset.visible = 'true';
  toastTimer = window.setTimeout(() => {
    statusToast.dataset.visible = 'false';
    window.setTimeout(() => {
      if (statusToast.dataset.visible === 'false') {
        statusToast.hidden = true;
      }
    }, 300);
  }, 3200);
}

// Wake & auto-dim controls bar
function wakeControls() {
  window.clearTimeout(dimTimer);
  controlsBar.dataset.dimmed = 'false';
  dimTimer = window.setTimeout(() => {
    if (
      !controlsBar.matches(':hover') &&
      !controlsBar.matches(':focus-within') &&
      !cameraDialog.open
    ) {
      controlsBar.dataset.dimmed = 'true';
    }
  }, 4200);
}

controlsBar.addEventListener('pointerenter', wakeControls);
controlsBar.addEventListener('focusin', wakeControls);
controlsBar.addEventListener('pointerleave', wakeControls);
controlsBar.addEventListener('focusout', wakeControls);

function syncModeUi() {
  const mode = controller.mode;
  const harderActive = mode === WatchMode.HARDER;
  const evenHarderActive = mode === WatchMode.EVEN_HARDER;

  watchHarderBtn.setAttribute('aria-pressed', String(harderActive));
  watchHarderBtn.classList.toggle('is-active-harder', harderActive);
  watchHarderLabel.textContent = harderActive ? 'Watching Harder' : 'Watch Harder';

  watchEvenHarderBtn.setAttribute('aria-pressed', String(evenHarderActive));
  watchEvenHarderBtn.classList.toggle('is-active-even-harder', evenHarderActive);
  watchEvenHarderLabel.textContent = evenHarderActive
    ? 'Watching Even Harder'
    : 'Even Harder';
}

function syncCameraUi(state) {
  const isActive = state === 'active';
  const isStarting = state === 'starting';
  cameraBtn.setAttribute('aria-pressed', String(isActive));
  cameraBtn.classList.toggle('is-active-camera', isActive);
  cameraBtnLabel.textContent = isStarting
    ? 'Starting…'
    : isActive
      ? 'Camera On'
      : 'Camera';
}

function syncPauseUi() {
  const paused = controller.paused;
  pauseBtn.textContent = paused ? 'Resume' : 'Pause';
  pauseBtn.setAttribute(
    'aria-label',
    paused ? 'Resume eye animation' : 'Pause eye animation'
  );
  pauseBtn.classList.toggle('is-paused', paused);
}

function syncFullscreenUi() {
  const inFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  fullscreenBtn.setAttribute('aria-pressed', String(inFs));
  fullscreenBtn.textContent = inFs ? 'Exit Full' : 'Fullscreen';
}

// Eerie message loop for Even Harder mode
function startMessageLoop() {
  stopMessageLoop();
  messageEngine.resetSession();
  lastMovementTimeMs = Date.now();
  const initial = controller.peekState();
  lastSampledGazeX = initial.gazeX;
  lastSampledGazeY = initial.gazeY;

  const scheduleNext = () => {
    messageTimer = window.setTimeout(() => {
      if (!controller.watchEvenHarder) return;
      if (!controller.paused) {
        const state = controller.peekState();
        const delta = Math.hypot(
          state.gazeX - lastSampledGazeX,
          state.gazeY - lastSampledGazeY
        );
        lastSampledGazeX = state.gazeX;
        lastSampledGazeY = state.gazeY;

        const now = Date.now();
        if (delta > 0.14) {
          lastMovementTimeMs = now;
        }
        const holdingStill = now - lastMovementTimeMs > 9500;
        const msg = messageEngine.nextMessage({
          gazeDelta: delta,
          isHoldingStill: holdingStill,
        });
        displayEerieMessage(msg);
      }
      scheduleNext();
    }, messageEngine.nextDelayMillis());
  };

  scheduleNext();
}

function stopMessageLoop() {
  window.clearTimeout(messageTimer);
  window.clearTimeout(hideMessageTimer);
  messageTimer = 0;
  hideMessageTimer = 0;
  messageBox.dataset.visible = 'false';
  messageBox.hidden = true;
}

function displayEerieMessage(text) {
  window.clearTimeout(hideMessageTimer);
  messageBox.textContent = text;
  messageBox.hidden = false;
  requestAnimationFrame(() => {
    messageBox.dataset.visible = 'true';
  });
  hideMessageTimer = window.setTimeout(() => {
    messageBox.dataset.visible = 'false';
    window.setTimeout(() => {
      if (messageBox.dataset.visible === 'false') {
        messageBox.hidden = true;
      }
    }, 650);
  }, 4200);
}

// Button handlers
watchHarderBtn.addEventListener('click', () => {
  controller.toggleWatchHarder();
  if (!controller.watchEvenHarder) {
    stopMessageLoop();
  }
  syncModeUi();
  wakeControls();
});

watchEvenHarderBtn.addEventListener('click', () => {
  controller.toggleWatchEvenHarder();
  if (controller.watchEvenHarder) {
    startMessageLoop();
  } else {
    stopMessageLoop();
  }
  syncModeUi();
  wakeControls();
});

pauseBtn.addEventListener('click', () => {
  controller.togglePaused();
  syncPauseUi();
  wakeControls();
});

fullscreenBtn.addEventListener('click', async () => {
  wakeControls();
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      if (document.exitFullscreen) await document.exitFullscreen();
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    } else {
      const root = document.documentElement;
      if (root.requestFullscreen) await root.requestFullscreen();
      else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
    }
  } catch {
    showToast('Fullscreen was blocked by your browser.');
  }
});

document.addEventListener('fullscreenchange', syncFullscreenUi);
document.addEventListener('webkitfullscreenchange', syncFullscreenUi);

// Camera tracking lifecycle
faceTracker = new WebFaceTracker(controller, {
  onStateChange: (state) => {
    syncCameraUi(state);
    if (state === 'active') {
      hintLine.textContent = 'Camera tracking active · Move mouse or drag to steer';
    } else {
      hintLine.textContent = 'Move pointer or touch to guide gaze · Tap to blink';
    }
  },
  onError: (msg) => {
    showToast(msg);
  },
});

async function enableCameraTracking() {
  if (!WebFaceTracker.isSupported()) {
    showToast('Camera unavailable in this browser/context — using pointer tracking.');
    return;
  }
  const ok = await faceTracker.start();
  if (ok) {
    try {
      localStorage.setItem(STORAGE_CAMERA_CHOICE, 'allow');
    } catch {
      // ignore storage errors
    }
  }
}

cameraBtn.addEventListener('click', async () => {
  wakeControls();
  if (faceTracker.active || faceTracker.starting) {
    faceTracker.stop();
    try {
      localStorage.setItem(STORAGE_CAMERA_CHOICE, 'touch');
    } catch {
      // ignore
    }
    showToast('Camera off — pointer tracking mode.');
  } else {
    await enableCameraTracking();
  }
});

// Native <dialog> wiring with closedby="any" fallback for Safari
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const isOutside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dlg of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dlg.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutside(e, dlg);
    });
    dlg.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e, dlg)) {
        dlg.close('');
      }
    });
  }
}

cameraDialog.addEventListener('close', async () => {
  const choice = cameraDialog.returnValue;
  cameraDialog.returnValue = '';
  wakeControls();
  if (choice === 'allow') {
    await enableCameraTracking();
  } else {
    try {
      localStorage.setItem(STORAGE_CAMERA_CHOICE, 'touch');
    } catch {
      // ignore
    }
  }
});

// Pointer / mouse / touch gaze control on canvas
let pointerDown = false;
let downX = 0;
let downY = 0;
let downTimeMs = 0;
let maxDragPx = 0;

function pointerToNormalized(e) {
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, rect.width);
  const h = Math.max(1, rect.height);
  const nx = ((e.clientX - rect.left) / w) * 2 - 1;
  const ny = -(((e.clientY - rect.top) / h) * 2 - 1);
  return [nx, ny];
}

canvas.addEventListener('pointerdown', (e) => {
  pointerDown = true;
  downX = e.clientX;
  downY = e.clientY;
  downTimeMs = performance.now();
  maxDragPx = 0;
  wakeControls();
  const [nx, ny] = pointerToNormalized(e);
  controller.updateTouchTarget(true, nx, ny);
});

canvas.addEventListener('pointermove', (e) => {
  const [nx, ny] = pointerToNormalized(e);
  if (pointerDown) {
    maxDragPx = Math.max(maxDragPx, Math.hypot(e.clientX - downX, e.clientY - downY));
    controller.updateTouchTarget(true, nx, ny);
  } else if (e.pointerType === 'mouse') {
    wakeControls();
    controller.updateTouchTarget(true, nx, ny);
    // Mark inactive immediately so it uses the 0.75s freshness window and yields back when stationary
    controller.updateTouchTarget(false, nx, ny);
  }
});

canvas.addEventListener('pointerup', (e) => {
  const [nx, ny] = pointerToNormalized(e);
  controller.updateTouchTarget(false, nx, ny);
  if (pointerDown) {
    const elapsed = performance.now() - downTimeMs;
    const drag = Math.max(maxDragPx, Math.hypot(e.clientX - downX, e.clientY - downY));
    if (elapsed < 240 && drag < 16) {
      controller.triggerManualBlink();
    }
  }
  pointerDown = false;
});

canvas.addEventListener('pointercancel', (e) => {
  pointerDown = false;
  const [nx, ny] = pointerToNormalized(e);
  controller.updateTouchTarget(false, nx, ny);
});

// Keyboard accessibility & shortcuts
let keyGazeX = 0;
let keyGazeY = 0;

document.addEventListener('keydown', (e) => {
  if (cameraDialog.open) return;
  wakeControls();

  const tag = document.activeElement?.tagName;
  const isButtonFocused = tag === 'BUTTON' || tag === 'A';

  switch (e.key) {
    case '1':
      controller.setMode(WatchMode.NORMAL);
      stopMessageLoop();
      syncModeUi();
      break;
    case '2':
      controller.toggleWatchHarder();
      if (!controller.watchEvenHarder) stopMessageLoop();
      syncModeUi();
      break;
    case '3':
      controller.toggleWatchEvenHarder();
      if (controller.watchEvenHarder) startMessageLoop();
      else stopMessageLoop();
      syncModeUi();
      break;
    case 'b':
    case 'B':
      controller.triggerManualBlink();
      break;
    case 'c':
    case 'C':
      cameraBtn.click();
      break;
    case 'f':
    case 'F':
      if (!fullscreenBtn.hidden) fullscreenBtn.click();
      break;
    case ' ':
      if (!isButtonFocused) {
        e.preventDefault();
        pauseBtn.click();
      }
      break;
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'ArrowDown': {
      e.preventDefault();
      if (e.key === 'ArrowLeft') keyGazeX = Math.max(-1, keyGazeX - 0.35);
      if (e.key === 'ArrowRight') keyGazeX = Math.min(1, keyGazeX + 0.35);
      if (e.key === 'ArrowUp') keyGazeY = Math.min(1, keyGazeY + 0.35);
      if (e.key === 'ArrowDown') keyGazeY = Math.max(-1, keyGazeY - 0.35);
      controller.updateTouchTarget(true, keyGazeX, keyGazeY);
      window.clearTimeout(keyboardGazeTimer);
      keyboardGazeTimer = window.setTimeout(() => {
        controller.updateTouchTarget(false, keyGazeX, keyGazeY);
      }, 900);
      break;
    }
    default:
      break;
  }
});

// Initialize WebGL2 renderer & camera prompt
async function bootstrap() {
  syncModeUi();
  syncCameraUi('inactive');
  syncPauseUi();
  syncFullscreenUi();
  wakeControls();

  renderer = new EyeWebGLRenderer(canvas, controller, {
    onContextError: () => {
      fallbackCard.hidden = false;
    },
  });

  try {
    await renderer.init();
  } catch {
    fallbackCard.hidden = false;
    return;
  }

  let savedChoice = null;
  try {
    savedChoice = localStorage.getItem(STORAGE_CAMERA_CHOICE);
  } catch {
    savedChoice = null;
  }

  if (WebFaceTracker.isSupported()) {
    if (savedChoice === 'allow') {
      // Check permission silently if Permissions API is available
      if (navigator.permissions?.query) {
        try {
          const perm = await navigator.permissions.query({ name: 'camera' });
          if (perm.state === 'granted') {
            await enableCameraTracking();
            return;
          }
        } catch {
          // Permissions API may not support 'camera' in all browsers
        }
      }
      cameraDialog.showModal();
    } else if (savedChoice !== 'touch') {
      cameraDialog.showModal();
    }
  }
}

// Register service worker on HTTPS / localhost only
if (
  'serviceWorker' in navigator &&
  (location.protocol === 'https:' ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

bootstrap();
