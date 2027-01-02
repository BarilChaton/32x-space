/** Toggles only the application window, for its own top-level renderer. */
export function toggleNativeFullscreen(window, event) {
  if (
    !window ||
    window.isDestroyed() ||
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame
  ) {
    throw new Error('Fullscreen control access denied.');
  }
  window.setFullScreen(!window.isFullScreen());
}
