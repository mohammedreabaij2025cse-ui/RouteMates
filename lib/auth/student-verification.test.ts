import assert from "node:assert/strict";
import test from "node:test";
import { isVerifiedCollegeStudent } from "./student-verification.ts";

test("accepts a confirmed college email case-insensitively", () => {
  assert.equal(
    isVerifiedCollegeStudent({
      email: "  STUDENT@RAJALAKSHMI.EDU.IN ",
      email_confirmed_at: "2026-12-10T00:00:00.000Z",
    }),
    true
  );
});

test("rejects a missing, unconfirmed, or non-college email", () => {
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
});
