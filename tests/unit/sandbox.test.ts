import { describe, expect, it } from "vitest";
import { sandboxPage } from "../../src/python/sandbox";

describe("sandboxPage", () =>
{
  const page = sandboxPage("https://ossiesf.github.io/computer-query/pyodide/");
  const policy = page.match(/content="([^"]+)"/)![1];

  it("allows network and scripts only from the app's own Pyodide folder", () =>
  {
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src https://ossiesf.github.io/computer-query/pyodide/;");
    expect(policy).toMatch(/script-src 'unsafe-inline' 'wasm-unsafe-eval' https:\/\/ossiesf\.github\.io\/computer-query\/pyodide\/;/);
    expect(policy).toContain("worker-src blob:");
    expect(policy).not.toMatch(/\*|https:(?!\/\/ossiesf)|'unsafe-eval'/);
  });

  it("keeps all its code inside one script tag", () =>
  {
    expect(page.match(/<\/script>/g)).toHaveLength(1);
    expect(page.endsWith("</script>")).toBe(true);
  });
});
