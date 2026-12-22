// The settings screen: the section chosen in the side list. A section whose
// workings the app does not have yet shows its heading only.
import { SETTINGS_SECTIONS, type SettingsSection } from "../screens";
import { About } from "./About";
import { CommandLine } from "./CommandLine";
import "./settings.css";

export function Settings({ section }: { section: SettingsSection }) {
  const title = SETTINGS_SECTIONS.find(([id]) => id === section)?.[1] ?? "";
  return (
    <main>
      <h1>{title}</h1>
      {section === "general" && <CommandLine />}
      {section === "about" && <About />}
    </main>
  );
}
