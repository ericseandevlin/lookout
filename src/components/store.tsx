"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Answers, AppState, Find, Link, RunInfo, SearchInfo, Settings } from "@/lib/types";
import { latestOnly, nextPoll } from "@/lib/runState";
import { anyApplying } from "@/lib/applyLabels";
import { reach } from "@/lib/offline";

export async function api<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await reach(
    fetch(path, {
      ...rest,
      headers: json !== undefined ? { "content-type": "application/json", ...(rest.headers ?? {}) } : rest.headers,
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    }),
  );
  if (res.status === 401) {
    window.location.replace(window.location.origin);
    throw new Error("Signed out");
  }
  const data = await res.json().catch(() => ({}));
  // The status rides along, so a caller can tell "still writing" (409) from a failure.
  if (!res.ok) throw Object.assign(new Error((data as { error?: string }).error || "Something went wrong"), { status: res.status });
  return data as T;
}

type Store = ReturnType<typeof useStoreValue> & { readOnly: boolean };
const Ctx = createContext<Store | null>(null);

export const useStore = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside provider");
  return s;
};

function useStoreValue(initial: AppState) {
  const [state, setState] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // Only the newest /api/state response is applied: an older one landing late must not empty the board (#256).
  const refresh = useMemo(() => latestOnly(() => api<AppState>("/api/state"), setState), []);

  const fail = useCallback((e: unknown) => {
    setError(e instanceof Error ? e.message : "Something went wrong");
    setTimeout(() => setError(null), 4000);
  }, []);

  // While a search runs, poll its progress quickly (cheap) and reload the board when it ends.
  const runActive = !!state.running;
  useEffect(() => {
    if (!runActive) return;
    const t = setInterval(async () => {
      try {
        const { run } = await api<{ run: RunInfo | null }>("/api/runs/latest");
        if (nextPoll(run) === "progress") setState((s) => ({ ...s, run }));
        else await refresh();
      } catch {
        // keep polling
      }
    }, 1500);
    return () => clearInterval(t);
  }, [runActive, refresh]);

  // Resume scans: slower poll on the full state.
  const scanning = state.materials.resume?.status === "scanning";
  useEffect(() => {
    if (!scanning) return;
    const t = setInterval(() => refresh().catch(() => {}), 3000);
    return () => clearInterval(t);
  }, [scanning, refresh]);

  // An application Lookout is drafting: reload until it's ready, so the find panel doesn't stay on "Reading the application" (#1662).
  const applying = anyApplying(state.finds);
  useEffect(() => {
    if (!applying) return;
    const t = setInterval(() => refresh().catch(() => {}), 4000);
    return () => clearInterval(t);
  }, [applying, refresh]);

  const patchFind = useCallback(
    (id: string, patch: Partial<Pick<Find, "pinned" | "archived" | "stage" | "notes" | "feedback">> & { seen?: true }) => {
      setState((s) => ({
        ...s,
        finds: s.finds.map((f) => (f.id === id ? { ...f, ...patch, seen: true } : f)),
      }));
      // The board is per search (#8): say which one so the same posting on two boards isn't moved twice.
      return api(`/api/finds/${id}`, { method: "PATCH", json: { ...patch, searchId: stateRef.current.searchId || undefined } }).catch(fail);
    },
    [fail],
  );

  const putSettings = useCallback(
    (patch: Partial<Settings>) => {
      setState((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
      return api("/api/settings", { method: "PATCH", json: patch }).catch(fail);
    },
    [fail],
  );

  const setName = useCallback(
    (name: string) => {
      setState((s) => ({ ...s, user: { ...s.user, name } }));
      return api("/api/me", { method: "PATCH", json: { name } }).catch(fail);
    },
    [fail],
  );

  const pendingAnswers = useRef<Answers>({});
  const pendingClear = useRef<string[]>([]);
  const answerTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flushAnswers = useCallback(
    async (save: boolean) => {
      clearTimeout(answerTimer.current);
      const pa = pendingAnswers, pc = pendingClear;
      const answers = pa.current;
      const clearAuto = pc.current;
      pa.current = {};
      pc.current = [];
      try {
        const r = await api<{ savedAt: string | null }>("/api/profile", { method: "PUT", json: { answers, clearAuto, save } });
        if (save) setState((s) => ({ ...s, profile: { ...s.profile, savedAt: r.savedAt } }));
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
    [fail],
  );

  /** Local edit of profile answers. Editing a field clears its "Filled from" tag. */
  const editAnswers = useCallback((patch: Answers, clearAuto: string[]) => {
    setState((s) => {
      const auto = { ...s.profile.auto };
      clearAuto.forEach((k) => delete auto[k]);
      return { ...s, profile: { ...s.profile, answers: { ...s.profile.answers, ...patch }, auto } };
    });
    pendingAnswers.current = { ...pendingAnswers.current, ...patch };
    pendingClear.current = [...new Set([...pendingClear.current, ...clearAuto])];
    clearTimeout(answerTimer.current);
    answerTimer.current = setTimeout(() => flushAnswers(false), 800);
  }, [flushAnswers]);
  // Links are read on the server in the background; check back so "Reading…" turns into a result.
  const recheckLinks = useCallback(() => {
    for (const ms of [4000, 12000]) setTimeout(() => void refresh().catch(() => {}), ms);
  }, [refresh]);

  const materials = useMemo(
    () => ({
      async uploadResume(file: File) {
        const fd = new FormData();
        fd.append("file", file);
        setState((s) => ({
          ...s,
          materials: {
            ...s.materials,
            resume: { id: "pending", name: file.name, status: "scanning", uploadedAt: new Date().toISOString(), filled: "" },
          },
        }));
        try {
          await api("/api/materials/resume", { method: "POST", body: fd });
        } catch (e) {
          fail(e);
        }
        await refresh().catch(() => {});
      },
      async deleteResume() {
        setState((s) => ({ ...s, materials: { ...s.materials, resume: null } }));
        await api("/api/materials/resume", { method: "DELETE" }).catch(fail);
      },
      async uploadLinkedinPdf(file: File) {
        const fd = new FormData();
        fd.append("file", file);
        const { pdf } = await api<{ pdf: { name: string; uploadedAt: string } }>("/api/materials/linkedin/pdf", { method: "POST", body: fd });
        setState((s) => ({ ...s, materials: { ...s.materials, linkedin: { ...s.materials.linkedin, pdf } } }));
      },
      async deleteLinkedinPdf() {
        setState((s) => ({ ...s, materials: { ...s.materials, linkedin: { ...s.materials.linkedin, pdf: null } } }));
        await api("/api/materials/linkedin/pdf", { method: "DELETE" }).catch(fail);
      },
      async addLink(url: string) {
        try {
          const { link } = await api<{ link: Link }>("/api/materials/links", { method: "POST", json: { url } });
          setState((s) => ({ ...s, materials: { ...s.materials, links: [...s.materials.links, link] } }));
          recheckLinks();
          return true;
        } catch (e) {
          fail(e);
          return false;
        }
      },
      async updateLink(id: string, patch: { url?: string; kind?: string | null }) {
        setState((s) => ({
          ...s,
          materials: { ...s.materials, links: s.materials.links.map((l) => (l.id === id ? { ...l, ...patch, ...(patch.url && { status: "scanning" as const, note: null }) } : l)) },
        }));
        await api(`/api/materials/links/${id}`, { method: "PATCH", json: patch }).catch(fail);
        if (patch.url) recheckLinks();
      },
      async removeLink(id: string) {
        setState((s) => ({ ...s, materials: { ...s.materials, links: s.materials.links.filter((l) => l.id !== id) } }));
        await api(`/api/materials/links/${id}`, { method: "DELETE" }).catch(fail);
      },
    }),
    [fail, refresh, recheckLinks],
  );

  const startedRun = (trigger: string): RunInfo => ({
    id: "pending", trigger, status: "running", pct: 1, step: trigger === "url" ? "Opening the link" : "Starting the search",
    log: [], found: 0, added: 0, error: null, startedAt: new Date().toISOString(), finishedAt: null, report: null,
  });

  const addFindByUrl = useCallback(async (url: string) => {
    await api("/api/finds", { method: "POST", json: { url } });
    setState((s) => ({ ...s, running: "url", run: startedRun("url") }));
  }, []);

  const searchNow = useCallback(async () => {
    await api("/api/runs", { method: "POST" });
    setState((s) => ({ ...s, running: "manual", run: startedRun("manual") }));
  }, []);

  // --- searches (#8) -----------------------------------------------------------

  /** Switch the account to another of its searches; the board, profile and runs reload with it. */
  const switchSearch = useCallback(
    async (id: string) => {
      if (id === stateRef.current.searchId) return;
      await api("/api/searches/current", { method: "PUT", json: { id } });
      await refresh();
    },
    [refresh],
  );

  /** Create a search (it becomes the active one) and reload. */
  const createSearch = useCallback(
    async (kind: string, name?: string): Promise<SearchInfo> => {
      const { search } = await api<{ search: SearchInfo }>("/api/searches", { method: "POST", json: { kind, name } });
      await refresh();
      return search;
    },
    [refresh],
  );

  /** Rename one of the account's searches. */
  const renameSearch = useCallback(
    async (id: string, name: string) => {
      await api(`/api/searches/${id}`, { method: "PATCH", json: { name } }).catch(fail);
      setState((s) => ({ ...s, searches: s.searches.map((x) => (x.id === id ? { ...x, name } : x)) }));
    },
    [fail],
  );

  return {
    state,
    error,
    fail,
    refresh,
    patchFind,
    putSettings,
    setName,
    editAnswers,
    saveProfile: () => flushAnswers(true),
    materials,
    addFindByUrl,
    searchNow,
    switchSearch,
    createSearch,
    renameSearch,
  };
}

/** readOnly: an admin viewing someone else's board. Every change is refused locally; nothing is sent or reloaded. */
export function StoreProvider({ initial, readOnly = false, children }: { initial: AppState; readOnly?: boolean; children: React.ReactNode }) {
  const live = useStoreValue(initial);
  const value = useMemo(() => {
    if (!readOnly) return { ...live, readOnly: false };
    const refuse = async () => live.fail(new Error("View only: changes aren't saved here."));
    return {
      ...live,
      readOnly: true,
      refresh: async () => live.state,
      patchFind: refuse,
      putSettings: refuse,
      setName: refuse,
      editAnswers: () => void refuse(),
      saveProfile: async () => (await refuse(), false),
      addFindByUrl: refuse,
      searchNow: refuse,
      switchSearch: refuse,
      createSearch: (() => refuse()) as unknown as typeof live.createSearch,
      renameSearch: refuse,
      materials: Object.fromEntries(Object.keys(live.materials).map((k) => [k, refuse])) as unknown as typeof live.materials,
    };
  }, [live, readOnly]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
