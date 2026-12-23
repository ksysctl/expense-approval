import { RuleTester } from "oxlint/plugins-dev";
import { describe, test } from "vitest";
import { expandLongObjects } from "../../lint/expand-long-objects";

RuleTester.describe = describe;
RuleTester.it = test;

const LONG = "x".repeat(90);

describe("expandLongObjects", () => {
  new RuleTester().run("expand-long-objects", expandLongObjects, {
    valid: [
      { name: "a short line", code: "save({ table, item: { id, token } });" },
      { name: "a long line whose object has one property", code: `save({ name: "${LONG}" });` },
      { name: "a long line without an object", code: `save("${LONG}", "${LONG}");` },
      {
        name: "an object that is already expanded",
        code: `save({\n  name: "${LONG}",\n  id,\n});`,
      },
    ],
    invalid: [
      {
        name: "expands the outer object and keeps a short inner one",
        code: `  save(new Put({ name: "${LONG}", item: { ...key, token } }));`,
        output: `  save(new Put({\n    name: "${LONG}",\n    item: { ...key, token },\n  }));`,
        errors: 1,
      },
      {
        name: "expands only the longest object of a line",
        code: `save({ id, token }, { name: "${LONG}", id });`,
        output: `save({ id, token }, {\n  name: "${LONG}",\n  id,\n});`,
        errors: 1,
      },
      {
        name: "reports an object with a comment, without a fix that would lose it",
        code: `save({ name: "${LONG}", /* why */ id });`,
        output: null,
        errors: 1,
      },
    ],
  });
});
