"use client";

import { useEffect, useRef, useState } from "react";
import type { Rule } from "@/lib/supabase";
import { getRuleDescendants } from "@/lib/axiom/rule-tree";

/**
 * Fetch every descendant of a rule up to a bounded depth via
 * parent_id BFS (see ``getRuleDescendants``). Drops stale responses
 * via an inflight token so a slow query from the previous rule
 * can't overwrite the current one. ``failed`` is set when a level did
 * not load, and ``retry`` asks again.
 */
export function useRuleDescendants(ruleId: string | null): {
  descendants: Rule[];
  loading: boolean;
  failed: boolean;
  /** Times ``retry`` was called for this rule. */
  attempt: number;
  retry: () => void;
} {
  const [descendants, setDescendants] = useState<Rule[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState({ ruleId, attempt: 0 });
  const attempt = asked.ruleId === ruleId ? asked.attempt : 0;
  const inflight = useRef(0);

  useEffect(() => {
    if (!ruleId) {
      setDescendants([]);
      setLoading(false);
      setFailed(false);
      return;
    }
    const token = ++inflight.current;
    setLoading(true);
    getRuleDescendants(ruleId)
      .then((rows) => {
        if (token !== inflight.current) return;
        setDescendants(rows);
        setFailed(false);
      })
      .catch(() => {
        if (token !== inflight.current) return;
        setDescendants([]);
        setFailed(true);
      })
      .finally(() => {
        if (token === inflight.current) setLoading(false);
      });
  }, [ruleId, attempt]);

  return {
    descendants,
    loading,
    failed,
    attempt,
    retry: () => setAsked({ ruleId, attempt: attempt + 1 }),
  };
}
