// Simplified SSRF guard: only globally routable addresses are allowed.
// Adapted from dsh-free-search (MIT, github.com/DDDMUC/dsh-free-search);
// the fake-ip/CIDR allowlist machinery is dropped — loopback, private,
// link-local (incl. cloud metadata), CGNAT, multicast and reserved ranges
// stay blocked unconditionally.

import dns from "node:dns";
import net from "node:net";

function ipv4Parts(address) {
  const parts = String(address).split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return parts;
}

function isPublicIPv4(address) {
  const parts = ipv4Parts(address);
  if (parts === null) return false;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return false; // this-network / private / loopback
  if (a === 169 && b === 254) return false; // link-local (incl. cloud metadata 169.254.169.254)
  if (a === 172 && b >= 16 && b <= 31) return false; // private
  if (a === 192 && b === 168) return false; // private
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT / fake-ip ranges
  if (a >= 224) return false; // multicast / reserved
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return false; // benchmark / doc / fake-ip
  if (a === 192 && b === 0) return false; // IETF protocol assignments
  if (a === 203 && b === 0) return false; // documentation
  return true;
}

function isPublicIPv6(address) {
  const value = String(address).toLowerCase();
  if (value === "::" || value === "::1") return false;
  if (value.startsWith("::ffff:")) return isPublicIPv4(value.slice(7));
  if (value.startsWith("fc") || value.startsWith("fd")) return false; // ULA
  if (/^fe[89ab]/.test(value)) return false; // link-local
  if (value.startsWith("ff")) return false; // multicast
  if (value.startsWith("2001:db8")) return false; // documentation
  // Transition prefixes embed an IPv4 inside; block them (compressed forms
  // start with the same ASCII prefix, so string checks suffice).
  if (value.startsWith("2002:")) return false; // 6to4
  if (value.startsWith("64:ff9b:")) return false; // NAT64
  if (value.startsWith("2001:0") || value.startsWith("2001::")) return false; // Teredo
  return true;
}

export function isPublicAddress(address) {
  const text = String(address);
  const family = net.isIP(text);
  if (!family) return false;
  return family === 4 ? isPublicIPv4(text) : isPublicIPv6(text);
}

function bareHost(hostname) {
  return String(hostname).replace(/^\[/, "").replace(/\]$/, "");
}

/** dns.lookup replacement that refuses private addresses (redirects included). */
export function makeSafeLookup() {
  return function lookup(hostname, options, callback) {
    const host = bareHost(hostname);
    dns.lookup(host, { ...options, all: true }, (error, addresses) => {
      if (error) {
        callback(error);
        return;
      }
      const list = Array.isArray(addresses) ? addresses : [];
      const blocked = list.find((entry) => !isPublicAddress(entry.address));
      if (blocked) {
        callback(new Error(`SSRF blocked: ${host} resolves to private address ${blocked.address}`));
        return;
      }
      if (options?.all) {
        callback(null, list);
        return;
      }
      callback(null, list[0]?.address, list[0]?.family);
    });
  };
}

export const safeLookup = makeSafeLookup();

/** Reject non-http(s) URLs, embedded credentials, and private targets. */
export async function assertPublicUrl(rawUrl) {
  let target;
  try {
    target = new URL(String(rawUrl ?? ""));
  } catch {
    throw new Error("invalid URL");
  }
  if (target.protocol !== "https:" && target.protocol !== "http:") {
    throw new Error(`only http(s) URLs are supported (got "${target.protocol}")`);
  }
  if (target.username || target.password) throw new Error("URLs with embedded credentials are not allowed");
  const host = bareHost(target.hostname);
  if (host === "") throw new Error("URL has no host");
  if (net.isIP(host)) {
    if (!isPublicAddress(host)) throw new Error(`SSRF blocked: ${host} is a private address`);
    return target;
  }
  let addresses;
  try {
    addresses = await dns.promises.lookup(host, { all: true });
  } catch (error) {
    throw new Error(`DNS lookup failed for ${host}: ${error?.message ?? String(error)}`);
  }
  const blocked = (Array.isArray(addresses) ? addresses : []).find((entry) => !isPublicAddress(entry.address));
  if (blocked) throw new Error(`SSRF blocked: ${host} resolves to private address ${blocked.address}`);
  return target;
}