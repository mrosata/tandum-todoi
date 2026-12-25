import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';

const HOLD_MS = 450;
const MOVE_PX = 10; // more than this is a scroll, not a press

/** Handlers for a touch press-and-hold. The tap that ends the hold is swallowed, so it doesn't also count as a click. */
export function useLongPress(onHold: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const start = useRef({ x: 0, y: 0 });
  const held = useRef(false);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => cancel, []);
  return {
    onPointerDown: (e: PointerEvent) => {
      held.current = false;
      cancel();
      if (e.pointerType !== 'touch' || !e.isPrimary) return;
      start.current = { x: e.clientX, y: e.clientY };
      timer.current = setTimeout(() => {
        held.current = true;
        navigator.vibrate?.(10);
        onHold();
      }, HOLD_MS);
    },
    onPointerMove: (e: PointerEvent) => {
      if (Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > MOVE_PX) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    // Android opens a context menu on a long touch; keep it for a mouse's right-click.
    onContextMenu: (e: MouseEvent) => {
      if ((e.nativeEvent as globalThis.PointerEvent).pointerType === 'touch' || held.current) e.preventDefault();
    },
    onClickCapture: (e: MouseEvent) => {
      if (!held.current) return;
      held.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
