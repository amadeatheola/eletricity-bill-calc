import { z } from "zod";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import {
  db,
  failure,
  houseColumns,
  HttpError,
  identity,
  json,
  membership,
  sameOrigin,
} from "@/lib/server";
import { hashPassword, constantTimeEqual } from "@/lib/password";
import { periodDays, splitBill } from "@/lib/billing";
import type { Calculation, Household, Member, Profile } from "@/lib/types";
export const dynamic = "force-dynamic";
const phone = z
  .string()
  .trim()
  .transform((s) => s.replace(/[\s()-]/g, ""))
  .pipe(
    z
      .string()
      .regex(
        /^\+[1-9]\d{7,14}$/,
        "Use an international number, e.g. +60123456789",
      ),
  );
const name = z.string().trim().min(1).max(80);
const password = z.string().min(10, "Use at least 10 characters").max(128);
const houseInput = z.object({
  name,
  expectedMembers: z.number().int().min(1).max(50),
  cycleDay: z.number().int().min(1).max(31),
  currency: z.enum(["MYR", "SGD", "USD", "GBP", "EUR", "AUD", "IDR"]),
  paymentInstructions: z.string().trim().max(1000).default(""),
});
const schemas = z.discriminatedUnion("action", [
  z.object({ action: z.literal("profile"), name, phone }),
  houseInput.extend({ action: z.literal("createHousehold"), password }),
  houseInput.extend({
    action: z.literal("settings"),
    householdId: z.string(),
    password: password.optional(),
  }),
  z.object({
    action: z.literal("join"),
    householdId: z.string().trim().min(1).max(80),
    password,
  }),
  z.object({
    action: z.literal("invite"),
    householdId: z.string(),
    name,
    phone,
  }),
  z.object({
    action: z.literal("createCalculation"),
    householdId: z.string(),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    start: z.string(),
    end: z.string(),
    totalCents: z.number().int().min(1).max(100_000_000),
  }),
  z.object({
    action: z.literal("attendance"),
    calculationId: z.string(),
    attendance: z.enum(["all", "some", "none"]),
    days: z.array(z.string()).max(62),
    version: z.number().int().min(0),
  }),
  z.object({
    action: z.literal("finalize"),
    calculationId: z.string(),
    version: z.number().int().min(0),
  }),
  z.object({
    action: z.literal("review"),
    participantId: z.string(),
    status: z.enum(["approved", "rejected"]),
    note: z.string().trim().max(500),
    version: z.number().int().min(0),
  }),
]);
type RawParticipant = {
  id: string;
  member_id: string;
  attendance: string | null;
  days: string;
  version: number;
};
export async function GET(request: Request) {
  try {
    const user = await getChatGPTUser();
    if (!user)
      return json({
        user: null,
        profile: null,
        households: [],
        household: null,
        members: [],
        calculations: [],
      });
    const profile = await db()
      .prepare("SELECT * FROM profiles WHERE id = ?")
      .bind(user.userId)
      .first<Profile>();
    const households = (
      await db()
        .prepare(
          `SELECT ${houseColumns
            .split(", ")
            .map((c) => "h." + c)
            .join(
              ", ",
            )} FROM households h JOIN members m ON m.household_id = h.id WHERE m.user_id = ? ORDER BY h.created_at DESC`,
        )
        .bind(user.userId)
        .all<Household>()
    ).results;
    const params = new URL(request.url).searchParams;
    let householdId = params.get("household") || households[0]?.id;
    if (params.get("calculation")) {
      const c = await db()
        .prepare("SELECT household_id FROM calculations WHERE id = ?")
        .bind(params.get("calculation"))
        .first<{ household_id: string }>();
      if (!c)
        throw new HttpError(
          "Calculation not found. Join its household first.",
          404,
        );
      householdId = c.household_id;
    }
    if (!householdId)
      return json({
        user,
        profile,
        households,
        household: null,
        members: [],
        calculations: [],
      });
    if (!households.some((h) => h.id === householdId))
      return json({
        user,
        profile,
        households,
        household: null,
        members: [],
        calculations: [],
      });
    await membership(householdId, user.userId);
    const household = households.find((h) => h.id === householdId);
    const members = (
      await db()
        .prepare("SELECT * FROM members WHERE household_id = ? ORDER BY rowid")
        .bind(householdId)
        .all()
    ).results;
    const raw = (
      await db()
        .prepare(
          "SELECT * FROM calculations WHERE household_id = ? ORDER BY month DESC",
        )
        .bind(householdId)
        .all<Calculation & { result: string | null }>()
    ).results;
    const participants = (
      await db()
        .prepare(
          `SELECT p.id, p.calculation_id, p.member_id, p.attendance, p.days, p.version, p.receipt_status, p.receipt_note, CASE WHEN p.receipt_key IS NULL THEN 0 ELSE 1 END AS hasReceipt, m.name, m.phone, m.user_id FROM participants p JOIN members m ON m.id = p.member_id JOIN calculations c ON c.id = p.calculation_id WHERE c.household_id = ? ORDER BY p.id`,
        )
        .bind(householdId)
        .all<{ days: string; calculation_id: string; hasReceipt: number }>()
    ).results;
    return json({
      user,
      profile,
      households,
      household,
      members,
      calculations: raw.map((c) => ({
        ...c,
        result: c.result ? JSON.parse(c.result) : null,
        participants: participants
          .filter((p) => p.calculation_id === c.id)
          .map((p) => ({
            ...p,
            days: JSON.parse(p.days),
            hasReceipt: Boolean(p.hasReceipt),
          })),
      })),
    });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const user = await identity();
    const raw = await request.text();
    if (raw.length > 32_000) throw new HttpError("Request is too large.", 413);
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new HttpError("Invalid request.");
    }
    const input = schemas.parse(parsed);
    const database = db();
    if (input.action === "profile") {
      const existing = await database
        .prepare("SELECT id FROM profiles WHERE id = ?")
        .bind(user.userId)
        .first();
      if (existing)
        throw new HttpError("Your profile has already been registered.");
      await database
        .prepare("INSERT INTO profiles (id,name,phone) VALUES (?,?,?)")
        .bind(user.userId, input.name, input.phone)
        .run();
      return json({ ok: true });
    }
    const profile = await database
      .prepare("SELECT * FROM profiles WHERE id = ?")
      .bind(user.userId)
      .first<Profile>();
    if (!profile) throw new HttpError("Complete your profile first.");
    if (input.action === "createHousehold") {
      const id = crypto.randomUUID();
      const salt = crypto.randomUUID();
      const hash = await hashPassword(input.password, salt);
      await database.batch([
        database
          .prepare(
            "INSERT INTO households (id,name,leader_id,password_hash,password_salt,expected_members,cycle_day,currency,payment_instructions,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
          )
          .bind(
            id,
            input.name,
            user.userId,
            hash,
            salt,
            input.expectedMembers,
            input.cycleDay,
            input.currency,
            input.paymentInstructions,
            new Date().toISOString(),
          ),
        database
          .prepare(
            "INSERT INTO members (id,household_id,user_id,name,phone) VALUES (?,?,?,?,?)",
          )
          .bind(
            crypto.randomUUID(),
            id,
            user.userId,
            profile.name,
            profile.phone,
          ),
      ]);
      return json({ ok: true, householdId: id });
    }
    if (input.action === "join") {
      const now = Date.now();
      const attempt = await database
        .prepare(
          "INSERT INTO join_attempts (user_id,attempts,window_start) VALUES (?,1,?) ON CONFLICT(user_id) DO UPDATE SET attempts = CASE WHEN window_start < ? THEN 1 ELSE attempts + 1 END, window_start = CASE WHEN window_start < ? THEN ? ELSE window_start END RETURNING attempts",
        )
        .bind(user.userId, now, now - 900000, now - 900000, now)
        .first<{ attempts: number }>();
      if (attempt && attempt.attempts > 10)
        throw new HttpError(
          "Too many join attempts. Try again in 15 minutes.",
          429,
        );
      const house = await database
        .prepare("SELECT * FROM households WHERE id = ?")
        .bind(input.householdId)
        .first<Household & { password_hash: string; password_salt: string }>();
      const hash = await hashPassword(
        input.password,
        house?.password_salt || "missing-household",
      );
      if (!house || !constantTimeEqual(hash, house.password_hash))
        throw new HttpError("The household ID or password is incorrect.");
      const current = await database
        .prepare(
          "SELECT id FROM members WHERE household_id = ? AND user_id = ?",
        )
        .bind(house.id, user.userId)
        .first();
      if (!current) {
        const invite = await database
          .prepare("SELECT * FROM members WHERE household_id = ? AND phone = ?")
          .bind(house.id, profile.phone)
          .first<Member>();
        if (!invite || invite.user_id)
          throw new HttpError(
            "Ask your leader to invite the phone number in your profile before joining.",
          );
        const result = await database
          .prepare(
            "UPDATE members SET user_id = ?, name = ? WHERE id = ? AND user_id IS NULL",
          )
          .bind(user.userId, profile.name, invite.id)
          .run();
        if (!result.meta.changes)
          throw new HttpError(
            "This invitation was already claimed. Refresh and try again.",
            409,
          );
      }
      return json({ ok: true, householdId: house.id });
    }
    if (input.action === "invite") {
      await membership(input.householdId, user.userId, true);
      if (
        await database
          .prepare(
            "SELECT id FROM members WHERE household_id = ? AND phone = ?",
          )
          .bind(input.householdId, input.phone)
          .first()
      )
        throw new HttpError("That phone number is already in this household.");
      const result = await database
        .prepare(
          "INSERT INTO members (id,household_id,name,phone) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM members WHERE household_id = ?) < (SELECT expected_members FROM households WHERE id = ?)",
        )
        .bind(
          crypto.randomUUID(),
          input.householdId,
          input.name,
          input.phone,
          input.householdId,
          input.householdId,
        )
        .run();
      if (!result.meta.changes)
        throw new HttpError(
          "All member slots are filled. Increase the household size in settings.",
        );
      return json({ ok: true });
    }
    if (input.action === "settings") {
      await membership(input.householdId, user.userId, true);
      const count = await database
        .prepare("SELECT COUNT(*) AS count FROM members WHERE household_id = ?")
        .bind(input.householdId)
        .first<{ count: number }>();
      if (input.expectedMembers < (count?.count || 0))
        throw new HttpError(
          "Household size cannot be smaller than its existing members.",
        );
      const salt = crypto.randomUUID();
      const hash = input.password
        ? await hashPassword(input.password, salt)
        : null;
      await database
        .prepare(
          "UPDATE households SET name=?, expected_members=?, cycle_day=?, currency=?, payment_instructions=?, password_hash=COALESCE(?,password_hash), password_salt=CASE WHEN ? IS NULL THEN password_salt ELSE ? END WHERE id=?",
        )
        .bind(
          input.name,
          input.expectedMembers,
          input.cycleDay,
          input.currency,
          input.paymentInstructions,
          hash,
          hash,
          salt,
          input.householdId,
        )
        .run();
      return json({ ok: true });
    }
    if (input.action === "createCalculation") {
      const { house } = await membership(input.householdId, user.userId, true);
      try {
        periodDays(input.start, input.end);
      } catch (e) {
        throw new HttpError((e as Error).message);
      }
      const members = (
        await database
          .prepare("SELECT * FROM members WHERE household_id = ? ORDER BY id")
          .bind(house.id)
          .all<Member>()
      ).results;
      if (members.length !== house.expected_members)
        throw new HttpError(
          "Add every household member before creating a calculation.",
        );
      if (
        await database
          .prepare(
            "SELECT id FROM calculations WHERE household_id = ? AND month = ?",
          )
          .bind(house.id, input.month)
          .first()
      )
        throw new HttpError(
          "This household already has a calculation for that month.",
        );
      const overlap = await database
        .prepare(
          "SELECT id FROM calculations WHERE household_id = ? AND start < ? AND end > ?",
        )
        .bind(house.id, input.end, input.start)
        .first();
      if (overlap)
        throw new HttpError(
          "This period overlaps an existing bill. Each day should be billed only once.",
        );
      const id = crypto.randomUUID();
      await database.batch([
        database
          .prepare(
            "INSERT INTO calculations (id,household_id,month,start,end,total_cents,currency,created_at) SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM calculations WHERE household_id=? AND start<? AND end>?)",
          )
          .bind(
            id,
            house.id,
            input.month,
            input.start,
            input.end,
            input.totalCents,
            house.currency,
            new Date().toISOString(),
            house.id,
            input.end,
            input.start,
          ),
        ...members.map((m) =>
          database
            .prepare(
              "INSERT INTO participants (id,calculation_id,member_id) VALUES (?,?,?)",
            )
            .bind(crypto.randomUUID(), id, m.id),
        ),
      ]);
      return json({ ok: true, calculationId: id });
    }
    if (input.action === "review") {
      const p = await database
        .prepare(
          "SELECT p.*, c.household_id FROM participants p JOIN calculations c ON c.id=p.calculation_id WHERE p.id=?",
        )
        .bind(input.participantId)
        .first<{ household_id: string; receipt_key: string | null }>();
      if (!p) throw new HttpError("Receipt not found.", 404);
      await membership(p.household_id, user.userId, true);
      if (!p.receipt_key) throw new HttpError("No receipt was uploaded.");
      if (input.status === "rejected" && !input.note)
        throw new HttpError("Add a note so the member knows what to fix.");
      const updated = await database
        .prepare(
          "UPDATE participants SET receipt_status=?, receipt_note=?, version=version+1 WHERE id=? AND version=? AND receipt_status='pending'",
        )
        .bind(input.status, input.note, input.participantId, input.version)
        .run();
      if (!updated.meta.changes)
        throw new HttpError(
          "The receipt changed. Refresh before reviewing.",
          409,
        );
      return json({ ok: true });
    }
    const calc = await database
      .prepare("SELECT * FROM calculations WHERE id=?")
      .bind(input.calculationId)
      .first<Calculation>();
    if (!calc) throw new HttpError("Calculation not found.", 404);
    const { member } = await membership(
      calc.household_id,
      user.userId,
      input.action === "finalize",
    );
    if (calc.status !== "collecting")
      throw new HttpError(
        "This calculation is finalized. Attendance is locked.",
        409,
      );
    if (input.action === "attendance") {
      const allDays = periodDays(calc.start, calc.end);
      const days =
        input.attendance === "all"
          ? allDays
          : input.attendance === "none"
            ? []
            : input.days;
      if (input.attendance === "some" && !days.length)
        throw new HttpError(
          "Select the days you stayed, or choose away throughout.",
        );
      if (
        new Set(days).size !== days.length ||
        days.some((d) => !allDays.includes(d))
      )
        throw new HttpError("Select only dates inside this billing period.");
      const results = await database.batch([
        database
          .prepare(
            "UPDATE participants SET attendance=?,days=?,version=version+1 WHERE calculation_id=? AND member_id=? AND version=? AND EXISTS (SELECT 1 FROM calculations WHERE id=? AND status='collecting')",
          )
          .bind(
            input.attendance,
            JSON.stringify([...days].sort()),
            calc.id,
            member.id,
            input.version,
            calc.id,
          ),
        database
          .prepare(
            "UPDATE calculations SET version=version+1 WHERE id=? AND status='collecting'",
          )
          .bind(calc.id),
      ]);
      if (!results[0].meta.changes)
        throw new HttpError(
          "Your attendance changed or the calculation closed. Refresh and try again.",
          409,
        );
      return json({ ok: true });
    }
    if (input.version !== calc.version)
      throw new HttpError(
        "Attendance changed. Review the latest split before finalizing.",
        409,
      );
    const people = (
      await database
        .prepare(
          "SELECT * FROM participants WHERE calculation_id=? ORDER BY id",
        )
        .bind(calc.id)
        .all<RawParticipant>()
    ).results;
    if (!people.length || people.some((p) => !p.attendance))
      throw new HttpError(
        "Every invited person must submit attendance before finalizing.",
      );
    let result;
    try {
      result = splitBill(
        calc.total_cents,
        calc.start,
        calc.end,
        people.map((p) => ({ id: p.id, days: JSON.parse(p.days) })),
      );
    } catch (e) {
      throw new HttpError((e as Error).message);
    }
    const updated = await database
      .prepare(
        "UPDATE calculations SET status='finalized',result=?,version=version+1 WHERE id=? AND version=? AND status='collecting'",
      )
      .bind(JSON.stringify(result), calc.id, input.version)
      .run();
    if (!updated.meta.changes)
      throw new HttpError(
        "Attendance changed. Review the latest split before finalizing.",
        409,
      );
    return json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
