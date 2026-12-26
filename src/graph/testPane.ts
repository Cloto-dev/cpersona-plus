// A pane for the tests of the graph's own drawing code, which writes its elements as HTML
// and finds them by their classes: as much of an element as that code needs, without a
// browser. Nothing has a size but the pane, and what is drawn on the canvas goes nowhere.

type Hear = (e: object) => void;
/** A tag with its attributes, or a text. */
const TOKEN = /<(\/?)([\w-]+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g;
const ATTRIBUTE = /([\w-]+)(?:="([^"]*)")?/g;
const EMPTY = ["input", "br", "img"];

/** Takes every call and every value; only a text's width and a gradient are asked for.
 * What is called is kept in `strokes`, by its name. */
const pencil = (canvas: Drawn) =>
  new Proxy({ canvas } as Record<string | symbol, unknown>, {
    get: (kept, name) =>
      name in kept
        ? kept[name]
        : (text: unknown) => {
            canvas.strokes.push(String(name));
            return { width: String(text).length * 7, addColorStop() {} };
          },
  });

export class Drawn {
  attributes: Record<string, string> = {};
  /** The elements in it, and its texts. */
  nodes: (Drawn | string)[] = [];
  parent: Drawn | null = null;
  style: Record<string, string> = {};
  hears: [string, Hear][] = [];
  hidden = false;
  offsetLeft = 0;
  offsetTop = 0;
  offsetWidth = 0;
  offsetHeight = 0;
  clientWidth = 0;
  clientHeight = 0;
  strokes: string[] = [];
  private pencil = pencil(this);
  dataset = new Proxy({} as Record<string, string>, {
    get: (_, name) => this.attributes[`data-${String(name)}`],
    set: (_, name, value) => {
      this.attributes[`data-${String(name)}`] = String(value);
      return true;
    },
  });
  classList = {
    all: () => (this.attributes.class ?? "").split(" ").filter(Boolean),
    contains: (name: string) => this.classList.all().includes(name),
    add: (...names: string[]) => {
      const all = new Set([...this.classList.all(), ...names]);
      this.attributes.class = [...all].join(" ");
    },
    remove: (...names: string[]) => {
      const left = this.classList.all().filter((c) => !names.includes(c));
      this.attributes.class = left.join(" ");
    },
    toggle: (name: string, on = !this.classList.contains(name)) => {
      this.classList[on ? "add" : "remove"](name);
      return on;
    },
  };
  constructor(
    readonly tag: string,
    readonly page: { activeElement: unknown },
  ) {}
  get className() {
    return this.attributes.class ?? "";
  }
  set className(names: string) {
    this.attributes.class = names;
  }
  get children() {
    return this.nodes.filter((n) => typeof n !== "string");
  }
  get firstElementChild() {
    return this.children[0];
  }
  get textContent(): string {
    return this.nodes
      .map((n) => (typeof n === "string" ? n : n.textContent))
      .join("");
  }
  set textContent(text: string) {
    this.empty();
    this.nodes = text ? [text] : [];
  }
  set innerHTML(html: string) {
    this.empty();
    let into: Drawn = this;
    for (const [, end, tag, attributes, closed, text] of html.matchAll(TOKEN)) {
      if (text !== undefined) {
        if (text.trim()) into.nodes.push(text);
      } else if (end) into = into.parent as Drawn;
      else {
        const made = new Drawn(tag, this.page);
        for (const [, name, value = ""] of attributes.matchAll(ATTRIBUTE))
          made.attributes[name] = value;
        into.append(made);
        if (!closed && !EMPTY.includes(tag)) into = made;
      }
    }
    if (into !== this) throw new Error(`<${into.tag}> is not closed`);
  }
  /** As in a browser, the keyboard is lost with the element that has it. */
  private empty() {
    if (
      this.page.activeElement !== this &&
      this.contains(this.page.activeElement)
    )
      this.page.activeElement = null;
    for (const child of this.children) child.parent = null;
    this.nodes = [];
  }
  append(...added: Drawn[]) {
    for (const child of added) {
      child.parent = this;
      this.nodes.push(child);
    }
  }
  appendChild(child: Drawn) {
    this.append(child);
  }
  contains(other: unknown): boolean {
    return other === this || this.children.some((c) => c.contains(other));
  }
  private is(selector: string) {
    const [tag] = /^[\w-]*/.exec(selector) as RegExpExecArray;
    const has = (name: string, value?: string) =>
      name in this.attributes &&
      (value === undefined || this.attributes[name] === value);
    return (
      (!tag || tag === this.tag) &&
      [...selector.matchAll(/\.([\w-]+)/g)].every(([, name]) =>
        this.classList.contains(name),
      ) &&
      [...selector.matchAll(/\[([\w-]+)(?:=([\w-]+))?\]/g)].every(
        ([, name, value]) => has(name, value),
      )
    );
  }
  closest(selector: string): Drawn | null {
    return this.is(selector) ? this : (this.parent?.closest(selector) ?? null);
  }
  /** Of a selector of elements in one another, only the last is looked at. */
  querySelectorAll(selector: string): Drawn[] {
    const last = selector.split(" ").pop() as string;
    return this.children.flatMap((c) => [
      ...(c.is(last) ? [c] : []),
      ...c.querySelectorAll(last),
    ]);
  }
  querySelector(selector: string) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  addEventListener(type: string, hear: Hear) {
    this.hears.push([type, hear]);
  }
  removeEventListener(type: string, hear: Hear) {
    this.hears = this.hears.filter(([t, h]) => t !== type || h !== hear);
  }
  /** Has it, and all it is in, hear the event. */
  hear(type: string, more: object = {}) {
    const e = { type, target: this, preventDefault() {}, ...more };
    for (let at: Drawn | null = this; at; at = at.parent)
      for (const [t, hear] of [...at.hears]) if (t === type) hear(e);
  }
  focus() {
    this.page.activeElement = this;
  }
  setPointerCapture() {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.offsetWidth, height: 0 };
  }
  getContext() {
    return this.pencil;
  }
  toDataURL() {
    return "";
  }
}
