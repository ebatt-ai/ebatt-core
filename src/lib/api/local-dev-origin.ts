/**
 * #1925: an `http://localhost:` Origin is a development origin. Session auth accepts it only when
 * the request itself was served on a local host (`npm run dev`, `npm run preview`), never on
 * ebatt.ai or a branded tenant host. `requestHost` is the Host header, the value resolveTenant reads.
 */
const LOCAL_DEV_ORIGIN_PREFIX = "http://localhost:";
const LOCAL_REQUEST_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);

/** True when `origin` is an http://localhost: origin and the request's Host is localhost or 127.0.0.1. */
export function isLocalDevOrigin(origin: string, requestHost: string | null): boolean {
  if (!origin.startsWith(LOCAL_DEV_ORIGIN_PREFIX) || requestHost === null) return false;
  const hostname = requestHost.split(":")[0].trim().toLowerCase();
  return LOCAL_REQUEST_HOSTS.has(hostname);
}
