export function pathSegment(id: string): string {
  if (typeof id !== "string" || !id || id === "." || id === ".." || /[\\/]/.test(id)) {
    throw new Error("Expected a single non-empty GAIA resource ID.");
  }
  return encodeURIComponent(id);
}

export function stripTrailingSlash(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end--;
  return value.slice(0, end);
}
