import {
  bucket,
  db,
  failure,
  HttpError,
  identity,
  json,
  membership,
  sameOrigin,
} from "@/lib/server";
import type { Split } from "@/lib/billing";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const user = await identity();
    if (Number(request.headers.get("content-length") || 0) > 5_300_000)
      throw new HttpError("Choose a receipt smaller than 5 MB.", 413);
    const form = await request.formData();
    const file = form.get("file");
    const participantId = form.get("participantId");
    if (!(file instanceof File) || typeof participantId !== "string")
      throw new HttpError("Choose a receipt to upload.");
    if (file.size < 8 || file.size > 5_000_000)
      throw new HttpError("Choose a receipt between 8 bytes and 5 MB.");
    const p = await db()
      .prepare(
        "SELECT p.*, c.household_id, c.status AS calc_status, c.result, m.user_id FROM participants p JOIN calculations c ON c.id=p.calculation_id JOIN members m ON m.id=p.member_id WHERE p.id=?",
      )
      .bind(participantId)
      .first<{
        id: string;
        household_id: string;
        user_id: string;
        calc_status: string;
        result: string;
        receipt_key: string | null;
        receipt_status: string;
        version: number;
      }>();
    if (!p) throw new HttpError("Calculation not found.", 404);
    await membership(p.household_id, user.userId);
    if (p.user_id !== user.userId)
      throw new HttpError("You can only upload your own payment receipt.", 403);
    if (p.calc_status !== "finalized")
      throw new HttpError("Wait until your leader finalizes the split.");
    const result = JSON.parse(p.result) as Split;
    if (!result.shares.find((s) => s.id === p.id)?.cents)
      throw new HttpError("You have no payment due for this bill.");
    if (p.receipt_status === "approved")
      throw new HttpError("This payment has already been approved.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    let type: string;
    if ([137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b))
      type = "image/png";
    else if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
      type = "image/jpeg";
    else if (new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-")
      type = "application/pdf";
    else throw new HttpError("Upload an actual PNG, JPEG, or PDF receipt.");
    const key = `receipts/${p.household_id}/${crypto.randomUUID()}`;
    const safeName =
      file.name.replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 120) || "receipt";
    await bucket().put(key, bytes, { httpMetadata: { contentType: type } });
    try {
      const updated = await db()
        .prepare(
          "UPDATE participants SET receipt_key=?,receipt_name=?,receipt_type=?,receipt_status='pending',receipt_note='',version=version+1 WHERE id=? AND version=? AND receipt_status!='approved'",
        )
        .bind(key, safeName, type, p.id, p.version)
        .run();
      if (!updated.meta.changes)
        throw new HttpError(
          "The receipt changed during upload. Refresh and try again.",
          409,
        );
    } catch (e) {
      await bucket().delete(key);
      throw e;
    }
    if (p.receipt_key)
      await bucket()
        .delete(p.receipt_key)
        .catch(() => {});
    return json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
