import { FieldPath, type DocumentReference, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";

export type UsageLimits = {
  dailyLimit: number;
  monthlyLimit: number;
  minuteLimit: number;
};

export type UsagePeriod = {
  requests: number;
  inputTokens: number;
  outputTokens: number;
};

export type AdminUserUsage = {
  uid: string;
  email: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  dailyLimit: number;
  monthlyLimit: number;
};

export class UsageLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageLimitError";
  }
}

function positiveLimit(value: string | undefined, fallback: number, name: string) {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive whole number.`);
  }
  return parsed;
}

export function getDefaultUsageLimits(): UsageLimits {
  return {
    dailyLimit: positiveLimit(process.env.AI_DEFAULT_DAILY_LIMIT, 25, "AI_DEFAULT_DAILY_LIMIT"),
    monthlyLimit: positiveLimit(
      process.env.AI_DEFAULT_MONTHLY_LIMIT,
      300,
      "AI_DEFAULT_MONTHLY_LIMIT",
    ),
    minuteLimit: positiveLimit(process.env.AI_PER_MINUTE_LIMIT, 8, "AI_PER_MINUTE_LIMIT"),
  };
}

function periodIds(now: Date) {
  const day = now.toISOString().slice(0, 10);
  return {
    day,
    month: day.slice(0, 7),
    minute: now.toISOString().slice(0, 16),
  };
}

function usageReference(uid: string, period: "day" | "month" | "minute", key: string) {
  if (!adminDb) throw new Error("Firebase Admin is not configured.");
  return adminDb.collection("users").doc(uid).collection("aiUsage").doc(`${period}-${key}`);
}

function readUsage(snapshot: { get(field: string): unknown }): UsagePeriod {
  return {
    requests: Number(snapshot.get("requests") ?? 0),
    inputTokens: Number(snapshot.get("inputTokens") ?? 0),
    outputTokens: Number(snapshot.get("outputTokens") ?? 0),
  };
}

function resolveLimits(settings: { get(field: string): unknown }, defaults: UsageLimits): UsageLimits {
  const dailyLimit = Number(settings.get("dailyLimit"));
  const monthlyLimit = Number(settings.get("monthlyLimit"));
  return {
    dailyLimit:
      Number.isSafeInteger(dailyLimit) && dailyLimit > 0 ? dailyLimit : defaults.dailyLimit,
    monthlyLimit:
      Number.isSafeInteger(monthlyLimit) && monthlyLimit > 0 ? monthlyLimit : defaults.monthlyLimit,
    minuteLimit: defaults.minuteLimit,
  };
}

export async function getUserUsage(uid: string, now = new Date()) {
  if (!adminDb) throw new Error("Firebase Admin is not configured.");
  const ids = periodIds(now);
  const userRef = adminDb.collection("users").doc(uid);
  const [daySnapshot, monthSnapshot, settingsSnapshot] = await Promise.all([
    usageReference(uid, "day", ids.day).get(),
    usageReference(uid, "month", ids.month).get(),
    userRef.collection("settings").doc("ai").get(),
  ]);
  const defaults = getDefaultUsageLimits();
  const limits = resolveLimits(settingsSnapshot, defaults);
  return {
    day: readUsage(daySnapshot),
    month: readUsage(monthSnapshot),
    limits,
    defaults: { dailyLimit: defaults.dailyLimit, monthlyLimit: defaults.monthlyLimit },
  };
}

export async function reserveAiRequest(
  uid: string,
  email: string,
  now = new Date(),
): Promise<DocumentReference[]> {
  if (!adminDb) throw new Error("Firebase Admin is not configured.");
  const ids = periodIds(now);
  const references = [
    usageReference(uid, "day", ids.day),
    usageReference(uid, "month", ids.month),
    usageReference(uid, "minute", ids.minute),
  ];
  const settingsRef = adminDb.collection("users").doc(uid).collection("settings").doc("ai");
  const defaults = getDefaultUsageLimits();

  await adminDb.runTransaction(async (transaction) => {
    const [daySnapshot, monthSnapshot, minuteSnapshot, settingsSnapshot] = await Promise.all(
      [...references.map((reference) => transaction.get(reference)), transaction.get(settingsRef)],
    );
    const limits = resolveLimits(settingsSnapshot, defaults);
    const counts = [
      Number(daySnapshot.get("requests") ?? 0),
      Number(monthSnapshot.get("requests") ?? 0),
      Number(minuteSnapshot.get("requests") ?? 0),
    ];
    if (counts[0] >= limits.dailyLimit) {
      throw new UsageLimitError("You have reached your daily AI request limit. Try again tomorrow.");
    }
    if (counts[1] >= limits.monthlyLimit) {
      throw new UsageLimitError("You have reached your monthly AI request limit.");
    }
    if (counts[2] >= limits.minuteLimit) {
      throw new UsageLimitError("You’re sending requests too quickly. Wait a minute and try again.");
    }

    references.forEach((reference, index) => {
      transaction.set(
        reference,
        {
          uid,
          email,
          scope: ["day", "month", "minute"][index],
          periodKey: [ids.day, ids.month, ids.minute][index],
          requests: counts[index] + 1,
          updatedAt: now.toISOString(),
        },
        { merge: true },
      );
    });
  });
  return references;
}

export async function recordGeminiTokens(
  references: DocumentReference[],
  inputTokens: number,
  outputTokens: number,
) {
  if (!adminDb) throw new Error("Firebase Admin is not configured.");
  await adminDb.runTransaction(async (transaction) => {
    const snapshots = await Promise.all(references.map((reference) => transaction.get(reference)));
    references.forEach((reference, index) => {
      transaction.set(
        reference,
        {
          inputTokens: Number(snapshots[index].get("inputTokens") ?? 0) + inputTokens,
          outputTokens: Number(snapshots[index].get("outputTokens") ?? 0) + outputTokens,
          updatedAt: new Date().toISOString(),
        },
        { merge: true },
      );
    });
  });
}

async function loadMonthlyUsage(month: string) {
  if (!adminDb) throw new Error("Firebase Admin is not configured.");
  const totals = new Map<string, AdminUserUsage>();
  const pageSize = 500;
  let cursor: QueryDocumentSnapshot | undefined;

  while (true) {
    let query = adminDb
      .collectionGroup("aiUsage")
      .where("scope", "==", "month")
      .where("periodKey", "==", month)
      .orderBy(FieldPath.documentId())
      .limit(pageSize);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    for (const snapshot of page.docs) {
      const uid = String(snapshot.get("uid") ?? snapshot.ref.parent.parent?.id ?? "");
      if (!uid) continue;
      const usage = readUsage(snapshot);
      const current = totals.get(uid);
      totals.set(uid, {
        uid,
        email: String(snapshot.get("email") ?? current?.email ?? ""),
        requests: (current?.requests ?? 0) + usage.requests,
        inputTokens: (current?.inputTokens ?? 0) + usage.inputTokens,
        outputTokens: (current?.outputTokens ?? 0) + usage.outputTokens,
        dailyLimit: 0,
        monthlyLimit: 0,
      });
    }
    if (page.size < pageSize) break;
    cursor = page.docs[page.docs.length - 1];
  }
  return totals;
}

export async function getAdminUsage(now = new Date()) {
  if (!adminDb) throw new Error("Firebase Admin is not configured.");
  const db = adminDb;
  const month = now.toISOString().slice(0, 7);
  const totals = await loadMonthlyUsage(month);
  const users = await Promise.all(
    [...totals.values()].map(async (usage) => {
      const settings = await db
        .collection("users")
        .doc(usage.uid)
        .collection("settings")
        .doc("ai")
        .get();
      const limits = resolveLimits(settings, getDefaultUsageLimits());
      return { ...usage, dailyLimit: limits.dailyLimit, monthlyLimit: limits.monthlyLimit };
    }),
  );
  users.sort((first, second) => second.requests - first.requests);
  return {
    month,
    totals: users.reduce(
      (total, user) => ({
        users: total.users + 1,
        requests: total.requests + user.requests,
        inputTokens: total.inputTokens + user.inputTokens,
        outputTokens: total.outputTokens + user.outputTokens,
      }),
      { users: 0, requests: 0, inputTokens: 0, outputTokens: 0 },
    ),
    defaults: getDefaultUsageLimits(),
    users,
  };
}

export async function setUserUsageLimits(
  uid: string,
  dailyLimit: number | null,
  monthlyLimit: number | null,
) {
  if (!adminDb) throw new Error("Firebase Admin is not configured.");
  const reference = adminDb.collection("users").doc(uid).collection("settings").doc("ai");
  const update: Record<string, number | null | string> = { updatedAt: new Date().toISOString() };
  if (dailyLimit === null) update.dailyLimit = null;
  else update.dailyLimit = dailyLimit;
  if (monthlyLimit === null) update.monthlyLimit = null;
  else update.monthlyLimit = monthlyLimit;
  await reference.set(update, { merge: true });
}
