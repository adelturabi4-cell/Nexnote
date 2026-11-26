import { adminAuth, isFirebaseAdminConfigured } from "@/lib/firebase-admin";

export type ApiUser = {
  uid: string;
  email: string;
  isAdmin: boolean;
};

export async function authenticateRequest(
  request: Request,
): Promise<{ user: ApiUser; error?: never } | { user?: never; error: Response }> {
  if (!isFirebaseAdminConfigured || !adminAuth) {
    return {
      error: Response.json(
        { error: "Authentication services are not configured on the server." },
        { status: 503 },
      ),
    };
  }

  const authorization = request.headers.get("authorization");
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) {
    return { error: Response.json({ error: "Sign in is required." }, { status: 401 }) };
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token, true);
    return {
      user: {
        uid: decoded.uid,
        email: decoded.email ?? "",
        isAdmin: decoded.admin === true,
      },
    };
  } catch {
    return {
      error: Response.json(
        { error: "Your session is invalid or expired. Sign in again." },
        { status: 401 },
      ),
    };
  }
}
