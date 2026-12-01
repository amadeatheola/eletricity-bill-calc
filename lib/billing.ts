export type Attendance = { id: string; days: string[] };
export type Split = {
  days: string[];
  vacantDays: number;
  shares: { id: string; days: number; cents: number }[];
  daily: { date: string; occupants: number }[];
};
const DAY = 86_400_000;
export function periodDays(start: string, end: string): string[] {
  const valid = (s: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s;
  if (!valid(start) || !valid(end))
    throw new Error("Enter valid billing dates.");
  const count = (Date.parse(end) - Date.parse(start)) / DAY;
  if (count < 1 || count > 62)
    throw new Error(
      "A billing period must contain 1 to 62 days; the end date is excluded.",
    );
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.parse(start) + i * DAY).toISOString().slice(0, 10),
  );
}
export function billingPeriod(month: string, cycleDay: number) {
  if (
    !/^\d{4}-\d{2}$/.test(month) ||
    +month.slice(5) < 1 ||
    +month.slice(5) > 12 ||
    !Number.isInteger(cycleDay) ||
    cycleDay < 1 ||
    cycleDay > 31
  )
    throw new Error("Invalid billing cycle.");
  const [year, m] = month.split("-").map(Number);
  const date = (monthIndex: number) =>
    new Date(
      Date.UTC(
        year,
        monthIndex,
        Math.min(
          cycleDay,
          new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate(),
        ),
      ),
    )
      .toISOString()
      .slice(0, 10);
  return { start: date(m - 2), end: date(m - 1) };
}
export function splitBill(
  totalCents: number,
  start: string,
  end: string,
  people: Attendance[],
): Split {
  if (
    !Number.isSafeInteger(totalCents) ||
    totalCents < 1 ||
    totalCents > 100_000_000
  )
    throw new Error("Enter a bill between 0.01 and 1,000,000.00.");
  const days = periodDays(start, end);
  const allowed = new Set(days);
  if (!people.length || new Set(people.map((p) => p.id)).size !== people.length)
    throw new Error("The calculation needs unique participants.");
  const selections = people.map((p) => {
    if (
      new Set(p.days).size !== p.days.length ||
      p.days.some((d) => !allowed.has(d))
    )
      throw new Error("Attendance contains duplicate or out-of-period dates.");
    return new Set(p.days);
  });
  const active = selections
    .map((s, i) => (s.size ? i : -1))
    .filter((i) => i >= 0);
  if (!active.length)
    throw new Error(
      "At least one person must have stayed before the bill can be split.",
    );
  const gcd = (a: bigint, b: bigint): bigint => (b ? gcd(b, a % b) : a);
  let unit = BigInt(1);
  for (let n = 1; n <= people.length; n++)
    unit = (unit * BigInt(n)) / gcd(unit, BigInt(n));
  const weights = people.map(() => BigInt(0));
  let vacantDays = 0;
  const daily = days.map((date) => {
    const present = selections
      .map((s, i) => (s.has(date) ? i : -1))
      .filter((i) => i >= 0);
    if (!present.length) vacantDays++;
    const payers = present.length ? present : active;
    for (const i of payers) weights[i] += unit / BigInt(payers.length);
    return { date, occupants: present.length };
  });
  const denominator = unit * BigInt(days.length);
  const exact = weights.map((w) => w * BigInt(totalCents));
  const cents = exact.map((n) => Number(n / denominator));
  const order = exact
    .map((n, i) => ({ i, remainder: n % denominator }))
    .sort((a, b) =>
      a.remainder === b.remainder
        ? people[a.i].id.localeCompare(people[b.i].id)
        : a.remainder > b.remainder
          ? -1
          : 1,
    );
  const remainder = totalCents - cents.reduce((a, b) => a + b, 0);
  for (let i = 0; i < remainder; i++) cents[order[i].i]++;
  return {
    days,
    vacantDays,
    daily,
    shares: people.map((p, i) => ({
      id: p.id,
      days: selections[i].size,
      cents: cents[i],
    })),
  };
}
