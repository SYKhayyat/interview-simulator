/**
 * Keeps the screen on until the returned function is called. A phone that locks
 * itself during a long answer also stops the recording. The browser drops the lock
 * whenever the page is hidden, so it is asked for again each time the page is back.
 * Where it is refused or missing (low battery, an old browser) nothing else changes.
 */
export function keepScreenOn(): () => void {
  if (!('wakeLock' in navigator)) return () => {};
  let lock: WakeLockSentinel | null = null;
  let over = false;
  const take = async () => {
    if (over || document.hidden || (lock && !lock.released)) return;
    try {
      const got = await navigator.wakeLock.request('screen');
      // Two requests can be in flight, or the interview may have ended meanwhile.
      if (over || (lock && !lock.released)) void got.release();
      else lock = got;
    } catch { /* refused: the screen may dim, and the interview goes on */ }
  };
  const visible = () => { void take(); };
  document.addEventListener('visibilitychange', visible);
  void take();
  return () => {
    over = true;
    document.removeEventListener('visibilitychange', visible);
    void lock?.release();
  };
}
