// What's said of the machines the budgets count (budgetSpend.ts).

const list = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Told once, to someone who had a budget before it counted them. */
export const machinesTogether = (names: readonly string[]): string =>
  `Budgets now count agents on ${list(names)} too, so queued tasks may wait sooner`;

/** Beside the fields: whose agents they're for. */
export const whoseBudgets = (here: string, names: readonly string[]): string => (names.length ? `Every machine counts: ${list([here, ...names])} together.` : "");
