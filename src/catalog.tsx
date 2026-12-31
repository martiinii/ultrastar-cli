import type { InputRenderable, TextRenderable } from "@opentui/core";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import type { Settings, Song } from "./library.ts";
import { Button, Clickable, type SelectIndex, useListWindow } from "./pointer.tsx";
import { theme as c } from "./theme.ts";
import type { Transfer } from "./transfers.tsx";
import type { Page } from "./usdb.ts";

export function Field({
  label,
  focused,
  value,
  onInput,
  onSelect,
  previous,
  next,
  placeholder,
  narrow,
  children,
}: {
  label: string;
  focused: boolean;
  value: string;
  onSelect: () => void;
  previous?: () => void;
  next?: () => void;
  onInput?: (value: string) => void;
  placeholder?: string;
  narrow: boolean;
  children?: ReactNode;
}) {
  const preview = useRef<TextRenderable>(null);
  const input = useRef<InputRenderable>(null);
  const caret = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (focused && input.current && caret.current !== undefined) {
      input.current.cursorOffset = caret.current;
      caret.current = undefined;
    }
  }, [focused]);
  const background = focused ? c.input : c.surface;
  const stacked = narrow && !placeholder && !!onInput;
  return (
    <Clickable
      height={stacked ? 2 : 1}
      flexDirection={stacked ? "column" : "row"}
      backgroundColor={background}
      onPress={
        focused
          ? undefined
          : (event) => {
              const text = preview.current;
              if (text && event.target === text) {
                const x = event.x - text.x;
                const cells = Bun.stringWidth(value);
                // Truncated previews retain the end of the value at the right edge.
                const hidden = x >= text.width / 2 ? Math.max(0, cells - text.width) : 0;
                caret.current = Math.min(cells, x + hidden);
              }
              onSelect();
            }
      }
    >
      <text width={placeholder || narrow ? 11 : 15} fg={focused ? c.text : c.muted}>
        <span fg={c.info}>{focused ? "› " : "  "}</span>
        {label}
      </text>
      {onInput && !focused ? (
        <text
          ref={preview}
          selectable={false}
          fg={value ? c.text : c.secondary}
          flexBasis={0}
          flexGrow={1}
          wrapMode="none"
          truncate
        >
          {value || placeholder}
        </text>
      ) : onInput ? (
        <input
          ref={input}
          focused={focused}
          flexGrow={1}
          minWidth={0}
          value={value}
          onInput={onInput}
          placeholder={placeholder}
          focusedBackgroundColor={background}
          placeholderColor={c.secondary}
          cursorColor={c.cursor}
          selectionBg={c.selection}
          focusedTextColor={c.text}
        />
      ) : (
        <box flexDirection="row" height={1}>
          <Button fg={!previous ? c.secondary : focused ? c.info : c.muted} onPress={previous}>
            ‹{" "}
          </Button>
          <text fg={c.text}>{value}</text>
          <Button fg={!next ? c.secondary : focused ? c.info : c.muted} onPress={next}>
            {" "}
            ›
          </Button>
          <text fg={c.text}>{children}</text>
        </box>
      )}
    </Clickable>
  );
}

export function Composer({
  title,
  compact,
  children,
  hint,
  action,
  onSubmit,
  disabled,
}: {
  title: string;
  compact: boolean;
  children: ReactNode;
  hint: string;
  action: string;
  onSubmit: () => void;
  disabled: boolean;
}) {
  return (
    <box width="100%" maxWidth={72} gap={compact ? 0 : 1}>
      {!compact && (
        <text alignSelf="center" fg={c.text}>
          <b>{title}</b>
        </text>
      )}
      <box
        border={!compact}
        borderStyle="rounded"
        borderColor={c.border}
        backgroundColor={c.surface}
        paddingX={1}
        gap={compact ? 0 : 1}
      >
        {children}
        <box flexDirection="row" paddingX={1} height={1} gap={1}>
          <text fg={c.muted} flexGrow={1} wrapMode="none" truncate>
            {hint}
          </text>
          <Button
            onPress={disabled ? undefined : onSubmit}
            hoverColor={c.actionHover}
            flexShrink={0}
            bg={disabled ? c.border : c.action}
            fg={c.actionText}
          >
            <b> {action} Enter </b>
          </Button>
        </box>
      </box>
    </box>
  );
}

