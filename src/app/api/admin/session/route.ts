import { NextRequest, NextResponse } from "next/server";
import {
  getStaffSessionFromRequest,
  isDirectBrowserDocumentRequest,
  directBrowserBlockedResponse,
} from "@/lib/auth/staff-session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (isDirectBrowserDocumentRequest(req)) {
    return directBrowserBlockedResponse();
  }

  const session = getStaffSessionFromRequest(req);
  if (!session) {
    return NextResponse.json(
      { authenticated: false, role: null },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, private",
        },
      }
    );
  }

  return NextResponse.json(
    {
      authenticated: true,
      role: session.role,
      email: session.email,
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, private",
      },
    }
  );
}
