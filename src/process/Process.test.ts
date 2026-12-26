import { invoke } from "@tauri-apps/api/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Processes } from "./Process";
import type { Answer, Said } from "./vectors";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../platform", () => ({ inApp: true }));

/** An element as far as React needs one to draw the screen and to hear a click in it. */
class Part extends EventTarget {
  nodeType = 1;
  namespaceURI = "http://www.w3.org/1999/xhtml";
  style = {};
  id = "";
  parentNode: Part | null = null;
  children: Part[] = [];
  own = "";
  listeners: ((e: object) => void)[] = [];
  constructor(
    readonly nodeName: string,
    readonly ownerDocument: object,
  ) {
    super();
  }
  get tagName() {
    return this.nodeName;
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
  setAttribute(name: string, value: string) {
    if (name === "id") this.id = value;
  }
  removeAttribute() {}
  insertBefore(child: Part, next: Part | null) {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    const at = next ? this.children.indexOf(next) : this.children.length;
    this.children.splice(at, 0, child);
  }
  appendChild(child: Part) {
    this.insertBefore(child, null);
  }
  removeChild(child: Part) {
    this.children = this.children.filter((c) => c !== child);
    child.parentNode = null;
  }
  // React hears every event at the root, once on its way down and once on its way up.
  addEventListener(type: string, hear: never) {
    if (type === "click") this.listeners.push(hear);
  }
  find(is: (part: Part) => boolean): Part | undefined {
    if (is(this)) return this;
    for (const child of this.children) {
      const found = child.find(is);
      if (found) return found;
    }
  }
}

const A = "/a.db";
const B = "/b.db";
const missing = (remaining: number): Said => ({
  kind: "counts",
  repairing: false,
  fill: "idle",
  server_ok: true,
  done: 0,
  total: remaining,
  remaining,
  failed: 0,
});

let end = async () => {};
beforeEach(() => {
  vi.useFakeTimers();
  const page = Object.assign(new EventTarget(), {
    createElement: (name: string) => new Part(name.toUpperCase(), page),
    createTextNode: (text: string) =>
      Object.assign(new Part("#text", page), { nodeType: 3, own: text }),
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const window = Object.assign(new EventTarget(), {
    HTMLIFrameElement: class {},
  });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", page);
});
afterEach(async () => {
  await end();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** The screen with the stores A and B, whose services run where `started` says when. */
async function opened(started: Record<string, number | null>) {
  const asked: { store: string; answer: (said: Said) => Promise<void> }[] = [];
  const added: unknown[] = [];
  vi.mocked(invoke).mockImplementation(((command: string, args: never) => {
    if (command === "services")
      return Promise.resolve({
        home: "/home",
        stores: [A, B].map((path) => ({
          path,
          version: null,
          running: started[path] !== null,
          started_at: started[path],
          last_used: null,
          held: false,
          holdable: true,
          startable: true,
          act: null,
        })),
        embedding: null,
        verbs: { hold: true, start: true },
      });
    if (command === "vectors_add") {
      added.push(args);
      return new Promise(() => {});
    }
    expect(command).toBe("vectors");
    const { store } = args as { store: string };
    return new Promise<Answer>((heard) => {
      const answer = (said: Said) =>
        act(async () => heard({ said, known: true, press: null }));
      asked.push({ store, answer });
    });
  }) as typeof invoke);

  const place = new Part("DIV", document);
  const root = createRoot(place as unknown as Element);
  await act(async () => root.render(createElement(Processes)));
  end = async () => {
    await act(async () => root.unmount());
    end = async () => {};
  };
  return {
    asked,
    added,
    stores: () => asked.map((a) => a.store),
    text: () => place.textContent,
    /** The next look at the services. */
    look: () => act(async () => vi.advanceTimersByTimeAsync(5000)),
    focus: () => act(async () => window.dispatchEvent(new Event("focus"))),
    click: (id: string) =>
      act(async () => {
        const target = place.find((part) => part.id === id);
        if (!target) throw new Error(`no ${id}`);
        for (const hear of place.listeners) hear({ type: "click", target });
      }),
  };
}

it("shows what the service of the store that is shown says, and no other's", async () => {
  const s = await opened({ [A]: 100, [B]: 100 });
  expect(s.stores()).toEqual([A]);
  expect(s.text()).not.toContain("埋め込み");
  await s.asked[0].answer(missing(7));
  expect(s.text()).toContain("埋め込みのない記録が7件あります。");
  await s.focus();
  await s.click("ps-1");
  expect(s.text(), "before B has answered").not.toContain("埋め込み");
  expect(s.stores()).toEqual([A, A, B]);
  await s.asked[1].answer(missing(6));
  expect(s.text(), "a late answer of A").not.toContain("埋め込み");
  await s.asked[2].answer(missing(3));
  expect(s.text()).toContain("埋め込みのない記録が3件あります。");
  await s.focus();
  expect(s.stores(), "A is followed no more").toEqual([A, A, B, B]);
});

it("shows nothing of one store for another where neither service runs", async () => {
  const s = await opened({ [A]: null, [B]: null });
  await s.asked[0].answer({ kind: "stopped" });
  expect(s.text()).toContain("状態は不明です。");
  await s.click("ps-1");
  expect(s.text()).not.toContain("状態は不明です。");
  expect(s.stores()).toEqual([A, B]);
});

it("asks when the look at the services finds one started or stopped, and else not", async () => {
  const started: Record<string, number | null> = { [A]: null, [B]: null };
  const s = await opened(started);
  await s.asked[0].answer({ kind: "stopped" });
  await s.look();
  expect(s.asked.length).toBe(1);
  started[A] = 100;
  await s.look();
  expect(s.asked.length).toBe(2);
  await s.asked[1].answer(missing(7));
  await s.look();
  await s.look();
  expect(s.asked.length).toBe(2);
  started[A] = null;
  await s.look();
  expect(s.asked.length).toBe(3);
});

it("has the missing ones of the store that is shown made with the button", async () => {
  const s = await opened({ [A]: 100, [B]: 100 });
  await s.click("ps-1");
  await s.asked[1].answer(missing(7));
  await s.click("b-vec-add");
  expect(s.added).toEqual([{ store: B }]);
  expect(s.text()).toContain("修復中");
});

it("asks nothing more once the screen is closed", async () => {
  const s = await opened({ [A]: 100, [B]: 100 });
  await s.asked[0].answer({ ...missing(7), fill: "running" } as Said);
  await end();
  await s.look();
  await s.focus();
  expect(s.asked.length).toBe(1);
});
