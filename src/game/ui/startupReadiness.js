/**
 * Waits until the start is ready and frames have stopped stalling. Resolves
 * false at the deadline instead, so a loading screen cannot hang forever.
 */
export async function waitForStableStart(
  isReady,
  {
    requiredFrames = 30,
    maximumFrameMs = 100,
    timeoutMs = 60_000,
    nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve)),
  } = {},
) {
  const started = await nextFrame();
  let previous = started;
  let stableFrames = 0;
  while (stableFrames < requiredFrames) {
    const now = await nextFrame();
    const ready = isReady();
    stableFrames =
      ready && now - previous <= maximumFrameMs ? stableFrames + 1 : 0;
    previous = now;
    if (stableFrames < requiredFrames && now - started >= timeoutMs) {
      return false;
    }
  }
  return true;
}
