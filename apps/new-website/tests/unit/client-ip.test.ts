// @vitest-environment node
import { describe, expect, it } from "vitest";
import { clientIpFrom } from "@/lib/server/client-ip";

describe("clientIpFrom: the visitor's IP from X-Forwarded-For", () => {
  it("with no proxy (development) takes the socket address Next.js filled in", () => {
    expect(clientIpFrom("127.0.0.1", 0)).toBe("127.0.0.1");
    expect(clientIpFrom("::1", 0)).toBe("::1");
  });

  it("behind one proxy takes the address that proxy appended, not what the client claimed", () => {
    // The client wrote 1.2.3.4 itself; the load balancer appended the real address.
    expect(clientIpFrom("1.2.3.4, 198.51.100.20", 1)).toBe("198.51.100.20");
  });

  it("behind two proxies counts two from the end", () => {
    expect(clientIpFrom("1.2.3.4, 198.51.100.20, 10.0.0.5", 2)).toBe("198.51.100.20");
  });

  it("returns null when the chain is shorter than the configured hops", () => {
    expect(clientIpFrom("198.51.100.20", 2)).toBeNull();
  });

  it("normalises IPv4-mapped IPv6 and strips ports", () => {
    expect(clientIpFrom("::ffff:203.0.113.9", 1)).toBe("203.0.113.9");
    expect(clientIpFrom("203.0.113.9:51234", 1)).toBe("203.0.113.9");
    expect(clientIpFrom("[2001:db8::1]:443", 1)).toBe("2001:db8::1");
  });

  it.each([[null], [undefined], [""], ["not-an-ip"], ["999.1.1.1"], ["<script>"]])("returns null for %s", (value) => {
    expect(clientIpFrom(value, 1)).toBeNull();
  });
});
