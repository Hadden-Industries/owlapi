import { CooperativeTurn } from "../eventLoopTurn.js";

export class CooperativeCheckpoint {
  #turn;

  constructor(startedAt) {
    this.#turn = new CooperativeTurn(startedAt);
  }

  /** Preserve the synchronous fast path and recheck the supplied lexer after yielding. */
  cooperate(lexer) {
    lexer.checkExecutionBudget();
    if (!this.#turn.due()) return undefined;
    return this.#turn.wait().then(() => lexer.checkExecutionBudget());
  }
}
