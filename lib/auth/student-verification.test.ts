import assert from "node:assert/strict";
import test from "node:test";
import { isVerifiedCollegeStudent } from "./student-verification.ts";

test("accepts a valid confirmed REC email with case variations and surrounding whitespace", () => {
  assert.equal(
    isVerifiedCollegeStudent({
      email: "student@rajalakshmi.edu.in",
      email_confirmed_at: "2026-12-10T00:00:00.000Z",
    }),
    true
  );
  assert.equal(
    isVerifiedCollegeStudent({
      email: "  STUDENT.Name@RAJALAKSHMI.EDU.IN ",
      email_confirmed_at: "2026-12-10T00:00:00.000Z",
    }),
    true
  );
});

test("rejects unconfirmed REC emails, missing/null emails, and non-REC domains", () => {
  assert.equal(isVerifiedCollegeStudent(null), false);
  assert.equal(
    isVerifiedCollegeStudent({
      email: null,
      email_confirmed_at: "2026-12-10T00:00:00.000Z",
    }),
    false
  );
  assert.equal(
    isVerifiedCollegeStudent({
      email: "",
      email_confirmed_at: "2026-12-10T00:00:00.000Z",
    }),
    false
  );
  assert.equal(
    isVerifiedCollegeStudent({
      email: "@rajalakshmi.edu.in",
      email_confirmed_at: "2026-12-10T00:00:00.000Z",
    }),
    false
  );
  assert.equal(
    isVerifiedCollegeStudent({
      email: "student@rajalakshmi.edu.in",
      email_confirmed_at: null,
    }),
    false
  );
  assert.equal(
    isVerifiedCollegeStudent({
      email: "student@example.com",
      email_confirmed_at: "2026-12-10T00:00:00.000Z",
    }),
    false
  );
  assert.equal(
    isVerifiedCollegeStudent({
      email: "student@notrajalakshmi.edu.in",
      email_confirmed_at: "2026-12-10T00:00:00.000Z",
    }),
    false
  );
  assert.equal(
    isVerifiedCollegeStudent({
      email: "student@rajalakshmi.edu.in.evil.com",
      email_confirmed_at: "2026-12-10T00:00:00.000Z",
    }),
    false
  );
});

test("ignores profile-like bypass fields when auth email or confirmation is invalid", () => {
  const spoofedWithProfileFields = {
    email: "attacker@gmail.com",
    email_confirmed_at: "2026-12-10T00:00:00.000Z",
    profile_email: "student@rajalakshmi.edu.in",
    is_verified: true,
    roll_number: "2107010012345",
  } as Parameters<typeof isVerifiedCollegeStudent>[0];

  assert.equal(isVerifiedCollegeStudent(spoofedWithProfileFields), false);

  const unconfirmedWithProfileFields = {
    email: "student@rajalakshmi.edu.in",
    email_confirmed_at: null,
    is_verified: true,
  } as Parameters<typeof isVerifiedCollegeStudent>[0];

  assert.equal(isVerifiedCollegeStudent(unconfirmedWithProfileFields), false);
});
