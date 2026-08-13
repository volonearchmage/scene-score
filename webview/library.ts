import { SCHEMA_VERSION, type MusicCatalog, type MusicTrack, type TrackRole } from "../src/domain";
import type {
  ExtensionToLibraryMessage,
  LibraryToExtensionMessage,
  LibraryTrackItem
} from "../src/libraryProtocol";
import { SCENE_PURPOSE_OPTIONS, USAGE_CONTEXT_OPTIONS } from "../src/libraryProtocol";
import {
  addTagsToTracks,
  buildTagVocabulary,
  normalizeTags,
  removeTagsFromTracks,
  type EditableTagField
} from "../src/tagging";

interface VsCodeApi {
  postMessage(message: LibraryToExtensionMessage): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscode = acquireVsCodeApi();
const tracksElement = requireElement("tracks");
const statusElement = requireElement("status");
const searchInput = requireInput("search");
const roleFilter = requireSelect("role-filter");
const batchField = requireSelect("batch-field");
const batchValue = requireInput("batch-value");
const tagSuggestions = requireDataList("tag-suggestions");
let catalog: MusicCatalog = { schemaVersion: SCHEMA_VERSION, tracks: [] };
const previewUris = new Map<string, string>();
const selectedFiles = new Set<string>();
let previewAudio: HTMLAudioElement | null = null;
let previewFile: string | null = null;

window.addEventListener("message", (event: MessageEvent<unknown>) => {
  const message = parseExtensionMessage(event.data);
  if (message.type === "library_error") {
    setStatus(message.message);
    return;
  }
  if (message.type === "library_state") {
    catalog = cloneCatalog(message.catalog);
    previewUris.clear();
    appendPreviewUris(message.items);
    selectedFiles.clear();
    setStatus(message.message);
    render();
    return;
  }
  appendPreviewUris(message.items);
  const existingFiles = new Set(catalog.tracks.map((track) => track.file));
  catalog = {
    ...catalog,
    tracks: [
      ...catalog.tracks,
      ...message.items
        .map((item) => item.track)
        .filter((track) => !existingFiles.has(track.file))
    ]
  };
  setStatus(message.message);
  render();
});

requireButton("add-files").addEventListener("click", () => {
  vscode.postMessage({ type: "choose_files" });
});
requireButton("scan-folder").addEventListener("click", () => {
  vscode.postMessage({ type: "choose_folder" });
});
requireButton("save").addEventListener("click", () => {
  vscode.postMessage({ type: "save_catalog", catalog: cloneCatalog(catalog) });
});
requireButton("batch-add").addEventListener("click", () => {
  applyBatch("add");
});
requireButton("batch-remove").addEventListener("click", () => {
  applyBatch("remove");
});
searchInput.addEventListener("input", render);
roleFilter.addEventListener("change", render);
batchField.addEventListener("change", renderTagSuggestions);

vscode.postMessage({ type: "library_ready" });

function render(): void {
  tracksElement.replaceChildren();
  renderTagSuggestions();
  const query = searchInput.value.normalize("NFKC").trim().toLocaleLowerCase();
  const role = roleFilter.value;
  const visible = catalog.tracks
    .map((track, index) => ({ track, index }))
    .filter(({ track }) => role.length === 0 || track.role === role)
    .filter(({ track }) => query.length === 0 || searchableText(track).includes(query));
  if (visible.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = catalog.tracks.length === 0
      ? "音乐库还是空的。添加音频或扫描一个文件夹开始。"
      : "没有符合当前搜索和筛选条件的音轨。";
    tracksElement.append(empty);
    return;
  }
  for (const { track, index } of visible) {
    tracksElement.append(createTrackCard(track, index));
  }
}

function createTrackCard(track: MusicTrack, index: number): HTMLElement {
  const card = document.createElement("article");
  card.className = "track-card";
  card.dataset.testid = `track-${track.id}`;

  const summary = document.createElement("div");
  summary.className = "track-summary";
  const selected = document.createElement("input");
  selected.type = "checkbox";
  selected.checked = selectedFiles.has(track.file);
  selected.setAttribute("aria-label", `选择 ${track.title}`);
  selected.addEventListener("change", () => {
    if (selected.checked) {
      selectedFiles.add(track.file);
    } else {
      selectedFiles.delete(track.file);
    }
  });
  const title = createInput(track.title, `音轨 ${track.id} 的标题`);
  title.addEventListener("input", () => updateTrack(index, { title: title.value }));
  const role = createSelect(
    [
      ["music", "音乐"],
      ["ambience", "环境音"],
      ["stinger", "一次性音效"]
    ],
    track.role,
    `音轨 ${track.title} 的类型`
  );
  role.addEventListener("change", () => {
    const nextRole = requireTrackRole(role.value);
    updateTrack(index, { role: nextRole, loop: nextRole === "stinger" ? false : track.loop });
    render();
  });
  const preview = document.createElement("button");
  preview.type = "button";
  preview.className = "secondary";
  preview.textContent = previewFile === track.file ? "停止试听" : "试听";
  preview.addEventListener("click", () => {
    void togglePreview(track.file);
  });
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "secondary";
  remove.textContent = "移除记录";
  remove.addEventListener("click", () => {
    stopPreview();
    selectedFiles.delete(track.file);
    catalog = { ...catalog, tracks: catalog.tracks.filter((_, trackIndex) => trackIndex !== index) };
    render();
  });
  summary.append(selected, title, role, preview, remove);
  card.append(summary);

  const details = document.createElement("details");
  const detailsSummary = document.createElement("summary");
  detailsSummary.textContent = `${track.file} · ${track.moods.join("、") || "未标注情绪"}`;
  const form = document.createElement("div");
  form.className = "form-grid";
  form.append(
    labeled("稳定 ID", createBoundTextInput(track.id, `音轨 ${track.title} 的 ID`, (value) => updateTrack(index, { id: value }))),
    labeled("文件路径", createReadOnlyInput(track.file)),
    labeled("情绪标签", createTagInput(track.moods, (values) => updateTrack(index, { moods: values }))),
    labeled("地点标签", createTagInput(track.locations, (values) => updateTrack(index, { locations: values }))),
    labeled("风格标签", createTagInput(track.styles, (values) => updateTrack(index, { styles: values }))),
    labeled("场景用途", createPurposeSelect(track, index)),
    labeled("能量", createRange(track.energy, (value) => updateTrack(index, { energy: value }))),
    labeled("紧张度", createRange(track.tension, (value) => updateTrack(index, { tension: value }))),
    labeled("许可来源", createBoundTextInput(track.license.source, `音轨 ${track.title} 的许可来源`, (value) => updateLicense(index, { source: value }))),
    labeled("允许用途", createUsageSelect(track, index)),
    labeled("人声", createCheckbox(track.vocals, (checked) => updateTrack(index, { vocals: checked }))),
    labeled("循环", createLoopCheckbox(track, index)),
    labeled("需要署名", createCheckbox(track.license.attributionRequired, (checked) => updateLicense(index, { attributionRequired: checked }))),
    labeled("署名文本", createBoundTextInput(track.license.attributionText ?? "", `音轨 ${track.title} 的署名文本`, (value) => updateLicense(index, { attributionText: value.trim().length === 0 ? null : value }))),
    labeledWide("给 Agent 的备注", createNotes(track, index))
  );
  details.append(detailsSummary, form);
  card.append(details);
  return card;
}

function applyBatch(operation: "add" | "remove"): void {
  const trackIds = catalog.tracks
    .filter((track) => selectedFiles.has(track.file))
    .map((track) => track.id);
  const values = parseTags(batchValue.value);
  if (trackIds.length === 0 || values.length === 0) {
    setStatus("请先选择至少一首音轨并填写标签。");
    return;
  }
  const field = requireTagField(batchField.value);
  catalog = operation === "add"
    ? addTagsToTracks(catalog, trackIds, field, values)
    : removeTagsFromTracks(catalog, trackIds, field, values);
  batchValue.value = "";
  setStatus(`已${operation === "add" ? "添加" : "移除"}批量标签，保存后生效。`);
  render();
}

async function togglePreview(file: string): Promise<void> {
  if (previewFile === file) {
    stopPreview();
    render();
    return;
  }
  stopPreview();
  const uri = previewUris.get(file);
  if (uri === undefined) {
    setStatus(`无法试听 ${file}：缺少可访问的本地资源。`);
    return;
  }
  const audio = new Audio(uri);
  audio.preload = "auto";
  audio.volume = 0.7;
  audio.addEventListener("ended", () => {
    stopPreview();
    render();
  }, { once: true });
  try {
    await audio.play();
    previewAudio = audio;
    previewFile = file;
    setStatus(`正在试听：${file}`);
    render();
  } catch (error) {
    setStatus(`试听失败：${describeError(error)}`);
  }
}

function stopPreview(): void {
  if (previewAudio !== null) {
    previewAudio.pause();
    previewAudio.removeAttribute("src");
    previewAudio.load();
  }
  previewAudio = null;
  previewFile = null;
}

function updateTrack(index: number, patch: Partial<MusicTrack>): void {
  const current = catalog.tracks[index];
  if (current === undefined) {
    throw new RangeError(`音乐库中不存在索引 ${String(index)}。`);
  }
  catalog = {
    ...catalog,
    tracks: catalog.tracks.map((track, trackIndex) =>
      trackIndex === index ? { ...track, ...patch } : track
    )
  };
}

function updateLicense(index: number, patch: Partial<MusicTrack["license"]>): void {
  const current = catalog.tracks[index];
  if (current === undefined) {
    throw new RangeError(`音乐库中不存在索引 ${String(index)}。`);
  }
  updateTrack(index, { license: { ...current.license, ...patch } });
}

function createPurposeSelect(track: MusicTrack, index: number): HTMLSelectElement {
  const select = document.createElement("select");
  select.multiple = true;
  select.setAttribute("aria-label", `音轨 ${track.title} 的场景用途`);
  for (const purpose of SCENE_PURPOSE_OPTIONS) {
    const option = document.createElement("option");
    option.value = purpose;
    option.textContent = purpose;
    option.selected = track.purposes.includes(purpose);
    select.append(option);
  }
  select.addEventListener("change", () => {
    updateTrack(index, { purposes: [...select.selectedOptions].map((option) => requirePurpose(option.value)) });
  });
  return select;
}

function createUsageSelect(track: MusicTrack, index: number): HTMLSelectElement {
  const select = document.createElement("select");
  select.multiple = true;
  select.setAttribute("aria-label", `音轨 ${track.title} 的允许用途`);
  for (const usage of USAGE_CONTEXT_OPTIONS) {
    const option = document.createElement("option");
    option.value = usage;
    option.textContent = usage;
    option.selected = track.license.allowedUses.includes(usage);
    select.append(option);
  }
  select.addEventListener("change", () => {
    updateLicense(index, { allowedUses: [...select.selectedOptions].map((option) => requireUsage(option.value)) });
  });
  return select;
}

function createLoopCheckbox(track: MusicTrack, index: number): HTMLInputElement {
  const checkbox = createCheckbox(track.loop, (checked) => updateTrack(index, { loop: checked }));
  checkbox.disabled = track.role === "stinger";
  return checkbox;
}

function createNotes(track: MusicTrack, index: number): HTMLTextAreaElement {
  const textarea = document.createElement("textarea");
  textarea.value = track.notes;
  textarea.rows = 3;
  textarea.addEventListener("input", () => updateTrack(index, { notes: textarea.value }));
  return textarea;
}

function createTagInput(
  values: readonly string[],
  update: (values: readonly string[]) => void
): HTMLInputElement {
  const input = createInput(values.join(", "), "标签，多个值用逗号分隔");
  input.setAttribute("list", "tag-suggestions");
  input.addEventListener("input", () => update(parseTags(input.value)));
  return input;
}

function createRange(value: number, update: (value: number) => void): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "range";
  input.min = "0";
  input.max = "1";
  input.step = "0.05";
  input.value = String(value);
  input.addEventListener("input", () => update(Number(input.value)));
  return input;
}

