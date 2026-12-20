"use server";

import { switchDemoMember } from "@/auth";

export async function switchDemoUser(id: string) {
  return typeof id === "string" && switchDemoMember(id);
}
