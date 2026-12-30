/** The conversation you're reading, with Fluid's work beside it
 *  (FluidStage.tsx): keys and dropped files mean the same over either. */
const AREA = ".reader, .fluid-stage[data-studio]";

export const inReading = (el: Element | null | undefined) => !!el?.closest(AREA);

/** All of the area `reader` is in. */
export const readingArea = (reader: Element | null) => reader?.closest(".fluid-stage[data-studio]") ?? reader;
