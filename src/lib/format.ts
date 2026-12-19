export const money = (n: number) => `${n < 0 ? "-" : ""}₦${Math.abs(n).toLocaleString("en-NG")}`;
export const count = (n: number) => n.toLocaleString("en-NG");
export const date = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" });
export const time = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });
export const dayTime = (ms: number) => `${new Date(ms).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Africa/Lagos" })}, ${time(ms)}`;
export const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
/** Read a search param only if it is one of the allowed values, otherwise drop it. */
export const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | undefined =>
  allowed.find((a) => a === String(value));

/**
 * Finds phone numbers in pasted text or a CSV. A line of nothing but numbers gives all of them; a line with other columns
 * (names, dates) gives its first number. Lines with digits but no number are kept, so they get counted as invalid.
 */
export function findNumbers(text: string): string[] {
  const phone = (x: string) => /^[+\d\s().-]+$/.test(x) && x.replace(/\D/g, "").length >= 10;
  // "0803 123 4567" is one number; "08031234567 08031234568" is two.
  const split = (x: string) => (x.replace(/\D/g, "").length <= 15 ? [x] : x.split(/\s+/).filter(Boolean));
  return text.split(/\r?\n/).filter((line) => /\d/.test(line)).flatMap((line) => {
    const cells = line.split(/[,;\t|"]/).map((x) => x.trim()).filter(Boolean);
    if (cells.every(phone)) return cells.flatMap(split);
    return [cells.find(phone) ?? line.slice(0, 60)];
  });
}
