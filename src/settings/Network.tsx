// The settings screen's "network" section: what the app and the CPersona it sets up
// communicate with outside this computer. What this list leaves out is in
// docs/privacy.md; a change that adds something belongs there, and here unless it is left out.
import { inApp } from "../platform";
import { VIEWING } from "../remotes/viewingWords";
import { W } from "../words";
import { Row } from "./Row";

const SAYS = W.settings.network;

const REASONS = [
  SAYS.install,
  SAYS.model,
  SAYS.embeddings,
  // Only the app has servers registered.
  ...(inApp ? [{ name: VIEWING.network, means: VIEWING.networkMeans }] : []),
  SAYS.links,
  // And only the app is replaced by a newer one.
  ...(inApp ? [W.update.network.check, W.update.network.download] : []),
];

export function Network() {
  return (
    <>
      <p className="sub" style={{ margin: 0 }}>
        {SAYS.lead}
      </p>
      <div className="box">
        {REASONS.map(({ name, means }) => (
          <Row name={name} line={means} key={name} />
        ))}
      </div>
    </>
  );
}
