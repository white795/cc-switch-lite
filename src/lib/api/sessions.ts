import { invoke } from "@tauri-apps/api/core";
import type { SessionMessage, SessionMeta } from "@/types";
import type { PerformanceSummary } from "@/types/usage";

export interface DeleteSessionOptions {
  providerId: string;
  sessionId: string;
  sourcePath: string;
}

export interface DeleteSessionResult extends DeleteSessionOptions {
  success: boolean;
  error?: string;
}

export interface SessionPage {
  sessions: SessionMeta[];
  hasMore: boolean;
}

export interface MessageCursor {
  offset: number;
  fileSize: number;
}

export interface MessagePage {
  messages: SessionMessage[];
  nextCursor: MessageCursor | null;
}

export const sessionsApi = {
  getPerformance(
    providerId: string,
    sourcePath: string,
  ): Promise<PerformanceSummary[]> {
    return invoke("get_session_performance", { providerId, sourcePath });
  },
  async list(): Promise<SessionMeta[]> {
    return await invoke("list_sessions");
  },

  listPage(providerId: string, limit: number): Promise<SessionPage> {
    return invoke("list_sessions_page", { providerId, limit });
  },

  getCodexTitles(): Promise<Record<string, string>> {
    return invoke("get_codex_session_titles");
  },

  getMessagePage(
    providerId: string,
    sourcePath: string,
    cursor: MessageCursor | null,
  ): Promise<MessagePage> {
    return invoke("get_session_messages_page", {
      providerId,
      sourcePath,
      cursor,
    });
  },

  async getMessages(
    providerId: string,
    sourcePath: string,
  ): Promise<SessionMessage[]> {
    return await invoke("get_session_messages", { providerId, sourcePath });
  },

  async delete(options: DeleteSessionOptions): Promise<boolean> {
    const { providerId, sessionId, sourcePath } = options;
    return await invoke("delete_session", {
      providerId,
      sessionId,
      sourcePath,
    });
  },

  async deleteMany(
    items: DeleteSessionOptions[],
  ): Promise<DeleteSessionResult[]> {
    return await invoke("delete_sessions", { items });
  },

  async launchTerminal(options: {
    command: string;
    cwd?: string | null;
    customConfig?: string | null;
  }): Promise<boolean> {
    const { command, cwd, customConfig } = options;
    return await invoke("launch_session_terminal", {
      command,
      cwd,
      customConfig,
    });
  },
};
