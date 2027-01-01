import { describe, expect, it } from "vitest";
import type { Target } from "../api";
import type { Remote } from "../remotes/api";
import { HOME, WORK } from "../remotes/testScreen";
import { WORDS } from "../remotes/words";
import { W } from "../words";
import {
  type Action,
  APPS,
  type Conn,
  type Note,
  type Reason,
  rowView,
  stalled,
} from "./apps";
import { atPlace } from "./places";

const SAYS = WORDS.apps;
const [CODE, CODEX] = APPS;
const LOCAL: Target = { kind: "local" };
const ON: Conn = { state: "on" };
const OFF: Conn = { state: "off" };
const at = ({ id }: Remote): Target => ({ kind: "remote", id });
const FREE: Note = {
  blocked: null,
  localBlocked: null,
  remoteBlocked: null,
  uses: LOCAL,
};
const both = [HOME, WORK];

/** What a row shows with the place of `picked` chosen, as the screen puts it together. */
function row(
  c: Conn,
  more: Partial<Note>,
  picked?: Remote | "here",
  servers: Remote[] | null = both,
  unread: string[] = [],
) {
  const key = picked === "here" ? "" : picked?.id;
  const plain = { ...FREE, ...more };
  const { note, places } = atPlace(c, plain, servers, key, unread);
  const view = rowView(CODE, c, note, places?.aim);
  const button = (a: Action) => {
    const to = a.to?.kind === "remote" ? a.to.id : a.to?.kind;
    return `${a.label}${a.primary ? "*" : ""}${to ? ` → ${to}` : ""}`;
  };
  return {
    places,
    view,
    drawn: [
      `${view.warn ? "!" : ""}${view.line}`,
      ...(view.main ? [button(view.main)] : []),
      ...view.more.map((a) => `…${button(a)}`),
    ],
  };
}

describe("the places of a row", () => {
  it("are this computer and each server, the one in use being chosen", () => {
    const { places } = row(ON, { uses: at(WORK) });
    expect(places?.all.map(({ to, name }) => [name, to])).toEqual([
      [SAYS.here, LOCAL],
      ["Home", at(HOME)],
      ["Work", at(WORK)],
    ]);
    expect(places?.chosen).toBe(WORK.id);
    // What another install's entry names is no place to be connected to from here.
    expect(row(OFF, { uses: at(WORK) }).places?.chosen).toBe("");
  });

  it("are none without a server, nor for an app that is not there", () => {
    expect(row(ON, {}, undefined, []).places).toBe(null);
    expect(row(ON, {}, undefined, null).places).toBe(null);
    expect(row({ state: "miss" }, {}).places).toBe(null);
  });

  it("change nothing of a row but where it is connected", () => {
    const cases: [Conn, Partial<Note>][] = [
      [ON, {}],
      [OFF, {}],
      [OFF, { blocked: "store_settings", localBlocked: "store_settings" }],
      [OFF, { blocked: "other_install", switchBlocked: null }],
      [OFF, { newStore: true, plugin: "other" }],
      [ON, { plugin: "absent", undo: "ready" }],
      [{ state: "pending" }, { plugin: "unapproved" }],
      [{ state: "busy", dir: "on" }, {}],
      [ON, { blocked: "unsupported" }],
    ];
    for (const [c, more] of cases) {
      const plain = rowView(CODE, c, { ...FREE, ...more });
      const { main, ...rest } = row(c, more).view;
      expect(rest).toEqual({
        line: plain.line,
        warn: plain.warn,
        more: plain.more,
      });
      const { to, ...same } = main ?? { to: undefined };
      expect(main && same).toEqual(plain.main);
      if (to) expect([main?.does, to]).toEqual(["on", LOCAL]);
    }
  });
});

