"use client";

import {
  Archive,
  ArrowLeft,
  BarChart3,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  ImagePlus,
  LayoutDashboard,
  Link,
  ListTodo,
  ListChecks,
  ListOrdered,
  LogIn,
  LogOut,
  Menu,
  Maximize2,
  Minimize2,
  Moon,
  MoreHorizontal,
  Palette,
  Pencil,
  Pin,
  Plus,
  Search,
  Redo2,
  Send,
  SlidersHorizontal,
  Sparkles,
  Star,
  Table2,
  Trash2,
  Upload,
  Undo2,
  X,
} from "lucide-react";
import {
  onAuthStateChanged,
  signOut,
  type User,
} from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { auth, db, isFirebaseConfigured } from "@/lib/firebase";
import { clearGuestWorkspace, useGuestWorkspace } from "@/lib/guest-workspace";
import { calendarEventOccursOn, formatUpdated, localDateKey, type CalendarEvent, type Note, type Task } from "@/lib/workspace";
import { WorkspaceOverview } from "../overview";
import { defaultTheme, useTheme } from "../theme-provider";
import { QuickAddDialog, type QuickAddKind, type QuickAddValues } from "./quick-add-dialog";

type Notebook = { id: string; name: string; parentId?: string; color?: string };
type NoteTemplate = { id: string; name: string; title: string; content: string; category: string };
type BackgroundSettings = {
  image: string;
  preset: string;
  blur: number;
  brightness: number;
  opacity: number;
  borderOpacity: number;
};
type AiAction =
  | { type: "create_note"; title: string; content: string; category: string }
  | {
      type: "update_note";
      noteId: string;
      title?: string;
      content?: string;
      category?: string;
      favorite?: boolean;
      pinned?: boolean;
      archived?: boolean;
    }
  | { type: "create_tasks"; tasks: Array<{ title: string; dueDate: string; priority: Task["priority"] }> }
  | { type: "propose_table"; title: string; headers: string[]; rows: string[][] }
  | { type: "propose_calendar"; events: Array<{
      title: string;
      description: string;
      startAt: string;
      endAt: string;
      allDay: boolean;
      location: string;
      category: string;
      priority: Task["priority"];
    }> };

type AiProposal =
  | { type: "table"; title: string; markdown: string; request: string }
  | { type: "calendar"; events: Array<{
      title: string;
      description: string;
      startAt: string;
      endAt: string;
      allDay: boolean;
      location: string;
      category: string;
      priority: Task["priority"];
    }>; request: string };

type AiMessage = { role: "user" | "assistant"; text: string };

type AiUsage = {
  day: { requests: number; inputTokens: number; outputTokens: number };
  month: { requests: number; inputTokens: number; outputTokens: number };
  limits: { dailyLimit: number; monthlyLimit: number; minuteLimit: number };
  defaults: { dailyLimit: number; monthlyLimit: number };
  providerAvailable: boolean;
};

type AdminAiUsage = {
  month: string;
  totals: { users: number; requests: number; inputTokens: number; outputTokens: number };
  defaults: { dailyLimit: number; monthlyLimit: number; minuteLimit: number };
  users: Array<{
    uid: string;
    email: string;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    dailyLimit: number;
    monthlyLimit: number;
  }>;
  providerAvailable: boolean;
};

const categories = ["Personal", "Work", "Study", "Ideas"];
const calendarCategories = ["University", "Lectures", "Exams", "Assignments", "Work", "Meetings", "Personal", "Projects"];
const emptyCalendarEvent = (): Omit<CalendarEvent, "id" | "createdAt" | "updatedAt"> => ({
  title: "",
  description: "",
  startAt: new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16),
  endAt: new Date(Date.now() - new Date().getTimezoneOffset() * 60_000 + 60 * 60_000).toISOString().slice(0, 16),
  allDay: false,
  location: "",
  category: "Personal",
  color: "#8c78ff",
  priority: "Medium",
  recurrence: "none",
  reminderMinutes: 0,
});
const tableTemplates = [
  { id: "study-schedule", name: "Study schedule", headers: ["Subject", "Topic", "Date", "Time", "Status"] },
  { id: "assignment-tracker", name: "Assignment tracker", headers: ["Assignment", "Course", "Due date", "Priority", "Status"] },
  { id: "exam-schedule", name: "Exam schedule", headers: ["Subject", "Exam date", "Time", "Location", "Notes"] },
  { id: "task-list", name: "Task list", headers: ["Task", "Owner", "Due date", "Priority", "Status"] },
  { id: "meeting-notes", name: "Meeting notes", headers: ["Topic", "Discussion", "Decision", "Owner", "Due date"] },
  { id: "budget", name: "Budget", headers: ["Item", "Category", "Planned", "Actual", "Difference"] },
  { id: "project-tracking", name: "Project tracking", headers: ["Milestone", "Owner", "Start", "Due", "Status"] },
  { id: "comparison", name: "Comparison", headers: ["Feature", "Option A", "Option B", "Notes"] },
];
function normalizeAllDayRange(startAt: string, endAt: string) {
  const startDate = startAt.slice(0, 10);
  let endDate = endAt.slice(0, 10);
  if (endDate <= startDate) {
    const nextDay = new Date(`${startDate}T00:00:00`);
    nextDay.setDate(nextDay.getDate() + 1);
    endDate = localDateKey(nextDay);
  }
  return { startAt: `${startDate}T00:00`, endAt: `${endDate}T00:00` };
}
const builtInTemplates: NoteTemplate[] = [
  { id: "meeting", name: "Meeting Notes", title: "Meeting notes", content: "## Attendees\n\n## Agenda\n\n## Discussion\n\n## Decisions\n\n## Action items\n- [ ] ", category: "Work" },
  { id: "journal", name: "Daily Journal", title: "Daily journal", content: "## Today\n\n## Highlights\n\n## What I learned\n\n## Tomorrow\n", category: "Personal" },
  { id: "study", name: "Study Notes", title: "Study notes", content: "## Topic\n\n## Key concepts\n\n## Notes\n\n## Questions\n\n## Review\n", category: "Study" },
  { id: "project", name: "Project Planning", title: "Project plan", content: "## Goal\n\n## Scope\n\n## Milestones\n1. \n\n## Risks\n\n## Next steps\n- [ ] ", category: "Work" },
  { id: "goals", name: "Personal Goals", title: "My goals", content: "## Goal\n\nWhy it matters:\n\n## Milestones\n- [ ] \n\n## Next review\n", category: "Personal" },
  { id: "weekly", name: "Weekly Planner", title: "Weekly plan", content: "## Priorities\n- [ ] \n\n## Monday\n\n## Tuesday\n\n## Wednesday\n\n## Thursday\n\n## Friday\n\n## Weekend\n", category: "Personal" },
  { id: "research", name: "Research Notes", title: "Research notes", content: "## Research question\n\n## Sources\n\n## Findings\n\n## Evidence\n\n## Conclusions\n", category: "Study" },
  { id: "lecture", name: "Lecture Notes", title: "Lecture notes", content: "## Course and date\n\n## Main ideas\n\n## Details\n\n## Questions\n\n## Follow-up\n", category: "Study" },
];
const defaultNotebooks: Notebook[] = [
  { id: "university", name: "University" },
  { id: "projects", name: "Projects" },
  { id: "ideas", name: "Ideas" },
  { id: "personal", name: "Personal" },
];
const noteColors = ["#f6e5e9", "#f9eef0", "#f1dce2", "#fff4f5"];
const themePresets = [
  { name: "Forest", color: defaultTheme.primary },
  { name: "Lavender", color: "#5e4c91" },
  { name: "Burgundy", color: "#70283f" },
  { name: "Ocean", color: "#2873be" },
  { name: "Midnight", color: "#4348a9" },
  { name: "Amber", color: "#9a5c1e" },
];

const defaultBackgroundSettings: BackgroundSettings = {
  image: "",
  preset: "solid",
  blur: 0,
  brightness: 70,
  opacity: 82,
  borderOpacity: 20,
};
const backgroundPresets: Record<string, string> = {
  midnight: "radial-gradient(ellipse at 18% 12%, var(--journal-bookcloth), var(--journal-night) 48%, var(--journal-shadow))",
  aurora: "linear-gradient(130deg, var(--journal-shadow), var(--journal-bookcloth) 36%, var(--journal-night) 68%, var(--journal-shadow))",
  nebula: "radial-gradient(ellipse at 80% 10%, var(--theme-color), var(--journal-night) 52%, var(--journal-shadow))",
  slate: "linear-gradient(135deg, var(--journal-night), var(--journal-binding) 52%, var(--journal-night))",
};

function readSavedBackgroundSettings(): BackgroundSettings {
  if (typeof window === "undefined") return defaultBackgroundSettings;
  try {
    const saved = localStorage.getItem("nexnote:background");
    if (!saved) return defaultBackgroundSettings;
    const value: unknown = JSON.parse(saved);
    if (typeof value !== "object" || value === null) return defaultBackgroundSettings;
    const candidate = value as Partial<BackgroundSettings>;
    if (
      typeof candidate.image !== "string" ||
      typeof candidate.preset !== "string" ||
      typeof candidate.blur !== "number" ||
      typeof candidate.brightness !== "number" ||
      typeof candidate.opacity !== "number" ||
      typeof candidate.borderOpacity !== "number"
    ) return defaultBackgroundSettings;
    return {
      image: candidate.image,
      preset: candidate.preset,
      blur: Math.max(0, Math.min(20, candidate.blur)),
      brightness: Math.max(30, Math.min(130, candidate.brightness)),
      opacity: Math.max(35, Math.min(98, candidate.opacity)),
      borderOpacity: Math.max(5, Math.min(55, candidate.borderOpacity)),
    };
  } catch {
    return defaultBackgroundSettings;
  }
}
const emptyNote: Omit<Note, "id" | "updatedAt"> = {
  title: "",
  content: "",
  category: "Personal",
  color: noteColors[0],
  tags: [],
  favorite: false,
  pinned: false,
  archived: false,
};

function makeId() {
  return crypto.randomUUID();
}

function localStorageKey(uid: string | null, kind: "notes" | "tasks" | "templates" | "calendarEvents") {
  return `notely:${uid ?? "local"}:${kind}`;
}

function storeLocalNote(note: Note) {
  const key = localStorageKey(null, "notes");
  const stored = localStorage.getItem(key);
  const existing = stored ? JSON.parse(stored) as Note[] : [];
  const next = existing.some((item) => item.id === note.id)
    ? existing.map((item) => item.id === note.id ? note : item)
    : [note, ...existing];
  localStorage.setItem(key, JSON.stringify(next));
}

async function writeNote(owner: string | null, note: Note) {
  if (owner && db) await setDoc(doc(db, "users", owner, "notes", note.id), note);
  else storeLocalNote(note);
}

function renderInlineMarkdown(text: string): ReactNode[] {
  return text.split(/(!\[[^\]]*\]\(https?:\/\/[^)\s]+\)|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\{color:#[\da-fA-F]{6}\}[^{}]*\{\/color\}|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|`[^`]+`|==[^=]+==|_[^_]+_)/g).map((part, index) => {
    const image = /^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)$/.exec(part);
    if (image) return <img key={index} className="note-preview-image" src={image[2]} alt={image[1] || "Note image"} loading="lazy" referrerPolicy="no-referrer" />;
    const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(part);
    if (link) return <a key={index} href={link[2]} target="_blank" rel="noopener noreferrer">{link[1]}</a>;
    const color = /^\{color:(#[\da-fA-F]{6})\}([^{}]*)\{\/color\}$/.exec(part);
    if (color) return <span key={index} style={{ color: color[1] }}>{color[2]}</span>;
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("__") && part.endsWith("__")) return <u key={index}>{part.slice(2, -2)}</u>;
    if (part.startsWith("~~") && part.endsWith("~~")) return <del key={index}>{part.slice(2, -2)}</del>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={index}>{part.slice(1, -1)}</code>;
    if (part.startsWith("==") && part.endsWith("==")) return <mark key={index}>{part.slice(2, -2)}</mark>;
    if (part.startsWith("_") && part.endsWith("_")) return <em key={index}>{part.slice(1, -1)}</em>;
    return part;
  });
}

function splitMarkdownTableRow(line: string) {
  const cells: string[] = [];
  let cell = "";
  let escaped = false;
  for (const character of line.trim()) {
    if (escaped) {
      cell += character;
      escaped = false;
    } else if (character === "\\") {
      escaped = true;
    } else if (character === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += character;
    }
  }
  if (escaped) cell += "\\";
  cells.push(cell.trim());
  if (line.trim().startsWith("|")) cells.shift();
  if (line.trim().endsWith("|") && !line.trim().endsWith("\\|")) cells.pop();
  return cells;
}

