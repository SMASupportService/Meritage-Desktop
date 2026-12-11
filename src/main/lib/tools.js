// Pure rules for installing the required tools.

/** winget's --override string can't quote, so the new server's password is kept to safe characters. */
function checkPgPassword(password) {
  if (!/^[A-Za-z0-9._-]{8,64}$/.test(password ?? "")) {
    throw new Error("Choose a password of at least 8 characters, using only letters, digits, dot, dash and underscore.");
  }
}

/** The connection string for a PostgreSQL server installed by the app. */
const localPgUrl = (password) => `postgres://postgres:${encodeURIComponent(password)}@localhost:5432/bluebook`;

/** Whether Ollama's model list includes the model (Ollama adds ":latest" to untagged names). */
const hasModel = (models, model) => !!models && (models.includes(model) || models.includes(`${model}:latest`));

module.exports = { checkPgPassword, localPgUrl, hasModel };