describe("a row that is not connected", () => {
  it("is connected to the place that is chosen", () => {
    expect(row(OFF, {}).drawn).toEqual(["未接続", "接続* → local"]);
    expect(row(OFF, {}, HOME).drawn).toEqual(["未接続", `接続* → ${HOME.id}`]);
  });

  it("is held back from a server by what is in its way, and from this computer by its own", () => {
    const store: Partial<Note> = { blocked: "store_settings" };
    expect(row(OFF, store).drawn[1]).toBe("記録先を変更");
    expect(row(OFF, store, HOME).drawn).toEqual([
      "未接続",
      `接続* → ${HOME.id}`,
    ]);
    const old: Partial<Note> = { remoteBlocked: "no_relay" };
    expect(row(OFF, old).drawn).toEqual(["未接続", "接続* → local"]);
    expect(row(OFF, old, HOME).drawn).toEqual([`!${SAYS.reasons.no_relay}`]);
  });

  it("does not speak of a new store where none is opened, but still of the plugin", () => {
    const more: Partial<Note> = { newStore: true, plugin: "other" };
    expect(row(OFF, more).view.main?.asks?.said).toHaveLength(2);
    expect(row(OFF, more, HOME).view.main?.asks?.said).toEqual([
      "別の配布元のCPersonaプラグインを削除し、CPersona+のプラグインをインストールします。",
    ]);
  });

  it("does not switch another install to this computer's while a server is chosen", () => {
    const other: Partial<Note> = {
      blocked: "other_install",
      switchBlocked: null,
      remoteBlocked: "other_install",
    };
    expect(row(OFF, other).view.main?.does).toBe("plan");
    expect(row(OFF, other, HOME).drawn).toEqual([
      `!${SAYS.reasons.switch_first}`,
    ]);
    // Where it cannot be switched, that is what is said.
    expect(row(OFF, { ...other, switchBlocked: "remote" }, HOME).drawn).toEqual(
      ["未接続、ネットワーク上のCPersonaのため切り替え対象外です"],
    );
  });
});

describe("a connected row with another place chosen", () => {
  it("offers to go there, once the user agrees, and else only to disconnect", () => {
    const more: Partial<Note> = { plugin: "absent", undo: "ready" };
    const { view, drawn } = row(ON, more, HOME);
    expect(drawn).toEqual([
      `接続済み、${SAYS.now(SAYS.here)}`,
      `切り替え* → ${HOME.id}`,
      "…解除",
    ]);
    expect(view.main).toMatchObject({
      does: "on",
      asks: {
        ok: SAYS.moveAgree,
        said: [
          SAYS.moves(SAYS.here, "Home"),
          SAYS.endsUndo,
          SAYS.restart(CODE.name),
        ],
      },
    });
    expect(row(ON, { uses: at(HOME) }, "here").drawn[1]).toBe(
      "切り替え* → local",
    );
    expect(row(ON, { uses: at(HOME) }, WORK).view.main?.asks?.said[0]).toBe(
      SAYS.moves("Home", "Work"),
    );
    // The one it is connected to is no other.
    expect(row(ON, { uses: at(HOME) }, HOME).drawn).toEqual([
      "接続済み",
      "解除",
    ]);
  });

  it("says that settings are left behind where they are, and what plugin goes", () => {
    const said = (more: Partial<Note>) =>
      row(ON, more, HOME).view.main?.asks?.said ?? [];
    expect(said({})).not.toContain(SAYS.drops);
    expect(said({ dropsSettings: true })).toContain(SAYS.drops);
    expect(said({ plugin: "other" }).join()).toContain("別の配布元");
    // A store is only begun on this computer.
    const back = (newStore: boolean) =>
      row(ON, { uses: at(HOME), newStore }, "here").view.main?.asks?.said ?? [];
    expect(back(true).join()).toContain("新しい空の記録先");
    expect(back(false).join()).not.toContain("新しい空の記録先");
    expect(said({ newStore: true }).join()).not.toContain("新しい空の記録先");
  });

  it("says why it cannot go there, by the place", () => {
    const blocked = (more: Partial<Note>, to: Remote | "here") =>
      row(ON, more, to).drawn;
    expect(blocked({ remoteBlocked: "no_relay" }, HOME)).toEqual([
      `!${SAYS.reasons.no_relay}`,
      "解除",
    ]);
    const store: Partial<Note> = {
      uses: at(HOME),
      localBlocked: "store_settings",
    };
    expect(blocked(store, "here").slice(1)).toEqual(["記録先を変更", "…解除"]);
    expect(blocked(store, WORK)[1]).toBe(`切り替え* → ${WORK.id}`);
  });

  it("still shows the steps for an approval that is waited for", () => {
    const c: Conn = { state: "pending" };
    const { note, places } = atPlace(c, FREE, both, HOME.id);
    const view = rowView(CODEX, c, note, places?.aim);
    expect([view.main?.label, ...view.more.map((a) => a.label)]).toEqual([
      "切り替え",
      "承認の手順",
      "解除",
    ]);
  });
});

