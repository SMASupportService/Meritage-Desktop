// When the updater checks again. No Electron here.
const CHECK_EVERY_MS = 60 * 60_000;
const FOCUS_GAP_MS = 10 * 60_000; // coming back to the window doesn't check more often than this

/** Whether coming back to the app should check for an update. */
const dueForCheck = (checkedAt, now = Date.now()) => !checkedAt || now - checkedAt >= FOCUS_GAP_MS;

module.exports = { CHECK_EVERY_MS, FOCUS_GAP_MS, dueForCheck };
