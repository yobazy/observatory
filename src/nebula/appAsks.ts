// Where an ask from a machine's serve (hubs.ts) meets what answers it
// (appMove.ts), which imports hubs.ts itself.
let answers: (machine: string | null, ask: unknown) => void = () => {};

export const answerAsks = (f: typeof answers | null) => void (answers = f ?? (() => {}));
export const hearAsk = (machine: string | null, ask: unknown) => answers(machine, ask);
