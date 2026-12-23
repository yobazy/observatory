// "No, make that B", said to the pet with no number. Which answer it changes
// is the assistant's to work out, from the whole chat: the pet sees only what
// was asked here, so it picks nothing and sends your words.

/** May only mean hold on, whatever option it opens. */
export const HOLDS = /^(?:wait|stop|hold|hold on|hold off|hang on|cancel|not yet|never ?mind)$/;

const TURN = "(?:no|nope|actually|sorry|wait|oops|correction|scratch that|on second thoughts?|i(?:['’]ve)? changed my mind)";
const TO = "(?:(?:make|change|switch) (?:it|that)(?: to)?|go with|i want|i mean[t]?|let['’]?s (?:do|go with)|not [a-z][\\s,]+(?:but)?)";
const CHANGE = new RegExp(`^\\W*(?:(?:oh|ok|okay|hmm|um|uh|and)[\\s,.]+)*(?:(?:${TURN}[\\s,.]+)+(?:${TO}[\\s,]+)?|(?:change|switch) (?:it|that)(?: to)? |i mean[t]? |not [a-z][\\s,]+(?:but )?)(?:option )?[a-z](?:[\\s,]+(?:please|instead|then|thanks|thank you))*[\\s.!]*$`, "i");

/** Whether that's all `text` says: a letter, worded as a change of one given. */
export const changesByLetter = (text: string) => CHANGE.test(text);
