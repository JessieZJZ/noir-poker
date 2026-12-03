export function chainProfileTouchScroll(detail, settings, isOpen) {
  let drag = null;
  let frame = 0;

  function paint() {
    frame = 0;
    if (!drag || !isOpen()) return;
    if (drag.detailDirty) detail.scrollTop = drag.detailTop;
    if (drag.settingsDirty) settings.scrollTop = drag.settingsTop;
    drag.detailDirty = drag.settingsDirty = false;
  }

  function end() {
    if (frame) cancelAnimationFrame(frame);
    paint();
    drag = null;
  }

  detail.addEventListener(
    'touchstart',
    ({ touches }) => {
      end();
      if (!isOpen() || touches.length !== 1) return;
      const { identifier, clientX, clientY } = touches[0];
      const limit = Math.max(0, detail.scrollHeight - detail.clientHeight);
      const settingsLimit = Math.max(0, settings.scrollHeight - settings.clientHeight);
      drag = {
        identifier,
        x: clientX,
        y: clientY,
        detailTop: Math.min(limit, Math.max(0, detail.scrollTop)),
        settingsTop: Math.min(settingsLimit, Math.max(0, settings.scrollTop)),
        limit,
        settingsLimit,
      };
    },
    { passive: true },
  );
  detail.addEventListener('touchend', end, { passive: true });
  detail.addEventListener('touchcancel', end, { passive: true });
  detail.addEventListener(
    'touchmove',
    (event) => {
      const point = event.touches[0];
      if (
        !drag ||
        !isOpen() ||
        event.touches.length !== 1 ||
        point.identifier !== drag.identifier
      ) {
        end();
        return;
      }
      const delta = drag.y - point.clientY;
      const horizontal = drag.x - point.clientX;
      drag.x = point.clientX;
      drag.y = point.clientY;
      if (Math.abs(delta) <= Math.abs(horizontal)) return;

      // Take vertical movement before WebKit locks native pan to one scroller.
      // Measure at touch-down and paint once per frame for the whole gesture.
      if (event.cancelable) event.preventDefault();
      const next = Math.min(drag.limit, Math.max(0, drag.detailTop + delta));
      const remaining = delta - (next - drag.detailTop);
      const outer = Math.min(drag.settingsLimit, Math.max(0, drag.settingsTop + remaining));
      drag.detailDirty ||= next !== drag.detailTop;
      drag.settingsDirty ||= outer !== drag.settingsTop;
      drag.detailTop = next;
      drag.settingsTop = outer;
      if (!frame && (drag.detailDirty || drag.settingsDirty)) frame = requestAnimationFrame(paint);
    },
    { passive: false },
  );
}
