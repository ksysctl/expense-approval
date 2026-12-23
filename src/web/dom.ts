export type Child = Node | string | false | undefined;

/**
 * Text only ever becomes text nodes, so a report's content can never run as HTML.
 *
 * @template Tag - The tag, which decides the type of the element.
 * @param {Tag} tag - The HTML tag, such as `p`.
 * @param {Partial<HTMLElementTagNameMap[Tag]>} [properties={}] - The DOM properties to set, such as
 *   `className`.
 * @param {...Child} children - What goes inside. `false` and `undefined` are left out, which allows
 *   conditions.
 * @returns {HTMLElementTagNameMap[Tag]} The new element, not on the page yet.
 */
export const element = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  properties: Partial<HTMLElementTagNameMap[Tag]> = {},
  ...children: readonly Child[]
): HTMLElementTagNameMap[Tag] => {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children.filter((child) => child !== undefined && child !== false));

  return node;
};

/**
 * An input inside its label, so a click on the text also selects it.
 *
 * @param {string} label - The text before the input.
 * @param {HTMLInputElement} input - The input to wrap.
 * @returns {HTMLLabelElement} The label with the input in it.
 */
export const field = (label: string, input: HTMLInputElement): HTMLLabelElement => element("label", {}, label, input);

/**
 * The message to show for anything that was thrown.
 *
 * @param {unknown} err - Whatever a `catch` received.
 * @returns {string} The error's message, or the value as text.
 */
export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Runs a form's work once at a time, and shows its error next to the buttons.
 *
 * @param {HTMLFormElement} form - The form to listen to.
 * @param {HTMLElement} message - Where to show the error.
 * @param {(submitter: HTMLElement | null) => Promise<void>} work - Gets the button that was
 *   pressed, if there was one.
 */
export const onSubmit = (
  form: HTMLFormElement,
  message: HTMLElement,
  work: (submitter: HTMLElement | null) => Promise<void>,
): void => {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const buttons = [...form.querySelectorAll("button")];
    message.textContent = "";
    buttons.forEach((button) => button.toggleAttribute("disabled", true));

    try {
      await work(event.submitter);
    } catch (err) {
      message.textContent = errorText(err);
    } finally {
      buttons.forEach((button) => button.toggleAttribute("disabled", false));
    }
  });
};