describe("a server no AI app gets memory from", () => {
  const out = { ...HOME, signed_in: "expired" as const, kept: null };
  const alone = { ...WORK, kept: "session" as const };

  it("is said to be so in the row that uses it, which leads to its screen", () => {
    for (const [server, reason] of [
      [out, "sign_in"],
      [{ ...out, signed_in: "signed_out" as const }, "sign_in"],
      [alone, "session_only"],
    ] as const)
      expect(row(ON, { uses: at(server) }, undefined, [server]).drawn).toEqual([
        `!${SAYS.reasons[reason]}`,
        `${SAYS.openServer} → ${server.id}`,
        "…解除",
      ]);
    // The store of secrets did not say, so it is not known.
    const unread = { ...HOME, signed_in: "keychain_unavailable" as const };
    expect(row(ON, { uses: at(HOME) }, undefined, [unread]).drawn[0]).toBe(
      "接続済み",
    );
  });

  it("is not connected to, and is no hindrance to going elsewhere", () => {
    expect(row(OFF, {}, out, [out]).drawn).toEqual([
      `!${SAYS.reasons.sign_in}`,
      `${SAYS.openServer} → ${out.id}`,
    ]);
    expect(row(ON, {}, alone, [alone]).drawn[1]).toBe(
      `${SAYS.openServer} → ${alone.id}`,
    );
    expect(row(ON, { uses: at(out) }, "here", [out]).drawn).toEqual([
      `接続済み、${SAYS.now("Home")}`,
      "切り替え* → local",
      "…解除",
    ]);
  });

  it("is said to be gone where it is registered no more, also with no server left", () => {
    const uses = at(HOME);
    const { drawn, places } = row(ON, { uses }, undefined, [WORK]);
    expect(drawn).toEqual([`!${SAYS.reasons.gone}`, "解除"]);
    expect(places?.chosen).toBe(HOME.id);
    expect(places?.gone).toEqual({ id: HOME.id, name: SAYS.gone });
    expect(row(ON, { uses }, "here", [WORK]).view.main?.asks?.said[0]).toBe(
      SAYS.moves(SAYS.gone, SAYS.here),
    );
    expect(row(ON, { uses }, undefined, []).drawn).toEqual(drawn);
    // Not while the list could not be read.
    expect(row(ON, { uses }, undefined, null).drawn[0]).toBe("接続済み");
    // Nor does it hide that the last change failed.
    expect(
      row(ON, { uses, failed: "failed", asked: "off" }, undefined, [WORK])
        .drawn[0],
    ).toBe("!設定の変更に失敗しました");
  });
});

describe("a server only a later version of the app can read", () => {
  const uses = at(HOME);
  const later = [HOME.id];

  it("is not said to be removed, nor that anything is wrong with it", () => {
    const { view, places } = row(ON, { uses }, undefined, [WORK], later);
    expect(view.line).toBe(`接続済み、${SAYS.needsNewer}`);
    expect(view.warn).toBe(false);
    expect(places?.chosen).toBe(HOME.id);
    expect(places?.gone).toEqual({ id: HOME.id, name: SAYS.unread });
    expect(places?.all.map(({ to }) => to)).toEqual([LOCAL, at(WORK)]);
    // Also where no other one is registered.
    expect(row(ON, { uses }, undefined, [], later).view.line).toBe(view.line);
    // What is wrong with the row itself is still said.
    expect(
      row(ON, { uses, plugin: "absent" }, undefined, [WORK], later).view,
    ).toMatchObject({ line: W.connections.line.noPlugin, warn: true });
  });

  it("can be left for another place", () => {
    const { view, drawn } = row(ON, { uses }, "here", [WORK], later);
    expect(drawn[0]).toBe(`接続済み、${SAYS.now(SAYS.unread)}`);
    expect(view.main?.asks?.said[0]).toBe(SAYS.moves(SAYS.unread, SAYS.here));
  });

  it("does not hide that another one is gone", () => {
    const { drawn } = row(ON, { uses }, undefined, [], [WORK.id]);
    expect(drawn[0]).toBe(`!${SAYS.reasons.gone}`);
  });
});

it("offers no place while the CPersona that is set up does not start", () => {
  const damaged = (c: Conn, picked: string) => {
    const { note, places } = atPlace(c, stalled(c, FREE), both, picked);
    return rowView(CODE, c, note, places?.aim).main?.does;
  };
  expect([damaged(OFF, HOME.id), damaged(ON, HOME.id)]).toEqual([
    "setup",
    "setup",
  ]);
});

it("has words of its own for each reason that came with the servers", () => {
  const reasons: Reason[] = ["unknown_remote", "no_relay"];
  const lines = reasons.map(
    (failed) => row(OFF, { failed, asked: "on" }).view.line,
  );
  expect(lines).toEqual([SAYS.reasons.unknown_remote, SAYS.reasons.no_relay]);
});
