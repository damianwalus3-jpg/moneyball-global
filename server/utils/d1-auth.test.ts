import { describe, expect, it } from "vitest";
import { readCookie } from "./d1-auth";

describe("D1 session cookie parsing", () => {
  it("reads and decodes the requested cookie", () => {
    const request = new Request("https://moneyball.test/api", {
      headers: { cookie: "theme=dark; moneyball_d1_session=abc%2Fdef" },
    });

    expect(readCookie(request, "moneyball_d1_session")).toBe("abc/def");
  });

  it("returns null for malformed percent-encoding instead of throwing", () => {
    const request = new Request("https://moneyball.test/api", {
      headers: { cookie: "moneyball_d1_session=%E0%A4%A" },
    });

    expect(() => readCookie(request, "moneyball_d1_session")).not.toThrow();
    expect(readCookie(request, "moneyball_d1_session")).toBeNull();
  });

  it("returns null when the requested cookie is absent", () => {
    const request = new Request("https://moneyball.test/api", {
      headers: { cookie: "theme=dark; another=value" },
    });

    expect(readCookie(request, "moneyball_d1_session")).toBeNull();
  });

  it("does not mistake another cookie name for the session cookie", () => {
    const request = new Request("https://moneyball.test/api", {
      headers: { cookie: "not_moneyball_d1_session=token" },
    });

    expect(readCookie(request, "moneyball_d1_session")).toBeNull();
  });
});
