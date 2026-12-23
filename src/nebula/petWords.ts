// Changing your last answer to the pet with no number: "no, make that B".
// Only with a letter, said outright: words alone ("actually yes") may be to
// what was said since, so they go to the assistant as you said them.

/** May only mean hold on, whatever option it opens. */
export const HOLDS = /^(?:wait|stop|hold|hold on|hold off|hang on|cancel|not yet|never ?mind)$/;

const TURN = "(?:oh|ok|okay|hmm|um|uh|and|no|nope|actually|sorry|wait|oops|correction|scratch that|on second thoughts?|i(?:['’]ve)? changed my mind)";
const TO = "(?:(?:make|change|switch) (?:it|that)(?: to)?|go with|i want|i mean[t]?|let['’]?s (?:do|go with)|not [a-z][\\s,]+(?:but)?)";
const CHANGE = new RegExp(`^\\W*(?:(?:${TURN}[\\s,.]+)+(?:${TO}[\\s,]+)?|(?:make|change|switch) (?:it|that)(?: to)? |i mean[t]? |not [a-z][\\s,]+(?:but )?)(?:option )?([a-z])(?:[\\s,]+(?:please|instead|then|thanks|thank you))*[\\s.!]*$`, "i");
/** Those, with nothing that says it's a change: "ok, B" may be a first answer. */
const MILD = /^\W*(?:(?:oh|ok|okay|hmm|um|uh|and)[\s,.]+)+(?:option )?[a-z][\s.!]*$/i;

/** The letter `text` changes an answer to, when that's all it says; else null. */
export const changeTo = (text: string): string | null => (MILD.test(text) ? null : (CHANGE.exec(text)?.[1].toUpperCase() ?? null));
