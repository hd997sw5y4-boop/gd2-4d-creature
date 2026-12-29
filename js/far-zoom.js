// Extend OrbitControls zoom-out range while preserving the original close-up controls.
export function enableFarZoom({ THREE, camera, controls, defaultDistance, previousMax, multiplier = 10, far = camera.far, near = camera.near }) {
  controls.maxDistance = previousMax * multiplier;
  camera.far = Math.max(far, controls.maxDistance + 300);
  camera.updateProjectionMatrix();

  const distance = () => camera.position.distanceTo(controls.target);

  const dollyOut = controls._dollyOut.bind(controls);
  controls._dollyOut = (scale) => {
    const d = distance();
    if (scale > 0 && scale < 1 && d >= defaultDistance) {
      scale = Math.pow(scale, d > previousMax ? 2.5 : 1.6);
    } else if (scale > 1 && d > previousMax) {
      const next = Math.max(previousMax, d / Math.pow(scale, 2.5));
      scale = d / next;
    }
    dollyOut(scale);
  };

  const dollyIn = controls._dollyIn.bind(controls);
  controls._dollyIn = (scale) => {
    const d = distance();
    if (scale > 0 && scale < 1 && d > previousMax) {
      const next = Math.max(previousMax, d * Math.pow(scale, 2.5));
      scale = next / d;
    }
    dollyIn(scale);
  };

  function update() {
    const d = distance();
    const n = d > previousMax * 2 ? Math.max(near, d / 300) : near;
    if (camera.near !== n) {
      camera.near = n;
      camera.updateProjectionMatrix();
    }
    return d;
  }

  function clearInertia() {
    // clear any remaining drag inertia
    if (controls._sphericalDelta) controls._sphericalDelta.set(0, 0, 0);
    if (controls._panOffset) controls._panOffset.set(0, 0, 0);
    controls._scale = 1;
  }
  function resetOrbit() {
    clearInertia();
    controls.reset();
    update();
  }

  return { update, resetOrbit, clearInertia, distance };
}
