// What the profile screen and the picker of an agent's mark say, in English.
import type { Words } from "../index";
import { count } from "./count";

export const profiles: Words["profiles"] = {
  agents: (n) => count(n, "agent"),
  pictures:
    "Icon pictures (PNG, JPEG or WebP) are saved only on this computer.",
  none: "No agents",
  memories: (n) => count(n, "memory", "memories"),
  latest: (date) => `Latest: ${date}`,

  icon: "Icon",
  auto: "Auto",
  autoMeans: "Set automatically from the name",
  figs: {
    stripes: "Stripes",
    crescent: "Crescent",
    ring: "Ring",
    diamond: "Diamond",
    quarters: "Quarters",
  },
  choosePicture: "Choose picture",
  changePicture: "Change picture",

  refused: {
    type: "Pictures of this format cannot be used. Choose a PNG, JPEG or WebP picture.",
    size: "The picture is too large. Choose a picture of 10 MB or less.",
    unreadable: "Could not load the picture.",
  },
};
