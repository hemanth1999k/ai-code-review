/** Loads settings saved by the guided setup into process.env when the server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { applySettings } = await import("./lib/settings");
    applySettings();
  }
}
