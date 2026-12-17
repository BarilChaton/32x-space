export class FpsCounter {
  constructor(element, updateInterval) {
    this.element = element;
    this.updateInterval = updateInterval;
    this.lastUpdate = null;
    this.frameCount = 0;
    this.fps = null;
  }

  update(timestamp) {
    this.frameCount += 1;
    if (this.lastUpdate === null) {
      this.lastUpdate = timestamp;
      return;
    }

    const elapsed = timestamp - this.lastUpdate;
    if (elapsed < this.updateInterval) {
      return;
    }

    const fps = Math.round((this.frameCount * 1000) / elapsed);
    this.fps = fps;
    if (this.element) {
      this.element.textContent = `FPS ${fps}`;
    }
    this.frameCount = 0;
    this.lastUpdate = timestamp;
  }
}
