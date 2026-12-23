import { RuleTester } from "oxlint/plugins-dev";
import { describe, test } from "vitest";
import { objectLines } from "../../lint/object-lines";

RuleTester.describe = describe;
RuleTester.it = test;

const LONG = "x".repeat(90);

describe("objectLines", () => {
  new RuleTester().run("object-lines", objectLines, {
    valid: [
      { name: "a short line", code: "save({ table, id, token });" },
      {
        name: "a nested object in an object with one property",
        code: "save({ item: { id, token } });",
      },
      {
        name: "a nested object in an item of an array",
        code: "test.each([{ body: { id }, error }]);",
      },
      { name: "an empty object inside another", code: "save({ table, item: {} });" },
      {
        name: "an expanded object with a nested one",
        code: "save({\n  table,\n  item: { id, token },\n});",
      },
      { name: "a long line whose object has one property", code: `save({ name: "${LONG}" });` },
      { name: "a long line without an object", code: `save("${LONG}", "${LONG}");` },
      {
        name: "an object that is already expanded",
        code: `save({\n  name: "${LONG}",\n  id,\n});`,
      },
      {
        name: "a short object with a comment on its own line",
        code: "save({\n  // why\n  id,\n  token,\n});",
      },
      {
        name: "an object with a property over several lines",
        code: "save({\n  id,\n  run: () => {\n    go();\n  },\n});",
      },
      {
        name: "an object that only fits without the text after it",
        code: `save({\n  id,\n  token,\n}, "${LONG}");`,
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
      {
        name: "expands a short object with a nested one",
        code: "  save({ table, item: { id, token } });",
        output: "  save({\n    table,\n    item: { id, token },\n  });",
        errors: 1,
      },
      {
        name: "joins a short object that is over several lines",
        code: "const reply = {\n  status: HttpStatus.Ok,\n  body: report,\n};",
        output: "const reply = { status: HttpStatus.Ok, body: report };",
        errors: 1,
      },
    ],
  });
});
