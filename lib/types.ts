import type { Split } from "./billing";
export type Profile = { id: string; name: string; phone: string };
export type Household = {
  id: string;
  name: string;
  leader_id: string;
  expected_members: number;
  cycle_day: number;
  currency: string;
  payment_instructions: string;
  created_at: string;
};
export type Member = {
  id: string;
  household_id: string;
  user_id: string | null;
  name: string;
  phone: string;
};
export type Participant = {
  id: string;
  calculation_id: string;
  member_id: string;
  attendance: string | null;
  days: string[];
  version: number;
  receipt_status: string;
  receipt_note: string;
  hasReceipt: boolean;
  name: string;
  phone: string;
  user_id: string | null;
};
export type Calculation = {
  id: string;
  household_id: string;
  month: string;
  start: string;
  end: string;
  total_cents: number;
  currency: string;
  status: string;
  version: number;
  result: Split | null;
  created_at: string;
  participants: Participant[];
};
export type AppData = {
  user: { userId: string; displayName: string } | null;
  profile: Profile | null;
  households: Household[];
  household: Household | null;
  members: Member[];
  calculations: Calculation[];
};
