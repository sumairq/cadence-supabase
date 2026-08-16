"use client";

/**
 * The page's entire motion budget, in one file.
 *
 * Two things move:
 *
 *   1. ONE orchestrated hero moment. The headline settles, then the sub, then
 *      the search, then the ribbon — and the ribbon's own marks arrive in
 *      chronological order underneath (that part is CSS; see ribbon-in in
 *      tokens.css). The product is named after a rhythm word, so this is the
 *      one place worth spending on.
 *   2. A single reveal per section below the fold: opacity and four pixels.
 *
 * Nothing scales, nothing blurs, nothing parallaxes, nothing loops, and
 * nothing repeats on scroll back up.
 *
 * `useReducedMotion` collapses both to their final state — not to a faster
 * animation, to no animation. A visitor who has asked for less motion gets a
 * page that is simply already arranged.
 */

import { motion, useReducedMotion, type Variants } from "motion/react";
import type { ReactNode } from "react";

const EASE = [0.22, 1, 0.36, 1] as const;

const stageVariants: Variants = {
  hidden: {},
  shown: { transition: { staggerChildren: 0.09, delayChildren: 0.05 } },
};

const stepVariants: Variants = {
  hidden: { opacity: 0, y: 8 },
  shown: { opacity: 1, y: 0, transition: { duration: 0.42, ease: EASE } },
};

const still: Variants = { hidden: {}, shown: {} };

/** The hero's orchestration container. Children animate in document order. */
export function HeroStage({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial="hidden"
      animate="shown"
      variants={reduced ? still : stageVariants}
    >
      {children}
    </motion.div>
  );
}

/** One beat of the hero sequence. */
export function HeroStep({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div className={className} variants={reduced ? still : stepVariants}>
      {children}
    </motion.div>
  );
}

/**
 * A section arriving on scroll. `once` so the page settles and stays settled;
 * `amount: 0.2` so a tall section starts as soon as a fifth of it is visible
 * rather than waiting for the whole thing.
 */
export function Reveal({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion();

  if (reduced) return <div className={className}>{children}</div>;

  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 4 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.45, ease: EASE }}
    >
      {children}
    </motion.div>
  );
}
