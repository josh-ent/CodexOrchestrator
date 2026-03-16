import crypto from "node:crypto";

export function nowIso(): string {
  return new Date().toISOString();
}

export function json<T>(value: T): string {
  return JSON.stringify(value);
}

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) {
    return fallback;
  }
  return JSON.parse(value) as T;
}

export function hashText(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function createId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

export function sanitizeBranchSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9/_-]+/g, "-").replace(/\/+/g, "/");
}

export function overlapScore(a: string[], b: string[]): number {
  const set = new Set(a);
  let score = 0;
  for (const item of b) {
    if (set.has(item)) {
      score += 1;
    }
  }
  return score;
}

export function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}
