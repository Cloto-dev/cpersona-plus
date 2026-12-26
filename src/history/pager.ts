// The history a page at a time, apart from the screen: one request at a time, and an answer
// that comes for an earlier filter is dropped.
import { type ApiError, asApiError } from "../api";
import { readRecording } from "../settings/recording";
import {
  appendRows,
  type Filter,
  type HistoryPage,
  type HistoryRow,
  isHistory,
  listQuery,
} from "./data";

export type Listed =
  | { state: "loading" }
  | { state: "failed"; error: ApiError }
  /** The service that runs is of a version without this history. */
  | { state: "old" }
  | {
      state: "ready";
      /** What the rows answer, which is not yet the filter asked for last. */
      filter: Filter;
      rows: HistoryRow[];
      next: string | null;
      /** Another number for each answer. Two lists can end at the same cursor. */
      answer: number;
      recalls: boolean;
      /** The service lets the store's owner choose whether recalls are recorded. */
      choosable: boolean;
      dropped: number;
      /** The next page could not be read. */
      stuck: boolean;
    };

export function pager(
  ask: (query: Record<string, string>) => Promise<Partial<HistoryPage>>,
  tell: (listed: Listed) => void,
) {
  let listed: Listed = { state: "loading" };
  let generation = 0;
  let asking = false;
  let answers = 0;
  const show = (l: Listed) => {
    listed = l;
    tell(l);
  };
  /** Sends a request whose answer counts as long as no other list is asked for. */
  const send = (
    query: Record<string, string>,
    done: (page: Partial<HistoryPage>) => void,
    failed: (e: unknown) => void,
  ) => {
    const g = generation;
    asking = true;
    const mine = <T>(go: (answer: T) => void) => {
      return (answer: T) => {
        if (g !== generation) return;
        asking = false;
        go(answer);
      };
    };
    ask(query).then(mine(done), mine(failed));
  };

  return {
    /** Asks for the first page. The rows of the last filter stay until it comes. */
    list(filter: Filter) {
      generation++;
      if (listed.state !== "ready") show({ state: "loading" });
      send(
        listQuery(filter),
        (page) =>
          show(
            isHistory(page)
              ? {
                  state: "ready",
                  filter,
                  rows: page.rows,
                  next: page.next,
                  answer: ++answers,
                  recalls: page.recording.recalls,
                  choosable: readRecording(page) !== null,
                  dropped: page.dropped,
                  stuck: false,
                }
              : { state: "old" },
          ),
        (e) => show({ state: "failed", error: asApiError(e) }),
      );
    },
    /** Asks for the page after the last one, unless a request is on its way. */
    more() {
      if (asking || listed.state !== "ready" || listed.next === null) return;
      const now = listed;
      if (now.stuck) show({ ...now, stuck: false });
      send(
        listQuery(now.filter, now.next),
        (page) =>
          show({
            ...now,
            stuck: false,
            rows: appendRows(now.rows, page.rows ?? []),
            // A cursor that leads to itself would be asked for without end.
            next: page.next === now.next ? null : (page.next ?? null),
            answer: ++answers,
            dropped: page.dropped ?? now.dropped,
          }),
        () => show({ ...now, stuck: true }),
      );
    },
    /** Drops what is on its way: the screen is left. */
    end() {
      generation++;
      asking = false;
    },
  };
}
