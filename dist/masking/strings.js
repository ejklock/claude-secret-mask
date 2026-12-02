                                                                                   

export function isRecord(value         )                                   {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Maps every string leaf: arrays and plain objects are recursed, any other value is kept.
 * `changed` is true when some leaf came back different from what went in.
 */
export function mapStrings(value         , map                          )                {
  if (typeof value === "string") {
    const mapped = map(value);
    return { value: mapped, changed: mapped !== value };
  }
  if (Array.isArray(value)) {
    const items = value.map((item         ) => mapStrings(item, map));
    return { value: items.map((item) => item.value), changed: items.some((item) => item.changed) };
  }
  if (isRecord(value)) {
    const entries = Object.entries(value).map(([key, item])                          => [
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
