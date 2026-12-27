import { type HcMethod, liveScreen, personAsked, type Terminal } from "@doriface/protocol";
import { field } from "./rpc-lines.ts";

/** What a call that would type into a question for a person is answered with, as the skill's SDK says it too. */
export const PERSON_ONLY = {
  kind: "person_only",
  message: "a permission question or a sign-in is answered by a person, in the app or its terminal; nothing was sent",
} as const;

/** Reads the terminal and its screen from the core; a core that does not answer throws, and nothing is typed. */
export async function asksPerson(
  call: (method: HcMethod, params: object) => Promise<unknown>,
  address: string,
): Promise<boolean> {
  const { terminal, screen } = await liveScreen(
    {
      terminal: async (at) => (await call("terminal.get", { terminal: at })) as Terminal,
      screen: async (at, lines = 0) => {
        const text = field(await call("terminal.read", { terminal: at, lines }), "text");
        if (typeof text !== "string") throw new Error("the core gave no screen");
        return text;
      },
    },
    address,
  );
  return personAsked(terminal, screen);
}
