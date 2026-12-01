import {
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const profiles = sqliteTable("profiles", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  phone: text("phone").notNull(),
});
export const households = sqliteTable("households", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  leaderId: text("leader_id").notNull(),
  passwordHash: text("password_hash").notNull(),
  passwordSalt: text("password_salt").notNull(),
  expectedMembers: integer("expected_members").notNull(),
  cycleDay: integer("cycle_day").notNull(),
  currency: text("currency").notNull(),
  paymentInstructions: text("payment_instructions").notNull().default(""),
  createdAt: text("created_at").notNull(),
});
export const members = sqliteTable(
  "members",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    userId: text("user_id"),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
  },
  (t) => [
    uniqueIndex("member_phone").on(t.householdId, t.phone),
    uniqueIndex("member_user").on(t.householdId, t.userId),
  ],
);
export const calculations = sqliteTable(
  "calculations",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    month: text("month").notNull(),
    start: text("start").notNull(),
    end: text("end").notNull(),
    totalCents: integer("total_cents").notNull(),
    currency: text("currency").notNull(),
    status: text("status").notNull().default("collecting"),
    version: integer("version").notNull().default(0),
    result: text("result"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("household_month").on(t.householdId, t.month)],
);
export const participants = sqliteTable(
  "participants",
  {
    id: text("id").primaryKey(),
    calculationId: text("calculation_id")
      .notNull()
      .references(() => calculations.id),
    memberId: text("member_id")
      .notNull()
      .references(() => members.id),
    attendance: text("attendance"),
    days: text("days").notNull().default("[]"),
    version: integer("version").notNull().default(0),
    receiptKey: text("receipt_key"),
    receiptName: text("receipt_name"),
    receiptType: text("receipt_type"),
    receiptStatus: text("receipt_status").notNull().default("none"),
    receiptNote: text("receipt_note").notNull().default(""),
  },
  (t) => [uniqueIndex("calculation_member").on(t.calculationId, t.memberId)],
);
export const joinAttempts = sqliteTable("join_attempts", {
  userId: text("user_id").primaryKey(),
  attempts: integer("attempts").notNull(),
  windowStart: integer("window_start").notNull(),
});
