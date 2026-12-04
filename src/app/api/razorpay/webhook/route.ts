import { NextRequest } from "next/server";
import { handleRazorpayWebhook } from "@/lib/payments/razorpay-webhook-handler";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  return handleRazorpayWebhook(req);
}
