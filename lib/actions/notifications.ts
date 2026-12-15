"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { isVerifiedCollegeStudent } from "@/lib/auth/student-verification";

const notificationIdSchema = z.string().uuid();

export async function markNotificationReadAction(
  notificationId: string
): Promise<{ success: boolean; error?: string }> {
  const parsedId = notificationIdSchema.safeParse(notificationId);
  if (!parsedId.success) {
    return { success: false, error: "Invalid notification identifier." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { success: false, error: "Please sign in first." };
  }

  if (!isVerifiedCollegeStudent(user)) {
    return {
      success: false,
      error: "Only verified college students can update notifications.",
    };
  }

  const { error } = await supabase.rpc("mark_notification_read", {
    p_notification_id: parsedId.data,
  });

  if (error) {
    console.error("Failed to mark notification as read:", {
      code: error.code,
      message: error.message,
    });
    return {
      success: false,
      error: "We couldn't update this notification. Please try again.",
    };
  }

  revalidatePath("/notifications");
  return { success: true };
}

export async function markAllNotificationsReadAction(): Promise<{
  success: boolean;
  error?: string;
}> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { success: false, error: "Please sign in first." };
  }

  if (!isVerifiedCollegeStudent(user)) {
    return {
      success: false,
      error: "Only verified college students can update notifications.",
    };
  }

  const { error } = await supabase.rpc("mark_all_notifications_read");

  if (error) {
    console.error("Failed to mark all notifications as read:", {
      code: error.code,
      message: error.message,
    });
    return {
      success: false,
      error: "We couldn't mark all notifications as read. Please try again.",
    };
  }

  revalidatePath("/notifications");
  return { success: true };
}
