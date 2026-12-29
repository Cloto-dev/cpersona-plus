// The settings screen's row for the list of tools the store shows AI apps: whether it is
// the short one, and the store's own choice. It has no counterpart in the design prototype
// and is built from its settings rows, switch and buttons. A service from before the
// choice does not answer for it, and there is no row; nor is there one in a browser, which
// cannot make the choice. Where the list could not be read, the row says so.
//
// An AI app cannot call a tool its list does not show, so before a change to the short
// list the AI apps' instructions are looked at for the names it leaves out, and what is
// found is shown first, in a panel under the row. While the short list is in use the row
// says that there are such names, or that it could not be looked, and has a button to show
// what was found.
import { invoke } from "@tauri-apps/api/core";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { Actions } from "../Actions";
import { asApiError } from "../api";
import { inApp } from "../platform";
import { useSlow } from "../useSlow";
import { W } from "../words";
import { Panel, Row, Switch } from "./Row";
import { LostRow, reset, type Setting, useStoreChoice } from "./storeChoice";
import {
  type Checked,
  canShorten,
  type Instructions,
  otherList,
  type Pick,
  pickShort,
  readToolSurface,
  type Said,
  saidOf,
  storeDecides,
  type ToolChoice,
  type ToolSurface,
  toolLine,
  VARIABLE,
} from "./toolSurface";

/** Looks at the AI apps' instructions, for the names `store`'s short list leaves out. */
const checkInstructions = (store: string): Promise<Checked> =>
  invoke<Instructions[]>("tool_surface_instructions", { store }).then(
    (apps) => ({ apps }),
    (e) => ({ failed: asApiError(e) }),
  );

/** A pick that is open, and the change it is for. */
interface Picked extends Pick {
  choice: ToolChoice | null;
}

const SAYS = W.settings.tools;

const LIST: Setting<ToolSurface> = {
  route: "tool-surface",
  read: readToolSurface,
};

/** The row and what is open under it; null while there is none to show. `unset`: the first
 *  setup is not done, before which there need not be a service to ask. */
export function useToolList(unset = false): ReactNode {
  const { shown, held, lost, choosing, failed, choose, forget, retry } =
    useStoreChoice(LIST);
  // The list was changed since the user came to the row.
  const [changed, setChanged] = useState(false);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  // What was found is shown at the user's press.
  const [open, setOpen] = useState(false);
  const short = held?.now.surface === "default";
  const shortIn = short ? held.store : null;

  useEffect(() => {
    if (!shown) return;
    setChanged(false);
    setOpen(false);
  }, [shown]);

  useEffect(() => {
    if (!inApp || !shown || shortIn === null) return;
    let live = true;
    checkInstructions(shortIn).then((now) => live && setChecked(now));
    return () => {
      live = false;
    };
  }, [shown, shortIn]);

  // A pick is taken back when the window closes or the user leaves the row.
  useEffect(() => {
    if (shown) return picked?.goBack;
  }, [shown, picked]);

  if (!held)
    return (
      lost &&
      !unset && (
        <LostRow
          name={SAYS.name}
          failure={SAYS.lost}
          lost={lost}
          id="b-tools-again"
          onAgain={retry}
          key="tools"
        />
      )
    );
  const { now: list, store } = held;

  const send = async (choice: ToolChoice | null) => {
    const now = await choose(choice);
    if (now && now.surface !== list.surface) setChanged(true);
  };

  const pick = (choice: ToolChoice | null) => {
    setOpen(false);
    if (!canShorten(list, choice)) return send(choice);
    setChecked(null);
    forget();
    const step = pickShort({
      check: () => checkInstructions(store),
      show: setChecked,
      close: () => setPicked(null),
      send: () => send(choice),
    });
    setPicked({ ...step, choice });
  };

  const mine = storeDecides(list);
  const waits = choosing || picked !== null;
  const said = checked && saidOf(checked);
  const { line, warn, details } = toolLine(list, said, changed);
  // Beside a failure the button would read as leading to what failed.
  const offers = details && !failed;
  return (
    <Fragment key="tools">
      <Row name={SAYS.name} line={line} warn={warn} failed={failed}>
        <Actions
          of={SAYS.name}
          main={
            offers
              ? {
                  label: SAYS.details,
                  id: "b-tools-said",
                  open,
                  onPress: () => setOpen((o) => !o),
                }
              : null
          }
          more={
            mine && list.store_choice !== null
              ? [reset("b-tools-reset", waits, () => pick(null))]
              : []
          }
        />
        <Switch
          id="sw-tools"
          label={SAYS.name}
          on={short}
          disabled={!mine}
          busy={waits}
          onPress={() => pick(otherList(list))}
        />
      </Row>
      {(picked || (offers && open)) && (
        <Found said={said} picked={picked} fixed={!mine} />
      )}
    </Fragment>
  );
}

/** What the check found, or that it still runs, which a short check never shows. With a
 *  pick it asks whether to make the change. */
function Found({
  said,
  picked,
  fixed,
}: {
  said: Said | null;
  picked: Picked | null;
  /** The switch cannot be used, which the row's line does not say beside what was found. */
  fixed: boolean;
}) {
  const slow = useSlow();
  if (!said && !slow) return null;
  return (
    <Panel focus={picked !== null}>
      <div role="status">
        <div className={said?.warn ? "w" : undefined}>
          {said ? said.title : SAYS.checking}
        </div>
        {said?.reason && <div className="said">{said.reason}</div>}
        {said?.apps.map(({ name, names }) => (
          <div className="path" key={name}>
            {SAYS.inApp(name)}
            {names ? (
              <span className="mono2">{SAYS.names(names)}</span>
            ) : (
              <span className="w">{SAYS.unread}</span>
            )}
          </div>
        ))}
      </div>
      {said && <p>{SAYS.instead}</p>}
      {said?.about && <p>{said.about}</p>}
      {fixed && <p>{W.settings.decidedByNote(VARIABLE)}</p>}
      {picked && (
        <div className="btns">
          <button
            type="button"
            className="btn"
            id="b-tools-back"
            onClick={picked.goBack}
          >
            {W.settings.cancel}
          </button>
          <button
            type="button"
            className="btn p"
            id="b-tools-on"
            onClick={picked.goOn}
          >
            {picked.choice === null ? W.settings.reset : SAYS.shorten}
          </button>
        </div>
      )}
    </Panel>
  );
}
