import type { RuleTester } from "oxlint/plugins-dev";

type Rule = Parameters<RuleTester["run"]>[1];

/** An object literal on a line that is too long. */
interface LongObject {
  readonly range: [number, number];
  /** The same object with one property per line, or `undefined` if that would lose a comment. */
  readonly expanded: string | undefined;
}

const MAX_LENGTH = 100;

/**
 * How much of the line an object literal takes.
 *
 * @param {readonly [number, number]} range - Where the object starts and ends.
 * @returns {number} Its length in characters.
 */
const lengthOf = ([start, end]: readonly [number, number]): number => end - start;

/**
 * Asks for one property per line in the longest object literal of a line that is too long. Objects
 * inside it stay on one line if they then fit, and an object with one property is left alone.
 */
export const expandLongObjects = {
  meta: { type: "layout", fixable: "whitespace" },
  create: ({ sourceCode, report }) => {
    const longestByLine = new Map<number, LongObject>();

    return {
      ObjectExpression: (node) => {
        const { line } = node.loc.start;
        const text = sourceCode.lines[line - 1] ?? "";

        if (line !== node.loc.end.line || node.properties.length < 2 || text.length <= MAX_LENGTH) return;

        const range: [number, number] = [node.range[0], node.range[1]];
        const longest = longestByLine.get(line);

        if (longest && lengthOf(longest.range) >= lengthOf(range)) return;

        const indent = " ".repeat(text.length - text.trimStart().length);
        const properties = node.properties.map((property) => `${indent}  ${sourceCode.getText(property)},\n`);
        const hasComments = sourceCode.getCommentsInside(node).length > 0;
        longestByLine.set(line, {
          range,
          expanded: hasComments ? undefined : `{\n${properties.join("")}${indent}}`,
        });
      },
      "Program:exit": () => {
        for (const { range, expanded } of longestByLine.values()) {
          report({
            message: `This line is over ${MAX_LENGTH} characters: put each property of the object on its own line.`,
            node: { range },
            fix: (fixer) => (expanded === undefined ? null : fixer.replaceTextRange(range, expanded)),
          });
        }
      },
    };
  },
} satisfies Rule;

// oxlint-disable-next-line import/no-default-export -- Oxlint loads a plugin from its default export.
export default { meta: { name: "local" }, rules: { "expand-long-objects": expandLongObjects } };
