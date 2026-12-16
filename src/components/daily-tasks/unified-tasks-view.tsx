"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, ArrowUpDown, CalendarCheck, CheckSquare, ChevronRight, Clock, Eye, EyeOff, Loader2, Layers, Plus, Share2, SlidersHorizontal, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DailyTaskForm } from "@/components/daily-tasks/daily-task-form";
import { UnifiedTaskQuickEdit } from "@/components/kanban/unified-task-quick-edit";
import { MultiUserSelect } from "@/components/ui/multi-user-select";
import { useAuth } from "@/hooks/use-auth";
import { usePagePermissions } from "@/hooks/use-page-permissions";
import { fetchAccountMembers } from "@/hooks/use-account-members";
import { createClient } from "@/lib/supabase/client";
import { DATE_PRESETS, matchesDatePreset, type DatePreset } from "@/lib/tasks/date-presets";
import type {
  DailyTask,
  PipelineStage,
  AccountMember,
  Client,
  Project,
  ProjectTask,
  Pipeline,
  TaskPriority,
} from "@/types";

// The Daily Tasks page's table — extracted so it can be reused as-is
// on the Overview page's "Project Tasks" tab (same data, same
// filters, same component; not a lookalike). Self-contained: fetches
// its own data, owns its own filter state.

interface UnifiedRow {
  kind: "daily" | "project";
  id: string;
  title: string;
  stageId: string;
  stageName: string | null;
  stageColor: string | null;
  clientId: string | null;
  projectId: string | null;
  priority: TaskPriority;
  assigneeUserIds: string[];
  dateValue: string | null;
  showDateValue: string | null;
  daily?: DailyTask;
  project_task?: ProjectTask;
}

const PRIORITY_STYLE: Record<TaskPriority, string> = {
  low: "bg-muted text-muted-foreground",
  normal: "bg-primary/10 text-primary",
  high: "bg-amber-500/15 text-amber-500",
  urgent: "bg-red-500/15 text-red-400",
};

