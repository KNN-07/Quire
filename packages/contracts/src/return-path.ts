// Inspect encoded ASCII as well as the wire spelling. Return only the original URL.
function inspectEscapes(value: string): string | null {
  const asciiEscape = /%([0-7][0-9a-f])/gi;
  let current = value;
  for (let depth = 0; depth < 4; depth++) {
    const decoded = current.replace(asciiEscape, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
    if (decoded === current) return current;
    current = decoded;
  }
  return asciiEscape.test(current) ? null : current;
}

export function localReturnUrl(value: string | null, origin: string): URL | null {
  if (!value?.startsWith("/")) return null;
  const inspected = inspectEscapes(value);
  if (inspected === null || inspected.startsWith("//") || inspected.includes("\\")
    || Array.from(inspected).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) return null;
  const normalized = new URL(inspected, origin);
  if (normalized.origin !== new URL(origin).origin || normalized.pathname.startsWith("//")) return null;
  const target = new URL(value, origin);
  const fragment = inspectEscapes(target.hash);
  if (target.origin !== new URL(origin).origin || target.pathname.startsWith("//")
    || Array.from(target.searchParams.keys()).some(key => inspectEscapes(key)?.toLowerCase() === "share")
    || fragment === null || /(?:^#|[?&])share=/i.test(fragment)) return null;
  return target;
}
