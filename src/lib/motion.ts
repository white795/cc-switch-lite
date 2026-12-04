import type { Transition } from "framer-motion";

/**
 * Calibrated spring and easing presets shared across navigation rails,
 * segmented indicators, and view transitions.
 */
export const SPRING_RAIL: Transition = {
  type: "spring",
  stiffness: 460,
  damping: 36,
  mass: 0.8,
};

export const SPRING_SNAPPY: Transition = {
  type: "spring",
  stiffness: 520,
  damping: 34,
  mass: 0.7,
};

export const VIEW_TRANSITION: Transition = {
  duration: 0.18,
  ease: [0.16, 1, 0.3, 1],
};
