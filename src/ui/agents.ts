/* Access for AI agents (MCP): on/off (remembered), the URL to give an agent, and the bridge
   that runs their tool calls on this player. */
import { useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { AGENT_TOOLS, createAgentTools } from '../player/agentTools';
import type { Source } from '../player/ports';
import type { PlayerStore } from '../player/store';

const KEY = 'storm:mcp';
type State = { enabled: boolean; url: string | null };
let state: State = { enabled: (() => { try { return localStorage.getItem(KEY) === 'on'; } catch { return false; } })(), url: null };
const listeners = new Set<() => void>();
const set = (s: Partial<State>) => { state = { ...state, ...s }; for (const l of listeners) l(); };

export const useAgents = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state);

export const setAgentsEnabled = async (enabled: boolean) => {
  try { localStorage.setItem(KEY, enabled ? 'on' : 'off'); } catch { /* private mode */ }
  const url = await invoke<string>('mcp_set', { enabled, tools: AGENT_TOOLS });
  set({ enabled, url: enabled ? url : null });
};

/** The command that adds Storm to Claude Code. */
export const claudeCommand = (url: string) => `claude mcp add --transport http storm ${url}`;

/** Run agents' tool calls on this player; switch the server on if it was on last time. */
export const connectAgents = (store: PlayerStore, source: Source) => {
  const tools = createAgentTools(store, source);
  void listen<{ id: number; name: string; args: Record<string, unknown> }>('mcp-call', async ({ payload }) => {
    try {
      const value = await tools.call(payload.name, payload.args ?? {});
      await invoke('mcp_reply', { id: payload.id, ok: true, value: value ?? null });
    } catch (e) {
      const message = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
      await invoke('mcp_reply', { id: payload.id, ok: false, value: message });
    }
  });
  if (state.enabled) void setAgentsEnabled(true).catch(() => set({ enabled: false, url: null }));
};
