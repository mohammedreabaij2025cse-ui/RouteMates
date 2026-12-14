import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const demoEmails = [
  "routemates.demo.01@rajalakshmi.edu.in",
  "routemates.demo.02@rajalakshmi.edu.in",
  "routemates.demo.03@rajalakshmi.edu.in",
];
const demoEmailSet = new Set(demoEmails);
const usersPerPage = 1000;

async function findDemoUsers(adminClient) {
  const usersByEmail = new Map();

  for (let page = 1; ; page += 1) {
    const { data, error } = await adminClient.auth.admin.listUsers({
      page,
      perPage: usersPerPage,
    });

    if (error) {
      throw new Error(`Could not find the demo accounts: ${error.message}`);
    }

    for (const user of data.users) {
      const email = user.email?.toLowerCase();

      if (email && demoEmailSet.has(email)) {
        usersByEmail.set(email, user);
      }
    }

    if (data.users.length < usersPerPage) {
      break;
    }
  }

  const missingEmails = demoEmails.filter((email) => !usersByEmail.has(email));

  if (missingEmails.length > 0) {
    throw new Error(
      `No account was found for: ${missingEmails.join(", ")}. No passwords were changed.`
    );
  }

  return usersByEmail;
}

async function main() {
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.VERCEL_ENV === "production"
  ) {
    throw new Error(
      "Demo passwords can only be reset with NODE_ENV=development outside production."
    );
  }

  if (process.env.ALLOW_REMOTE_DEMO_SEED !== "true") {
    throw new Error(
      "Set ALLOW_REMOTE_DEMO_SEED=true to explicitly enable demo password resets."
    );
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const allowedProjectUrl = process.env.ALLOWED_SUPABASE_PROJECT_URL;

  if (!supabaseUrl || !serviceRoleKey || !allowedProjectUrl) {
    throw new Error(
      "Set NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and ALLOWED_SUPABASE_PROJECT_URL in .env.local."
    );
  }

  const configuredProject = new URL(supabaseUrl);
  const allowedProject = new URL(allowedProjectUrl);

  if (configuredProject.origin !== allowedProject.origin) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL does not match ALLOWED_SUPABASE_PROJECT_URL; refusing to reset passwords."
    );
  }

  const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);
  const isLocalProject = localHosts.has(configuredProject.hostname);

  if (!isLocalProject && configuredProject.protocol !== "https:") {
    throw new Error("Remote Supabase projects must use HTTPS.");
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  const usersByEmail = await findDemoUsers(adminClient);

  for (const email of demoEmails) {
    const user = usersByEmail.get(email);

    if (!user?.id || user.email?.toLowerCase() !== email) {
      throw new Error(`Could not verify the exact account for ${email}.`);
    }

    const password = randomBytes(18).toString("base64url");
    const { data, error } = await adminClient.auth.admin.updateUserById(
      user.id,
      { password }
    );

    if (error) {
      throw new Error(`Could not reset ${email}: ${error.message}`);
    }

    if (
      data.user.id !== user.id ||
      data.user.email?.toLowerCase() !== email
    ) {
      throw new Error(`The updated account did not match ${email}.`);
    }

    console.log(`${email}: ${password}`);
  }

  console.log(
    "\nThese temporary passwords are shown only here. Keep them private."
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
