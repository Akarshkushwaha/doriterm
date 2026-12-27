import { isHandedTurn, type HandedTurn } from "../shared/browser.ts";

/**
 * The pages agents gave to the person that they have not given back (#5510), one for each pane. The app keeps them itself
 * and saves them before it asks: a pane that closes or leaves the layout, a page reloaded and an app started again end
 * none. Only the person's press does, one press for each.
 */
export class HandedTurns {
  readonly #turns: Map<string, HandedTurn>;
  readonly #save: (turns: readonly HandedTurn[]) => boolean;

  constructor(saved: unknown, save: (turns: readonly HandedTurn[]) => boolean) {
    this.#turns = new Map((Array.isArray(saved) ? saved.filter(isHandedTurn) : []).map((turn) => [turn.pane, turn]));
    this.#save = save;
  }

  get list(): readonly HandedTurn[] {
    return [...this.#turns.values()];
  }

  /** Begins the person's turn; one under way on that pane goes on as it is. */
  begin(turn: HandedTurn): void {
    if (this.#turns.has(turn.pane)) return;
    if (!this.#save([...this.list, turn])) throw new Error("the hand-over could not be saved, so nobody is asked");
    this.#turns.set(turn.pane, turn);
  }

  /** The person gave pane `pane`'s page back; should that not be saved, the next start asks them once more. */
  end(pane: string): void {
    if (this.#turns.delete(pane)) this.#save(this.list);
  }
}
