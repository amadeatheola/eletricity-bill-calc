import { env } from "cloudflare:workers";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { ZodError } from "zod";
import type { Household, Member } from "./types";
export class HttpError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export function db() {
  if (!env.DB) throw new HttpError("Database is not configured.", 503);
  return env.DB;
}
export function bucket() {
  if (!env.BUCKET)
    throw new HttpError("Receipt storage is not configured.", 503);
  return env.BUCKET;
}
export async function identity() {
  const user = await getChatGPTUser();
  if (!user) throw new HttpError("Please sign in to continue.", 401);
  return user;
}
export function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
export function failure(error: unknown) {
  if (error instanceof HttpError)
    return json({ error: error.message }, error.status);
  if (error instanceof ZodError)
    return json(
      {
        error: error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; "),
      },
      400,
    );
  console.error(
    "Household request failed:",
    error instanceof Error ? error.message : "Unknown error",
  );
  return json(
    { error: "This could not be saved. Refresh and try again." },
    500,
  );
}
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin)
    throw new HttpError("Please submit this request from the app.", 403);
}
export async function membership(
  householdId: string,
  userId: string,
  leaderOnly = false,
) {
  const house = await db()
    .prepare("SELECT * FROM households WHERE id = ?")
    .bind(householdId)
    .first<Household>();
  const member = await db()
    .prepare("SELECT * FROM members WHERE household_id = ? AND user_id = ?")
    .bind(householdId, userId)
    .first<Member>();
  if (!house || !member)
    throw new HttpError(
      "This household is not available to your account.",
      403,
    );
  if (leaderOnly && house.leader_id !== userId)
    throw new HttpError("Only the household leader can do this.", 403);
  return { house, member };
}
export const houseColumns =
  "id, name, leader_id, expected_members, cycle_day, currency, payment_instructions, created_at";
