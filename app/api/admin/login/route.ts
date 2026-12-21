import { NextResponse } from "next/server";
import { checkPassword, signIn, signOut } from "@/lib/auth";
import { currentBusiness } from "@/lib/business";

export async function POST(req: Request) {
  const biz = await currentBusiness();
  if (!biz) return NextResponse.json({ error: "No booking page here" }, { status: 404 });
  const { password, action } = await req.json().catch(() => ({}));
  if (action === "logout") {
    await signOut();
    return NextResponse.json({ ok: true });
  }
  // Small fixed delay blunts password guessing.
  await new Promise((r) => setTimeout(r, 400));
  if (!checkPassword(biz, String(password ?? ""))) {
    return NextResponse.json({ error: "That password isn't right" }, { status: 401 });
  }
  await signIn(biz);
  return NextResponse.json({ ok: true });
}
