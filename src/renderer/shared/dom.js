// Small DOM helpers shared by every feature.
import { errorText } from "../api.js";

export const $ = (sel) => document.querySelector(sel);
export const $$ = (sel) => [...document.querySelectorAll(sel)];

/** Creates an element with properties and children (null children are skipped). */
export const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
};

/** Shows or hides an element by selector. */
export const show = (sel, on) => $(sel).classList.toggle("hidden", !on);

/** Shows an error in a notice box, or hides the box when err is null. */
export function showError(box, err) {
  box.textContent = err ? errorText(err) : "";
  box.classList.toggle("hidden", !err);
}
