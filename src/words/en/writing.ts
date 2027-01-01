import type { Words } from "../index";

export const writing: Words["writing"] = {
  create: "Create a memory",
  text: "Memory",
  placeholder: "Enter what to remember",
  agent: "Agent",
  lockMeans: "A locked memory cannot be changed or deleted",
  save: "Save",
  saving: "Saving…",
  leave: "Close without saving",

  saved: "The memory was saved",
  savedElsewhere: "The memory was saved in the store that was shown before",
  savedUnlocked: "The memory was saved but could not be locked",
  savedShortened:
    "The memory was saved without the end of the text, which was over the limit",
  undo: "Undo saving",
  same: "Not saved: a memory with the same content exists",
  openSame: "Show the saved memory",

  lock: "Lock",
  unlock: "Unlock",

  failed: {
    save: "The memory could not be saved",
    undo: "Saving could not be undone",
    lock: "The memory could not be locked",
    unlock: "The memory could not be unlocked",
  },
  old: "The running version of CPersona is too old for this. Update CPersona.",
  paused: "Writing to the store is paused. Try again after the pause ends.",
  denied: "The access settings of CPersona do not allow this.",
  gone: "The memory was not found. It may have been deleted.",
  empty:
    "The text has nothing to save besides “[Memory from …]” labels, which are not saved.",
  long: "The text is too long to be sent to CPersona.",
  busy: "Another program is writing to the store. Try again.",
  full: "There is not enough free space on the disk.",
  refused: "Error from the CPersona service:",
  unreachable: "The CPersona service did not respond.",
};
