import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";

export const DEMO_PERSONAS = {
  "sales-rep": { userId: "demo-persona:sales-rep", label: "Sales Rep", role: "sales_rep" },
  "sales-manager": { userId: "demo-persona:sales-manager", label: "Sales Manager / Approver", role: "sales_manager" },
} as const;

export type DemoPersonaId = keyof typeof DEMO_PERSONAS;
const cookieName = "revpilot_demo_persona";
const sessionDurationMs = 2 * 60 * 60 * 1000;

export function demoModeEnabled() {
  if (process.env.NODE_ENV === "production") return process.env.REVPILOT_DEMO_MODE === "true";
  return process.env.REVPILOT_DEMO_MODE !== "false";
}

function signingSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (process.env.NODE_ENV === "test") return "test-only-revpilot-demo-persona-secret";
  return null;
}

function mac(persona: DemoPersonaId, expiresAt: number, secret: string) {
  return createHmac("sha256", secret).update(`${persona}.${expiresAt}`).digest("hex");
}

function readCookie(req: Request) {
  const header = req.headers.cookie ?? "";
  for (const part of header.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === cookieName) {
      try { return decodeURIComponent(value.join("=")); } catch { return null; }
    }
  }
  return null;
}

export function readDemoPersona(req: Request): DemoPersonaId | null {
  if (!demoModeEnabled()) return null;
  const secret = signingSecret();
  const token = readCookie(req);
  if (!secret || !token) return null;
  const [persona, expiry, providedMac, ...extra] = token.split(".");
  if (extra.length || !Object.hasOwn(DEMO_PERSONAS, persona) || !/^\d+$/.test(expiry ?? "") || !/^[a-f0-9]{64}$/.test(providedMac ?? "")) return null;
  const personaId = persona as DemoPersonaId;
  const expiresAt = Number(expiry);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return null;
  const expected = Buffer.from(mac(personaId, expiresAt, secret), "hex");
  const supplied = Buffer.from(providedMac!, "hex");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied) ? personaId : null;
}

export function issueDemoPersona(req: Request, res: Response, persona: DemoPersonaId | null) {
  if (!demoModeEnabled()) return false;
  const secret = signingSecret();
  if (!secret) return false;
  if (persona === null) {
    res.clearCookie(cookieName, { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/" });
    return true;
  }
  const expiresAt = Date.now() + sessionDurationMs;
  const token = `${persona}.${expiresAt}.${mac(persona, expiresAt, secret)}`;
  res.cookie(cookieName, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: sessionDurationMs,
  });
  return true;
}

export function personaIdentity(persona: DemoPersonaId) {
  return DEMO_PERSONAS[persona];
}
