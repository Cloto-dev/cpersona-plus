// The settings screen's "update" section: whether the app looks for a newer version of itself,
// what it found, and putting that in its place, as the design prototype lays it out.
import { type ReactNode, useEffect, useState } from "react";
import { Under } from "../memory/Source";
import { again, Nothing } from "../Nothing";
import { usePassedFocus } from "../passFocus";
import { DOWNLOAD_URL } from "../settings/appInfo";
import { Row, Switch } from "../settings/Row";
import { useSlow } from "../useSlow";
import { W } from "../words";
import { useLostDraft } from "../writing/Writer";
import { type Update, useUpdate } from "./useUpdate";
import { type Control, rowView } from "./view";

const SAYS = W.update;

export function UpdateSection() {
  const update = useUpdate();
  const draft = useLostDraft();
  // Without an answer the section would be only its heading.
  const slow = useSlow();
  // The last change of the switch did not take hold.
  const [unchanged, setUnchanged] = useState(false);
  const look = update?.look;
  // For how long the looks fail goes on while nothing is told.
  useEffect(() => {
    look?.();
  }, [look]);

  if (!update?.now) {
    const lost = update?.lost ?? false;
    return lost || slow ? (
      <div className="box">
        <Nothing
          line={SAYS.lost}
          failed
          busy={lost !== true}
          help={update && lost ? again("b-upd-again", update.again) : undefined}
        />
      </div>
    ) : null;
  }
  const { now, after } = update;
  const { line, warn, control } = rowView(now, after, new Date());
  const failed = warn === "failed";
  const waits = "waits" in now.stage ? now.stage.waits : [];
  // A failure is read out where it stands. How far a download is changes many times a second.
  const told = now.stage.kind === "downloading" ? SAYS.downloading(null) : line;
  return (
    <>
      <div className="box">
        <Row name={SAYS.auto} line={SAYS.autoMeans} failed={unchanged}>
          <Switch
            id="sw-auto"
            label={SAYS.auto}
            on={now.auto}
            disabled={now.place === "development"}
            onPress={() => {
              setUnchanged(false);
              update.auto(!now.auto).then((took) => setUnchanged(!took));
            }}
          />
        </Row>
        <Row
          name={`CPersona+ ${now.own}`}
          line={line}
          warn={warn === true}
          failed={failed && line}
        >
          {control && <Does control={control} update={update} />}
        </Row>
        {draft && waits.includes("draft") && (
          <Row
            name={SAYS.draft}
            line={<span className="upd-draft">{draft.text}</span>}
          >
            <Button id="b-upd-draft" onPress={draft.clear}>
              {SAYS.clearDraft}
            </Button>
          </Row>
        )}
      </div>
      <p className="d">{SAYS.inner}</p>
      {/* It is there before it says something, or that is not read out. */}
      <span className="vh" role="status">
        {failed ? null : told}
      </span>
    </>
  );
}

/** Says over the memory screens, which a new start of the app shows, that it is not of the
 *  version it was to be. */
export const NotDone = (props: {
  /** Null where there is nothing to say. */
  version: string | null;
  onOpen: () => void;
  children: ReactNode;
}) => (
  <Under
    line={
      props.version && <span role="alert">{SAYS.notDone(props.version)}</span>
    }
    button={
      <Button id="b-upd-open" onPress={props.onOpen}>
        {SAYS.open}
      </Button>
    }
  >
    {props.children}
  </Under>
);

function Does({ control, update }: { control: Control; update: Update }) {
  switch (control.is) {
    case "check":
      return (
        <Button
          id="b-upd-check"
          key="check"
          busy={control.busy}
          onPress={update.check}
        >
          {SAYS.check}
        </Button>
      );
    case "press":
      return (
        <Button
          id="b-upd-set"
          key="press"
          main
          // Where a check is quick, the second press of a double click on its button comes here.
          onPress={(presses) => presses > 1 || update.press()}
        >
          {SAYS.to(control.version)}
        </Button>
      );
    case "page":
      return (
        <a
          className="btn"
          id="b-upd-page"
          href={DOWNLOAD_URL}
          target="_blank"
          rel="noopener"
        >
          {SAYS.page}
        </a>
      );
    case "bar":
      return (
        <span className="pb w120" aria-hidden="true">
          <i style={{ width: `${control.share}%` }} />
        </span>
      );
  }
}

function Button(props: {
  id: string;
  main?: boolean;
  /** It keeps the keyboard then, which `disabled` would take from it. */
  busy?: boolean;
  /** Gets which press in a row this is. */
  onPress: (presses: number) => void;
  children: string;
}) {
  const { busy } = props;
  return (
    <button
      ref={usePassedFocus<HTMLButtonElement>()}
      type="button"
      className={props.main ? "btn p" : "btn"}
      id={props.id}
      aria-disabled={busy || undefined}
      onClick={busy ? undefined : (e) => props.onPress(e.detail)}
    >
      {props.children}
    </button>
  );
}
