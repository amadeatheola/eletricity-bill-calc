import {
  bucket,
  db,
  failure,
  HttpError,
  identity,
  membership,
} from "@/lib/server";
export const dynamic = "force-dynamic";
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await identity();
    const { id } = await context.params;
    const p = await db()
      .prepare(
        "SELECT p.receipt_key,p.receipt_name,p.receipt_type,c.household_id,m.user_id FROM participants p JOIN calculations c ON c.id=p.calculation_id JOIN members m ON m.id=p.member_id WHERE p.id=?",
      )
      .bind(id)
      .first<{
        receipt_key: string | null;
        receipt_name: string;
        receipt_type: string;
        household_id: string;
        user_id: string;
      }>();
    if (!p?.receipt_key) throw new HttpError("Receipt not found.", 404);
    const { house } = await membership(p.household_id, user.userId);
    if (p.user_id !== user.userId && house.leader_id !== user.userId)
      throw new HttpError(
        "Only the uploader and household leader can view this receipt.",
        403,
      );
    const object = await bucket().get(p.receipt_key);
    if (!object) throw new HttpError("Receipt file not found.", 404);
    return new Response(object.body, {
      headers: {
        "Content-Type": p.receipt_type,
        "Content-Disposition": `attachment; filename="${p.receipt_name}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (e) {
    return failure(e);
  }
}
