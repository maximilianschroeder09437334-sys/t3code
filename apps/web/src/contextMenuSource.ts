import type { ContextMenuSource } from "@t3tools/contracts/ipc";

// Menus opened by openContextMenuFromKeyboard; a script-made event cannot keep button -1.
const keyboardContextMenus = new WeakSet<Event>();

// Chromium uses no button for keyboard context menus and zero clicks for keyboard activation.
export function contextMenuSourceOf(
  event: Pick<MouseEvent, "type" | "button" | "detail"> & { readonly nativeEvent?: Event },
): ContextMenuSource {
  if (event.nativeEvent !== undefined && keyboardContextMenus.has(event.nativeEvent)) {
    return "keyboard";
  }
  return (event.type === "click" ? event.detail === 0 : event.button === -1) ? "keyboard" : "mouse";
}

const TOUCH_HOLD_MS = 500;
// The sidebar's drag distance: a finger that moves further is dragging or scrolling.
const TOUCH_HOLD_SLOP_PX = 6;

/**
 * Opens an element's context menu when a finger or pen rests on it. iOS and iPadOS never turn a
 * long press into a `contextmenu` event; where the browser does send one first, that one wins.
 * Call from `onPointerDown`; presses on controls inside the element are left to them.
 */
export function openContextMenuOnTouchHold(
  event: Pick<PointerEvent, "pointerType" | "isPrimary" | "pointerId" | "clientX" | "clientY"> & {
    readonly target: EventTarget;
    readonly currentTarget: Element;
  },
): void {
  const { pointerType, isPrimary, pointerId, clientX, clientY, currentTarget: element } = event;
  const target = event.target as Element;
  if (pointerType === "mouse" || !isPrimary || !element.contains(target)) return;
  const control = target.closest("button, a, input");
  if (control !== null && control !== element && element.contains(control)) return;

  const view = element.ownerDocument.defaultView;
  if (view === null) return;
  const pending = new AbortController();
  const options = { capture: true, signal: pending.signal };
  const release = (next: PointerEvent) => {
    if (next.pointerId === pointerId) stop();
  };
  const stop = () => {
    view.clearTimeout(timer);
    pending.abort();
  };
  view.addEventListener(
    "pointermove",
    (next) => {
      if (Math.hypot(next.clientX - clientX, next.clientY - clientY) > TOUCH_HOLD_SLOP_PX) {
        release(next);
      }
    },
    options,
  );
  view.addEventListener("pointerup", release, options);
  view.addEventListener("pointercancel", release, options);
  view.addEventListener("scroll", stop, options);
  view.addEventListener("contextmenu", stop, options);
  const timer = view.setTimeout(() => {
    stop();
    // Ends a pending row drag, which would otherwise follow the finger away from the open menu.
    target.dispatchEvent(
      new PointerEvent("pointercancel", { bubbles: true, pointerId, pointerType }),
    );
    element.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX,
        clientY,
      }),
    );
    const lifted = new AbortController();
    // A browser slower than this timer may still send its own menu event for the same press.
    view.addEventListener(
      "contextmenu",
      (late) => {
        late.preventDefault();
        late.stopImmediatePropagation();
      },
      { capture: true, signal: lifted.signal },
    );
    // Keeps the lift from also pressing the element, which would open it and close the menu.
    target.addEventListener(
      "touchend",
      (end) => {
        end.preventDefault();
        lifted.abort();
      },
      { signal: lifted.signal },
    );
    target.addEventListener("touchcancel", () => lifted.abort(), { signal: lifted.signal });
    view.addEventListener("pointerdown", () => lifted.abort(), {
      capture: true,
      signal: lifted.signal,
    });
  }, TOUCH_HOLD_MS);
}

/**
 * Opens an element's context menu from the keyboard. Chromium on macOS turns neither
 * Shift+F10 nor the ContextMenu key into a `contextmenu` event, so the key is handled
 * here and the element's own handler receives a menu event that reads as keyboard-opened.
 * Preventing the key keeps other platforms from opening the menu a second time.
 */
export function openContextMenuFromKeyboard(
  event: Pick<KeyboardEvent, "key" | "shiftKey" | "preventDefault"> & {
    readonly currentTarget: Element;
  },
): void {
  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
  event.preventDefault();
  const bounds = event.currentTarget.getBoundingClientRect();
  const menu = new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: bounds.left,
    clientY: bounds.bottom,
  });
  keyboardContextMenus.add(menu);
  event.currentTarget.dispatchEvent(menu);
}
