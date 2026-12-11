// The one way the page talks to the main process: window.api, exposed by preload.js.
// Nothing else calls window.api directly.
export const api = window.api;

/** An IPC error's message without Electron's "Error invoking remote method" prefix. */
export const errorText = (e) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
