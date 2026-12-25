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

/** What the row says ("!" for a problem) and offers: the button at its end, those in its
 *  menu in brackets, and the panel under it with its button. */
function row(more: Partial<Look>): string {
  const v = commandView({ ...NOTHING, ...more });
  return [
    `${v.warn ? "!" : ""}${v.line ?? "-"}`,
    v.main ? `${v.main.label}#${v.main.does}` : "-",
    ...v.more.map((a) => `[${a.label}#${a.does}]`),
    ...(v.steps
      ? [
          v.steps.text,
          v.steps.code ?? "no code",
          `${v.steps.next.label}#${v.steps.next.does}`,
        ]
      : []),
  ].join(" | ");
}

const AT = "~/.local/bin/cpersona";
const OURS = { finds: "ours", at: AT, place: null } as const;
const OTHER = { finds: "another", at: AT, place: null } as const;
const USED = "!CPersona+以外でインストールしたコマンドを使用中です";
const NONE = "ターミナルにcpersonaコマンドがありません";
/** The app's own is there, which 削除 beside it would not tell. */
const UNUSED = "!CPersona+のコマンドは追加済みですが、ターミナルで無効です";

describe("commandView", () => {
  it("offers to add the command where a terminal finds none", () => {
    expect(row({})).toBe(`${NONE} | 追加#add`);
    // Added once, but not found by a terminal.
    expect(row({ added: true })).toBe(`${UNUSED} | 追加#add | [削除#remove]`);
    expect(row({ added: true, place: null })).toBe(`${UNUSED} | 削除#remove`);
  });

  it("offers to remove the app's own, and not a line the user added", () => {
    expect(row({ ...OURS, added: true })).toBe("- | 削除#remove");
    expect(row(OURS)).toBe("- | -");
  });

  it("names another one and what adding comes to before the app's is put before it", () => {
    const asks =
      "~/binに追加し、現在の~/.local/bin/cpersonaより優先して使用します。既存のコマンドは削除しません。 | no code | 追加する#add";
    const other = { ...OTHER, by: "uv", place: "~/bin" } as const;
    expect(row(other)).toBe(`${USED} | 追加#steps | ${asks}`);
    expect(row({ ...other, added: true })).toBe(
      `${UNUSED} | 追加#steps | [削除#remove] | ${asks}`,
    );
  });

  it("leaves another one that comes first to the user, with how to remove it when known", () => {
    const steps = "手順を表示#steps";
    const text =
      "既存のcpersonaをアンインストールしてから「再確認」を押してください。";
    expect(row({ ...OTHER, by: "uv" })).toBe(
      `${USED} | ${steps} | ${text} | uv tool uninstall cpersona | 再確認#look`,
    );
    expect(row({ ...OTHER, by: "pipx" })).toBe(
      `${USED} | ${steps} | ${text} | pipx uninstall cpersona | 再確認#look`,
    );
    expect(row(OTHER)).toBe(
      `${USED} | ${steps} | ${text} | no code | 再確認#look`,
    );
    // Removing the app's own does not read as removing the other.
    expect(row({ ...OTHER, added: true })).toBe(
      `${UNUSED} | ${steps} | [削除#remove] | ${text} | no code | 再確認#look`,
    );
  });

  it("gives the line to add where the app has no place", () => {
    const line = { text: 'export PATH="$PATH:$HOME/x"', file: "~/.zshrc" };
    expect(row({ place: null, line })).toBe(
      `${NONE} | 手順を表示#steps | 次の1行を~/.zshrcに追記してから「再確認」を押してください。 | ${line.text} | 再確認#look`,
    );
    expect(row({ place: null })).toBe(`${NONE} | -`);
  });

  it("adds nothing before a setup, and removes what is left without one", () => {
    const text = "初回セットアップが未完了のため追加できません";
    expect(row({ set_up: false, place: null })).toBe(`${text} | -`);
    expect(row({ ...OTHER, set_up: false })).toBe(`${text} | -`);
    expect(row({ set_up: false, place: null, added: true })).toBe(
      `${UNUSED} | 削除#remove`,
    );
  });

  it("claims nothing where the shell did not tell its PATH", () => {
    const text = "!ターミナルのPATHの確認に失敗しました | 再確認#look";
    expect(row({ finds: "unknown", place: null })).toBe(text);
    // Nor before a setup that a terminal has no command.
    expect(row({ finds: "unknown", place: null, set_up: false })).toBe(text);
    expect(row({ finds: "unknown", place: null, added: true })).toBe(
      `${text} | [削除#remove]`,
    );
  });
});
