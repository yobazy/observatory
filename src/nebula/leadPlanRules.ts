// What a lead is told of bigger tasks (S207): how it suggests one, and what it
// hears of them. Apart from leadPlans.ts so lead.ts can use it.

/** In a lead's prompt, from the level that may ask (leadLevel.ts). */
export const PLAN_RULES = `Work too big for one thread is a bigger task: a goal and steps in order, each an agent's or mine. Suggest one on a line of its own, outside code blocks:
ASK task <name>: <goal> | agent: <step> | you: <step>
  With as many steps as it needs, in order. "you" is me: give me what's mine to decide, try or sign off ("you decide:" and "you check:" work too).
ASK step <its name>: agent: <step> | before: <a later step's words> | why: <why>
  One more step for one that's there ("you:" for one of mine; before and why can be left out).
I see it as a draft and add it, change it first or say no, and Observatory tells you which. Nothing is in the plan until I add it. Say in a sentence what you're suggesting. I send the steps to threads from the plan myself, so don't start work for them unless I ask. An [observatory] bigger tasks: line says where each one stands.`;

/** The same in a line, for a lead that was running before there were any. */
export const PLAN_NEWS = `[observatory] you can suggest bigger tasks now (from level 2, Suggest): a goal and steps in order, each an agent's or mine. Write "ASK task <name>: <goal> | agent: <step> | you: <step>" on a line of its own, or "ASK step <its name>: agent: <step> | before: <a later step's words> | why: <why>" for one more step. I see it as a draft and add it, change it first or say no; nothing is in the plan until I add it, and I send its steps myself. A "bigger tasks:" line says where each one stands`;
