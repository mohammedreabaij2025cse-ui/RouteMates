const collegeEmailPattern = /^[^@\s]+@rajalakshmi\.edu\.in$/;

export interface StudentVerificationIdentity {
  email?: string | null;
  email_confirmed_at?: string | null;
}

export function isVerifiedCollegeStudent(
  user: StudentVerificationIdentity | null
): boolean {
  const email = user?.email?.trim().toLowerCase();

  return Boolean(
    user?.email_confirmed_at &&
      email &&
      collegeEmailPattern.test(email)
  );
}
