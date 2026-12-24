// The settings screen: the section chosen in the side list. A section whose
// workings the app does not have yet shows its heading only. While the window is
// closed (`shown` is false) no section is there, so that each reads again what it
// shows when the window opens.
import { SETTINGS_SECTIONS, type SettingsSection } from "../screens";
import { About } from "./About";
import { CommandLine } from "./CommandLine";
import { EmbeddingModel } from "./EmbeddingModel";
import { General } from "./General";
import { GraphLimit } from "./GraphLimit";
import { Network } from "./Network";
import { Report } from "./Report";
import { StoreRow } from "./StoreRow";
import { ToolList } from "./ToolList";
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
          {/* The first setup has the choice too. */}
          {!unset && <StoreRow onChange={onStore} />}
          <ToolList />
          {/* Asked anew once the setup, which can go on behind it, is done. */}
          <CommandLine key={unset ? "unset" : "set"} />
        </>
      )}
      {shown && section === "model" && <EmbeddingModel />}
      {shown && section === "network" && <Network />}
      {shown && section === "report" && <Report />}
      {shown && section === "about" && <About />}
    </main>
  );
}
