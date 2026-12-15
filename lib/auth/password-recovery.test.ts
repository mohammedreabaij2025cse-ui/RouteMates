import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveAuthCallbackRedirect,
  resolveAuthCallbackResult,
  resolveSafeCallbackRedirectPath,
  type AuthCallbackClient,
} from "./callback.ts";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
} from "../validations/auth.ts";

test("forgotPasswordSchema accepts and normalizes @rajalakshmi.edu.in emails", () => {
  const result = forgotPasswordSchema.safeParse({
    email: "  Student.Name@Rajalakshmi.EDU.IN  ",
  });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.email, "student.name@rajalakshmi.edu.in");
  }
});

test("forgotPasswordSchema rejects non-REC and malformed email domains", () => {
  for (const badEmail of [
    "student@gmail.com",
    "student@rajalakshmi.edu.in.evil.com",
    "not-an-email",
    "",
  ]) {
    const result = forgotPasswordSchema.safeParse({ email: badEmail });
    assert.equal(result.success, false, `Expected failure for ${badEmail}`);
  }
});

test("resetPasswordSchema enforces minimum 8 characters and matching confirmation", () => {
  const shortPassword = resetPasswordSchema.safeParse({
    password: "short",
    confirmPassword: "short",
  });
  assert.equal(shortPassword.success, false);

  const mismatch = resetPasswordSchema.safeParse({
    password: "password123",
    confirmPassword: "password456",
  });
  assert.equal(mismatch.success, false);

  const valid = resetPasswordSchema.safeParse({
    password: "password123",
    confirmPassword: "password123",
  });
  assert.equal(valid.success, true);
});

test("resolveSafeCallbackRedirectPath allows only trusted internal routes", () => {
  assert.equal(resolveSafeCallbackRedirectPath("/login"), "/login");
  assert.equal(resolveSafeCallbackRedirectPath("/dashboard"), "/dashboard");
  assert.equal(
    resolveSafeCallbackRedirectPath("/reset-password", { allowRecovery: true }),
    "/reset-password"
  );
  assert.equal(
    resolveSafeCallbackRedirectPath("/reset-password", { allowRecovery: false }),
    "/login"
  );
});

test("resolveSafeCallbackRedirectPath rejects external, protocol-relative, and unapproved destinations", () => {
  for (const unsafeTarget of [
    "https://evil.com",
    "http://localhost:3000/dashboard",
    "//evil.com",
    "/\\evil.com",
    "/admin",
    "/login?next=https://evil.com",
    "javascript:alert(1)",
    null,
    undefined,
  ]) {
    assert.equal(
      resolveSafeCallbackRedirectPath(unsafeTarget, { allowRecovery: true }),
      "/login",
      `Expected fallback to /login for ${String(unsafeTarget)}`
    );
  }
});

function createMockAuthClient(overrides?: Partial<AuthCallbackClient>): AuthCallbackClient {
  return {
    async exchangeCodeForSession() {
      return { error: null };
    },
    async verifyOtp() {
      return { error: null };
    },
    ...overrides,
  };
}

test("resolveAuthCallbackRedirect handles PKCE recovery and signup verification separately", async () => {
  const recoverySuccess = await resolveAuthCallbackRedirect(
    new URL("https://routemates.app/callback?code=pkce-code&next=/reset-password"),
    createMockAuthClient()
  );
  assert.equal(recoverySuccess, "/reset-password");

  const signupSuccess = await resolveAuthCallbackRedirect(
    new URL("https://routemates.app/callback?code=signup-code&next=/login"),
    createMockAuthClient()
  );
  assert.equal(signupSuccess, "/login");

  const maliciousNext = await resolveAuthCallbackRedirect(
    new URL("https://routemates.app/callback?code=signup-code&next=//evil.com"),
    createMockAuthClient()
  );
  assert.equal(maliciousNext, "/login");
});

test("resolveAuthCallbackRedirect handles token_hash recovery and prevents signup verification from reaching /reset-password", async () => {
  const verifiedCalls: Array<{ token_hash: string; type: string }> = [];
  const client = createMockAuthClient({
    async verifyOtp(params) {
      verifiedCalls.push(params);
      return { error: null };
    },
  });

  const recoveryRedirect = await resolveAuthCallbackRedirect(
    new URL("https://routemates.app/callback?token_hash=hash-1&type=recovery"),
    client
  );
  assert.equal(recoveryRedirect, "/reset-password");
  assert.deepEqual(verifiedCalls[0], {
    token_hash: "hash-1",
    type: "recovery",
  });

  const signupTryingReset = await resolveAuthCallbackRedirect(
    new URL(
      "https://routemates.app/callback?token_hash=hash-2&type=signup&next=/reset-password"
    ),
    client
  );
  assert.equal(signupTryingReset, "/login");
});

test("resolveAuthCallbackRedirect handles expired or failed recovery and signup links safely", async () => {
  const failingClient = createMockAuthClient({
    async exchangeCodeForSession() {
      return { error: new Error("expired") };
    },
    async verifyOtp() {
      return { error: new Error("expired") };
    },
  });

  const expiredRecovery = await resolveAuthCallbackRedirect(
    new URL("https://routemates.app/callback?token_hash=bad&type=recovery"),
    failingClient
  );
  assert.equal(expiredRecovery, "/reset-password?error=invalid_or_expired");

  const pkceRecoveryFailure = await resolveAuthCallbackRedirect(
    new URL("https://routemates.app/callback?code=bad&next=/reset-password"),
    failingClient
  );
  assert.equal(pkceRecoveryFailure, "/reset-password?error=invalid_or_expired");

  const providerRecoveryError = await resolveAuthCallbackRedirect(
    new URL(
      "https://routemates.app/callback?error=access_denied&error_code=otp_expired&next=/reset-password"
    ),
    createMockAuthClient()
  );
  assert.equal(
    providerRecoveryError,
    "/reset-password?error=invalid_or_expired"
  );

  const signupFailure = await resolveAuthCallbackRedirect(
    new URL("https://routemates.app/callback?code=bad&next=/login"),
    failingClient
  );
  assert.equal(signupFailure, "/login?error=verification_failed");
});

test("resolveAuthCallbackResult reports missing code and PKCE/OTP failure reasons without exposing tokens", async () => {
  const validPkce = await resolveAuthCallbackResult(
    new URL("https://routemates.app/callback?code=pkce-ok&next=/reset-password"),
    createMockAuthClient()
  );
  assert.deepEqual(validPkce, { redirectPath: "/reset-password" });

  const missingCode = await resolveAuthCallbackResult(
    new URL("https://routemates.app/callback?next=/reset-password"),
    createMockAuthClient()
  );
  assert.deepEqual(missingCode, {
    redirectPath: "/reset-password?error=invalid_or_expired",
    failureReason: "missing_code_or_token_hash",
  });

  const missingVerifierClient = createMockAuthClient({
    async exchangeCodeForSession() {
      return {
        error: {
          code: "pkce_code_verifier_not_found",
          message: "PKCE code verifier not found in storage",
        },
      };
    },
  });
  const missingVerifierResult = await resolveAuthCallbackResult(
    new URL("https://routemates.app/callback?code=pkce-1&next=/reset-password"),
    missingVerifierClient
  );
  assert.deepEqual(missingVerifierResult, {
    redirectPath: "/reset-password?error=invalid_or_expired",
    failureReason: "exchange_code_failed",
  });
});