export type SavedSong = Song & { path: string };
export function Recent({
  songs,
  limit,
  onOpen,
}: {
  songs: SavedSong[];
  limit: number;
  onOpen: (song: SavedSong) => void;
}) {
  const { first, scroll } = useListWindow(songs.length, Math.max(1, limit));
  if (!songs.length || limit <= 0) return null;
  return (
    <box width="100%" maxWidth={72} paddingX={1} {...scroll}>
      <text fg={c.muted}>Recently saved</text>
      {songs.slice(first, first + limit).map((song) => (
        <Button key={song.path} onPress={() => onOpen(song)} fg={c.text} wrapMode="none" truncate>
          <span fg={c.secondary}> ✓ </span>
          {song.artist} — {song.title}
        </Button>
      ))}
    </box>
  );
}

export function Results({
  page,
  index,
  onSelect,
  onActivate,
  onDetails,
  width,
  rows,
  items,
  settings,
}: {
  page: Page;
  index: number;
  onSelect: SelectIndex;
  onActivate: (song: Song) => void;
  onDetails: () => void;
  width: number;
  rows: number;
  items: Transfer[];
  settings: Settings;
}) {
  const selected = page.songs[index];
  const visible = Math.max(1, rows - 4);
  const { first, scroll } = useListWindow(page.songs.length, visible, index, onSelect);
  const previous = useRef<{ song: Song; time: number; x: number; y: number } | undefined>(
    undefined,
  );
  if (!selected)
    return (
      <box flexGrow={1} justifyContent="center" alignItems="center" gap={1}>
        <text fg={c.text}>
          <b>No matches</b>
        </text>
        <text fg={c.muted}>Press Esc to edit your search.</text>
      </box>
    );

  const language = width >= 58 ? 14 : 0;
  const artist = Math.max(2, Math.floor((width - language - 4) * 0.4));
  return (
    <box flexGrow={1} {...scroll}>
      <box flexDirection="row" height={2} paddingLeft={3}>
        <text width={artist} fg={c.muted}>
          Artist
        </text>
        <text flexGrow={1} fg={c.muted}>
          Title
        </text>
        {!!language && (
          <text width={language} fg={c.muted}>
            Language
          </text>
        )}
      </box>
      {page.songs.slice(first, first + visible).map((song, i) => {
        const focus = first + i === index;
        const job = items.find((item) => item.song.usdbId === song.usdbId);
        return (
          <Clickable
            key={song.usdbId}
            onPress={({ x, y }) => {
              const time = performance.now();
              const last = previous.current;
              onSelect(first + i);
              if (
                last?.song === song &&
                last.y === y &&
                Math.abs(last.x - x) <= 1 &&
                time - last.time <= 400
              ) {
                previous.current = undefined;
                onActivate(song);
              } else previous.current = { song, time, x, y };
            }}
            flexDirection="row"
            height={1}
            backgroundColor={focus ? c.activeRow : undefined}
          >
            <text selectable={false} width={3} fg={c.info}>
              {focus ? "›" : " "}
              {job?.state === "active" ? "↓" : job?.state === "done" ? "✓" : " "}
            </text>
            <text
              selectable={false}
              width={artist - 1}
              marginRight={1}
              fg={focus ? c.text : c.muted}
              wrapMode="none"
              truncate
            >
              {song.artist}
            </text>
            <text
              selectable={false}
              flexGrow={1}
              flexBasis={0}
              marginRight={1}
              fg={c.text}
              wrapMode="none"
              truncate
            >
              {focus ? <b>{song.title}</b> : song.title}
            </text>
            {!!language && (
              <text selectable={false} width={language} fg={c.muted} wrapMode="none" truncate>
                {song.languages.join(", ")}
              </text>
            )}
          </Clickable>
        );
      })}
      <box flexGrow={1} justifyContent="flex-end">
        <Clickable onPress={onDetails}>
          {(Bun.stringWidth(selected.artist) >= artist ||
            Bun.stringWidth(selected.title) > width - language - artist - 4) && (
            <text fg={c.text} wrapMode="none" truncate>
              {selected.artist} — {selected.title}
            </text>
          )}
          <text wrapMode="none" truncate fg={c.muted}>
            {index + 1} of {page.songs.length} · #{selected.usdbId} · {settings.resolution}p ·{" "}
            {selected.languages.join(", ")}
          </text>
        </Clickable>
      </box>
    </box>
  );
}
