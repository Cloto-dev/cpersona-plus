// What the settings say of the `cpersona` command in a terminal, and what they offer to
// do about it, from what the app found (the terminal_command command).

/** What a terminal opened now finds. Paths have the home folder as `~`. */
export interface Look {
  finds: "nothing" | "ours" | "another" | "unknown";
  /** The command it finds. */
  at: string | null;
  /** What installed another one, where its place tells. */
  by: "uv" | "pipx" | null;
  /** The app's own link or `Path` entry is there, so it can be removed. */
  added: boolean;
  /** Where adding puts the command; null while adding is not offered. */
  place: string | null;
  /** The line the user can add to a file of the shell's, where the app has no place. */
  line: { text: string; file: string } | null;
  set_up: boolean;
}

/** Add or remove the app's command, or only look again. */
export type Does = "add" | "remove" | "look";

export interface Action {
  label: string;
  id: string;
  /** "steps" shows what the user can do, or hides it. */
  does: Does | "steps";
}

export interface CommandView {
  /** What there is to say; null where the app's own command is the one in use. */
  line: string | null;
  /** The line is a problem. */
  warn: boolean;
  main: Action | null;
  more: Action[];
  /** What "steps" shows: what only the user can do, with a command or a line to copy as it
   *  is typed, or what a press comes to; and what goes on from there. */
  steps: { text: string; code: string | null; next: Action } | null;
}

const ADD: Action = { label: "追加", id: "b-cmd-add", does: "add" };
const REMOVE: Action = { label: "削除", id: "b-cmd-remove", does: "remove" };
const STEPS: Action = {
  label: "手順を表示",
  id: "b-cmd-steps",
  does: "steps",
};
export const LOOK: Action = { label: "再確認", id: "b-cmd-look", does: "look" };

const UNINSTALL = {
  uv: "uv tool uninstall cpersona",
  pipx: "pipx uninstall cpersona",
};

export function commandView(look: Look): CommandView {
  const view = (
    line: string | null,
    main: Action | null,
    more: Partial<CommandView> = {},
  ): CommandView => ({
    line,
    warn: false,
    // The app's own can be there without being the one a terminal finds.
    main: main ?? (look.added ? REMOVE : null),
    more: main && look.added ? [REMOVE] : [],
    steps: null,
    ...more,
  });
  if (look.finds === "ours") return view(null, null);
  if (look.finds === "unknown")
    return view("ターミナルのPATHの確認に失敗しました", LOOK, { warn: true });
  // The app's own is there, which 削除 would not tell, and a terminal does not run it.
  const unused = look.added
    ? "CPersona+のコマンドは追加済みですが、ターミナルで無効です"
    : null;
  if (!look.set_up)
    return view(
      unused ?? "初回セットアップが未完了のため追加できません",
      null,
      {
        warn: unused !== null,
      },
    );
  if (look.finds === "another") {
    const line =
      unused ?? "CPersona+以外でインストールしたコマンドを使用中です";
    // The app's then comes before the other one in every terminal, so that is said first.
    if (look.place) {
      const text = `${look.place}に追加し、現在の${look.at}より優先して使用します。既存のコマンドは削除しません。`;
      const next: Action = { label: "追加する", id: "b-cmd-ok", does: "add" };
      return view(
        line,
        { ...ADD, does: "steps" },
        { warn: true, steps: { text, code: null, next } },
      );
    }
    const text =
      "既存のcpersonaをアンインストールしてから「再確認」を押してください。";
    const code = look.by && UNINSTALL[look.by];
    return view(line, STEPS, { warn: true, steps: { text, code, next: LOOK } });
  }
  const line = unused ?? "ターミナルにcpersonaコマンドがありません";
  const warn = unused !== null;
  if (look.place) return view(line, ADD, { warn });
  if (!look.line) return view(line, null, { warn });
  const text = `次の1行を${look.line.file}に追記してから「再確認」を押してください。`;
  return view(line, STEPS, {
    warn,
    steps: { text, code: look.line.text, next: LOOK },
  });
}
