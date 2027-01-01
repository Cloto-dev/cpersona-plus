// The screen of a registered server: how it stands, what it is, and what can be done with
// it. The server itself is asked only when the user presses for it.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { APPS, type AppId } from "../connections/apps";
import { dateTime } from "../format";
import { forgetLayouts } from "../graph/layout";
import { copyText } from "../memoryPage/copy";
import { Confirm } from "../settings/Row";
import { pickSource, sourceKey, sourceNow } from "../source";
import { W } from "../words";
import {
  asRemoteError,
  type Probed,
  type Remote,
  type RemoteError,
  remotes,
} from "./api";
import { known } from "./known";
import { Button, Fact, Failure, useAsks } from "./parts";
import { SignInForm } from "./SignInForm";
import { isWrong, notesOf, type Op, opsOf, standing } from "./standing";

const SAYS = W.remotes.server;

/** What is asked of the app, and waited for. */
type Doing = Exclude<Op, "open">;

const names = (ids: AppId[]) =>
  SAYS.list(APPS.filter(({ id }) => ids.includes(id)).map(({ name }) => name));

export function Server({
  server,
  name,
  onMemory,
}: {
  server: Remote;
  name: string;
  /** Shows the memory screens. */
  onMemory: () => void;
}) {
  const { id } = server;
  // What the server says of signing in to it, once the user is to.
  const [signing, setSigning] = useState<Probed | null>(null);
  const [doing, setDoing] = useState<Doing | null>(null);
  // What came of the last press.
  const [said, setSaid] = useState<string | RemoteError | null>(null);
  // The AI apps that use the server, once the user is asked about removing it.
  const [inUse, setInUse] = useState<AppId[] | null>(null);
  const asks = useAsks();

  /** Does something with the server, and then has the list as it is after it, also where it
   * was not done: that can have shown that the sign-in ended. */
  const run = async <T,>(
    what: Doing,
    work: () => Promise<T>,
    done: (answer: T) => void,
  ) => {
    const wanted = asks.next();
    setDoing(what);
    setSaid(null);
    setInUse(null);
    const tell = await work().then(
      (answer) => () => done(answer),
      (e) => () => setSaid(asRemoteError(e)),
    );
    await known.renew();
    if (!wanted()) return;
    setDoing(null);
    tell();
  };
  const remove = (anyway: boolean) =>
    run(
      "remove",
      () =>
        remotes.remove(id, anyway).then((answer) => {
          if (!answer.removed) return answer;
          // The memory screens have nothing to show of it any more.
          if (sourceKey(sourceNow()) === id) pickSource({ kind: "local" });
          forgetLayouts(id);
          return answer;
        }),
      ({ removed, apps }) => {
        if (!removed) setInUse(apps);
      },
    );
  const does: Record<Op, () => void> = {
    open: () => {
      pickSource({ kind: "remote", id });
      onMemory();
    },
    check: () =>
      run(
        "check",
        () => remotes.check(id),
        () => setSaid(SAYS.checked),
      ),
    // It is asked first who the sign-in is with, which can be another than before.
    sign_in: () => run("sign_in", () => remotes.probeAgain(id), setSigning),
    sign_out: () =>
      run(
        "sign_out",
        () => remotes.signOut(id),
        () => {},
      ),
    remove: () => remove(false),
  };

  if (signing)
    return (
      <main>
        <Heading title={W.remotes.signIn.title} server={server} />
        <SignInForm
          server={signing}
          first={signing.sign_in === "token" ? "token" : server.auth}
          tokenOnly={signing.sign_in === "token"}
          clientIdNeeded={signing.client_id_needed}
          mayRegisterAgain={signing.may_register_again}
          go={(signIn) => remotes.signIn(id, signIn)}
          onDone={() => {
            setSigning(null);
            setSaid(SAYS.signedIn);
          }}
          // Whether the app may register anew is known by now. Without an answer all stays.
          onNotBack={() => {
            remotes.probeAgain(id).then(
              (found) => setSigning((was) => was && found),
              () => {},
            );
          }}
          onLeave={() => setSigning(null)}
        />
      </main>
    );

  const now = standing(server);
  const [first, ...others] = opsOf(now);
  const button = (op: Op) => (
    <Button
      id={`b-rs-${op}`}
      key={op}
      primary={op === first}
      busy={doing !== null}
      onPress={does[op]}
    >
      {op === doing ? SAYS.doing[doing] : SAYS.ops[op]}
    </Button>
  );
  const notes = notesOf(server);
  const helped = notes.some((note) => note.helped);
  return (
    <main>
      <Heading title={name} server={server} />
      {notes.map((note) => (
        <div
          className={isWrong(note.of) ? "box note1 rs-warn" : "box note1"}
          key={note.of}
        >
          <span>
            {SAYS.sentences([
              SAYS.notes[note.of],
              ...(note.forApps ? [SAYS.forApps] : []),
            ])}
          </span>
          {note.helped && button(first)}
        </div>
      ))}
      <Facts server={server} />
      <div className="btns rs-btns">
        {!helped && button(first)}
        {others.map(button)}
      </div>
      {said && (
        <div ref={intoView}>
          {typeof said === "string" ? (
            <p className="d" role="status">
              {said}
            </p>
          ) : (
            <Failure error={said} />
          )}
        </div>
      )}
      {inUse && (
        <div className="box">
          <Confirm
            asks={SAYS.removeAsks(names(inUse))}
            means={SAYS.removeMeans}
            agree={SAYS.removeAgree}
            back="b-rs-remove-no"
            on="b-rs-remove-ok"
            onCancel={() => setInUse(null)}
            onAgree={() => remove(true)}
          />
        </div>
      )}
    </main>
  );
}

