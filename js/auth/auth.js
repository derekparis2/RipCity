const LEGAL_ACKNOWLEDGMENT_VERSION = "2026-10-25";
let signupCoachInviteCode = "";
let signupCoachInvite = null;
let signupAdminInviteCode = "";
let signupAdminInvite = null;
let signupFacility = null;
let signupInProgress = false;
let loginInProgress = false;
let signupExpectedSessionUserId = null;
const AUTH_REQUEST_TIMEOUT_MS = 15000;
let currentAuthAttempt = null;

// This file is only for public auth pages:
// signup.html, login.html, and pending.html.
// Coach approval logic lives in coach-approvals.js.

function getCurrentPage() {
  const page = window.location.pathname.split("/").pop() || "index";
  return page.replace(/\.html$/, "");
}

function createAuthAttempt(type) {
  const randomPart = window.crypto?.randomUUID?.().slice(0, 8)
    || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  currentAuthAttempt = {
    id: randomPart.toUpperCase(),
    type,
    stage: "started",
    startedAt: new Date().toISOString()
  };
  window.__ripCityLastAuthAttempt = currentAuthAttempt;
  return currentAuthAttempt;
}

function setAuthStage(stage) {
  if (currentAuthAttempt) currentAuthAttempt.stage = stage;
}

function isInvalidLoginError(error) {
  const code = String(error?.code || error?.error_code || '').toLowerCase();
  const message = [error?.message, error?.error_description].filter(Boolean).join(' ');
  return ['invalid_credentials', 'invalid_login_credentials'].includes(code)
    || /invalid login credentials|invalid (?:email|username)(?:,? (?:or|and))? (?:or )?password|incorrect password|wrong password/i.test(message);
}

function isAuthConnectionError(error) {
  const status = Number(error?.status || 0);
  return status === 0 && (
    error?.name === 'AuthRetryableFetchError'
    || /^(?:load failed|failed to fetch|fetch failed|network request failed)[.!]?$/i.test(String(error?.message || '').trim())
    || /networkerror.*fetch|network connection.*lost|network.*offline/i.test(String(error?.message || ''))
  );
}

function getAuthReference(error) {
  const message = String(error?.message || "");
  const code = String(error?.code || "");
  const status = Number(error?.status || 0);
  const isExpectedAuthError = (
    isInvalidLoginError(error)
    || isAuthConnectionError(error)
    || code === "user_already_exists"
    || code === "over_email_send_rate_limit"
    || status === 429
    || /invalid login credentials|no account found for that username|already (registered|exists)|rate limit|too many requests|email.*limit/i.test(message)
  );
  if (isExpectedAuthError) return "";

  const attempt = currentAuthAttempt;
  if (!attempt) return "";
  const stage = error?.authStage || attempt.stage || "unknown";
  return ` Reference ${attempt.id} (${stage}).`;
}

async function runAuthStage(stage, operation) {
  setAuthStage(stage);
  try {
    return await operation();
  } catch (error) {
    error.authStage ||= stage;
    throw error;
  }
}

async function recoverAuthenticatedUser(expectedEmail = "") {
  // A timed-out fetch is not cancelled by Promise.race. Give the Supabase
  // client a moment to receive a late successful response before telling the
  // user to submit again.
  await new Promise(resolve => window.setTimeout(resolve, 600));
  const { data, error } = await db.auth.getSession();
  if (error) return null;
  const user = data.session?.user || null;
  if (user && expectedEmail && normalizeEmail(user.email || "") !== normalizeEmail(expectedEmail)) {
    return null;
  }
  return user;
}

function showMessage(elementId, message, isError = false) {
  const element = document.getElementById(elementId);
  if (window.AppFeedback) { window.AppFeedback.show(element, message, isError, { key: elementId }); return; }
  if (!element) return;

  element.textContent = message;
  element.classList.toggle("error-message", isError);
}

function withAuthTimeout(request, message, timeoutMs = AUTH_REQUEST_TIMEOUT_MS) {
  let timeoutId;
  const timeout = new Promise((resolve, reject) => {
    timeoutId = window.setTimeout(() => {
      const error = new Error(message || "The app took too long to respond.");
      error.code = "request_timeout";
      reject(error);
    }, timeoutMs);
  });

  return Promise.race([Promise.resolve(request), timeout])
    .finally(() => window.clearTimeout(timeoutId));
}

function getAuthErrorMessage(error, fallbackMessage) {
  const message = String(error?.message || "");
  const code = String(error?.code || "");
  const status = Number(error?.status || 0);

  if (
    status === 429
    || code === "over_email_send_rate_limit"
    || /rate limit|too many requests|email.*limit/i.test(message)
  ) {
    return "Too many account emails were requested. Wait about an hour, then try again. If you already created an account, use Log In instead.";
  }

  if (code === "request_timeout") {
    return "The app took too long to respond. Check your connection, then try again. Your first request may still have finished.";
  }

  if (isInvalidLoginError(error)) {
    return "The email, username, or password is incorrect.";
  }

  if (isAuthConnectionError(error)) {
    return "Could not connect. Check your internet connection and try again.";
  }

  if (code === "user_already_exists" || /already (registered|exists)/i.test(message)) {
    return "An account already exists for that email. Use the same password to finish signup, or log in.";
  }

  return message || fallbackMessage;
}

function setFormSubmitState(formId, disabled, busyLabel, idleLabel) {
  const button = document.querySelector(`#${formId} button[type='submit']`);
  if (!button) return;
  button.disabled = disabled;
  button.textContent = disabled ? busyLabel : idleLabel;
}

async function getCurrentUserProfile(userId) {
  const { data, error } = await withAuthTimeout(
    db
      .from("profiles")
      .select(`
        id,
        email,
        full_name,
        global_role,
        facility_members:facility_members!facility_members_profile_id_fkey (
          id,
          role,
          status,
          program_key,
          facility_id
        )
      `)
      .eq("id", userId)
      .single(),
    "Loading the account profile took too long."
  );

  if (error) throw error;
  return data;
}

async function getCurrentLegalAcceptance() {
  const { data, error } = await withAuthTimeout(
    db.rpc("get_current_legal_acceptance"),
    "Checking the current terms took too long."
  );
  if (error) throw error;
  if (!data?.length) throw new Error("Current legal documents are not configured.");
  return data[0];
}

