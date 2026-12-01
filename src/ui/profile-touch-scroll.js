export function chainProfileTouchScroll(detail, settings, isOpen) {
  let previous = null;
  const point = ({ identifier, clientX, clientY }) => ({ identifier, clientX, clientY });
  const reset = () => (previous = null);
  detail.addEventListener(
    'touchstart',
    ({ touches }) => {
      previous = isOpen() && touches.length === 1 ? point(touches[0]) : null;
    },
    { passive: true },
  );
  detail.addEventListener('touchend', reset, { passive: true });
  detail.addEventListener('touchcancel', reset, { passive: true });
  detail.addEventListener(
    'touchmove',
    (event) => {
      const current = event.touches[0];
      if (
        !previous ||
        !isOpen() ||
        event.touches.length !== 1 ||
        current.identifier !== previous.identifier
      ) {
        reset();
        return;
      }
      const delta = previous.clientY - current.clientY;
      const horizontal = previous.clientX - current.clientX;
      previous = point(current);
      if (Math.abs(delta) <= Math.abs(horizontal)) return;

      // Take vertical movement from the first move. Once WebKit latches a
      // native pan to the inner scroll view it can stop delivering touchmoves.
      if (event.cancelable) event.preventDefault();
      const limit = Math.max(0, detail.scrollHeight - detail.clientHeight);
      const from = Math.min(limit, Math.max(0, detail.scrollTop));
      const to = Math.min(limit, Math.max(0, from + delta));
      detail.scrollTop = to;
      const remaining = delta - (to - from);
      if (remaining) settings.scrollTop += remaining;
    },
    { passive: false },
  );
}
