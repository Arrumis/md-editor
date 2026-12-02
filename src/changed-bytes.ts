export function changedByteCount(before: string, after: string): number {
  const encoder = new TextEncoder();
  const oldBytes = encoder.encode(before);
  const newBytes = encoder.encode(after);
  let prefix = 0;
  while (prefix < oldBytes.length && prefix < newBytes.length && oldBytes[prefix] === newBytes[prefix]) prefix++;
  let suffix = 0;
  while (suffix < oldBytes.length - prefix && suffix < newBytes.length - prefix
    && oldBytes[oldBytes.length - suffix - 1] === newBytes[newBytes.length - suffix - 1]) suffix++;
  return Math.max(oldBytes.length - prefix - suffix, newBytes.length - prefix - suffix);
}
