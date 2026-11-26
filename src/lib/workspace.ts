export type Note = {
  id: string;
  title: string;
  content: string;
  category: string;
  color: string;
  updatedAt: string;
  createdAt?: string;
  coverImage?: string;
  tags?: string[];
  favorite: boolean;
  pinned: boolean;
  archived: boolean;
  trashed?: boolean;
  notebookId?: string;
};

export type Task = {
  id: string;
  title: string;
  dueDate: string;
  priority: "Low" | "Medium" | "High" | "Urgent";
  completed: boolean;
};
export type CalendarEvent = {
  id: string;
  title: string;
  description: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  location: string;
  category: string;
  color: string;
  priority: Task["priority"];
  recurrence: "none" | "daily" | "weekly" | "monthly" | "yearly";
  reminderMinutes: number;
  noteId?: string;
  createdAt: string;
  updatedAt: string;
};

export function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function calendarEventOccursOn(event: CalendarEvent, day: Date) {
  const start = new Date(event.startAt);
  if (Number.isNaN(start.getTime())) return false;
  const target = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const original = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  if (target < original) return false;
  switch (event.recurrence) {
    case "daily": return true;
    case "weekly": return (Date.UTC(target.getFullYear(), target.getMonth(), target.getDate()) - Date.UTC(original.getFullYear(), original.getMonth(), original.getDate())) / 86_400_000 % 7 === 0;
    case "monthly": return target.getDate() === original.getDate();
    case "yearly": return target.getDate() === original.getDate() && target.getMonth() === original.getMonth();
    default: return localDateKey(target) === localDateKey(original);
  }
}

export function formatUpdated(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Just now";
  const minutes = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1_440) return `${Math.floor(minutes / 60)} hr ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