/** For what comes below the buttons, where a small window ends. */
const intoView = (part: HTMLElement | null) =>
  part?.scrollIntoView?.({ block: "nearest" });

const Heading = (props: { title: string; server: Remote }) => (
  <div>
    <h1 className="rs-any">{props.title}</h1>
    <p className="sub mono2 rs-any">{props.server.base_url}</p>
  </div>
);

function Facts({ server }: { server: Remote }) {
  const { api, kept } = server;
  // What it cannot do has a line of its own below.
  const signed = standing({ ...server, api: "v1" });
  const wrong = (is: boolean, text: ReactNode) =>
    is ? <span className="w">{text}</span> : text;
  return (
    <div className="box kv">
      <Fact name={SAYS.state}>
        {wrong(isWrong(signed), W.remotes.standing[signed])}
        {SAYS.comma}
        <span className="nw">
          {SAYS.checkedAt(dateTime(new Date(server.checked_at * 1000)))}
        </span>
      </Fact>
      <Fact name={SAYS.auth}>
        {SAYS.list([
          server.auth === "oauth" ? SAYS.byBrowser : SAYS.byToken,
          ...(kept ? [SAYS.kept[kept]] : []),
        ])}
      </Fact>
      <Fact name={SAYS.issuer} id>
        {server.issuer}
      </Fact>
      <Fact name={SAYS.clientId} id>
        {server.client_id}
      </Fact>
      <Fact name={SAYS.version} id={!!server.server_version}>
        {server.server_version ?? SAYS.noVersion}
      </Fact>
      <Fact name={SAYS.reads}>{wrong(api !== "v1", SAYS.canRead[api])}</Fact>
      <Fact name={SAYS.mcp}>
        <Copied text={server.mcp_url} />
      </Fact>
      <Fact name={SAYS.apps}>{names(server.apps) || SAYS.noApps}</Fact>
    </div>
  );
}

/** How long it is said that the text was copied. */
const SAID_MS = 1800;

/** An identifier, and the button that copies it. */
function Copied({ text }: { text: string }) {
  const [copied, setCopied] = useState<"done" | "failed" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const asks = useAsks();
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    const wanted = asks.next();
    clearTimeout(timer.current);
    const done = await copyText(text);
    if (!wanted()) return;
    setCopied(done ? "done" : "failed");
    // The text is on the screen to select.
    if (done) timer.current = setTimeout(() => setCopied(null), SAID_MS);
  };
  return (
    <>
      <span className="mono2">{text}</span>{" "}
      <button type="button" className="lnk" id="b-rs-copy" onClick={copy}>
        {copied === "done" ? SAYS.copied : SAYS.copy}
      </button>
      {copied === "failed" && (
        <span className="w" role="alert">
          {" "}
          {SAYS.copyFailed}
        </span>
      )}
    </>
  );
}