function createCheckbox(checked: boolean, update: (checked: boolean) => void): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => update(input.checked));
  return input;
}

function createBoundTextInput(
  value: string,
  label: string,
  update: (value: string) => void
): HTMLInputElement {
  const input = createInput(value, label);
  input.addEventListener("input", () => update(input.value));
  return input;
}

function createInput(value: string, label: string): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "text";
  input.value = value;
  input.setAttribute("aria-label", label);
  return input;
}

function createReadOnlyInput(value: string): HTMLInputElement {
  const input = createInput(value, "音频文件路径");
  input.readOnly = true;
  return input;
}

function createSelect(
  options: readonly (readonly [string, string])[],
  value: string,
  label: string
): HTMLSelectElement {
  const select = document.createElement("select");
  select.setAttribute("aria-label", label);
  for (const [optionValue, optionLabel] of options) {
    const option = document.createElement("option");
    option.value = optionValue;
    option.textContent = optionLabel;
    option.selected = optionValue === value;
    select.append(option);
  }
  return select;
}

function labeled(text: string, control: HTMLElement): HTMLLabelElement {
  const label = document.createElement("label");
  const caption = document.createElement("span");
  caption.textContent = text;
  label.append(caption, control);
  return label;
}

function labeledWide(text: string, control: HTMLElement): HTMLLabelElement {
  const label = labeled(text, control);
  label.className = "wide";
  return label;
}