function getLegalConsentUrl(nextPage = "") {
  const safeNext = String(nextPage || "").replace(/^\/+/, "");
  const params = new URLSearchParams();
  const facilitySlug = getCurrentFacilitySlug();
  if (facilitySlug) params.set("facility", facilitySlug);
  if (safeNext) params.set("next", safeNext);
  const query = params.toString();
  return `legal-consent.html${query ? `?${query}` : ""}`;
}

function chooseAuthMembership(memberships) {
  const selectedId = window.sessionStorage.getItem("ripcity:selected-facility-id");
  // Pending invited memberships take precedence until the destination approves.
  return memberships.find(row => row.facility_id === selectedId) ||
    memberships.find(row => row.status === "approved") || memberships[0] || null;
}

async function routePlatformOwnerWithoutFacility(membership) {
  if (membership?.status === "approved") return false;
  const { data: isOwner, error } = await withAuthTimeout(
    db.rpc("current_user_is_platform_owner"), "Checking platform access took too long."
  );
  if (error) throw error;
  if (!isOwner) return false;
  window.location.replace("platform.html");
  return true;
}

async function redirectByProfile(userId, options = {}) {
  if (!options.skipLegalCheck) {
    const legalStatus = await getCurrentLegalAcceptance();
    if (!legalStatus.accepted) {
      window.location.href = getLegalConsentUrl();
      return;
    }
  }

  if (options.preferPlatform !== false) {
    const { data: isOwner, error } = await withAuthTimeout(db.rpc("current_user_is_platform_owner"), "Checking platform access took too long.");
    if (error) throw error;
    if (isOwner) { window.location.href = "platform.html"; return; }
  }

  const profile = await getCurrentUserProfile(userId);
  const memberships = profile.facility_members ||
    profile["facility_members!facility_members_profile_id_fkey"] || [];
  if (memberships.filter(row => row.status === "approved").length > 1 && !window.sessionStorage.getItem("ripcity:selected-facility-id")) {
    window.location.href = "facility-select.html";
    return;
  }
  const membership = chooseAuthMembership(memberships);

  if (await routePlatformOwnerWithoutFacility(membership)) return;
  if (!membership || membership.status !== "approved") {
    window.location.href = getFacilityPendingUrl();
    return;
  }

  if (membership.role === "coach" || membership.role === "admin") {
    window.location.href = "coach-dashboard.html";
    return;
  }

  // Athletes and H2K members share the member dashboard. Program-specific
  // program-specific profile fields are enabled from member profile data.
  window.location.href = "member-dashboard.html";
}

function getPasswordRedirectUrl() {
  return `${window.location.origin}/${getFacilityPageUrl("set-password.html")}`;
}

function getAuthLinkHash() {
  return window.__ripAuthHash || window.location.hash || "";
}

