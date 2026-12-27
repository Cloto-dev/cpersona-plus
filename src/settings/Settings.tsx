// The settings screen: the section chosen in the side list. While the window is closed
// (`shown` is false) no section is there, so that each reads again what it shows when the
// window opens.

import { APP_ONLY, Nothing } from "../Nothing";
import { never } from "../never";
import { inApp } from "../platform";
import { labelOf, SETTINGS_SECTIONS, type SettingsSection } from "../screens";
import { UpdateSection } from "../update/Update";
import { About } from "./About";
import { useCommandLine } from "./CommandLine";
import { EmbeddingModel } from "./EmbeddingModel";
import { General } from "./General";
import { GraphLimit } from "./GraphLimit";
import { Language } from "./Language";
import { Network } from "./Network";
import { useRecallRecording } from "./RecallRecording";
import { Report } from "./Report";
import { StoreRow } from "./StoreRow";
import { useToolList } from "./ToolList";
import "./settings.css";

export function Settings({
  section,
  shown,
  unset,
  onStore,
}: {
  section: SettingsSection;
  shown: boolean;
  /** The first setup is not done. */
  unset: boolean;
  /** Has the user choose another store. */
  onStore: () => void;
}) {
  const contents = () => {
    switch (section) {
      case "general":
        return inApp ? (
          <>
            <Language />
            <General />
          </>
        ) : (
          <AppOnly />
        );
      case "graph":
        return <GraphLimit />;
      case "cpersona":
        // Asked anew once the setup, which can go on behind it, is done.
        return inApp ? (
          <CPersona
            key={unset ? "unset" : "set"}
            unset={unset}
            onStore={onStore}
          />
        ) : (
          <AppOnly />
        );
      case "model":
        return <EmbeddingModel />;
      case "network":
        return <Network />;
      case "update":
        return inApp ? <UpdateSection /> : <AppOnly />;
      case "report":
        return <Report />;
      case "about":
        return <About />;
      default:
        return never(section);
    }
  };
  return (
    <main>
      <h1>{labelOf(SETTINGS_SECTIONS, section)}</h1>
      {shown && contents()}
    </main>
  );
}

/** In place of what a browser can neither see nor change. */
const AppOnly = () => (
  <div className="box">
    <Nothing line={APP_ONLY} />
  </div>
);

/** The rows for CPersona itself. The one for its command is there from the start; whether
 *  the service has a setting to show is known only once it was asked. */
function CPersona(props: { unset: boolean; onStore: () => void }) {
  const tools = useToolList(props.unset);
  const recording = useRecallRecording(props.unset);
  const command = useCommandLine();
  return (
    <div className="box">
      {/* The first setup has the choice of a store too. */}
      {!props.unset && <StoreRow onChange={props.onStore} />}
      {tools}
      {recording}
      {command}
    </div>
  );
}
