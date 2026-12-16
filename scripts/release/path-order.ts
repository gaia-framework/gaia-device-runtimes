// Release digests must keep the existing UTF-16 path order on every host.
export function compareReleasePaths(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
