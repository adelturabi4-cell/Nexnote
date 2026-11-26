import { authenticateRequest } from "@/lib/api-auth";
import { getUserUsage } from "@/lib/ai-usage";

export async function GET(request: Request) {
  const { user, error } = await authenticateRequest(request);
  if (error) return error;

  try {
    const usage = await getUserUsage(user.uid);
    return Response.json({
      ...usage,
      providerAvailable: Boolean(process.env.GEMINI_API_KEY),
    });
  } catch (usageError) {
    console.error("Could not load user Gemini usage.", usageError);
    return Response.json({ error: "Could not load AI usage right now." }, { status: 503 });
  }
}
