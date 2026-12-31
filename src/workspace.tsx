import type { MouseEvent, ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { type ReactNode, useRef, useState } from "react";
import { Recent, type SavedSong } from "./catalog.tsx";
import type { Settings } from "./library.ts";
import { Button, Clickable, wheel } from "./pointer.tsx";
import { theme as c } from "./theme.ts";
import { type Transfer, Transfers } from "./transfers.tsx";

export type Screen = "search" | "results" | "queue" | "settings";
export function Sidebar({
  screen,
  width,
  height,
  items,
  recent,
  settings,
  back,
  navigate,
  openCommands,
  openRecent,
  openTransfer,
}: {
  screen: Screen;
  width: number;
  height: number;
  items: Transfer[];
  recent: SavedSong[];
  settings: Settings;
  back: Screen;
  navigate: (next: Screen) => void;
  openCommands: () => void;
  openRecent: (song: SavedSong) => void;
  openTransfer: (index: number) => void;
}) {
  const active = items.filter((item) => item.state === "active").length;
  const rows = height - 16;
  const nav = [
    [
      "search",
      "Search",
      screen === "search" || screen === "results",
      screen === "results" || (back === "search" && screen !== "search") ? "Esc" : "",
    ],
    ["queue", "Downloads", screen === "queue", screen === "settings" ? "" : "F3"],
    ["settings", "Settings", screen === "settings", screen === "settings" ? "" : "F2"],
  ] as const;
  return (
    <box width={width} border={["right"]} borderColor={c.sidebarBorder} paddingX={1}>
      <box
        height={3}
        alignItems="center"
        flexDirection="row"
        justifyContent="space-between"
        paddingX={1}
      >
        <text fg={c.sidebarText}>
          <span fg={c.info}>▂▅▇▃ </span>
          <b>UltraStar</b>
        </text>
      </box>
      {nav.map(([next, title, current, key]) => (
        <Clickable
          key={title}
          onPress={screen === next ? undefined : () => navigate(next)}
          height={1}
          flexDirection="row"
          backgroundColor={current ? c.activeRow : undefined}
          paddingX={1}
        >
          <text fg={current ? c.sidebarText : c.muted} flexGrow={1}>
            <span fg={c.info}>{current ? "› " : "  "}</span>
            {title}
            {title === "Downloads" && active > 0 && <span fg={c.info}> {active}</span>}
          </text>
          <text fg={c.muted}>{key}</text>
        </Clickable>
      ))}
      <Clickable flexDirection="row" paddingX={1} onPress={openCommands}>
        <text flexGrow={1} fg={c.muted}>
          {"  Commands"}
        </text>
        <text fg={c.muted}>Ctrl+K</text>
      </Clickable>
      <box flexGrow={1} marginTop={1} overflow="hidden">
        {items.length > 0 && screen !== "queue" && rows >= 3 ? (
          <box gap={1}>
            <Button onPress={() => navigate("queue")} fg={c.muted}>
              {" "}
              {active ? "In progress" : "Downloads"}
            </Button>
            <Transfers items={items} width={width - 3} rows={rows} onSelect={openTransfer} />
          </box>
        ) : (
          <Recent songs={recent} limit={rows} onOpen={openRecent} />
        )}
      </box>
      <Clickable
        onPress={screen === "settings" ? undefined : () => navigate("settings")}
        paddingX={1}
        height={5}
        gap={1}
      >
        <text fg={c.muted}>Library</text>
        <box>
          <text fg={c.sidebarText} wrapMode="none" truncate>
            {settings.saveDir}
          </text>
          <text fg={c.muted}>
            {settings.resolution}p · {settings.concurrency} at a time
          </text>
        </box>
      </Clickable>
    </box>
  );
}

export function Shortcuts({
  hints,
  run,
  canMove,
  width,
  lines = 1,
}: {
  hints: string[];
  canMove?: (key: string) => boolean;
  run: (key: string) => void;
  width: number;
  lines?: number;
}) {
  const gap = width < 70 ? 1 : 2;
  const rows: string[][] = [];
  let row: string[] = [];
  let remaining = width;
  for (const hint of hints) {
    if (!hint || hint.length + 2 > width) continue;
    if (hint.length + 2 > remaining) {
      if (rows.length + 1 >= lines) continue;
      rows.push(row);
      row = [];
      remaining = width;
    }
    row.push(hint);
    remaining -= hint.length + 2 + gap;
  }
  rows.push(row);
  // Keep the last shortcut with its neighbor when it would sit alone.
  const [first, second] = rows;
  if (first && second?.length === 1 && first.length > 2) {
    const last = first.at(-1);
    if (last && last.length + 2 <= remaining) {
      first.pop();
      second.unshift(last);
    }
  }
  return (
    <box>
      {rows.map((group) => (
        <box key={group[0]} flexDirection="row" gap={gap} height={1}>
          {group.map((hint) => {
            const split = hint.indexOf(" ");
            const key = hint.slice(0, split);
            const label = hint.slice(split);
            if (key === "↑↓" || key === "←→") {
              const [prev, next] = key === "↑↓" ? ["↑", "↓"] : ["←", "→"];
              const back = canMove?.(prev) === false ? undefined : () => run(prev);
              const forward = canMove?.(next) === false ? undefined : () => run(next);
              return (
                <box key={hint} flexDirection="row">
                  <Button
                    bg={c.input}
                    hoverColor={c.selection}
                    fg={back ? c.text : c.secondary}
                    onPress={back}
                  >
                    {" "}
                    {prev}
                  </Button>
                  <Button
                    bg={c.input}
                    hoverColor={c.selection}
                    fg={forward ? c.text : c.secondary}
                    onPress={forward}
                  >
                    {next}{" "}
                  </Button>
                  <Button fg={c.muted} onPress={forward ?? back}>
                    {label}
                  </Button>
                </box>
              );
            }
            return (
              <Button key={hint} fg={c.muted} onPress={() => run(key)}>
                <span bg={c.input} fg={c.text}>
                  {" "}
                  {key}{" "}
                </span>
                {label}
              </Button>
            );
          })}
        </box>
      ))}
    </box>
  );
}

function Overlay({ children, width }: { children: ReactNode; width: number }) {
  return (
    <box
      position="absolute"
      top={0}
      left={0}
      width="100%"
      height="100%"
      backgroundColor="#000000bb"
      alignItems="center"
      justifyContent="center"
    >
      <box
        width={Math.max(1, Math.min(68, width - 2))}
        backgroundColor={c.surface}
        border
        borderStyle="rounded"
        borderColor={c.border}
        paddingX={2}
        gap={1}
      >
        {children}
      </box>
    </box>
  );
}

export function MessageDetails({
  title,
  close,
  text,
  width,
  height,
}: {
  title: string;
  close: () => void;
  text: string;
  width: number;
  height: number;
}) {
  const scroll = useRef<ScrollBoxRenderable>(null);
  const contentWidth = Math.min(68, width - 2) - 6;
  const maxRows = Math.max(1, Math.min(10, height - 7));
  const lines = text.split("\n");
  const fits =
    lines.length <= maxRows && lines.every((line) => Bun.stringWidth(line) <= contentWidth);
  return (
    <Overlay width={width}>
      <text fg={c.text}>
        <b>{title}</b>
      </text>
      <scrollbox ref={scroll} focused scrollX={false} height={fits ? lines.length : maxRows}>
        <text fg={c.text} wrapMode="word">
          {text}
        </text>
      </scrollbox>
      <Shortcuts
        run={(key) => (key === "Esc" ? close() : scroll.current?.scrollBy(key === "↑" ? -1 : 1))}
        hints={["Esc Back", fits ? "" : "↑↓ Scroll"]}
        width={contentWidth}
      />
    </Overlay>
  );
}

export function Confirmation({
  path,
  answer,
  discard,
  width,
  height,
}: {
  path?: string;
  discard?: boolean;
  answer: (confirm: boolean, event: MouseEvent) => void;
  width: number;
  height: number;
}) {
  const scroll = useRef<ScrollBoxRenderable>(null);
  const narrow = width < 48;
  const pathWidth = Math.max(1, Math.min(68, width - 2) - 6);
  const maxRows = Math.max(1, height - (narrow ? 9 : 8));
  const pathRows = path
    ? path
        .split("\n")
        .reduce(
          (lines, part) => lines + Math.max(1, Math.ceil(Bun.stringWidth(part) / pathWidth)),
          0,
        )
    : 0;
  // Word wrapping may require extra lines. Keep every multi-line path scrollable.
  const long = pathRows > 1;
  return (
    <Overlay width={width}>
      <box flexDirection="row">
        <text fg={c.text}>
          <b>
            {path
              ? "Song already exists"
              : discard
                ? "Discard unsaved changes?"
                : "Cancel downloads and quit?"}
          </b>
        </text>
        {pathRows >= maxRows && (
          <box flexDirection="row">
            <Button fg={c.muted} onPress={() => scroll.current?.scrollBy(-1)}>
              {" "}
              ↑
            </Button>
            <Button fg={c.muted} onPress={() => scroll.current?.scrollBy(1)}>
              ↓ Scroll
            </Button>
          </box>
        )}
      </box>
      {path &&
        (long ? (
          <scrollbox
            ref={scroll}
            key={path}
            focused
            height={Math.min(maxRows, pathRows + 1)}
            scrollX={false}
          >
            <text fg={c.muted} wrapMode="word" marginRight={1}>
              {path}
            </text>
          </scrollbox>
        ) : (
          <text fg={c.muted} wrapMode="word">
            {path}
          </text>
        ))}
      {(height >= 12 || !path) && (
        <text fg={c.muted}>
          {path
            ? "Replace song files only?"
            : discard
              ? "Your saved settings will stay the same."
              : "Active and queued downloads will be cancelled."}
        </text>
      )}
      <box flexDirection={narrow ? "column" : "row"} gap={narrow ? 0 : 2} justifyContent="flex-end">
        <Button onPress={(event) => answer(false, event)} fg={c.text} bg={c.input}>
          {" "}
          Esc {path ? "Keep original" : "Go back"}{" "}
        </Button>
        <Button
          onPress={(event) => answer(true, event)}
          hoverColor={c.errorSurface}
          fg={c.error}
          bg={c.input}
        >
          {path ? " Ctrl+O Overwrite " : discard ? " D Discard " : " Q Quit "}
        </Button>
      </box>
    </Overlay>
  );
}

export type Command = { label: string; key: string; run: () => void };

export function CommandPalette({
  commands,
  width,
  height,
  close,
}: {
  commands: Command[];
  width: number;
  height: number;
  close: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [index, setIndex] = useState(0);
  const matches = commands.filter((cmd) =>
    cmd.label.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const selected = Math.max(0, Math.min(index, matches.length - 1));
  const visible = Math.max(1, height - 8);
  const first = Math.max(0, selected - visible + 1);
  function choose(command: Command) {
    close();
    command.run();
  }
  function move(step: number) {
    setIndex((i) => Math.max(0, Math.min(matches.length - 1, i + step)));
  }
  function run(key: string) {
    if (key === "Esc") close();
    if (key === "↑") move(-1);
    if (key === "↓") move(1);
    if (key === "Enter" && matches[selected]) choose(matches[selected]);
  }
  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "f1" || (key.ctrl && key.name === "k")) close();
    else if (key.name === "up") run("↑");
    else if (key.name === "down") run("↓");
    else if (key.name === "return" && !key.repeated) run("Enter");
    else return;
    key.preventDefault();
  });
  return (
    <Overlay width={width}>
      <box flexDirection="row">
        <input
          flexGrow={1}
          flexBasis={0}
          focused
          placeholder="Find a command…"
          placeholderColor={c.muted}
          focusedBackgroundColor={c.surface}
          focusedTextColor={c.text}
          cursorColor={c.cursor}
          onInput={(value) => {
            setFilter(value);
            setIndex(0);
          }}
        />
        {matches.length > visible && (
          <text fg={c.muted}>
            {selected + 1} / {matches.length}
          </text>
        )}
      </box>
      <box {...wheel(move)}>
        {!matches.length && <text fg={c.muted}>No matching commands</text>}
        {matches.slice(first, first + visible).map((cmd, i) => (
          <Clickable
            key={cmd.label}
            height={1}
            flexDirection="row"
            paddingX={1}
            onPress={() => choose(cmd)}
            hoverColor={c.selection}
            backgroundColor={first + i === selected ? c.border : undefined}
          >
            <text flexGrow={1} fg={c.text} wrapMode="none" truncate>
              <span fg={c.info}>{first + i === selected ? "› " : "  "}</span>
              {cmd.label}
            </text>
            <text fg={c.muted}>{cmd.key === "Esc" || cmd.key === "Enter" ? "" : cmd.key}</text>
          </Clickable>
        ))}
      </box>
      <box border={["top"]} borderColor={c.border}>
        <Shortcuts
          width={Math.min(68, width - 2) - 6}
          run={run}
          canMove={(key) => (key === "↑" ? selected > 0 : selected + 1 < matches.length)}
          hints={[
            matches.length ? "Enter Run" : "",
            "Esc Back",
            matches.length > 1 ? "↑↓ Move" : "",
          ]}
        />
      </box>
    </Overlay>
  );
}
