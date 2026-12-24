// The picture that stands in for a page (components/nativeView.ts) while a
// menu or dialog is over it. The page may only be hidden once its picture is
// up, or the pane goes black; a heavy page's picture takes a few hundred ms.

/** How long the page may keep covering what opened, waiting for its picture. */
export const PICTURE_WAIT = 600;

export interface StandIn {
  /** Something opened over the page: resolves when the page may be hidden. */
  cover: () => Promise<void>;
  /** Nothing is over it any more. */
  uncover: () => void;
}

/** `take` a picture for each covering and `show` it, resolving once it's
 *  drawn. One that comes after the wait still goes up, if what it's for is
 *  still open. */
export function standIn<T>(take: () => Promise<T | null>, show: (picture: T, current: () => boolean) => Promise<void>, wait = PICTURE_WAIT): StandIn {
  let covering = 0;
  return {
    cover: () => {
      const mine = ++covering;
      const current = () => mine === covering;
      const up = take()
        .then((picture) => (picture !== null && current() ? show(picture, current) : undefined))
        .catch(() => {});
      let timer: ReturnType<typeof setTimeout>;
      const late = new Promise<void>((done) => (timer = setTimeout(done, wait)));
      return Promise.race([up, late]).finally(() => clearTimeout(timer));
    },
    uncover: () => {
      covering++;
    },
  };
}