function shouldHandlePasswordLink() {
  const params = new URLSearchParams(getAuthLinkHash().replace(/^#/, ""));
  return (
    params.has("access_token") &&
    ["invite", "recovery"].includes(String(params.get("type") || "").toLowerCase())
  );
}

function normalizeUsername(value) {
  return value.trim().replace(/^@/, "").toLowerCase();
}

function normalizeEmail(value) {
  return value.trim().toLowerCase();
}

function getSignupFacilitySlug() {
  const params = new URLSearchParams(window.location.search);
  return String(params.get("facility") || "").trim().toLowerCase();
}

function getCurrentFacilitySlug() {
  return String(
    document.documentElement.dataset.facilitySlug
      || signupFacility?.facility_slug
      || signupCoachInvite?.facility_slug
      || signupAdminInvite?.facility_slug
      || getSignupFacilitySlug()
      || ""
  ).trim().toLowerCase();
}

function getFacilityPageUrl(page, facilitySlug = getCurrentFacilitySlug()) {
  if (!facilitySlug) return page;
  const separator = page.includes("?") ? "&" : "?";
  return `${page}${separator}facility=${encodeURIComponent(facilitySlug)}`;
}

function getFacilityPendingUrl(facilitySlug = getCurrentFacilitySlug()) {
  return getFacilityPageUrl("pending.html", facilitySlug);
}

function getFacilityLoginUrl(facilitySlug) {
  return "login.html";
}

function getFacilitySignupUrl(facilitySlug) {
  return `signup.html?facility=${encodeURIComponent(facilitySlug || "rip-city")}`;
}

function getFacilityInitials(name) {
  return String(name || "Facility")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(word => word[0])
    .join("")
    .toUpperCase();
}

function applyPublicFacilityBranding(configuration) {
  if (!configuration) return;

  window.FacilityAppearance?.apply(configuration);
  const facilityName = configuration.facility_name || configuration.name || "Facility";
  const facilitySlug = configuration.facility_slug || configuration.slug || "";
  const logoUrl = configuration.logo_url || "";

  document.documentElement.style.setProperty("--facility-primary", configuration.primary_color || "#69b7ff");
  document.documentElement.style.setProperty("--facility-secondary", configuration.secondary_color || "#f7f7f7");
  document.documentElement.dataset.facilitySlug = facilitySlug;
  const primary = configuration.primary_color || "#69b7ff";
  document.documentElement.style.setProperty("--accent", primary);
  if (/^#[0-9a-f]{6}$/i.test(primary)) {
    const rgb = [1,3,5].map(offset => parseInt(primary.slice(offset, offset + 2), 16));
    document.documentElement.style.setProperty("--accent-soft", `rgba(${rgb.join(",")}, .12)`);
    const linear = rgb.map(value => { const channel = value / 255; return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4; });
    const luminance = linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
    document.documentElement.style.setProperty("--accent-ink", luminance > .179 ? "#000000" : "#ffffff");
  }

  document.documentElement.dataset.facilityState = "ready";
  document.documentElement.dataset.facilityTheme = ["midnight", "slate", "forest"].includes(configuration.ui_theme) ? configuration.ui_theme : "midnight";

  document.querySelectorAll(".auth-brand h1").forEach(element => {
    element.textContent = facilityName.toUpperCase();
  });

  document.querySelectorAll(".auth-brand img").forEach(image => {
    const parent = image.parentElement;
    parent?.querySelector(".facility-brand-initials")?.remove();

    if (logoUrl) {
      image.hidden = true;
      image.onload = () => { image.hidden = false; };
      image.onerror = () => { image.hidden = true; };
      image.src = logoUrl;
      image.alt = `${facilityName} logo`;
      if (image.complete && image.naturalWidth > 0) image.hidden = false;
      return;
    }

    if (facilitySlug === "rip-city") {
      image.src = "assets/rip-city-logo.png";
      image.alt = `${facilityName} logo`;
      image.hidden = false;
      return;
    }

    image.hidden = true;
    const initials = document.createElement("span");
    initials.className = "facility-brand-initials";
    initials.textContent = getFacilityInitials(facilityName);
    initials.setAttribute("aria-label", facilityName);
    parent?.prepend(initials);
  });

  const pageTitles = {
    login: "Login",
    signup: "Signup",
    pending: "Account Access",
    "legal-consent": "Account Review",
    "set-password": "Set Password",
    "reset-password": "Reset Password"
  };
  document.title = `${facilityName} ${pageTitles[getCurrentPage()] || "Account"}`;
}

function getEnabledSignupPrograms() {
  return (signupFacility?.programs || []).filter(program => program.enabled !== false);
}

function applySignupProgramConfiguration() {
  const enabledPrograms = getEnabledSignupPrograms();
  const container = document.getElementById("signup-member-type-grid");
  container.replaceChildren();
  enabledPrograms.forEach((program, index) => {
    const card = document.createElement("label"); card.className = "member-type-card"; card.dataset.signupProgram = program.program_key;
    const input = document.createElement("input"); input.type = "radio"; input.name = "member-type"; input.value = program.program_key; input.checked = index === 0;
    input.addEventListener("change", handleSignupMemberTypeChange);
    const name = document.createElement("span"); name.textContent = program.display_name;
    const detail = document.createElement("small"); detail.textContent = program.profile_type === "athlete" ? "Athlete registration" : "Member registration";
    card.append(input,name,detail); container.append(card);
  });

  const selected = document.querySelector("input[name='member-type']:checked:not(:disabled)");
  if (!selected) {
    const firstEnabled = document.querySelector("input[name='member-type']:not(:disabled)");
    if (firstEnabled) firstEnabled.checked = true;
  }
}

async function loadSignupFacility() {
  const registrationCode = new URLSearchParams(window.location.search).get("code");
  const { data, error } = await withAuthTimeout(
    registrationCode ? db.rpc("lookup_registration_facility", {p_code:registrationCode}) : db.rpc("lookup_signup_facility", { p_facility_slug: getSignupFacilitySlug() }),
    "Loading the signup facility took too long."
  );
  if (error) throw error;
  if (!data) throw new Error("Ask your facility for a valid registration link.");

  signupFacility = data;
  applyPublicFacilityBranding(signupFacility);
  applySignupProgramConfiguration();

  const facilityName = signupFacility.facility_name || "the facility";
  document.getElementById("signup-eyebrow").textContent = `JOIN ${facilityName.toUpperCase()}`;
  document.getElementById("signup-description").textContent =
    `After signing up, a ${facilityName} administrator will assign your training group and approve your account.`;
  const loginLink = document.getElementById("signup-login-link");
  if (loginLink) loginLink.href = getFacilityLoginUrl(signupFacility.facility_slug);
}

async function loadLoginFacility() {
  // Login is intentionally neutral. Registration links carry facility context.
  document.documentElement.dataset.facilityState = "ready";
}

async function loadSignedInFacilityBranding(userId) {
  try {
    const profile = await getCurrentUserProfile(userId);
    const memberships = profile.facility_members ||
      profile["facility_members!facility_members_profile_id_fkey"] || [];
    const membership = chooseAuthMembership(memberships);
    if (!membership?.facility_id) return false;

    const { data: facility, error: facilityError } = await withAuthTimeout(
      db.from("facilities").select("slug").eq("id", membership.facility_id).single(),
      "Loading facility details took too long."
    );
    if (facilityError || !facility?.slug) return false;

    const { data: configuration, error: configurationError } = await withAuthTimeout(
      db.rpc("lookup_signup_facility", { p_facility_slug: facility.slug }),
      "Loading facility details took too long."
    );
    if (configurationError || !configuration) return false;

    applyPublicFacilityBranding(configuration);
    return true;
  } catch (error) {
    console.warn("Could not load signed-in facility branding.", error);
    return false;
  }
}

async function loadAuthPageFacilityBranding(userId = "") {
  if (userId && await loadSignedInFacilityBranding(userId)) return;
  try {
    await loadLoginFacility();
  } catch (error) {
    // Branding must never prevent account recovery or status checks.
    console.warn("Could not load public facility branding.", error);
  }
}

function showSessionActions(page, user, allowRegistration = false) {
  const form = document.getElementById(`${page}-form`);
  let panel = document.getElementById(`${page}-session-actions`);
  if (!panel) {
    panel = document.createElement("div");
    panel.id = `${page}-session-actions`;
    panel.className = "auth-session-actions";
    form.before(panel);
  }
  panel.replaceChildren();
  if (user) {
    const identity = document.createElement("p");
    identity.textContent = `You are already signed in as ${user.email || "your current account"}.`;
    panel.append(identity);
    const account = document.createElement("button");
    account.type = "button"; account.className = "primary-btn full-btn";
    account.textContent = "Go to my account";
    account.addEventListener("click", async () => {
      account.disabled = true;
      try { await redirectByProfile(user.id, { preferPlatform: true }); }
      catch (error) { showMessage(`${page}-message`, error.message || "Could not open your account. Try again.", true); }
      finally { account.disabled = false; }
    });
    panel.append(account);
    if (allowRegistration) {
      const useAccount = document.createElement("button");
      useAccount.type = "button"; useAccount.className = "outline-btn full-btn";
      useAccount.textContent = "Continue registration with this account";
      useAccount.addEventListener("click", async () => {
        useAccount.disabled = true;
        try {
          const { data: profile, error } = await withAuthTimeout(db.from("profiles").select("email,full_name,username").eq("id", user.id).single(), "Loading your account took too long.");
          if (error) throw error;
          for (const [field, value] of [["email", user.email || profile.email], ["full-name", profile.full_name], ["username", profile.username]]) {
            const input = document.getElementById(`signup-${field}`);
            input.value = value || "";
            input.readOnly = field === "email" || field === "username";
          }
          for (const field of ["password", "confirm-password"]) {
            const input = document.getElementById(`signup-${field}`);
            input.value = ""; input.required = false; input.disabled = true; input.parentElement.hidden = true;
          }
          signupExpectedSessionUserId = user.id;
          panel.hidden = true;
          await setupSignupPage(true);
        } catch (error) { showMessage("signup-message", error.message || "Could not prepare registration.", true); }
        finally { useAccount.disabled = false; }
      });
      panel.append(useAccount);
    }
  }
  const signOut = document.createElement("button");
  signOut.type = "button"; signOut.className = "outline-btn full-btn";
  signOut.textContent = "Sign out and use another account";
  signOut.addEventListener("click", async () => {
    signOut.disabled = true;
    try {
      const { error } = await withAuthTimeout(db.auth.signOut(), "Signing out took too long. Try again.");
      if (error) throw error;
      window.location.reload(); // Retain facility-code and invitation parameters.
    } catch (error) { showMessage(`${page}-message`, error.message || "Could not sign out. Try again.", true); }
    finally { signOut.disabled = false; }
  });
  panel.append(signOut);
  if (!user) {
    const retry = document.createElement("button");
    retry.type = "button"; retry.className = "outline-btn full-btn";
    retry.textContent = "Retry account check";
    retry.addEventListener("click", () => window.location.reload());
    panel.append(retry);
  }
}

async function setupLoginPage() {
  const form = document.getElementById("login-form");
  const recoveryFooter = document.getElementById("forgot-password-btn")?.closest(".auth-footer");
  if (recoveryFooter) recoveryFooter.hidden = true;
  form.hidden = true;
  showMessage("login-message", "Checking your session...");
  try {
    const { data, error } = await withAuthTimeout(db.auth.getSession(), "Checking your session took too long.");
    if (error) throw error;
    if (data.session?.user) {
      showSessionActions("login", data.session.user);
      showMessage("login-message", "Already signed in. Opening your account...");
      await redirectByProfile(data.session.user.id, { preferPlatform: true });
      return;
    }
    form.hidden = false;
    if (recoveryFooter) recoveryFooter.hidden = false;
    showMessage("login-message", "");
  } catch (error) {
    showMessage("login-message", error.message || "Could not check your account. Try again or sign out.", true);
    if (!document.getElementById("login-session-actions")) showSessionActions("login", null);
    return;
  }
  if (!form.dataset.handlersBound) {
    form.dataset.handlersBound = "true";
    form.addEventListener("submit", handleLogin);
    document.getElementById("forgot-password-btn").addEventListener("click", handleForgotPassword);
  }
  try { await loadLoginFacility(); }
  catch (error) { console.warn("Could not load facility login branding.", error); }
}

function isEmailIdentifier(value) {
  return value.includes("@");
}

async function resolveLoginEmail(identifier) {
  const normalizedIdentifier = identifier.trim();

  if (isEmailIdentifier(normalizedIdentifier)) {
    return normalizedIdentifier;
  }

  const { data, error } = await withAuthTimeout(
    db.rpc("resolve_login_identifier", {
      login_identifier: normalizeUsername(normalizedIdentifier)
    }),
    "Looking up that username took too long."
  );

  if (error) throw error;
  if (!data) throw new Error("No account found for that username.");

  return data;
}

async function getSignupUser({ email, password, fullName, allowExistingAccount, legalAcknowledgment }) {
  if (allowExistingAccount) {
    const { data: sessionData, error: sessionError } = await withAuthTimeout(
      db.auth.getSession(),
      "Checking the current account took too long."
    );
    if (sessionError) throw sessionError;

    const sessionUser = sessionData.session?.user;
    if (sessionUser) {
      if (normalizeEmail(sessionUser.email || "") !== normalizeEmail(email)) {
        throw new Error("Log out of the current account before using this staff invite.");
      }

      const { data: updatedUserData, error: updateUserError } = await withAuthTimeout(
        db.auth.updateUser({ data: legalAcknowledgment }),
        "Updating the current account took too long."
      );
      if (updateUserError) throw updateUserError;
      return updatedUserData.user || sessionUser;
    }
  }

  const { data: authData, error: authError } = await withAuthTimeout(
    db.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          ...legalAcknowledgment
        }
      }
    }),
    "Creating the account took too long."
  );

  const existingAccountResponse = allowExistingAccount && (
    authError?.code === "user_already_exists"
    || /already (registered|exists)/i.test(authError?.message || "")
    || Boolean(
      authData?.user
      && Array.isArray(authData.user.identities)
      && authData.user.identities.length === 0
    )
  );

  if (authError && !existingAccountResponse) throw authError;
  if (authData?.session?.user) return authData.session.user;

  // Supabase intentionally returns no session when signUp is called for an
  // existing account. A coach whose first invite claim was interrupted can
  // prove ownership with the same password and resume using a fresh link.
  if (existingAccountResponse) {
    const { data: loginData, error: loginError } = await withAuthTimeout(
      db.auth.signInWithPassword({ email, password }),
      "Resuming the existing account took too long."
    );

    if (loginError) throw loginError;
    if (!loginError && loginData.user) {
      const { data: updatedUserData, error: updateUserError } = await withAuthTimeout(
        db.auth.updateUser({ data: legalAcknowledgment }),
        "Updating the existing account took too long."
      );
      if (updateUserError) throw updateUserError;
      return updatedUserData.user || loginData.user;
    }
  }

  return null;
}

