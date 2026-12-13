import { describe, expect, it } from "vitest";
import { externalHref } from "./externalHref";

describe("externalHref", () => {
  it.each(["https://agent.example.org/a2a", "http://localhost:3000/agent"])("keeps %s", (url) => {
    expect(externalHref(url)).toBe(url);
  });

  it.each([
    "data:text/html,<h1>Sign in</h1>",
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "ms-msdt:/id PCWDiagnostic",
    "file:///etc/passwd",
    "//evil.example/path",
    "/relative/path",
    "not a url",
    "",
    undefined,
    42,
  ])("drops %s", (url) => {
    expect(externalHref(url)).toBeUndefined();
  });
});
