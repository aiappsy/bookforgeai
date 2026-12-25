import type { Request, Response, NextFunction } from "express";
import { timingSafeEqual, createHash } from "crypto";
import { lookup } from "dns/promises";
import { BlockList, isIP } from "net";
import { adminAuth } from "./admin";

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.headers.authorization?.replace(/^Bearer /, "");
  if (!token) return res.status(401).json({ error: "Please sign in first." });
  try {
    res.locals.user = await adminAuth.verifyIdToken(token);
    next();
  } catch {
    res.status(401).json({ error: "Your session has expired. Please sign in again." });
  }
}

/** Simple in-memory limit per user (or IP) per minute. */
export function rateLimit(max: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = res.locals.user?.uid || req.ip || "unknown";
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, (h = { n: 0, reset: now + 60_000 }));
    if (++h.n > max) return res.status(429).json({ error: "Too many requests. Try again in a minute." });
    next();
  };
}

export function passcodeMatches(given: unknown, actual: string) {
  if (!actual || typeof given !== "string") return false;
  const hash = (v: string) => createHash("sha256").update(v).digest();
  return timingSafeEqual(hash(given), hash(actual));
}

const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) {
  blocked.addSubnet(net, bits, "ipv4");
}

async function assertPublic(url: URL) {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http(s) URLs are allowed");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
  for (const { address, family } of addresses) {
    // IPv6: only global unicast (2000::/3) is accepted
    const bad = family === 4 ? blocked.check(address, "ipv4") : !/^[23]/.test(address);
    if (bad) throw new Error("That address is not allowed");
  }
}

/** Fetch a public web page, re-checking every redirect. */
export async function safeFetch(raw: string): Promise<string> {
  let url = new URL(raw);
  for (let i = 0; i < 4; i++) {
    await assertPublic(url);
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url);
      continue;
    }
    let text = "";
    const decoder = new TextDecoder();
    for await (const chunk of res.body as any) {
      text += decoder.decode(chunk, { stream: true });
      if (text.length > 2_000_000) break;
    }
    return text;
  }
  throw new Error("Too many redirects");
}
