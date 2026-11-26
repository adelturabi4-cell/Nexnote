import { z } from "zod";
import { authenticateRequest } from "@/lib/api-auth";
import { getAdminUsage, setUserUsageLimits } from "@/lib/ai-usage";

const limitSchema = z.object({
  uid: z.string().trim().min(1).max(128),
  dailyLimit: z.number().int().positive().max(100_000).nullable(),
  monthlyLimit: z.number().int().positive().max(1_000_000).nullable(),
});

async function requireAdmin(request: Request) {
  const result = await authenticateRequest(request);
  if (result.error) return result;
  if (!result.user.isAdmin) {
    return {
      error: Response.json({ error: "Administrator access is required." }, { status: 403 }),
    };
  }
  return result;
}

export async function GET(request: Request) {
  const { user, error } = await requireAdmin(request);
  if (error) return error;

  try {
    const overview = await getAdminUsage();
    return Response.json({
      ...overview,
      providerAvailable: Boolean(process.env.GEMINI_API_KEY),
    });
  } catch (usageError) {
    console.error("Could not load administrator Gemini usage.", { uid: user.uid, usageError });
    return Response.json({ error: "Could not load administrator AI usage right now." }, { status: 503 });
  }
}

export async function PATCH(request: Request) {
  const { user, error } = await requireAdmin(request);
  if (error) return error;

  let body: z.infer<typeof limitSchema>;
  try {
    body = limitSchema.parse(await request.json());
  } catch {
    return Response.json(
      { error: "Provide a user ID and valid positive daily and monthly limits (or null for defaults)." },
      { status: 400 },
    );
  }

  try {
    await setUserUsageLimits(body.uid, body.dailyLimit, body.monthlyLimit);
    return Response.json({ success: true });
  } catch (usageError) {
    console.error("Could not update per-user Gemini limits.", { adminUid: user.uid, usageError });
    return Response.json({ error: "Could not update limits. Please try again." }, { status: 503 });
  }
}