async function ensureSignupProfile({ user, email, fullName, username }) {
  const { data: existingProfile, error: existingProfileError } = await db
    .from("profiles")
    .select("id, email, username")
    .eq("id", user.id)
    .maybeSingle();

  if (existingProfileError) throw existingProfileError;

  if (existingProfile) {
    if (
      normalizeEmail(existingProfile.email || "") !== normalizeEmail(email)
      || normalizeUsername(existingProfile.username || "") !== username
    ) {
      throw new Error("Use the email and username already saved for this account.");
    }
    return;
  }

  const { error: profileError } = await db
    .from("profiles")
    .insert({
      id: user.id,
      email,
      full_name: fullName,
      username,
      global_role: "member"
    });

  if (profileError) throw profileError;
}

async function handleSignup(event) {
  event.preventDefault();

  if (signupInProgress) return;
  signupInProgress = true;
  createAuthAttempt("signup");
  setFormSubmitState("signup-form", true, "Creating Account...", "Create Account");

  showMessage("signup-message", "Creating your account...");

  const isCoachSignup = Boolean(signupCoachInviteCode);
  const isAdminSignup = Boolean(signupAdminInviteCode);
  const isStaffSignup = isCoachSignup || isAdminSignup;
  const fullName = document.getElementById("signup-full-name").value.trim();
  const email = document.getElementById("signup-email").value.trim();
  const username = normalizeUsername(document.getElementById("signup-username").value);
  const password = document.getElementById("signup-password").value;
  const confirmPassword = document.getElementById("signup-confirm-password").value;
  const memberType = isStaffSignup
    ? null
    : document.querySelector("input[name='member-type']:checked:not(:disabled)")?.value;

  const sport = document.getElementById("signup-sport").value.trim();
  const position = document.getElementById("signup-position").value.trim();
  const school = document.getElementById("signup-school").value.trim();
  const graduationYear = document.getElementById("signup-grad-year").value;
  const bodyWeight = document.getElementById("signup-body-weight").value;
  const ageBracket = document.querySelector("input[name='signup-age-bracket']:checked")?.value || "";
  const guardianPermissionConfirmed = ageBracket === "13_to_17";
  const legalTermsConfirmed = document.getElementById("signup-legal-confirmation").checked;
  const legalAcknowledgment = {
    age_bracket: ageBracket,
    age_13_or_older_confirmed: Boolean(ageBracket),
    guardian_permission_confirmed: guardianPermissionConfirmed,
    legal_terms_confirmed: legalTermsConfirmed,
    legal_acknowledgment_version: LEGAL_ACKNOWLEDGMENT_VERSION,
    legal_acknowledged_at: new Date().toISOString()
  };
  let coachProfileReady = false;

  try {
    if (signupExpectedSessionUserId) {
      const { data, error } = await withAuthTimeout(db.auth.getSession(), "Checking the registration account took too long.");
      if (error) throw error;
      if (data.session?.user?.id !== signupExpectedSessionUserId) throw new Error("Your signed-in account changed. Reload this registration link before continuing.");
    }
    if (!ageBracket || !legalTermsConfirmed) {
      showMessage("signup-message", "Choose your age confirmation and accept the Terms and Privacy Policy.", true);
      return;
    }

    if (password !== confirmPassword) {
      showMessage("signup-message", "Passwords must match.", true);
      return;
    }

    if (!username) {
      showMessage("signup-message", "Username is required.", true);
      return;
    }

    const existingUsernameEmail = await runAuthStage("username-check", () => resolveLoginEmail(username)).catch(error => {
      if (/No account found/i.test(error.message || "")) return null;
      throw error;
    });

    if (
      existingUsernameEmail
      && normalizeEmail(existingUsernameEmail) !== normalizeEmail(email)
    ) {
      showMessage(
        "signup-message",
        "That username belongs to an existing profile. Log in to that account or choose another username.",
        true
      );
      return;
    }

    if (isStaffSignup && !(isAdminSignup ? signupAdminInvite : signupCoachInvite)) {
      showMessage("signup-message", "This staff invite is invalid, expired, or has already been used.", true);
      return;
    }

    if (!isStaffSignup && (!signupFacility || !memberType)) {
      showMessage("signup-message", "This facility is not currently accepting member signups.", true);
      return;
    }

    let user;
    try {
      user = await runAuthStage("create-auth-account", () => getSignupUser({
        email,
        password,
        fullName,
        allowExistingAccount: true,
        legalAcknowledgment
      }));
    } catch (error) {
      if (error.code !== "request_timeout") throw error;
      user = await recoverAuthenticatedUser(email);
      if (!user) throw error;
    }

    if (!user) {
      showMessage(
        "signup-message",
        "Account created. Check your email to confirm your account, then log in.",
        false
      );
      return;
    }

    const { error: legalAcceptanceError } = await runAuthStage("save-legal-acceptance", () => withAuthTimeout(
      db.rpc("record_current_legal_acceptance", {
        p_age_bracket: ageBracket,
        p_guardian_permission_confirmed: guardianPermissionConfirmed,
        p_legal_terms_confirmed: legalTermsConfirmed
      }),
      "Saving the legal acceptance took too long."
    ));
    if (legalAcceptanceError) throw legalAcceptanceError;

    if (isStaffSignup) {
      await ensureSignupProfile({ user, email, fullName, username });
      coachProfileReady = true;

      const claimRpc = isAdminSignup ? "claim_platform_admin_invite" : "claim_coach_invite";
      const claimArgs = isAdminSignup
        ? { claim_invite_code: signupAdminInviteCode }
        : { claim_invite_code: signupCoachInviteCode };
      const { data: claimedInvite, error: claimError } = await withAuthTimeout(
        db.rpc(claimRpc, claimArgs),
        "Claiming the staff invite took too long."
      );

      if (claimError) throw claimError;
      if (!claimedInvite?.length) throw new Error("The staff invite could not be claimed.");

      const inviteConfiguration = isAdminSignup ? signupAdminInvite : signupCoachInvite;
      window.sessionStorage.setItem("ripcity:selected-facility-id", claimedInvite[0].facility_id);
      window.location.href = getFacilityPendingUrl(inviteConfiguration.facility_slug);
      return;
    }

    const { data: completedSignup, error: completionError } = await runAuthStage("complete-member-profile", () => withAuthTimeout(
      db.rpc("complete_member_signup", {
        p_full_name: fullName,
        p_username: username,
        p_member_type: memberType,
        p_sport: sport || null,
        p_position: position || null,
        p_school: school || null,
        p_graduation_year: graduationYear ? Number(graduationYear) : null,
        p_body_weight: bodyWeight ? Number(bodyWeight) : null,
        p_facility_slug: signupFacility.facility_slug,
        p_registration_code: new URLSearchParams(window.location.search).get("code") || null
      }),
      "Finishing the facility account took too long."
    ));

    if (completionError) throw completionError;
    if (!completedSignup?.length) throw new Error("The facility account could not be completed.");

    if (completedSignup[0].membership_status === "pending") {
      window.location.href = getFacilityPendingUrl(signupFacility.facility_slug);
      return;
    }

    await redirectByProfile(user.id);
  } catch (error) {
    console.error(error);
    if (isStaffSignup && coachProfileReady) {
      showMessage(
        "signup-message",
        "Your account was saved, but this staff link could not be claimed. Ask for a new link, then use this same email, username, and password.",
        true
      );
      return;
    }
    showMessage(
      "signup-message",
      `${getAuthErrorMessage(error, "Something went wrong while creating your account.")}${getAuthReference(error)}`,
      true
    );
  } finally {
    signupInProgress = false;
    setFormSubmitState("signup-form", false, "Creating Account...", "Create Account");
  }
}

