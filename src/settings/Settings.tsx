// The settings screen: the section chosen in the side list. A section whose
// workings the app does not have yet shows its heading only. While the window is
// closed (`shown` is false) no section is there, so that each reads again what it
// shows when the window opens.
import { inApp } from "../platform";
import { SETTINGS_SECTIONS, type SettingsSection } from "../screens";
import { About } from "./About";
import { useCommandLine } from "./CommandLine";
import { EmbeddingModel } from "./EmbeddingModel";
import { General } from "./General";
import { GraphLimit } from "./GraphLimit";
import { Network } from "./Network";
import { Report } from "./Report";
import { Group } from "./Row";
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
  const title = SETTINGS_SECTIONS.find(([id]) => id === section)?.[1] ?? "";
  return (
    <main>
      <h1>{title}</h1>
      {shown && section === "general" && (
        <>
          <General />
          <GraphLimit />
          {/* Asked anew once the setup, which can go on behind it, is done. */}
          <CPersona
            key={unset ? "unset" : "set"}
            unset={unset}
            onStore={onStore}
          />
        </>
      )}
      {shown && section === "model" && <EmbeddingModel />}
      {shown && section === "network" && <Network />}
      {shown && section === "report" && <Report />}
      {shown && section === "about" && <About />}
    </main>
  );
}

/** The group for CPersona itself. Each of its rows knows only once it has asked whether it
 *  has something to show, and the group is there only when one of them has. */
function CPersona(props: { unset: boolean; onStore: () => void }) {
  const tools = useToolList();
  const command = useCommandLine();
  // The first setup has the choice of a store too.
  const store = inApp && !props.unset;
  if (!store && !tools && !command) return null;
  return (
    <Group title="CPersona">
      {store && <StoreRow onChange={props.onStore} />}
      {tools}
      {command}
    </Group>
  );
}
