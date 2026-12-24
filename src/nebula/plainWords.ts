// Everyday English, which says nothing about which project a task is for
// (homeRoute.ts): the commonest words, and the ones that carry a request
// along ("wait, I don't see it, can you have a look"). In the form words()
// gives (threadIndex.ts), with a plural's s gone.
const PLAIN = `
able about above across actually add additional after again against ago all almost along already also although always
another any anyone anything anyway app around ask audit available away back bad based because become been before begin behind
being believe best better between big bit both bring build call came cant change check choose clear close com come
common complete consider continue context could couple create current day decide did different doe doesn doesnt doing don done dont down
each early easy either else end enough especially etc even ever every everyone everything exactly example experience explain extra
fact fairly far fast feel few figure file find fine first fix folder follow for found four from full further gave general get getting
give given goe going gone good got gotta great guess guy had half happen happening hard has have having hear help here hey hi high
him his hold hope how however http https idea ill important improve include instead into isn isnt issue its ive job just keep kind
know large last late later least leave left less let level like line list little live long look looking lot low made main make
making many matter may maybe mean might mind mobile model more most move much must myself name need never new next nice not note
nothing now number off often okay old once one only open option order other otherwise our out over own page part people per perfect person
piece place plan please point possible pretty probably problem process project properly pull put question quick quickly quite ran rather read
ready real really reason recent remember right run running said same saw say saying second see seem seen send set several
should show side similar simple simply since size small some someone something sometime somewhere soon sorry sort start started state statu
status still stop stuff such suggest super sure take taking talk tell than thank thanks that the their them then there these they thi thing
think thinking third this those though thought three through time today together told tomorrow tonight too took top total toward tried true try trying
turn two type under understand unless until update upon use used user using usual usually various very version view wait
want wanted was way week well went were weren what whatever when where whether which while who whole why will wish with within
without won wont word work working works worth would write writing wrong yeah yes yesterday yet you your yours
`;
const plain = new Set(PLAIN.split(/\s+/).filter(Boolean));

export const isPlain = (word: string) => plain.has(word);