async function handleLogin(event) {
  event.preventDefault();

  if (loginInProgress) return;
  loginInProgress = true;
  createAuthAttempt("login");
  setFormSubmitState("login-form", true, "Logging In...", "Log In");

  showMessage("login-message", "Logging in...");

  const identifier = document.getElementById("login-identifier").value.trim();
  const password = document.getElementById("login-password").value;

  try {
    const email = await runAuthStage("resolve-login", () => resolveLoginEmail(identifier));

    let data;
    try {
      const response = await runAuthStage("password-login", () => withAuthTimeout(
        db.auth.signInWithPassword({ email, password }),
        "Login took too long."
      ));
      if (response.error) throw response.error;
      data = response.data;
    } catch (error) {
      if (error.code !== "request_timeout") throw error;
      const recoveredUser = await recoverAuthenticatedUser(email);
      if (!recoveredUser) throw error;
      data = { user: recoveredUser };
    }

    await runAuthStage("load-destination", () => redirectByProfile(data.user.id, { preferPlatform: true }));
  } catch (error) {
    console.error(error);
    showMessage(
      "login-message",
      `${getAuthErrorMessage(error, "Login failed.")}${getAuthReference(error)}`,
      true
    );
  } finally {
    loginInProgress = false;
    setFormSubmitState("login-form", false, "Logging In...", "Log In");
  }
}

