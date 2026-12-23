import { build } from "esbuild";
import { describe, expect, test } from "vitest";

describe("page script", () => {
  // Server packages expect Node's globals, so the page would stop with an error on load.
  test("contains no installed packages", async () => {
    const { metafile } = await build({
      entryPoints: ["src/web/main.ts"],
      bundle: true,
      format: "esm",
      write: false,
      metafile: true,
    });
    expect(Object.keys(metafile.inputs).filter((path) => path.includes("node_modules"))).toEqual([]);
  });
});