function appendPreviewUris(items: readonly LibraryTrackItem[]): void {
  for (const item of items) {
    previewUris.set(item.track.file, item.previewUri);
  }
}

function renderTagSuggestions(): void {
  tagSuggestions.replaceChildren();
  const field = requireTagField(batchField.value);
  for (const entry of buildTagVocabulary(catalog, field)) {
    const option = document.createElement("option");
    option.value = entry.label;
    option.label = `${entry.label}（${String(entry.usageCount)}）`;
    tagSuggestions.append(option);
  }
}

function parseExtensionMessage(value: unknown): ExtensionToLibraryMessage {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("扩展发送的音乐库消息必须是对象。");
  }
  const record = value as { readonly type?: unknown; readonly message?: unknown };
  if (record.type === "library_error" && typeof record.message === "string") {
    return value as ExtensionToLibraryMessage;
  }
  if (
    (record.type === "library_state" || record.type === "append_tracks") &&
    typeof record.message === "string"
  ) {
    return value as ExtensionToLibraryMessage;
  }
  throw new Error("扩展发送了未知或字段不完整的音乐库消息。");
}

function cloneCatalog(value: MusicCatalog): MusicCatalog {
  return JSON.parse(JSON.stringify(value)) as MusicCatalog;
}

function parseTags(value: string): readonly string[] {
  return normalizeTags(value.split(/[,，]/));
}

