// Top-right clock: shows the device's local date and time, in the device's own locale and time zone.
import { $ } from "../shared/dom.js";

const fmt = new Intl.DateTimeFormat(undefined, {
  weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
});

export function initClock() {
  const el = $("#clock");
  if (!el) return;
  const tick = () => {
    const now = new Date();
    el.textContent = fmt.format(now);
    el.dateTime = now.toISOString();
    setTimeout(tick, 1000 - (now.getMilliseconds() % 1000)); // land on each second boundary
  };
  tick();
}
