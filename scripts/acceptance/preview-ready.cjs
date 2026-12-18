// Serialized into the renderer. Observe a single activation without ever retrying
// the key or click. A different dialog must not become a successful observation.
module.exports = async function previewReady(
  id,
  root = document,
  now = () => performance.now(),
  pause = ms => new Promise(resolve => setTimeout(resolve, ms)),
) {
  const start = now();
  for (;;) {
    const elapsed = now() - start;
    const dialog = root.querySelector('[data-testid=agent-preview][open]');
    const image = dialog?.querySelector('img');
    if (elapsed >= 2000) return { status: 'timeout', elapsed };
    if (dialog && (!id || dialog.dataset.attachmentId !== id)) return { status: 'wrong attachment', elapsed };
    if (image?.complete && image.naturalWidth && image.getClientRects().length) return { status: 'ready', elapsed };
    await pause(16);
  }
};
