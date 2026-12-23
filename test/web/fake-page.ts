import { vi } from "vitest";

/** What the page puts inside an element. */
type FakeChild = FakeElement | string;

/** An event of a form, with the parts that the page reads. */
interface FakeSubmitEvent {
  /** Stops the browser from sending the form itself. */
  readonly preventDefault: () => void;
  readonly submitter: FakeElement | undefined;
}

/** The few parts of a DOM element that the page uses. The page sets the others, such as `value`. */
export class FakeElement {
  textContent = "";
  name = "";
  value = "";
  files: readonly Blob[] = [];
  private children: readonly FakeChild[] = [];
  private onSubmit: ((event: FakeSubmitEvent) => void) | undefined;

  /**
   * Creates an empty element.
   *
   * @param {string} tag - The HTML tag.
   */
  constructor(readonly tag: string) {}

  /**
   * Adds to the end of the content.
   *
   * @param {...FakeChild} children - What to add.
   */
  append(...children: readonly FakeChild[]): void {
    this.children = [...this.children, ...children];
  }

  /**
   * Replaces the content.
   *
   * @param {...FakeChild} children - The new content.
   */
  replaceChildren(...children: readonly FakeChild[]): void {
    this.children = children;
  }

  /**
   * Remembers the listener of a form, and ignores the other events.
   *
   * @param {string} type - The event's name.
   * @param {(event: FakeSubmitEvent) => void} listener - Runs on `submit`.
   */
  addEventListener(type: string, listener: (event: FakeSubmitEvent) => void): void {
    if (type === "submit") this.onSubmit = listener;
  }

  /** Does nothing: no test looks at the attributes. */
  toggleAttribute(): void {}

  /**
   * Finds the elements with this tag, at any depth.
   *
   * @param {string} tag - The HTML tag.
   * @returns {readonly FakeElement[]} The elements, in the order of the page.
   */
  querySelectorAll(tag: string): readonly FakeElement[] {
    return this.children.flatMap((child) =>
      typeof child === "string" ? [] : [...(child.tag === tag ? [child] : []), ...child.querySelectorAll(tag)],
    );
  }

  /**
   * All the text that a person would see.
   *
   * @returns {string} The text of the element and its content.
   */
  text(): string {
    return [
      this.textContent,
      ...this.children.map((child) => (typeof child === "string" ? child : child.text())),
    ].join(" ");
  }

  /**
   * Sends the form.
   *
   * @param {FakeElement} [submitter] - The button that was pressed.
   */
  submit(submitter?: FakeElement): void {
    this.onSubmit?.({ preventDefault: () => {}, submitter });
  }
}

/** A request that the page sent, and that the test answers when it wants. */
interface FakeRequest {
  readonly url: string;
  /**
   * Answers the request.
   *
   * @param {object} response - The parts of a `Response` that the page reads.
   */
  readonly resolve: (response: object) => void;
}

/** A browser with one tab, signed in as a manager, and an API that waits for the test. */
export class FakePage {
  readonly view = new FakeElement("main");
  readonly location = {
    hash: "#/new",
    origin: "https://page",
    search: "",
    assign: (hash: string): void => this.open(hash),
  };
  private readonly requests: FakeRequest[] = [];
  /** The page's listener, once its script is loaded. */
  private onHashChange = (): void => {};
  private token: string | null;

  /**
   * Replaces the browser's globals. Load the page's script after this.
   *
   * @param {string} token - The access token of the session.
   */
  constructor(token: string) {
    this.token = token;
    const menu = new FakeElement("nav");
    const globals = {
      API_URL: "https://api",
      LOGIN_URL: "https://login",
      CLIENT_ID: "client",
      HTMLButtonElement: FakeElement,
      location: this.location,
      document: {
        createElement: (tag: string) => new FakeElement(tag),
        querySelector: (selector: string) => (selector === "#menu" ? menu : this.view),
        querySelectorAll: () => [],
      },
      window: {
        addEventListener: (_type: string, listener: () => void) => {
          this.onHashChange = listener;
        },
      },
      sessionStorage: {
        getItem: () => this.token,
        removeItem: () => {
          this.token = null;
        },
      },
      fetch: (url: string) =>
        new Promise((resolve) => {
          this.requests.push({ url, resolve });
        }),
    };
    Object.entries(globals).forEach(([name, value]) => vi.stubGlobal(name, value));
  }

  /**
   * Opens another view, like a click on a link.
   *
   * @param {string} hash - The new address.
   */
  open(hash: string): void {
    this.location.hash = hash;
    this.onHashChange();
  }

  /**
   * The requests without an answer.
   *
   * @returns {readonly string[]} Their addresses, oldest first.
   */
  waiting(): readonly string[] {
    return this.requests.map(({ url }) => url);
  }

  /**
   * Answers the oldest request, and lets the page react to it.
   *
   * @param {object} body - The JSON of the answer.
   * @param {number} [status=200] - The HTTP status.
   * @throws {Error} If the page sent no request.
   */
  async answer(body: object, status = 200): Promise<void> {
    const request = this.requests.shift();

    if (!request) throw new Error("the page sent no request");

    request.resolve({ status, ok: status < 400, json: async () => body });
    await vi.advanceTimersByTimeAsync(0);
  }
}
