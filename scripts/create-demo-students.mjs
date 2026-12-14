import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const demoStudents = [
  {
    email: "routemates.demo.01@rajalakshmi.edu.in",
    full_name: "RouteMates Demo Student 1",
    roll_number: "9999999990001",
    phone: "9000000001",
  },
  {
    email: "routemates.demo.02@rajalakshmi.edu.in",
    full_name: "RouteMates Demo Student 2",
    roll_number: "9999999990002",
    phone: "9000000002",
  },
  {
    email: "routemates.demo.03@rajalakshmi.edu.in",
    full_name: "RouteMates Demo Student 3",
    roll_number: "9999999990003",
    phone: "9000000003",
  },
];

async function main() {
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.VERCEL_ENV === "production"
  ) {
    throw new Error(
      "Demo students can only be created with NODE_ENV=development outside production."
    );
  }

  if (process.env.ALLOW_REMOTE_DEMO_SEED !== "true") {
    throw new Error(
      "Set ALLOW_REMOTE_DEMO_SEED=true to explicitly enable demo seeding."
    );
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const allowedProjectUrl = process.env.ALLOWED_SUPABASE_PROJECT_URL;

  if (
    !supabaseUrl ||
    !publishableKey ||
    !serviceRoleKey ||
    !allowedProjectUrl
  ) {
    throw new Error(
      "Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY, and ALLOWED_SUPABASE_PROJECT_URL in .env.local."
    );
  }

  const configuredProject = new URL(supabaseUrl);
  const allowedProject = new URL(allowedProjectUrl);

  if (configuredProject.origin !== allowedProject.origin) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL does not match ALLOWED_SUPABASE_PROJECT_URL; refusing to seed this project."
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

  const studentClient = createClient(supabaseUrl, publishableKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  for (const student of demoStudents) {
    const password = randomBytes(18).toString("base64url");
    const { data, error } = await adminClient.auth.admin.createUser({
      email: student.email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: student.full_name,
        roll_number: student.roll_number,
        phone: student.phone,
      },
    });

    if (error) {
      throw new Error(`Could not create ${student.email}: ${error.message}`);
    }

    const user = data.user;

    if (!user.email_confirmed_at) {
      throw new Error(`Auth did not confirm ${student.email} as requested.`);
    }

    console.log(`Created ${student.email}`);
    console.log(`  Auth user ID: ${user.id}`);
    console.log(`  Temporary testing password: ${password}`);

    const { data: sessionData, error: signInError } =
      await studentClient.auth.signInWithPassword({
        email: student.email,
        password,
      });

    if (signInError || sessionData.user?.id !== user.id) {
      throw new Error(
        `Could not verify the new student session for ${student.email}: ${signInError?.message ?? "user ID mismatch"}`
      );
    }

    const { data: profile, error: profileError } = await studentClient
      .from("profiles")
      .select("id")
      .eq("id", user.id)
      .maybeSingle();

    await studentClient.auth.signOut();

    if (profileError) {
      throw new Error(
        `Could not verify the profile for ${student.email}: ${profileError.message}`
      );
    }

    if (!profile) {
      throw new Error(
        `No profile was created for ${student.email}. Check the handle_new_user trigger and profile RLS policy.`
      );
    }

    console.log("  Profile verified through the student's own session.\n");
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
