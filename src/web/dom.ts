export type Child = Node | string | false | undefined;

/** Text only ever becomes text nodes, so a report's content can never run as HTML. */
export const element = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  properties: Partial<HTMLElementTagNameMap[Tag]> = {},
  ...children: readonly Child[]
): HTMLElementTagNameMap[Tag] => {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children.filter((child) => child !== undefined && child !== false));
  return node;
};

/** An input inside its label, so a click on the text also selects it. */
export const field = (label: string, input: HTMLInputElement): HTMLLabelElement => element("label", {}, label, input);

/** The message to show for anything that was thrown. */
export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Runs a form's work once at a time, and shows its error next to the buttons. */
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
