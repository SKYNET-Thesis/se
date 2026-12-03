import { BadRequestException } from "@nestjs/common";

/** Normalises user text: strips control characters (keeps newline/tab), trims, enforces 1..max. Rendering is plain text in the web client (React escapes it). */
export function cleanText(value: unknown, max: number, label: string, min = 1): string {
  if (typeof value !== "string") throw new BadRequestException(`${label} is required.`);
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  if (text.length < min || text.length > max) throw new BadRequestException(`${label} must be ${min}-${max} characters.`);
  return text;
}

export function pageParams(page: unknown, pageSize: unknown): { limit: number; offset: number; page: number } {
  const p = Math.max(1, Number.isInteger(Number(page)) ? Number(page) : 1);
  const s = Number.isInteger(Number(pageSize)) && Number(pageSize) >= 1 ? Math.min(50, Number(pageSize)) : 20;
  return { limit: s, offset: (p - 1) * s, page: p };
}
