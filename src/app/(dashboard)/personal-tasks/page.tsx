"use client";

/**
 * Personal Task List — private to each logged-in user.
 * Tasks are stored in `user_preferences` as JSONB (key = "personal-tasks"),
 * scoped by user_id. No other user can see or edit them.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2, Circle, ClipboardList, GripVertical,
  Loader2, Plus, Trash2, Pencil, X, Check,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface PersonalTask {
  id: string;
  title: string;
  priority: "urgent" | "high" | "medium" | "low";
  due_date: string | null;
  done: boolean;
  created_at: string;
}

const PRIORITY_COLOR: Record<string, string> = {
  urgent: "text-red-400 bg-red-500/20 border-red-500/30",
  high: "text-orange-400 bg-orange-500/20 border-orange-500/30",
  medium: "text-yellow-400 bg-yellow-500/20 border-yellow-500/30",
  low: "text-blue-400 bg-blue-500/20 border-blue-500/30",
};

const PREF_KEY = "personal-tasks";

function newId() {
  return `pt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function PersonalTasksPage() {
  const { user, accountId } = useAuth();
  const userId = user?.id ?? "";

  const [tasks, setTasks] = useState<PersonalTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"all" | "pending" | "done">("all");

  // New task form
  const [newTitle, setNewTitle] = useState("");
  const [newPriority, setNewPriority] = useState<PersonalTask["priority"]>("medium");
  const [newDue, setNewDue] = useState("");
  const [adding, setAdding] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Edit
  const [editId, setEditId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editPriority, setEditPriority] = useState<PersonalTask["priority"]>("medium");
  const [editDue, setEditDue] = useState("");

  // Drag
  const [dragId, setDragId] = useState<string | null>(null);
  const dragOverId = useRef<string | null>(null);

  // ── Persistence ──────────────────────────────────────────────────────────────

  const save = useCallback(async (list: PersonalTask[]) => {
    if (!userId) return;
    setTasks(list);
    try {
      const sb = createClient();
      await sb.from("user_preferences").upsert(
        { user_id: userId, key: PREF_KEY, value: { tasks: list }, updated_at: new Date().toISOString() },
        { onConflict: "user_id,key" }
      );
    } catch { /* non-fatal */ }
  }, [userId]);

  const load = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    try {
      const sb = createClient();
      const { data } = await sb.from("user_preferences")
        .select("value").eq("user_id", userId).eq("key", PREF_KEY).maybeSingle();
      const list = (data?.value as { tasks?: PersonalTask[] } | null)?.tasks ?? [];
      setTasks(list);
    } catch { /* ignore */ } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { load(); }, [load]);

  // ── Handlers ─────────────────────────────────────────────────────────────────

  async function addTask() {
    const title = newTitle.trim();
    if (!title) return;
    setAdding(true);
    const task: PersonalTask = {
      id: newId(),
      title,
      priority: newPriority,
      due_date: newDue || null,
      done: false,
      created_at: new Date().toISOString(),
    };
    const next = [...tasks, task];
    setNewTitle(""); setNewDue(""); setNewPriority("medium");
    await save(next);
    setAdding(false);
    setTimeout(() => inputRef.current?.focus(), 50);
  }

  async function toggleDone(id: string) {
    const next = tasks.map((t) => t.id === id ? { ...t, done: !t.done } : t);
    await save(next);
  }

  async function deleteTask(id: string) {
    await save(tasks.filter((t) => t.id !== id));
  }

  function startEdit(t: PersonalTask) {
    setEditId(t.id); setEditTitle(t.title); setEditPriority(t.priority); setEditDue(t.due_date ?? "");
  }

  async function commitEdit() {
    if (!editId) return;
    const title = editTitle.trim();
    if (!title) return;
    const next = tasks.map((t) => t.id === editId
      ? { ...t, title, priority: editPriority, due_date: editDue || null }
      : t);
    await save(next);
    setEditId(null);
  }

  function onDragStart(id: string) { setDragId(id); }
  function onDragOver(id: string, e: React.DragEvent) { e.preventDefault(); dragOverId.current = id; }
  async function onDrop() {
    if (!dragId || !dragOverId.current || dragId === dragOverId.current) { setDragId(null); return; }
    const from = tasks.findIndex((t) => t.id === dragId);
    const to = tasks.findIndex((t) => t.id === dragOverId.current);
    if (from < 0 || to < 0) { setDragId(null); return; }
    const next = [...tasks];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    dragOverId.current = null;
    setDragId(null);
    await save(next);
  }

  // ── Derived ──────────────────────────────────────────────────────────────────

  const todayStr = new Date().toISOString().slice(0, 10);
  const visible = tasks.filter((t) => {
    if (tab === "done") return t.done;
    if (tab === "pending") return !t.done;
    return true;
  });
  const totalDone = tasks.filter((t) => t.done).length;
  const totalPending = tasks.filter((t) => !t.done).length;

  return (
    <div className="min-h-screen bg-[#0f1117]">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-6">

        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-purple-500/10 p-2.5">
              <ClipboardList className="h-5 w-5 text-purple-400" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">Personal Tasks</h1>
              <p className="text-xs text-slate-500 mt-0.5">Private — only you can see these</p>
            </div>
          </div>
          <div className="flex items-center gap-3 text-sm text-slate-400">
            <span><span className="font-semibold text-purple-400">{totalPending}</span> pending</span>
            <span>·</span>
            <span><span className="font-semibold text-teal-400">{totalDone}</span> done</span>
          </div>
        </div>

        {/* Add task */}
        <div className="rounded-xl border border-[#2a3045] bg-[#1a1f2e] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") addTask(); }}
              placeholder="Add a personal task…"
              className="flex-1 rounded-lg border border-[#2a3045] bg-[#0f1117] px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-purple-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={addTask}
              disabled={adding || !newTitle.trim()}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-purple-600 text-white hover:bg-purple-500 disabled:opacity-40 transition-colors"
            >
              {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            </button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <select value={newPriority} onChange={(e) => setNewPriority(e.target.value as PersonalTask["priority"])}
              className="rounded-md border border-[#2a3045] bg-[#0f1117] px-2 py-1 text-xs text-slate-300 focus:outline-none">
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
            <input type="date" value={newDue} onChange={(e) => setNewDue(e.target.value)}
              className="rounded-md border border-[#2a3045] bg-[#0f1117] px-2 py-1 text-xs text-slate-300 focus:outline-none" />
          </div>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#1a1f2e] border border-[#2a3045]">
          {(["all", "pending", "done"] as const).map((t) => {
            const count = t === "all" ? tasks.length : t === "done" ? totalDone : totalPending;
            return (
              <button key={t} type="button" onClick={() => setTab(t)}
                className={cn(
                  "flex-1 flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-all capitalize",
                  tab === t ? "bg-[#0f1117] text-white shadow" : "text-slate-500 hover:text-slate-300"
                )}>
                {t}
                <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-bold",
                  tab === t ? "bg-purple-500/20 text-purple-400" : "bg-[#2a3045] text-slate-500")}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Task list */}
        {loading ? (
          <div className="flex h-40 items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-slate-500" />
          </div>
        ) : visible.length === 0 ? (
          <div className="py-16 text-center">
            <ClipboardList className="h-10 w-10 text-slate-700 mx-auto mb-3" />
            <p className="text-slate-500 text-sm">
              {tab === "done" ? "Nothing completed yet." : tab === "pending" ? "All tasks done!" : "No personal tasks yet — add one above."}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {visible.map((task) => {
              const isOverdue = task.due_date && task.due_date < todayStr && !task.done;
              const isEditing = editId === task.id;
              return (
                <div key={task.id}
                  draggable={!isEditing}
                  onDragStart={() => onDragStart(task.id)}
                  onDragOver={(e) => onDragOver(task.id, e)}
                  onDrop={onDrop}
                  className={cn(
                    "group flex items-start gap-3 rounded-xl border px-4 py-3 transition-all",
                    task.done ? "border-teal-500/20 bg-teal-500/5 opacity-70" : "border-[#2a3045] bg-[#1a1f2e] hover:border-[#3a4055]",
                    dragId === task.id && "opacity-30 scale-95"
                  )}>
                  <GripVertical className="h-4 w-4 mt-0.5 shrink-0 cursor-grab text-slate-700 group-hover:text-slate-500 active:cursor-grabbing transition-colors" />
                  <button type="button" onClick={() => toggleDone(task.id)} className="shrink-0 mt-0.5 transition-transform active:scale-90">
                    {task.done
                      ? <CheckCircle2 className="h-4.5 w-4.5 text-teal-400" />
                      : <Circle className="h-4.5 w-4.5 text-slate-600 hover:text-slate-400 transition-colors" />}
                  </button>
                  <div className="flex-1 min-w-0">
                    {isEditing ? (
                      <div className="space-y-2">
                        <input autoFocus value={editTitle} onChange={(e) => setEditTitle(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter") commitEdit(); if (e.key === "Escape") setEditId(null); }}
                          className="w-full rounded-md border border-purple-500/50 bg-[#0f1117] px-2 py-1 text-sm text-white focus:outline-none" />
                        <div className="flex items-center gap-2">
                          <select value={editPriority} onChange={(e) => setEditPriority(e.target.value as PersonalTask["priority"])}
                            className="rounded border border-[#2a3045] bg-[#0f1117] px-2 py-0.5 text-xs text-slate-300 focus:outline-none">
                            <option value="urgent">Urgent</option><option value="high">High</option>
                            <option value="medium">Medium</option><option value="low">Low</option>
                          </select>
                          <input type="date" value={editDue} onChange={(e) => setEditDue(e.target.value)}
                            className="rounded border border-[#2a3045] bg-[#0f1117] px-2 py-0.5 text-xs text-slate-300 focus:outline-none" />
                          <button type="button" onClick={commitEdit} className="rounded p-1 text-teal-400 hover:bg-teal-500/10"><Check className="h-3.5 w-3.5" /></button>
                          <button type="button" onClick={() => setEditId(null)} className="rounded p-1 text-slate-500 hover:bg-[#2a3045]"><X className="h-3.5 w-3.5" /></button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-2">
                        <span className={cn("text-sm leading-snug", task.done ? "line-through text-slate-500" : "text-white")}>
                          {task.title}
                        </span>
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                          <span className={cn("rounded-full border px-1.5 py-0.5 text-[10px] font-semibold capitalize shrink-0", PRIORITY_COLOR[task.priority])}>
                            {task.priority}
                          </span>
                          {task.due_date && (
                            <span className={cn("text-[10px] shrink-0", isOverdue ? "text-red-400" : "text-slate-500")}>
                              {new Date(task.due_date + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}
                            </span>
                          )}
                          <button type="button" onClick={() => startEdit(task)} className="rounded p-1 text-slate-500 hover:text-slate-200 hover:bg-[#2a3045]">
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button type="button" onClick={() => deleteTask(task.id)} className="rounded p-1 text-slate-600 hover:text-red-400 hover:bg-red-500/10">
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