export function UnifiedTasksView({ viewMode = "current" }: { viewMode?: "current" | "scheduled" | "all" }) {
  const { accountId, user, canManageMembers } = useAuth();
  const { canCreate: gridCanCreate } = usePagePermissions("daily_tasks");
  const canCreateTask = gridCanCreate;

  const [pipeline, setPipeline] = useState<Pipeline | null>(null);
  const [stages, setStages] = useState<PipelineStage[]>([]);
  const [tasks, setTasks] = useState<DailyTask[]>([]);
  const [projectTasks, setProjectTasks] = useState<ProjectTask[]>([]);
  const [members, setMembers] = useState<AccountMember[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);

  const [taskFormOpen, setTaskFormOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<DailyTask | null>(null);
  const [editingProjectTask, setEditingProjectTask] = useState<ProjectTask | null>(null);
  const [doneActionLoading, setDoneActionLoading] = useState(false);
  const [doneModalTask, setDoneModalTask] = useState<UnifiedRow | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const [dragOverStatus, setDragOverStatus] = useState<string | null>(null);
  const [moveTaskRow, setMoveTaskRow] = useState<UnifiedRow | null>(null);
  const [moveProjectSearch, setMoveProjectSearch] = useState("");
  const [moveLoading, setMoveLoading] = useState(false);
  const [moveTarget, setMoveTarget] = useState<"project" | "product" | null>(null);
  const [moveProductSearch, setMoveProductSearch] = useState("");
  const [products, setProducts] = useState<{ id: string; project_name: string }[]>([]);
  const [hiddenRows, setHiddenRows] = useState<Record<string, string>>(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(window.localStorage.getItem("daily-tasks-hidden-rows") ?? "{}") as Record<string, string>; } catch { return {}; }
  });
  const [hideMenuId, setHideMenuId] = useState<string | null>(null);
  const [hideMenuPos, setHideMenuPos] = useState<{ top: number; left: number } | null>(null);
  const eyeBtnRef = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const hideMenuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!hideMenuId) return;
    function handler(e: MouseEvent) {
      const btn = eyeBtnRef.current.get(hideMenuId!);
      const menu = hideMenuRef.current;
      if (btn?.contains(e.target as Node) || menu?.contains(e.target as Node)) return;
      setHideMenuId(null);
      setHideMenuPos(null);
    }
    document.addEventListener("click", handler, true);
    return () => document.removeEventListener("click", handler, true);
  }, [hideMenuId]);
  const todayStr = new Date().toISOString().slice(0, 10);

  const [projectFilter, setProjectFilter] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      return new Set(JSON.parse(window.localStorage.getItem("daily-tasks-project-filter") ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const [clientFilter, setClientFilter] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      return new Set(JSON.parse(window.localStorage.getItem("daily-tasks-client-filter") ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const [priorityFilter, setPriorityFilter] = useState<Set<TaskPriority>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      return new Set(JSON.parse(window.localStorage.getItem("daily-tasks-priority-filter") ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const [assigneeFilter, setAssigneeFilter] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      return new Set(JSON.parse(window.localStorage.getItem("daily-tasks-assignee-filter") ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const [stageFilter, setStageFilter] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      return new Set(JSON.parse(window.localStorage.getItem("daily-tasks-stage-filter") ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const [datePreset, setDatePreset] = useState<DatePreset>(() => {
    if (typeof window === "undefined") return "all";
    const saved = window.localStorage.getItem("daily-tasks-date-filter");
    return DATE_PRESETS.some((d) => d.id === saved) ? (saved as DatePreset) : "all";
  });
  const [sortKey, setSortKey] = useState<"title" | "stage" | "priority" | "client" | "assignee" | "date" | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  // Shims so template references to dateSort/stageSort still compile.
  const dateSort = sortKey === "date" ? sortDir : null;
  const stageSort = sortKey === "stage" ? sortDir : null;
  // "Schedule for later" — a task with a future show_date is hidden
  // from the normal view; this toggle flips to showing ONLY those
  // scheduled-future tasks instead of everything else.
  const [showScheduledOnly, setShowScheduledOnly] = useState(false);
  const [overdueOnly, setOverdueOnly] = useState(false);
  // viewMode prop overrides the internal toggle when set externally
  const effectiveShowScheduled = viewMode === "scheduled" || showScheduledOnly;
  const effectiveShowAll = viewMode === "all";

  function makeToggler<T>(setFn: React.Dispatch<React.SetStateAction<Set<T>>>, storageKey: string) {
    return (value: T) => {
      setFn((prev) => {
        const next = new Set(prev);
        if (next.has(value)) next.delete(value);
        else next.add(value);
        window.localStorage.setItem(storageKey, JSON.stringify([...next]));
        return next;
      });
    };
  }
  const toggleProjectFilter = makeToggler(setProjectFilter, "daily-tasks-project-filter");
  const toggleClientFilter = makeToggler(setClientFilter, "daily-tasks-client-filter");
  const togglePriorityFilter = makeToggler(setPriorityFilter, "daily-tasks-priority-filter");
  const toggleAssigneeFilter = makeToggler(setAssigneeFilter, "daily-tasks-assignee-filter");
  const toggleStageFilter = makeToggler(setStageFilter, "daily-tasks-stage-filter");

  function changeDatePreset(next: DatePreset) {
    setDatePreset(next);
    window.localStorage.setItem("daily-tasks-date-filter", next);
  }

  function clearFilters() {
    setProjectFilter(new Set());
    setClientFilter(new Set());
    setPriorityFilter(new Set());
    setAssigneeFilter(new Set());
    setStageFilter(new Set());
    setDatePreset("all");
    setOverdueOnly(false);
    ["project", "client", "priority", "assignee", "stage"].forEach((k) =>
      window.localStorage.setItem(`daily-tasks-${k}-filter`, "[]"),
    );
    window.localStorage.setItem("daily-tasks-date-filter", "all");
  }

  const activeFilterCount =
    projectFilter.size + clientFilter.size + priorityFilter.size + assigneeFilter.size + stageFilter.size +
    (datePreset !== "all" ? 1 : 0);

  const load = useCallback(() => {
    if (!accountId) return;
    const supabase = createClient();
    Promise.all([
      supabase.from("pipelines").select("*").eq("account_id", accountId).eq("name", "Daily Tasks").maybeSingle(),
      fetchAccountMembers(accountId),
      fetch("/api/clients").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/projects").then((r) => (r.ok ? r.json() : null)),
      // Every project's own board tasks too — "show everything" means
      // everything, not just this page's separate ad-hoc pipeline.
      // Embeds the task's own stage (a DIFFERENT pipeline per project,
      // not the Daily Tasks one in `stages` below) so its column badge
      // still renders correctly.
      supabase
        .from("project_tasks")
        .select("*, project:projects(id,name), stage:pipeline_stages(name,color)")
        .eq("account_id", accountId),
    ])
      .then(async ([pipelineRes, membersRows, clientsData, projectsData, projectTasksRes]) => {
        let pipelineRow = pipelineRes.data as Pipeline | null;

        // Auto-create the Daily Tasks pipeline via server API if missing for this account
        if (!pipelineRow) {
          await fetch("/api/daily-tasks/setup", { method: "POST" }).catch((e) =>
            console.error("[unified-tasks] setup failed:", e)
          );
          // Re-fetch the pipeline now that it's been created
          const { data: newPipelineRow } = await supabase
            .from("pipelines")
            .select("*")
            .eq("account_id", accountId)
            .eq("name", "Daily Tasks")
            .maybeSingle();
          pipelineRow = newPipelineRow as Pipeline | null;
        }

        setPipeline(pipelineRow);
        setMembers(membersRows);
        if (clientsData) setClients(clientsData.clients ?? []);
        const allProjectTasks = (projectTasksRes.data ?? []) as ProjectTask[];
        if (projectsData) setProjects((projectsData.projects ?? []) as Project[]);
        setProjectTasks(allProjectTasks);

        if (pipelineRow) {
          const [stagesRes, tasksRes] = await Promise.all([
            supabase.from("pipeline_stages").select("*").eq("pipeline_id", pipelineRow.id).order("position", { ascending: true }),
            supabase
              .from("daily_tasks")
              .select("*, client:clients(id,name), project:projects(id,name)")
              .eq("account_id", accountId)
              .order("target_date", { ascending: true, nullsFirst: false }),
          ]);
          const loadedStages = stagesRes.data ?? [];
          // If stages are empty (pipeline exists but stages weren't seeded), fix via server API
          if (loadedStages.length === 0) {
            await fetch("/api/daily-tasks/setup", { method: "POST" }).catch(() => null);
            const { data: reloadedStages } = await supabase
              .from("pipeline_stages")
              .select("*")
              .eq("pipeline_id", pipelineRow.id)
              .order("position", { ascending: true });
            setStages(reloadedStages ?? []);
          } else {
            setStages(loadedStages);
          }
          setTasks((tasksRes.data ?? []) as DailyTask[]);
        }
      })
      .catch((err) => console.error("[unified-tasks] load failed:", err))
      .finally(() => setLoading(false));
  }, [accountId]);

  useEffect(() => {
    load();
  }, [load]);

  // Auto-clean expired hide entries on mount
  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10);
    setHiddenRows((prev) => {
      const cleaned = Object.fromEntries(Object.entries(prev).filter(([, d]) => d > today));
      window.localStorage.setItem("daily-tasks-hidden-rows", JSON.stringify(cleaned));
      return cleaned;
    });
  }, []);

  async function hideUntil(id: string, date: string) {
    setHiddenRows((prev) => {
      const next = { ...prev, [id]: date };
      window.localStorage.setItem("daily-tasks-hidden-rows", JSON.stringify(next));
      return next;
    });
    setHideMenuId(null);
    // Also update show_date in DB so the Scheduled tab (which filters by show_date) sees it
    const supabase = createClient();
    await supabase.from("daily_tasks").update({ show_date: date }).eq("id", id);
    setTasks(prev => prev.map(t => t.id === id ? { ...t, show_date: date } : t));
  }

  function openNewTask() {
    setEditingTask(null);
    setTaskFormOpen(true);
  }

  function openEditTask(task: DailyTask) {
    setEditingTask(task);
    setTaskFormOpen(true);
  }

  const projectClientById = useMemo(() => new Map(projects.map((p) => [p.id, p.client_id])), [projects]);

  // Client IDs of the currently-selected projects. Lets the project filter
  // also match daily tasks that are linked to the same client (they appear
  // in the "Client / Project" column under that client name, so filtering
  // by project should include them too).
  // Projects that have tasks matching the current assignee filter.
  // When no assignee filter, only projects with any task are shown (no empty projects).
  const projectsForDropdown = useMemo(() => {
    const matchingProjectIds = new Set<string>();
    for (const t of projectTasks) {
      if (!t.project_id) continue;
      if (assigneeFilter.size === 0) {
        matchingProjectIds.add(t.project_id);
      } else {
        const ids: string[] = t.assignee_user_ids?.length
          ? t.assignee_user_ids
          : t.assignee_user_id ? [t.assignee_user_id] : [];
        if (ids.some((id: string) => assigneeFilter.has(id))) {
          matchingProjectIds.add(t.project_id);
        }
      }
    }
    // Also include projects from daily_tasks when assignee filter is active
    for (const t of tasks) {
      if (!t.project_id) continue;
      if (assigneeFilter.size === 0) {
        matchingProjectIds.add(t.project_id);
      } else {
        const tAny = t as unknown as Record<string, unknown>;
        const ids: string[] = (tAny.assignee_user_ids as string[] | null) ?? [];
        const uid = tAny.assignee_user_id as string | null;
        const allIds = ids.length ? ids : uid ? [uid] : [];
        if (allIds.some((id: string) => assigneeFilter.has(id))) {
          matchingProjectIds.add(t.project_id);
        }
      }
    }
    return projects.filter((p) => matchingProjectIds.has(p.id));
  }, [projects, projectTasks, tasks, assigneeFilter]);

  const selectedProjectClientIds = useMemo(() => {
    if (projectFilter.size === 0) return new Set<string>();
    const ids = new Set<string>();
    for (const pid of projectFilter) {
      const cid = projectClientById.get(pid);
      if (cid) ids.add(cid);
    }
    return ids;
  }, [projectFilter, projectClientById]);

  const unifiedRows: UnifiedRow[] = useMemo(() => {
    const dailyRows: UnifiedRow[] = tasks.map((t) => ({
      kind: "daily",
      id: t.id,
      title: t.title,
      stageId: t.stage_id,
      stageName: null,
      stageColor: null,
      clientId: t.client_id,
      projectId: t.project_id,
      priority: t.priority,
      assigneeUserIds: t.assignee_user_ids?.length ? t.assignee_user_ids : t.assignee_user_id ? [t.assignee_user_id] : [],
      dateValue: t.target_date,
      showDateValue: t.show_date,
      daily: t,
    }));
    // A Daily Task with a project selected mirrors itself into a
    // project_tasks row (see daily-task-form.tsx's syncLinkedProjectTask
    // and 064_daily_task_project_link.sql) so it shows up on that
    // project's own board — but that means the SAME task now has a
    // row in both `tasks` and `projectTasks` here. Without excluding
    // the mirror, it rendered as two separate table rows for one
    // task (reported: created once, showed twice; deleting either
    // row deleted both underneath, which looked like data loss).
    // The daily_tasks row is the one this table lets you edit
    // in-place (DailyTaskForm), so that's the row that stays; its
    // project_tasks mirror is dropped from THIS list — it still
    // exists and still shows on the project's own board, just not
    // duplicated here.
    const linkedProjectTaskIds = new Set(
      tasks.map((t) => t.linked_project_task_id).filter((id): id is string => !!id),
    );
    const projectRows: UnifiedRow[] = projectTasks
      .filter((t) => !linkedProjectTaskIds.has(t.id))
      .map((t) => ({
        kind: "project",
        id: t.id,
        title: t.title,
        stageId: t.stage_id,
        stageName: t.stage?.name ?? null,
        stageColor: t.stage?.color ?? null,
        clientId: projectClientById.get(t.project_id) ?? null,
        projectId: t.project_id,
        priority: t.priority,
        assigneeUserIds: t.assignee_user_ids?.length ? t.assignee_user_ids : t.assignee_user_id ? [t.assignee_user_id] : [],
        dateValue: t.due_date,
        showDateValue: t.show_date,
        project_task: t,
      }));
    return [...dailyRows, ...projectRows];
  }, [tasks, projectTasks, projectClientById]);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!pipeline) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2 text-center">
        <p className="text-sm text-muted-foreground">
          Daily Tasks board not found — it should be auto-created by migration 049. Contact your admin.
        </p>
      </div>
    );
  }

  const scheduledCount = unifiedRows.filter((t) => t.showDateValue && t.showDateValue > todayStr).length;

  const filteredTasks = unifiedRows
    .filter((t) => {
      const isFutureScheduled = !!t.showDateValue && t.showDateValue > todayStr;
      if (effectiveShowScheduled) {
        if (!isFutureScheduled) return false;
      } else if (!effectiveShowAll) {
        // "current" mode: hide tasks scheduled for the future
        if (isFutureScheduled) return false;
        // also hide project tasks with no date context at all (no due_date, no show_date)
        if (t.kind === "project" && !t.dateValue && !t.showDateValue) return false;
      }
      // Apply all user filters in every view mode
      if (projectFilter.size > 0) {
        const matchesProject = !!t.projectId && projectFilter.has(t.projectId);
        const matchesClient = !!t.clientId && selectedProjectClientIds.has(t.clientId);
        if (!matchesProject && !matchesClient) return false;
      }
      if (clientFilter.size > 0 && (!t.clientId || !clientFilter.has(t.clientId))) return false;
      if (priorityFilter.size > 0 && !priorityFilter.has(t.priority)) return false;
      if (assigneeFilter.size > 0 && !t.assigneeUserIds.some((id) => assigneeFilter.has(id))) return false;
      if (stageFilter.size > 0 && !stageFilter.has(t.stageId)) return false;
      if (!matchesDatePreset(t.dateValue, datePreset)) return false;
      if (overdueOnly && !matchesDatePreset(t.dateValue, "overdue")) return false;
      return true;
    })
    .sort((a, b) => {
      const dir = sortDir === "asc" ? 1 : -1;
      if (sortKey === "title") {
        return dir * a.title.localeCompare(b.title);
      }
      if (sortKey === "stage") {
        const aName = (a.kind === "daily" ? stages.find((s) => s.id === a.stageId)?.name : a.stageName) ?? "";
        const bName = (b.kind === "daily" ? stages.find((s) => s.id === b.stageId)?.name : b.stageName) ?? "";
        return dir * aName.localeCompare(bName);
      }
      if (sortKey === "priority") {
        const order: Record<string, number> = { urgent: 0, high: 1, medium: 2, normal: 2, low: 3 };
        return dir * ((order[a.priority ?? ""] ?? 4) - (order[b.priority ?? ""] ?? 4));
      }
      if (sortKey === "client") {
        const aClient = clients.find((c) => c.id === a.clientId);
        const aProject = projects.find((p) => p.id === a.projectId);
        const aName = aClient?.name || aProject?.name || "";
        const bClient = clients.find((c) => c.id === b.clientId);
        const bProject = projects.find((p) => p.id === b.projectId);
        const bName = bClient?.name || bProject?.name || "";
        return dir * aName.localeCompare(bName);
      }
      if (sortKey === "assignee") {
        const aName = members.find((m) => a.assigneeUserIds.includes(m.user_id))?.full_name ?? "";
        const bName = members.find((m) => b.assigneeUserIds.includes(m.user_id))?.full_name ?? "";
        return dir * aName.localeCompare(bName);
      }
      if (sortKey === "date") {
        if (!a.dateValue && !b.dateValue) return 0;
        if (!a.dateValue) return 1;
        if (!b.dateValue) return -1;
        return dir * a.dateValue.localeCompare(b.dateValue);
      }
      // default: sort by date ascending, nulls last
      if (!a.dateValue && !b.dateValue) return 0;
      if (!a.dateValue) return 1;
      if (!b.dateValue) return -1;
      return a.dateValue.localeCompare(b.dateValue);
    });

  function toggleSort(col: typeof sortKey) {
    if (sortKey === col) {
      if (sortDir === "asc") setSortDir("desc");
      else setSortKey(null);
    } else {
      setSortKey(col);
      setSortDir("asc");
    }
  }
  function toggleDateSort() { toggleSort("date"); }
  function toggleStageSort() { toggleSort("stage"); }

  function quickSetAssignees(ids: string[]) {
    const next = new Set(ids);
    setAssigneeFilter(next);
    window.localStorage.setItem("daily-tasks-assignee-filter", JSON.stringify([...next]));
  }
  function quickSetPriority(p: string) {
    const next = p === "all" ? new Set<TaskPriority>() : new Set([p as TaskPriority]);
    setPriorityFilter(next);
    window.localStorage.setItem("daily-tasks-priority-filter", JSON.stringify([...next]));
  }
  function quickSetProject(id: string) {
    const next = id === "all" ? new Set<string>() : new Set([id]);
    setProjectFilter(next);
    window.localStorage.setItem("daily-tasks-project-filter", JSON.stringify([...next]));
  }

  async function handleDeleteNow(task: UnifiedRow) {
    setDoneActionLoading(true);
    const supabase = createClient();
    // Delete both sides of the daily ↔ project_task mirror so neither
    // row reappears after the other is removed.
    if (task.kind === "daily") {
      const linkId = task.daily?.linked_project_task_id;
      if (linkId) await supabase.from("project_tasks").delete().eq("id", linkId);
      await supabase.from("daily_tasks").delete().eq("id", task.id);
    } else {
      // project_tasks row — also wipe any daily_task that points at it
      await supabase.from("daily_tasks").delete().eq("linked_project_task_id", task.id);
      await supabase.from("project_tasks").delete().eq("id", task.id);
    }
    setDoneActionLoading(false);
    toast.success("Task deleted");
    load();
  }

  async function handleAutoDelete(task: UnifiedRow) {
    setDoneActionLoading(true);
    const supabase = createClient();
    // Mark both sides done so the 24-hr cleanup job removes them both.
    const doneAt = new Date().toISOString();
    if (task.kind === "daily") {
      const linkId = task.daily?.linked_project_task_id;
      if (linkId) await supabase.from("project_tasks").update({ done_at: doneAt }).eq("id", linkId);
      await supabase.from("daily_tasks").update({ done_at: doneAt }).eq("id", task.id);
    } else {
      await supabase.from("daily_tasks").update({ done_at: doneAt }).eq("linked_project_task_id", task.id);
      await supabase.from("project_tasks").update({ done_at: doneAt }).eq("id", task.id);
    }
    setDoneActionLoading(false);
    toast.success("Task will be auto-deleted in 24 hours");
    load();
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {/* Quick filters — shortcuts ahead of the full Filters drawer,
            same row (same pattern on the Kanban page). Write into the
            same Sets the drawer's chips use. */}
        <div className="w-44">
          <MultiUserSelect members={members} value={[...assigneeFilter]} onChange={quickSetAssignees} placeholder="People: All" />
        </div>
        <Select value={priorityFilter.size === 1 ? [...priorityFilter][0] : "all"} onValueChange={(v) => v && quickSetPriority(v)}>
          <SelectTrigger size="sm">
            <SelectValue className="truncate">
              {(v: string) => (v === "all" ? "Priority: All" : `Priority: ${v.charAt(0).toUpperCase()}${v.slice(1)}`)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectItem value="all">Priority: All</SelectItem>
            {(["low", "normal", "high", "urgent"] as TaskPriority[]).map((p) => (
              <SelectItem key={p} value={p} className="capitalize">{p}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {projectsForDropdown.length > 0 && (
          <Select value={projectFilter.size === 1 ? [...projectFilter][0] : "all"} onValueChange={(v) => v && quickSetProject(v)}>
            <SelectTrigger size="sm">
              <SelectValue className="truncate">
                {(v: string) => (v === "all" ? "Project: All" : projects.find((p) => p.id === v)?.name ?? "Project")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectItem value="all">Project: All</SelectItem>
              {[...projectsForDropdown].sort((a, b) => {
                const order: Record<string, number> = { active: 0, inactive: 1, hold_by_client: 2, in_discussion: 3, archived: 4, completed: 5 };
                return (order[a.status] ?? 6) - (order[b.status] ?? 6);
              }).map((p) => (
                <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button
          variant="outline"
          onClick={() => setOverdueOnly((v) => !v)}
          className={overdueOnly ? "border-red-500/50 bg-red-500/10 text-red-400" : ""}
        >
          Overdue
        </Button>

        <Button variant="outline" onClick={() => setFiltersOpen(true)} className="relative">
          <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" />
          Filters
          {activeFilterCount > 0 && (
            <span className="ml-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
              {activeFilterCount}
            </span>
          )}
        </Button>
        {canCreateTask && (
          <Button onClick={openNewTask}>
            <Plus className="mr-1.5 h-4 w-4" />
            New task
          </Button>
        )}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {filteredTasks.length} of {unifiedRows.length} task{unifiedRows.length === 1 ? "" : "s"}
        {activeFilterCount > 0 ? " — filtered" : ""}
      </p>

      {/* Filters — a slide-in panel from the left (icon-triggered,
          not a permanent side column) so the table gets the full
          page width. */}
      <button
        type="button"
        aria-label="Close filters"
        onClick={() => setFiltersOpen(false)}
        className={`fixed inset-0 z-40 bg-background/70 backdrop-blur-sm transition-opacity ${
          filtersOpen ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      <aside
        className={`fixed inset-y-0 right-0 z-50 flex w-full max-w-xs flex-col overflow-y-auto border-l border-border bg-card p-4 shadow-xl transition-transform duration-200 sm:max-w-sm ${
          filtersOpen ? "translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-foreground">Filters</p>
          <div className="flex items-center gap-3">
            {activeFilterCount > 0 && (
              <button type="button" onClick={clearFilters} className="text-xs text-primary hover:underline">
                Clear
              </button>
            )}
            <button type="button" onClick={() => setFiltersOpen(false)} aria-label="Close filters" className="text-muted-foreground hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <FilterGroup label="Date">
          {DATE_PRESETS.map((d) => (
            <FilterChip key={d.id} active={datePreset === d.id} onClick={() => changeDatePreset(d.id)}>
              {d.label}
            </FilterChip>
          ))}
        </FilterGroup>

        {stages.length > 0 && (
          <FilterGroup label="Stage">
            {stages.map((s) => (
              <FilterChip key={s.id} active={stageFilter.has(s.id)} onClick={() => toggleStageFilter(s.id)}>
                {s.name}
              </FilterChip>
            ))}
          </FilterGroup>
        )}

        <FilterGroup label="Priority">
          {(["low", "normal", "high", "urgent"] as TaskPriority[]).map((p) => (
            <FilterChip key={p} active={priorityFilter.has(p)} onClick={() => togglePriorityFilter(p)} capitalize>
              {p}
            </FilterChip>
          ))}
        </FilterGroup>

        {projects.length > 0 && (
          <FilterGroup label="Project">
            {[...projects].sort((a, b) => {
              const order: Record<string, number> = { active: 0, inactive: 1, hold_by_client: 2, in_discussion: 3, archived: 4, completed: 5 };
              return (order[a.status] ?? 6) - (order[b.status] ?? 6);
            }).map((p) => (
              <FilterChip key={p.id} active={projectFilter.has(p.id)} onClick={() => toggleProjectFilter(p.id)}>
                {p.name}
              </FilterChip>
            ))}
          </FilterGroup>
        )}

        {clients.length > 0 && (
          <FilterGroup label="Client">
            {clients.map((c) => (
              <FilterChip key={c.id} active={clientFilter.has(c.id)} onClick={() => toggleClientFilter(c.id)}>
                {c.name}
              </FilterChip>
            ))}
          </FilterGroup>
        )}

        {members.length > 0 && (
          <FilterGroup label="Assigned to">
            {members.map((m) => (
              <FilterChip key={m.user_id} active={assigneeFilter.has(m.user_id)} onClick={() => toggleAssigneeFilter(m.user_id)}>
                {m.full_name}
              </FilterChip>
            ))}
          </FilterGroup>
        )}
      </aside>


      <div className="mt-4">
        {filteredTasks.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border py-16 text-center">
            <p className="text-sm text-muted-foreground">No tasks match this filter.</p>
          </div>
        ) : (
          <div className="overflow-x-auto overflow-y-visible rounded-lg border border-border">
            <table className="w-full min-w-[540px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-2 py-2 font-medium w-8">
                    <input type="checkbox"
                      checked={filteredTasks.filter((t) => !hiddenRows[t.id] || hiddenRows[t.id] <= todayStr).length > 0 && filteredTasks.filter((t) => !hiddenRows[t.id] || hiddenRows[t.id] <= todayStr).every((t) => selectedIds.has(t.id))}
                      onChange={(e) => {
                        const visible = filteredTasks.filter((t) => !hiddenRows[t.id] || hiddenRows[t.id] <= todayStr);
                        setSelectedIds(e.target.checked ? new Set(visible.map((t) => t.id)) : new Set());
                      }}
                      className="rounded border-[#2a3045] accent-blue-500 cursor-pointer"
                    />
                  </th>
                  <th className="px-3 py-2 font-medium">
                    <button type="button" onClick={() => toggleSort("title")} className="flex items-center gap-1 hover:text-foreground">
                      Task
                      {sortKey === "title" && sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : sortKey === "title" && sortDir === "desc" ? <ArrowDown className="h-3 w-3" /> : <ArrowUpDown className="h-3 w-3" />}
                    </button>
                  </th>
                  <th className="px-3 py-2 font-medium">
                    <button type="button" onClick={() => toggleSort("stage")} className="flex items-center gap-1 hover:text-foreground">
                      Stage
                      {sortKey === "stage" && sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : sortKey === "stage" && sortDir === "desc" ? <ArrowDown className="h-3 w-3" /> : <ArrowUpDown className="h-3 w-3" />}
                    </button>
                  </th>
                  <th className="px-3 py-2 font-medium">
                    <button type="button" onClick={() => toggleSort("client")} className="flex items-center gap-1 hover:text-foreground">
                      Client / Project
                      {sortKey === "client" && sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : sortKey === "client" && sortDir === "desc" ? <ArrowDown className="h-3 w-3" /> : <ArrowUpDown className="h-3 w-3" />}
                    </button>
                  </th>
                  <th className="px-3 py-2 font-medium">
                    <button type="button" onClick={() => toggleSort("priority")} className="flex items-center gap-1 hover:text-foreground">
                      Priority
                      {sortKey === "priority" && sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : sortKey === "priority" && sortDir === "desc" ? <ArrowDown className="h-3 w-3" /> : <ArrowUpDown className="h-3 w-3" />}
                    </button>
                  </th>
                  <th className="px-3 py-2 font-medium">
                    <button type="button" onClick={() => toggleSort("assignee")} className="flex items-center gap-1 hover:text-foreground">
                      Assignee
                      {sortKey === "assignee" && sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : sortKey === "assignee" && sortDir === "desc" ? <ArrowDown className="h-3 w-3" /> : <ArrowUpDown className="h-3 w-3" />}
                    </button>
                  </th>
                  <th className="px-3 py-2 font-medium">
                    <button type="button" onClick={() => toggleSort("date")} className="flex items-center gap-1 hover:text-foreground">
                      Target date
                      {sortKey === "date" && sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : sortKey === "date" && sortDir === "desc" ? <ArrowDown className="h-3 w-3" /> : <ArrowUpDown className="h-3 w-3" />}
                    </button>
                  </th>
                  <th className="px-3 py-2 font-medium">Show date</th>
                  <th className="px-3 py-2 font-medium w-0" />
                </tr>
              </thead>
              <tbody>
                {filteredTasks.filter((t) => !hiddenRows[t.id] || hiddenRows[t.id] <= todayStr).map((task) => {
                  const stage =
                    task.kind === "daily"
                      ? stages.find((s) => s.id === task.stageId)
                      : task.stageName
                        ? { name: task.stageName, color: task.stageColor ?? "#94a3b8" }
                        : undefined;
                  const client = clients.find((c) => c.id === task.clientId);
                  const project = projects.find((p) => p.id === task.projectId);
                  const isDone = stage?.name?.toLowerCase() === "done";
                  const isOverdue = !isDone && !!task.dateValue && task.dateValue < todayStr;
                  return (
                    <tr
                      key={`${task.kind}-${task.id}`}
                      onClick={() => {
                        task.kind === "daily" ? openEditTask(task.daily!) : setEditingProjectTask(task.project_task!);
                      }}
                      className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/50"
                    >
                      <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-1.5">
                          <input type="checkbox"
                            checked={selectedIds.has(task.id)}
                            onChange={(e) => {
                              setSelectedIds((prev) => {
                                const n = new Set(prev);
                                e.target.checked ? n.add(task.id) : n.delete(task.id);
                                return n;
                              });
                            }}
                            className="rounded border-[#2a3045] accent-blue-500 cursor-pointer"
                          />
                          <div className="relative">
                            <button type="button" title="Hide row"
                              ref={(el) => { eyeBtnRef.current.set(task.id, el); }}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (hideMenuId === task.id) { setHideMenuId(null); setHideMenuPos(null); }
                                else { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setHideMenuPos({ top: r.bottom + 4, left: r.left }); setHideMenuId(task.id); }
                              }}
                              className="text-muted-foreground/40 hover:text-muted-foreground transition-colors">
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2 text-foreground">
                        <span className={isDone ? "line-through text-muted-foreground" : isOverdue ? "text-red-400" : ""}>{task.title}</span>
                      </td>
                      <td className="px-3 py-2">
                        {stage && (
                          <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                            style={{ backgroundColor: `${stage.color}22`, color: stage.color }}
                          >
                            {stage.name}
                          </span>
                        )}
                      </td>
                      <td className={`px-3 py-2 ${isOverdue ? "text-red-400" : "text-muted-foreground"}`}>
                        {client?.name || project?.name || "—"}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${PRIORITY_STYLE[task.priority]}`}>
                          {task.priority}
                        </span>
                      </td>
                      <td className={`px-3 py-2 ${isOverdue ? "text-red-400" : "text-muted-foreground"}`}>
                        {task.assigneeUserIds.length > 0
                          ? task.assigneeUserIds.map((id) => members.find((m) => m.user_id === id)?.full_name).filter(Boolean).join(", ")
                          : "Unassigned"}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {task.dateValue ? new Date(task.dateValue + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }).replace(/^(\d+)/, (m) => { const s = ["th","st","nd","rd"]; const v = +m % 100; return m + (s[(v-20)%10] || s[v] || s[0]); }) : "—"}
                      </td>
                      <td className="px-3 py-2 text-blue-500 font-medium text-xs">
                        {task.showDateValue
                          ? new Date(task.showDateValue + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
                          : "—"}
                      </td>
                      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-1">
                          <button type="button" title="Share via WhatsApp"
                            onClick={(e) => { e.stopPropagation(); const base = typeof window !== "undefined" ? window.location.origin : ""; const text = `Hi, please check this task in BuildMyWeb CRM:\n*${task.title}*\nLogin at: ${base}/daily-tasks`; window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank"); }}
                            className="flex items-center gap-1 rounded-md border border-[#2a3045] bg-[#1a1f2e] px-2 py-1 text-[10px] font-medium text-slate-400 hover:border-green-500/50 hover:text-green-400 transition-colors">
                            <Share2 className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title={task.kind === "daily" ? "Move to project task" : "Move to daily task"}
                            onClick={(e) => { e.stopPropagation(); setMoveTaskRow(task); setMoveProjectSearch(""); }}
                            className="flex items-center gap-1 rounded-md border border-[#2a3045] bg-[#1a1f2e] px-2 py-1 text-[10px] font-medium text-slate-400 hover:border-blue-500/50 hover:text-blue-400 transition-colors"
                          >
                            <ChevronRight className="h-3 w-3" />
                          </button>
                          {isDone && (
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setDoneModalTask(task); }}
                              className="flex items-center gap-1 rounded-md border border-[#2a3045] bg-[#1a1f2e] px-2 py-1 text-[10px] font-medium text-slate-400 hover:border-red-500/50 hover:text-red-400 transition-colors"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {Object.values(hiddenRows).filter(d => d > todayStr).length > 0 && (
                  <tr>
                    <td colSpan={10} className="px-3 py-2">
                      <button type="button" onClick={() => { setHiddenRows({}); window.localStorage.removeItem("daily-tasks-hidden-rows"); }}
                        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors">
                        <EyeOff className="h-3 w-3" /> {Object.values(hiddenRows).filter(d => d > todayStr).length} hidden — click to show all
                      </button>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bulk action bar */}
      {selectedIds.size > 0 && (
        <div className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-xl border border-[#2a3045] bg-[#1a1f2e] px-4 py-3 shadow-2xl">
          <CheckSquare className="h-4 w-4 text-blue-400 shrink-0" />
          <span className="text-sm font-medium text-white">{selectedIds.size} selected</span>
          <div className="w-px h-5 bg-[#2a3045]" />
          <button
            type="button"
            onClick={async () => {
              if (!window.confirm(`Delete ${selectedIds.size} selected task(s)? This cannot be undone.`)) return;
              setBulkDeleting(true);
              let ok = 0, fail = 0;
              const supabase = createClient();
              const selected = filteredTasks.filter((t) => selectedIds.has(t.id));
              await Promise.all(selected.map(async (task) => {
                try {
                  if (task.kind === "daily") {
                    const linkId = task.daily?.linked_project_task_id;
                    if (linkId) await supabase.from("project_tasks").delete().eq("id", linkId);
                    const { error } = await supabase.from("daily_tasks").delete().eq("id", task.id);
                    if (error) throw error;
                  } else {
                    await supabase.from("daily_tasks").delete().eq("linked_project_task_id", task.id);
                    const { error } = await supabase.from("project_tasks").delete().eq("id", task.id);
                    if (error) throw error;
                  }
                  ok++;
                } catch { fail++; }
              }));
              setBulkDeleting(false);
              setSelectedIds(new Set());
              if (ok > 0) toast.success(`${ok} task${ok !== 1 ? "s" : ""} deleted.`);
              if (fail > 0) toast.error(`${fail} task${fail !== 1 ? "s" : ""} could not be deleted.`);
              load();
            }}
            disabled={bulkDeleting}
            className="flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/20 transition-colors disabled:opacity-50"
          >
            {bulkDeleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />} Delete
          </button>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="text-slate-500 hover:text-white transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Move Task modal */}
      {moveTaskRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <p className="font-semibold text-foreground mb-1">Move Task</p>
            <p className="text-xs text-muted-foreground mb-4 line-clamp-1">&ldquo;{moveTaskRow.title}&rdquo;</p>

            {/* Destination type selector */}
            {!moveTarget && (
              <div className="flex flex-col gap-2 mb-2">
                {moveTaskRow.kind !== "project" && (
                  <button type="button" onClick={() => setMoveTarget("project")}
                    className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm font-medium text-foreground hover:bg-muted transition-colors text-left">
                    <Layers className="h-4 w-4 text-blue-400 shrink-0" /> Move to Project Task
                  </button>
                )}
                <button type="button" onClick={async () => {
                  setMoveTarget("product");
                  if (products.length === 0) {
                    const res = await fetch("/api/products");
                    if (res.ok) { const d = await res.json(); setProducts(d.products ?? []); }
                  }
                }}
                  className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm font-medium text-foreground hover:bg-muted transition-colors text-left">
                  <Plus className="h-4 w-4 text-purple-400 shrink-0" /> Move to Product Task
                </button>
                {moveTaskRow.kind !== "daily" && (
                  <button type="button" disabled={moveLoading} onClick={async () => {
                    setMoveLoading(true);
                    const supabase = createClient();
                    try {
                      const pt = moveTaskRow.project_task!;
                      const { error } = await supabase.from("daily_tasks").insert({
                        account_id: pt.account_id,
                        created_by: pt.assignee_user_id ?? user!.id,
                        title: pt.title,
                        stage_id: stages[0]?.id ?? "",
                        project_id: pt.project_id,
                        assignee_user_id: pt.assignee_user_id,
                        assignee_user_ids: pt.assignee_user_ids ?? [],
                        priority: pt.priority,
                        target_date: pt.due_date,
                      });
                      if (error) { toast.error("Could not move task."); return; }
                      toast.success("Moved to daily tasks.");
                      setMoveTaskRow(null); setMoveTarget(null);
                      load();
                    } finally { setMoveLoading(false); }
                  }}
                    className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm font-medium text-foreground hover:bg-muted transition-colors text-left disabled:opacity-50">
                    <CalendarCheck className="h-4 w-4 text-green-400 shrink-0" />
                    {moveLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Move to Daily Task"}
                  </button>
                )}
              </div>
            )}

            {/* Move to Project */}
            {moveTarget === "project" && (
              <>
                <button type="button" onClick={() => setMoveTarget(null)} className="mb-3 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                  <ChevronRight className="h-3 w-3 rotate-180" /> Back
                </button>
                <input autoFocus placeholder="Search project…" value={moveProjectSearch}
                  onChange={(e) => setMoveProjectSearch(e.target.value)}
                  className="w-full rounded-md border border-border bg-muted px-3 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none mb-2" />
                <div className="max-h-48 overflow-y-auto flex flex-col gap-1">
                  {projects.filter((p) => p.name.toLowerCase().includes(moveProjectSearch.toLowerCase())).map((p) => (
                    <button key={p.id} type="button" disabled={moveLoading}
                      onClick={async () => {
                        setMoveLoading(true);
                        const supabase = createClient();
                        try {
                          const { error } = await supabase.from("daily_tasks").update({ project_id: p.id }).eq("id", moveTaskRow.id);
                          if (error) { toast.error("Could not move task."); return; }
                          toast.success(`Moved to project: ${p.name}`);
                          setMoveTaskRow(null); setMoveTarget(null);
                          load();
                        } finally { setMoveLoading(false); }
                      }}
                      className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-foreground hover:bg-muted transition-colors text-left disabled:opacity-50">
                      {p.name}
                    </button>
                  ))}
                </div>
              </>
            )}

            {/* Move to Product */}
            {moveTarget === "product" && (
              <>
                <button type="button" onClick={() => setMoveTarget(null)} className="mb-3 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                  <ChevronRight className="h-3 w-3 rotate-180" /> Back
                </button>
                <input autoFocus placeholder="Search product…" value={moveProductSearch}
                  onChange={(e) => setMoveProductSearch(e.target.value)}
                  className="w-full rounded-md border border-border bg-muted px-3 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none mb-2" />
                <div className="max-h-48 overflow-y-auto flex flex-col gap-1">
                  {products.filter((p) => p.project_name.toLowerCase().includes(moveProductSearch.toLowerCase())).map((p) => (
                    <button key={p.id} type="button" disabled={moveLoading}
                      onClick={async () => {
                        setMoveLoading(true);
                        try {
                          const task = moveTaskRow.kind === "daily" ? moveTaskRow.daily! : moveTaskRow.project_task!;
                          const res = await fetch("/api/product-tasks", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              title: task.title,
                              priority: task.priority,
                              due_date: moveTaskRow.dateValue,
                              product_id: p.id,
                              assignee_user_id: moveTaskRow.assigneeUserIds[0] ?? null,
                              assignee_user_ids: moveTaskRow.assigneeUserIds,
                            }),
                          });
                          if (!res.ok) { toast.error("Could not create product task."); return; }
                          // Delete the source task
                          const supabase = createClient();
                          if (moveTaskRow.kind === "daily") {
                            await supabase.from("daily_tasks").delete().eq("id", moveTaskRow.id);
                          } else {
                            await supabase.from("daily_tasks").delete().eq("linked_project_task_id", moveTaskRow.id);
                            await supabase.from("project_tasks").delete().eq("id", moveTaskRow.id);
                          }
                          toast.success(`Moved to product: ${p.project_name}`);
                          setMoveTaskRow(null); setMoveTarget(null);
                          load();
                        } finally { setMoveLoading(false); }
                      }}
                      className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-foreground hover:bg-muted transition-colors text-left disabled:opacity-50">
                      {p.project_name}
                    </button>
                  ))}
                  {products.length === 0 && <p className="text-sm text-muted-foreground px-2 py-3">No products found.</p>}
                </div>
              </>
            )}

            <button type="button" onClick={() => { setMoveTaskRow(null); setMoveTarget(null); }}
              className="mt-2 w-full rounded-lg px-4 py-2 text-sm text-muted-foreground hover:text-foreground transition-colors">
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Done-task action modal */}
      {doneModalTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="mb-1 flex items-center gap-2">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-green-500/20">
                <CalendarCheck className="h-5 w-5 text-green-400" />
              </div>
              <div>
                <p className="font-semibold text-foreground">Task Completed</p>
                <p className="text-xs text-muted-foreground">Choose how to remove this task</p>
              </div>
            </div>
            <p className="mt-3 mb-5 text-sm text-muted-foreground line-clamp-2">
              &ldquo;{doneModalTask.title}&rdquo;
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={doneActionLoading}
                onClick={async () => {
                  await handleAutoDelete(doneModalTask);
                  setDoneModalTask(null);
                }}
                className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm font-medium text-amber-400 hover:bg-amber-500/20 transition-colors disabled:opacity-50"
              >
                <CalendarCheck className="h-4 w-4 shrink-0" />
                <div className="text-left">
                  <p className="font-medium">Auto delete after 24hr</p>
                  <p className="text-[11px] text-amber-400/70">Task will be removed automatically in 24 hours</p>
                </div>
              </button>
              <button
                type="button"
                disabled={doneActionLoading}
                onClick={async () => {
                  await handleDeleteNow(doneModalTask);
                  setDoneModalTask(null);
                }}
                className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm font-medium text-red-400 hover:bg-red-500/20 transition-colors disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4 shrink-0" />
                <div className="text-left">
                  <p className="font-medium">Delete manually now</p>
                  <p className="text-[11px] text-red-400/70">Permanently remove this task immediately</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setDoneModalTask(null)}
                className="mt-1 rounded-lg px-4 py-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {accountId && user && (
        <DailyTaskForm
          open={taskFormOpen}
          onOpenChange={setTaskFormOpen}
          accountId={accountId}
          currentUserId={user.id}
          isAdmin={canManageMembers}
          stages={stages}
          members={members}
          projects={projects}
          task={editingTask}
          defaultStageId={null}
          onSaved={load}
          onDeleted={load}
        />
      )}

      <UnifiedTaskQuickEdit
        task={editingProjectTask}
        members={members}
        onClose={() => setEditingProjectTask(null)}
        onSaved={load}
      />

      {typeof document !== "undefined" && hideMenuId && hideMenuPos && createPortal(
        <div
          ref={hideMenuRef}
          style={{ position: "fixed", top: hideMenuPos.top, left: hideMenuPos.left, zIndex: 9999 }}
          className="w-48 rounded-md border border-[#2a3045] bg-[#0f1117] shadow-lg py-1"
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" className="w-full px-3 py-1.5 text-left text-xs text-slate-300 hover:bg-[#1a1f2e]"
            onClick={() => { const d = new Date(); d.setDate(d.getDate() + 1); hideUntil(hideMenuId, d.toISOString().split("T")[0]); setHideMenuId(null); setHideMenuPos(null); }}>
            Hide until tomorrow
          </button>
          <label className="flex flex-col px-3 py-1.5 text-xs text-slate-300 hover:bg-[#1a1f2e] cursor-pointer gap-1">
            Hide until date
            <input type="date" className="bg-[#1a1f2e] border border-[#2a3045] rounded px-1 py-0.5 text-xs text-slate-200"
              min={new Date().toISOString().split("T")[0]}
              onChange={(e) => { if (e.target.value) { hideUntil(hideMenuId, e.target.value); setHideMenuId(null); setHideMenuPos(null); } }} />
          </label>
        </div>,
        document.body
      )}
    </div>
  );
}

export const STATUS_ORDER: string[] = ["active", "inactive", "hold_by_client", "in_discussion", "archived", "completed"];
const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  inactive: "Inactive",
  hold_by_client: "Hold by Client",
  in_discussion: "In Discussion",
  archived: "Archived",
  completed: "Completed",
};
const STATUS_COLORS: Record<string, string> = {
  active: "border-green-500/30 bg-green-500/10 text-green-400",
  inactive: "border-amber-500/30 bg-amber-500/10 text-amber-400",
  hold_by_client: "border-orange-500/30 bg-orange-500/10 text-orange-400",
  in_discussion: "border-cyan-500/30 bg-cyan-500/10 text-cyan-400",
  archived: "border-border bg-muted text-muted-foreground",
  completed: "border-teal-500/30 bg-teal-500/10 text-teal-400",
};

export function ProjectsPanel({ projects, taskCounts, onStatusChange }: { projects: import("@/types").Project[]; taskCounts?: Record<string, { current: number; scheduled: number }>; onStatusChange: (projectId: string, newStatus: string) => Promise<void> }) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [updating, setUpdating] = useState<Set<string>>(new Set());
  const grouped = useMemo(() => {
    const map: Record<string, import("@/types").Project[]> = {};
    for (const s of STATUS_ORDER) map[s] = [];
    for (const p of projects) {
      const key = STATUS_ORDER.includes(p.status) ? p.status : "active";
      map[key].push(p);
    }
    return map;
  }, [projects]);

  async function handleDrop(newStatus: string) {
    if (!dragId || dragId === newStatus) return;
    setUpdating((prev) => new Set(prev).add(dragId));
    await onStatusChange(dragId, newStatus);
    setUpdating((prev) => { const n = new Set(prev); n.delete(dragId); return n; });
    setDragId(null);
    setDropTarget(null);
  }

  return (
    <div className="my-3 rounded-lg border border-border bg-card overflow-hidden">
      <div className="px-3 py-2 border-b border-border flex items-center gap-2">
        <Layers className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm font-medium text-foreground">Projects by Status</span>
        <span className="ml-auto text-xs text-muted-foreground">{projects.length} total</span>
      </div>
      <div className="flex flex-col divide-y divide-border">
        {STATUS_ORDER.map((status) => (
          <div
            key={status}
            onDragOver={(e) => { e.preventDefault(); setDropTarget(status); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget(null); }}
            onDrop={(e) => { e.preventDefault(); handleDrop(status); setDropTarget(null); }}
            className={`px-2 py-1.5 min-h-[36px] transition-colors ${dropTarget === status ? "bg-primary/10" : ""}`}
          >
            <div className="flex items-center gap-1.5 mb-1">
              <span className={`text-[9px] font-semibold uppercase tracking-wider rounded-full border px-1.5 py-0.5 shrink-0 ${STATUS_COLORS[status] ?? ""}`}>
                {STATUS_LABELS[status]}
              </span>
              {grouped[status].length > 0 && (
                <span className="text-[10px] text-muted-foreground">{grouped[status].length}</span>
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              {grouped[status].map((p) => (
                <div
                  key={p.id}
                  draggable
                  onDragStart={() => setDragId(p.id)}
                  onDragEnd={() => { setDragId(null); setDropTarget(null); }}
                  className={`cursor-grab rounded px-1.5 py-0.5 text-[10px] border border-border bg-muted/50 text-foreground hover:bg-muted transition-opacity max-w-full flex items-center gap-1 ${updating.has(p.id) ? "opacity-40" : ""} ${dragId === p.id ? "opacity-60" : ""}`}
                  title={p.name}
                  style={{ maxWidth: "calc(100% - 4px)" }}
                >
                  <span className="truncate">{p.name}</span>
                  {taskCounts?.[p.id] && (taskCounts[p.id].current + taskCounts[p.id].scheduled) > 0 && (
                    <span className="shrink-0 text-muted-foreground whitespace-nowrap">
                      {taskCounts[p.id].current + taskCounts[p.id].scheduled}
                      {taskCounts[p.id].scheduled > 0 && ` (${taskCounts[p.id].current}+${taskCounts[p.id].scheduled})`}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mt-3">
      <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  children,
  capitalize = false,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  capitalize?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${capitalize ? "capitalize" : ""} ${
        active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}
