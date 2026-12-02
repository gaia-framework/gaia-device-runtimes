export interface PublishedPackage {
  name?: string;
  version?: string;
  gitHead?: string;
  dist?: {
    tarball?: string;
    integrity?: string;
  };
}

export async function publicPackage(name: string, version: string, request = fetch): Promise<PublishedPackage | undefined> {
  const url = new URL(`/${encodeURIComponent(name)}/${encodeURIComponent(version)}`, "https://registry.npmjs.org");
  const response = await request(url, { redirect: "error" });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Registry metadata lookup failed: HTTP ${response.status}`);
  const metadata: unknown = await response.json();
  if (!metadata || typeof metadata !== "object" || !("name" in metadata) || metadata.name !== name
    || !("version" in metadata) || metadata.version !== version || !("gitHead" in metadata)
    || typeof metadata.gitHead !== "string" || !/^[a-f0-9]{40}$/.test(metadata.gitHead)
    || !("dist" in metadata) || !metadata.dist || typeof metadata.dist !== "object"
    || !("integrity" in metadata.dist) || typeof metadata.dist.integrity !== "string"
    || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(metadata.dist.integrity)
    || !("tarball" in metadata.dist) || typeof metadata.dist.tarball !== "string") {
    throw new Error("Registry metadata does not match the expected package, source commit or SHA-512 integrity");
  }
  return { name, version, gitHead: metadata.gitHead, dist: { integrity: metadata.dist.integrity, tarball: metadata.dist.tarball } };
}
