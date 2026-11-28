// Runs in the head before first paint on facility-specific pages.
(function () {
  const root = document.documentElement;
  root.dataset.facilityState = "loading";
  if (/\/member-(dashboard|training|habits|goals|history|leaderboards)(?:\.html)?$/.test(window.location.pathname)) {
    root.dataset.memberState = "loading";
  }

  // This head script handles clicks before the page's bottom scripts finish
  // loading. Existing page handlers remain the fallback if this script fails.
  let logoutPending = false;
  document.addEventListener("click", async event => {
    const button = event.target?.closest?.("button[data-early-logout]");
    if (!button) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (logoutPending) return;
    logoutPending = true;
    const label = button.textContent;
    button.disabled = true;
    button.textContent = "Signing Out…";
    try {
      if (document.readyState === "loading") {
        await new Promise(resolve => document.addEventListener("DOMContentLoaded", resolve, { once: true }));
      }
      if (!window.AppFeedback?.signOut) throw new Error("Sign-out could not load. Reload the page and try again.");
      if (await window.AppFeedback.signOut()) window.location.href = "login.html";
    } catch (error) {
      const notice = document.createElement("p");
      notice.setAttribute("role", "alert");
      notice.className = "auth-message error-message";
      notice.textContent = error.message || "Could not sign out. Please try again.";
      document.body.prepend(notice);
    } finally {
      button.disabled = false;
      button.textContent = label;
      logoutPending = false;
    }
  }, true);
  try {
    const selected = new URLSearchParams(window.location.search).get("facility_id")
      || window.sessionStorage.getItem("ripcity:selected-facility-id");
    const appearance = JSON.parse(window.sessionStorage.getItem("facility:appearance") || "null");
    if (!selected || appearance?.id !== selected) return;
    window.FacilityAppearance?.apply({ appearance_settings: appearance.appearance, secondary_color: appearance.secondary });
    if (["midnight", "slate", "forest"].includes(appearance.theme)) {
      root.dataset.facilityTheme = appearance.theme;
    }
    for (const key of ["--facility-primary", "--facility-secondary", "--accent", "--accent-soft", "--accent-ink"]) {
      const value = appearance.colors?.[key];
      if (typeof value === "string" && /^(#[0-9a-f]{6}|rgba\([\d.,\s]+\))$/i.test(value)) {
        root.style.setProperty(key, value);
      }
    }
  } catch { /* Fall back to the neutral shell if storage is unavailable. */ }
})();