function searchableText(track: MusicTrack): string {
  return [
    track.title,
    track.id,
    track.file,
    ...track.moods,
    ...track.locations,
    ...track.styles,
    ...track.purposes,
    track.notes,
    track.license.source
  ].join(" ").normalize("NFKC").toLocaleLowerCase();
}

function requireTrackRole(value: string): TrackRole {
  if (value === "music" || value === "ambience" || value === "stinger") {
    return value;
  }
  throw new RangeError(`未知音轨类型：${value}`);
}

function requireTagField(value: string): EditableTagField {
  if (value === "moods" || value === "locations" || value === "styles") {
    return value;
  }
  throw new RangeError(`未知标签字段：${value}`);
}

function requirePurpose(value: string): MusicTrack["purposes"][number] {
  const purpose = SCENE_PURPOSE_OPTIONS.find((candidate) => candidate === value);
  if (purpose === undefined) {
    throw new RangeError(`未知场景用途：${value}`);
  }
  return purpose;
}

function requireUsage(value: string): MusicTrack["license"]["allowedUses"][number] {
  const usage = USAGE_CONTEXT_OPTIONS.find((candidate) => candidate === value);
  if (usage === undefined) {
    throw new RangeError(`未知使用场景：${value}`);
  }
  return usage;
}

function setStatus(message: string): void {
  statusElement.textContent = message;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`音乐库页面缺少 #${id} 元素。`);
  }
  return element;
}

function requireButton(id: string): HTMLButtonElement {
  const element = requireElement(id);
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`#${id} 必须是 button。`);
  }
  return element;
}

function requireInput(id: string): HTMLInputElement {
  const element = requireElement(id);
  if (!(element instanceof HTMLInputElement)) {
    throw new Error(`#${id} 必须是 input。`);
  }
  return element;
}

function requireSelect(id: string): HTMLSelectElement {
  const element = requireElement(id);
  if (!(element instanceof HTMLSelectElement)) {
    throw new Error(`#${id} 必须是 select。`);
  }
  return element;
}

function requireDataList(id: string): HTMLDataListElement {
  const element = requireElement(id);
  if (!(element instanceof HTMLDataListElement)) {
    throw new Error(`#${id} 必须是 datalist。`);
  }
  return element;
}
