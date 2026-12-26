// A page for the tests that press a screen's buttons, as they run without a browser.

/** An element as far as React needs one to draw the screen and to hear a click in it. */
export class Part extends EventTarget {
  nodeType = 1;
  namespaceURI = "http://www.w3.org/1999/xhtml";
  style = { setProperty() {} };
  id = "";
  parentNode: Part | null = null;
  children: Part[] = [];
  /** Taken out of the page, and all in it with it. */
  gone = false;
  own = "";
  listeners: ((e: object) => void)[] = [];
  /** What hears the other events, by their names. */
  hears: Record<string, ((e: object) => void)[]> = {};
  constructor(
    readonly nodeName: string,
    readonly ownerDocument: object,
  ) {
    super();
  }
  get tagName() {
    return this.nodeName;
  }
  get parentElement() {
    return this.parentNode;
  }
  get isConnected(): boolean {
    return !this.gone && (this.parentNode?.isConnected ?? true);
  }
  get textContent(): string {
    return this.own + this.children.map((c) => c.textContent).join("");
  }
  set textContent(text: string) {
    this.children = [];
    this.own = text;
  }
  set nodeValue(text: string) {
    this.own = text;
  }
  /** What React asks of a list of choices, the ones in its groups among them. */
  get options(): Part[] {
    return this.children.flatMap((c) =>
      c.nodeName === "OPTGROUP"
        ? c.options
        : [Object.assign(c, { value: c.attributes.value })],
    );
  }
  attributes: Record<string, string> = {};
  setAttribute(name: string, value: string) {
    if (name === "id") this.id = value;
    this.attributes[name] = String(value);
    // As in a browser, one that is disabled loses the keyboard.
    const page = this.ownerDocument as { activeElement?: Part | null };
    if (name === "disabled" && page.activeElement === this)
      page.activeElement = null;
  }
  removeAttribute(name: string) {
    delete this.attributes[name];
  }
  focus() {
    Object.assign(this.ownerDocument, { activeElement: this });
  }
  contains(part: Part | null): boolean {
    for (let p = part; p; p = p.parentNode) if (p === this) return true;
    return false;
  }
  insertBefore(child: Part, next: Part | null) {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    child.gone = false;
    const at = next ? this.children.indexOf(next) : this.children.length;
    this.children.splice(at, 0, child);
  }
  appendChild(child: Part) {
    this.insertBefore(child, null);
  }
  removeChild(child: Part) {
    this.children = this.children.filter((c) => c !== child);
    child.parentNode = null;
    child.gone = true;
  }
  // React hears every event at the root, once on its way down and once on its way up.
  addEventListener(type: string, hear: never, way?: unknown) {
    const others = this.hears[type] ?? [];
    this.hears[type] = others;
    const heard = type === "click" ? this.listeners : others;
    if (way === true) heard.unshift(hear);
    else heard.push(hear);
  }
  find(is: (part: Part) => boolean): Part | undefined {
    if (is(this)) return this;
    for (const child of this.children) {
      const found = child.find(is);
      if (found) return found;
    }
  }
}

/** An empty page and its window, to stand in for the browser's. */
export function blankPage() {
  const made: Part[] = [];
  const page = Object.assign(new EventTarget(), {
    createElement: (name: string) => {
      const part = new Part(name.toUpperCase(), page);
      made.push(part);
      return part;
    },
    getElementById: (id: string) =>
      made.find((p) => p.id && p.id === id && p.parentNode && p.isConnected) ??
      null,
    /** A drawing's parts keep their names as they are written. */
    createElementNS: (_: string, name: string) => new Part(name, page),
    /** Nothing here reads a selector; what is asked for is kept for the test to see. */
    asked: [] as string[],
    querySelector(selector: string) {
      page.asked.push(selector);
      return null;
    },
    createTextNode: (text: string) =>
      Object.assign(new Part("#text", page), { nodeType: 3, own: text }),
  });
  const window = Object.assign(new EventTarget(), {
    HTMLIFrameElement: class {},
  });
  return { page, window };
}
