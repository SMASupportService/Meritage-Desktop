// CRM sign-in for the whole app: the sign-in screen shown first, and the account block in the
// sidebar. Until the user signs in, the rest of the app is hidden here and locked in the main
// process (ipc.js only answers the sign-in calls).
import { api, errorText } from "../../api.js";
import { $, el, show, showError } from "../../shared/dom.js";

let current = null; // last crm status
let handlers = { onSignedIn: () => {}, onSignedOut: () => {} };

/** The Environment list on the sign-in form; keeps the user's choice once they've made one. */
function fillEnvironments(status) {
  const select = $("#crmEnvironment");
  const chosen = select.value || status.environment;
  select.replaceChildren(...status.environments.map((e) => el("option", { value: e.id, textContent: e.label })));
  select.value = chosen;
  showEnvironmentUrl();
}

function showEnvironmentUrl() {
  const env = current?.environments.find((e) => e.id === $("#crmEnvironment").value);
  $("#crmEnvironmentUrl").textContent = env?.baseUrl ?? "";
}

/** Shows the sign-in screen (locking the app), with an optional message. */
export function showSignIn(status, message = null) {
  current = status;
  document.body.classList.add("signed-out");
  show("#crmLoginForm", true);
  show("#loginChecking", false);
  fillEnvironments(status);
  showError($("#loginError"), message);
  $("#crmLoginForm").email.focus();
}

/** Unlocks the app and fills in the sidebar account block. */
function enterApp(status) {
  current = status;
  document.body.classList.remove("signed-out");
  const u = status.user ?? {};
  const env = status.environments.find((e) => e.id === status.environment);
  $("#userName").textContent = u.name ?? u.email ?? "Signed in";
  $("#userName").title = u.email ?? "";
  $("#userEnv").textContent = env ? `CRM: ${env.label}` : "CRM";
  $("#userEnv").title = status.baseUrl ?? "";
  handlers.onSignedIn(status);
}

/** The CRM ended the sign-in (expired or revoked): back to the sign-in screen. */
export async function sessionEnded() {
  handlers.onSignedOut();
  showSignIn(await api.crmStatus(), "Your CRM sign-in has ended. Sign in again.");
}

/** At startup: check the saved sign-in with the CRM, then open the app or the sign-in screen. */
export async function start() {
  show("#crmLoginForm", false);
  show("#loginChecking", true);
  const status = await api.crmVerify();
  if (status.signedIn) return enterApp(status);
  showSignIn(status);
}

export function initAuth({ onSignedIn, onSignedOut }) {
  handlers = { onSignedIn, onSignedOut };
  $("#crmEnvironment").addEventListener("change", showEnvironmentUrl);
  $("#crmLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    $("#crmLoginBtn").disabled = true;
    try {
      const status = await api.crmLogin({ environment: f.environment.value, email: f.email.value, password: f.password.value });
      f.password.value = "";
      showError($("#loginError"), null);
      enterApp(status);
    } catch (err) {
      showError($("#loginError"), errorText(err)); // the form keeps what was typed
    } finally {
      $("#crmLoginBtn").disabled = false;
    }
  });
  $("#signOut").addEventListener("click", async () => {
    const status = await api.crmLogout();
    handlers.onSignedOut();
    showSignIn(status);
  });
}
