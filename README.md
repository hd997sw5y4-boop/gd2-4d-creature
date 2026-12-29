# Hyperfauna 4D — Live Quantum Organism

An interactive 4D organism visualization driven by live quantum randomness (OTH Regensburg LFDR hardware QRNG, with automatic local `crypto.getRandomValues` fallback if offline).

## View Modes
- **Slice**: True 3D cross-section of a 4D signed distance field at hyperplane `W = w0`, rendered via real-time raymarching with W-depth iridescent coloring.
- **Shadow**: Perspective projection from 4D to 3D of a nested 24-cell, tesseract, and 8 articulated 4D tentacles.
- **Both**: Solid 3D cross-section framed inside its faint 4D perspective shadow.

## Controls
- **Desktop**: Drag to orbit, scroll to zoom, W-slider to slice through the 4th dimension, `1`/`2`/`3` for view modes, `Space` to pause.
- **Mobile**: 1-finger drag to orbit, 2-finger pinch to zoom, bottom dock for modes and W-slice.
- **Meta Quest 2 (WebXR)**: Tap **Enter VR**, right thumbstick scrubs `W`, left trigger / thumbstick / `X` cycles view modes.
