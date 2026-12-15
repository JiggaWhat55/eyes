# Eyes

A minimalist pair of hyper-realistic 3D eyes rendered in WebGL2 that watches your face via on-device camera tracking or follows your pointer/touch in real time.

- **Live Web App (iPhone / Android / Desktop):** https://jiggawhat55.github.io/eyes/
- **Privacy Policy:** https://jiggawhat55.github.io/eyes/privacy-policy.html

### Privacy & Architecture
- **100% On-Device:** Face tracking runs locally in your browser using MediaPipe (`@mediapipe/tasks-vision`). No photos, video frames, or facial landmarks are ever stored or transmitted.
- **Interactive Modes:** Toggle between camera tracking and cursor/touch gaze, tap to blink, and adjust reactivity (`Watch Harder` / `Even Harder`).
