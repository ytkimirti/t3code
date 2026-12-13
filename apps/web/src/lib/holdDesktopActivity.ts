// Keep the Mac updater waiting until the recording or transcription has been saved.
export function holdDesktopActivity(signal: AbortSignal) {
  if (!window.desktopBridge || signal.aborted) return;
  const active = () => window.dispatchEvent(new Event("fork:activity"));
  active();
  const heartbeat = window.setInterval(active, 15_000);
  signal.addEventListener(
    "abort",
    () => {
      window.clearInterval(heartbeat);
      active();
    },
    { once: true },
  );
}
