import { BlockList, isIP } from "node:net";

// KEEP: Cloudflare's published ranges (https://www.cloudflare.com/ips/). CF-Connecting-IP is
// believed only when one of these is the peer, because any direct caller can send that header.
const CLOUDFLARE_RANGES = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
];

const family = (address: string) => (isIP(address) === 4 ? "ipv4" : "ipv6");

const cloudflare = new BlockList();
for (const range of CLOUDFLARE_RANGES) {
  const [network = "", prefix] = range.split("/");
  cloudflare.addSubnet(network, Number(prefix), family(network));
}

function parseAddress(value: string | null | undefined): string | null {
  const candidate = value?.trim().split("%")[0] ?? "";
  if (isIP(candidate) === 4) return candidate;
  if (isIP(candidate) !== 6) return null;
  const canonical = new URL(`http://[${candidate}]`).hostname.slice(1, -1);
  const mapped = canonical.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!mapped) return canonical;
  return mapped
    .slice(1)
    .flatMap((group) => {
      const bits = Number.parseInt(group, 16);
      return [bits >> 8, bits & 255];
    })
    .join(".");
}

function networkOf(address: string) {
  if (isIP(address) === 4) return address;
  const [head = "", tail] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array<string>(zeros).fill("0"), ...right];
  return `${groups.slice(0, 4).join(":")}::/64`;
}

export function clientNetwork(headers: Headers): string | null {
  const peer =
    parseAddress(headers.get("x-real-ip")) ??
    parseAddress(headers.get("x-forwarded-for")?.split(",").at(-1));
  if (!peer) return null;
  const connecting = parseAddress(headers.get("cf-connecting-ip"));
  return networkOf(connecting && cloudflare.check(peer, family(peer)) ? connecting : peer);
}
