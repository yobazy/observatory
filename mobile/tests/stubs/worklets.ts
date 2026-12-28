export const scheduleOnRN = <A extends unknown[]>(f: (...a: A) => unknown, ...a: A) => void f(...a);
