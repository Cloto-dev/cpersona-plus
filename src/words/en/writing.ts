import type { Words } from "../index";

export const writing: Words["writing"] = {
  create: "Create a memory",
  text: "Memory",
  placeholder: "Enter what to remember",
  agent: "Agent that uses it",
  lockToo: "Lock when created",
  lockMeans: "A locked memory cannot be changed or deleted",
  save: "Save",
  saving: "Saving…",
  leave: "Close without saving",

  saved: "The memory was saved",
  savedUnlocked: "The memory was saved but could not be locked",
  savedShortened:
    "The memory was saved without the end of the text, which was over the limit",
  open: "Show the memory",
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
  unreachable: "The CPersona service did not respond.",
};
