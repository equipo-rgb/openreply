/**
 * Sends a body to an address someone typed in, and only out to the internet.
 *
 * The name is resolved here and the connection goes to that same address, so a
 * name that changes its mind cannot lead inside the server's own network.
 */
import { lookup } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

const inside = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const)
  inside.addSubnet(network, prefix, "ipv4");

const MAPPED = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i;

/** Of IPv6 only what is given out to the public, without the ranges that carry an IPv4 inside. */
export function isPublicAddress(address: string): boolean {
  const mapped = MAPPED.exec(address)?.[1];
  if (mapped || isIP(address) === 4) return !inside.check(mapped ?? address, "ipv4");
  return isIP(address) === 6 && /^[23]/.test(address) && !/^(?:2002:|2001:(?:0{0,4}:|db8:))/i.test(address);
}

const NOT_PUBLIC = "Esa dirección no está en internet";
const onlyPublic: LookupFunction = (hostname, options, done) =>
  lookup(hostname, { ...options, all: true }, (error, found) => {
    if (error) return done(error, "");
    const good = found.filter(({ address }) => isPublicAddress(address));
    if (good.length === 0 || good.length < found.length) return done(new Error(NOT_PUBLIC), "");
    if (options.all) done(null, good);
    else done(null, good[0].address, good[0].family);
  });

/** The status it answered with. Redirects are not followed. */
export function postOut(url: string, body: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const { protocol, hostname, port } = new URL(url);
    const literal = hostname.replace(/^\[|\]$/g, "");
    if (protocol !== "https:" || (port && port !== "443") || (isIP(literal) && !isPublicAddress(literal))) return reject(new Error(NOT_PUBLIC));
    const sent = request(url, { method: "POST", lookup: onlyPublic, headers: { ...headers, "Content-Length": Buffer.byteLength(body) }, signal: AbortSignal.timeout(15_000) }, (answer) => {
      answer.destroy();
      resolve(answer.statusCode ?? 0);
    });
    sent.on("error", reject);
    sent.end(body);
  });
}
