// Runs against a local built Worker only. Identity headers simulate the Sites gateway.
// Never point this script at production. Test data uses reserved, synthetic identities.
import assert from "node:assert/strict";
import { writeFile, mkdir } from "node:fs/promises";
const origin = "http://127.0.0.1:8787";
await mkdir("outputs/qa", { recursive: true });
const suffix = Date.now().toString();
const leader = `qa_leader_${suffix}`,
  member = `qa_member_${suffix}`,
  away = `qa_away_${suffix}`,
  outsider = `qa_outsider_${suffix}`;
const ids = [];
let assertions = 0;
async function req(
  user,
  method,
  path = "/api",
  body,
  expected = 200,
  originHeader = origin,
) {
  const headers = {};
  if (user) {
    headers["oai-authenticated-user-id"] = user;
    headers["oai-authenticated-user-email"] = `${user}@example.test`;
  }
  if (method !== "GET" && originHeader) headers.origin = originHeader;
  if (body && !(body instanceof FormData))
    headers["content-type"] = "application/json";
  const response = await fetch(origin + path, {
    method,
    headers,
    body:
      body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    result = text;
  }
  assert.equal(
    response.status,
    expected,
    `${method} ${path} ${body?.action || ""}: ${text}`,
  );
  assertions++;
  return result;
}
const post = (user, body, expected = 200) =>
  req(user, "POST", "/api", body, expected);
try {
  assert.equal((await req(null, "GET")).user, null);
  await post(
    null,
    { action: "profile", name: "No auth", phone: "+60123456781" },
    401,
  );
  await req(
    leader,
    "POST",
    "/api",
    { action: "profile", name: "Wrong origin", phone: "+60123456781" },
    403,
    "https://example.invalid",
  );
  for (const [user, name, phone] of [
    [leader, "Jamie (QA)", "+60123456781"],
    [member, "Alex (QA)", "+60123456782"],
    [away, "Sam (QA)", "+60123456783"],
    [outsider, "Other household (QA)", "+60123456784"],
  ])
    await post(user, { action: "profile", name, phone });
  const house = await post(leader, {
    action: "createHousehold",
    name: "Maple House (QA)",
    password: "test-house-password",
    expectedMembers: 3,
    cycleDay: 22,
    currency: "MYR",
    paymentInstructions: "Synthetic QA payment instructions.",
  });
  ids.push(house.householdId);
  const id = house.householdId;
  await post(leader, {
    action: "invite",
    householdId: id,
    name: "Alex (QA)",
    phone: "+60123456782",
  });
  await post(leader, {
    action: "invite",
    householdId: id,
    name: "Sam (QA)",
    phone: "+60123456783",
  });
  await post(
    leader,
    { action: "invite", householdId: id, name: "Extra", phone: "+60123456785" },
    400,
  );
  await post(
    member,
    { action: "join", householdId: id, password: "wrong-password" },
    400,
  );
  const invitation = await req(member, "GET", `/api?household=${id}`);
  assert.equal(invitation.household, null);
  assert.equal(invitation.profile.name, "Alex (QA)");
  await post(member, {
    action: "join",
    householdId: id,
    password: "test-house-password",
  });
  await post(away, {
    action: "join",
    householdId: id,
    password: "test-house-password",
  });
  await post(
    outsider,
    { action: "join", householdId: id, password: "test-house-password" },
    400,
  );
  await post(
    member,
    {
      action: "invite",
      householdId: id,
      name: "Not leader",
      phone: "+60123456786",
    },
    403,
  );
  const bill = {
    action: "createCalculation",
    householdId: id,
    month: "2026-11",
    start: "2026-10-22",
    end: "2026-11-22",
    totalCents: 31000,
  };
  const created = await post(leader, bill);
  const cid = created.calculationId;
  await post(leader, bill, 400);
  await post(member, { ...bill, month: "2026-12" }, 403);
  await post(
    leader,
    { ...bill, month: "2026-12", start: "2026-11-01", end: "2026-12-01" },
    400,
  );
  let data = await req(leader, "GET", `/api?household=${id}`);
  let calc = data.calculations[0];
  assert.equal(calc.participants.length, 3);
  assert.equal("password_hash" in data.household, false);
  assert.equal("password_salt" in data.household, false);
  await post(
    leader,
    { action: "finalize", calculationId: cid, version: 0 },
    400,
  );
  await post(
    outsider,
    {
      action: "attendance",
      calculationId: cid,
      attendance: "all",
      days: [],
      version: 0,
    },
    403,
  );
  await post(
    leader,
    {
      action: "attendance",
      calculationId: cid,
      attendance: "some",
      days: ["2026-11-22"],
      version: 0,
    },
    400,
  );
  await post(leader, {
    action: "attendance",
    calculationId: cid,
    attendance: "all",
    days: [],
    version: 0,
  });
  await post(
    leader,
    {
      action: "attendance",
      calculationId: cid,
      attendance: "none",
      days: [],
      version: 0,
    },
    409,
  );
  await post(member, {
    action: "attendance",
    calculationId: cid,
    attendance: "some",
    days: ["2026-11-01", "2026-11-02", "2026-11-03"],
    version: 0,
  });
  await post(away, {
    action: "attendance",
    calculationId: cid,
    attendance: "none",
    days: [],
    version: 0,
  });
  await post(
    leader,
    { action: "finalize", calculationId: cid, version: 0 },
    409,
  );
  data = await req(leader, "GET", `/api?household=${id}`);
  calc = data.calculations[0];
  await post(
    member,
    { action: "finalize", calculationId: cid, version: calc.version },
    403,
  );
  await post(
    leader,
    { action: "finalize", calculationId: cid, version: calc.version + 1 },
    409,
  );
  await post(leader, {
    action: "finalize",
    calculationId: cid,
    version: calc.version,
  });
  data = await req(leader, "GET", `/api?household=${id}`);
  calc = data.calculations[0];
  assert.equal(
    calc.result.shares.reduce((n, p) => n + p.cents, 0),
    31000,
  );
  const person = calc.participants.find((p) => p.user_id === member);
  const absent = calc.participants.find((p) => p.user_id === away);
  assert.equal(calc.result.shares.find((s) => s.id === absent.id).cents, 0);
  await post(
    member,
    {
      action: "attendance",
      calculationId: cid,
      attendance: "all",
      days: [],
      version: 1,
    },
    409,
  );
  const upload = (personId, bytes, type = "image/png") => {
    const f = new FormData();
    f.set("participantId", personId);
    f.set("file", new Blob([bytes], { type }), "receipt.png");
    return f;
  };
  await req(
    member,
    "POST",
    "/api/receipt",
    upload(person.id, "<svg>unsafe file</svg>"),
    400,
  );
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  );
  await req(outsider, "POST", "/api/receipt", upload(person.id, png), 403);
  await req(leader, "POST", "/api/receipt", upload(person.id, png), 403);
  await req(away, "POST", "/api/receipt", upload(absent.id, png), 400);
  await req(member, "POST", "/api/receipt", upload(person.id, png));
  await req(member, "GET", `/api/receipts/${person.id}`);
  await req(leader, "GET", `/api/receipts/${person.id}`);
  await req(away, "GET", `/api/receipts/${person.id}`, undefined, 403);
  await req(outsider, "GET", `/api/receipts/${person.id}`, undefined, 403);
  await req(null, "GET", `/api/receipts/${person.id}`, undefined, 401);
  data = await req(leader, "GET", `/api?household=${id}`);
  let receipt = data.calculations[0].participants.find(
    (p) => p.id === person.id,
  );
  await post(
    member,
    {
      action: "review",
      participantId: person.id,
      status: "approved",
      note: "",
      version: receipt.version,
    },
    403,
  );
  await post(
    leader,
    {
      action: "review",
      participantId: person.id,
      status: "rejected",
      note: "",
      version: receipt.version,
    },
    400,
  );
  await post(leader, {
    action: "review",
    participantId: person.id,
    status: "rejected",
    note: "Please include the payment reference.",
    version: receipt.version,
  });
  await req(member, "POST", "/api/receipt", upload(person.id, png));
  await post(
    leader,
    {
      action: "review",
      participantId: person.id,
      status: "approved",
      note: "",
      version: receipt.version,
    },
    409,
  );
  data = await req(leader, "GET", `/api?household=${id}`);
  receipt = data.calculations[0].participants.find((p) => p.id === person.id);
  await post(leader, {
    action: "review",
    participantId: person.id,
    status: "approved",
    note: "Verified.",
    version: receipt.version,
  });
  await req(member, "POST", "/api/receipt", upload(person.id, png), 400);
  console.log(
    `PASS: ${assertions} HTTP checks plus identity, exact totals, privacy, and receipt assertions.`,
  );
} finally {
  // Only delete fixtures created by this test; file blobs are isolated in local R2.
  const statements = ids.flatMap((id) => [
    `DELETE FROM participants WHERE calculation_id IN (SELECT id FROM calculations WHERE household_id='${id}');`,
    `DELETE FROM calculations WHERE household_id='${id}';`,
    `DELETE FROM members WHERE household_id='${id}';`,
    `DELETE FROM households WHERE id='${id}';`,
  ]);
  for (const user of [leader, member, away, outsider])
    statements.push(
      `DELETE FROM join_attempts WHERE user_id='${user}';`,
      `DELETE FROM profiles WHERE id='${user}';`,
    );
  await writeFile("outputs/qa/cleanup.sql", statements.join("\n"));
}