async function handleForgotPassword() {
  const identifier = document.getElementById("login-identifier").value.trim();

  if (!identifier) {
    showMessage("login-message", "Enter your email or username first, then reset your password.", true);
    return;
  }

  showMessage("login-message", "Sending password setup link...");

  try {
    const email = await resolveLoginEmail(identifier);
    const { error } = await db.auth.resetPasswordForEmail(email, {
      redirectTo: getPasswordRedirectUrl()
    });

    if (error) throw error;
    showMessage("login-message", "Check your email for a password setup link.");
  } catch (error) {
    console.error(error);
    showMessage("login-message", error.message || "Could not send password setup link.", true);
  }
}

async function handleSetPassword(event) {
  event.preventDefault();

  const password = document.getElementById("new-password").value;
  const confirmPassword = document.getElementById("confirm-new-password").value;

  if (password !== confirmPassword) {
    showMessage("set-password-message", "Passwords must match.", true);
    return;
  }

  showMessage("set-password-message", "Saving password...");

  try {
    const { data: sessionData } = await db.auth.getSession();

    if (!sessionData.session?.user) {
      showMessage("set-password-message", "This password setup link is expired. Use Forgot password to send a new link.", true);
      return;
    }

    const { data, error } = await db.auth.updateUser({ password });
    if (error) throw error;

    showMessage("set-password-message", "Password saved. Taking you to your account...");
    await redirectByProfile(data.user.id);
  } catch (error) {
    console.error(error);
    showMessage("set-password-message", error.message || "Could not save password.", true);
  }
}

async function setupSetPasswordPage() {
  showMessage("set-password-message", "Checking your password setup link...");

  try {
    const { data } = await db.auth.getSession();

    await loadAuthPageFacilityBranding(data.session?.user?.id);

    if (!data.session?.user) {
      showMessage("set-password-message", "This password setup link is expired. Use Forgot password from the login page to send a new one.", true);
    } else {
      showMessage("set-password-message", "Create a password for your account.");
    }
  } catch (error) {
    console.error(error);
    showMessage("set-password-message", "Could not verify this password setup link.", true);
  }

  document.getElementById("set-password-form").addEventListener("submit", handleSetPassword);
}

async function handlePendingLogout() {
  const loginUrl = getFacilityLoginUrl(getCurrentFacilitySlug());
  if (!await window.AppFeedback.signOut()) return;
  window.location.href = loginUrl;
}

function updateSignupMemberTypeFields() {
  const selected = document.querySelector("input[name='member-type']:checked:not(:disabled)")?.value || "";
  const athleteFields = document.querySelectorAll(".athlete-only");
  const program = signupFacility?.programs?.find(program => program.program_key === selected);
  const isAthlete = program ? program.profile_type === "athlete" : selected === "athlete";

  athleteFields.forEach(field => {
    field.classList.toggle("hidden", !isAthlete);

    field.querySelectorAll("input, select, textarea").forEach(input => {
      input.disabled = !isAthlete;
    });
  });

}

function handleSignupMemberTypeChange() {
  updateSignupMemberTypeFields();
}

function setupAgeChoiceReset() {
  document.querySelectorAll("[data-clear-age-choice]").forEach(button => {
    button.addEventListener("click", () => {
      const groupName = button.dataset.clearAgeChoice;
      document.querySelectorAll(`input[name='${groupName}']`).forEach(input => {
        input.checked = false;
      });
    });
  });
}

