import { describe, expect, it } from "vitest";
import { clientNetwork } from "@/lib/client-address";

const network = (headers: Record<string, string>) => clientNetwork(new Headers(headers));
const CLOUDFLARE_PEER = "172.64.10.20";

describe("clientNetwork", () => {
  it("uses the visitor Cloudflare names when Cloudflare is the peer", () => {
    expect(network({ "x-real-ip": CLOUDFLARE_PEER, "cf-connecting-ip": "203.0.113.7" })).toBe(
      "203.0.113.7",
    );
    expect(network({ "x-real-ip": "2606:4700:10::1", "cf-connecting-ip": "203.0.113.7" })).toBe(
      "203.0.113.7",
    );
  });

  it("ignores CF-Connecting-IP from a peer that is not Cloudflare", () => {
    expect(network({ "x-real-ip": "198.51.100.4", "cf-connecting-ip": "203.0.113.7" })).toBe(
      "198.51.100.4",
    );
    expect(network({ "cf-connecting-ip": "203.0.113.7" })).toBeNull();
  });

  it("keeps the proxy's X-Real-IP when it already names the visitor", () => {
    expect(
      network({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "203.0.113.7, 172.64.10.20" }),
    ).toBe("203.0.113.7");
  });

  it("falls back to the last forwarded hop, never an earlier one", () => {
    expect(network({ "x-forwarded-for": "10.0.0.1, 198.51.100.4" })).toBe("198.51.100.4");
    expect(
      network({
        "x-forwarded-for": `203.0.113.7, ${CLOUDFLARE_PEER}`,
        "cf-connecting-ip": "203.0.113.7",
      }),
    ).toBe("203.0.113.7");
  });

  it("treats one IPv6 /64 as one sender", () => {
    const first = network({ "x-real-ip": "2001:db8:1:2::1" });
    expect(first).toBe("2001:db8:1:2::/64");
    expect(network({ "x-real-ip": "2001:0DB8:0001:0002:ffff:ffff:ffff:ffff" })).toBe(first);
    expect(network({ "x-real-ip": "2001:db8:1:3::1" })).not.toBe(first);
    expect(network({ "x-real-ip": "2001:db8::1" })).toBe("2001:db8:0:0::/64");
    expect(network({ "x-real-ip": "::1" })).toBe("0:0:0:0::/64");
  });

  it("reads an IPv4-mapped IPv6 address as IPv4", () => {
    expect(network({ "x-real-ip": "::ffff:203.0.113.7" })).toBe("203.0.113.7");
  });

  it("returns nothing for missing or malformed addresses", () => {
    expect(network({})).toBeNull();
    expect(network({ "x-real-ip": "unknown" })).toBeNull();
    expect(network({ "x-forwarded-for": "198.51.100.4, nonsense" })).toBeNull();
  });
});
