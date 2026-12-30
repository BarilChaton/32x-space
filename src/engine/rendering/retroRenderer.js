import * as THREE from 'three';

export class RetroRenderer {
  constructor({ canvas, camera, retro, logarithmicDepthBuffer = true }) {
    this.camera = camera;
    this.retro = retro;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      logarithmicDepthBuffer,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(1);
    canvas.style.imageRendering = retro.enabled ? 'pixelated' : 'auto';
  }

  resize(width, height) {
    const renderWidthInPixels = Math.max(1, width);
    const renderHeightInPixels = Math.max(1, height);
    const aspectRatio = renderWidthInPixels / renderHeightInPixels;
    const renderHeight = this.retro.enabled
      ? Math.max(1, this.retro.internalHeight)
      : renderHeightInPixels;
    const renderWidth = Math.max(1, Math.round(renderHeight * aspectRatio));

    this.camera.aspect = aspectRatio;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(renderWidth, renderHeight, false);
  }

  render(scene) {
    this.renderer.render(scene, this.camera);

    for (const overlay of [this.cockpitScene, this.toolScene]) {
      if (!overlay) continue;
      const previousAutoClear = this.renderer.autoClear;

      try {
        this.renderer.autoClear = false;
        this.renderer.clearDepth();
        this.renderer.render(overlay, this.camera);
      } finally {
        this.renderer.autoClear = previousAutoClear;
      }
    }
  }

  dispose() {
    this.renderer.dispose();
  }
}
