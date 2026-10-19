export type MappedStrings = { readonly value: unknown; readonly changed: boolean };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Maps every string leaf: arrays and plain objects are recursed, any other value is kept.
 * `changed` is true when some leaf came back different from what went in.
 */
export function mapStrings(value: unknown, map: (text: string) => string): MappedStrings {
  if (typeof value === "string") {
    const mapped = map(value);
    return { value: mapped, changed: mapped !== value };
  }
  if (Array.isArray(value)) {
    const items = value.map((item: unknown) => mapStrings(item, map));
    return { value: items.map((item) => item.value), changed: items.some((item) => item.changed) };
  }
  if (isRecord(value)) {
    const entries = Object.entries(value).map(([key, item]): [string, MappedStrings] => [
      key,
      mapStrings(item, map),
    ]);
    return {
      value: Object.fromEntries(entries.map(([key, item]) => [key, item.value])),
      changed: entries.some(([, item]) => item.changed),
    };
  }
  return { value, changed: false };
}