function isMarkdownTableSeparator(line: string) {
  const cells = splitMarkdownTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

type NoteTableStyle = "modern" | "striped" | "bordered" | "minimal";

function insertStyledTable(style: NoteTableStyle, templateId?: string, rowCount = 2, columnCount = 3) {
  const template = tableTemplates.find((item) => item.id === templateId);
  const headers = template?.headers.slice(0, columnCount) ?? [];
  while (headers.length < columnCount) headers.push(`Column ${headers.length + 1}`);
  const table = [
    `<!-- table-style: ${style} -->`,
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...Array.from({ length: rowCount }, () => `| ${headers.map(() => "").join(" | ")} |`),
  ].join("\n");
  return `\n${table}\n`;
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function renderInlineEditorHtml(text: string) {
  const escaped = escapeHtml(text);
  return escaped
    .replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, '<img class="note-preview-image" src="$2" alt="$1" />')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\{color:(#[\da-fA-F]{6})\}([^{}]*)\{\/color\}/g, '<span style="color:$1">$2</span>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<u>$1</u>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/==([^=]+)==/g, "<mark>$1</mark>")
    .replace(/_([^_]+)_/g, "<em>$1</em>");
}

function markdownToEditorHtml(markdown: string) {
  if (!markdown.trim()) return "";
  const lines = markdown.split(/\r?\n/);
  const blocks: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line) {
      index += 1;
      continue;
    }
    if (line === "<!-- nexnote-calendar -->") {
      blocks.push('<div class="note-calendar-embed" contenteditable="false" role="button" tabindex="0"><strong>Calendar block</strong><span>Open your interactive calendar to manage linked events.</span></div>');
      index += 1;
      continue;
    }
    const tableStyleMatch = /^<!-- table-style: (modern|striped|bordered|minimal) -->$/.exec(line);
    const tableWidthsMatch = /^<!-- table-widths: ([\d,]+) -->$/.exec(lines[index + 1]?.trim() ?? "");
    const tableHeaderOffset = tableWidthsMatch ? 2 : 1;
    if (tableStyleMatch && index + tableHeaderOffset + 1 < lines.length && isMarkdownTableSeparator(lines[index + tableHeaderOffset + 1])) {
      const style = tableStyleMatch[1] as NoteTableStyle;
      const widths = tableWidthsMatch?.[1].split(",").map((width) => width ? Math.min(600, Math.max(80, Number(width))) : 0) ?? [];
      const headers = splitMarkdownTableRow(lines[index + tableHeaderOffset]);
      index += tableHeaderOffset + 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].includes("|")) rows.push(splitMarkdownTableRow(lines[index++]));
      blocks.push(`<div class="note-table-wrap note-table-${style}" data-table-style="${style}"><table>${widths.length ? `<colgroup>${headers.map((_, columnIndex) => `<col${widths[columnIndex] ? ` style="width:${widths[columnIndex]}px"` : ""}>`).join("")}</colgroup>` : ""}<thead><tr>${headers.map((cell, cellIndex) => `<th${widths[cellIndex] ? ` style="width:${widths[cellIndex]}px"` : ""}>${renderInlineEditorHtml(cell)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${headers.map((_, cellIndex) => `<td${widths[cellIndex] ? ` style="width:${widths[cellIndex]}px"` : ""}>${renderInlineEditorHtml(row[cellIndex] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^```/.test(line)) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !/^```/.test(lines[index].trim())) code.push(lines[index++]);
      if (index < lines.length) index += 1;
      blocks.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) {
      blocks.push("<hr>");
      index += 1;
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      const tag = `h${heading[1].length + 1}`;
      blocks.push(`<${tag}>${renderInlineEditorHtml(heading[2])}</${tag}>`);
      index += 1;
      continue;
    }
    if (line.includes("|") && index + 1 < lines.length && isMarkdownTableSeparator(lines[index + 1])) {
      const headers = splitMarkdownTableRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].includes("|")) rows.push(splitMarkdownTableRow(lines[index++]));
      blocks.push(`<div class="note-table-wrap note-table-modern" data-table-style="modern"><table><thead><tr>${headers.map((cell) => `<th>${renderInlineEditorHtml(cell)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${headers.map((_, cellIndex) => `<td>${renderInlineEditorHtml(row[cellIndex] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^>\s?/.test(lines[index].trim())) quote.push(renderInlineEditorHtml(lines[index++].trim().replace(/^>\s?/, "")));
      blocks.push(`<blockquote>${quote.map((item) => `<p>${item}</p>`).join("")}</blockquote>`);
      continue;
    }
    const listMatch = /^([-*]|\d+\.)\s+/.exec(line);
    if (listMatch) {
      const ordered = /^\d/.test(listMatch[1]);
      const tag = ordered ? "ol" : "ul";
      const items: string[] = [];
      while (index < lines.length) {
        const item = /^([-*]|\d+\.)\s+(.+)$/.exec(lines[index].trim());
        if (!item || /^\d/.test(item[1]) !== ordered) break;
        const task = /^\[([ xX])\]\s+(.+)$/.exec(item[2]);
        items.push(`<li>${task ? `<input type="checkbox" ${task[1].toLowerCase() === "x" ? "checked" : ""} contenteditable="false"> ` : ""}${renderInlineEditorHtml(task?.[2] ?? item[2])}</li>`);
        index += 1;
      }
      blocks.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }
    const paragraph = [line];
    index += 1;
    while (index < lines.length && lines[index].trim() && !/^(#{1,3})\s|^```|^>\s?|^([-*]|\d+\.)\s+|(?:-{3,}|\*{3,}|_{3,})$/.test(lines[index].trim())) paragraph.push(lines[index++].trim());
    blocks.push(`<p>${paragraph.map(renderInlineEditorHtml).join("<br>")}</p>`);
  }
  return blocks.join("") || "<p><br></p>";
}

function editorHtmlToMarkdown(root: HTMLElement) {
  const serializeInline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (!(node instanceof HTMLElement)) return "";
    if (node.dataset.editorUi === "true") return "";
    const content = Array.from(node.childNodes).map(serializeInline).join("");
    switch (node.tagName) {
      case "STRONG":
      case "B": return `**${content}**`;
      case "EM":
      case "I": return `_${content}_`;
      case "U": return `__${content}__`;
      case "DEL":
      case "S": return `~~${content}~~`;
      case "CODE": return `\`${content}\``;
      case "MARK": return `==${content}==`;
      case "BR": return "\n";
      case "A": {
        const href = node.getAttribute("href") ?? "";
        return /^https?:\/\//i.test(href) ? `[${content}](${href})` : content;
      }
      case "IMG": {
        const src = node.getAttribute("src") ?? "";
        return /^https?:\/\//i.test(src) ? `![${node.getAttribute("alt") ?? "Image"}](${src})` : "";
      }
      case "SPAN": {
        const color = node.style.color || node.getAttribute("color") || "";
        const hexMatch = /^#[\da-f]{6}$/i.exec(color);
        const rgbMatch = /^rgb\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)$/i.exec(color);
        const hex = hexMatch?.[0] ?? (rgbMatch
          ? `#${rgbMatch.slice(1).map((channel) => Number(channel).toString(16).padStart(2, "0")).join("")}`
          : "");
        if (node.style.backgroundColor) return `==${content}==`;
        return hex ? `{color:${hex}}${content}{/color}` : content;
      }
      case "FONT": {
        const color = node.getAttribute("color") ?? "";
        const hex = /^#[\da-f]{6}$/i.test(color) ? color : "";
        return hex ? `{color:${hex}}${content}{/color}` : content;
      }
      default: return content;
    }
  };
  const serializeTable = (wrapper: HTMLElement) => {
    const table = wrapper.querySelector("table");
    if (!table) return "";
    const rows = Array.from(table.rows).map((row) => Array.from(row.cells).map((cell) =>
      Array.from(cell.childNodes).map(serializeInline).join("").replace(/\|/g, "\\|").replace(/\r?\n/g, " "),
    ));
    if (!rows.length) return "";
    const headers = rows[0];
    const style = wrapper.dataset.tableStyle;
    const marker = style && ["modern", "striped", "bordered", "minimal"].includes(style) ? `<!-- table-style: ${style} -->\n` : "";
    const widths = Array.from(table.rows[0].cells).map((cell) => {
      const width = Number.parseInt(cell.style.width, 10);
      return Number.isInteger(width) && width >= 80 && width <= 600 ? width : "";
    });
    const widthMarker = widths.some(Boolean) ? `<!-- table-widths: ${widths.map((width) => width || "").join(",")} -->\n` : "";
    return `${marker}${widthMarker}| ${headers.join(" | ")} |\n| ${headers.map(() => "---").join(" | ")} |${rows.slice(1).map((row) => `\n| ${headers.map((_, column) => row[column] ?? "").join(" | ")} |`).join("")}`;
  };
  const serializeBlock = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").trim() ? serializeInline(node) : "";
    if (!(node instanceof HTMLElement)) return "";
    if (node.matches(".note-calendar-embed")) return "<!-- nexnote-calendar -->\n\n";
    if (node.matches(".note-table-wrap")) return serializeTable(node);
    const content = Array.from(node.childNodes).map(serializeBlock).join("");
    switch (node.tagName) {
      case "P": return `${Array.from(node.childNodes).map(serializeInline).join("")}\n\n`;
      case "H2": return `# ${Array.from(node.childNodes).map(serializeInline).join("")}\n\n`;
      case "H3": return `## ${Array.from(node.childNodes).map(serializeInline).join("")}\n\n`;
      case "H4": return `### ${Array.from(node.childNodes).map(serializeInline).join("")}\n\n`;
      case "UL":
      case "OL": {
        const ordered = node.tagName === "OL";
        return `${Array.from(node.children).filter((child): child is HTMLElement => child instanceof HTMLElement && child.tagName === "LI").map((item, index) => {
          const checkbox = item.querySelector(":scope > input[type=checkbox]");
          const marker = checkbox ? `- [${(checkbox as HTMLInputElement).checked ? "x" : " "}] ` : ordered ? `${index + 1}. ` : "- ";
          const clone = item.cloneNode(true) as HTMLElement;
          clone.querySelector(":scope > input[type=checkbox]")?.remove();
          return `${marker}${Array.from(clone.childNodes).map(serializeInline).join("")}`;
        }).join("\n")}\n\n`;
      }
      case "BLOCKQUOTE": return `${content.trim().split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
      case "PRE": return `\`\`\`\n${node.textContent ?? ""}\n\`\`\`\n\n`;
      case "HR": return "---\n\n";
      case "DIV": return content ? `${content}\n\n` : "";
      default: return content;
    }
  };
  return Array.from(root.childNodes).map(serializeBlock).join("").replace(/\n{3,}/g, "\n\n").trim();
}

function decorateTableFormulas(root: ParentNode) {
  root.querySelectorAll<HTMLTableElement>(".note-table-wrap table").forEach((table) => {
    const rows = Array.from(table.rows);
    rows.forEach((row) => Array.from(row.cells).forEach((cell) => {
      cell.querySelectorAll('[data-editor-ui="true"]').forEach((node) => node.remove());
      const formula = (cell.textContent ?? "").trim();
      const match = /^=(SUM|AVERAGE|MIN|MAX|COUNT)\(([A-Z]+)(\d+):([A-Z]+)(\d+)\)$/i.exec(formula);
      if (!match) return;
      const columnIndex = (label: string) => [...label.toUpperCase()].reduce((total, character) => total * 26 + character.charCodeAt(0) - 64, 0) - 1;
      const startColumn = columnIndex(match[2]);
      const endColumn = columnIndex(match[4]);
      const startRow = Number(match[3]) - 1;
      const endRow = Number(match[5]) - 1;
      if (startColumn !== endColumn || startRow < 0 || endRow < startRow || endRow >= rows.length || endColumn >= rows[0]?.cells.length) return;
      const values = rows.slice(startRow, endRow + 1).map((rangeRow) => {
        const text = (rangeRow.cells[startColumn]?.textContent ?? "").trim();
        return { text, number: Number(text.replace(/[,$€£¥%\s]/g, "")) };
      });
      const numbers = values.filter((value) => Number.isFinite(value.number)).map((value) => value.number);
      const operation = match[1].toUpperCase();
      const result = operation === "COUNT" ? values.filter((value) => value.text).length
        : operation === "SUM" ? numbers.reduce((sum, value) => sum + value, 0)
          : operation === "AVERAGE" ? numbers.length ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length : 0
            : operation === "MIN" ? numbers.length ? Math.min(...numbers) : 0
              : numbers.length ? Math.max(...numbers) : 0;
      const output = document.createElement("span");
      output.dataset.editorUi = "true";
      output.contentEditable = "false";
      output.className = "table-formula-result";
      output.textContent = ` = ${Number.isInteger(result) ? result : Number(result.toFixed(2))}`;
      cell.append(output);
    }));
  });
}

function renderAssistantMessage(text: string): ReactNode[] {
  const lines = text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line) {
      index += 1;
      continue;
    }

    if (
      line.includes("|") &&
      index + 1 < lines.length &&
      isMarkdownTableSeparator(lines[index + 1])
    ) {
      const headers = splitMarkdownTableRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].includes("|")) rows.push(splitMarkdownTableRow(lines[index++]));
      blocks.push(
        <div className="gemini-table-wrap" key={`table-${index}`}>
          <table><thead><tr>{headers.map((cell, cellIndex) => <th key={cellIndex}>{renderInlineMarkdown(cell)}</th>)}</tr></thead>
            <tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{headers.map((_, cellIndex) => <td key={cellIndex}>{renderInlineMarkdown(row[cellIndex] ?? "")}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      const Heading = heading[1].length === 1 ? "h3" : "h4";
      blocks.push(<Heading key={`heading-${index}`}>{renderInlineMarkdown(heading[2])}</Heading>);
      index += 1;
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^[-*]\s+/.test(lines[index].trim())) items.push(lines[index++].trim().replace(/^[-*]\s+/, ""));
      blocks.push(<ul key={`list-${index}`}>{items.map((item, itemIndex) => <li key={itemIndex}>{renderInlineMarkdown(item)}</li>)}</ul>);
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\d+\.\s+/.test(lines[index].trim())) items.push(lines[index++].trim().replace(/^\d+\.\s+/, ""));
      blocks.push(<ol key={`ordered-${index}`}>{items.map((item, itemIndex) => <li key={itemIndex}>{renderInlineMarkdown(item)}</li>)}</ol>);
      continue;
    }

    blocks.push(<p key={`paragraph-${index}`}>{renderInlineMarkdown(line)}</p>);
    index += 1;
  }
  return blocks;
}

export default function WorkspacePage() {
  const router = useRouter();
  const guestWorkspace = useGuestWorkspace();
  const [user, setUser] = useState<User | null>(null);
  const [userIsAdmin, setUserIsAdmin] = useState(false);
  const [authReady, setAuthReady] = useState(!isFirebaseConfigured);
  const canOpenWorkspace = authReady && (Boolean(user) || guestWorkspace === true);
  const [notes, setNotes] = useState<Note[]>([]);
  const [notebooks, setNotebooks] = useState<Notebook[]>(defaultNotebooks);
  const [customTemplates, setCustomTemplates] = useState<NoteTemplate[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [calendarView, setCalendarView] = useState<"month" | "week" | "day" | "agenda">("month");
  const [calendarDate, setCalendarDate] = useState(() => new Date());
  const [calendarSearch, setCalendarSearch] = useState("");
  const [calendarEventDraft, setCalendarEventDraft] = useState(emptyCalendarEvent);
  const [editingCalendarEventId, setEditingCalendarEventId] = useState<string | null>(null);
  const [calendarEventDialogOpen, setCalendarEventDialogOpen] = useState(false);
  const [dataLoaded, setDataLoaded] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedNoteIds, setSelectedNoteIds] = useState<string[]>([]);
  const [selectingNotes, setSelectingNotes] = useState(false);
  const [tagFilter, setTagFilter] = useState("");
  const [fullScreenEditor, setFullScreenEditor] = useState(false);
  const [backgroundSettings, setBackgroundSettings] = useState(defaultBackgroundSettings);
  const [activeCategory, setActiveCategory] = useState("All notes");
  const [activeNotebookId, setActiveNotebookId] = useState("all");
  const [activeView, setActiveView] = useState("Overview");
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const [noteEditorOpen, setNoteEditorOpen] = useState(false);
  const [quickAdd, setQuickAdd] = useState<{ kind: QuickAddKind; id: string; notebookId: string } | null>(null);
  const [noteDraft, setNoteDraft] = useState(emptyNote);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState("Saved");
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskDueDate, setNewTaskDueDate] = useState("");
  const [newTaskPriority, setNewTaskPriority] = useState<Task["priority"]>("Medium");
  const [assistantText, setAssistantText] = useState("");
  const [assistantMessages, setAssistantMessages] = useState<AiMessage[]>([]);
  const [assistantHistoryOwner, setAssistantHistoryOwner] = useState("");
  const activeAssistantHistory = assistantHistoryOwner === `nexnote:ai-history:${user?.uid ?? "local"}` ? assistantMessages : [];
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [pendingAiProposal, setPendingAiProposal] = useState<AiProposal | null>(null);
  const [proposalSaving, setProposalSaving] = useState(false);
  const [mobileGeminiOpen, setMobileGeminiOpen] = useState(false);
  const [aiUsage, setAiUsage] = useState<AiUsage | null>(null);
  const [aiUsageError, setAiUsageError] = useState("");
  const [adminAiUsage, setAdminAiUsage] = useState<AdminAiUsage | null>(null);
  const [adminAiUsageError, setAdminAiUsageError] = useState("");
  const [adminTargetUid, setAdminTargetUid] = useState("");
  const [adminDailyLimit, setAdminDailyLimit] = useState("");
  const [adminMonthlyLimit, setAdminMonthlyLimit] = useState("");
  const [adminLimitsBusy, setAdminLimitsBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { theme, darkMode, setTheme, setDarkMode } = useTheme();
  const [themeSettingsOpen, setThemeSettingsOpen] = useState(false);
  const workspaceOwnerRef = useRef<string | null>(null);
  const hasUnsavedDefaultNotebooks = useRef(false);
  const latestDraftRef = useRef(noteDraft);
  const pendingDraftSave = useRef<{ draft: typeof noteDraft; owner: string | null; result: Promise<boolean> } | null>(null);
  const editorBodyRef = useRef<HTMLDivElement>(null);
  const lastEditorMarkdownRef = useRef<string | null>(null);
  const savedEditorSelectionRef = useRef<Range | null>(null);
  const selectedTableRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const noteTitleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    latestDraftRef.current = noteDraft;
  }, [noteDraft]);

  useEffect(() => {
    if (activeView === "Notes" && noteEditorOpen && draftId) noteTitleRef.current?.focus();
  }, [activeView, draftId, noteEditorOpen]);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3800);
  }, []);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      setBackgroundSettings(readSavedBackgroundSettings());
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const editor = editorBodyRef.current;
    if (!noteEditorOpen || !editor || lastEditorMarkdownRef.current === noteDraft.content) return;
    editor.innerHTML = markdownToEditorHtml(noteDraft.content);
    decorateTableFormulas(editor);
    lastEditorMarkdownRef.current = noteDraft.content;
    savedEditorSelectionRef.current = null;
  }, [noteDraft.content, noteEditorOpen]);

  const clearAssistantConversation = () => {
    setAssistantMessages([]);
    setAssistantText("");
  };

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--app-panel-opacity", String(backgroundSettings.opacity / 100));
    root.style.setProperty("--app-border-opacity", String(backgroundSettings.borderOpacity / 100));
    root.style.setProperty("--app-background-blur", `${backgroundSettings.blur}px`);
    root.style.setProperty("--app-background-brightness", `${backgroundSettings.brightness}%`);
    root.style.setProperty("--app-background-image", backgroundSettings.image ? `url("${backgroundSettings.image}")` : "none");
    root.style.setProperty("--app-background-preset", backgroundSettings.preset);
  }, [backgroundSettings]);

  const saveBackgroundSettings = (next: BackgroundSettings) => {
    setBackgroundSettings(next);
    try {
      localStorage.setItem("nexnote:background", JSON.stringify(next));
    } catch {
      showNotice("Appearance updated, but this background could not be saved in browser storage.");
    }
  };

  const uploadBackground = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 2_000_000) {
      showNotice("Choose an image file smaller than 2 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        showNotice("The selected background image could not be read.");
        return;
      }
      saveBackgroundSettings({ ...backgroundSettings, image: reader.result });
      showNotice("Background image saved on this device.");
    };
    reader.onerror = () => showNotice("The selected background image could not be read.");
    reader.readAsDataURL(file);
  };

  const toggleDarkMode = () => {
    if (!setDarkMode(!darkMode)) {
      showNotice("Dark mode changed for this session but could not be saved.");
    }
  };

  const saveTheme = (nextTheme: typeof defaultTheme) => {
    if (!setTheme(nextTheme)) {
      showNotice("Color changes apply now but could not be saved in this browser.");
    }
  };

  const saveThemeColor = (primary: string) => saveTheme({ primary });

  const savePageBackgroundColor = (color: string) => {
    if (!/^#[\da-fA-F]{6}$/.test(color)) return;
    saveTheme({ ...theme, background: color });
    saveBackgroundSettings({ ...backgroundSettings, preset: "solid", image: "" });
  };

  useEffect(() => {
    if (!auth) {
      return;
    }
    return onAuthStateChanged(auth, (nextUser) => {
      const nextOwner = nextUser?.uid ?? null;
      if (workspaceOwnerRef.current !== nextOwner) {
        workspaceOwnerRef.current = nextOwner;
        hasUnsavedDefaultNotebooks.current = false;
        setQuickAdd(null);
        setEditingNote(null);
        setNoteEditorOpen(false);
        setFullScreenEditor(false);
        setNoteDraft(emptyNote);
        setDraftId(null);
        setSelectedNoteIds([]);
        setSelectingNotes(false);
        setActiveView("Overview");
        setActiveCategory("All notes");
        setActiveNotebookId("all");
        setQuery("");
        setTagFilter("");
        setNotes([]);
        setTasks([]);
        setNotebooks(defaultNotebooks);
        setCustomTemplates([]);
        setCalendarEvents([]);
      }
      setUser(nextUser);
      setAuthReady(true);
      setDataLoaded(false);
      setAiUsage(null);
      setAdminAiUsage(null);
      setUserIsAdmin(false);
      setAiUsageError("");
      setAdminAiUsageError("");
    }, () => setAuthReady(true));
  }, []);

  useEffect(() => {
    if (authReady && !user && guestWorkspace === false) router.replace("/");
  }, [authReady, guestWorkspace, router, user]);

  useEffect(() => {
    let active = true;
    if (!user) return;

    void (async () => {
      let token: string;
      let isAdmin: boolean;
      try {
        const tokenResult = await user.getIdTokenResult(true);
        token = await user.getIdToken();
        if (!active) return;
        isAdmin = tokenResult.claims.admin === true;
        setUserIsAdmin(isAdmin);
      } catch {
        if (active) setAiUsageError("Could not verify your account. Sign in again to view AI usage.");
        return;
      }

      try {
        const usageResponse = await fetch("/api/ai/usage", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const usagePayload = (await usageResponse.json()) as AiUsage & { error?: string };
        if (!usageResponse.ok) throw new Error(usagePayload.error ?? "Could not load AI usage.");
        if (!active) return;
        setAiUsage(usagePayload);
      } catch (error) {
        if (active) {
          setAiUsageError(error instanceof Error ? error.message : "Could not load AI usage.");
        }
        return;
      }

      if (isAdmin) {
        try {
          const adminResponse = await fetch("/api/admin/ai-usage", {
            headers: { Authorization: `Bearer ${token}` },
          });
          const adminPayload = (await adminResponse.json()) as AdminAiUsage & { error?: string };
          if (!adminResponse.ok) {
            throw new Error(adminPayload.error ?? "Could not load administrator AI usage.");
          }
          if (active) setAdminAiUsage(adminPayload);
        } catch (error) {
          if (active) {
            setAdminAiUsageError(
              error instanceof Error ? error.message : "Could not load administrator AI usage.",
            );
          }
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    if (!canOpenWorkspace) return;
    let active = true;

    if (user && db) {
      let listenerFailed = false;
      let initialSnapshotsRemaining = 5;
      const unsubscribers: (() => void)[] = [];
      const handleListenerError = () => {
        if (!active || listenerFailed) return;
        listenerFailed = true;
        showNotice("Could not load your workspace. Check your connection and Firebase setup.");
        setDataLoaded(true);
        unsubscribers.forEach((unsubscribe) => unsubscribe());
      };
      const markInitialSnapshotLoaded = () => {
        if (!active || listenerFailed) return;
        initialSnapshotsRemaining -= 1;
        if (initialSnapshotsRemaining === 0) setDataLoaded(true);
      };

      unsubscribers.push(onSnapshot(
        collection(db, "users", user.uid, "notes"),
        (snapshot) => {
          if (!active || listenerFailed) return;
          setNotes(snapshot.docs.map((item) => {
            const note = item.data() as Note;
            return { ...note, createdAt: note.createdAt ?? note.updatedAt, tags: note.tags ?? [] };
          }));
          markInitialSnapshotLoaded();
        },
        handleListenerError,
      ));
      unsubscribers.push(onSnapshot(
        collection(db, "users", user.uid, "tasks"),
        (snapshot) => {
          if (!active || listenerFailed) return;
          setTasks(snapshot.docs.map((item) => item.data() as Task));
          markInitialSnapshotLoaded();
        },
        handleListenerError,
      ));
      unsubscribers.push(onSnapshot(
        collection(db, "users", user.uid, "notebooks"),
        (snapshot) => {
          if (!active || listenerFailed) return;
          hasUnsavedDefaultNotebooks.current = snapshot.empty;
          setNotebooks(snapshot.empty ? defaultNotebooks : snapshot.docs.map((item) => item.data() as Notebook));
          markInitialSnapshotLoaded();
        },
        handleListenerError,
      ));
      unsubscribers.push(onSnapshot(
        collection(db, "users", user.uid, "templates"),
        (snapshot) => {
          if (!active || listenerFailed) return;
          setCustomTemplates(snapshot.docs.map((item) => item.data() as NoteTemplate));
          markInitialSnapshotLoaded();
        },
        handleListenerError,
      ));
      unsubscribers.push(onSnapshot(
        collection(db, "users", user.uid, "calendarEvents"),
        (snapshot) => {
          if (!active || listenerFailed) return;
          setCalendarEvents(snapshot.docs.map((item) => item.data() as CalendarEvent));
          markInitialSnapshotLoaded();
        },
        handleListenerError,
      ));

      return () => {
        active = false;
        unsubscribers.forEach((unsubscribe) => unsubscribe());
      };
    }

    void (async () => {
      try {
        const storedNotes = localStorage.getItem(localStorageKey(null, "notes"));
        const storedTasks = localStorage.getItem(localStorageKey(null, "tasks"));
        const storedNotebooks = localStorage.getItem("notely:local:notebooks");
        const storedTemplates = localStorage.getItem(localStorageKey(null, "templates"));
        const storedEvents = localStorage.getItem(localStorageKey(null, "calendarEvents"));
        if (!active) return;
        const loadedNotes = storedNotes ? (JSON.parse(storedNotes) as Note[]) : [];
        setNotes(loadedNotes.map((note) => ({ ...note, createdAt: note.createdAt ?? note.updatedAt, tags: note.tags ?? [] })));
        setTasks(storedTasks ? (JSON.parse(storedTasks) as Task[]) : []);
        setCalendarEvents(storedEvents ? (JSON.parse(storedEvents) as CalendarEvent[]) : []);
        setNotebooks(storedNotebooks ? (JSON.parse(storedNotebooks) as Notebook[]) : defaultNotebooks);
        setCustomTemplates(storedTemplates ? (JSON.parse(storedTemplates) as NoteTemplate[]) : []);
      } catch {
        if (active) showNotice("Could not load your workspace. Check your connection and Firebase setup.");
      } finally {
        if (active) setDataLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [canOpenWorkspace, showNotice, user]);

  useEffect(() => {
    if (!dataLoaded || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const timer = window.setInterval(() => {
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      calendarEvents.forEach((event) => {
        if (!event.reminderMinutes || !calendarEventOccursOn(event, today)) return;
        const source = new Date(event.startAt);
        const occurrence = new Date(today);
        occurrence.setHours(source.getHours(), source.getMinutes(), 0, 0);
        const reminderAt = new Date(occurrence.getTime() - event.reminderMinutes * 60_000);
        if (now < reminderAt || now.getTime() - reminderAt.getTime() >= 60_000) return;
        const sentKey = `nexnote:reminder:${event.id}:${localDateKey(today)}`;
        if (sessionStorage.getItem(sentKey)) return;
        new Notification(event.title, { body: event.description || `${event.category} · ${occurrence.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` });
        sessionStorage.setItem(sentKey, "sent");
      });
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [calendarEvents, dataLoaded]);

  const persistDraft = useCallback(() => {
    const owner = user?.uid ?? null;
    const pending = pendingDraftSave.current;
    if (pending?.draft === noteDraft && pending.owner === owner) return pending.result;

    const now = new Date().toISOString();
    const nextNote: Note = {
      ...noteDraft,
      id: editingNote?.id ?? draftId ?? makeId(),
      title: noteDraft.title.trim() || "Untitled note",
      content: noteDraft.content.trim(),
      updatedAt: now,
      createdAt: editingNote?.createdAt ?? noteDraft.createdAt ?? now,
      tags: noteDraft.tags ?? [],
    };

    setSaveStatus("Saving…");
    const result = Promise.resolve().then(async () => {
      try {
        await writeNote(owner, nextNote);
        if (workspaceOwnerRef.current !== owner) return false;
        setNotes((current) => current.some((note) => note.id === nextNote.id)
          ? current.map((note) => note.id === nextNote.id && note.updatedAt <= nextNote.updatedAt ? nextNote : note)
          : [nextNote, ...current]);
        if (latestDraftRef.current === noteDraft) {
          setEditingNote((current) => current ?? nextNote);
          setSaveStatus("Saved");
        }
        return true;
      } catch {
        if (workspaceOwnerRef.current === owner && latestDraftRef.current === noteDraft) {
          setSaveStatus("Not saved");
          showNotice("Your note could not be saved. Please try again.");
        }
        return false;
      } finally {
        if (pendingDraftSave.current?.result === result) pendingDraftSave.current = null;
      }
    });
    pendingDraftSave.current = { draft: noteDraft, owner, result };
    return result;
  }, [draftId, editingNote, noteDraft, showNotice, user]);

  useEffect(() => {
    if (!noteEditorOpen || !dataLoaded || saveStatus !== "Unsaved changes" ||
      (!noteDraft.title.trim() && !noteDraft.content.trim())) return;
    const timer = window.setTimeout(() => void persistDraft(), 650);
    return () => window.clearTimeout(timer);
  }, [dataLoaded, noteDraft, noteEditorOpen, persistDraft, saveStatus]);

  useEffect(() => {
    if (!canOpenWorkspace) return;
    const owner = `nexnote:ai-history:${user?.uid ?? "local"}`;
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      try {
        const saved = localStorage.getItem(owner);
        if (!saved) setAssistantMessages([]);
        else {
          const parsed: unknown = JSON.parse(saved);
          const history = Array.isArray(parsed)
            ? parsed.filter((item): item is AiMessage =>
                typeof item === "object" && item !== null &&
                ((item as AiMessage).role === "user" || (item as AiMessage).role === "assistant") &&
                typeof (item as AiMessage).text === "string",
              ).slice(-100).map((item) => ({ ...item, text: item.text.slice(0, 5_000) }))
            : [];
          setAssistantMessages(history);
        }
        setAssistantHistoryOwner(owner);
      } catch {
        setAssistantHistoryOwner(owner);
        setAssistantMessages([]);
        showNotice("Could not read the saved Gemini conversation history.");
      }
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [canOpenWorkspace, showNotice, user?.uid]);

  useEffect(() => {
    const owner = `nexnote:ai-history:${user?.uid ?? "local"}`;
    if (!canOpenWorkspace || assistantHistoryOwner !== owner) return;
    try {
      localStorage.setItem(owner, JSON.stringify(assistantMessages.slice(-100)));
    } catch {
      window.setTimeout(() => showNotice("Gemini replies are visible, but conversation history could not be saved in this browser."), 0);
    }
  }, [assistantHistoryOwner, assistantMessages, canOpenWorkspace, showNotice, user?.uid]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        const openMenu = [...document.querySelectorAll<HTMLDetailsElement>(".workspace-tools-menu[open], .editor-menu[open]")].at(-1);
        if (openMenu) {
          openMenu.open = false;
          openMenu.querySelector("summary")?.focus();
          return;
        }
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && searchInputRef.current?.getClientRects().length) {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    const closeOutsideMenus = (event: PointerEvent) => {
      document.querySelectorAll<HTMLDetailsElement>(".workspace-tools-menu[open], .editor-menu[open]").forEach((menu) => {
        if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
      });
    };
    window.addEventListener("keydown", handleShortcut);
    window.addEventListener("pointerdown", closeOutsideMenus);
    return () => {
      window.removeEventListener("keydown", handleShortcut);
      window.removeEventListener("pointerdown", closeOutsideMenus);
    };
  }, []);

  const visibleNotes = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return notes
      .filter((note) => {
        const matchesQuery =
            `${note.title} ${note.content} ${note.category} ${(note.tags ?? []).join(" ")} ${note.createdAt ?? ""} ${note.updatedAt}`
            .toLowerCase()
            .includes(normalizedQuery);
          const matchesTag = !tagFilter || (note.tags ?? []).some((tag) => tag.toLowerCase() === tagFilter.toLowerCase());
        const matchesCategory =
          activeCategory === "All notes" ||
          (activeCategory === "Favorites" ? note.favorite : note.category === activeCategory);
        const matchesNotebook = activeNotebookId === "all" || note.notebookId === activeNotebookId;
        const matchesView = activeView === "Trash"
          ? Boolean(note.trashed)
          : activeView === "Archived"
            ? note.archived && !note.trashed
            : note.id === editingNote?.id
              ? true
            : !note.archived && !note.trashed;
        return matchesQuery && matchesTag && matchesCategory && matchesNotebook && matchesView;
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
  }, [activeCategory, activeNotebookId, activeView, editingNote?.id, notes, query, tagFilter]);

  const saveNote = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!noteDraft.title.trim()) {
      showNotice("Give your note a title before saving.");
      noteTitleRef.current?.focus();
      return;
    }
    if (dataLoaded) void persistDraft();
  };

  const leaveEditor = (navigate: () => void) => {
    const hasDraft = noteDraft.title.trim() || noteDraft.content.trim();
    if (!noteEditorOpen || saveStatus === "Saved" || !hasDraft) {
      navigate();
      return;
    }
    if (!dataLoaded) return;
    void persistDraft().then((saved) => {
      if (saved && latestDraftRef.current === noteDraft) navigate();
    });
  };

  const exitWorkspace = () => leaveEditor(() => {
    clearGuestWorkspace();
    if (user && auth) {
      void signOut(auth).catch(() => showNotice("Could not sign out. Please try again."));
      return;
    }
    router.replace("/");
  });

  const closeEditor = () => {
    setEditingNote(null);
    setNoteEditorOpen(false);
    setNoteDraft(emptyNote);
    setDraftId(null);
    setFullScreenEditor(false);
  };

  const updateNote = async (note: Note, patch: Partial<Note>): Promise<boolean> => {
    const updated = { ...note, ...patch, updatedAt: new Date().toISOString() };
    try {
      if (user && db) await setDoc(doc(db, "users", user.uid, "notes", note.id), updated);
      else storeLocalNote(updated);
      setNotes((current) => current.map((item) => (item.id === note.id ? updated : item)));
      return true;
    } catch {
      showNotice("Could not update the note. Please try again.");
      return false;
    }
  };

  const removeNote = async (note: Note): Promise<boolean> => {
    const moved = await updateNote(note, { trashed: true });
    if (moved) showNotice("Note moved to Trash.");
    return moved;
  };

  const restoreNote = async (note: Note) => {
    if (await updateNote(note, { trashed: false, archived: false })) showNotice("Note restored.");
  };

  const permanentlyDeleteNote = async (note: Note) => {
    try {
      if (user && db) await deleteDoc(doc(db, "users", user.uid, "notes", note.id));
      else localStorage.setItem(localStorageKey(null, "notes"), JSON.stringify(notes.filter((item) => item.id !== note.id)));
      setNotes((current) => current.filter((item) => item.id !== note.id));
      showNotice("Note permanently deleted.");
    } catch {
      showNotice("Could not permanently delete the note. Please try again.");
    }
  };

  const renameNotebook = async (notebook: Notebook) => {
    const name = window.prompt("Rename notebook:", notebook.name)?.trim();
    if (!name || name === notebook.name) return;
    if (notebooks.some((item) => item.id !== notebook.id && item.name.toLowerCase() === name.toLowerCase())) {
      showNotice("A notebook with that name already exists.");
      return;
    }
    const updated = { ...notebook, name };
    try {
      if (user && db) await setDoc(doc(db, "users", user.uid, "notebooks", notebook.id), updated);
      else localStorage.setItem("notely:local:notebooks", JSON.stringify(notebooks.map((item) => item.id === notebook.id ? updated : item)));
      setNotebooks((current) => current.map((item) => item.id === notebook.id ? updated : item));
      showNotice("Notebook renamed.");
    } catch {
      showNotice("Could not rename the notebook.");
    }
  };

  const deleteNotebook = async (notebook: Notebook) => {
    if (!window.confirm(`Delete "${notebook.name}"? Its notes will remain in All notes.`)) return;
    const affected = notes.filter((note) => note.notebookId === notebook.id);
    const children = notebooks.filter((item) => item.parentId === notebook.id).map((item) => ({ ...item, parentId: "" }));
    try {
      const firestore = db;
      if (user && firestore) {
        const batch = writeBatch(firestore);
        affected.forEach((note) => batch.set(doc(firestore, "users", user.uid, "notes", note.id), {
          ...note,
          notebookId: "",
          updatedAt: new Date().toISOString(),
        }));
        children.forEach((item) => batch.set(doc(firestore, "users", user.uid, "notebooks", item.id), item));
        batch.delete(doc(firestore, "users", user.uid, "notebooks", notebook.id));
        await batch.commit();
      } else {
        localStorage.setItem(localStorageKey(null, "notes"), JSON.stringify(notes.map((note) =>
          note.notebookId === notebook.id ? { ...note, notebookId: "", updatedAt: new Date().toISOString() } : note,
        )));
        localStorage.setItem("notely:local:notebooks", JSON.stringify(notebooks.filter((item) => item.id !== notebook.id).map((item) => item.parentId === notebook.id ? { ...item, parentId: "" } : item)));
      }
      setNotes((current) => current.map((note) => note.notebookId === notebook.id
        ? { ...note, notebookId: "", updatedAt: new Date().toISOString() }
        : note,
      ));
      setNotebooks((current) => current.filter((item) => item.id !== notebook.id).map((item) => item.parentId === notebook.id ? { ...item, parentId: "" } : item));
      if (activeNotebookId === notebook.id) setNotebookView(notebook.parentId ?? "all");
      showNotice("Notebook deleted; its notes were kept.");
    } catch {
      showNotice("Could not delete the notebook. No changes were applied.");
    }
  };

  const duplicateNote = async (note: Note) => {
    const now = new Date().toISOString();
    const copy: Note = {
      ...note,
      id: makeId(),
      title: `${note.title || "Untitled note"} (copy)`,
      createdAt: now,
      updatedAt: now,
      trashed: false,
      archived: false,
    };
    try {
      if (user && db) await setDoc(doc(db, "users", user.uid, "notes", copy.id), copy);
      else storeLocalNote(copy);
      setNotes((current) => [copy, ...current]);
      openExistingNote(copy);
      showNotice("Note duplicated.");
    } catch {
      showNotice("Could not duplicate the note.");
    }
  };

  const trashSelectedNotes = async () => {
    const selected = notes.filter((note) => selectedNoteIds.includes(note.id) && !note.trashed);
    if (!selected.length) return;
    const selectedIds = new Set(selected.map((note) => note.id));
    const change = { trashed: true, updatedAt: new Date().toISOString() };
    try {
      const firestore = db;
      if (user && firestore) {
        const batch = writeBatch(firestore);
        selected.forEach((note) => batch.update(doc(firestore, "users", user.uid, "notes", note.id), change));
        await batch.commit();
      } else {
        const key = localStorageKey(null, "notes");
        const stored = localStorage.getItem(key);
        const existing = stored ? JSON.parse(stored) as Note[] : [];
        localStorage.setItem(key, JSON.stringify(existing.map((note) => selectedIds.has(note.id) ? { ...note, ...change } : note)));
      }
      setNotes((current) => current.map((note) => selectedIds.has(note.id) ? { ...note, ...change } : note));
      setSelectedNoteIds([]);
      setSelectingNotes(false);
      if (editingNote && selectedIds.has(editingNote.id)) closeEditor();
      showNotice(`${selected.length} note${selected.length === 1 ? "" : "s"} moved to Trash.`);
    } catch {
      showNotice("Could not move the selected notes to Trash.");
    }
  };

  const saveCurrentAsTemplate = async () => {
    const name = window.prompt("Name this template:")?.trim();
    if (!name) return;
    const template: NoteTemplate = {
      id: makeId(),
      name,
      title: noteDraft.title.trim() || name,
      content: noteDraft.content,
      category: noteDraft.category,
    };
    try {
      if (user && db) await setDoc(doc(db, "users", user.uid, "templates", template.id), template);
      else localStorage.setItem(localStorageKey(null, "templates"), JSON.stringify([...customTemplates, template]));
      setCustomTemplates((current) => [...current, template]);
      showNotice("Template saved.");
    } catch {
      showNotice("Could not save this template.");
    }
  };

  const applyTemplate = (templateId: string) => {
    const template = [...builtInTemplates, ...customTemplates].find((item) => item.id === templateId);
    if (!template) return;
    setNoteDraft((current) => ({
      ...current,
      title: template.title,
      content: template.content,
      category: template.category,
    }));
    setSaveStatus("Unsaved changes");
  };

  const downloadNotes = (format: "md" | "txt" | "html" | "pdf") => {
    const exportedNotes = selectedNoteIds.length
      ? notes.filter((note) => selectedNoteIds.includes(note.id) && !note.trashed)
      : notes.filter((note) => !note.trashed);
    if (!exportedNotes.length) {
      showNotice("There are no notes to export.");
      return;
    }
    const escapeHtml = (value: string) => value
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    const title = exportedNotes.length === 1 ? exportedNotes[0].title || "Untitled note" : "NexNote export";
    const markdown = exportedNotes.map((note) =>
      `# ${note.title || "Untitled note"}\n\n${note.content}\n\n${note.tags?.length ? `Tags: ${note.tags.join(", ")}\n\n` : ""}Created: ${note.createdAt ?? note.updatedAt}\nUpdated: ${note.updatedAt}`,
    ).join("\n\n---\n\n");
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font:16px/1.7 system-ui,sans-serif;max-width:760px;margin:48px auto;padding:0 24px;color:#172033}article{break-after:page}article:last-child{break-after:auto}pre{white-space:pre-wrap}small{color:#667085}</style></head><body>${exportedNotes.map((note) => `<article><h1>${escapeHtml(note.title || "Untitled note")}</h1><p><small>${escapeHtml(note.category)} · Created ${escapeHtml(note.createdAt ?? note.updatedAt)} · Updated ${escapeHtml(note.updatedAt)}</small></p><pre>${escapeHtml(note.content)}</pre>${note.tags?.length ? `<p>Tags: ${escapeHtml(note.tags.join(", "))}</p>` : ""}</article>`).join("")}</body></html>`;
    if (format === "pdf") {
      const printWindow = window.open("", "_blank");
      if (!printWindow) {
        showNotice("Allow pop-ups to print or save a PDF.");
        return;
      }
      printWindow.document.write(html);
      printWindow.document.close();
      printWindow.focus();
      printWindow.setTimeout(() => printWindow.print(), 250);
      return;
    }
    const plain = format === "txt"
      ? markdown.replace(/^#{1,6}\s/gm, "").replace(/[*_~`]/g, "")
      : format === "html" ? html : markdown;
    const mime = format === "html" ? "text/html" : format === "md" ? "text/markdown" : "text/plain";
    const blob = new Blob([plain], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${title.replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").slice(0, 80) || "nexnote"}.${format}`;
    anchor.click();
    URL.revokeObjectURL(url);
    showNotice(`${exportedNotes.length} note${exportedNotes.length === 1 ? "" : "s"} exported.`);
  };

  const importNoteFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/\.(md|markdown|txt)$/i.test(file.name) || file.size > 2_000_000) {
      showNotice("Choose a Markdown or TXT file under 2 MB.");
      return;
    }
    try {
      const text = await file.text();
      if (!text.trim()) throw new Error("The selected file is empty.");
      const heading = /^#\s+(.+)$/m.exec(text);
      const now = new Date().toISOString();
      const note: Note = {
        ...emptyNote,
        id: makeId(),
        title: heading?.[1].trim() || file.name.replace(/\.(md|markdown|txt)$/i, ""),
        content: heading ? text.replace(heading[0], "").trimStart() : text,
        category: "Personal",
        createdAt: now,
        updatedAt: now,
        tags: [],
      };
      if (user && db) await setDoc(doc(db, "users", user.uid, "notes", note.id), note);
      else localStorage.setItem(localStorageKey(null, "notes"), JSON.stringify([note, ...notes]));
      setNotes((current) => [note, ...current]);
      setActiveCategory("All notes");
      setActiveNotebookId("all");
      setActiveView("Notes");
      openExistingNote(note);
      showNotice("Note imported.");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Could not import that note.");
    }
  };

  const createTask = async (title: string, dueDate = "", priority: Task["priority"] = "Medium") => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return false;
    const task: Task = { id: makeId(), title: trimmedTitle, dueDate, priority, completed: false };
    try {
      if (user && db) await setDoc(doc(db, "users", user.uid, "tasks", task.id), task);
      else {
        const key = localStorageKey(null, "tasks");
        const stored = localStorage.getItem(key);
        const existing = stored ? JSON.parse(stored) as Task[] : [];
        localStorage.setItem(key, JSON.stringify([task, ...existing]));
      }
      setTasks((current) => [task, ...current]);
      showNotice("Task added.");
      return true;
    } catch {
      showNotice("Task could not be saved. Please try again.");
      return false;
    }
  };

  const addTask = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (await createTask(newTaskTitle, newTaskDueDate, newTaskPriority)) {
      setNewTaskTitle("");
      setNewTaskDueDate("");
      setNewTaskPriority("Medium");
    }
  };

  const deleteTask = async (task: Task) => {
    try {
      if (user && db) await deleteDoc(doc(db, "users", user.uid, "tasks", task.id));
      else
        localStorage.setItem(
          localStorageKey(null, "tasks"),
          JSON.stringify(tasks.filter((item) => item.id !== task.id)),
        );
      setTasks((current) => current.filter((item) => item.id !== task.id));
      showNotice("Task deleted.");
    } catch {
      showNotice("Could not delete the task. Please try again.");
    }
  };

  const toggleTask = async (task: Task) => {
    const updated = { ...task, completed: !task.completed };
    try {
      if (user && db) await setDoc(doc(db, "users", user.uid, "tasks", task.id), updated);
      else
        localStorage.setItem(
          localStorageKey(null, "tasks"),
          JSON.stringify(tasks.map((item) => (item.id === task.id ? updated : item))),
        );
      setTasks((current) => current.map((item) => (item.id === task.id ? updated : item)));
    } catch {
      showNotice("Task could not be updated. Please try again.");
    }
  };

  const openCalendarEvent = (event?: CalendarEvent, selectedDate?: Date) => {
    if (event) {
      setEditingCalendarEventId(event.id);
      setCalendarEventDraft({
        title: event.title,
        description: event.description,
        startAt: event.startAt,
        endAt: event.endAt,
        allDay: event.allDay,
        location: event.location,
        category: event.category,
        color: event.color,
        priority: event.priority,
        recurrence: event.recurrence,
        reminderMinutes: event.reminderMinutes,
        noteId: event.noteId,
      });
    } else {
      const base = emptyCalendarEvent();
      if (selectedDate) {
        const date = new Date(selectedDate);
        date.setHours(9, 0, 0, 0);
        const end = new Date(date.getTime() + 60 * 60_000);
        const localValue = (value: Date) => new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
        base.startAt = localValue(date);
        base.endAt = localValue(end);
      }
      setEditingCalendarEventId(null);
      setCalendarEventDraft({
        ...base,
        ...(editingNote?.id || draftId ? { noteId: editingNote?.id ?? draftId ?? undefined } : {}),
      });
    }
    setCalendarEventDialogOpen(true);
  };

  const saveCalendarEvent = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = calendarEventDraft.title.trim();
    const range = calendarEventDraft.allDay
      ? normalizeAllDayRange(calendarEventDraft.startAt, calendarEventDraft.endAt)
      : { startAt: calendarEventDraft.startAt, endAt: calendarEventDraft.endAt };
    const start = new Date(range.startAt);
    const end = new Date(range.endAt);
    if (!title || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      showNotice("Enter a title and a valid end time after the start time.");
      return;
    }
    const previous = calendarEvents.find((item) => item.id === editingCalendarEventId);
    const now = new Date().toISOString();
    const saved: CalendarEvent = {
      ...calendarEventDraft,
      id: previous?.id ?? makeId(),
      title,
      category: calendarEventDraft.category.trim() || "Personal",
      startAt: range.startAt,
      endAt: range.endAt,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    };
    const next = previous
      ? calendarEvents.map((item) => item.id === saved.id ? saved : item)
      : [saved, ...calendarEvents];
    try {
      if (user && db) await setDoc(doc(db, "users", user.uid, "calendarEvents", saved.id), saved);
      else localStorage.setItem(localStorageKey(null, "calendarEvents"), JSON.stringify(next));
      setCalendarEvents(next);
      setCalendarEventDialogOpen(false);
      setEditingCalendarEventId(null);
      showNotice(previous ? "Calendar event updated." : "Calendar event saved.");
    } catch {
      showNotice("Calendar event could not be saved. Check your connection and Firebase rules.");
    }
  };

  const deleteCalendarEvent = async (event: CalendarEvent) => {
    if (!window.confirm(`Delete “${event.title}”?`)) return;
    const next = calendarEvents.filter((item) => item.id !== event.id);
    try {
      if (user && db) await deleteDoc(doc(db, "users", user.uid, "calendarEvents", event.id));
      else localStorage.setItem(localStorageKey(null, "calendarEvents"), JSON.stringify(next));
      setCalendarEvents(next);
      showNotice("Calendar event deleted.");
    } catch {
      showNotice("Could not delete the calendar event. Please try again.");
    }
  };

  const duplicateCalendarEvent = (event: CalendarEvent) => {
    setEditingCalendarEventId(null);
    setCalendarEventDraft({
      title: `${event.title} (copy)`,
      description: event.description,
      startAt: event.startAt,
      endAt: event.endAt,
      allDay: event.allDay,
      location: event.location,
      category: event.category,
      color: event.color,
      priority: event.priority,
      recurrence: event.recurrence,
      reminderMinutes: event.reminderMinutes,
      noteId: event.noteId,
    });
    setCalendarEventDialogOpen(true);
  };

  const exportCalendar = (format: "ics" | "csv") => {
    const escapeIcs = (value: string) => value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
    const csvCell = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const content = format === "ics"
      ? ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//NexNote//Calendar//EN", ...calendarEvents.flatMap((event) => {
          const dateValue = (value: string) => new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
          return [
            "BEGIN:VEVENT",
            `UID:${escapeIcs(event.id)}@nexnote`,
            `DTSTAMP:${dateValue(event.createdAt)}`,
            ...(event.allDay
              ? [`DTSTART;VALUE=DATE:${event.startAt.slice(0, 10).replace(/-/g, "")}`, `DTEND;VALUE=DATE:${event.endAt.slice(0, 10).replace(/-/g, "")}`]
              : [`DTSTART:${dateValue(event.startAt)}`, `DTEND:${dateValue(event.endAt)}`]),
            `SUMMARY:${escapeIcs(event.title)}`,
            `DESCRIPTION:${escapeIcs(event.description)}`,
            `LOCATION:${escapeIcs(event.location)}`,
            `CATEGORIES:${escapeIcs(event.category)}`,
            ...(event.recurrence !== "none" ? [`RRULE:FREQ=${event.recurrence.toUpperCase()}`] : []),
            "END:VEVENT",
          ];
        }), "END:VCALENDAR"].join("\r\n")
      : [["Title", "Start", "End", "All day", "Category", "Priority", "Location", "Description"].map(csvCell).join(","),
          ...calendarEvents.map((event) => [event.title, event.startAt, event.endAt, String(event.allDay), event.category, event.priority, event.location, event.description].map(csvCell).join(","))].join("\r\n");
    const blob = new Blob([content], { type: format === "ics" ? "text/calendar;charset=utf-8" : "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `nexnote-calendar.${format}`;
    anchor.click();
    URL.revokeObjectURL(url);
    showNotice(`${calendarEvents.length} calendar event${calendarEvents.length === 1 ? "" : "s"} exported.`);
  };

  const importCalendarFile = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".ics") || file.size > 2_000_000) {
      showNotice("Choose an ICS calendar file under 2 MB.");
      return;
    }
    try {
      const source = (await file.text()).replace(/\r?\n[ \t]/g, "");
      const blocks = [...source.matchAll(/BEGIN:VEVENT([\s\S]*?)END:VEVENT/g)].map((match) => match[1]);
      if (!blocks.length || blocks.length > 450) throw new Error("The ICS file must contain between 1 and 450 events.");
      const unescapeIcs = (value: string) => value.replace(/\\n/gi, "\n").replace(/\\([\\;,])/g, "$1");
      const parseDate = (block: string, key: string) => {
        const match = new RegExp(`^${key}(?:;[^:]*)?:(\\d{8}(?:T\\d{6}Z?)?)$`, "m").exec(block);
        if (!match) return "";
        const raw = match[1];
        if (raw.length === 8) return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T00:00`;
        const date = raw.endsWith("Z")
          ? new Date(`${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T${raw.slice(9, 11)}:${raw.slice(11, 13)}:${raw.slice(13, 15)}Z`)
          : new Date(Number(raw.slice(0, 4)), Number(raw.slice(4, 6)) - 1, Number(raw.slice(6, 8)), Number(raw.slice(9, 11)), Number(raw.slice(11, 13)));
        return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
      };
      const imported = blocks.map((block): CalendarEvent => {
        const prop = (key: string) => {
          const match = new RegExp(`^${key}(?:;[^:]*)?:(.*)$`, "m").exec(block);
          return match ? unescapeIcs(match[1]) : "";
        };
        const startAt = parseDate(block, "DTSTART");
        const endAt = parseDate(block, "DTEND") || startAt;
        const title = prop("SUMMARY").trim();
        if (!title || !startAt || !endAt || new Date(endAt) <= new Date(startAt)) throw new Error("The ICS file contains an event with missing or invalid dates or title.");
        const now = new Date().toISOString();
        const recurrence = /RRULE:.*FREQ=DAILY/i.test(block) ? "daily"
          : /RRULE:.*FREQ=WEEKLY/i.test(block) ? "weekly"
            : /RRULE:.*FREQ=MONTHLY/i.test(block) ? "monthly"
              : /RRULE:.*FREQ=YEARLY/i.test(block) ? "yearly" : "none";
        return {
          id: makeId(),
          title,
          description: prop("DESCRIPTION"),
          startAt,
          endAt,
          allDay: /^DTSTART;VALUE=DATE:/m.test(block),
          location: prop("LOCATION"),
          category: prop("CATEGORIES") || "Personal",
          color: "#8c78ff",
          priority: "Medium",
          recurrence,
          reminderMinutes: 0,
          createdAt: now,
          updatedAt: now,
        };
      });
      if (!window.confirm(`Import ${imported.length} validated events into your calendar?`)) return;
      const next = [...imported, ...calendarEvents];
      const firestore = db;
      if (user && firestore) {
        const batch = writeBatch(firestore);
        imported.forEach((event) => batch.set(doc(firestore, "users", user.uid, "calendarEvents", event.id), event));
        await batch.commit();
      } else {
        localStorage.setItem(localStorageKey(null, "calendarEvents"), JSON.stringify(next));
      }
      setCalendarEvents(next);
      showNotice(`${imported.length} calendar event${imported.length === 1 ? "" : "s"} imported.`);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Could not import that calendar file.");
    }
  };

  const applyAiActions = async (actions: AiAction[]) => {
    const nextNotes = [...notes];
    const nextTasks = [...tasks];
    const changedNotes = new Map<string, Note>();
    const createdTasks: Task[] = [];
    const currentDraftId = editingNote?.id ?? draftId;

    for (const action of actions) {
      if (action.type === "propose_table" || action.type === "propose_calendar") continue;
      if (action.type === "create_note") {
        const note: Note = {
          ...emptyNote,
          id: makeId(),
          title: action.title,
          content: action.content,
          category: action.category,
          updatedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
        };
        nextNotes.unshift(note);
        changedNotes.set(note.id, note);
        continue;
      }

      if (action.type === "update_note") {
        let current = nextNotes.find((note) => note.id === action.noteId);
        if (!current && noteEditorOpen && currentDraftId === action.noteId) {
          current = {
            ...noteDraft,
            id: action.noteId,
            title: noteDraft.title.trim() || "Untitled note",
            updatedAt: new Date().toISOString(),
            createdAt: editingNote?.createdAt ?? new Date().toISOString(),
          };
          nextNotes.unshift(current);
        }
        if (!current) throw new Error("Gemini tried to change a note that is no longer available.");
        const updated: Note = {
          ...current,
          ...(action.title !== undefined ? { title: action.title } : {}),
          ...(action.content !== undefined ? { content: action.content } : {}),
          ...(action.category !== undefined ? { category: action.category } : {}),
          ...(action.favorite !== undefined ? { favorite: action.favorite } : {}),
          ...(action.pinned !== undefined ? { pinned: action.pinned } : {}),
          ...(action.archived !== undefined ? { archived: action.archived } : {}),
          updatedAt: new Date().toISOString(),
        };
        const index = nextNotes.findIndex((note) => note.id === action.noteId);
        if (index >= 0) nextNotes[index] = updated;
        changedNotes.set(updated.id, updated);
        if (noteEditorOpen && currentDraftId === updated.id) {
          setNoteDraft({
            title: updated.title,
            content: updated.content,
            category: updated.category,
            color: updated.color,
            createdAt: updated.createdAt ?? updated.updatedAt,
            coverImage: updated.coverImage ?? "",
            tags: updated.tags ?? [],
            favorite: updated.favorite,
            pinned: updated.pinned,
            archived: updated.archived,
            notebookId: updated.notebookId ?? "",
          });
          setEditingNote(updated);
          setSaveStatus("Saved");
        }
        continue;
      }

      for (const proposedTask of action.tasks) {
        if (proposedTask.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(proposedTask.dueDate)) {
          throw new Error("Gemini returned an invalid task date, so no changes were saved.");
        }
        const task: Task = {
          id: makeId(),
          title: proposedTask.title,
          dueDate: proposedTask.dueDate,
          priority: proposedTask.priority,
          completed: false,
        };
        nextTasks.unshift(task);
        createdTasks.push(task);
      }
    }

    const firestore = db;
    if (user && firestore) {
      const batch = writeBatch(firestore);
      changedNotes.forEach((note) => batch.set(doc(firestore, "users", user.uid, "notes", note.id), note));
      createdTasks.forEach((task) => batch.set(doc(firestore, "users", user.uid, "tasks", task.id), task));
      if (changedNotes.size || createdTasks.length) await batch.commit();
    } else {
      if (changedNotes.size) {
        localStorage.setItem(localStorageKey(null, "notes"), JSON.stringify(nextNotes));
      }
      if (createdTasks.length) {
        localStorage.setItem(localStorageKey(null, "tasks"), JSON.stringify(nextTasks));
      }
    }

    if (changedNotes.size) setNotes(nextNotes);
    if (createdTasks.length) setTasks(nextTasks);
    return { notes: changedNotes.size, tasks: createdTasks.length };
  };

  const runAssistant = async (prompt: string) => {
    const requestText = prompt.trim();
    if (!requestText || assistantBusy) return;
    const localAiTest = process.env.NODE_ENV === "development" && !isFirebaseConfigured;
    if ((!user || !auth) && !localAiTest) {
      if (auth) leaveEditor(() => router.push("/"));
      else showNotice("Gemini is unavailable without an account connection.");
      return;
    }
    const currentNoteId = editingNote?.id ?? draftId;
    const contextNotes = [
      ...(noteEditorOpen && currentNoteId
        ? [{
            ...noteDraft,
            id: currentNoteId,
            title: noteDraft.title.trim() || "Untitled note",
            updatedAt: new Date().toISOString(),
          } as Note]
        : []),
      ...notes.filter((note) => note.id !== currentNoteId),
    ].slice(0, 20).map((note) => ({
      id: note.id,
      title: note.title.slice(0, 240),
      content: note.content.slice(0, 6_000),
      category: categories.includes(note.category) ? note.category : "Personal",
      archived: note.archived,
    }));
    const contextTasks = tasks.slice(0, 40).map((task) => ({
      id: task.id,
      title: task.title.slice(0, 300),
      dueDate: task.dueDate,
      priority: task.priority,
      completed: task.completed,
    }));

    setAssistantBusy(true);
    setAssistantMessages((current) => [...current, { role: "user", text: requestText }]);
    setAssistantText("");
    try {
      const token = !localAiTest && user && auth ? await user.getIdToken() : undefined;
      const response = await fetch("/api/ai", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          action: requestText,
          notes: contextNotes,
          tasks: contextTasks,
          history: activeAssistantHistory.slice(-12).map((message) => ({
            role: message.role,
            text: message.text.slice(0, 3_000),
          })),
        }),
      });
      const payload = (await response.json()) as {
        message?: string;
        actions?: AiAction[];
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error ?? "AI request failed.");
      if (!payload.message || !Array.isArray(payload.actions)) {
        throw new Error("Gemini returned an invalid action plan.");
      }
      const proposals = payload.actions.filter((action) => action.type === "propose_table" || action.type === "propose_calendar");
      if (proposals.length > 1) throw new Error("Gemini returned more than one proposal. Please ask for one table or schedule at a time.");
      const proposal = proposals[0];
      if (proposal && payload.actions.length !== 1) {
        throw new Error("Gemini mixed a proposal with other workspace changes. Nothing was saved; please ask for one proposal at a time.");
      }
      if (proposal?.type === "propose_table") {
        if (proposal.rows.some((row) => row.length !== proposal.headers.length)) throw new Error("The generated table has inconsistent columns and was not saved.");
        const quoteCell = (value: string) => value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
        const markdown = `### ${quoteCell(proposal.title)}\n\n<!-- table-style: modern -->\n| ${proposal.headers.map(quoteCell).join(" | ")} |\n| ${proposal.headers.map(() => "---").join(" | ")} |${proposal.rows.map((row) => `\n| ${row.map(quoteCell).join(" | ")} |`).join("")}`;
        setPendingAiProposal({ type: "table", title: proposal.title, markdown, request: requestText });
      } else if (proposal?.type === "propose_calendar") {
        if (proposal.events.some((event) => !Number.isFinite(new Date(event.startAt).getTime()) || new Date(event.endAt) <= new Date(event.startAt))) {
          throw new Error("Gemini proposed an invalid event time. No events were saved.");
        }
        setPendingAiProposal({ type: "calendar", events: proposal.events, request: requestText });
      }
      const result = await applyAiActions(payload.actions.filter((action) => action.type !== "propose_table" && action.type !== "propose_calendar"));
      const completedActions = [
        result.notes ? `${result.notes} note change${result.notes === 1 ? "" : "s"}` : "",
        result.tasks ? `${result.tasks} task${result.tasks === 1 ? "" : "s"} added` : "",
      ].filter(Boolean);
      const proposalNotice = proposal ? "\n\nA proposal is ready for review. Nothing has been saved yet." : "";
      const assistantReply = completedActions.length
        ? `${payload.message}\n\n${completedActions.join(" · ")}${proposalNotice}`
        : `${payload.message}${proposalNotice}`;
      setAssistantMessages((current) => [...current, { role: "assistant", text: assistantReply }]);
    } catch (error) {
      const message = error instanceof Error ? error.message : "AI request failed.";
      setAssistantMessages((current) => [...current, { role: "assistant", text: message }]);
    } finally {
      setAssistantBusy(false);
    }
  };

  const insertAiTableIntoNote = () => {
    if (pendingAiProposal?.type !== "table" || !noteEditorOpen) {
      showNotice("Open a note first, then choose Insert into current note.");
      return;
    }
    insertAtCursor(`\n${pendingAiProposal.markdown}\n`);
    setPendingAiProposal(null);
    showNotice("The reviewed table was inserted into your note.");
  };

  const saveAiTableAsNewNote = async () => {
    if (pendingAiProposal?.type !== "table" || proposalSaving) return;
    setProposalSaving(true);
    const now = new Date().toISOString();
    const note: Note = {
      ...emptyNote,
      id: makeId(),
      title: pendingAiProposal.title.trim() || "AI-generated table",
      content: pendingAiProposal.markdown,
      category: "Study",
      createdAt: now,
      updatedAt: now,
    };
    try {
      if (user && db) await setDoc(doc(db, "users", user.uid, "notes", note.id), note);
      else localStorage.setItem(localStorageKey(null, "notes"), JSON.stringify([note, ...notes]));
      setNotes((current) => [note, ...current]);
      setPendingAiProposal(null);
      showNotice("Reviewed table saved as a new note.");
    } catch {
      showNotice("Could not save the generated table. Your review is still open; try again.");
    } finally {
      setProposalSaving(false);
    }
  };

  const copyAiTable = async () => {
    if (pendingAiProposal?.type !== "table") return;
    try {
      await navigator.clipboard.writeText(pendingAiProposal.markdown);
      showNotice("Table copied as Markdown.");
    } catch {
      showNotice("Could not copy the table. Check clipboard permissions.");
    }
  };

  const exportAiTable = () => {
    if (pendingAiProposal?.type !== "table") return;
    const url = URL.createObjectURL(new Blob([pendingAiProposal.markdown], { type: "text/markdown;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${pendingAiProposal.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").slice(0, 80) || "table"}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
    showNotice("Reviewed table exported as Markdown.");
  };

  const saveAiCalendarProposal = async () => {
    if (pendingAiProposal?.type !== "calendar" || proposalSaving) return;
    const proposalEvents = pendingAiProposal.events.map((event) => ({
      ...event,
      ...(event.allDay ? normalizeAllDayRange(event.startAt, event.endAt) : {}),
    }));
    if (!proposalEvents.length || proposalEvents.some((event) =>
      !event.title.trim() || !Number.isFinite(new Date(event.startAt).getTime()) ||
      !Number.isFinite(new Date(event.endAt).getTime()) || new Date(event.endAt) <= new Date(event.startAt),
    )) {
      showNotice("Review every event title and date range before saving.");
      return;
    }
    setProposalSaving(true);
    const now = new Date().toISOString();
    const proposed: CalendarEvent[] = proposalEvents.map((event) => ({
      ...event,
      id: makeId(),
      title: event.title.trim(),
      category: event.category.trim() || "Personal",
      color: "#8c78ff",
      recurrence: "none",
      reminderMinutes: 0,
      ...(editingNote?.id || draftId ? { noteId: editingNote?.id ?? draftId ?? undefined } : {}),
      createdAt: now,
      updatedAt: now,
    }));
    const next = [...proposed, ...calendarEvents];
    try {
      const firestore = db;
      if (user && firestore) {
        const batch = writeBatch(firestore);
        proposed.forEach((event) => batch.set(doc(firestore, "users", user.uid, "calendarEvents", event.id), event));
        await batch.commit();
      } else {
        localStorage.setItem(localStorageKey(null, "calendarEvents"), JSON.stringify(next));
      }
      setCalendarEvents(next);
      setPendingAiProposal(null);
      showNotice(`${proposed.length} reviewed calendar event${proposed.length === 1 ? "" : "s"} saved.`);
    } catch {
      showNotice("Could not save the generated events. Nothing was added; review remains open.");
    } finally {
      setProposalSaving(false);
    }
  };

  const saveAdminLimits = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || !auth || !adminTargetUid.trim()) return;
    const dailyLimit = adminDailyLimit ? Number(adminDailyLimit) : null;
    const monthlyLimit = adminMonthlyLimit ? Number(adminMonthlyLimit) : null;
    if ((dailyLimit !== null && (!Number.isSafeInteger(dailyLimit) || dailyLimit <= 0)) ||
      (monthlyLimit !== null && (!Number.isSafeInteger(monthlyLimit) || monthlyLimit <= 0))) {
      showNotice("Limits must be positive whole numbers, or blank to use the application default.");
      return;
    }

    setAdminLimitsBusy(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/admin/ai-usage", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ uid: adminTargetUid.trim(), dailyLimit, monthlyLimit }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not update AI limits.");

      const refresh = await fetch("/api/admin/ai-usage", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const usage = (await refresh.json()) as AdminAiUsage & { error?: string };
      if (!refresh.ok) throw new Error(usage.error ?? "Limits saved, but usage could not be refreshed.");
      setAdminAiUsage(usage);
      setAdminAiUsageError("");
      showNotice("AI usage limits updated.");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Could not update AI limits.");
    } finally {
      setAdminLimitsBusy(false);
    }
  };

  const saveEditorSelection = () => {
    const editor = editorBodyRef.current;
    const selection = window.getSelection();
    if (!editor || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (editor.contains(range.commonAncestorContainer)) savedEditorSelectionRef.current = range.cloneRange();
  };

  const restoreEditorSelection = () => {
    const editor = editorBodyRef.current;
    if (!editor) return null;
    editor.focus();
    const selection = window.getSelection();
    if (!selection) return null;
    selection.removeAllRanges();
    const savedRange = savedEditorSelectionRef.current;
    if (savedRange && editor.contains(savedRange.commonAncestorContainer)) {
      selection.addRange(savedRange);
      return selection;
    }
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    selection.addRange(range);
    return selection;
  };

  const getSelectedTable = () => {
    const range = savedEditorSelectionRef.current;
    const anchor = range?.commonAncestorContainer;
    const element = anchor instanceof HTMLElement ? anchor : anchor?.parentElement;
    const fromSelection = element?.closest<HTMLElement>(".note-table-wrap") ?? null;
    if (fromSelection?.isConnected) selectedTableRef.current = fromSelection;
    return selectedTableRef.current?.isConnected ? selectedTableRef.current : null;
  };

  const syncEditorAfterTableEdit = () => {
    const editor = editorBodyRef.current;
    if (!editor) return;
    decorateTableFormulas(editor);
    const content = editorHtmlToMarkdown(editor);
    lastEditorMarkdownRef.current = content;
    setSaveStatus("Unsaved changes");
    setNoteDraft((current) => ({ ...current, content }));
  };

  const updateSelectedTable = (operation: "add-row" | "add-column" | "delete-row" | "delete-column" | "sort" | "filter" | "duplicate" | "delete" | "resize" | "formula" | "export") => {
    const wrapper = getSelectedTable();
    const table = wrapper?.querySelector("table");
    if (!wrapper || !table) {
      showNotice("Select a cell in a table first.");
      return;
    }
    const selection = savedEditorSelectionRef.current;
    const anchor = selection?.commonAncestorContainer;
    const cell = (anchor instanceof HTMLElement ? anchor : anchor?.parentElement)?.closest<HTMLTableCellElement>("td, th");
    const currentCellIndex = cell?.cellIndex ?? 0;
    if (operation === "add-row") {
      const row = table.insertRow();
      Array.from(table.rows[0]?.cells ?? []).forEach(() => row.insertCell());
    } else if (operation === "add-column") {
      Array.from(table.rows).forEach((row, index) => {
        const newCell = document.createElement(index === 0 && table.tHead?.contains(row) ? "th" : "td");
        newCell.innerHTML = "<br>";
        row.insertBefore(newCell, row.cells[currentCellIndex + 1] ?? null);
      });
    } else if (operation === "delete-row") {
      if (!cell) { showNotice("Place the cursor in the row you want to delete."); return; }
      if (table.rows.length <= 2) { showNotice("A table needs a header and at least one data row."); return; }
      cell.parentElement?.remove();
    } else if (operation === "delete-column") {
      if ((table.rows[0]?.cells.length ?? 0) <= 1) { showNotice("A table needs at least one column."); return; }
      Array.from(table.rows).forEach((row) => row.cells[currentCellIndex]?.remove());
    } else if (operation === "sort") {
      const header = table.rows[0]?.cells[currentCellIndex]?.textContent?.trim() || "this column";
      const rows = Array.from(table.tBodies[0]?.rows ?? []);
      rows.sort((a, b) => (a.cells[currentCellIndex]?.textContent ?? "").localeCompare(b.cells[currentCellIndex]?.textContent ?? "", undefined, { numeric: true, sensitivity: "base" }));
      rows.forEach((row) => table.tBodies[0]?.append(row));
      showNotice(`Sorted by ${header}.`);
    } else if (operation === "filter") {
      const value = window.prompt("Show rows containing this text (leave blank to clear the filter):");
      if (value === null) return;
      Array.from(table.tBodies[0]?.rows ?? []).forEach((row) => {
        row.hidden = Boolean(value.trim()) && !row.textContent?.toLowerCase().includes(value.trim().toLowerCase());
      });
      showNotice(value.trim() ? "Table filter applied. Clear it with the Filter button." : "Table filter cleared.");
    } else if (operation === "duplicate") {
      const clone = wrapper.cloneNode(true) as HTMLElement;
      wrapper.after(clone);
      selectedTableRef.current = clone;
    } else if (operation === "delete") {
      if (!window.confirm("Delete this table from the note?")) return;
      wrapper.remove();
      selectedTableRef.current = null;
    } else if (operation === "resize") {
      const width = window.prompt("Column width in pixels (80–600):", String(Math.max(100, Math.round(cell?.getBoundingClientRect().width ?? 140))));
      if (width === null) return;
      const pixels = Number(width);
      if (!Number.isInteger(pixels) || pixels < 80 || pixels > 600) { showNotice("Enter a whole-number width from 80 to 600."); return; }
      Array.from(table.rows).forEach((row) => {
        if (row.cells[currentCellIndex]) row.cells[currentCellIndex].style.width = `${pixels}px`;
      });
    } else if (operation === "formula") {
      const formula = window.prompt("Formula: =SUM(B2:B5), =AVERAGE(B2:B5), =MIN(B2:B5), =MAX(B2:B5), or =COUNT(B2:B5)");
      if (!formula) return;
      if (!/^=(SUM|AVERAGE|MIN|MAX|COUNT)\([A-Z]+\d+:[A-Z]+\d+\)$/i.test(formula.trim())) { showNotice("That formula is not supported. Use a range such as =SUM(B2:B5)."); return; }
      if (!cell) { showNotice("Place the cursor in the cell where the formula should go."); return; }
      cell.textContent = formula.trim().toUpperCase();
    } else if (operation === "export") {
      const csv = Array.from(table.rows).map((row) => Array.from(row.cells).map((item) => `"${(item.textContent ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "note-table.csv";
      anchor.click();
      URL.revokeObjectURL(url);
      showNotice("Table exported as CSV.");
      return;
    }
    syncEditorAfterTableEdit();
  };

  const runEditorCommand = (command: string, value?: string) => {
    restoreEditorSelection();
    document.execCommand(command, false, value);
    saveEditorSelection();
    setSaveStatus("Unsaved changes");
    if (editorBodyRef.current) {
      const content = editorHtmlToMarkdown(editorBodyRef.current);
      lastEditorMarkdownRef.current = content;
      setNoteDraft((current) => ({ ...current, content }));
    }
  };

  const formatSelection = (prefix: string) => {
    const commands: Record<string, string> = {
      "**": "bold",
      "_": "italic",
      "__": "underline",
      "~~": "strikeThrough",
      "`": "insertHTML",
      "==": "hiliteColor",
    };
    if (prefix === "`") runEditorCommand("insertHTML", `<code>${escapeHtml(window.getSelection()?.toString() ?? "")}</code>`);
    else if (prefix === "==") runEditorCommand(commands[prefix], "#fff1a8");
    else runEditorCommand(commands[prefix]);
  };

  const applyTextColor = (color: string) => {
    if (/^#[\da-fA-F]{6}$/.test(color)) runEditorCommand("foreColor", color);
  };

  const formatList = () => runEditorCommand("insertUnorderedList");

  const formatStructuredList = (prefix: "- [ ] " | "1. ") => {
    if (prefix === "1. ") {
      runEditorCommand("insertOrderedList");
      return;
    }
    const selected = window.getSelection()?.toString().trim() ?? "";
    const items = (selected ? selected.split(/\r?\n/) : [""]).map((line) => `<li><input type="checkbox" contenteditable="false"> ${escapeHtml(line)}</li>`).join("");
    insertEditorHtml(`<ul>${items}</ul>`);
  };

  const prefixSelectedLines = (prefix: string) => {
    const block = prefix === "# " ? "h2" : prefix === "## " ? "h3" : prefix === "### " ? "h4" : "blockquote";
    runEditorCommand("formatBlock", block);
  };

  const insertEditorHtml = (html: string) => {
    restoreEditorSelection();
    document.execCommand("insertHTML", false, html);
    saveEditorSelection();
    setSaveStatus("Unsaved changes");
    if (editorBodyRef.current) {
      const content = editorHtmlToMarkdown(editorBodyRef.current);
      lastEditorMarkdownRef.current = content;
      setNoteDraft((current) => ({ ...current, content }));
    }
  };

  const insertAtCursor = (markdown: string) => {
    insertEditorHtml(markdownToEditorHtml(markdown));
    editorBodyRef.current?.closest(".note-editor")?.querySelectorAll(".editor-table-menu[open]").forEach((menu) => menu.removeAttribute("open"));
  };

  const insertCustomTable = () => {
    const rowCount = Number(window.prompt("How many data rows? (1–30)", "3"));
    if (rowCount === 0 || !Number.isInteger(rowCount) || rowCount < 1 || rowCount > 30) {
      showNotice("Choose between 1 and 30 data rows.");
      return;
    }
    const columnCount = Number(window.prompt("How many columns? (1–15)", "3"));
    if (columnCount === 0 || !Number.isInteger(columnCount) || columnCount < 1 || columnCount > 15) {
      showNotice("Choose between 1 and 15 columns.");
      return;
    }
    insertAtCursor(insertStyledTable("modern", undefined, rowCount, columnCount));
  };

  const handleEditorKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if ((event.ctrlKey || event.metaKey) && ["b", "i", "u"].includes(event.key.toLowerCase())) {
      event.preventDefault();
      formatSelection(event.key.toLowerCase() === "b" ? "**" : event.key.toLowerCase() === "i" ? "_" : "__");
      return;
    }
    if (event.key !== "Enter") return;
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const node = range?.startContainer;
    if (!range || node?.nodeType !== Node.TEXT_NODE || range.startOffset === 0) return;
    const beforeCaret = node.textContent?.slice(0, range.startOffset) ?? "";
    const command = /^\/(?:h1|h2|h3|todo|quote|code|table|hr)$/.exec(beforeCaret)?.[0];
    if (!command) return;
    event.preventDefault();
    const replacements: Record<string, string> = {
      "/h1": "<h2><br></h2>",
      "/h2": "<h3><br></h3>",
      "/h3": "<h4><br></h4>",
      "/todo": "<ul><li><input type=\"checkbox\" contenteditable=\"false\"> </li></ul>",
      "/quote": "<blockquote><p><br></p></blockquote>",
      "/code": "<pre><code><br></code></pre>",
      "/table": markdownToEditorHtml(insertStyledTable("modern")),
      "/hr": "<hr>",
    };
    range.setStart(node, range.startOffset - command.length);
    range.deleteContents();
    selection?.removeAllRanges();
    selection?.addRange(range);
    savedEditorSelectionRef.current = range.cloneRange();
    insertEditorHtml(replacements[command]);
  };

  const insertMarkdownLink = (image = false) => {
    const url = window.prompt(image ? "Enter the image URL:" : "Enter the link URL:");
    if (!url?.trim()) return;
    if (!/^https?:\/\//i.test(url.trim())) {
      showNotice("Use a full http:// or https:// URL.");
      return;
    }
    restoreEditorSelection();
    const selection = window.getSelection();
    const selected = selection?.toString() ?? "";
    if (image) {
      insertEditorHtml(`<img class="note-preview-image" src="${escapeHtml(url.trim())}" alt="${escapeHtml(selected || "Image")}">`);
    } else if (selected) {
      runEditorCommand("createLink", url.trim());
    } else {
      insertEditorHtml(`<a href="${escapeHtml(url.trim())}" target="_blank" rel="noopener noreferrer">${escapeHtml(url.trim())}</a>`);
    }
  };

  const wordCount = noteDraft.content.trim() ? noteDraft.content.trim().split(/\s+/).length : 0;
  const characterCount = noteDraft.content.length;
  const readingMinutes = Math.max(1, Math.ceil(wordCount / 220));

  const captureCategory = categories.includes(activeCategory) ? activeCategory : "Personal";

  const openQuickAdd = (kind: QuickAddKind) => leaveEditor(() => {
    setQuickAdd({ kind, id: makeId(), notebookId: activeView === "Notes" && activeNotebookId !== "all" ? activeNotebookId : "" });
  });

  const saveQuickAdd = async ({ kind, title, content, notebookId }: QuickAddValues) => {
    if (!quickAdd || !dataLoaded) return "The workspace is still loading. Try again in a moment.";
    if (notebookId && !notebooks.some((notebook) => notebook.id === notebookId)) return "Choose an available notebook.";
    const owner = user?.uid ?? null;
    const name = title.trim();
    if (kind === "notebook" && notebooks.some((item) => item.id !== quickAdd.id && item.name.toLowerCase() === name.toLowerCase())) {
      return "A notebook with that name already exists.";
    }

    try {
      if (kind === "notebook") {
        const notebook = { id: quickAdd.id, name, ...(notebookId ? { parentId: notebookId } : {}) };
        if (owner && db) {
          const notebookCollection = collection(db, "users", owner, "notebooks");
          if (hasUnsavedDefaultNotebooks.current) {
            const batch = writeBatch(db);
            notebooks.forEach((item) => batch.set(doc(notebookCollection, item.id), item));
            batch.set(doc(notebookCollection, notebook.id), notebook);
            await batch.commit();
            if (workspaceOwnerRef.current === owner) hasUnsavedDefaultNotebooks.current = false;
          } else {
            await setDoc(doc(notebookCollection, notebook.id), notebook);
          }
        } else {
          const saved = localStorage.getItem("notely:local:notebooks");
          const current = saved ? JSON.parse(saved) as Notebook[] : notebooks;
          localStorage.setItem("notely:local:notebooks", JSON.stringify([...current.filter((item) => item.id !== notebook.id), notebook]));
        }
        if (workspaceOwnerRef.current !== owner) return "The active account changed. Reopen the form to continue.";
        setNotebooks((current) => [...current.filter((item) => item.id !== notebook.id), notebook]);
      } else {
        const now = new Date().toISOString();
        const note: Note = { ...emptyNote, id: quickAdd.id, title: name, content: content.trim(), category: captureCategory, notebookId, createdAt: now, updatedAt: now };
        await writeNote(owner, note);
        if (workspaceOwnerRef.current !== owner) return "The active account changed. Reopen the form to continue.";
        setNotes((current) => [note, ...current.filter((item) => item.id !== note.id)]);
      }
      showNotice(kind === "note" ? "Note saved." : "Notebook created.");
      return null;
    } catch {
      return kind === "note" ? "Could not save the note. Try again." : "Could not create the notebook. Try again.";
    }
  };

  const openNewNote = ({ title, content, notebookId }: QuickAddValues) => {
    setEditingNote(null);
    setNoteEditorOpen(true);
    setFullScreenEditor(false);
    lastEditorMarkdownRef.current = null;
    savedEditorSelectionRef.current = null;
    setDraftId(quickAdd?.id ?? makeId());
    setNoteDraft({
      ...emptyNote,
      title,
      content,
      category: captureCategory,
      notebookId,
    });
    setSaveStatus(title.trim() || content.trim() ? "Unsaved changes" : "Ready to write");
    if (!categories.includes(activeCategory)) setActiveCategory("All notes");
    setActiveNotebookId(notebookId || "all");
    setActiveView("Notes");
    setMobileMenuOpen(false);
  };

  const openExistingNote = (note: Note) => {
    setEditingNote(note);
    setNoteEditorOpen(true);
    setFullScreenEditor(false);
    lastEditorMarkdownRef.current = null;
    savedEditorSelectionRef.current = null;
    setDraftId(null);
    setSaveStatus("Saved");
    setNoteDraft({
      title: note.title,
      content: note.content,
      category: note.category,
      color: note.color,
      createdAt: note.createdAt ?? note.updatedAt,
      coverImage: note.coverImage ?? "",
      tags: note.tags ?? [],
      favorite: note.favorite,
      pinned: note.pinned,
      archived: note.archived ?? false,
      notebookId: note.notebookId ?? "",
    });
  };

  const openNoteInWorkspace = (note: Note) => leaveEditor(() => {
    setActiveCategory(note.category);
    setActiveNotebookId(note.notebookId || "all");
    setActiveView("Notes");
    setMobileMenuOpen(false);
    openExistingNote(note);
  });

  const openNotesScope = (category: string, notebookId = "all") => {
    leaveEditor(() => {
      setActiveView("Notes");
      setActiveCategory(category);
      setActiveNotebookId(notebookId);
      setSelectedNoteIds([]);
      setSelectingNotes(false);
      closeEditor();
      setMobileMenuOpen(false);
    });
  };

  const setCategoryView = (category: string) => openNotesScope(category);
  const setNotebookView = (notebookId: string) => openNotesScope("All notes", notebookId);

  const openWorkspaceView = (view: string) => {
    leaveEditor(() => {
      if (view === "Trash" || view === "Archived") {
        setActiveCategory("All notes");
        setActiveNotebookId("all");
        closeEditor();
      }
      setActiveView(view);
      setMobileMenuOpen(false);
    });
  };

  const notesScopeTitle = activeNotebookId === "all"
    ? activeCategory
    : notebooks.find((notebook) => notebook.id === activeNotebookId)?.name ?? "Notes";
  const workspaceNotes = notes.filter((note) => !note.trashed && !note.archived);
  const hasNoteFilter = Boolean(query.trim() || tagFilter);
  const hasNotesInScope = workspaceNotes.some((note) =>
    (activeNotebookId === "all" || note.notebookId === activeNotebookId) &&
    (activeCategory === "All notes" || (activeCategory === "Favorites" ? note.favorite : note.category === activeCategory)),
  );
  const emptyNotesTitle = !dataLoaded
    ? "Loading notes…"
    : hasNoteFilter && !visibleNotes.length
      ? "No matching notes"
      : activeCategory === "Favorites"
        ? "No favorites yet"
        : "No notes yet";
  const clearNoteFilters = () => {
    setQuery("");
    setTagFilter("");
  };

  const completedTasks = tasks.filter((task) => task.completed).length;
  const pendingTasks = tasks.filter((task) => !task.completed);
  const scheduledTasks = tasks.filter((task) => /^\d{4}-\d{2}-\d{2}$/.test(task.dueDate)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const matchingCalendarEvents = calendarEvents.filter((event) =>
    `${event.title} ${event.description} ${event.category} ${event.location}`.toLowerCase().includes(calendarSearch.toLowerCase()),
  );
  const monthStart = new Date(calendarDate.getFullYear(), calendarDate.getMonth(), 1);
  const monthGridStart = new Date(monthStart);
  monthGridStart.setDate(monthStart.getDate() - monthStart.getDay());
  const calendarDays = Array.from({ length: 42 }, (_, index) => {
    const day = new Date(monthGridStart);
    day.setDate(monthGridStart.getDate() + index);
    return day;
  });
  const weekStart = new Date(calendarDate);
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - weekStart.getDay());
  const visibleCalendarDays = calendarView === "day"
    ? [new Date(calendarDate.getFullYear(), calendarDate.getMonth(), calendarDate.getDate())]
    : calendarView === "week"
      ? Array.from({ length: 7 }, (_, index) => {
          const date = new Date(weekStart);
          date.setDate(weekStart.getDate() + index);
          return date;
        })
      : calendarDays;
  const calendarOccurrences = activeView === "Calendar" && calendarView === "agenda"
    ? Array.from({ length: 90 }, (_, index) => {
        const day = new Date(calendarDate);
        day.setHours(0, 0, 0, 0);
        day.setDate(day.getDate() + index);
        return matchingCalendarEvents
          .filter((event) => calendarEventOccursOn(event, day))
          .map((event) => ({ event, day }));
      }).flat().sort((a, b) => a.day.getTime() - b.day.getTime() || a.event.startAt.localeCompare(b.event.startAt))
    : [];
  const aiTablePreviewRows = pendingAiProposal?.type === "table"
    ? pendingAiProposal.markdown.split(/\r?\n/).filter((line) => line.trim().startsWith("|") && !isMarkdownTableSeparator(line)).map(splitMarkdownTableRow)
    : [];
  const aiCalendarConflicts = pendingAiProposal?.type === "calendar"
    ? pendingAiProposal.events.flatMap((event, index) => {
        const start = new Date(event.startAt).getTime();
        const end = new Date(event.endAt).getTime();
        const existing = calendarEvents.some((other) => start < new Date(other.endAt).getTime() && new Date(other.startAt).getTime() < end);
        const proposed = pendingAiProposal.events.slice(index + 1).some((other) => start < new Date(other.endAt).getTime() && new Date(other.startAt).getTime() < end);
        return existing || proposed ? [event.title || `Event ${index + 1}`] : [];
      })
    : [];

  if (!canOpenWorkspace) return <main className="workspace-gate"><p role="status">Opening NexNote…</p></main>;

  const overview = activeView === "Overview";
  const photoTint = Math.max(12, 100 - backgroundSettings.brightness);
  const photoOverlay = `color-mix(in srgb, var(--journal-night) ${photoTint}%, transparent)`;

  return (
    <div className={`app-shell${overview ? " overview-app-shell" : activeView === "Notes" ? " notes-app-shell" : ""}`} data-background-mode={backgroundSettings.image ? "image" : backgroundSettings.preset} style={{
      backgroundImage: backgroundSettings.image
        ? `linear-gradient(${photoOverlay}, ${photoOverlay}), url("${backgroundSettings.image}")`
        : backgroundSettings.preset === "solid"
          ? "none"
          : backgroundPresets[backgroundSettings.preset] ?? backgroundPresets.midnight,
    }}>
      {mobileMenuOpen && <button className="navigation-scrim" type="button" aria-label="Close navigation" onClick={() => setMobileMenuOpen(false)} />}
      <aside id="workspace-navigation" className={`sidebar ${mobileMenuOpen ? "sidebar-open" : ""}`} onKeyDown={(event) => {
        if (event.key === "Escape") setMobileMenuOpen(false);
      }}>
        <div className="brand-row">
          <button type="button" className="brand-home" onClick={() => setCategoryView("All notes")} aria-label="Open all notes">
            <span className="brand-mark"><BookOpen size={20} strokeWidth={1.75} /></span>
            <span className="brand-name">NexNote</span>
          </button>
          <button className="icon-button mobile-close" onClick={() => setMobileMenuOpen(false)} aria-label="Close menu"><X size={19} /></button>
        </div>

        <nav className="side-nav" aria-label="Main navigation">
          <p className="nav-heading">Workspace</p>
          <button className={`nav-item ${activeView === "Overview" ? "selected" : ""}`} aria-current={activeView === "Overview" ? "page" : undefined} onClick={() => openWorkspaceView("Overview")}><LayoutDashboard size={17} /> Overview</button>
          <button className={`nav-item ${activeView === "Notes" && activeCategory === "All notes" && activeNotebookId === "all" ? "selected" : ""}`} aria-current={activeView === "Notes" && activeCategory === "All notes" && activeNotebookId === "all" ? "page" : undefined} onClick={() => setCategoryView("All notes")}><FileText size={17} /> All notes <span className="nav-count">{workspaceNotes.length}</span></button>
          <button className={`nav-item ${activeView === "Notes" && activeCategory === "Favorites" ? "selected" : ""}`} aria-current={activeView === "Notes" && activeCategory === "Favorites" ? "page" : undefined} onClick={() => setCategoryView("Favorites")}><Star size={17} /> Favorites</button>
          <button className={`nav-item ${activeView === "Tasks" ? "selected" : ""}`} aria-current={activeView === "Tasks" ? "page" : undefined} onClick={() => openWorkspaceView("Tasks")}><ListTodo size={17} /> Tasks{pendingTasks.length > 0 && <span className="nav-count">{pendingTasks.length}</span>}</button>
          <button className={`nav-item ${activeView === "Calendar" ? "selected" : ""}`} aria-current={activeView === "Calendar" ? "page" : undefined} onClick={() => openWorkspaceView("Calendar")}><CalendarDays size={17} /> Calendar</button>

          <div className="nav-section">
            <div className="nav-heading-row"><p className="nav-heading">Notebooks</p><button className="tiny-button" onClick={() => openQuickAdd("notebook")} aria-label="Create notebook" title="Create notebook"><Plus size={17} /></button></div>
            {notebooks.map((notebook, index) => (
              <div key={notebook.id} className="notebook-nav-row" style={{ paddingInlineStart: notebook.parentId ? 14 : 0 }}>
                <button className={`nav-item category-item ${activeView === "Notes" && activeNotebookId === notebook.id ? "selected" : ""}`} aria-current={activeView === "Notes" && activeNotebookId === notebook.id ? "page" : undefined} onClick={() => setNotebookView(notebook.id)} title={notebook.name}>
                  <span className={`category-dot ${["dot-lilac", "dot-green", "dot-orange", "dot-yellow"][index % 4]}`} />
                  <span className="notebook-name">{notebook.name}</span>
                </button>
                <button type="button" className="tiny-button notebook-action" aria-label={`Rename ${notebook.name}`} title="Rename notebook" onClick={() => void renameNotebook(notebook)}><Pencil size={13} /></button>
                <button type="button" className="tiny-button notebook-action" aria-label={`Delete ${notebook.name}`} title="Delete notebook" onClick={() => void deleteNotebook(notebook)}><Trash2 size={13} /></button>
              </div>
            ))}
          </div>

          <div className="nav-section">
            <p className="nav-heading">Manage</p>
            <button className={`nav-item ${activeView === "Archived" ? "selected" : ""}`} aria-current={activeView === "Archived" ? "page" : undefined} onClick={() => openWorkspaceView("Archived")}><Archive size={17} /> Archive</button>
            <button className={`nav-item ${activeView === "Trash" ? "selected" : ""}`} aria-current={activeView === "Trash" ? "page" : undefined} onClick={() => openWorkspaceView("Trash")}><Trash2 size={17} /> Trash</button>
            {user && <button className={`nav-item ${activeView === "AI usage" ? "selected" : ""}`} aria-current={activeView === "AI usage" ? "page" : undefined} onClick={() => openWorkspaceView("AI usage")}><BarChart3 size={17} /> AI usage</button>}
            {userIsAdmin && <button className={`nav-item ${activeView === "AI administration" ? "selected" : ""}`} aria-current={activeView === "AI administration" ? "page" : undefined} onClick={() => openWorkspaceView("AI administration")}><Sparkles size={17} /> AI administration</button>}
          </div>
        </nav>

        <div className="sidebar-bottom">
          <button className="nav-item settings-nav-item" onClick={() => { setThemeSettingsOpen(true); setMobileMenuOpen(false); }}><Palette size={17} /> Appearance</button>
          <button className="nav-item dark-mode-nav-item" onClick={toggleDarkMode}><Moon size={17} /> {darkMode ? "Light mode" : "Dark mode"}</button>
          <div className="profile-row">
            <span className="profile-avatar">{(user?.displayName || user?.email || "G").slice(0, 1).toUpperCase()}</span>
            <span className="profile-name"><strong>{user?.displayName || user?.email || "Guest workspace"}</strong><small title={user?.email ?? undefined}>{user?.displayName ? user.email : user ? "Cloud workspace" : "Stored on this device"}</small></span>
            {user ? (
              <button className="icon-button profile-action" onClick={exitWorkspace} aria-label="Sign out" title="Sign out"><LogOut size={16} /></button>
            ) : isFirebaseConfigured ? (
              <button className="icon-button profile-action" onClick={() => leaveEditor(() => router.push("/"))} aria-label="Sign in" title="Sign in"><LogIn size={16} /></button>
            ) : (
              <button className="icon-button profile-action" onClick={exitWorkspace} aria-label="Exit guest workspace" title="Exit guest workspace"><LogOut size={16} /></button>
            )}
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-button mobile-menu" onClick={() => setMobileMenuOpen(true)} aria-label="Open menu" aria-controls="workspace-navigation" aria-expanded={mobileMenuOpen}><Menu size={20} /></button>
            <div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} aria-hidden="true" /><strong>{activeView === "Notes" ? notesScopeTitle : activeView === "Archived" ? "Archive" : activeView}</strong></div>
          </div>
          <div className="topbar-actions">
            {activeView === "Notes" && <>
              <label className="search-field">
                <Search size={17} aria-hidden="true" />
                <input type="search" aria-label="Search notes" ref={searchInputRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search notes" />
                {!query && <kbd>Ctrl / ⌘ K</kbd>}
              </label>
              <details className="workspace-tools-menu">
                <summary aria-label="Note tools" title="Filter, import, and export notes"><SlidersHorizontal size={16} /><span>Tools</span>{tagFilter && <span className="filter-active-dot" />}</summary>
                <div className="workspace-tools-popover">
                  <label>Filter by tag<select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}><option value="">All tags</option>{[...new Set(workspaceNotes.flatMap((note) => note.tags ?? []))].sort().map((tag) => <option key={tag}>{tag}</option>)}</select></label>
                  <button type="button" className="button button-secondary" onClick={() => importInputRef.current?.click()}><Upload size={15} /> Import Markdown or text</button>
                  <label>Export notes<select defaultValue="" onChange={(event) => { if (event.target.value) downloadNotes(event.target.value as "md" | "txt" | "html" | "pdf"); event.target.value = ""; }}><option value="">Choose format…</option><option value="md">Markdown</option><option value="txt">TXT</option><option value="html">HTML</option><option value="pdf">PDF</option></select></label>
                </div>
              </details>
              <input hidden ref={importInputRef} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" onChange={(event) => void importNoteFile(event)} />
            </>}
            <button className={`button gemini-topbar-button ${mobileGeminiOpen ? "active" : ""}`} onClick={() => setMobileGeminiOpen((open) => !open)} aria-label={mobileGeminiOpen ? "Close Gemini assistant" : "Open Gemini assistant"} title={mobileGeminiOpen ? "Close Gemini" : "Open Gemini"} aria-expanded={mobileGeminiOpen}><Sparkles size={16} /><span>Gemini</span></button>
            {activeView === "Notes" && <button className="button button-primary notes-new-button" onClick={() => openQuickAdd("note")}><Plus size={17} /> New note</button>}
          </div>
        </header>

        <div className="content-wrap">
          {activeView === "Overview" && (
            <WorkspaceOverview
              notes={workspaceNotes}
              tasks={tasks}
              events={calendarEvents}
              loaded={dataLoaded}
              onNewNote={() => openQuickAdd("note")}
              onOpenNote={openNoteInWorkspace}
              onBrowseNotes={() => setCategoryView("All notes")}
              onBrowseTasks={() => openWorkspaceView("Tasks")}
              onBrowseCalendar={() => openWorkspaceView("Calendar")}
              onOpenEvent={openCalendarEvent}
              onToggleFavorite={(note) => void updateNote(note, { favorite: !note.favorite })}
              onNewTask={createTask}
              onToggleTask={toggleTask}
              onDeleteTask={deleteTask}
            />
          )}

          {activeView === "Notes" && (
            <section className={`notes-workspace${noteEditorOpen ? " has-open-note" : ""}${dataLoaded && !visibleNotes.length && !hasNoteFilter && activeCategory !== "Favorites" ? " empty-workspace" : ""}`}>
              <aside className="note-list-pane" aria-labelledby="notes-list-title">
                <div className="note-list-heading">
                  <div>
                    <h1 id="notes-list-title">{notesScopeTitle}</h1>
                    <p>{visibleNotes.length} {visibleNotes.length === 1 ? "note" : "notes"}</p>
                  </div>
                  {(visibleNotes.length > 0 || selectingNotes) && (
                    <button type="button" className={`icon-button select-notes-button ${selectingNotes ? "active" : ""}`} aria-label="Select notes" aria-pressed={selectingNotes} title={selectingNotes ? "Exit selection" : "Select notes"} onClick={() => {
                      setSelectingNotes(!selectingNotes);
                      setSelectedNoteIds([]);
                    }}><ListChecks size={19} /></button>
                  )}
                </div>
                {tagFilter && <button className="active-note-filter" type="button" onClick={() => setTagFilter("")} aria-label={`Remove tag filter ${tagFilter}`}>{tagFilter}<X size={13} /></button>}
                {selectingNotes && <div className="note-selection-controls">
                  <label className="note-select-all"><input type="checkbox" disabled={!visibleNotes.length} checked={visibleNotes.length > 0 && visibleNotes.every((note) => selectedNoteIds.includes(note.id))} onChange={(event) => setSelectedNoteIds((current) => event.target.checked ? [...new Set([...current, ...visibleNotes.map((note) => note.id)])] : current.filter((id) => !visibleNotes.some((note) => note.id === id)))} /> Select visible</label>
                  {selectedNoteIds.length > 0 && <div className="note-bulk-toolbar"><span>{selectedNoteIds.length} selected</span><button type="button" onClick={() => leaveEditor(() => void trashSelectedNotes())}>Move to Trash</button></div>}
                </div>}
                <div className="note-list-items">
                  {visibleNotes.map((note) => (
                    <div className="note-list-row" key={note.id}>
                      {selectingNotes && <input type="checkbox" className="note-select-checkbox" aria-label={`Select ${note.title || "Untitled note"}`} checked={selectedNoteIds.includes(note.id)} onChange={() => setSelectedNoteIds((current) => current.includes(note.id) ? current.filter((id) => id !== note.id) : [...current, note.id])} />}
                      <button
                        type="button"
                        className={`note-list-item ${editingNote?.id === note.id ? "selected" : ""}`}
                        aria-current={editingNote?.id === note.id ? "true" : undefined}
                        onClick={() => { if (editingNote?.id !== note.id || !noteEditorOpen) leaveEditor(() => openExistingNote(note)); }}
                      >
                        <NoteListIcon note={note} />
                        <span className="note-list-item-copy">
                          <span className="note-list-item-top"><strong dir="auto">{note.title || "Untitled note"}</strong>{note.pinned && <Pin size={13} aria-label="Pinned" />}{note.favorite && <Star size={13} aria-label="Favorite" />}</span>
                          <span className="note-list-item-description" dir="auto">{note.content.replace(/<!--[^]*?-->/g, "").trim() || note.category}</span>
                          <small>{formatUpdated(note.updatedAt)}</small>
                        </span>
                      </button>
                    </div>
                  ))}
                  {!visibleNotes.length && <div className="note-list-empty">
                    <p>{emptyNotesTitle}</p>
                    {hasNoteFilter && <button type="button" className="text-button" onClick={clearNoteFilters}>Clear filters</button>}
                  </div>}
                </div>
              </aside>
              {noteEditorOpen ? (
                <form className={`note-editor inline-note-editor ${fullScreenEditor ? "editor-fullscreen" : ""}`} onSubmit={saveNote}>
                  <div className="editor-top">
                    <button type="button" className="button editor-back-button" onClick={() => leaveEditor(closeEditor)}><ArrowLeft size={17} /> Notes</button>
                    <span className="editor-category"><span className="category-dot dot-lilac" />{noteDraft.category}</span>
                    <div className="editor-controls">
                      <span className={`save-status ${saveStatus === "Not saved" ? "save-error" : ""}`} role="status"><span />{saveStatus === "Saved" ? user ? "Cloud synced" : "Saved on this device" : saveStatus}</span>
                      <button type="button" className={`icon-button editor-action ${noteDraft.favorite ? "is-favorite" : ""}`} onClick={() => { setSaveStatus("Unsaved changes"); setNoteDraft((current) => ({ ...current, favorite: !current.favorite })); }} aria-label="Favorite note" aria-pressed={Boolean(noteDraft.favorite)} title="Favorite note"><Star size={18} fill={noteDraft.favorite ? "currentColor" : "none"} /></button>
                      <details className="editor-menu editor-note-actions">
                        <summary className="icon-button" aria-label="Note actions" title="Note actions"><MoreHorizontal size={20} /></summary>
                        <div className="editor-menu-popover">
                          <button type="button" aria-pressed={Boolean(noteDraft.pinned)} onClick={() => { setSaveStatus("Unsaved changes"); setNoteDraft((current) => ({ ...current, pinned: !current.pinned })); }}><Pin size={15} /> {noteDraft.pinned ? "Unpin note" : "Pin note"}</button>
                          {editingNote && <button type="button" onClick={() => leaveEditor(() => void duplicateNote({ ...editingNote, ...noteDraft }))}><Copy size={15} /> Duplicate note</button>}
                          {editingNote && <button type="button" onClick={() => leaveEditor(() => {
                            void updateNote(editingNote, { ...noteDraft, title: noteDraft.title.trim() || "Untitled note", archived: !noteDraft.archived }).then((updated) => { if (updated && latestDraftRef.current === noteDraft) closeEditor(); });
                          })}><Archive size={15} /> {noteDraft.archived ? "Restore from archive" : "Archive note"}</button>}
                          <button type="button" className="delete-action" onClick={() => {
                            if (!editingNote && !noteDraft.title.trim() && !noteDraft.content.trim()) {
                              closeEditor();
                              return;
                            }
                            leaveEditor(() => {
                              const noteId = editingNote?.id ?? draftId;
                              if (!noteId) return;
                              const now = new Date().toISOString();
                              const note = { ...editingNote, ...noteDraft, id: noteId, title: noteDraft.title.trim() || "Untitled note", createdAt: editingNote?.createdAt ?? now, updatedAt: now };
                              void removeNote(note).then((moved) => { if (moved && latestDraftRef.current === noteDraft) closeEditor(); });
                            });
                          }}><Trash2 size={15} /> Move to Trash</button>
                        </div>
                      </details>
                      <button type="button" className="icon-button editor-expand" onClick={() => setFullScreenEditor((current) => !current)} aria-label={fullScreenEditor ? "Exit full screen" : "Full screen editor"} title={fullScreenEditor ? "Exit full screen" : "Full screen editor"}>{fullScreenEditor ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
                      <button type="button" className="icon-button editor-close" onClick={() => leaveEditor(closeEditor)} aria-label="Close note" title="Close note"><X size={18} /></button>
                    </div>
                  </div>
                  <input ref={noteTitleRef} className="editor-title" aria-label="Note title" dir="auto" value={noteDraft.title} onChange={(event) => { setSaveStatus("Unsaved changes"); setNoteDraft((current) => ({ ...current, title: event.target.value })); }} placeholder="Untitled note" />
                  <div className="editor-toolbar" aria-label="Note formatting" onMouseDown={(event) => { if ((event.target as HTMLElement).closest("button")) event.preventDefault(); }}>
                    <div className="editor-tool-group">
                      <button type="button" aria-label="Undo" title="Undo" onClick={() => runEditorCommand("undo")}><Undo2 size={17} /></button>
                      <button type="button" aria-label="Redo" title="Redo" onClick={() => runEditorCommand("redo")}><Redo2 size={17} /></button>
                    </div>
                    <div className="editor-tool-group">
                      <button type="button" aria-label="Bold" title="Bold" onClick={() => formatSelection("**")}><strong>B</strong></button>
                      <button type="button" aria-label="Italic" title="Italic" onClick={() => formatSelection("_")}><em>I</em></button>
                      <button type="button" aria-label="Underline" title="Underline" onClick={() => formatSelection("__")}><u>U</u></button>
                    </div>
                    <div className="editor-tool-group">
                      <button type="button" aria-label="Bullet list" title="Bullet list" onClick={formatList}>• List</button>
                      <button type="button" aria-label="Checklist" title="Checklist" onClick={() => formatStructuredList("- [ ] ")}><ListChecks size={17} /></button>
                    </div>
                    <div className="editor-tool-group editor-tool-menus">
                      <details className="editor-menu" name="note-format-menu">
                        <summary>Text style <ChevronDown size={13} /></summary>
                        <div className="editor-menu-popover">
                          <button type="button" onClick={() => prefixSelectedLines("# ")}>Heading 1</button>
                          <button type="button" onClick={() => prefixSelectedLines("## ")}>Heading 2</button>
                          <button type="button" onClick={() => prefixSelectedLines("### ")}>Heading 3</button>
                          <button type="button" onClick={() => formatStructuredList("1. ")}><ListOrdered size={15} /> Numbered list</button>
                          <button type="button" onClick={() => prefixSelectedLines("> ")}>Block quote</button>
                          <button type="button" onClick={() => formatSelection("~~")}>Strikethrough</button>
                          <button type="button" onClick={() => formatSelection("`")}>Inline code</button>
                          <button type="button" onClick={() => formatSelection("==")}>Highlight</button>
                          <label className="editor-menu-color">Text color<input type="color" aria-label="Text color" onChange={(event) => applyTextColor(event.target.value)} /></label>
                        </div>
                      </details>
                      <details className="editor-menu editor-insert-menu" name="note-format-menu">
                        <summary>Insert <ChevronDown size={13} /></summary>
                        <div className="editor-menu-popover">
                          <button type="button" onClick={() => insertMarkdownLink()}><Link size={15} /> Link</button>
                          <button type="button" onClick={() => insertMarkdownLink(true)}><ImagePlus size={15} /> Image URL</button>
                          <button type="button" onClick={() => insertAtCursor("\n<!-- nexnote-calendar -->\n")}><CalendarDays size={15} /> Calendar link</button>
                          <button type="button" onClick={() => insertAtCursor("\n---\n")}>Insert divider</button>
                          <details className="editor-table-menu">
                            <summary><Table2 size={15} /> Table styles <ChevronDown size={12} /></summary>
                            <div className="editor-table-options">
                              <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => insertAtCursor(insertStyledTable("modern"))}><span className="table-style-preview table-style-preview-modern" />Modern</button>
                              <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => insertAtCursor(insertStyledTable("striped"))}><span className="table-style-preview table-style-preview-striped" />Striped</button>
                              <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => insertAtCursor(insertStyledTable("bordered"))}><span className="table-style-preview table-style-preview-bordered" />Grid</button>
                              <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => insertAtCursor(insertStyledTable("minimal"))}><span className="table-style-preview table-style-preview-minimal" />Minimal</button>
                              <button type="button" onClick={insertCustomTable}>Custom dimensions…</button>
                            </div>
                          </details>
                          <details className="editor-table-menu editor-template-menu">
                            <summary>Table templates <ChevronDown size={12} /></summary>
                            <div className="editor-table-options">
                              {tableTemplates.map((template) => <button key={template.id} type="button" onClick={() => insertAtCursor(insertStyledTable("modern", template.id))}><span className="table-style-preview table-style-preview-modern" />{template.name}</button>)}
                            </div>
                          </details>
                          <details className="editor-table-menu editor-template-menu">
                            <summary>Edit selected table <ChevronDown size={12} /></summary>
                            <div className="editor-table-options editor-table-action-options">
                              <button type="button" onClick={() => updateSelectedTable("add-row")}>Add row</button>
                              <button type="button" onClick={() => updateSelectedTable("add-column")}>Add column</button>
                              <button type="button" onClick={() => updateSelectedTable("delete-row")}>Delete selected row</button>
                              <button type="button" onClick={() => updateSelectedTable("delete-column")}>Delete selected column</button>
                              <button type="button" onClick={() => updateSelectedTable("sort")}>Sort selected column</button>
                              <button type="button" onClick={() => updateSelectedTable("filter")}>Filter rows</button>
                              <button type="button" onClick={() => updateSelectedTable("formula")}>Insert formula</button>
                              <button type="button" onClick={() => updateSelectedTable("resize")}>Resize selected column</button>
                              <button type="button" onClick={() => updateSelectedTable("duplicate")}>Duplicate table</button>
                              <button type="button" onClick={() => updateSelectedTable("export")}>Export CSV</button>
                              <button type="button" onClick={() => updateSelectedTable("delete")}>Delete table</button>
                            </div>
                          </details>
                        </div>
                      </details>
                    </div>
                  </div>
                  <details className="editor-details">
                    <summary>Note details</summary>
                    <div className="editor-detail-fields">
                      <label>Start from a template<select defaultValue="" onChange={(event) => { if (event.target.value) applyTemplate(event.target.value); event.target.value = ""; }}><option value="">Choose template…</option><optgroup label="Built-in">{builtInTemplates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}</optgroup>{customTemplates.length > 0 && <optgroup label="My templates">{customTemplates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}</optgroup>}</select></label>
                      <button type="button" className="text-button" onClick={() => void saveCurrentAsTemplate()}>Save as template</button>
                      <label>Tags<input key={editingNote?.id ?? draftId ?? ""} defaultValue={(noteDraft.tags ?? []).join(", ")} onChange={(event) => { const tags = [...new Set(event.target.value.split(",").map((tag) => tag.trim()).filter(Boolean))].slice(0, 30); setSaveStatus("Unsaved changes"); setNoteDraft((current) => ({ ...current, tags })); }} placeholder="Add tags separated by commas" /></label>
                      <label>Cover image URL<input value={noteDraft.coverImage ?? ""} onChange={(event) => { setSaveStatus("Unsaved changes"); setNoteDraft((current) => ({ ...current, coverImage: event.target.value.slice(0, 2048) })); }} placeholder="https://…" type="url" /></label>
                      {editingNote?.createdAt && <span className="editor-created-date">Created {new Date(editingNote.createdAt).toLocaleString()}</span>}
                    </div>
                  </details>
                  <div
                    ref={editorBodyRef}
                    className="editor-body note-markdown-preview"
                    contentEditable
                    suppressContentEditableWarning
                    role="textbox"
                    aria-label="Note content"
                    aria-multiline="true"
                    data-placeholder="Start writing…"
                    onKeyDown={handleEditorKeyDown}
                    onKeyUp={saveEditorSelection}
                    onMouseUp={saveEditorSelection}
                    onBlur={saveEditorSelection}
                    onInput={(event) => {
                      saveEditorSelection();
                      decorateTableFormulas(event.currentTarget);
                      const content = editorHtmlToMarkdown(event.currentTarget);
                      lastEditorMarkdownRef.current = content;
                      setSaveStatus("Unsaved changes");
                      setNoteDraft((current) => ({ ...current, content }));
                    }}
                    onClick={(event) => {
                      saveEditorSelection();
                      const target = event.target as HTMLElement;
                      selectedTableRef.current = target.closest<HTMLElement>(".note-table-wrap");
                      if (target.closest(".note-calendar-embed")) {
                        setActiveView("Calendar");
                        return;
                      }
                      if ((event.target as HTMLElement).matches('input[type="checkbox"]')) {
                        const content = editorHtmlToMarkdown(event.currentTarget);
                        lastEditorMarkdownRef.current = content;
                        setSaveStatus("Unsaved changes");
                        setNoteDraft((current) => ({ ...current, content }));
                      }
                    }}
                  />
                  <div className="editor-footer"><div className="editor-classification"><label className="editor-category-control"><span>Category</span><select value={noteDraft.category} onChange={(event) => { setSaveStatus("Unsaved changes"); setNoteDraft((current) => ({ ...current, category: event.target.value })); }}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label><label className="editor-category-control"><span>Notebook</span><select value={noteDraft.notebookId ?? ""} onChange={(event) => { setSaveStatus("Unsaved changes"); setNoteDraft((current) => ({ ...current, notebookId: event.target.value })); }}><option value="">No notebook</option>{notebooks.map((notebook) => <option key={notebook.id} value={notebook.id}>{notebook.name}</option>)}</select></label></div><span className="editor-word-count">{wordCount} words · {characterCount} chars · {readingMinutes} min</span><button type="submit" className="button button-primary" disabled={!dataLoaded || saveStatus === "Saving…"}><Check size={16} /> Save</button></div>
                </form>
              ) : (
                <div className="inline-note-empty">
                  <NotebookArtwork />
                  <h2>{visibleNotes.length ? "Choose a note" : activeCategory === "Favorites" || hasNoteFilter || !dataLoaded ? emptyNotesTitle : "Create your first note"}</h2>
                  <p>{visibleNotes.length ? "Select a note to read or edit it." : activeCategory === "Favorites" && !hasNoteFilter ? "Star a note to find it here." : hasNoteFilter ? "Try a different search or clear your filters." : dataLoaded ? "Start writing or import an existing Markdown or text file." : ""}</p>
                  {dataLoaded && !hasNoteFilter && activeCategory !== "Favorites" && (
                    <div className="empty-note-actions">
                      <button className="button button-primary" onClick={() => openQuickAdd("note")}><Plus size={17} /> New note</button>
                      {!hasNotesInScope && <button className="button button-secondary" type="button" onClick={() => importInputRef.current?.click()}><Upload size={16} /> Import notes</button>}
                    </div>
                  )}
                  {hasNoteFilter && !visibleNotes.length && <button type="button" className="button button-secondary" onClick={clearNoteFilters}>Clear filters</button>}
                </div>
              )}
            </section>
          )}

          {activeView === "Tasks" && <section className="list-view tasks-page"><div className="list-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> YOUR NEXT STEPS</div><h1>Tasks</h1><p>Keep the important things moving forward.</p></div></div><form className="task-add-card" onSubmit={addTask}><Plus size={18} /><input value={newTaskTitle} onChange={(event) => setNewTaskTitle(event.target.value)} placeholder="What needs to get done?" aria-label="New task" /><input className="task-date-input" type="date" value={newTaskDueDate} onChange={(event) => setNewTaskDueDate(event.target.value)} aria-label="Due date" /><select className="task-priority-select" value={newTaskPriority} onChange={(event) => setNewTaskPriority(event.target.value as Task["priority"])} aria-label="Priority">{(["Low", "Medium", "High", "Urgent"] as const).map((priority) => <option key={priority}>{priority}</option>)}</select><button className="button button-primary" type="submit" disabled={!newTaskTitle.trim()}>Add task <ChevronRight size={15} /></button></form><div className="panel full-task-panel"><h2>To do <span>{pendingTasks.length}</span></h2>{pendingTasks.map((task) => <TaskRow key={task.id} task={task} onToggle={() => void toggleTask(task)} onDelete={() => void deleteTask(task)} />)}{pendingTasks.length === 0 && <EmptyState title="All clear" description="You’ve made it through your list." action="Add a task above" onClick={() => document.querySelector<HTMLInputElement>(".task-add-card input")?.focus()} />}<h2 className="completed-heading">Completed <span>{completedTasks}</span></h2>{tasks.filter((task) => task.completed).map((task) => <TaskRow key={task.id} task={task} onToggle={() => void toggleTask(task)} onDelete={() => void deleteTask(task)} />)}</div></section>}

          {activeView === "AI usage" && (
            <section className="list-view ai-usage-view">
              <div className="list-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> YOUR ACCOUNT</div><h1>AI usage</h1><p>Track your requests and token usage for this month.</p></div></div>
              {aiUsageError && <p className="ai-status-error" role="alert">{aiUsageError}</p>}
              {!aiUsage && !aiUsageError && <p className="ai-status-message">Loading your AI usage…</p>}
              {aiUsage && <>
                <p className="ai-provider-status">{aiUsage.providerAvailable ? "Gemini API key is configured; provider access has not been verified yet." : "Gemini is unavailable until the administrator configures the shared server API key."}</p>
                <div className="ai-usage-cards">
                  <article className="panel"><span>Today’s requests</span><strong>{aiUsage.day.requests} / {aiUsage.limits.dailyLimit}</strong><small>Limit resets daily</small></article>
                  <article className="panel"><span>This month’s requests</span><strong>{aiUsage.month.requests} / {aiUsage.limits.monthlyLimit}</strong><small>Limit resets monthly</small></article>
                  <article className="panel"><span>Tokens this month</span><strong>{(aiUsage.month.inputTokens + aiUsage.month.outputTokens).toLocaleString()}</strong><small>{aiUsage.month.inputTokens.toLocaleString()} input · {aiUsage.month.outputTokens.toLocaleString()} output</small></article>
                </div>
                <p className="ai-usage-note">Limits are per account. Per-minute limit: {aiUsage.limits.minuteLimit} requests. Your notes and usage are not visible to other users.</p>
              </>}
            </section>
          )}

          {activeView === "AI administration" && userIsAdmin && (
            <section className="list-view ai-usage-view">
              <div className="list-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> ADMINISTRATOR</div><h1>AI administration</h1><p>Monitor Gemini usage and configure per-user request limits.</p></div></div>
              {adminAiUsageError && <p className="ai-status-error" role="alert">{adminAiUsageError}</p>}
              {!adminAiUsage && !adminAiUsageError && <p className="ai-status-message">Loading administrator usage…</p>}
              {adminAiUsage && <>
                <p className="ai-provider-status">{adminAiUsage.providerAvailable ? "Gemini API key is configured; provider access has not been verified yet." : "Gemini is unavailable until the shared server API key is configured."}</p>
                <div className="ai-usage-cards">
                  <article className="panel"><span>Requests this month</span><strong>{adminAiUsage.totals.requests.toLocaleString()}</strong><small>{adminAiUsage.totals.users} users with AI usage</small></article>
                  <article className="panel"><span>Input tokens</span><strong>{adminAiUsage.totals.inputTokens.toLocaleString()}</strong><small>Current month</small></article>
                  <article className="panel"><span>Output tokens</span><strong>{adminAiUsage.totals.outputTokens.toLocaleString()}</strong><small>Current month</small></article>
                </div>
                <div className="panel ai-limit-panel">
                  <div className="panel-heading"><div><h2>Configure a user’s limits</h2><p>Enter the Firebase user ID. Leave a limit blank to use the application default ({adminAiUsage.defaults.dailyLimit} daily / {adminAiUsage.defaults.monthlyLimit} monthly).</p></div></div>
                  <form className="ai-limit-form" onSubmit={saveAdminLimits}>
                    <label>User ID<input required value={adminTargetUid} onChange={(event) => setAdminTargetUid(event.target.value)} placeholder="Firebase UID" /></label>
                    <label>Daily requests<input type="number" min="1" max="100000" value={adminDailyLimit} onChange={(event) => setAdminDailyLimit(event.target.value)} placeholder={`Default: ${adminAiUsage.defaults.dailyLimit}`} /></label>
                    <label>Monthly requests<input type="number" min="1" max="1000000" value={adminMonthlyLimit} onChange={(event) => setAdminMonthlyLimit(event.target.value)} placeholder={`Default: ${adminAiUsage.defaults.monthlyLimit}`} /></label>
                    <button className="button button-primary" type="submit" disabled={adminLimitsBusy}>{adminLimitsBusy ? "Saving…" : "Save limits"}</button>
                  </form>
                </div>
                <div className="panel ai-admin-users">
                  <div className="panel-heading"><div><h2>User usage · {adminAiUsage.month}</h2><p>Monthly request and token totals, with configured limits.</p></div></div>
                  {adminAiUsage.users.length ? <div className="ai-user-list">{adminAiUsage.users.map((usage) => <article key={usage.uid} className="ai-user-row">
                    <div className="ai-user-identity"><strong>{usage.email || usage.uid}</strong><small>{usage.uid}</small></div>
                    <span>{usage.requests.toLocaleString()} requests</span>
                    <span>{(usage.inputTokens + usage.outputTokens).toLocaleString()} tokens</span>
                    <span>{usage.dailyLimit}/day · {usage.monthlyLimit}/month</span>
                    <button className="text-button" onClick={() => { setAdminTargetUid(usage.uid); setAdminDailyLimit(String(usage.dailyLimit)); setAdminMonthlyLimit(String(usage.monthlyLimit)); }}>Edit limits</button>
                  </article>)}</div> : <p className="ai-status-message">No users have recorded Gemini usage this month.</p>}
                </div>
              </>}
            </section>
          )}

          {activeView === "Calendar" && <section className="list-view calendar-page">
            <div className="list-heading">
              <div><div className="eyebrow"><span className="eyebrow-line" /> PLAN YOUR TIME</div><h1>Calendar</h1><p>Events, recurring schedules, and task deadlines in one place.</p></div>
              <div className="calendar-top-actions">
                <button className="button button-primary" onClick={() => openCalendarEvent()}> <Plus size={15} /> New event</button>
                <button className="button button-secondary" onClick={() => setActiveView("Tasks")}>Manage tasks</button>
              </div>
            </div>
            <div className="calendar-toolbar panel">
              <div className="calendar-navigation">
                <button className="button button-secondary" aria-label="Previous period" onClick={() => setCalendarDate((current) => {
                  const next = new Date(current);
                  if (calendarView === "day") next.setDate(next.getDate() - 1);
                  else if (calendarView === "week") next.setDate(next.getDate() - 7);
                  else next.setMonth(next.getMonth() - 1);
                  return next;
                })}>‹</button>
                <button className="button button-secondary" onClick={() => setCalendarDate(new Date())}>Today</button>
                <button className="button button-secondary" aria-label="Next period" onClick={() => setCalendarDate((current) => {
                  const next = new Date(current);
                  if (calendarView === "day") next.setDate(next.getDate() + 1);
                  else if (calendarView === "week") next.setDate(next.getDate() + 7);
                  else next.setMonth(next.getMonth() + 1);
                  return next;
                })}>›</button>
                <strong>{calendarView === "agenda" ? "Upcoming events" : calendarView === "day" ? calendarDate.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : calendarView === "week" ? `${weekStart.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 6).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}` : calendarDate.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</strong>
              </div>
              <div className="calendar-tools">
                <label className="calendar-search"><Search size={14} /><input value={calendarSearch} onChange={(event) => setCalendarSearch(event.target.value)} placeholder="Search events" /></label>
                <select aria-label="Calendar view" value={calendarView} onChange={(event) => setCalendarView(event.target.value as typeof calendarView)}><option value="month">Month</option><option value="week">Week</option><option value="day">Day</option><option value="agenda">Agenda</option></select>
                <label className="button button-secondary calendar-import-button">Import ICS<input type="file" accept=".ics,text/calendar" onChange={(event) => void importCalendarFile(event.currentTarget)} /></label>
                <button className="button button-secondary" onClick={() => exportCalendar("ics")}>Export ICS</button>
                <button className="button button-secondary" onClick={() => exportCalendar("csv")}>Export CSV</button>
                {typeof Notification !== "undefined" && Notification.permission !== "granted" && <button className="button button-secondary" onClick={() => void Notification.requestPermission().then((permission) => showNotice(permission === "granted" ? "Browser reminders enabled while this app is open." : "Notification permission was not granted."))}>Enable reminders</button>}
              </div>
            </div>
            {calendarView !== "agenda" ? <div className={`calendar-grid-view ${calendarView === "month" ? "calendar-month-view" : "calendar-period-view"}`}>
              {calendarView === "month" && <div className="calendar-weekday-headings">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <span key={day}>{day}</span>)}</div>}
              <div className={`calendar-day-grid ${calendarView === "month" ? "calendar-day-grid-month" : ""}`} style={{ gridTemplateColumns: `repeat(${calendarView === "day" ? 1 : 7}, minmax(0, 1fr))` }}>
                {visibleCalendarDays.map((day) => {
                  const dayEvents = matchingCalendarEvents.filter((event) => calendarEventOccursOn(event, day)).sort((a, b) => a.startAt.localeCompare(b.startAt));
                  return <article key={localDateKey(day)} className={`calendar-day-cell ${calendarView === "month" && day.getMonth() !== calendarDate.getMonth() ? "calendar-day-outside" : ""} ${localDateKey(day) === localDateKey(new Date()) ? "calendar-day-today" : ""}`} onDoubleClick={() => openCalendarEvent(undefined, day)}>
                    <div className="calendar-day-heading"><time dateTime={localDateKey(day)}>{calendarView === "month" ? day.getDate() : day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</time><button type="button" aria-label={`Add event on ${localDateKey(day)}`} onClick={() => openCalendarEvent(undefined, day)}><Plus size={13} /></button></div>
                    <div className="calendar-day-events">{dayEvents.map((event) => <button key={event.id} type="button" className="calendar-event-chip" style={{ "--event-color": event.color } as React.CSSProperties} onClick={() => openCalendarEvent(event)} title={`${event.title} · ${event.category}`}>
                      <span>{event.allDay ? "All day" : new Date(event.startAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>{event.title}
                    </button>)}</div>
                  </article>;
                })}
              </div>
            </div> : <div className="calendar-agenda">{calendarOccurrences.length ? calendarOccurrences.map(({ event, day }) => <article key={`${event.id}-${localDateKey(day)}`} className="calendar-agenda-row">
              <time dateTime={localDateKey(day)}>{day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}</time>
              <button className="calendar-agenda-event" style={{ "--event-color": event.color } as React.CSSProperties} onClick={() => openCalendarEvent(event)}><strong>{event.title}</strong><span>{event.allDay ? "All day" : new Date(event.startAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · {event.category}{event.location ? ` · ${event.location}` : ""}</span></button>
              <div className="calendar-agenda-actions"><button className="text-button" onClick={() => duplicateCalendarEvent(event)}>Duplicate</button><button className="text-button" onClick={() => void deleteCalendarEvent(event)}>Delete</button>{event.noteId && notes.find((note) => note.id === event.noteId) && <button className="text-button" onClick={() => openNoteInWorkspace(notes.find((note) => note.id === event.noteId)!)}>Open note</button>}</div>
            </article>) : <div className="panel calendar-panel"><CalendarDays size={30} /><h2>No matching events</h2><p>Create an event or change your search.</p></div>}</div>}
            <section className="calendar-task-deadlines"><div className="panel-heading"><div><h2>Task deadlines</h2><p>Existing tasks with due dates remain available here.</p></div></div>{scheduledTasks.length ? <div className="calendar-agenda">{scheduledTasks.map((task) => <article key={task.id} className="calendar-agenda-row"><time dateTime={task.dueDate}>{new Date(`${task.dueDate}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}</time><TaskRow task={task} onToggle={() => void toggleTask(task)} onDelete={() => void deleteTask(task)} /></article>)}</div> : <p className="calendar-muted">No task deadlines yet.</p>}</section>
          </section>}

          {calendarEventDialogOpen && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCalendarEventDialogOpen(false); }}>
            <form className="calendar-event-dialog" onSubmit={(event) => void saveCalendarEvent(event)}>
              <div className="panel-heading"><div><h2>{editingCalendarEventId ? "Edit event" : "New calendar event"}</h2><p>Events are saved only after you submit this form.</p></div><button type="button" className="icon-button" aria-label="Close event form" onClick={() => setCalendarEventDialogOpen(false)}><X size={16} /></button></div>
              <label>Title<input required maxLength={240} value={calendarEventDraft.title} onChange={(event) => setCalendarEventDraft((current) => ({ ...current, title: event.target.value }))} autoFocus /></label>
              <label>Description<textarea maxLength={4000} value={calendarEventDraft.description} onChange={(event) => setCalendarEventDraft((current) => ({ ...current, description: event.target.value }))} /></label>
              <label className="calendar-all-day"><input type="checkbox" checked={calendarEventDraft.allDay} onChange={(event) => setCalendarEventDraft((current) => ({ ...current, allDay: event.target.checked }))} /> All-day event</label>
              <div className="calendar-event-fields"><label>Starts<input required type={calendarEventDraft.allDay ? "date" : "datetime-local"} value={calendarEventDraft.allDay ? calendarEventDraft.startAt.slice(0, 10) : calendarEventDraft.startAt} onChange={(event) => setCalendarEventDraft((current) => ({ ...current, startAt: current.allDay ? `${event.target.value}T00:00` : event.target.value }))} /></label><label>Ends<input required type={calendarEventDraft.allDay ? "date" : "datetime-local"} value={calendarEventDraft.allDay ? calendarEventDraft.endAt.slice(0, 10) : calendarEventDraft.endAt} onChange={(event) => setCalendarEventDraft((current) => ({ ...current, endAt: current.allDay ? `${event.target.value}T00:00` : event.target.value }))} /></label></div>
              <div className="calendar-event-fields"><label>Category<select value={calendarCategories.includes(calendarEventDraft.category) ? calendarEventDraft.category : "custom"} onChange={(event) => setCalendarEventDraft((current) => ({ ...current, category: event.target.value === "custom" ? "" : event.target.value }))}>{calendarCategories.map((category) => <option key={category}>{category}</option>)}<option value="custom">Custom…</option></select>{(!calendarCategories.includes(calendarEventDraft.category)) && <input maxLength={80} aria-label="Custom category" placeholder="Enter category" value={calendarEventDraft.category} onChange={(event) => setCalendarEventDraft((current) => ({ ...current, category: event.target.value }))} />}</label><label>Priority<select value={calendarEventDraft.priority} onChange={(event) => setCalendarEventDraft((current) => ({ ...current, priority: event.target.value as Task["priority"] }))}><option>Low</option><option>Medium</option><option>High</option><option>Urgent</option></select></label></div>
              <div className="calendar-event-fields"><label>Repeat<select value={calendarEventDraft.recurrence} onChange={(event) => setCalendarEventDraft((current) => ({ ...current, recurrence: event.target.value as CalendarEvent["recurrence"] }))}><option value="none">Does not repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></label><label>Reminder<select value={calendarEventDraft.reminderMinutes} onChange={(event) => setCalendarEventDraft((current) => ({ ...current, reminderMinutes: Number(event.target.value) }))}><option value={0}>No reminder</option><option value={5}>5 minutes before</option><option value={15}>15 minutes before</option><option value={30}>30 minutes before</option><option value={60}>1 hour before</option><option value={1440}>1 day before</option></select></label></div>
              <div className="calendar-event-fields"><label>Location<input maxLength={240} value={calendarEventDraft.location} onChange={(event) => setCalendarEventDraft((current) => ({ ...current, location: event.target.value }))} /></label><label>Color<input type="color" value={calendarEventDraft.color} onChange={(event) => setCalendarEventDraft((current) => ({ ...current, color: event.target.value }))} /></label></div>
              <label>Link to note<select value={calendarEventDraft.noteId ?? ""} onChange={(event) => setCalendarEventDraft((current) => ({ ...current, noteId: event.target.value || undefined }))}><option value="">No linked note</option>{notes.filter((note) => !note.trashed).map((note) => <option key={note.id} value={note.id}>{note.title || "Untitled note"}</option>)}</select></label>
              <div className="calendar-dialog-actions">{editingCalendarEventId && <button type="button" className="button button-danger" onClick={() => { const event = calendarEvents.find((item) => item.id === editingCalendarEventId); if (event) void deleteCalendarEvent(event).then(() => setCalendarEventDialogOpen(false)); }}>Delete</button>}{editingCalendarEventId && <button type="button" className="button button-secondary" onClick={() => { const event = calendarEvents.find((item) => item.id === editingCalendarEventId); if (event) duplicateCalendarEvent(event); }}>Duplicate</button>}<span /><button type="button" className="button button-secondary" onClick={() => setCalendarEventDialogOpen(false)}>Cancel</button><button type="submit" className="button button-primary">Save event</button></div>
            </form>
          </div>}

          {activeView === "Archived" && <section className="list-view"><div className="list-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> OUT OF SIGHT, NOT FORGOTTEN</div><h1>Archive</h1><p>Notes you’ve tucked away for later.</p></div></div>{visibleNotes.length ? <div className="notes-grid all-notes-grid">{visibleNotes.map((note) => <NoteCard key={note.id} note={note} onOpen={openNoteInWorkspace} onToggleFavorite={() => void updateNote(note, { favorite: !note.favorite })} />)}</div> : <EmptyState title="Your archive is empty" description="Archived notes will be waiting here when you need them." action="Browse notes" onClick={() => setActiveView("Notes")} />}</section>}

          {activeView === "Trash" && <section className="list-view trash-view"><div className="list-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> DELETED NOTES</div><h1>Trash</h1><p>Restore notes or permanently remove them from this workspace.</p></div></div>{visibleNotes.length ? <div className="trash-note-list">{visibleNotes.map((note) => <article key={note.id} className="trash-note-row"><div><strong>{note.title || "Untitled note"}</strong><p>{note.content || "No additional text yet."}</p><small>{note.category} · moved to trash</small></div><div><button className="button button-secondary" onClick={() => void restoreNote(note)}>Restore</button><button className="button button-danger" onClick={() => void permanentlyDeleteNote(note)}>Delete permanently</button></div></article>)}</div> : <EmptyState title="Trash is empty" description="Deleted notes will appear here, where you can restore them." action="Browse notes" onClick={() => setCategoryView("All notes")} />}</section>}
        </div>
      </main>

      {pendingAiProposal && <div className="modal-backdrop ai-proposal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !proposalSaving) setPendingAiProposal(null); }}>
        <section className="ai-proposal-dialog" role="dialog" aria-modal="true" aria-labelledby="ai-proposal-title">
          <div className="panel-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> GEMINI REVIEW</div><h2 id="ai-proposal-title">{pendingAiProposal.type === "table" ? "Review generated table" : "Review proposed calendar events"}</h2><p>Nothing is saved until you choose an action below. Edit or remove anything before approval.</p></div><button type="button" className="icon-button" disabled={proposalSaving} aria-label="Cancel proposal" onClick={() => setPendingAiProposal(null)}><X size={16} /></button></div>
          {pendingAiProposal.type === "table" ? <div className="ai-table-proposal">
            <label>Table title<input value={pendingAiProposal.title} onChange={(event) => setPendingAiProposal((current) => {
              if (current?.type !== "table") return current;
              const title = event.target.value;
              const heading = `### ${title.replace(/\r?\n/g, " ").trim()}`;
              return { ...current, title, markdown: current.markdown.replace(/^###\s+.*$/m, heading) };
            })} /></label>
            <label>Editable Markdown table<textarea value={pendingAiProposal.markdown} onChange={(event) => setPendingAiProposal((current) => current?.type === "table" ? { ...current, markdown: event.target.value } : current)} /></label>
            <div className="ai-table-preview"><h3>{pendingAiProposal.title}</h3>{aiTablePreviewRows.length > 0 && <div className="gemini-table-wrap"><table><thead><tr>{aiTablePreviewRows[0].map((cell, index) => <th key={index}>{renderInlineMarkdown(cell)}</th>)}</tr></thead><tbody>{aiTablePreviewRows.slice(1).map((row, rowIndex) => <tr key={rowIndex}>{aiTablePreviewRows[0].map((_, cellIndex) => <td key={cellIndex}>{renderInlineMarkdown(row[cellIndex] ?? "")}</td>)}</tr>)}</tbody></table></div>}</div>
            <div className="ai-proposal-actions"><button className="button button-secondary" disabled={assistantBusy || proposalSaving} onClick={() => void runAssistant(`Regenerate the requested table: ${pendingAiProposal.request}`)}>Regenerate</button><button className="button button-secondary" onClick={() => void copyAiTable()}>Copy</button><button className="button button-secondary" onClick={exportAiTable}>Export</button><span /><button className="button button-secondary" disabled={!noteEditorOpen || proposalSaving} onClick={insertAiTableIntoNote}>Insert into current note</button><button className="button button-primary" disabled={proposalSaving || !pendingAiProposal.markdown.trim()} onClick={() => void saveAiTableAsNewNote()}>{proposalSaving ? "Saving…" : "Save as new note"}</button></div>
          </div> : <div className="ai-calendar-proposal">
            {aiCalendarConflicts.length > 0 && <p className="ai-calendar-conflict" role="status">Possible time conflict for: {aiCalendarConflicts.join(", ")}. Review the times before saving.</p>}
            <div className="ai-calendar-proposal-list">{pendingAiProposal.events.map((event, index) => <article key={`${index}-${event.startAt}`} className="ai-calendar-proposal-row">
              <div className="ai-calendar-row-heading"><strong>Event {index + 1}</strong><button type="button" className="text-button" onClick={() => setPendingAiProposal((current) => current?.type === "calendar" ? { ...current, events: current.events.filter((_, eventIndex) => eventIndex !== index) } : current)}>Remove</button></div>
              <label>Title<input maxLength={240} value={event.title} onChange={(change) => setPendingAiProposal((current) => current?.type === "calendar" ? { ...current, events: current.events.map((item, eventIndex) => eventIndex === index ? { ...item, title: change.target.value } : item) } : current)} /></label>
              <label className="calendar-all-day"><input type="checkbox" checked={event.allDay} onChange={(change) => setPendingAiProposal((current) => current?.type === "calendar" ? { ...current, events: current.events.map((item, eventIndex) => eventIndex === index ? { ...item, allDay: change.target.checked } : item) } : current)} /> All-day event</label>
              <div className="calendar-event-fields"><label>Starts<input type={event.allDay ? "date" : "datetime-local"} value={event.allDay ? event.startAt.slice(0, 10) : event.startAt} onChange={(change) => setPendingAiProposal((current) => current?.type === "calendar" ? { ...current, events: current.events.map((item, eventIndex) => eventIndex === index ? { ...item, startAt: current.events[index].allDay ? `${change.target.value}T00:00` : change.target.value } : item) } : current)} /></label><label>Ends<input type={event.allDay ? "date" : "datetime-local"} value={event.allDay ? event.endAt.slice(0, 10) : event.endAt} onChange={(change) => setPendingAiProposal((current) => current?.type === "calendar" ? { ...current, events: current.events.map((item, eventIndex) => eventIndex === index ? { ...item, endAt: current.events[index].allDay ? `${change.target.value}T00:00` : change.target.value } : item) } : current)} /></label></div>
              <div className="calendar-event-fields"><label>Description<input maxLength={1000} value={event.description} onChange={(change) => setPendingAiProposal((current) => current?.type === "calendar" ? { ...current, events: current.events.map((item, eventIndex) => eventIndex === index ? { ...item, description: change.target.value } : item) } : current)} /></label><label>Category<input maxLength={80} value={event.category} onChange={(change) => setPendingAiProposal((current) => current?.type === "calendar" ? { ...current, events: current.events.map((item, eventIndex) => eventIndex === index ? { ...item, category: change.target.value } : item) } : current)} /></label></div>
              <label>Location<input maxLength={240} value={event.location} onChange={(change) => setPendingAiProposal((current) => current?.type === "calendar" ? { ...current, events: current.events.map((item, eventIndex) => eventIndex === index ? { ...item, location: change.target.value } : item) } : current)} /></label>
            </article>)}</div>
            <div className="ai-proposal-actions"><button className="button button-secondary" onClick={() => setPendingAiProposal((current) => current?.type === "calendar" ? { ...current, events: [...current.events, { title: "", description: "", startAt: "", endAt: "", allDay: false, location: "", category: "Personal", priority: "Medium" }] } : current)}>Add event</button><button className="button button-secondary" disabled={assistantBusy || proposalSaving} onClick={() => void runAssistant(`Regenerate the requested schedule: ${pendingAiProposal.request}`)}>Regenerate</button><span /><button className="button button-secondary" disabled={proposalSaving} onClick={() => setPendingAiProposal(null)}>Cancel</button><button className="button button-primary" disabled={proposalSaving || !pendingAiProposal.events.length} onClick={() => void saveAiCalendarProposal()}>{proposalSaving ? "Saving…" : `Save ${pendingAiProposal.events.length} event${pendingAiProposal.events.length === 1 ? "" : "s"} to calendar`}</button></div>
          </div>}
        </section>
      </div>}

      {mobileGeminiOpen && <GeminiAssistantPanel
        id="gemini-assistant-panel"
        placement="sidebar"
        mobileOpen
        messages={activeAssistantHistory}
        value={assistantText}
        busy={assistantBusy}
        localTest={process.env.NODE_ENV === "development" && !isFirebaseConfigured}
        signedIn={Boolean(user)}
        onClose={() => setMobileGeminiOpen(false)}
        onClear={clearAssistantConversation}
        onValueChange={setAssistantText}
        onSend={(prompt) => void runAssistant(prompt)}
      />}

      {quickAdd && (
        <QuickAddDialog
          initialKind={quickAdd.kind}
          initialNotebookId={quickAdd.notebookId}
          notebooks={notebooks}
          onClose={() => setQuickAdd(null)}
          onSave={saveQuickAdd}
          onOpenEditor={openNewNote}
        />
      )}

      {themeSettingsOpen && (
        <div className="modal-backdrop auth-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setThemeSettingsOpen(false); }}>
          <section className="theme-card appearance-card" role="dialog" aria-modal="true" aria-labelledby="theme-title">
            <button type="button" className="icon-button auth-close" onClick={() => setThemeSettingsOpen(false)} aria-label="Close appearance settings"><X size={18} /></button>
            <h2 id="theme-title">Appearance</h2>
            <p>Change the colors of your workspace, sign-in page, and 3D notebooks.</p>
            <div className="appearance-theme-row">
              <span>Color mode</span>
              <button type="button" aria-pressed={!darkMode} className={!darkMode ? "selected" : ""} onClick={() => { if (darkMode) toggleDarkMode(); }}>Light</button>
              <button type="button" aria-pressed={darkMode} className={darkMode ? "selected" : ""} onClick={() => { if (!darkMode) toggleDarkMode(); }}>Dark</button>
            </div>
            <div className="theme-color-fields">
              <label htmlFor="theme-primary">Theme color</label>
              <input id="theme-primary" type="color" value={theme.primary} onInput={(event) => saveThemeColor(event.currentTarget.value)} />
            </div>
            <div className="theme-presets" aria-label="Theme presets">
              {themePresets.map(({ name, color }) => (
                <button type="button" key={name} aria-pressed={theme.primary === color} className={theme.primary === color ? "theme-preset selected" : "theme-preset"} onClick={() => saveThemeColor(color)}>
                  <span className="preset-swatch" style={{ backgroundColor: color }} />
                  {name}
                </button>
              ))}
            </div>
            <details className="appearance-background">
              <summary>Background and accents</summary>
              <div className="theme-color-fields">
                <label htmlFor="theme-secondary">Soft accent color</label>
                <input id="theme-secondary" type="color" value={theme.secondary ?? theme.primary} onInput={(event) => saveTheme({ ...theme, secondary: event.currentTarget.value })} />
                <label htmlFor="theme-background">Custom background color</label>
                <input id="theme-background" type="color" value={theme.background ?? theme.primary} onInput={(event) => savePageBackgroundColor(event.currentTarget.value)} />
              </div>
              <label className="appearance-field">
                Background style
                <select value={backgroundSettings.preset} onChange={(event) => saveBackgroundSettings({ ...backgroundSettings, preset: event.target.value, image: "" })}>
                  <option value="solid">Solid</option>
                  <option value="midnight">Midnight</option>
                  <option value="aurora">Aurora</option>
                  <option value="nebula">Nebula</option>
                  <option value="slate">Slate</option>
                </select>
              </label>
              <label className="appearance-upload">
                Upload your background
                <input type="file" accept="image/*" onChange={uploadBackground} />
                <small>{backgroundSettings.image ? "Custom image active. Pick a background style to replace it." : "PNG, JPG, WebP, up to 2 MB"}</small>
              </label>
              <div className="appearance-sliders">
                <label>Background brightness <output>{backgroundSettings.brightness}%</output><input type="range" min="30" max="100" value={backgroundSettings.brightness} onChange={(event) => saveBackgroundSettings({ ...backgroundSettings, brightness: Number(event.target.value) })} /></label>
                <label>Panel opacity <output>{backgroundSettings.opacity}%</output><input type="range" min="45" max="98" value={backgroundSettings.opacity} onChange={(event) => saveBackgroundSettings({ ...backgroundSettings, opacity: Number(event.target.value) })} /></label>
                <label>Background blur <output>{backgroundSettings.blur}px</output><input type="range" min="0" max="20" value={backgroundSettings.blur} onChange={(event) => saveBackgroundSettings({ ...backgroundSettings, blur: Number(event.target.value) })} /></label>
                <label>Border opacity <output>{backgroundSettings.borderOpacity}%</output><input type="range" min="5" max="55" value={backgroundSettings.borderOpacity} onChange={(event) => saveBackgroundSettings({ ...backgroundSettings, borderOpacity: Number(event.target.value) })} /></label>
              </div>
            </details>
            <div className="appearance-actions">
              <button type="button" className="theme-reset" onClick={() => { saveTheme(defaultTheme); saveBackgroundSettings(defaultBackgroundSettings); if (darkMode) toggleDarkMode(); }}>Reset appearance</button>
              <button type="button" className="button button-primary" onClick={() => setThemeSettingsOpen(false)}>Done <Check size={16} /></button>
            </div>
          </section>
        </div>
      )}

      {notice && <div className="toast"><CheckCircle2 size={17} /><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Dismiss"><X size={15} /></button></div>}
      {!dataLoaded && <div className="loading-indicator">Loading your workspace…</div>}
    </div>
  );
}

function NotebookArtwork() {
  return (
    <div className="notebook-art" aria-hidden="true">
      <div className="notebook-art-shadow" />
      <div className="notebook-art-model">
        <div className="notebook-art-back" />
        <div className="notebook-art-page-edge notebook-art-page-edge-long" />
        <div className="notebook-art-page-edge notebook-art-page-edge-short" />
        <div className="notebook-art-spine" />
        <div className="notebook-art-cover">
          <div className="notebook-art-line" />
          <div className="notebook-art-stamp"><BookOpen size={29} strokeWidth={1.4} /></div>
          <div className="notebook-art-rules"><i /><i /><i /></div>
        </div>
      </div>
    </div>
  );
}

function GeminiAssistantPanel({
  id,
  placement,
  mobileOpen,
  messages,
  value,
  busy,
  localTest,
  signedIn,
  onClose,
  onClear,
  onValueChange,
  onSend,
}: {
  id: string;
  placement: "sidebar" | "dialog";
  mobileOpen: boolean;
  messages: AiMessage[];
  value: string;
  busy: boolean;
  localTest: boolean;
  signedIn: boolean;
  onClose?: () => void;
  onClear: () => void;
  onValueChange: (value: string) => void;
  onSend: (prompt: string) => void;
}) {
  const suggestions = [
    { icon: Pencil, label: "حسّن صياغة الملاحظة المفتوحة", prompt: "حسّن صياغة الملاحظة المفتوحة، وعدّل نصها مع الحفاظ على معناها." },
    { icon: ListTodo, label: "أنشئ قائمة مهام من الملاحظة", prompt: "أنشئ قائمة مهام عملية من الملاحظة المفتوحة." },
    { icon: FileText, label: "لخّص الملاحظة واحفظ الملخص", prompt: "لخّص الملاحظة المفتوحة واستبدل محتواها بالملخص مع الحفاظ على أهم المعلومات." },
    { icon: Table2, label: "حوّل الملاحظة إلى جدول", prompt: "حوّل الملاحظة المفتوحة إلى جدول Markdown واضح، واحفظ الجدول داخل الملاحظة." },
    { icon: BookOpen, label: "ترجم الملاحظة إلى الإنجليزية", prompt: "ترجم الملاحظة المفتوحة إلى الإنجليزية واحفظ الترجمة في محتواها." },
    { icon: Sparkles, label: "اقترح أفكارًا", prompt: "اقترح أفكارًا إضافية مرتبطة بالملاحظة المفتوحة." },
  ];

  return (
    <aside
      id={id}
      className={`gemini-sidebar gemini-sidebar-${placement}${mobileOpen ? " gemini-sidebar-open" : ""}`}
      dir="rtl"
      aria-label="مساعد جيميني"
    >
      <header className="gemini-panel-header">
        <div className="gemini-brand-icon"><Sparkles size={19} /></div>
        <div className="gemini-panel-title"><strong>Gemini AI</strong><span>مساعدك للملاحظات والمهام</span></div>
        {messages.length > 0 && <button type="button" className="icon-button gemini-clear" onClick={onClear} aria-label="Clear conversation" title="Clear conversation"><Trash2 size={15} /></button>}
        {placement === "sidebar" && (
          <button type="button" className="icon-button gemini-close" onClick={onClose} aria-label="إغلاق مساعد جيميني">
            <X size={18} />
          </button>
        )}
      </header>

      <div className="gemini-panel-scroll">
        {messages.length === 0 && (
          <div className="gemini-welcome">
            <span className="gemini-welcome-spark"><Sparkles size={18} /></span>
            <h2>مرحبًا! كيف أساعدك؟</h2>
            <p>اطلب تلخيصًا أو جدولًا أو ترجمة أو أفكارًا أو مهام. ويمكن لـGemini تعديل ملاحظاتك وحفظ النتيجة عندما تطلب ذلك.</p>
            <div className="gemini-suggestions">
              {suggestions.map(({ icon: Icon, label, prompt }) => (
                <button key={label} type="button" onClick={() => onSend(prompt)} disabled={busy}>
                  <Icon size={15} />{label}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.length > 0 && (
          <div className="gemini-messages" aria-live="polite">
            {messages.map((message, index) => (
              <article key={`${index}-${message.role}`} className={`gemini-message gemini-message-${message.role}`}>
                {message.role === "assistant" && <Sparkles size={14} />}
                {message.role === "assistant"
                  ? <div className="gemini-message-content">{renderAssistantMessage(message.text)}</div>
                  : <p>{message.text}</p>}
              </article>
            ))}
            {busy && <div className="gemini-thinking"><span className="spinner" /> Gemini يفكر...</div>}
          </div>
        )}
      </div>

      <form className="gemini-composer" onSubmit={(event) => { event.preventDefault(); onSend(value); }}>
        <textarea
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          placeholder="اسأل Gemini عن أي شيء أو اطلب منه العمل على ملاحظاتك..."
          aria-label="اكتب طلبك إلى Gemini"
          rows={2}
          maxLength={1_000}
        />
        <button type="submit" disabled={busy || !value.trim()} aria-label="إرسال الطلب إلى Gemini">
          {busy ? <span className="spinner" /> : <Send size={17} />}
        </button>
      </form>
      <footer className="gemini-panel-footer">
        <span>{localTest ? "تجربة محلية · بلا قاعدة بيانات" : signedIn ? "ملاحظاتك فقط تُرسل إلى Gemini" : "سجّل الدخول لاستخدام المساعد"}</span>
        <small>لا يمكن حذف الملاحظات نهائيًا من هنا</small>
      </footer>
    </aside>
  );
}

function NoteCard({ note, onOpen, onToggleFavorite }: { note: Note; onOpen: (note: Note) => void; onToggleFavorite: () => void }) {
  return <article className={`note-card note-${note.category.toLowerCase()}`}><button className="note-card-open" onClick={() => onOpen(note)} aria-label={`Open ${note.title}`}><div className="note-card-meta"><span className="note-category"><span className={`category-dot ${note.category === "Work" ? "dot-green" : note.category === "Study" ? "dot-orange" : note.category === "Ideas" ? "dot-yellow" : "dot-lilac"}`} />{note.category}</span><span className="note-time">{formatUpdated(note.updatedAt)}</span></div><h3>{note.title}</h3><p>{note.content || "No additional text yet."}</p></button><div className="note-card-footer"><span><FileText size={13} /> Note</span><div><button className={`note-card-icon ${note.favorite ? "active" : ""}`} onClick={onToggleFavorite} aria-label={note.favorite ? "Remove from favorites" : "Add to favorites"}><Star size={15} fill={note.favorite ? "currentColor" : "none"} /></button><button className="note-card-icon" onClick={() => onOpen(note)} aria-label="Edit note"><MoreHorizontal size={16} /></button></div></div></article>;
}

function NoteListIcon({ note }: { note: Note }) {
  const Icon = note.category === "Study"
    ? BookOpen
    : note.category === "Ideas"
      ? Sparkles
      : note.category === "Work"
        ? ListTodo
        : FileText;

  return <span className={`note-list-thumb note-list-thumb-${note.category.toLowerCase()}`}><Icon size={17} /></span>;
}

function TaskRow({ task, onToggle, onDelete }: { task: Task; onToggle: () => void; onDelete?: () => void }) {
  return <div className={`task-row ${task.completed ? "task-complete" : ""}`}><button className={`task-checkbox ${task.completed ? "checked" : ""}`} onClick={onToggle} aria-label={task.completed ? "Mark as not completed" : "Mark as completed"}>{task.completed && <Check size={12} />}</button><span className="task-title">{task.title}</span>{task.dueDate && <span className="task-due-date">{new Date(`${task.dueDate}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>}<span className={`priority-dot priority-${task.priority.toLowerCase()}`} title={`${task.priority} priority`} />{onDelete && <button className="task-delete" onClick={onDelete} aria-label={`Delete ${task.title}`}><Trash2 size={13} /></button>}</div>;
}

function EmptyState({ title, description, action, onClick }: { title: string; description: string; action: string; onClick: () => void }) {
  return <div className="empty-state"><div className="empty-illustration"><BookOpen size={24} /><span><Sparkles size={13} /></span></div><h3>{title}</h3><p>{description}</p><button className="button button-secondary" onClick={onClick}><Plus size={15} /> {action}</button></div>;
}
