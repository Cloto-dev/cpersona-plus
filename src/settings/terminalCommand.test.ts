import { describe, expect, it } from "vitest";
import { commandView, type Look } from "./terminalCommand";

const NOTHING: Look = {
  finds: "nothing",
  at: null,
  by: null,
  added: false,
  place: "~/.local/bin",
  line: null,
  set_up: true,
};

/** What the box says and offers: buttons as label#does, "-" for disabled. */
function box(more: Partial<Look>): string {
  const v = commandView({ ...NOTHING, ...more });
  const actions = v.actions.map(
    (a) => `${a.label}#${a.does}${a.disabled ? "-" : ""}`,
  );
  return [v.sentences.join(""), ...(v.code ? [v.code] : []), ...actions].join(
    " | ",
  );
}

const OTHER = {
  finds: "another",
  at: "~/.local/bin/cpersona",
  place: null,
} as const;

describe("commandView", () => {
  it("offers to add the command where a terminal finds none, and says where", () => {
    expect(box({})).toBe(
      "ターミナルでcpersonaコマンドが見つかりません。~/.local/binに追加し、ターミナルでcpersonaコマンドを使用できるようにします。 | 追加#add",
    );
  });

  it("offers to remove the app's own, and not a line the user added", () => {
    const ours = {
      finds: "ours",
      at: "~/.local/bin/cpersona",
      place: null,
    } as const;
    const text =
      "ターミナルではCPersona+のcpersona(~/.local/bin/cpersona)が使用されます。";
    expect(box({ ...ours, added: true })).toBe(`${text} | 削除#remove`);
    expect(box(ours)).toBe(text);
  });

  it("says before the press that the app's comes before another one", () => {
    expect(box({ ...OTHER, by: "uv", place: "~/bin" })).toBe(
      "ターミナルでは、CPersona+以外でインストールされたCPersonaのcpersonaコマンド(~/.local/bin/cpersona、uv tool)が使用されています。~/binに追加し、CPersona+のcpersonaコマンドを優先して使用します。既存のコマンドは削除しません。 | 追加#add",
    );
  });

  it("leaves another one that comes first to the user, with how to remove it when known", () => {
    const end =
      "が使用されています。CPersona+のcpersonaコマンドを使用するには、既存のcpersonaをアンインストールしてから「再確認」を押してください。";
    const start =
      "ターミナルでは、CPersona+以外でインストールされたCPersonaのcpersonaコマンド(~/.local/bin/cpersona";
    expect(box({ ...OTHER, by: "uv" })).toBe(
      `${start}、uv tool)${end} | uv tool uninstall cpersona | 再確認#look`,
    );
    expect(box({ ...OTHER, by: "pipx" })).toBe(
      `${start}、pipx)${end} | pipx uninstall cpersona | 再確認#look`,
    );
    expect(box(OTHER)).toBe(`${start})${end} | 再確認#look`);
  });

  it("does not let removing the app's own read as removing the other", () => {
    expect(box({ ...OTHER, added: true })).toBe(
      "ターミナルでは、CPersona+以外でインストールされたCPersonaのcpersonaコマンド(~/.local/bin/cpersona)が使用されています。CPersona+のcpersonaコマンドは追加済みですが、ターミナルでは無効です。CPersona+のcpersonaコマンドを使用するには、既存のcpersonaをアンインストールしてから「再確認」を押してください。 | 再確認#look | 削除#remove",
    );
  });

  it("gives the line to add where the app has no place", () => {
    const line = { text: 'export PATH="$PATH:$HOME/x"', file: "~/.zshrc" };
    expect(box({ place: null, line })).toBe(
      `ターミナルでcpersonaコマンドが見つかりません。使用できる追加先がないため、cpersonaコマンドを自動で追加できません。下の1行を~/.zshrcに追記してから、「再確認」を押してください。 | ${line.text} | 再確認#look`,
    );
  });

  it("adds nothing before a setup, and removes what is left without one", () => {
    const text =
      "ターミナルでcpersonaコマンドが見つかりません。初回セットアップが完了していないため追加できません。";
    expect(box({ set_up: false, place: null })).toBe(`${text} | 追加#add-`);
    expect(box({ set_up: false, place: null, added: true })).toBe(
      "ターミナルでcpersonaコマンドが見つかりません。CPersona+のcpersonaコマンドは追加済みですが、ターミナルでは無効です。初回セットアップが完了していないため追加できません。 | 追加#add- | 削除#remove",
    );
  });

  it("claims nothing where the shell did not tell its PATH", () => {
    expect(box({ finds: "unknown", place: null })).toBe(
      "ターミナルのPATHを確認できませんでした。 | 再確認#look",
    );
    // Nor that the app's own is not used, which it may well be.
    expect(box({ finds: "unknown", place: null, added: true })).toBe(
      "ターミナルのPATHを確認できませんでした。 | 再確認#look | 削除#remove",
    );
  });
});
