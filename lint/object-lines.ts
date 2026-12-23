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
 * Keeps an object literal on one line if it fits, and asks for one property per line if it does not.
 *
 * On a line that is too long, only the longest object is expanded, and an object with one property is
 * left alone. An object over several lines is joined, unless it has a comment or a property that
 * itself takes several lines, such as a function.
 */
export const objectLines = {
  meta: { type: "layout", fixable: "whitespace" },
  create: ({ sourceCode, report }) => {
    const longestByLine = new Map<number, LongObject>();

    return {
      ObjectExpression: (node) => {
        const { line } = node.loc.start;
        const text = sourceCode.lines[line - 1] ?? "";

        if (line !== node.loc.end.line) {
          const properties = node.properties.map((property) => sourceCode.getText(property));
          const joined = `{ ${properties.join(", ")} }`;
          const before = text.slice(0, node.loc.start.column);
          const after = (sourceCode.lines[node.loc.end.line - 1] ?? "").slice(node.loc.end.column);
          const fits = !joined.includes("\n") && `${before}${joined}${after}`.length <= MAX_LENGTH;

          if (properties.length > 0 && fits && sourceCode.getCommentsInside(node).length === 0) {
            report({
              message: `This object fits in ${MAX_LENGTH} characters: write it on one line.`,
              node,
              fix: (fixer) => fixer.replaceText(node, joined),
            });
          }

          return;
        }

        if (node.properties.length < 2 || text.length <= MAX_LENGTH) return;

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
export default { meta: { name: "local" }, rules: { "object-lines": objectLines } };
