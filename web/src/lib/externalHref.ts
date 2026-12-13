/** `url` if it is an absolute http(s) URL, else undefined, so a third-party data: or custom-scheme link renders as plain text. */
export function externalHref(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:" ? url : undefined;
  } catch {
    return undefined;
  }
}
