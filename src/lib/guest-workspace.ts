import { useSyncExternalStore } from "react";

const sessionKey = "nexnote:guest-workspace";
const sessionEvent = "nexnote:guest-workspace-changed";

function subscribe(onChange: () => void) {
  window.addEventListener(sessionEvent, onChange);
  return () => window.removeEventListener(sessionEvent, onChange);
}

function readGuestWorkspace() {
  try {
    return window.sessionStorage.getItem(sessionKey) === "active";
  } catch {
    return false;
  }
}

export function useGuestWorkspace() {
  return useSyncExternalStore<boolean | null>(subscribe, readGuestWorkspace, () => null);
}

export function startGuestWorkspace() {
  try {
    window.sessionStorage.setItem(sessionKey, "active");
    window.dispatchEvent(new Event(sessionEvent));
    return true;
  } catch {
    return false;
  }
}

export function clearGuestWorkspace() {
  try {
    window.sessionStorage.removeItem(sessionKey);
    window.dispatchEvent(new Event(sessionEvent));
  } catch {
    // Storage may be disabled by the browser.
  }
}
