import { request } from "./api.ts";
import type {
  AnonymousMood,
  AnonymousNote,
  AnonymousNoteDetail,
  AnonymousReply,
  AnonymousStats,
} from "../../shared/anonymousWall.ts";

type NotesResponse = { notes: AnonymousNote[]; stats: AnonymousStats };
type DetailResponse = { note: AnonymousNoteDetail };
type PickResponse = { note: AnonymousNote | null };

export type AnonScope = "all" | "answered" | "mine";

export function loadAnonNotes(options: {
  scope?: AnonScope;
  mood?: AnonymousMood | "";
  limit?: number;
  before?: number;
} = {}): Promise<NotesResponse> {
  const params = new URLSearchParams();
  if (options.scope && options.scope !== "all") params.set("scope", options.scope);
  if (options.mood) params.set("mood", options.mood);
  if (options.limit) params.set("limit", String(options.limit));
  if (options.before) params.set("before", String(options.before));
  const suffix = params.toString();
  return request<NotesResponse>(`/api/anonymous/notes${suffix ? `?${suffix}` : ""}`);
}

export function loadAnonNote(id: string): Promise<DetailResponse> {
  return request<DetailResponse>(`/api/anonymous/notes/${encodeURIComponent(id)}`);
}

/** 随机捞一条还没人回的留言（不会捞到自己写的）。 */
export function pickAnonNote(): Promise<PickResponse> {
  return request<PickResponse>("/api/anonymous/notes/pick");
}

export function postAnonNote(input: {
  text: string;
  mood: AnonymousMood;
  alias: string;
}): Promise<{ note: AnonymousNote }> {
  return request<{ note: AnonymousNote }>("/api/anonymous/notes", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function postAnonReply(
  noteId: string,
  input: { text: string; alias: string },
): Promise<{ reply: AnonymousReply }> {
  return request<{ reply: AnonymousReply }>(
    `/api/anonymous/notes/${encodeURIComponent(noteId)}/replies`,
    { method: "POST", body: JSON.stringify(input) },
  );
}

export function postAnonLike(noteId: string): Promise<{ liked: boolean; likeCount: number }> {
  return request<{ liked: boolean; likeCount: number }>(
    `/api/anonymous/notes/${encodeURIComponent(noteId)}/like`,
    { method: "POST" },
  );
}

export function deleteAnonNote(noteId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/api/anonymous/notes/${encodeURIComponent(noteId)}`, {
    method: "DELETE",
  });
}

export function reportAnonNote(noteId: string, reason: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(
    `/api/anonymous/notes/${encodeURIComponent(noteId)}/report`,
    { method: "POST", body: JSON.stringify({ reason }) },
  );
}
