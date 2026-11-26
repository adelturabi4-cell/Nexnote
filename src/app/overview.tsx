"use client";

import { ArrowRight, ArrowUpRight, BookOpen, CalendarDays, Check, FileText, ListTodo, Pin, Plus, Star, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { calendarEventOccursOn, formatUpdated, localDateKey, type CalendarEvent, type Note, type Task } from "@/lib/workspace";
import "./overview.css";

type OverviewProps = {
  notes: Note[];
  tasks: Task[];
  events: CalendarEvent[];
  loaded: boolean;
  onNewNote: () => void;
  onOpenNote: (note: Note) => void;
  onBrowseNotes: () => void;
  onBrowseTasks: () => void;
  onBrowseCalendar: () => void;
  onOpenEvent: (event: CalendarEvent) => void;
  onToggleFavorite: (note: Note) => void;
  onNewTask: (title: string) => Promise<boolean>;
  onToggleTask: (task: Task) => Promise<void>;
  onDeleteTask: (task: Task) => Promise<void>;
};

type ScheduleEntry = { date: Date; day: string } & (
  | { task: Task; event?: never }
  | { task?: never; event: CalendarEvent }
);

const dueDateFormat = /^\d{4}-\d{2}-\d{2}$/;
const taskPriority = { Urgent: 0, High: 1, Medium: 2, Low: 3 };
const pageRuling = Array.from({ length: 9 }, (_, index) => index);
const bindingStitches = Array.from({ length: 12 }, (_, index) => index);
const deskCorners = ["back-left", "back-right", "front-left", "front-right"] as const;

function compareOpenTasks(first: Task, second: Task) {
  const firstDue = dueDateFormat.test(first.dueDate) ? first.dueDate : "9999-12-31";
  const secondDue = dueDateFormat.test(second.dueDate) ? second.dueDate : "9999-12-31";
  return firstDue.localeCompare(secondDue) || taskPriority[first.priority] - taskPriority[second.priority];
}

function eventEndsAfter(event: CalendarEvent, day: Date, now: Date) {
  const start = new Date(event.startAt);
  const end = new Date(event.endAt);
  const occurrence = new Date(day);
  occurrence.setHours(start.getHours(), start.getMinutes(), start.getSeconds(), start.getMilliseconds());
  const duration = Math.max(0, end.valueOf() - start.valueOf() || 0);
  return occurrence.valueOf() + duration > now.valueOf();
}

function collectSchedule(now: Date, tasks: Task[], events: CalendarEvent[]): ScheduleEntry[] {
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + index);
    const day = localDateKey(date);
    const dayEvents = events
      .filter((event) => calendarEventOccursOn(event, date) && (index > 0 || event.allDay || eventEndsAfter(event, date, now)))
      .sort((first, second) => Number(second.allDay) - Number(first.allDay) || first.startAt.slice(11, 16).localeCompare(second.startAt.slice(11, 16)));

    return [
      ...dayEvents.map((event) => ({ date, day, event })),
      ...tasks.filter((task) => task.dueDate === day).map((task) => ({ date, day, task })),
    ];
  }).flat();
}

function DeskNotebook() {
  return (
    <figure className="overview-notebook" aria-hidden="true">
      <div className="overview-notebook-art">
        <span className="desk-floor-shadow" />
        <span className="desk-model">
          {deskCorners.map((corner) => (
            <span key={corner} className={`desk-foot desk-foot-${corner}`}><i /><i /><i /></span>
          ))}
          <span className="desk-base-front" />
          <span className="desk-base-right" />
          <span className="desk-base-left" />
          <span className="desk-base-top">
            <i className="desk-base-groove" />
            {deskCorners.map((corner) => <i key={corner} className={`desk-fastener desk-fastener-${corner}`} />)}
          </span>
          <span className="desk-pad-edge" />
          <span className="desk-pad" />
          <span className="desk-book-shadow" />
          <span className="desk-book-back" />
          <span className="desk-book-spine" />
          <span className="desk-book-ribbon" />
          <span className="desk-paper-edge desk-paper-right" />
          <span className="desk-paper-edge desk-paper-bottom" />
          <span className="desk-paper-top">
            <i className="desk-paper-margin" />
            <i className="desk-paper-heading" />
            <span className="desk-paper-rules">{pageRuling.map((line) => <i key={line} />)}</span>
          </span>
          <span className="desk-book-hinge">
            <span className="desk-book-cover">
              <i className="desk-cover-inset" />
              <span className="desk-book-emblem"><BookOpen size={35} strokeWidth={1.35} /></span>
              <i className="desk-cover-foil" />
              <span className="desk-cover-stitches">{bindingStitches.map((stitch) => <i key={stitch} />)}</span>
            </span>
            <span className="desk-cover-lining"><i /></span>
            <span className="desk-cover-edge" />
          </span>
          <span className="desk-pen-shadow" />
          <span className="desk-pen"><i className="desk-pen-clip" /><i className="desk-pen-cap" /><i className="desk-pen-ring" /><i className="desk-pen-tip" /><i className="desk-pen-nib" /></span>
        </span>
      </div>
    </figure>
  );
}

