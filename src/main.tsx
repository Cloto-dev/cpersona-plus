import "./styles/prototype.css";
import "./styles/app.css";
import { language, speak } from "./lang";

// The screens are loaded once the language is known, as they hold what they say. The shared
// stylesheets come first, so a screen's own stylesheet, imported by the screen, follows them
// in the cascade.
language().then(async (of) => {
  speak(of);
  const { draw } = await import("./draw");
  draw();
});