function getSafeLegalNextPage() {
  const value = new URLSearchParams(window.location.search).get("next") || "";
  const normalized = value;
  if (!/^[a-z0-9-]+\.html(?:[?#].*)?$/i.test(normalized)) return "";
  if (normalized.toLowerCase().startsWith("legal-consent.html")) return "";
  return normalized;
}

async function continueAfterLegalAcceptance(userId) {
  const nextPage = getSafeLegalNextPage();
  if (nextPage) {
    window.location.href = nextPage;
    return;
  }
  await redirectByProfile(userId, { skipLegalCheck: true, preferPlatform: true });
}

async function handleLegalConsent(event) {
  event.preventDefault();

  const ageBracket = document.querySelector("input[name='legal-age-bracket']:checked")?.value || "";
  const legalTermsConfirmed = document.getElementById("legal-current-documents-confirmation").checked;

  if (!ageBracket || !legalTermsConfirmed) {
    showMessage("legal-consent-message", "Choose your age confirmation and accept the current Terms and Privacy Policy.", true);
    return;
  }

  const submitButton = document.getElementById("legal-consent-submit");
  submitButton.disabled = true;
  submitButton.textContent = "Saving...";
  showMessage("legal-consent-message", "Saving your acceptance...");

  try {
    const { data: sessionData, error: sessionError } = await db.auth.getSession();
    if (sessionError) throw sessionError;
    if (!sessionData.session?.user) {
      window.location.href = "login.html";
      return;
    }

    const guardianPermissionConfirmed = ageBracket === "13_to_17";
    const { data, error } = await db.rpc("record_current_legal_acceptance", {
      p_age_bracket: ageBracket,
      p_guardian_permission_confirmed: guardianPermissionConfirmed,
      p_legal_terms_confirmed: legalTermsConfirmed
    });
    if (error) throw error;

    const acceptance = data?.[0];
    const { error: metadataError } = await db.auth.updateUser({
      data: {
        age_bracket: ageBracket,
        age_13_or_older_confirmed: true,
        guardian_permission_confirmed: guardianPermissionConfirmed,
        legal_terms_confirmed: true,
        legal_acknowledgment_version: `${acceptance?.terms_version || "current"}/${acceptance?.privacy_version || "current"}`,
        legal_acknowledged_at: acceptance?.accepted_at || new Date().toISOString()
      }
    });
    if (metadataError) console.warn("Legal acceptance was saved, but Auth metadata was not refreshed.", metadataError);

    showMessage("legal-consent-message", "Acceptance saved. Returning to your account...");
    await continueAfterLegalAcceptance(sessionData.session.user.id);
  } catch (error) {
    console.error(error);
    showMessage("legal-consent-message", error.message || "Could not save your acceptance.", true);
    submitButton.disabled = false;
    submitButton.textContent = "Accept and Continue";
  }
}

async function setupLegalConsentPage() {
  setupAgeChoiceReset();
  document.getElementById("legal-consent-logout").addEventListener("click", async () => {
    const loginUrl = getFacilityLoginUrl(getCurrentFacilitySlug());
    if (!await window.AppFeedback.signOut()) return;
    window.location.href = loginUrl;
  });

  try {
    const { data: sessionData, error: sessionError } = await db.auth.getSession();
    if (sessionError) throw sessionError;
    if (!sessionData.session?.user) {
      window.location.href = getFacilityLoginUrl(getCurrentFacilitySlug());
      return;
    }

    await loadAuthPageFacilityBranding(sessionData.session.user.id);

    const legalStatus = await getCurrentLegalAcceptance();
    document.getElementById("legal-terms-link").href = legalStatus.terms_path;
    document.getElementById("legal-privacy-link").href = legalStatus.privacy_path;
    document.getElementById("legal-version-detail").textContent =
      `Terms ${legalStatus.terms_version} · Privacy ${legalStatus.privacy_version}`;

    if (legalStatus.accepted) {
      await continueAfterLegalAcceptance(sessionData.session.user.id);
      return;
    }

    document.getElementById("legal-consent-form").addEventListener("submit", handleLegalConsent);
  } catch (error) {
    console.error(error);
    showMessage("legal-consent-message", error.message || "Could not load the current legal documents.", true);
    document.getElementById("legal-consent-submit").disabled = true;
  }
}

function setupMemberTypeToggle() {
  const memberTypeInputs = document.querySelectorAll("input[name='member-type']");

  memberTypeInputs.forEach(input => {
    input.addEventListener("change", handleSignupMemberTypeChange);
  });

  updateSignupMemberTypeFields();
}

function applySignupTypeFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const type = String(params.get("type") || "").toLowerCase();

  if (!signupFacility?.programs?.some(program => program.program_key === type && program.enabled !== false)) return;

  const input = [...document.querySelectorAll("input[name='member-type']:not(:disabled)")].find(input => input.value === type);
  if (!input) return;

  input.checked = true;
  updateSignupMemberTypeFields();
}

function getCoachInviteCodeFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return String(params.get("coach_invite") || "").trim();
}

function getAdminInviteCodeFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return String(params.get("admin_invite") || "").trim();
}

function setSignupSubmitDisabled(disabled) {
  const button = document.querySelector("#signup-form button[type='submit']");
  if (button) button.disabled = disabled;
}

function applyStaffSignupLayout(role = "coach") {
  const isAdmin = role === "admin";
  document.getElementById("signup-eyebrow").textContent = isAdmin ? "JOIN FACILITY LEADERSHIP" : "JOIN COACHING STAFF";
  document.getElementById("signup-title").textContent = isAdmin ? "Create Administrator Account" : "Create Coach Account";
  document.getElementById("signup-member-type-grid").classList.add("hidden");

  document.querySelectorAll(".athlete-only, .member-only").forEach(section => {
    section.classList.add("hidden");
    section.querySelectorAll("input, select, textarea").forEach(input => {
      input.disabled = true;
      input.required = false;
    });
  });
}

async function setupCoachSignupPage() {
  applyStaffSignupLayout("coach");
  setSignupSubmitDisabled(true);
  showMessage("signup-message", "Checking coach invite...");

  try {
    const { data, error } = await db.rpc("lookup_coach_invite_configuration", {
      lookup_invite_code: signupCoachInviteCode
    });

    if (error) throw error;
    if (!data) throw new Error("This coach invite is invalid, expired, or has already been used.");

    signupCoachInvite = data;
    applyPublicFacilityBranding(signupCoachInvite);
    const loginLink = document.getElementById("signup-login-link");
    if (loginLink) loginLink.href = getFacilityLoginUrl(signupCoachInvite.facility_slug);
    document.getElementById("signup-description").textContent =
      `Create your coach account for ${signupCoachInvite.facility_name}. A facility administrator must approve it before you receive access.`;
    showMessage("signup-message", "");
    setSignupSubmitDisabled(false);
  } catch (error) {
    console.error(error);
    signupCoachInvite = null;
    document.getElementById("signup-description").textContent =
      "Ask a facility administrator to create a new coach signup link.";
    showMessage("signup-message", error.message || "Could not verify this coach invite.", true);
  }

  document.getElementById("signup-form").addEventListener("submit", handleSignup);
}