export function WorkspaceOverview({
  notes, tasks, events, loaded, onNewNote, onOpenNote, onBrowseNotes, onBrowseTasks,
  onBrowseCalendar, onOpenEvent, onToggleFavorite, onNewTask, onToggleTask, onDeleteTask,
}: OverviewProps) {
  const [now, setNow] = useState(() => new Date());
  const [taskTitle, setTaskTitle] = useState("");
  const [savingTask, setSavingTask] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const todayKey = localDateKey(now);
  const recentNotes = [...notes].sort((first, second) => second.updatedAt.localeCompare(first.updatedAt)).slice(0, 5);
  const latestNote = recentNotes[0];
  const pinnedCount = notes.filter((note) => note.pinned).length;
  const openTasks = tasks.filter((task) => !task.completed).sort(compareOpenTasks);
  const completedCount = tasks.length - openTasks.length;
  const schedule = collectSchedule(now, openTasks, events);

  const addQuickTask = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!loaded || savingTask || !taskTitle.trim()) return;
    setSavingTask(true);
    try {
      if (await onNewTask(taskTitle)) setTaskTitle("");
    } finally {
      setSavingTask(false);
    }
  };

  return (
    <section className="workspace-overview" aria-labelledby="overview-title">
      <header className="overview-hero">
        <div className="overview-hero-copy">
          <time className="overview-date" dateTime={todayKey}><CalendarDays size={15} aria-hidden="true" />{now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</time>
          <h1 id="overview-title">Workspace overview</h1>
          <div className="overview-hero-actions">
            <button type="button" className="button button-primary" onClick={onNewNote}><Plus size={17} /> New note</button>
            {latestNote && <button type="button" className="button button-secondary" onClick={() => onOpenNote(latestNote)}>Open latest note <ArrowUpRight size={16} /></button>}
          </div>
        </div>
        <DeskNotebook />
      </header>

      <section className="overview-stats" aria-label="Workspace summary" aria-busy={!loaded}>
        <article className="overview-metric">
          <span className="overview-metric-icon overview-icon-notes"><FileText size={19} /></span>
          <div><p>Active notes</p><strong>{loaded ? notes.length : "—"}</strong><small>{pinnedCount} pinned</small></div>
        </article>
        <article className="overview-metric">
          <span className="overview-metric-icon overview-icon-tasks"><ListTodo size={19} /></span>
          <div><p>Open tasks</p><strong>{loaded ? openTasks.length : "—"}</strong><small>{completedCount} completed</small></div>
          {tasks.length > 0 && <progress value={completedCount} max={tasks.length} aria-label="Tasks completed" />}
        </article>
        <article className="overview-metric">
          <span className="overview-metric-icon overview-icon-calendar"><CalendarDays size={19} /></span>
          <div><p>Scheduled items</p><strong>{loaded ? schedule.length : "—"}</strong><small>Next 7 days</small></div>
        </article>
      </section>

      <div className="overview-panels">
        <section className="overview-panel overview-notes" aria-labelledby="overview-notes-title">
          <div className="overview-panel-heading"><h2 id="overview-notes-title">Recent notes</h2><button type="button" className="overview-link" onClick={onBrowseNotes}>All notes <ArrowRight size={15} /></button></div>
          {recentNotes.length ? (
            <ul className="overview-list">
              {recentNotes.map((note) => (
                <li key={note.id} className="overview-note-row">
                  <button type="button" className="overview-list-button" onClick={() => onOpenNote(note)}>
                    <span className="overview-row-icon"><FileText size={17} /></span>
                    <span className="overview-row-copy"><strong dir="auto">{note.title || "Untitled note"}</strong><span>{note.category}</span></span>
                    {note.pinned && <Pin size={14} className="overview-note-mark" aria-label="Pinned" />}
                    <time dateTime={note.updatedAt}>{formatUpdated(note.updatedAt)}</time>
                  </button>
                  <button type="button" className="overview-row-action overview-favorite" onClick={() => onToggleFavorite(note)} aria-label={`Favorite ${note.title || "untitled note"}`} aria-pressed={note.favorite} title={note.favorite ? "Remove from favorites" : "Add to favorites"}><Star size={16} fill={note.favorite ? "currentColor" : "none"} /></button>
                </li>
              ))}
            </ul>
          ) : <p className="overview-empty">{loaded ? "No notes yet." : "Loading notes…"}</p>}
        </section>

        <section className="overview-panel overview-tasks" aria-labelledby="overview-tasks-title">
          <div className="overview-panel-heading"><h2 id="overview-tasks-title">To do</h2><button type="button" className="overview-link" onClick={onBrowseTasks}>All tasks <ArrowRight size={15} /></button></div>
          <form className="overview-task-form" onSubmit={(event) => void addQuickTask(event)}>
            <input value={taskTitle} aria-label="New task" placeholder="Add a task" onChange={(event) => setTaskTitle(event.target.value)} readOnly={savingTask} maxLength={240} />
            <button type="submit" className="icon-button" aria-label={savingTask ? "Saving task" : "Add task"} disabled={!loaded || savingTask || !taskTitle.trim()}><Plus size={18} /></button>
          </form>
          {openTasks.length ? (
            <ul className="overview-list">
              {openTasks.slice(0, 5).map((task) => (
                <li className="overview-task-row" key={task.id}>
                  <button type="button" className="overview-complete-task" onClick={() => void onToggleTask(task)} aria-label={`Complete task ${task.title}`} title="Complete task"><span aria-hidden="true"><Check size={13} /></span></button>
                  <span className="overview-task-title" dir="auto">{task.title}</span>
                  {dueDateFormat.test(task.dueDate) && <time dateTime={task.dueDate} className={task.dueDate < todayKey ? "overview-overdue" : undefined}>{task.dueDate < todayKey ? "Overdue" : task.dueDate === todayKey ? "Today" : new Date(`${task.dueDate}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</time>}
                  <button type="button" className="overview-row-action overview-delete-task" onClick={() => void onDeleteTask(task)} aria-label={`Delete task ${task.title}`} title="Delete task"><Trash2 size={15} /></button>
                </li>
              ))}
            </ul>
          ) : <p className="overview-empty">{loaded ? "No open tasks." : "Loading tasks…"}</p>}
        </section>

        <section className="overview-panel overview-schedule" aria-labelledby="overview-schedule-title">
          <div className="overview-panel-heading"><div><h2 id="overview-schedule-title">Upcoming</h2><p>Calendar events and task deadlines</p></div><button type="button" className="overview-link" onClick={onBrowseCalendar}>Calendar <ArrowRight size={15} /></button></div>
          {schedule.length ? (
            <ul className="overview-list">
              {schedule.slice(0, 6).map((entry) => {
                const Icon = entry.event ? CalendarDays : ListTodo;
                const title = (entry.event ?? entry.task).title;
                const detail = entry.event ? entry.event.allDay ? "All day" : new Date(entry.event.startAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "Task due";

                return (
                  <li key={`${entry.event ? "event" : "task"}-${(entry.event ?? entry.task).id}-${entry.day}`}>
                    <button type="button" className="overview-list-button" onClick={() => entry.event ? onOpenEvent(entry.event) : onBrowseTasks()}>
                      <span className="overview-row-icon"><Icon size={17} /></span>
                      <span className="overview-row-copy"><strong dir="auto">{title}</strong><span>{detail}</span></span>
                      <time dateTime={entry.day}>{entry.day === todayKey ? "Today" : entry.date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</time>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : <p className="overview-empty">{loaded ? "Nothing scheduled in the next 7 days." : "Loading schedule…"}</p>}
        </section>
      </div>
    </section>
  );
}
