// The process screen's box for the server on another computer whose memories are looked at:
// whether it answers, and how its embeddings stand. Nothing there is started or stopped
// from here, as others may use it too. It is asked once as the screen opens, not again and
// again: that would be use of it.
import { useCallback } from "react";
import { readerOf } from "../memory/ofSource";
import { serverOf } from "../memory/Source";
import { useRemotes } from "../remotes/known";
import { VIEWING, whyNot } from "../remotes/viewingWords";
import { useAnswer } from "../useRead";
import type { Line, ProcessState } from "./data";
import { Row } from "./Row";
import { serverVectors } from "./serverVectors";

export function ServerBox({
  id,
  onOpen,
}: {
  id: string;
  /** Opens the connections at the server. */
  onOpen: (id: string) => void;
}) {
  const server = serverOf(useRemotes(), id);
  const { read } = useAnswer(
    useCallback(() => readerOf({ kind: "remote", id })<unknown>("state"), [id]),
  );
  const state = (): Line & { mark: ProcessState } => {
    switch (read.state) {
      case "loading":
        return { mark: "starting", line: VIEWING.asking, warn: false };
      case "ready":
        return { mark: "running", line: VIEWING.connected, warn: false };
      case "failed":
        return { mark: "paused", line: whyNot(read.error).line, warn: true };
    }
  };
  const vectors = read.state === "ready" ? serverVectors(read.data) : null;
  return (
    <div>
      <h2 className="shd">{VIEWING.shownServer}</h2>
      <div className="box">
        <Row
          name={server?.label ?? VIEWING.server}
          tag={{ label: VIEWING.tag, title: VIEWING.tagMeans }}
          {...state()}
          main={{
            id: "b-proc-server",
            label: VIEWING.toServer,
            onPress: () => onOpen(id),
          }}
        />
        {vectors && <Row {...vectors} main={null} />}
      </div>
    </div>
  );
}
