import type { Express, Response } from "express";
import { adminDb } from "./admin";
import { requireAuth, rateLimit } from "./security";

type Plan = "free" | "pro" | "agency";
const LIMITS: Record<Plan, number> = { free: 10000, pro: 250000, agency: 2000000 };

const profileRef = (uid: string) => adminDb.doc(`users/${uid}/settings/config`);

export function registerPayments(app: Express, config: any) {
  async function paypal(path: string, body?: unknown) {
    const { clientId, clientSecret, mode } = config.paypal;
    if (!clientId || !clientSecret) throw new Error("Payments are not configured");
    const base = mode === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
    const auth = await fetch(`${base}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    if (!auth.ok) throw new Error("PayPal authentication failed");
    const { access_token } = await auth.json();
    const res = await fetch(`${base}${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = res.status === 204 ? {} : await res.json();
    if (!res.ok) throw new Error(data.message || `PayPal request failed (${res.status})`);
    return data;
  }

  async function savePlan(uid: string, plan: Plan, subscriptionId: string) {
    await profileRef(uid).set({
      profile: {
        uid,
        plan,
        subscriptionId,
        subscriptionStatus: plan === "free" ? "canceled" : "active",
        monthlyAIWordLimit: LIMITS[plan],
        updatedAt: Date.now(),
      },
    }, { merge: true });
    return (await profileRef(uid).get()).data()!.profile;
  }

  /** PayPal is the source of truth: look the subscription up and apply it. */
  async function sync(subscriptionId: string) {
    const sub = await paypal(`/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}`);
    const uid: string = sub.custom_id;
    if (!uid) throw new Error("Subscription has no user");
    const paid: Plan | null = sub.plan_id === config.tiers.pro.planId ? "pro"
      : sub.plan_id === config.tiers.agency.planId ? "agency" : null;
    if (!paid) throw new Error("Unknown PayPal plan");

    if (sub.status === "ACTIVE") return { uid, profile: await savePlan(uid, paid, sub.id) };
    // An old or unapproved subscription must not downgrade the current one
    const current = (await profileRef(uid).get()).data()?.profile;
    if (current?.subscriptionId === sub.id) return { uid, profile: await savePlan(uid, "free", sub.id) };
    throw new Error("Subscription is not active");
  }

  const fail = (res: Response, err: any) => {
    console.error("PayPal error:", err.message);
    res.status(502).json({ error: err.message || "Payment request failed" });
  };

  app.post("/api/paypal/create-subscription", requireAuth, rateLimit(10), async (req, res) => {
    try {
      const { uid, email } = res.locals.user;
      const planName = req.body.planName === "agency" ? "agency" : "pro";
      const appUrl = process.env.APP_URL;
      if (!appUrl) throw new Error("APP_URL is not configured");
      // One subscription at a time, so nobody is billed twice
      const current = (await profileRef(uid).get()).data()?.profile;
      if (current?.subscriptionId && current.plan !== "free") {
        return res.status(409).json({ error: "Cancel your current plan (choose Free) before changing plans." });
      }
      const sub = await paypal("/v1/billing/subscriptions", {
        plan_id: config.tiers[planName].planId,
        custom_id: uid,
        subscriber: { email_address: email },
        application_context: {
          brand_name: "manus AI Publishing",
          shipping_preference: "NO_SHIPPING",
          user_action: "SUBSCRIBE_NOW",
          return_url: appUrl,
          cancel_url: appUrl,
        },
      });
      res.json({ subscriptionId: sub.id, approveUrl: sub.links?.find((l: any) => l.rel === "approve")?.href });
    } catch (err) {
      fail(res, err);
    }
  });

  app.post("/api/paypal/verify-subscription", requireAuth, rateLimit(10), async (req, res) => {
    try {
      const result = await sync(String(req.body.subscriptionId));
      if (result.uid !== res.locals.user.uid) return res.status(403).json({ error: "Not your subscription" });
      res.json({ success: true, profile: result.profile });
    } catch (err) {
      fail(res, err);
    }
  });

  app.post("/api/paypal/cancel-subscription", requireAuth, rateLimit(10), async (_req, res) => {
    try {
      const { uid } = res.locals.user;
      const id = (await profileRef(uid).get()).data()?.profile?.subscriptionId;
      if (!id) return res.status(400).json({ error: "No PayPal subscription on file. Cancel it in your PayPal account." });
      const sub = await paypal(`/v1/billing/subscriptions/${id}`);
      if (sub.status === "ACTIVE") await paypal(`/v1/billing/subscriptions/${id}/cancel`, { reason: "Cancelled in app" });
      res.json({ profile: await savePlan(uid, "free", id) });
    } catch (err) {
      fail(res, err);
    }
  });

  app.post("/api/paypal/webhook", async (req, res) => {
    try {
      const header = (name: string) => req.headers[name];
      const verdict = await paypal("/v1/notifications/verify-webhook-signature", {
        auth_algo: header("paypal-auth-algo"),
        cert_url: header("paypal-cert-url"),
        transmission_id: header("paypal-transmission-id"),
        transmission_sig: header("paypal-transmission-sig"),
        transmission_time: header("paypal-transmission-time"),
        webhook_id: process.env.PAYPAL_WEBHOOK_ID,
        webhook_event: req.body,
      });
      if (verdict.verification_status !== "SUCCESS") return res.status(401).json({ error: "Bad signature" });
      if (String(req.body.event_type).startsWith("BILLING.SUBSCRIPTION.")) {
        await sync(req.body.resource.id).catch((e) => {
          if (e.message !== "Subscription is not active") throw e;
        });
      }
      res.json({ received: true });
    } catch (err) {
      fail(res, err);
    }
  });
}
