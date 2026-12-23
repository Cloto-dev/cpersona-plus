import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { initial, reduce } from "./machine";
import { Buttons } from "./Setup";

// The AI apps' marks look at the system's appearance as they load.
vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));

describe("the setup's button to go on", () => {
  // The next step's button takes the place of the one pressed.
  it("goes one step for a double click, not two", () => {
    let state = reduce(initial(null), {
      type: "store",
      found: "failed",
    });
    const press = (detail: number) => {
      const { children } = Buttons({
        state,
        model: { state: "absent" } as unknown as Parameters<
          typeof Buttons
        >[0]["model"],
        send: (event) => {
          state = reduce(state, event);
        },
      }).props as {
        children: ReactElement<{ onClick: (e: object) => void }>[];
      };
      children[1].props.onClick({ detail });
      return state.step;
    };
    expect([press(1), press(2)]).toEqual([2, 2]);
    // The keyboard presses it without a count.
    expect(press(0)).toBe(3);
  });
});
