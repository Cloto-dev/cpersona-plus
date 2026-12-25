import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Actions, type Press } from "./Actions";
import { blankPage, Part } from "./testPage";

let page: ReturnType<typeof blankPage>["page"];
let end = async () => {};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const blank = blankPage();
  page = blank.page;
  vi.stubGlobal("window", blank.window);
  vi.stubGlobal("document", page);
});
afterEach(async () => {
  await end();
  vi.unstubAllGlobals();
});

async function drawn(main: Press | null, more?: Press[]) {
  const root = new Part("DIV", page);
  const react = createRoot(root as never);
  const draw = (main: Press | null, more?: Press[]) =>
    act(async () =>
      react.render(createElement(Actions, { of: "Cursor", main, more })),
    );
  await draw(main, more);
  end = async () => act(async () => react.unmount());
  const at = (id: string) => root.find((p) => p.id === id);
  const press = (id: string) =>
    act(async () => {
      const target = at(id);
      if (!target) throw new Error(`no ${id}`);
      for (const hear of root.listeners)
        hear({
          type: "click",
          target,
          button: 0,
          stopPropagation() {},
          preventDefault() {},
        });
    });
  return { root, at, press, draw };
}

const pressed: string[] = [];
const button = (id: string, more: Partial<Press> = {}): Press => ({
  id,
  label: id,
  onPress: () => pressed.push(id),
  ...more,
});
beforeEach(() => pressed.splice(0));

it("shows one button, and the others once their menu is open", async () => {
  const { root, at, press } = await drawn(button("a"), [
    button("b"),
    button("c"),
  ]);
  expect(root.textContent).toBe("a…");
  await press("b-more");
  expect(root.textContent).toBe("a…bc");
  await press("c");
  expect(pressed).toEqual(["c"]);
  // What was picked closes the menu.
  expect(at("b")).toBeUndefined();
});

it("closes the menu at a press outside it, and stays open at one inside", async () => {
  const { at, press } = await drawn(button("a"), [button("b")]);
  await press("b-more");
  const down = (target: unknown) =>
    act(async () => {
      const e = new Event("pointerdown");
      Object.defineProperty(e, "target", { value: target });
      page.dispatchEvent(e);
    });
  await down(at("b"));
  expect(at("b")).toBeDefined();
  await down(at("a"));
  expect(at("b")).toBeUndefined();
});

it("has no menu with nothing in it", async () => {
  const { root } = await drawn(button("a"), []);
  expect(root.textContent).toBe("a");
});

it("closes the menu when what is in it changes, and not when an item only waits", async () => {
  const { root, press, draw } = await drawn(button("a"), [button("b")]);
  await press("b-more");
  await draw(button("a"), [button("b", { disabled: true })]);
  expect(root.textContent).toBe("a…b");
  await draw(button("a"), [button("c")]);
  expect(root.textContent).toBe("a…");
});

it("stays open when an item comes after the others, which it does not move", async () => {
  const { root, press, draw } = await drawn(null, [button("b")]);
  await press("b-more");
  await draw(null, [button("b"), button("c")]);
  expect(root.textContent).toBe("…bc");
  await draw(null, [button("b"), button("a"), button("c")]);
  expect(root.textContent).toBe("…");
  // One whose name only begins the same is another.
  await draw(null, [button("b")]);
  await press("b-more");
  await draw(null, [button("b2")]);
  expect(root.textContent).toBe("…");
});

it("shows what cannot be pressed beside what can", async () => {
  const { root, press } = await drawn(null, [
    button("b"),
    button("log", { disabled: true }),
  ]);
  await press("b-more");
  expect(root.textContent).toBe("…blog");
});

it("hands the keyboard on when the button that has it is taken away", async () => {
  const { root, at, press, draw } = await drawn(button("a"), [button("b")]);
  const [acts] = root.children;
  const on = () => (page as { activeElement?: Part }).activeElement;
  await press("b-more");
  await press("b");
  expect(on()?.id).toBe("b-more");
  await draw(button("a"), []);
  expect(on() === acts).toBe(true);
  // Not to the button that came in its place, which does another thing.
  at("a")?.focus();
  await draw(button("c"), []);
  expect(on() === acts).toBe(true);
  // Who is elsewhere stays there.
  const other = new Part("BUTTON", page);
  root.appendChild(other);
  other.focus();
  await draw(null, []);
  expect(on() === other).toBe(true);
});

it("gives the keyboard back to its button when it closes under the user", async () => {
  const { at, press, draw } = await drawn(button("a"), [
    button("b", { open: true }),
  ]);
  await press("b-more");
  expect(at("b")?.attributes["aria-expanded"]).toBe("true");
  const body = {};
  // As a browser does with an element that is taken away.
  Object.assign(page, { body, activeElement: body });
  await draw(button("a"), [button("c")]);
  expect(page).toHaveProperty("activeElement.id", "c-more");
});
