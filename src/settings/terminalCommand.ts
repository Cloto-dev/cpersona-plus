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
  does: Does;
  disabled?: boolean;
}

export interface CommandView {
  /** What a terminal finds, then what can be done about it. */
  sentences: string[];
  /** A command or a line to copy, shown as it is typed. */
  code: string | null;
  actions: Action[];
}

const ADD: Action = { label: "追加", id: "b-cmd-add", does: "add" };
const REMOVE: Action = { label: "削除", id: "b-cmd-remove", does: "remove" };
const LOOK: Action = { label: "再確認", id: "b-cmd-look", does: "look" };

const TOOLS = {
  uv: { name: "uv tool", uninstall: "uv tool uninstall cpersona" },
  pipx: { name: "pipx", uninstall: "pipx uninstall cpersona" },
};

function found({ finds, at, by }: Look): string {
  switch (finds) {
    case "ours":
      return `ターミナルでは、CPersona+のcpersona(${at})が使用されます。`;
    case "another":
      return `ターミナルでは、別のcpersona(${at}${by ? `、${TOOLS[by].name}` : ""})が使用されます。`;
    case "nothing":
      return "ターミナルでは、cpersonaコマンドは見つかりません。";
    case "unknown":
      return "ターミナルのPATHを確認できませんでした。";
  }
}

export function commandView(look: Look): CommandView {
  const sentences = [found(look)];
  const actions: Action[] = [];
  let code: string | null = null;
  // The app's own is there, but it is not the one a terminal finds. Where that is not
  // known, nothing is said of it.
  if (look.added && (look.finds === "nothing" || look.finds === "another"))
    sentences.push("CPersona+が追加したコマンドは使用されていません。");
  if (look.finds === "unknown") {
    actions.push(LOOK);
  } else if (look.finds !== "ours") {
    if (!look.set_up) {
      sentences.push("CPersona+の初回セットアップが完了していません。");
      actions.push({ ...ADD, disabled: true });
    } else if (look.place) {
      sentences.push(
        look.finds === "another"
          ? `追加すると、CPersona+のcpersonaが優先されます。追加先は${look.place}です。`
          : `追加先は${look.place}です。`,
      );
      actions.push(ADD);
    } else if (look.finds === "another") {
      sentences.push(
        "CPersona+のcpersonaを使用するには、別のcpersonaを先に削除してください。",
      );
      if (look.by) code = TOOLS[look.by].uninstall;
      actions.push(LOOK);
    } else if (look.line) {
      sentences.push(
        `PATHに書き込み可能なフォルダーがないため、自動では追加できません。次の行を${look.line.file}に追加してください。`,
      );
      code = look.line.text;
      actions.push(LOOK);
    }
  }
  if (look.added) actions.push(REMOVE);
  return { sentences, code, actions };
}
