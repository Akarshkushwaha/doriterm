import { DoritermError, hasCode } from "./errors.ts";
import { hcAddress, type Rpc } from "./rpc.ts";
import { getTerminal, parseTerminal, type Labels } from "./terminals.ts";

// `dori.restore/<id>` on a stopped terminal: a caller is starting its program again, then the id of
// the terminal that runs it. The app does not read it.
const CLAIM = "dori.restore/";
const STARTING = "starting";

export type Stopped = { readonly address: string; readonly labels: Labels };
export type Claim = {
  /** The program runs in `terminal` now. */
  readonly started: (terminal: string) => Promise<void>;
  /** Nothing was started: the next restore may. */
  readonly free: () => Promise<void>;
};

const besides = ({ address }: Stopped, id: string): string =>
  `${address.slice(0, address.lastIndexOf("/") + 1)}${id}`;

const isLive = async (rpc: Rpc, address: string): Promise<boolean> => {
  try {
    return (await getTerminal(rpc, address)).state === "live";
  } catch (error) {
    if (hasCode(error, "not_found")) return false;
    throw error;
  }
};

/** Throws when the stopped terminal's program runs again, or another caller is starting it. */
export const refuseRestored = async (rpc: Rpc, stopped: Stopped, own?: string): Promise<void> => {
  for (const [label, value] of Object.entries(stopped.labels)) {
    if (!label.startsWith(CLAIM) || label === own) continue;
    const { address } = stopped;
    if (value === STARTING)
      throw new DoritermError(
        "already_restored",
        `another caller is starting ${address} again`,
        "read dt.terminals.list() in a moment; if nobody started it, " +
          `dt.terminal("${address}").label({ "${label}": "" }) frees it`,
      );
    const runs = besides(stopped, value);
    if (await isLive(rpc, runs))
      throw new DoritermError(
        "already_restored",
        `${address} already runs again as ${runs}`,
        `use ${runs}; dt.workspace.show puts it in a tab`,
      );
  }
};

/**
 * Claims a stopped terminal for one restore, before its program starts. hc applies label writes one
 * at a time and answers with every label, so of callers at once only the first sees its claim alone.
 */
export const claimRestore = async (rpc: Rpc, stopped: Stopped): Promise<Claim> => {
  await refuseRestored(rpc, stopped);
  const label = `${CLAIM}${crypto.randomUUID()}`;
  const terminal = hcAddress(stopped.address);
  const mark = (value: string) => rpc("terminal.label", { terminal, labels: { [label]: value } });
  // The claim is a mark beside the work: what became of the program says more than its failure.
  const told = (value: string): Promise<void> =>
    mark(value).then(
      () => undefined,
      () => undefined,
    );
  const { labels } = parseTerminal(await mark(STARTING));
  try {
    await refuseRestored(rpc, { ...stopped, labels }, label);
  } catch (error) {
    await told("");
    throw error;
  }
  return {
    started: (address) => told(address.slice(address.lastIndexOf("/") + 1)),
    free: () => told(""),
  };
};
