// A lead's face (S77), as the desktop's LeadAvatar draws it (S30): the pet
// it is, close up, in a circle of its tint, from pixel-pets' `sit` (or
// `blink`) frame at whole pixels. Plain Views, a run of same-coloured
// pixels a View, since the app has no SVG.
import { memo, useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { FACE, faceRows, petTint, type FaceFrame, type LeadPet } from "@shared/nebula/leadChat";
import { coatFor, EAR, EYE, NOSE, SHINE, type Coat } from "@shared/vendor/pixel-pets/frames";
import { mix } from "@/lib/colors";
import { useReduceMotion } from "@/lib/motion";
import { C } from "@/theme";
import { useAwake } from "@/nebula/asleep";

/** What the header's dot says: quiet, working, or something for you. */
export type FaceStatus = "idle" | "working" | "calling";

const palette = (c: Coat): Record<string, string> => ({ O: c.O, D: c.D, W: c.W, S: c.S, X: c.X, K: EYE, H: SHINE, P: NOSE, E: EAR });

type Run = { x: number; y: number; w: number; color: string };

/** The frame's pixels inside the face's box, as runs along each row. */
function runsOf(pet: LeadPet, frame: FaceFrame): Run[] {
  const colors = palette(coatFor(pet.kind, pet.coat));
  const box = FACE[pet.kind];
  const out: Run[] = [];
  faceRows(pet.kind, frame).forEach((row, y) => {
    if (y + 1 <= box.y || y >= box.y + box.size) return;
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === ch) end++;
      if (ch !== "." && end > box.x && x < box.x + box.size) out.push({ x, y, w: end - x, color: colors[ch] });
      x = end;
    }
  });
  return out;
}

export const LeadFace = memo(function LeadFace({ pet, size, frame = "sit", status }: { pet: LeadPet; size: number; frame?: FaceFrame; status?: FaceStatus }) {
  const runs = useMemo(() => runsOf(pet, frame), [pet.kind, pet.coat, frame]);
  const box = FACE[pet.kind];
  const px = size / box.size;
  const tint = petTint(pet);
  return (
    <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: mix(tint, C.raised, 0.38) }]}>
        {runs.map((r, i) => (
          <View
            key={i}
            style={{
              position: "absolute",
              left: (r.x - box.x) * px,
              top: (r.y - box.y) * px,
              // A hair over, so no seams show between pixels.
              width: r.w * px + 0.4,
              height: px + 0.4,
              backgroundColor: r.color,
            }}
          />
        ))}
      </View>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: size / 2, borderWidth: 1.5, borderColor: mix(tint, C.night, 0.7) }]} />
      {status ? <View style={[styles.dot, { width: Math.max(9, size * 0.28), height: Math.max(9, size * 0.28), borderRadius: size }, DOT[status]]} /> : null}
    </View>
  );
});

const DOT: Record<FaceStatus, { backgroundColor: string }> = {
  idle: { backgroundColor: C.idle },
  working: { backgroundColor: C.running },
  calling: { backgroundColor: C.waiting },
};

/** The face's frame: sitting, with a blink now and then, unless Reduce
 *  Motion is on (followed as it changes, S82). */
export function useBlink(on = true): FaceFrame {
  const [blink, setBlink] = useState(false);
  const still = useReduceMotion();
  // Not where nobody sees it: a face is some eighty views.
  const awake = useAwake();
  useEffect(() => {
    if (!on || still || !awake) return;
    let t: ReturnType<typeof setTimeout>;
    const next = () => {
      t = setTimeout(
        () => {
          setBlink(true);
          t = setTimeout(() => {
            setBlink(false);
            next();
          }, 150);
        },
        2600 + Math.random() * 2400,
      );
    };
    next();
    return () => {
      clearTimeout(t);
      setBlink(false);
    };
  }, [on, still, awake]);
  return blink ? "blink" : "sit";
}

const styles = StyleSheet.create({
  circle: { overflow: "hidden" },
  dot: { position: "absolute", right: -1, bottom: -1, borderWidth: 2, borderColor: C.night },
});
