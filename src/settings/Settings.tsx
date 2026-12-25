// The settings screen: the section chosen in the side list. While the window is closed
// (`shown` is false) no section is there, so that each reads again what it shows when the
// window opens.
import { never } from "../never";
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
  const contents = () => {
    switch (section) {
      case "general":
        return (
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
        );
      case "model":
        return <EmbeddingModel />;
      case "network":
        return <Network />;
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
      <h1>{title}</h1>
      {shown && contents()}
    </main>
  );
}

/** The group for CPersona itself, there only when one of its rows is. The list of tools knows
 *  only once it has asked whether the service has one to show. */
function CPersona(props: { unset: boolean; onStore: () => void }) {
  const tools = useToolList(props.unset);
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
