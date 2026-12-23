// The icon's count without a window: `observatory serve` (serve/icon/) starts
// this for each count and it ends with it. A line each way, twice: what the
// machine has in, the threads to read out; what they say in, the number out.
import { createInterface } from "node:readline";
import process from "node:process";
import { iconCount, iconReads, type IconWorld } from "../nebula/iconCount";

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })[Symbol.asyncIterator]();
const heard = async () => JSON.parse((await lines.next()).value as string);
const say = (x: unknown) => process.stdout.write(`${JSON.stringify(x)}\n`);

const world = (await heard()) as IconWorld;
say(iconReads(world));
say(iconCount(world, await heard()));
process.stdin.destroy();
