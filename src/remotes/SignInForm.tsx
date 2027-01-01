// The way to sign in to a server, for one that is added as for one that is registered: in the
// browser, or with an access token. Before the user does, it says which server that is and
// who the sign-in is with. A token is here only until it is sent.
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { W } from "../words";
import {
  asRemoteError,
  type Probed,
  type Remote,
  type RemoteError,
  remotes,
  type SignIn,
} from "./api";
import { known } from "./known";
import { Button, Fact, Failure, useAsks } from "./parts";

const SAYS = W.remotes.signIn;

type Way = SignIn["kind"];
const WAYS: [Way, string][] = [
  ["oauth", SAYS.browser],
  ["token", SAYS.token],
];

export function SignInForm(props: {
  server: Pick<Probed, "host" | "host_in_script" | "issuer">;
  /** The way that is offered first. */
  first: Way;
  /** The server is known to take no sign-in in the browser. */
  tokenOnly?: boolean;
  clientIdNeeded?: boolean;
  mayRegisterAgain?: boolean;
  /** What else is entered. */
  children?: ReactNode;
  /** Signs in; ends once that is done, or could not be. */
  go: (signIn: SignIn) => Promise<Remote>;
  onDone: (server: Remote) => void;
  /** The user did not get through the sign-in in the browser. */
  onNotBack?: () => void;
  /** Shows the server that is registered already. */
  onOpen?: (id: string) => void;
  onLeave: () => void;
}) {
  const { server, go, onDone } = props;
  const [way, setWay] = useState(props.first);
  const [token, setToken] = useState("");
  const [client, setClient] = useState("");
  const [needsClient, setNeedsClient] = useState(!!props.clientIdNeeded);
  /** The way that is under way. */
  const [doing, setDoing] = useState<Way | null>(null);
  const [error, setError] = useState<RemoteError | null>(null);
  const asks = useAsks();
  const id = useId();

  const send = (again = false) => {
    if (doing) return;
    const signIn: SignIn =
      way === "token"
        ? { kind: way, token }
        : {
            kind: way,
            ...(needsClient && { client_id: client }),
            // The one that is shown above, so that no other is opened in the browser.
            ...(server.issuer && { issuer: server.issuer }),
            ...(again && { register_again: true }),
          };
    // It is entered anew where it was not taken.
    setToken("");
    setError(null);
    setDoing(way);
    const wanted = asks.next();
    go(signIn).then(
      async (server) => {
        // Also after the user cancelled or left: one signed in to by then is registered.
        await known.renew();
        if (wanted()) onDone(server);
      },
      (e) => {
        // Also after the user cancelled, which is what they do where the browser shows an error.
        if (signIn.kind === "oauth") props.onNotBack?.();
        if (!wanted()) return;
        const error = asRemoteError(e);
        if (error.kind === "client_id_needed") setNeedsClient(true);
        // Another window can have registered it.
        if (error.kind === "duplicate") known.renew();
        setError(error);
        setDoing(null);
      },
    );
  };
  const cancel = () => {
    asks.drop();
    setDoing(null);
    remotes.cancel().catch(() => {});
  };

  const facts = (
    <div className="kv3">
      <Fact name={SAYS.host} id>
        {server.host}
      </Fact>
      <Fact name={SAYS.hostInScript} id>
        {server.host_in_script}
      </Fact>
      {way === "oauth" && (
        <Fact name={SAYS.issuer} id>
          {server.issuer}
        </Fact>
      )}
      {doing === "oauth" && <Fact name={SAYS.state}>{SAYS.waiting}</Fact>}
    </div>
  );
  if (doing === "oauth")
    return (
      <div className="box rs-form">
        {facts}
        <p className="d" role="status">
          {SAYS.waitingHint}
        </p>
        <div className="btns">
          <Button id="b-rs-cancel" onPress={cancel}>
            {SAYS.cancel}
          </Button>
        </div>
      </div>
    );
  const busy = doing === "token";
  const mayRegister = !!props.mayRegisterAgain && way === "oauth";
  return (
    <form
      className="box rs-form"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        send();
      }}
    >
      {facts}
      {props.children}
      <div className="rs-fld">
        <span className="d">{SAYS.method}</span>
        {props.tokenOnly ? (
          <p className="d">{SAYS.noBrowser}</p>
        ) : (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset would draw differently
          <div className="rs-tabs" role="group" aria-label={SAYS.method}>
            {WAYS.map(([of, label]) => (
              <button
                type="button"
                id={`b-rs-by-${of}`}
                key={of}
                aria-pressed={way === of}
                aria-disabled={busy || undefined}
                onClick={() => {
                  if (busy || way === of) return;
                  setWay(of);
                  setToken("");
                  setError(null);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      {way === "token" && (
        <div className="rs-fld">
          <label className="d" htmlFor={`${id}-token`}>
            {SAYS.token}
          </label>
          <input
            className="q"
            id={`${id}-token`}
            data-k="rs-token"
            type="password"
            autoComplete="off"
            spellCheck={false}
            readOnly={busy}
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <p className="d">{SAYS.tokenHint}</p>
        </div>
      )}
      {way === "oauth" && needsClient && (
        <div className="rs-fld">
          <label className="d" htmlFor={`${id}-client`}>
            {SAYS.clientId}
          </label>
          <input
            className="q"
            id={`${id}-client`}
            data-k="rs-client"
            autoComplete="off"
            spellCheck={false}
            value={client}
            onChange={(e) => setClient(e.target.value)}
          />
          <p className="d">{SAYS.clientIdHint}</p>
        </div>
      )}
      {error && <Failure error={error} />}
      {mayRegister && <p className="d">{SAYS.registerAgainHint}</p>}
      {error?.kind === "duplicate" && props.onOpen && (
        <OpenExisting id={error.id} onOpen={props.onOpen} />
      )}
      <div className="btns">
        <Button id="b-rs-go" primary submit busy={busy}>
          {busy
            ? SAYS.checking
            : way === "oauth"
              ? SAYS.byBrowser
              : SAYS.byToken}
        </Button>
        {mayRegister && (
          <Button id="b-rs-again" onPress={() => send(true)}>
            {SAYS.registerAgain}
          </Button>
        )}
        <Button id="b-rs-leave" busy={busy} onPress={props.onLeave}>
          {SAYS.cancel}
        </Button>
      </div>
    </form>
  );
}

export const OpenExisting = (props: {
  id: string;
  onOpen: (id: string) => void;
}) => (
  <div className="btns">
    <Button id="b-rs-open" onPress={() => props.onOpen(props.id)}>
      {W.remotes.add.openExisting}
    </Button>
  </div>
);
