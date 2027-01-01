// Whose memories the memory screens show: the frame at the top of their side list that says
// so and changes it, and the band over the main pane while they are another computer's. Who
// has registered no server sees neither.
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Target } from "../api";
import { usePassedFocus } from "../passFocus";
import { inApp } from "../platform";
import { shortPath } from "../process/data";
import type { Remote } from "../remotes/api";
import { type Known, known, unreadOf } from "../remotes/known";
import { option, VIEWING } from "../remotes/viewingWords";
import { askHome } from "../settings/store";
import { pickSource } from "../source";
import "./source.css";

const HERE: Target = { kind: "local" };
export const backHere = () => pickSource(HERE);

/** The registered server `id`, where the list of them is known. */
export const serverOf = (servers: Known, id: string): Remote | undefined =>
  servers.state === "ready" ? servers.list.find((s) => s.id === id) : undefined;

/** Goes back to this computer when the server that is shown is no longer registered, which
 * one that only a later version of the app can read still is. The
 * list at hand can be from before it was, so another is asked for first; one that cannot be
 * read tells nothing. */
export function useRegistered(source: Target, servers: Known) {
  const asked = useRef<string | null>(null);
  const id = source.kind === "remote" ? source.id : null;
  const gone =
    id !== null &&
    servers.state === "ready" &&
    !serverOf(servers, id) &&
    !unreadOf(servers).includes(id);
  // biome-ignore lint/correctness/useExhaustiveDependencies: looks again at each list
  useEffect(() => {
    if (!gone) asked.current = null;
    else if (asked.current === id) backHere();
    else {
      asked.current = id;
      known.renew();
    }
  }, [gone, id, servers]);
}

export function SourceFrame({
  source,
  servers,
  store,
  read,
  onManage,
}: {
  source: Target;
  servers: Known;
  /** The path of this computer's store, once that was read. */
  store: string | null;
  /** The memories could be read. */
  read: boolean;
  onManage: (id: string | null) => void;
}) {
  const [home, setHome] = useState("");
  const list = servers.state === "ready" ? servers.list : [];
  const id = source.kind === "remote" ? source.id : null;
  const shown = inApp && (id !== null || list.length > 0);
  useEffect(() => {
    if (shown) askHome().then(setHome);
  }, [shown]);
  if (!shown) return null;
  const server = id === null ? undefined : serverOf(servers, id);
  // The two names of a host together, as one can look like another.
  const place =
    id === null
      ? store && shortPath(store, home)
      : server &&
        [server.host, server.host_in_script].filter(Boolean).join(" ");
  return (
    <div className="ctx">
      <div className="ctx-hd">
        <span className={read ? "mk" : "mk svc paused"} aria-hidden="true" />
        <span>{id === null ? VIEWING.storeHere : VIEWING.server}</span>
      </div>
      <select
        id="src"
        className="btn"
        aria-label={VIEWING.choose}
        value={id ?? ""}
        onChange={({ target: { value } }) =>
          pickSource(value ? { kind: "remote", id: value } : HERE)
        }
      >
        <option value="">{VIEWING.thisComputer}</option>
        <optgroup label={VIEWING.servers}>
          {id !== null && !server && (
            <option value={id}>{VIEWING.server}</option>
          )}
          {list.map((s) => (
            <option value={s.id} key={s.id}>
              {option(s)}
            </option>
          ))}
        </optgroup>
      </select>
      <div className="ctx-acts">
        <span className="mono ell" title={place ?? undefined}>
          {place}
        </span>
        <button
          type="button"
          className="lnk"
          id="b-src-manage"
          onClick={() => onManage(id)}
        >
          {VIEWING.manage}
        </button>
      </div>
    </div>
  );
}

/** The memory screens under a line that holds for all of them. They stay as they are when the
 *  line comes or goes. */
export const Under = (props: {
  /** Null for none. */
  line: ReactNode;
  /** What can be done about it. */
  button: ReactNode;
  children: ReactNode;
}) => (
  <div className="src-pane">
    {props.line && (
      <div className="box note1">
        {props.line}
        {props.button}
      </div>
    )}
    {props.children}
  </div>
);

/** The memory screens of a server, under the band. */
export const FromServer = ({ children }: { children: ReactNode }) => (
  <Under line={<span>{VIEWING.band}</span>} button={<Back />}>
    {children}
  </Under>
);

/** It goes with its press. */
const Back = () => (
  <button
    ref={usePassedFocus<HTMLButtonElement>()}
    type="button"
    className="btn"
    id="b-src-back"
    onClick={backHere}
  >
    {VIEWING.back}
  </button>
);