async function setupAdminSignupPage() {
  applyStaffSignupLayout("admin");
  setSignupSubmitDisabled(true);
  showMessage("signup-message", "Checking administrator invite...");

  try {
    const { data, error } = await db.rpc("lookup_platform_admin_invite_configuration", {
      lookup_invite_code: signupAdminInviteCode
    });
    if (error) throw error;
    if (!data) throw new Error("This administrator invite is invalid, expired, or has already been used.");

    signupAdminInvite = data;
    applyPublicFacilityBranding(signupAdminInvite);
    const loginLink = document.getElementById("signup-login-link");
    if (loginLink) loginLink.href = getFacilityLoginUrl(signupAdminInvite.facility_slug);
    document.getElementById("signup-description").textContent =
      `Create your administrator account for ${signupAdminInvite.facility_name}. An existing facility administrator or platform owner must approve it before you receive access.`;
    showMessage("signup-message", "");
    setSignupSubmitDisabled(false);
  } catch (error) {
    console.error(error);
    signupAdminInvite = null;
    document.getElementById("signup-description").textContent =
      "Ask your facility administrator or a platform owner for a new administrator signup link.";
    showMessage("signup-message", error.message || "Could not verify this administrator invite.", true);
  }

  document.getElementById("signup-form").addEventListener("submit", handleSignup);
}

async function setupSignupPage(sessionAcknowledged = false) {
  const form = document.getElementById("signup-form");
  form.hidden = true;
  setSignupSubmitDisabled(true);
  if (!sessionAcknowledged) {
    showMessage("signup-message", "Checking your session...");
    try {
      const { data, error } = await withAuthTimeout(db.auth.getSession(), "Checking your session took too long.");
      if (error) throw error;
      if (data.session?.user) {
        showSessionActions("signup", data.session.user, true);
        showMessage("signup-message", "Choose whether to use your signed-in account or sign out before registering.");
        return;
      }
    } catch (error) {
      showMessage("signup-message", error.message || "Could not check your account. Try again.", true);
      showSessionActions("signup", null);
      return;
    }
  }
  form.hidden = false;
  setupAgeChoiceReset();
  signupCoachInviteCode = getCoachInviteCodeFromUrl();
  signupAdminInviteCode = getAdminInviteCodeFromUrl();

  if (signupAdminInviteCode) {
    await setupAdminSignupPage();
    return;
  }

  if (signupCoachInviteCode) {
    await setupCoachSignupPage();
    return;
  }

  setSignupSubmitDisabled(true);
  showMessage("signup-message", "Loading facility signup...");

  try {
    await loadSignupFacility();
    setupMemberTypeToggle();
    applySignupTypeFromUrl();
    updateSignupMemberTypeFields();
    showMessage("signup-message", "");
    setSignupSubmitDisabled(false);
  } catch (error) {
    console.error(error);
    signupFacility = null;
    showMessage("signup-message", error.message || "Could not load this facility signup.", true);
  }

  document.getElementById("signup-form").addEventListener("submit", handleSignup);
}

async function setupPendingPage() {
  document.getElementById("pending-logout-btn").addEventListener("click", handlePendingLogout);

  try {
    const { data } = await db.auth.getSession();
    if (!data.session?.user) {
      window.location.href = getFacilityLoginUrl(getCurrentFacilitySlug());
      return;
    }

    await loadAuthPageFacilityBranding(data.session.user.id);

    const legalStatus = await getCurrentLegalAcceptance();
    if (!legalStatus.accepted) {
      window.location.href = getLegalConsentUrl(getFacilityPendingUrl());
      return;
    }

    const profile = await getCurrentUserProfile(data.session.user.id);
    const memberships = profile.facility_members ||
      profile["facility_members!facility_members_profile_id_fkey"] || [];
    const membership = chooseAuthMembership(memberships) || null;

    if (await routePlatformOwnerWithoutFacility(membership)) return;
    let facilityUnavailable = false;
    if (membership?.status === "approved") {
      const { data: configuration, error } = await withAuthTimeout(
        db.rpc("get_facility_configuration", { p_facility_id: membership.facility_id }),
        "Loading facility status took too long."
      );
      if (error) throw error;
      const key = membership.program_key || (membership.role === "athlete" ? "athlete" : membership.role === "h2k_member" ? "h2k" : null);
      const memberProgram = (configuration?.programs || []).find(program => program.program_key === key);
      facilityUnavailable = !configuration || configuration.status !== "active" || memberProgram?.enabled === false;
    }

    if (membership?.status === "approved" && !facilityUnavailable) {
      await redirectByProfile(profile.id);
      return;
    }

    const statusContent = {
      facility_unavailable: {
        eyebrow: "FACILITY UNAVAILABLE",
        title: "Facility Inactive",
        description: "Your facility or member program is not currently active. Contact your facility administrator for help."
      },
      pending: {
        eyebrow: "AWAITING APPROVAL",
        title: membership?.role === "coach" ? "Coach Approval Pending" : "Account Approval Pending",
        description: membership?.role === "coach"
          ? "Your coach account was created successfully. A facility administrator must approve it before you can access coaching tools."
          : "Your account was created successfully. A facility administrator must approve it before you can access the app."
      },
      rejected: {
        eyebrow: "ACCESS NOT APPROVED",
        title: "Account Not Approved",
        description: "This account was not approved for facility access. Contact a facility administrator if you believe this should be reviewed."
      },
      inactive: {
        eyebrow: "ACCESS PAUSED",
        title: "Account Inactive",
        description: "Your facility access has been paused. Your account history is still saved. Contact a facility administrator to request reactivation."
      },
      none: {
        eyebrow: "NO FACILITY ACCESS",
        title: "Account Not Connected",
        description: "This account is not connected to a facility. Contact a facility administrator for help."
      }
    };
    const content = statusContent[facilityUnavailable ? "facility_unavailable" : membership?.status] || statusContent.none;

    document.title = content.title;
    document.getElementById("account-status-eyebrow").textContent = content.eyebrow;
    document.getElementById("account-status-title").textContent = content.title;
    document.getElementById("pending-description").textContent = content.description;
  } catch (error) {
    console.error(error);
    document.getElementById("account-status-eyebrow").textContent = "ACCESS ERROR";
    document.getElementById("account-status-title").textContent = "Could Not Check Access";
    document.getElementById("pending-description").textContent =
      "We could not confirm your account status. Log out and try again, or contact a facility administrator.";
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const currentPage = getCurrentPage();

  if (currentPage === "signup") {
    setupSignupPage();
  }

  if (currentPage === "login") {
    if (shouldHandlePasswordLink()) {
      window.location.replace(`set-password.html${getAuthLinkHash()}`);
      return;
    }

    setupLoginPage();
  }

  if (currentPage === "set-password" || currentPage === "reset-password") {
    setupSetPasswordPage();
  }

  if (currentPage === "pending") {
    setupPendingPage();
  }

  if (currentPage === "legal-consent") {
    setupLegalConsentPage();
  }
});
