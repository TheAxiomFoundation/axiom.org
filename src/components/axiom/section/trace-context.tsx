"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import type { TraceEntry } from "@/lib/axiom/runtime/trace-map";
import type { Settled, WithheldOutputs } from "@/lib/axiom/runtime/withheld";

/**
 * Shared state for the trace overlay: RunSample (in the rail) posts
 * the run result here; ChunkTraceChips (in the reading column)
 * subscribe and annotate the subsections the computation touched.
 * Server components stay server — this provider wraps them as a slot.
 */

export interface TraceRun {
  jurisdiction: string;
  programId: string;
  period: string | null;
  outputs: Record<string, number | string | boolean | null>;
  trace: TraceEntry[];
  /** The results the program gives no answer for, with why. */
  withheld?: WithheldOutputs[];
}

/** A run whose results are decided: none has both a value and a reason. */
export type SettledTraceRun = Settled<TraceRun>;

const TraceRunContext = createContext<{
  run: SettledTraceRun | null;
  setRun: (run: SettledTraceRun | null) => void;
}>({ run: null, setRun: () => {} });

export function TraceProvider({ children }: { children: ReactNode }) {
  const [run, setRun] = useState<SettledTraceRun | null>(null);
  return (
    <TraceRunContext.Provider value={{ run, setRun }}>
      {children}
    </TraceRunContext.Provider>
  );
}

export function useTraceRun() {
  return useContext(TraceRunContext);
}
