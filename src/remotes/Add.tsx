// The screen that adds a server: its address first, which is looked at without signing in,
// then what was found there, a name for it and the sign-in.
import { type FormEvent, useId, useState } from "react";
import { useTakenFocus } from "../pageParts";
import { W } from "../words";
import { asRemoteError, type Probed, type RemoteError, remotes } from "./api";
import { known } from "./known";
import { Button, Failure, useAsks } from "./parts";
import { OpenExisting, SignInForm } from "./SignInForm";

const SAYS = W.remotes.add;

export function Add(props: {
  /** Shows a server that is registered. */
  onOpen: (id: string) => void;
  onLeave: () => void;
}) {
  const [address, setAddress] = useState("");
  const [found, setFound] = useState<Probed | null>(null);
  const [label, setLabel] = useState("");
  return (
    <main>
      <div>
        <h1>{SAYS.title}</h1>
        <p className="sub">{SAYS.lead}</p>
      </div>
      {found ? (
        <SignInForm
          server={found}
          first={found.sign_in}
          tokenOnly={found.sign_in === "token"}
          clientIdNeeded={found.client_id_needed}
          // The address as it was found and is shown, not as it was typed.
          go={(signIn) => remotes.add(found.base_url, label, signIn)}
          onDone={({ id }) => props.onOpen(id)}
          onOpen={props.onOpen}
          onLeave={props.onLeave}
        >
          <Label
            value={label}
            host={found.host}
            onChange={setLabel}
            onBack={() => setFound(null)}
          />
        </SignInForm>
      ) : (
        <Address
          value={address}
          onChange={setAddress}
          onFound={setFound}
          onOpen={props.onOpen}
          onLeave={props.onLeave}
        />
      )}
    </main>
  );
}

function Address(props: {
  value: string;
  onChange: (address: string) => void;
  onFound: (server: Probed) => void;
  onOpen: (id: string) => void;
  onLeave: () => void;
}) {
  const { value } = props;
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<RemoteError | null>(null);
  const asks = useAsks();
  const id = useId();

  const look = (e: FormEvent) => {
    e.preventDefault();
    if (looking) return;
    const wanted = asks.next();
    setLooking(true);
    setError(null);
    // What is pasted often brings a space at its end.
    remotes.probe(value.trim()).then(
      (server) => wanted() && props.onFound(server),
      (e) => {
        if (!wanted()) return;
        const error = asRemoteError(e);
        // Another window can have registered it.
        if (error.kind === "duplicate") known.renew();
        setError(error);
        setLooking(false);
      },
    );
  };
  return (
    <form className="box rs-form" onSubmit={look}>
      <div className="rs-fld">
        <label className="d" htmlFor={`${id}-address`}>
          {SAYS.address}
        </label>
        <input
          className="q mono2"
          id={`${id}-address`}
          data-k="rs-address"
          ref={useTakenFocus<HTMLInputElement>()}
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="https://memory.example"
          aria-invalid={error?.kind === "bad_address" || undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          value={value}
          onChange={(e) => {
            // What is found at the address of before is of another server.
            asks.drop();
            setLooking(false);
            setError(null);
            props.onChange(e.target.value);
          }}
        />
        {error ? (
          <Failure error={error} id={`${id}-error`} />
        ) : (
          <p className="d">{SAYS.addressHint}</p>
        )}
      </div>
      {error?.kind === "duplicate" && (
        <OpenExisting id={error.id} onOpen={props.onOpen} />
      )}
      <div className="btns">
        <Button id="b-rs-look" primary submit busy={looking}>
          {looking ? SAYS.looking : SAYS.look}
        </Button>
        <Button id="b-rs-leave" onPress={props.onLeave}>
          {W.remotes.signIn.cancel}
        </Button>
      </div>
    </form>
  );
}

function Label(props: {
  value: string;
  /** What the server is called without one. */
  host: string;
  onChange: (label: string) => void;
  onBack: () => void;
}) {
  const id = useId();
  return (
    <>
      <div>
        <button
          type="button"
          className="lnk"
          id="b-rs-back"
          onClick={props.onBack}
        >
          {SAYS.otherAddress}
        </button>
      </div>
      <div className="rs-fld">
        <label className="d" htmlFor={`${id}-label`}>
          {SAYS.label}
        </label>
        <input
          className="q"
          id={`${id}-label`}
          data-k="rs-label"
          ref={useTakenFocus<HTMLInputElement>()}
          type="text"
          autoComplete="off"
          placeholder={props.host}
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
        />
      </div>
    </>
  );
}
