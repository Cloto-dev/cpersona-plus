// A screen whose data is still being read: its title, and what is being read, over the
// ledger the setup shows. How far it is is not known, so no amount is given. It appears
// after a moment, as most reads are over before it would be seen.
import { useState } from "react";
import { Leaves } from "./setup/Loader";
import { Ledger } from "./setup/ledger";

export function Loading({ title, what }: { title: string; what: string }) {
  const [ledger] = useState(Ledger.waiting);
  return (
    <main className="wait" aria-busy="true">
      <h1>{title}</h1>
      <div aria-hidden="true">
        <Leaves ledger={ledger} />
      </div>
      <p className="sub" role="status">
        {what}
      </p>
    </main>
  );
}
